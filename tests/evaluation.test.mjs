import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceProjection, taskMetrics, compareEvaluations, normalizeRun } from '../extensions/evaluation.mjs';
import * as engine from '../extensions/engine.mjs';

const evidenceId = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const revision = { commit:'a'.repeat(40), diffHash:'b'.repeat(64) };
const gate = { name:'Regression', argv:['node','check.mjs'] };
const gateRow = ok => ({ ...gate, ok, exitCode:ok ? 0 : 1 });

function acceptedEvidence(reworked = false) {
  const task = engine.createTask({ taskText:'Change widget label' }, { kind:'feature', risk:false }, revision.commit);
  task.requireAgentReview = true;
  engine.advance(task, { scope:'Widget label', criteria:['Label matches requirement'] });
  engine.advance(task, { design:'Change existing label', rollback:'Restore original label' });
  engine.advance(task, { steps:['Change label','Verify label'] });
  engine.advance(task, { implementation:'Updated label only' });
  if (reworked) {
    engine.concludeVerification(task, revision, [gate], [gateRow(false)], revision);
    engine.advance(task, { implementation:'Repair the failed check' });
  }
  engine.concludeVerification(task, revision, [gate], [gateRow(true)], revision);
  engine.recordReview(task, [{ ok:true, verdict:'PASS', model:'fixture/reviewer', inspectedFiles:['widget.txt'],
    missingFiles:[], evidence:'Read widget and checked acceptance', findings:[] }], revision, [gate], ['widget.txt']);
  engine.advance(task, { reviewer:'Independent reviewer', evidence:'Inspected all changes', accept:true }, revision);
  engine.advance(task, { disposition:'defer', note:'No reusable evidence' }, revision);
  task.acceptance = { taskId:task.id, ...revision, gateSignature:task.verified.gates,
    criteriaHash:task.verified.criteriaHash, verificationRound:task.verified.verificationRound,
    reviewRound:task.agentReviews.at(-1).reviewRound, verification:task.runs.at(-1), review:task.agentReviews.at(-1) };
  return task;
}

test('metrics keep unreported cost, tokens, rework and failure distinct', () => {
  const task = { phase:'blocked', rework:3, automation:{ reason:'budget',elapsedMs:80 },
    modelCalls:[{provider:'local',modelId:'fixture',role:'worker-1',requestCount:2,settled:true,toolCalls:1,
      estimatedCost:null,tokenUsage:{input:4,output:2,costKnown:false},result:'budget'}] };
  const report = taskMetrics(task);
  assert.equal(report.firstPass,false);
  assert.equal(report.accepted,false);
  assert.equal(report.reworkCount,3);
  assert.equal(report.tokenUsage.input,4);
  assert.equal(report.reportedCost,'unknown');
  assert.equal(report.estimatedCost,'unknown');
  assert.equal(report.failureReason,'budget');
  assert.equal(taskMetrics({...task,modelCalls:[{settled:false}]}).tokenUsage,'unknown');
  assert.equal(taskMetrics(null).accepted,'unknown');
});

test('comparison keeps blocked and interrupted runs and refuses changed baselines or task contracts', () => {
  const base = {scenario:'pair',baseline:'a'.repeat(40),contract:'b'.repeat(64),measurement:'deterministic-provider',started:'2026-12-06T00:00:00Z'};
  const id = n=>'00000000-0000-4000-8000-00000000000'+n;
  const failed = n=>({...base,id:id(n),taskId:id(n+3),status:'blocked',workflowStatus:'blocked',taskEvidence:{id:id(n+3),phase:'blocked'},metrics:{accepted:false}});
  const a = [failed(1),{...base,id:id(2),status:'interrupted',metrics:{accepted:'unknown'}}];
  const b = [failed(3)];
  assert.equal(compareEvaluations(a,b)[0].arms[0].total,2);
  assert.equal(compareEvaluations(a,b)[0].arms[0].unknown,1);
  assert.ok(compareEvaluations(a,[{...b[0],contract:'c'.repeat(64)}])[0].issues.includes('baseline-or-contract-mismatch'));

});

test('a model draft can propose a hypothesis without overwriting actual gate evidence', async () => {
  const {learningInference}=await import('../extensions/experience.mjs');
  const draft={gate:'Regression',sourceTaskIds:['task-1'],verifiedVersion:{commit:'proof'},evidence:{
    failed:{exitCode:5},passed:{exitCode:0}
  }};
  const proposal=learningInference({rootCause:'Lost UserID casing',fix:'Use UserID',conditions:['Lookup'],counterConditions:[]},draft,'call-1');
  assert.equal(proposal.confidence,'unconfirmed');
  assert.equal(proposal.evidence.passed.exitCode,0);
  assert.equal(proposal.rootCause,'Lost UserID casing');
  assert.throws(()=>learningInference({rootCause:'API_KEY=unsafe',fix:null,conditions:[],counterConditions:[]},draft,'call-1'));
});

test('role aggregates keep each technical context separate and do not credit unknown outcomes', async () => {
  const {modelStats}=await import('../extensions/evaluation.mjs');
  const call={modelId:'m',provider:'p',settled:true,requestCount:1,toolCalls:0,estimatedCost:null,
    tokenUsage:{input:0,output:0,tokenUsageKnown:false,costKnown:false},result:'rate-limit'};
  const task={id:'task-1',phase:'accepted',acceptance:{taskId:'task-1'},rework:0,kind:'fix',stack:'typescript',
    modelCalls:[{...call,role:'worker'},{...call,role:'reviewer'}]};
  const rows=modelStats([task,{...task,phase:'development',stack:'java',modelCalls:[{...call,role:'worker'}]}]);
  assert.equal(rows.length,3);
  assert.equal(rows.find(row=>row.stack==='java').acceptanceRate,'unknown');
  assert.equal(rows.find(row=>row.role==='reviewer').providerFailureRate,1);
  assert.equal(rows.find(row=>row.role==='reviewer').tokenUsage,'unknown');
});

test('accepted requires identity and independently bound evidence', () => {
  assert.equal(taskMetrics({phase:'accepted'}).accepted,'invalid');
  assert.equal(taskMetrics({phase:'accepted',id:'00000000-0000-4000-8000-000000000001'}).accepted,'unknown');
  assert.equal(taskMetrics({phase:'accepted',id:'00000000-0000-4000-8000-000000000001',acceptance:{taskId:'other'}}).accepted,'invalid');
  assert.equal(taskMetrics({phase:'abandoned'}).accepted,false);
  assert.equal(taskMetrics({phase:'interrupted'}).accepted,'unknown');
  assert.equal(taskMetrics({phase:'development',automation:{paused:true}}).accepted,'unknown');
});

test('replayed samples and contradictory runner success are never counted', () => {
  const row={id:'00000000-0000-4000-8000-000000000001',status:'harness-failed',scenario:'pair',
    baseline:'a'.repeat(40),contract:'b'.repeat(64),measurement:'deterministic-provider',metrics:{accepted:true}};
  const [result]=compareEvaluations([row,row],[row]);
  assert.equal(result.arms[0].accepted,0);
  assert.equal(result.arms[1].accepted,0);
  assert.ok(result.issues.includes('duplicate-run-id'));
});

test('replayed task identities never become independent samples within or across arms', () => {
  const base = { scenario:'pair', status:'paused', workflowStatus:'development', runnerStatus:'completed',
    started:'2026-12-06T00:00:00Z', baseline:'a'.repeat(40), contract:'b'.repeat(64),
    measurement:'deterministic-provider', metrics:{ accepted:'unknown' } };
  const experiment = schedule => ({ harness:'workflow', ponytail:true, skill:'default', schedule,
    models:['fixture/reviewer'], knowledge:'off', history:'fresh-project', scope:['name.ts','tag.ts'],
    budgets:{ requests:40 }, provider:'fixture', thinking:'off', runtime:'locked' });
  const single = (id,taskId) => ({ ...base, id:evidenceId(id), taskId:evidenceId(taskId), suite:'pair-single',
    taskEvidence:{ id:evidenceId(taskId), phase:'development' }, execution:'single', experiment:experiment('single') });
  const swarm = { ...base, id:evidenceId(3), taskId:evidenceId(30), suite:'pair-swarm',
    taskEvidence:{ id:evidenceId(30), phase:'development' }, execution:'swarm',
    workerJobs:[{ jobId:'one' },{ jobId:'two' }], experiment:experiment('adaptive') };
  const within = compareEvaluations([single(1,10),single(2,10)],[swarm])[0];
  assert.equal(within.arms[0].total,2);
  assert.equal(within.arms[0].unique,0);
  assert.ok(within.issues.includes('duplicate-task-id'));
  const across = compareEvaluations([single(1,30)],[swarm])[0];
  assert.equal(across.arms[0].unique,0);
  assert.equal(across.arms[1].unique,0);
  assert.ok(across.issues.includes('duplicate-task-id'));
  const independent = compareEvaluations([single(1,10)],[swarm])[0];
  assert.equal(independent.arms[0].unique,1);
  assert.equal(independent.arms[1].unique,1);
});

test('first pass is recomputed from acceptance rounds and contradictory claims invalidate the statistic', () => {
  const task = acceptedEvidence(true);
  const row = { id:evidenceId(40), taskId:task.id, status:'accepted', workflowStatus:'accepted',
    runnerStatus:'completed', started:'2026-12-06T00:00:00Z', taskEvidence:acceptanceProjection(task),
    metrics:taskMetrics(task) };
  assert.equal(row.taskEvidence.acceptance.verificationRound,2);
  assert.equal(normalizeRun(row).metrics.firstPass,false);
  const forged = normalizeRun({ ...row, metrics:{ ...row.metrics, firstPass:true } });
  assert.equal(forged.metrics.firstPass,'invalid');
  assert.equal(forged.metrics.accepted,true);
  assert.ok(forged.metricIssues.includes('contradictory-first-pass'));
  assert.deepEqual(normalizeRun(forged).metrics,forged.metrics);
  assert.equal(normalizeRun({...row,runnerStatus:'interrupted',status:'interrupted',metrics:{}}).metrics.firstPass,'unknown');
  const oldRecord = normalizeRun({ ...row, metrics:{ ...row.metrics, firstPass:undefined },
    taskEvidence:{ ...row.taskEvidence, acceptance:{ ...row.taskEvidence.acceptance, verificationRound:undefined } } });
  assert.equal(oldRecord.metrics.accepted,'invalid');
});

test('strict comparisons declare the allowed variable and preserve confounded samples', () => {
  const row=(n,suite)=>({scenario:'pair',suite,id:'00000000-0000-4000-8000-00000000000'+n,
    taskId:evidenceId(n+10),status:'blocked',workflowStatus:'blocked',runnerStatus:'completed',started:'2026-12-06T00:00:00Z',
    taskEvidence:{id:evidenceId(n+10),phase:'blocked'},metrics:{accepted:false},
    baseline:'a'.repeat(40),contract:'b'.repeat(64),measurement:'deterministic-provider',
    experiment:{harness:'workflow',ponytail:true,skill:suite==='debug-skill-on'?'superpowers-debug@pinned':'default',schedule:'auto',
      models:suite==='pair-role-split'?['local/A','local/B']:['local/A'],knowledge:'off',history:'fixed',
      scope:['app.ts'],budgets:{calls:30},provider:'local',thinking:'off',runtime:'locked'},
    skillRecords:suite==='debug-skill-on'?[{id:'superpowers-debug',version:'pinned',status:'injected'}]:[],
    modelRecords:[{role:'worker',provider:'local',modelId:'A',thinking:'off',ponytail:{role:'implementer',level:'full'}},
      ...(suite.startsWith('pair-role-')?[{role:'worker-2',provider:'local',modelId:suite==='pair-role-split'?'B':'A',thinking:'off',
        ponytail:{role:'implementer',level:'full'}}]:[])]});
  const [on,off]=[row(1,'debug-skill-on'),row(2,'debug-skill-off')];
  assert.equal(compareEvaluations([on],[off])[0].comparison,'comparable');
  const sameTarget=compareEvaluations([on],[{...off,experiment:{...off.experiment,skill:'superpowers-debug@pinned'},
    skillRecords:on.skillRecords}])[0];
  assert.ok(sameTarget.issues.includes('unchanged-target:skill'));
  for (const key of ['models','provider','thinking','budgets']) {
    const changed={...off,experiment:{...off.experiment,[key]:'different'}};
    assert.ok(compareEvaluations([on],[changed])[0].issues.includes('configuration:'+key));
  }
  assert.equal(compareEvaluations([row(3,'pair-role-default')],[row(4,'pair-role-split')])[0].comparison,'comparable');
  assert.ok(compareEvaluations([on],[{...off,experiment:undefined}])[0].issues.includes('unknown-experiment-configuration'));
  const missingTarget={...off,experiment:{...off.experiment,skill:undefined}};
  assert.ok(compareEvaluations([on],[missingTarget])[0].issues.includes('unknown-experiment-configuration'));
});

test('a declared scheduling comparison requires different configuration and real worker evidence', () => {
  const row=(id,suite,schedule,execution)=>({scenario:'pair',suite,id:evidenceId(id),taskId:evidenceId(id+20),
    status:'blocked',workflowStatus:'blocked',runnerStatus:'completed',started:'2026-12-06T00:00:00Z',
    taskEvidence:{id:evidenceId(id+20),phase:'blocked'},metrics:{accepted:false},execution,
    baseline:'a'.repeat(40),contract:'b'.repeat(64),measurement:'deterministic-provider',
    experiment:{harness:'workflow',ponytail:true,skill:'default',schedule,models:['fixture/reviewer'],
      knowledge:'off',history:'fresh-project',scope:['name.ts','tag.ts'],budgets:{requests:40},
      provider:'fixture',thinking:'off',runtime:'locked'},
    modelRecords:[{role:'worker',provider:'fixture',modelId:'reviewer',thinking:'off'}],
    ...(execution==='swarm'?{workerJobs:[{jobId:'one',executionState:'integrated'},{jobId:'two',executionState:'integrated'}]}:{})});
  const single=row(1,'pair-single','single','single');
  const swarm=row(2,'pair-swarm','adaptive','swarm');
  assert.equal(compareEvaluations([single],[swarm])[0].comparison,'comparable');
  const claimedOnly=compareEvaluations([single],[row(3,'pair-swarm','adaptive','single')])[0];
  assert.ok(claimedOnly.issues.includes('unobserved-target:schedule'));
  const unchanged=compareEvaluations([single],[row(4,'pair-swarm','single','single')])[0];
  assert.ok(unchanged.issues.includes('unchanged-target:schedule'));
  assert.equal(compareEvaluations([single],[swarm,row(3,'pair-swarm','adaptive','single')])[0].comparison,'incomparable');
  const swapped=compareEvaluations([{...swarm,suite:'pair-single'}],[{...single,suite:'pair-swarm'}])[0];
  assert.equal(swapped.comparison,'incomparable');
});

test('unsettled ledger distinguishes partial reported cost from confirmed and complete spend', () => {
  const row={role:'worker',requestCount:1,settled:true,estimatedCost:0.2,toolCalls:1,
    tokenUsage:{input:30,output:3,cacheRead:2,cacheWrite:1,costKnown:true,cost:0.04}};
  const task={phase:'development',modelCalls:[row,{role:'reviewer',requests:2,settled:false,estimatedCost:0.3,
    tokenUsage:{input:10,output:1,costKnown:true,cost:0.01}}]};
  const stats=taskMetrics(task);
  assert.equal(stats.reportedCost,'unknown');
  assert.equal(stats.estimatedCost,0.5);
  assert.equal(stats.tokenUsage,'unknown');
  assert.equal(stats.ledger.observedRequests,3);
  assert.equal(stats.ledger.settledRequests,1);
  assert.equal(stats.ledger.partialTokenUsage.input,40);
  assert.equal(stats.ledger.partialReportedCost,0.05);
  assert.equal(stats.ledger.confirmedReportedCost,0.04);
});

test('loader preserves malformed records, checks file identity, and never rewrites original JSON', async t => {
  const {mkdtemp,rm,writeFile,readFile,realpath}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {evaluationRuns}=await import('../extensions/evaluation.mjs');
  const dir=await realpath(await mkdtemp(join(tmpdir(),'pi-eval-read-')));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const first='00000000-0000-4000-8000-000000000001';
  const second='00000000-0000-4000-8000-000000000002';
  const body=JSON.stringify({id:second,started:'2026-12-06T00:00:00Z',status:'accepted',metrics:{accepted:true}});
  await writeFile(join(dir,first+'.json'),body);
  await writeFile(join(dir,second+'.json'),'{');
  const rows=await evaluationRuns(dir);
  assert.ok(rows.find(row=>row.id===first).integrityIssues.includes('invalid-run-id'));
  assert.deepEqual(rows.find(row=>row.id===second).integrityIssues,['unreadable-record']);
  assert.equal(await readFile(join(dir,first+'.json'),'utf8'),body);
});

test('legacy missing rework stays unknown while acceptance and first verification remain supported', () => {
  const task=acceptedEvidence();
  const row={id:evidenceId(42),taskId:task.id,runnerStatus:'completed',status:'accepted',workflowStatus:'accepted',
    started:'2026-12-06T00:00:00Z',taskEvidence:acceptanceProjection(task),metrics:taskMetrics(task)};
  delete row.taskEvidence.rework;
  const legacy=normalizeRun(row);
  assert.equal(legacy.metrics.accepted,true);
  assert.equal(legacy.metrics.firstPass,'unknown');
  assert.equal(legacy.metrics.firstVerificationPass,true);
  assert.equal(legacy.metrics.reworkCount,'unknown');
  assert.equal(row.metrics.firstPass,true);
  assert.equal(taskMetrics(task).firstPass,true);
  const interrupted={...task.runs[0],incomplete:true,rows:[]};
  const blockedTask={...task,phase:'blocked',acceptance:undefined,runs:[interrupted,...task.runs]};
  const reviewBlocked=taskMetrics(blockedTask);
  assert.equal(reviewBlocked.accepted,false);
  assert.equal(reviewBlocked.firstVerificationPass,true);
  assert.deepEqual(acceptanceProjection(blockedTask).firstVerification,task.runs[0]);
  const priorRework=taskMetrics({...task,rework:1});
  assert.equal(priorRework.firstPass,false);
  assert.equal(priorRework.firstVerificationPass,true);
  assert.equal(taskMetrics(acceptedEvidence(true)).firstVerificationPass,false);
  const altered=normalizeRun({...row,taskEvidence:acceptanceProjection(task),metrics:{...row.metrics,reworkCount:9}});
  assert.equal(altered.metrics.accepted,true);
  assert.ok(altered.metricIssues.includes('contradictory-rework-count'));
  assert.equal(altered.metrics.reworkCount,0);
});
