import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { projectDirectory } from '../extensions/engine.mjs';
import { evaluationRuns } from '../extensions/evaluation.mjs';

const [pi, origin, chrome, output] = process.argv.slice(2);
if (![pi,origin,chrome,output].every(path=>path && isAbsolute(path))) {
  throw new Error('Usage: node scripts/test-regression.mjs /pi /Playwright-Cart /Chrome /new-output-dir');
}
await mkdir(output,{mode:0o700});
const evidenceDir=join(output,'project-runs');
const configPath=join(output,'workflow-config.json');
const transcript=[];
const exec=promisify(execFile);
const baseline = '256d7799cd7be04d6ec7aefd0f608c9bc692e855';
const file = 'packages/e2e/demo-app/index.html', gate = 'Project browser E2E';
const root = await realpath(await mkdtemp(join(tmpdir(),'pi-dev-regression-rpc-')));
const cwd = join(root,'repo'), home = join(root,'home'), agent = join(root,'agent');
const env = {PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:home,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
  PI_CODING_AGENT_DIR:agent,PI_OFFLINE:'1',PI_DEV_WORKFLOW_STATE_DIR:join(root,'state'),PI_DEV_WORKFLOW_CONFIG:configPath};
const git = (...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const release = fileURLToPath(new URL('../',import.meta.url));
let child;

try {
  await Promise.all([cwd,home,agent].map(path=>mkdir(path)));
  git('init','-q','-b','regression-test');
  git('-c','protocol.file.allow=always','fetch','-q','--depth=1',origin,baseline);
  git('checkout','-q','-b','browser-check','FETCH_HEAD');
  const page = join(cwd,file), original = await readFile(page,'utf8');
  const fixed = original.replace('data-testid="todo-input" type="text"', 'data-testid="todo-input" aria-label="Todo item" type="text"');
  assert.notEqual(fixed,original);
  async function commit(html,label) {
    await writeFile(page,html);
    git('add','--',file);
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm',label);
    return git('rev-parse','HEAD');
  }
  const from='data-testid="todo-input" type="text"';
  const to='data-testid="todo-input" aria-label="Todo item" type="text"';
  const program=join(release,'scripts','browser-behavior.mjs');
  const contractPath=join(output,'project-contract.json');
  await writeFile(contractPath,JSON.stringify({id:'playwright-cart-todo-behavior',baseline,
    objective:'Add an accessible name Todo item to the existing todo input without changing keyboard or button behavior.',
    files:[file],browserGate:gate,gates:[{name:gate,argv:[process.execPath,program,chrome,file,'Todo item']}],
    gateInputs:[program,join(release,'extensions','regression.mjs'),join(release,'evaluation','browser','package-lock.json'),chrome],
    reference:[{path:file,from,to}],negativeReference:[{path:file,from,to:to.replace('Todo item','Unrelated label')}]
  },null,2)+'\n');
  const suiteArgs=(arm,count)=>[join(release,'scripts','evaluate.mjs'),pi,'project-'+arm,evidenceDir,cwd,contractPath,String(count)];
  await Promise.all([['workflow',3],['plain',2],['baseline',1],['negative',1]].map(async ([arm,count])=>{
    const result=await exec(process.execPath,suiteArgs(arm,count),{cwd,env:{...env,PI_DEV_EVAL_RAW:'1'},timeout:300000,maxBuffer:4*1024*1024});
    await writeFile(join(output,'project-'+arm+'.log'),result.stdout+result.stderr);
  }));
  const result=await exec(process.execPath,[join(release,'scripts','evaluate.mjs'),'--compare-project',evidenceDir],{cwd,env});
  await writeFile(join(output,'comparison.json'),result.stdout);
  const rows=await evaluationRuns(evidenceDir);
  const contract=rows.find(row=>row.arm==='workflow' && row.metrics.accepted===true)?.contract;
  assert.ok(contract);
  const positive = await commit(fixed,'Name the input');
  const reuse = await commit(fixed.replace('<h1>Todo</h1>','<h1>Todo list</h1>'),'Follow-up project revision');
  const fixtureConfig={requireAgentReview:true,allowProviders:['fixture'],
    gates:{[cwd]:[{name:'Project unit check',argv:[process.execPath,'-e',
      "if (!require('node:fs').readFileSync('packages/e2e/demo-app/index.html','utf8').includes('aria-label=\"Todo item\"')) process.exit(1);"]}]}};
  await writeFile(configPath,JSON.stringify(fixtureConfig,null,2));
  child = spawn(pi,['--mode','rpc','--no-session','--offline','--approve','--no-extensions','--no-skills','--no-context-files',
    '-e',join(release,'extensions','index.ts'),'-e',join(release,'scripts','fixtures','provider.ts'),'--provider','fixture','--model','reviewer'],
    {cwd,env,stdio:['pipe','pipe','pipe']});
  const messages = createInterface({input:child.stdout});
  let active, sequence=0, stderr='';
  child.stderr.setEncoding('utf8').on('data',part=>{stderr=(stderr+part).slice(-2000);transcript.push({direction:'stderr',line:part});});
  const send=line=>{transcript.push({direction:'stdin',line});child.stdin.write(JSON.stringify(line)+'\n');};
  const stopped = new Promise(resolve=>child.once('close',resolve));
  messages.on('line',line=>{
    transcript.push({direction:'stdout',line});
    const row=JSON.parse(line);
    if (row.type==='extension_ui_request' && row.method==='notify') active?.notices.push(row.message);
    if (row.type==='extension_ui_request' && row.method==='confirm') {
      if (active) active.confirmations++;
      send({id:row.id,type:'extension_ui_response',confirmed:active?.approve===true});
    }
    if (row.type==='response' && row.id===active?.id) active.finish(row);
  });
  async function ask(message, expected, approve = false, confirmations = 0) {
    const id='regression-'+ ++sequence;
    const notices=[];
    const reply=await new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(null),45000);
      active={id,notices,approve,confirmations:0,finish:row=>{clearTimeout(timer);resolve(row);}};
      send({id,type:'prompt',message});
    });
    assert.equal(reply?.success,true,stderr);
    const text=notices.join('\n');
    assert.match(text,expected,message.split(' ').slice(0,3).join(' ')+'\n'+text+'\n'+stderr);
    assert.equal(active.confirmations,confirmations);
    return text;
  }
  const request={file,name:'Todo item',gate,baseline,contract,evidenceDir:await realpath(evidenceDir),chrome};
  const manual=JSON.parse(await ask('/learn regression propose '+JSON.stringify(request),/operator-proposed/));
  assert.equal(manual.origin,'operator-proposed');
  const same=JSON.parse(await ask('/learn regression propose '+JSON.stringify(request),/operator-proposed/));
  assert.equal(same.id,manual.id);
  const changed=JSON.parse(await ask('/learn regression propose '+JSON.stringify({...request,gate:'Another gate'}),/operator-proposed/));
  assert.notEqual(changed.id,manual.id);
  await ask('/dev-optimize apply '+changed.id,/当前状态不允许/);
  const [proposal]=JSON.parse(await ask('/learn regression discover '+JSON.stringify({evidenceDir,chrome}),/evidence-derived/));
  assert.equal(proposal.origin,'evidence-derived');
  assert.ok(proposal.sourceAssessment.observations.some(row=>row.kind==='baseline-negative'));
  assert.ok(proposal.sourceAssessment.observations.some(row=>row.kind==='expected-negative'));
  const id=proposal.id;
  assert.equal(proposal.sourceEvidence.length,3);
  await ask('/dev-optimize apply '+id,/当前状态不允许/);
  await ask('/ship --regression',/没有执行补充检查/);
  await ask('/learn regression evaluate '+id+' '+positive+' '+baseline,/^$/,false,1);
  const evaluated=JSON.parse(await ask('/learn regression evaluate '+id+' '+positive+' '+baseline,/"status": "evaluated"/,true,1));
  assert.equal(evaluated.evaluation.positive.outcome,'passed');
  assert.equal(evaluated.evaluation.negative.outcome,'named-textbox-missing');
  await ask('/dev-optimize apply '+id,/"status": "active"/,true,1);
  const later=JSON.parse(await ask('/ship --regression',/"ok":true/,true,1));
  assert.equal(later.commit,reuse);
  await ask('/dev --manual Update README docs',/requirements/);
  const unrelated=await ask('/dev-state --audit',/requirements/);
  assert.ok(!unrelated.includes(id));
  await ask('/dev-abandon',/abandoned/,true,1);
  await ask('/dev --manual Update accessibility for Todo item',/"role":"suggested"/);
  await ask('/dev-abandon',/abandoned/,true,1);
  const workState=projectDirectory(env.PI_DEV_WORKFLOW_STATE_DIR,cwd);
  async function formal(expected, explanation) {
    const opened=await ask('/dev --manual --require-browser='+id+' Verify Todo item keyboard behavior',expected,true,1);
    if (explanation==='reject-revoked') return opened;
    assert.match(opened,/"role":"required"/);
    await ask('/dev-advance {"scope":"Todo input","criteria":["Keyboard inserts a todo item"]}',/design/);
    await ask('/dev-advance {"design":"Preserve existing form","rollback":"Revert the candidate change"}',/planning/);
    await ask('/dev-advance {"steps":["Inspect and verify the current page"]}',/development/);
    return ask('/dev-advance {"implementation":"Inspect the current committed input and keyboard behavior"}',
      explanation==='pass'?/· review ·/:/· development ·/,true,1);
  }
  await formal(/requirements/,'pass');
  await ask('/dev-agent-review '+JSON.stringify({files:[file]}),/PASS/,true,1);
  await ask('/dev-advance {"reviewer":"Fixture operator","evidence":"Reviewed the independent report and both gate receipts","accept":true}',/learning/);
  await ask('/dev-advance {"disposition":"defer","note":"No additional experience required for this fixture"}',/accepted/);
  const accepted=JSON.parse(await readFile(join(workState,'current.json'),'utf8'));
  assert.equal(accepted.phase,'accepted');
  assert.deepEqual(accepted.acceptance.verification.rows.map(row=>row.exitCode),[0,0]);
  assert.ok(accepted.acceptance.review.results.every(row=>row.verdict==='PASS'));
  await cp(join(workState,'current.json'),join(output,'formal-positive-task.json'));
  const isolated=join(root,'isolated-formal-worktree');
  git('worktree','add','--detach','-q',isolated,reuse);
  try {
    const [command,...argv]=accepted.requiredBrowserGate.argv;
    const {stdout,stderr}=await exec(command,argv,{cwd:isolated,env,timeout:25000});
    const observed=JSON.parse(stdout);
    assert.equal(observed.exitCode,0);
    await writeFile(join(output,'isolated-formal-gate.json'),JSON.stringify({
      worktree:isolated,commit:reuse,command,argv,exitCode:0,observation:observed,stderr
    },null,2));
  } finally { git('worktree','remove',isolated); }
  const broken = await commit(fixed.replace("e.key === 'Enter'","e.key === 'Escape'"),'Follow-up loses Enter behavior');
  await formal(/requirements/,'fail');
  const failed=JSON.parse(await readFile(join(workState,'current.json'),'utf8'));
  const failure=failed.runs.at(-1);
  assert.equal(failure.commit,broken);
  assert.equal(failed.phase,'development');
  assert.equal(failure.rows.at(-1).exitCode,1);
  assert.ok(failed.requiredBrowserGate);
  assert.deepEqual(failure.rows.map(row=>row.exitCode),[0,1]);
  await cp(join(workState,'current.json'),join(output,'formal-negative-task.json'));
  await ask('/dev-abandon',/abandoned/,true,1);
  await ask('/ship --regression',/没有执行补充检查/);
  await ask('/dev-optimize apply '+id,/当前状态不允许/);
  await ask('/learn regression evaluate '+id+' '+positive+' '+baseline,/"status": "evaluated"/,true,1);
  await ask('/dev-optimize apply '+id,/"status": "active"/,true,1);
  await ask('/dev-optimize rollback '+id,/"status": "revoked"/,true,1);
  await ask('/dev --manual --require-browser='+id+' Verify Todo item behavior',/尚未批准、已失效/,true,0);
  await cp(join(workState,'browser-regressions'),join(output,'candidates'),{recursive:true});
  await ask('/ship --regression',/没有执行补充检查/);
  const sources=(await evaluationRuns(evidenceDir)).filter(row=>proposal.sourceEvidence.some(source=>source.runId===row.id))
    .map(row=>({runId:row.id,taskId:row.taskId,baseline:row.baseline,contract:row.contract,measurement:row.measurement,
      piVersion:row.piVersion,gate:row.commonGates.find(check=>check.name===gate),revision:row.commonRevision}));
  const {positive:pass,negative:negative,benefit}=evaluated.evaluation;
  const record={pi:execFileSync(pi,['--version'],{cwd,env,encoding:'utf8'}).trim(),baseline,sources,
    version:proposal.proposedVersion,independent:{positive:pass,negative,benefit},applied:later,failed,reproved:true,revoked:true};
  await writeFile(join(output,'receipt.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  console.log('PASS real Pi RPC and browser: nomination, approval boundaries, positive/negative evaluation, reuse, stale, and rollback.');
  child.stdin.end();
  assert.equal(await stopped,0);
} finally {
  await writeFile(join(output,'candidate-pi-rpc.jsonl'),transcript.map(row=>JSON.stringify(row)).join('\n')+'\n');
  child?.kill();
  await rm(root,{recursive:true,force:true});
}
