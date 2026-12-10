import { readdir } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { criteriaSignature, currentReviewPassed, gateRequirements, gateSignature, sameRevision } from './engine.mjs';
import { readBoundedFile } from './revision.mjs';

const unknown = 'unknown';
const known = value => Number.isFinite(value) && value >= 0;
const reworkKnown = value => Number.isSafeInteger(value) && value >= 0;
const sum = values => values.every(known) ? values.reduce((total,value)=>total+value,0) : unknown;
const terminalFailure = new Set(['blocked','abandoned','failed','cancelled']);
const firstPassFor = (task,accepted) => accepted===true ?
  task.acceptance.verificationRound!==1 ? false : reworkKnown(task.rework) ? task.rework===0 : unknown :
  accepted===false ? false : unknown;
const firstFormalRun = task => [task?.firstVerification,...task?.runs ?? []]
  .find(run=>run?.verificationRound===1 && !run.incomplete);
function firstVerificationPass(task, accepted) {
  if (accepted===true && task.acceptance.verificationRound===1) return true;
  const run=firstFormalRun(task);
  if (run?.taskId!==task?.id || run?.verificationRound!==1 || !sameRevision(run,run.after) ||
      !Array.isArray(run.rows) || !run.rows.length) return unknown;
  if (run.rows.some(row=>row.ok===false && Number.isInteger(row.exitCode) && row.exitCode!==0)) return false;
  if (!run.rows.every(row=>row.ok===true && row.exitCode===0 && typeof row.name==='string' &&
      Array.isArray(row.argv) && row.argv.length)) return unknown;
  try { gateRequirements(task,run.rows); return true; }
  catch { return unknown; }
}
const providerFailure = new Set(['model-unavailable','provider-error','provider','model-error','failed-provider','rate-limit']);

export const evidenceId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const commitId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const sha256 = /^[a-f0-9]{64}$/;

export function acceptanceProjection(task) {
  if (!task) return null;
  return {id:task.id,phase:task.phase,risk:task.risk,rework:task.rework,verified:task.verified,
    ...(task.options?.requiredBrowser || task.requiredBrowserGate ?
      {options:{requiredBrowser:task.options?.requiredBrowser},requiredBrowserGate:task.requiredBrowserGate}:{}),
    outputs:{requirements:task.outputs?.requirements},acceptance:task.acceptance && Object.fromEntries(
      ['taskId','commit','diffHash','gateSignature','criteriaHash','verificationRound','reviewRound','verification','review'].map(key=>[key,task.acceptance[key]])),
    firstVerification:firstFormalRun(task),runs:task.runs?.slice(-1),agentReviews:task.agentReviews?.slice(-1)};
}

export function acceptanceStatus(task) {
  if (terminalFailure.has(task?.phase)) return false;
  if (task?.phase!=='accepted') return unknown;
  if (!evidenceId.test(task.id ?? '')) return 'invalid';
  const {acceptance,verified}=task;
  if (acceptance && acceptance.taskId!==task.id) return 'invalid';
  if (!acceptance || !verified) return unknown;
  const gate=Array.isArray(task.runs) ? task.runs.at(-1) : undefined;
  const review=Array.isArray(task.agentReviews) ? task.agentReviews.at(-1) : undefined;
  if (!gate || !review || !acceptance.verification || !acceptance.review || !task.outputs?.requirements ||
      !acceptance.commit || !acceptance.diffHash) return unknown;
  try {
    const rows=gate.rows;
    if (!commitId.test(acceptance.commit) || !sha256.test(acceptance.diffHash) ||
        ![verified,gate,gate.after,review].every(row=>sameRevision(acceptance,row)) ||
        gate.taskId!==task.id || !isDeepStrictEqual(acceptance.verification,gate) ||
        !isDeepStrictEqual(acceptance.review,review) || acceptance.reviewRound!==review.reviewRound ||
        !Number.isSafeInteger(gate.verificationRound) || gate.verificationRound<1 ||
        gate.verificationRound!==verified.verificationRound || acceptance.verificationRound!==gate.verificationRound ||
        criteriaSignature(task)!==acceptance.criteriaHash || !Array.isArray(rows) ||
        !rows.every(row=>row.ok===true && row.exitCode===0 && typeof row.name==='string' && Array.isArray(row.argv) &&
          row.argv.length && row.argv.every(arg=>typeof arg==='string')) ||
        gateSignature(rows)!==verified.gates || acceptance.gateSignature!==verified.gates ||
        (verified.executionSignature && !rows.every(row=>row.executionSignature===verified.executionSignature)) ||
        !currentReviewPassed(task,acceptance,rows)) return 'invalid';
    gateRequirements(task,rows);
    return true;
  } catch { return 'invalid'; }
}

export function callMetrics(rows) {
  const fields=['input','output','cacheRead','cacheWrite'];
  if (!Array.isArray(rows)) return {modelCalls:unknown,toolCalls:unknown,tokenUsage:unknown,
    estimatedCost:unknown,reportedCost:unknown,agentElapsedMs:unknown,ledger:null};
  const request = row => Number.isSafeInteger(row.requestCount) && row.requestCount>=0 ? row.requestCount :
    Number.isSafeInteger(row.requests) && row.requests>=0 ? row.requests : null;
  const stopped=rows.filter(row=>row.settled===true);
  const measured=rows.filter(row=>row.tokenUsage?.tokenUsageKnown!==false);
  const partial=values=>values.filter(known).reduce((n,value)=>n+value,0);
  const total=values=>stopped.length===rows.length ? sum(values) : unknown;
  const tokens=field=>rows.map(row=>measured.includes(row)?row.tokenUsage?.[field]:null);
  const costs=rows.map(row=>row.tokenUsage?.costKnown===true?row.tokenUsage.cost:null);
  const confirmed=stopped.map(row=>row.tokenUsage?.costKnown===true?row.tokenUsage.cost:null);
  return {modelCalls:total(rows.map(request)),toolCalls:total(rows.map(row=>row.toolCalls)),
    tokenUsage:stopped.length===rows.length && ['input','output'].every(key=>tokens(key).every(known)) ?
      Object.fromEntries(fields.map(key=>[key,sum(tokens(key))])) : unknown,
    estimatedCost:sum(rows.map(row=>row.estimatedCost)),reportedCost:total(costs),
    agentElapsedMs:total(rows.map(row=>Date.parse(row.ended)-Date.parse(row.started))),
    ledger:{entries:rows.length,settledEntries:stopped.length,unsettledEntries:rows.length-stopped.length,
      observedRequests:partial(rows.map(request)),settledRequests:partial(stopped.map(request)),
      partialTokenUsage:Object.fromEntries(fields.map(key=>[key,tokens(key).some(known)?partial(tokens(key)):unknown])),
      partialReportedCost:costs.some(known)?partial(costs):unknown,
      confirmedReportedCost:confirmed.some(known)?partial(confirmed):unknown}
  };
}

export function taskMetrics(task, diff = {}) {
  const rows = task?.modelCalls;
  const accepted=acceptanceStatus(task);
  const duration = task?.automation?.elapsedMs;
  return {
    firstPass:firstPassFor(task,accepted),
    firstVerificationPass:firstVerificationPass(task,accepted),
    accepted, reworkCount:reworkKnown(task?.rework) ? task.rework : unknown, elapsedMs:known(duration) ? duration : unknown,
    ...callMetrics(rows),
    changedFiles:diff.files ?? task?.acceptance?.files ?? unknown,
    addedLines:diff.added ?? unknown, deletedLines:diff.deleted ?? unknown, unrelatedChanges:diff.unrelatedChanges ?? unknown,
    selectedAgents:Array.isArray(rows) ? [...new Set(rows.map(row=>row.role))] : unknown,
    selectedModels:Array.isArray(rows) ? [...new Set(rows.map(row=>row.provider+'/'+row.modelId))] : unknown,
    skillAttribution:task?.attribution ?? unknown,
    failureReason:accepted===true ? null : task?.automation?.reason ?? task?.events?.at(-1)?.reason ?? unknown
  };
}

// The three axes remain separate: runner status, supported task outcome,
 // and eligibility for comparison. Ingestion never rewrites the source file.
export function normalizeRun(row, fileId=row?.id) {
  const issues=Array.isArray(row?.integrityIssues) ? row.integrityIssues.filter(issue=>typeof issue==='string') : [];
  if (!row || typeof row!=='object' || !evidenceId.test(fileId ?? '') || row.id!==fileId) issues.push('invalid-run-id');
  if (typeof row?.started!=='string' || !Number.isFinite(Date.parse(row.started))) issues.push('invalid-start-time');
  const status=row?.runnerStatus ?? (row?.status==='running' ? 'unfinished' :
    ['interrupted','harness-failed','unfinished'].includes(row?.status) ? row.status : 'completed');
  const observed=acceptanceStatus(row?.taskEvidence);
  const taskOutcome=row?.taskEvidence?.phase ?? row?.workflowStatus ?? unknown;
  if (!['completed','unfinished','interrupted','harness-failed'].includes(status)) issues.push('invalid-runner-status');
  if (row?.metrics?.accepted===true && (status!=='completed' || observed!==true ||
      row.taskId!==row.taskEvidence?.id || row.status!=='accepted')) issues.push('unsupported-success');
  if (status==='completed' && row?.status==='accepted' && observed!==true) issues.push('missing-or-invalid-acceptance-proof');
  if (status==='completed' && typeof row?.metrics?.accepted==='boolean' && row.metrics.accepted!==observed) issues.push('contradictory-metrics');
  if (row?.taskEvidence && !evidenceId.test(row.taskEvidence.id ?? '')) issues.push('invalid-task-id');
  if (row?.taskEvidence && row.taskId!==row.taskEvidence.id) issues.push('task-id-mismatch');
  if (row?.taskEvidence && row.workflowStatus && row.workflowStatus!==taskOutcome) issues.push('workflow-status-mismatch');
  if (row?.taskEvidence && row.status==='accepted' && row.workflowStatus!=='accepted') issues.push('contradictory-task-status');
  const rework=row?.taskEvidence?.rework;
  const metricIssues=new Set(Array.isArray(row?.metricIssues)?row.metricIssues:[]);
  for (const key of ['invalid-rework-evidence','contradictory-first-pass']) {
    if (issues.includes(key)) metricIssues.add(key);
  }
  if (rework!==undefined && !reworkKnown(rework)) metricIssues.add('invalid-rework-evidence');
  if (reworkKnown(rework) && reworkKnown(row?.metrics?.reworkCount) && row.metrics.reworkCount!==rework) metricIssues.add('contradictory-rework-count');
  const firstPass=status==='completed' ? firstPassFor(row?.taskEvidence,observed) : unknown;
  const verificationPass=status==='completed' ? firstVerificationPass(row?.taskEvidence,observed) : unknown;
  if (typeof row?.metrics?.firstPass==='boolean' && typeof firstPass==='boolean' && row.metrics.firstPass!==firstPass) {
    metricIssues.add('contradictory-first-pass');
  }
  if (typeof row?.metrics?.firstVerificationPass==='boolean' && typeof verificationPass==='boolean' &&
      row.metrics.firstVerificationPass!==verificationPass) {
    metricIssues.add('contradictory-first-verification-pass');
  }
  if (observed==='invalid') issues.push('invalid-acceptance-evidence');
  if (projectMeasurements.has(row?.measurement) && status==='completed' && observed===true &&
      (projectBehavior(row)!==true || !sameRevision(row.taskEvidence.acceptance,row.commonRevision))) {
    issues.push('workflow-common-gate-mismatch');
  }
  const integrityIssues=[...new Set(issues)].filter(issue=>!['invalid-rework-evidence','contradictory-first-pass'].includes(issue));
  const accepted=integrityIssues.length ? 'invalid' : status==='completed' ? observed : unknown;
  return {...row,id:fileId,runnerStatus:status,workflowStatus:taskOutcome,
    status:row?.status==='running'?'unfinished':row?.status,
    metrics:{...row?.metrics,accepted,
      firstPass:integrityIssues.length || metricIssues.has('contradictory-first-pass')?'invalid':firstPass,
      firstVerificationPass:integrityIssues.length || metricIssues.has('contradictory-first-verification-pass')?'invalid':verificationPass,
      reworkCount:reworkKnown(rework)?rework:unknown},
    integrityIssues,metricIssues:[...metricIssues]};
}

export async function evaluationRuns(directory) {
  const names = await readdir(directory).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const rows=await Promise.all(names.filter(name=>name.endsWith('.json')).map(async name=>{
    const id=name.slice(0,-5);
    try { return normalizeRun(JSON.parse(await readBoundedFile(directory,name,256*1024)),id); }
    catch { return {...normalizeRun(null,id),integrityIssues:['unreadable-record'],source:name}; }
  }));
  return rows.sort((a,b)=>String(a.started ?? '').localeCompare(String(b.started ?? '')));
}

const declaredPairs = new Map([
  ['feature-plain/feature-workflow',['harness']],
  ['project-plain/project-workflow',['harness']],
  ['real-model-plain/real-model-workflow',['harness']],
  ['debug-ponytail-off/debug-ponytail-on',['ponytail']],
  ['debug-skill-off/debug-skill-on',['skill']],
  ['pair-single/pair-swarm',['schedule']],
  ['pair-role-default/pair-role-split',['models']],
  ['knowledge-off/knowledge-on',['knowledge']]
]);
const experimentKeys=['harness','ponytail','skill','schedule','models','knowledge','history','scope','budgets','provider','thinking','runtime'];
const records = value => Array.isArray(value) ? value.filter(row=>row && typeof row==='object') : [];
const observed = (row,fields)=>[...new Set(records(row?.modelRecords).map(call=>
  JSON.stringify(fields.map(field=>call[field]??unknown))))].sort();

const projectMeasurement='project-deterministic-provider';
export const realModelMeasurement='project-real-model';
const projectMeasurements=new Set([projectMeasurement,realModelMeasurement]);

function projectBehavior(row) {
  const expected=row.experiment?.runtime?.projectGates;
  const observed=row.commonGates;
  if (!projectMeasurements.has(row.measurement) || row.runnerStatus!=='completed' ||
      !commitId.test(row.commonRevision?.commit ?? '') || !sha256.test(row.commonRevision?.diffHash ?? '') ||
      !Array.isArray(expected) || !expected.length || !Array.isArray(observed) || !observed.length ||
      observed.length>expected.length || !observed.every((gate,index)=>gate?.name===expected[index] &&
        Number.isInteger(gate.exitCode) && (index===observed.length-1 || gate.exitCode===0))) return unknown;
  return observed.at(-1).exitCode!==0 ? false : observed.length===expected.length ? true : unknown;
}

function targetObserved(arms,field) {
  if (arms.flat().some(row=>experimentKeys.some(key=>row.experiment?.[key]===undefined || row.experiment[key]===unknown))) return false;
  const completed=arms.map(rows=>rows.filter(row=>row.runnerStatus==='completed' && row.status!=='paused' && !row.integrityIssues.length));
  if (completed.some(rows=>!rows.length)) return false;
  if (field==='schedule') return completed.flat().every(row=>{
    if (row.suite==='pair-single') return row.experiment.schedule==='single' &&
      row.execution==='single' && !row.workerJobs?.length;
    const jobs=records(row.workerJobs).filter(job=>typeof job.jobId==='string' &&
      ['executed','changed','completed','contract-checked','integrated'].includes(job.executionState));
    return row.experiment.schedule==='adaptive' && row.execution==='swarm' && new Set(jobs.map(job=>job.jobId)).size>=2;
  });
  if (field==='models') {
    const usedModels=row=>[...new Set(records(row.modelRecords).map(call=>call.provider+'/'+call.modelId))].sort();
    if (!completed.flat().every(row=>Array.isArray(row.experiment.models) &&
      isDeepStrictEqual([...row.experiment.models].sort(),usedModels(row)) &&
      (row.suite==='pair-role-split' ? usedModels(row).length>1 : usedModels(row).length===1))) return false;
    const signatures=completed.map(rows=>JSON.stringify(observed(rows[0],['role','provider','modelId'])));
    if (completed.some(rows=>rows.some(row=>!isDeepStrictEqual(observed(row,['role','provider','modelId']),
      observed(rows[0],['role','provider','modelId']))))) return false;
    return signatures.every(signature=>signature!=='[]') && new Set(signatures).size===arms.length;
  }
  if (field==='skill') {
    return completed.flat().every(row=>{
      const injected=records(row.skillRecords).filter(record=>record.status==='injected' && record.id==='superpowers-debug');
      return row.suite==='debug-skill-on' ? injected.length>0 &&
        injected.every(record=>record.version && row.experiment.skill===record.id+'@'+record.version) :
        ['off','default'].includes(row.experiment.skill) && records(row.modelRecords).length>0 && !injected.length;
    });
  }
  if (field==='knowledge') return completed.flat().every(row=>{
    const injected=records(row.knowledgeRecords).filter(record=>record.status==='injected');
    return row.suite==='knowledge-on' ? row.experiment.knowledge==='approved-fixture' &&
      injected.some(record=>sha256.test(record.version ?? '')) :
      row.experiment.knowledge==='off' && records(row.modelRecords).length>0 && !injected.length;
  });
  if (field==='ponytail') return completed.flat().every(row=>{
    const enabled=row.suite==='debug-ponytail-on';
    const calls=records(row.modelRecords);
    return row.experiment.ponytail===enabled && calls.length>0 && (enabled ?
      calls.some(call=>['lite','full','ultra'].includes(call.ponytail?.level)) :
      calls.every(call=>call.ponytail?.level==='off'));
  });
  if (field==='harness') return completed.flat().every(row=>{
    if (projectMeasurements.has(row.measurement)) {
      const {provider,models,thinking}=row.experiment;
      const calls=records(row.modelRecords).filter(call=>call.requestCount>0);
      const expectedSuite=row.measurement===realModelMeasurement?'real-model-':'project-';
      if (row.suite!==expectedSuite+row.experiment.harness) return false;
      return typeof projectBehavior(row)==='boolean' && calls.length>0 && calls.every(call=>
        call.provider===provider && models?.includes(call.provider+'/'+call.modelId) && call.thinking===thinking) &&
        (row.experiment.harness==='plain' ? !row.taskEvidence && row.resultScope==='behavior gate only' :
          row.experiment.harness==='workflow' && !!row.taskEvidence &&
          (row.metrics.accepted!==true || projectBehavior(row)===true && sameRevision(row.taskEvidence.acceptance,row.commonRevision)));
    }
    return row.suite==='feature-plain' ? row.experiment.harness==='plain' && !row.taskEvidence &&
      row.resultScope==='behavior gate only' && records(row.gates).some(gate=>Number.isInteger(gate.exitCode)) :
      row.experiment.harness==='workflow' && !!row.taskEvidence;
  });
  return false;
}

export function compareEvaluations(left,right) {
  if (!left.length || !right.length) throw new Error('两个评测组均需有运行记录');
  const all=[...left,...right];
  const counts=new Map();
  const taskCounts=new Map();
  for(const row of all) counts.set(row.id,(counts.get(row.id)??0)+1);
  const taskIdentity=row=>row.taskEvidence?.id ?? row.taskId;
  for(const row of all) if(evidenceId.test(taskIdentity(row) ?? '')) {
    const id=taskIdentity(row);
    taskCounts.set(id,(taskCounts.get(id)??0)+1);
  }
  const cases=[...new Set(all.map(row=>row.scenario))];
  return cases.map(scenario=>{
    const rawArms=[left,right].map(rows=>rows.filter(row=>row.scenario===scenario));
    const arms=rawArms.map(rows=>rows.map(row=>normalizeRun(row)));
    const issues=new Set(arms.flat().flatMap(row=>row.integrityIssues));
    if (arms.flat().some(row=>counts.get(row.id)>1)) issues.add('duplicate-run-id');
    if (arms.flat().some(row=>taskCounts.get(taskIdentity(row))>1)) issues.add('duplicate-task-id');
    if (arms.some(rows=>!rows.length)) issues.add('missing-arm');
    if (new Set(arms.flat().map(row=>JSON.stringify([row.baseline,row.contract,row.measurement,row.piVersion,row.nodeVersion]))).size!==1 ||
        arms.flat().some(row=>!commitId.test(row.baseline ?? '') || !sha256.test(row.contract ?? ''))) issues.add('baseline-or-contract-mismatch');
    const suites=arms.map(rows=>[...new Set(rows.map(row=>row.suite))]);
    const key=suites.flat().sort().join('/');
    const targets=declaredPairs.get(key);
    if (!targets || suites.some(rows=>rows.length!==1)) issues.add('undeclared-comparison');
    if (arms.flat().some(row=>experimentKeys.some(key=>row.experiment?.[key]===undefined || row.experiment[key]===unknown))) {
      issues.add('unknown-experiment-configuration');
    } else for(const field of experimentKeys.filter(field=>!targets?.includes(field))) {
      if (arms.some(rows=>rows.some(row=>!isDeepStrictEqual(row.experiment[field],arms[0][0]?.experiment[field])))) issues.add('configuration:'+field);
    }
    const finished=arms.map(rows=>rows.filter(row=>row.runnerStatus==='completed' && row.status!=='paused' &&
      row.modelRecords?.length));
    for(const [variable,fields] of [['models',['role','provider','modelId']],['thinking',['role','thinking']]]) {
      if (targets && !targets.some(target=>['harness','schedule',variable].includes(target)) &&
          !(variable==='thinking' && targets.includes('models')) &&
          new Set(finished.flat().map(row=>JSON.stringify(observed(row,fields)))).size>1) issues.add('observed-'+variable+'-mismatch');
      if (targets && variable==='thinking' && targets.includes('models') &&
          new Set(finished.flat().map(row=>JSON.stringify(observed(row,['thinking'])))).size>1) issues.add('observed-thinking-mismatch');
    }
    if (targets) for(const field of targets) {
      if (arms.some(rows=>rows.some(row=>!isDeepStrictEqual(row.experiment?.[field],rows[0].experiment?.[field])))) issues.add('unstable-arm:'+field);
      if (arms.every(rows=>isDeepStrictEqual(rows[0]?.experiment?.[field],arms[0][0]?.experiment?.[field]))) issues.add('unchanged-target:'+field);
      if (!targetObserved(arms,field)) issues.add('unobserved-target:'+field);
    }
    const sample=all.find(row=>row.scenario===scenario);
    const project=projectMeasurements.has(sample?.measurement);
    return {scenario,baseline:sample?.baseline,measurement:sample?.measurement,targets:targets??[],issues:[...issues],
      comparison:issues.size?'incomparable':'comparable',arms:arms.map(rows=>{
        const duplicated=row=>counts.get(row.id)>1 || taskCounts.get(taskIdentity(row))>1;
        const independent=rows.filter(row=>!duplicated(row) && !row.integrityIssues.length);
        const behavior=independent.map(projectBehavior);
        const behaviorSamples=behavior.filter(value=>typeof value==='boolean').length;
        return {total:rows.length,unique:independent.length,accepted:independent.filter(row=>row.metrics.accepted===true).length,
          ...(project?{behavior:{passed:behavior.filter(value=>value===true).length,
            failed:behavior.filter(value=>value===false).length,unknown:rows.length-behaviorSamples}}:{}),
          unknown:rows.filter(row=>typeof row.metrics.accepted!=='boolean' || duplicated(row)).length,
          comparableSamples:issues.size?0:project?behaviorSamples:independent.filter(row=>typeof row.metrics.accepted==='boolean').length,
          outcomes:rows.map(row=>({...(project?{behavior:projectBehavior(row)}:{}),id:row.id,taskId:row.taskId,status:row.status,runnerStatus:row.runnerStatus,
            workflowStatus:row.workflowStatus,metrics:row.metrics,metricIssues:row.metricIssues,
            integrityIssues:[...row.integrityIssues,...(counts.get(row.id)>1?['duplicate-run-id']:[]),
              ...(taskCounts.get(taskIdentity(row))>1?['duplicate-task-id']:[])]}))};
      })};
  });
}

export function modelStats(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    const metrics = taskMetrics(task);
    const calls = new Map();
    for (const row of task.modelCalls ?? []) {
      const key = JSON.stringify([row.provider,row.modelId,row.role,task.kind,task.stack ?? unknown,
        task.lightweight ? 'lightweight' : task.replan ? 'replanned' : task.execution==='swarm' ? 'parallel-work' : task.risk ? 'high-risk' : unknown]);
      const group = calls.get(key) ?? [];
      group.push(row);
      calls.set(key,group);
    }
    for (const [key, rows] of calls) {
      const group = groups.get(key) ?? {tasks:[],rows:[]};
      group.tasks.push(metrics);
      group.rows.push(...rows);
      groups.set(key,group);
    }
  }
  return [...groups].map(([key,{tasks,rows}])=>{
    const [provider,modelId,role,kind,stack,complexity] = JSON.parse(key);
    const outcomes = tasks.filter(task=>typeof task.accepted==='boolean');
    const firstPasses = outcomes.filter(task=>typeof task.firstPass==='boolean');
    return {provider,modelId,role,kind,stack,complexity,samples:tasks.length,outcomes:outcomes.length,
      firstPassSamples:firstPasses.length,
      firstPassRate:firstPasses.length ? firstPasses.filter(task=>task.firstPass===true).length/firstPasses.length : unknown,
      acceptanceRate:outcomes.length ? outcomes.filter(task=>task.accepted).length/outcomes.length : unknown,
      averageRework:tasks.every(task=>known(task.reworkCount)) ? sum(tasks.map(task=>task.reworkCount))/tasks.length : unknown,
      ...callMetrics(rows),
      providerFailureRate:rows.every(row=>row.settled) ? rows.filter(row=>providerFailure.has(row.result)).length/rows.length : unknown,
      validReviewFindings:unknown
    };
  });
}
