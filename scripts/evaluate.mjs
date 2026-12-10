import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir,mkdtemp,readFile,realpath,rm,writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { basename,dirname,isAbsolute,join,resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { atomicJson, projectDirectory } from '../extensions/engine.mjs';
import { captureRevision,digest,readBoundedFile } from '../extensions/revision.mjs';
import { safeTarget } from '../extensions/core.mjs';
import { gateDiagnostic } from '../extensions/autopilot-runtime.mjs';
import { projectCases,projectEvaluation,projectGateInputs } from '../evaluation/project.mjs';
import { acceptanceProjection, compareEvaluations, evaluationRuns, taskMetrics } from '../extensions/evaluation.mjs';
import { baselineFiles,knowledgeText,scenarios,suites } from '../evaluation/scenarios.mjs';
import { behaviorImplementation,behaviorSource } from '../extensions/regression.mjs';

const [pi,suiteName,destination,upstream,contractPath,repeatArg,...extra] = process.argv.slice(2);
if (pi==='--real-model' && isAbsolute(suiteName ?? '') && !destination) {
  const {readRealEvaluation}=await import('../extensions/real-evaluation.mjs');
  const contract=await readRealEvaluation(suiteName);
  console.log(JSON.stringify({measurement:'project-real-model',status:'contract-preview',contract,
    execution:'/eval real-model '+suiteName},null,2));
  process.exit(0);
}
if (['--compare-project','--compare-real-model'].includes(pi) && isAbsolute(suiteName ?? '') && !destination) {
  const rows=await evaluationRuns(suiteName);
  const suite=pi==='--compare-project'?'project':'real-model';
  const results=compareEvaluations(rows.filter(row=>row.suite===suite+'-plain'),rows.filter(row=>row.suite===suite+'-workflow'));
  console.log(JSON.stringify(results,null,2));
  process.exit(results.every(row=>row.comparison==='comparable')?0:1);
}

const projectRun = ['project-plain','project-workflow','project-baseline','project-negative'].includes(suiteName);
const repetitions = Number(repeatArg ?? (suiteName==='project-baseline' ? 1 : 2));
const project = projectRun && isAbsolute(contractPath ?? '') ?
  projectEvaluation(JSON.parse(await readBoundedFile(dirname(contractPath),basename(contractPath),32*1024))) : null;
const suite = project ? {arm:suiteName.slice(8),cases:Array(repetitions>=1 && repetitions<=5 &&
  Number.isInteger(repetitions) ? repetitions : 0).fill(project.id)} :
  Object.hasOwn(suites,suiteName) ? suites[suiteName] : undefined;
if (!suite?.cases.length || suiteName==='project-negative' && !project?.negativeReference ||
    ![pi,destination].every(path=>path && isAbsolute(path)) || extra.length ||
    (projectRun ? !project || !isAbsolute(upstream ?? '') : contractPath || repeatArg ||
      (suite.arm==='skill-on' ? !isAbsolute(upstream ?? '') : upstream))) {
  throw new Error('Usage: node scripts/evaluate.mjs /pi SUITE /output [/pinned-superpowers-checkout | /repo /contract.json [1..5]]');
}
const source = project ? await realpath(upstream) : null;
const packageRoot=fileURLToPath(new URL('../',import.meta.url));
const gatePath=join(packageRoot,'evaluation','check.mjs');
const browserPath=join(packageRoot,'scripts','browser-behavior.mjs');
const rawEvidence=process.env.PI_DEV_EVAL_RAW==='1';
const browserGate=project?.gates.find(gate=>gate.name===project.browserGate && gate.argv.length===5 &&
  gate.argv[0]===process.execPath && gate.argv[1]===browserPath && project.files.includes(gate.argv[3]));
if (suiteName==='project-negative' && !browserGate) throw new Error('Expected negatives require the bundled browser verifier');
if (source && (resolve(destination)===source || resolve(destination).startsWith(source+'/'))) {
  throw new Error('Store evaluation evidence outside the source repository');
}
const output=await realpath(await mkdir(destination,{recursive:true,mode:0o700}).then(()=>destination));
if (output!==resolve(destination)) throw new Error('Evaluation result path must not use links');
if (source && (output===source || output.startsWith(source+'/'))) throw new Error('Store evaluation evidence outside the source repository');
const gateInputs=project ? digest(await projectGateInputs(project)) : null;
const exec=promisify(execFile);
const root=await realpath(await mkdtemp(join(tmpdir(),'pi-eval-')));
const controller=new AbortController();
const interrupt=()=>controller.abort();
process.once('SIGINT',interrupt);
process.once('SIGTERM',interrupt);
const env={PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:join(root,'home'),
  PI_CODING_AGENT_DIR:join(root,'agent'),PI_OFFLINE:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
  GIT_AUTHOR_DATE:'2000-01-01T00:00:00Z',GIT_COMMITTER_DATE:'2000-01-01T00:00:00Z'};
const repo=join(root,'baseline');
const git=(cwd,...args)=>execFileSync('/usr/bin/git',['-c','user.name=Evaluation','-c','user.email=eval@example.invalid',
  '-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{cwd,env,encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']}).trim();
const readJson = path => readFile(path,'utf8').then(JSON.parse).catch(cause=>{
  if (cause.code!=='ENOENT') throw cause;
});
const checkBody=await readFile(gatePath,'utf8');
const fixtureDigest=digest(await readFile(join(packageRoot,'scripts','fixtures','provider.ts'),'utf8'));
const scopeGuard=join(packageRoot,'scripts','fixtures','project-scope.ts');
const projectScopeDigest=project && digest(await readFile(scopeGuard,'utf8'));
const maxDuration=project ? 240000 : 25000;
const workflowVersion=JSON.parse(await readFile(join(packageRoot,'package.json'),'utf8')).version;


function diffMetrics(cwd,baseline,scope){
  const raw=git(cwd,'diff','--numstat','--no-renames','-z',baseline,'--');
  const files=raw.split('\0').filter(Boolean).map(line=>line.match(/^(\d+|-)\t(\d+|-)\t([\s\S]+)$/));
  const metric=index=>files.every(row=>row && row[index]!=='-') ? files.reduce((sum,row)=>sum+Number(row[index]),0) : 'unknown';
  const untracked=git(cwd,'ls-files','--others','--exclude-standard','-z').split('\0').filter(Boolean);
  const paths=[...new Set([...files.flatMap(row=>row ? [row[3]] : []),...untracked])].sort();
  return {files:paths,added:untracked.length ? 'unknown' : metric(1),deleted:metric(2),unrelatedChanges:paths.filter(path=>!scope.includes(path))};
}

async function runCommonGates(cwd,baseline,env,scope,execution,raw) {
  if (digest(await projectGateInputs(project))!==gateInputs) throw new Error('project-gate-input-changed');
  const before=await captureRevision(cwd,baseline);
  if (before.files.some(file=>!scope.includes(file))) throw new Error('project-scope-changed');
  const rows=[];
  for (const gate of project.gates) {
    if (controller.signal.aborted) break;
    const begin=performance.now();
    let exitCode=0, diagnostic, stdout, stderr, browser;
    const args=gate.argv.slice(1);
    if (gate===browserGate && raw) args.push(join(raw,'browser'));
    try {
      ({stdout,stderr}=await exec(gate.argv[0],args,{cwd,env,timeout:120000,killSignal:'SIGKILL',
        signal:controller.signal,maxBuffer:1024*1024,encoding:'utf8'}));
    } catch (cause) {
      ({stdout,stderr}=cause);
      exitCode=Number.isInteger(cause.code)?cause.code:null;
      diagnostic=gateDiagnostic(cause,scope,cwd);
    }
    if (raw) await atomicJson(join(raw,'gate-'+rows.length+'.json'),{argv:[gate.argv[0],...args],exitCode,stdout,stderr});
    if (gate===browserGate) {
      let proof;
      try { proof=JSON.parse(stdout?.trim() || 'null'); } catch { /* Original output stays in the raw gate log. */ }
      if (proof?.source===behaviorSource && proof.implementation===behaviorImplementation && proof.exitCode===exitCode) {
        browser={...proof,taskId:execution.taskId ?? null,project:execution.project,contract:execution.contract,
          revision:{commit:before.commit,diffHash:before.diffHash}};
      }
    }
    rows.push({name:gate.name,exitCode,elapsedMs:Math.round(performance.now()-begin),diagnostic,browser});
    if (exitCode!==0) break;
  }
  if (digest(await projectGateInputs(project))!==gateInputs) throw new Error('project-gate-input-changed');
  const after=await captureRevision(cwd,baseline);
  if (before.commit!==after.commit || before.diffHash!==after.diffHash) throw new Error('project-gate-changed-revision');
  return {revision:{commit:before.commit,diffHash:before.diffHash},rows};
}

function startPi(dir,caseEnv,plain,raw){
  const child=spawn(pi,['--mode','rpc','--no-session','--offline','--approve','--no-extensions','--no-skills',
    '--no-context-files','-e',join(packageRoot,'scripts','fixtures','provider.ts'),
    ...(plain ? ['--tools','read,write',...(project?['-e',scopeGuard]:[])] :
      ['-e',join(packageRoot,'extensions','index.ts'),'--skill',join(packageRoot,'skills')]),
    ...(project?['--no-mcp','--no-prompt-templates','--thinking','off']:[]),
    '--provider','fixture','--model','reviewer'],{cwd:dir,env:caseEnv,stdio:['pipe','pipe','pipe']});
  let sequence=0,active,resolveSettle,tools=0,requests=0;
  let stderr='';
  const notes=[];
  const transcript=raw && createWriteStream(join(raw,'pi-rpc.jsonl'),{flags:'wx',mode:0o600});
  const rpcLog=(direction,line)=>transcript?.write(JSON.stringify({direction,line})+'\n');
  const kill = () => child.kill('SIGKILL');
  controller.signal.addEventListener('abort',kill,{once:true});
  if (controller.signal.aborted) kill();
  const done=new Promise(resolve=>child.once('close',resolve));
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr=(stderr+chunk).slice(-2000);rpcLog('stderr',chunk);});
  child.stdin.on('error',()=>{});
  child.on('error',()=>active?.reject(new Error('pi-launch')));
  child.on('exit',()=>active?.reject(new Error('pi-exit')));
  const send=entry=>{rpcLog('stdin',entry);child.stdin.write(JSON.stringify(entry)+'\n');};
  createInterface({input:child.stdout}).on('line',line=>{
    rpcLog('stdout',line);
    let record;
    try { record=JSON.parse(line); } catch { return; }
    if(record.type==='extension_ui_request' && record.method==='confirm') send({type:'extension_ui_response',id:record.id,confirmed:true});
    if(record.type==='extension_ui_request' && record.method==='notify') notes.push(record.message);
    if(record.type==='response' && active?.id===record.id) active.resolve(record);
    if(record.type==='tool_execution_start') tools++;
    if(record.type==='message_end' && record.message?.role==='assistant') requests++;
    if(record.type==='agent_settled') resolveSettle?.();
  });
  return {
    counters:()=>({tools,requests}),
    async command(type, parameters={}, waitForAgent=false) {
      controller.signal.throwIfAborted();
      const id=String(++sequence);
      const before=notes.length;
      const settled=waitForAgent ? new Promise(resolve=>{resolveSettle=resolve;}) : undefined;
      let timer;
      try {
        const result=await Promise.race([(async()=>{
          const response=await new Promise((resolve,reject)=>{
            active={id,resolve,reject};
            send({type,id,...parameters});
          });
          if(!response.success) throw new Error('pi-rpc');
          await settled;
          return response;
        })(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('pi-timeout')),maxDuration+10000);})]);
        return {result,notes:notes.slice(before)};
      } finally { clearTimeout(timer);active=undefined;resolveSettle=undefined; }
    },
    async close() {
      child.stdin.end();
      const timer=setTimeout(kill,1500);
      const exitCode=await done;
      if (transcript) {transcript.end();await finished(transcript);}
      clearTimeout(timer);
      controller.signal.removeEventListener('abort',kill);
      return exitCode;
    }
  };
}

try {
  await Promise.all([env.HOME,env.PI_CODING_AGENT_DIR,repo].map(path=>mkdir(path,{mode:0o700})));
  git(repo,'init','-q','--template=','--object-format='+ (project ? git(source,'rev-parse','--show-object-format') : 'sha1'),'-b','evaluation');
  let edits,baseline;
  if (project) {
    if (git(source,'rev-parse',project.baseline+'^{commit}')!==project.baseline) throw new Error('Contract must identify a commit in the source repository');
    git(repo,'-c','protocol.file.allow=always','fetch','-q','--no-tags','--depth=1',source,project.baseline);
    baseline=git(repo,'rev-parse','FETCH_HEAD');
    git(repo,'checkout','-q','--detach',baseline);
    if (git(repo,'ls-tree','--name-only',baseline,'--','.pi')) throw new Error('Project replay requires a baseline without project-local .pi resources');
    for (const path of project.files) if (!await safeTarget(repo,path,false)) throw new Error('Project evaluation file is outside allowed scope');
    const reference=suite.arm==='negative'?project.negativeReference:project.reference;
    edits=projectCases({...project,reference},Object.fromEntries(await Promise.all(reference.map(async ({path})=>
      [path,await readBoundedFile(repo,path,32768)]))));
  } else {
    for(const [path,body] of Object.entries(baselineFiles)) await writeFile(join(repo,path),body);
    git(repo,'add','--all');
    git(repo,'commit','-qm','Fixed evaluation baseline v1');
    baseline=git(repo,'rev-parse','HEAD');
  }
  const piVersion=execFileSync(pi,['--version'],{cwd:repo,env,encoding:'utf8',timeout:10000}).trim();
  for(const name of suite.cases){
    if(controller.signal.aborted) break;
    const id=randomUUID(), started=new Date().toISOString(), begin=performance.now();
    const cwd=join(root,'case-'+id), directory=join(root,id);
    const spec=project ? {task:project.objective,edits,browserGate:project.browserGate} : scenarios[name];
    const scope=project?.files ?? Object.keys(spec.edits);
    const arm=suite.arm, plain=arm==='plain', baselineOnly=['baseline','negative'].includes(arm);
    const budgetUsd=arm==='budget'?0.02:undefined;
    const raw=rawEvidence?join(output,id+'-evidence'):null;
    const execution={id,scenario:name,objective:spec.task,suite:suiteName,arm,status:'running',started,piVersion,nodeVersion:process.versions.node,
      baseline,contract:digest(project ?? {scenario:name,task:spec.task,scope,security:spec.security??false,checkBody}),
      measurement:project ? 'project-deterministic-provider' : 'deterministic-provider',runnerStatus:'unfinished',
      ...(project?{project:digest(source),behaviorIntent:arm==='baseline'?'baseline-negative':arm==='negative'?'expected-negative':'required'}:{}),
      experiment:{harness:baselineOnly?'baseline':plain?'plain':'workflow',ponytail:arm!=='ponytail-off',
        skill:arm==='skill-on'?'superpowers-debug@22f0b463e7a5e579904dd6211a520321035526f7':'default',
        schedule:arm==='single'?'single':'adaptive',models:arm==='role-split'?['fixture/reviewer','fixture/second']:['fixture/reviewer'],
        knowledge:spec.knowledge && arm!=='knowledge-off'?'approved-fixture':'off',history:'fresh-project',
        scope,budgets:{usd:budgetUsd??null,durationMs:maxDuration},provider:'fixture',thinking:'off',
        runtime:{workflowVersion,fixtureDigest,platform:process.platform,arch:process.arch,git:git(repo,'--version'),
          ...(project?{projectScopeDigest,gateInputs,projectGates:project.gates.map(gate=>gate.name),
            ...(browserGate?{browserVerifier:behaviorImplementation}:{})}:{})}},
      metrics:taskMetrics(null)};
    const resultPath=join(output,id+'.json');
    await atomicJson(resultPath,execution);
    let session,task,statePath,activeWorktree=false;
    try {
      if (raw) {
        await mkdir(raw,{mode:0o700});
        await atomicJson(join(raw,'contract.json'),project ?? {scenario:name,spec,scope,checkBody,baseline});
      }
      git(repo,'worktree','add','-qb','case-'+id,cwd,baseline);
      activeWorktree=true;
      if (arm==='negative') for (const [file,body] of Object.entries(edits)) await writeFile(join(cwd,file),body);
      await mkdir(directory,{mode:0o700});
      const state=join(directory,'state'), config=join(directory,'config.json'), vault=join(directory,'vault');
      statePath=join(projectDirectory(state,cwd),'current.json');
      const behavior={name:'Behavior',argv:[process.execPath,gatePath,name]};
      const gates=project?.gates ?? (spec.security ? [behavior,{...behavior,name:'Security',tier:'security'}] : [behavior]);
      const caseEnv={...env,PI_DEV_WORKFLOW_CONFIG:config,PI_DEV_WORKFLOW_STATE_DIR:state,
        PI_DEV_EVAL_CASE:name,PI_DEV_EVAL_ARM:arm,PI_DEV_FIXTURE_BUDGET_PRICING:budgetUsd?'1':'0'};
      if (project) {
        caseEnv.PI_DEV_EVAL_REFERENCE=JSON.stringify(spec);
        caseEnv.PI_DEV_PROJECT_SCOPE=JSON.stringify(scope);
      }
      if (['knowledge-on','knowledge-off'].includes(arm) || spec.knowledge) caseEnv.PI_DEV_EVAL_EXPECT_NOTE=arm==='knowledge-off'?'0':'1';
      if (['skill-on','skill-off'].includes(arm)) caseEnv.PI_DEV_EVAL_EXPECT_SKILL=arm==='skill-on'?'1':'0';
      const settings={allowProviders:['fixture'],allowSwarm:true,ponytail:{enabled:arm!=='ponytail-off'},
        models:{byRole:{worker:['fixture/reviewer'],...(arm==='role-split'?{'worker-2':['fixture/second']}:{})}},
        autopilot:{scopes:{[cwd]:{files:scope}},maxDurationMs:maxDuration,...(budgetUsd?{budgetUsd}:{})},
        gates:{[cwd]:gates},...(spec.knowledge && arm!=='knowledge-off' ? {obsidian:{workspace:cwd,vault,project:'eval'}} : {})};
      if(settings.obsidian){
        const notes=join(vault,'Pi-Dev','eval');
        await mkdir(notes,{recursive:true,mode:0o700});
        await writeFile(join(notes,'retry.md'),'# Retry\n\n'+knowledgeText+'\n');
      }
      await atomicJson(config,settings);
      if (baselineOnly) {
        execution.resultScope='baseline behavior gate only';
      } else {
        session=startPi(cwd,caseEnv,plain,raw);
        if(settings.obsidian) await session.command('prompt',{message:'/learn knowledge approve {"file":"retry.md","kind":"constraint","terms":["retry policy"]}'});
        if(arm==='skill-on') {
          const response=await session.command('prompt',{message:'/dev-skills install superpowers-debug '+upstream});
          if(!response.notes.some(note=>note.includes('installed '))) throw new Error('pinned-skill-installation');
        }
        const command=plain ? spec.task : '/dev --auto '+(arm==='single'?'--single ':'')+
          (spec.browserGate?'--task=ui ':'')+spec.task;
        await session.command('prompt',{message:command},plain);
        if(plain){
          const { result }=await session.command('get_session_stats');
          let exit=0;
          execution.resultScope='behavior gate only';
          if (!project) {
            try {execFileSync(process.execPath,[gatePath,name],{cwd,env:caseEnv,stdio:'ignore',timeout:10000});}
            catch(cause){exit=Number.isInteger(cause.status)?cause.status:null;}
            execution.gates=[{name:behavior.name,exitCode:exit}];
            execution.status=exit===0?'gate-passed':'gate-failed';
          }
          const {tools,requests}=session.counters(), stats=result.data?.tokens, diff=diffMetrics(cwd,baseline,scope);
          if (project) {
            const {result:state}=await session.command('get_state');
            const model=state.data?.model;
            execution.modelRecords=[{provider:model?.provider,modelId:model?.id,
              thinking:state.data?.thinkingLevel,requestCount:requests,role:'main'}];
          }
          execution.metrics={...taskMetrics(null),modelCalls:requests,toolCalls:tools,
            tokenUsage:stats && Number.isFinite(stats.input) ? stats : 'unknown',
            reportedCost:Number.isFinite(result.data?.cost)?result.data.cost:'unknown', selectedAgents:['main'],
            selectedModels:['fixture/reviewer'],changedFiles:diff.files,addedLines:diff.added,deletedLines:diff.deleted,unrelatedChanges:diff.unrelatedChanges,
            failureReason:exit===0?null:'behavior gate'};
        } else {
          task=await readJson(statePath);
          if(!task) throw new Error('workflow-state-missing');
          execution.status=task.automation?.paused && task.phase!=='accepted' ? 'paused' : task.phase;
          execution.taskId=task.id;
          execution.workflowStatus=task.phase;
          execution.taskEvidence=acceptanceProjection(task);
          execution.taskAccepted=taskMetrics(task).accepted;
          execution.execution=task.execution;
          execution.gitVersion=task.acceptance?.commit ?? task.verified?.commit;
          execution.gates=task.runs?.map(run=>({commit:run.commit,diffHash:run.diffHash,
            rows:run.rows.map(row=>({name:row.name,tier:row.tier,exitCode:row.exitCode,ok:row.ok}))}));
          execution.modelRecords=task.modelCalls?.map(({provider,modelId,role,phase,thinking,ponytail,requestCount,estimatedCost,result,tokenUsage,toolCalls,selectionReason})=>
            ({provider,modelId,role,phase,thinking,ponytail,requestCount,estimatedCost,result,tokenUsage,toolCalls,selectionReason}));
          execution.skillRecords=task.skillUse;
          execution.knowledgeRecords=task.knowledgeUse?.map(({file,version,status,phase,role})=>({file,version,status,phase,role}));
          execution.workerJobs=task.swarmRuns?.at(-1)?.worktrees?.map(({jobId,executionState,criteria})=>({jobId,executionState,criteria}));
          execution.metrics=taskMetrics(task,diffMetrics(cwd,baseline,scope));
        }
      }
      if (project) {
        const {revision,rows}=await runCommonGates(cwd,baseline,env,scope,execution,raw);
        execution.commonRevision=revision;
        execution.commonGates=rows;
        const passed=rows.length===gates.length && rows.every(row=>row.exitCode===0);
        if (plain || baselineOnly) {
          execution.status=passed?'gate-passed':'gate-failed';
          execution.metrics.failureReason=passed?null:'shared project gate';
        }
        if (execution.taskAccepted===true && (!passed || execution.taskEvidence.acceptance.commit!==revision.commit ||
            execution.taskEvidence.acceptance.diffHash!==revision.diffHash)) {
          execution.integrityIssues=['workflow-common-gate-mismatch'];
        }
      }
      execution.runnerStatus='completed';
    } catch(cause) {
      execution.status=controller.signal.aborted?'interrupted':'harness-failed';
      execution.runnerStatus=execution.status;
      execution.failureReason=controller.signal.aborted ? 'operator-interrupted' :
        /^(pi-(exit|timeout|rpc|launch)|workflow-state-missing|pinned-skill-installation|project-scope-changed|project-gate-changed-revision|project-gate-input-changed)$/.test(cause.message) ?
          cause.message : typeof cause.code==='string' ? cause.code : 'harness-error';
      if(session) { await session.close(); session=undefined; }
      if(activeWorktree) {
        try {
          if (statePath) task ??= await readJson(statePath);
          execution.taskId=task?.id;
          execution.workflowStatus=task?.phase;
          execution.taskEvidence=acceptanceProjection(task);
          execution.taskAccepted=taskMetrics(task).accepted;
          execution.metrics=taskMetrics(task,diffMetrics(cwd,baseline,scope));
        } catch { /* leave unknown */ }
      }
      execution.metrics={...execution.metrics,accepted:'unknown',firstPass:'unknown',failureReason:execution.failureReason};
    } finally {
      const exitCode=session ? await session.close() : undefined;
      if (execution.runnerStatus==='completed' && (controller.signal.aborted || session && exitCode!==0)) {
        execution.runnerStatus=execution.status=controller.signal.aborted?'interrupted':'harness-failed';
        execution.failureReason=controller.signal.aborted?'operator-interrupted':'pi-close-failed';
        execution.metrics={...execution.metrics,accepted:'unknown',firstPass:'unknown',failureReason:execution.failureReason};
      }
      execution.wallElapsedMs=Math.round(performance.now()-begin);
      if (raw && task) await atomicJson(join(raw,'task.json'),task);
      await atomicJson(resultPath,execution);
      console.log(JSON.stringify({scenario:name,arm,status:execution.status,taskId:execution.taskId,baseline,
        accepted:execution.metrics.accepted,commonGates:execution.commonGates,result:resultPath,failure:execution.metrics.failureReason,execution:execution.execution}));
    }
    if(execution.status==='harness-failed') process.exitCode=1;
  }
  if(controller.signal.aborted) process.exitCode=130;
} finally {
  await rm(root,{recursive:true,force:true});
}
