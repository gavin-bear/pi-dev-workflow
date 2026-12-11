// Actual runtime -> Swarm -> worktree -> guarded CLI, offline deterministic Agent.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,realpath,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTask} from '../extensions/engine.mjs';
import {createAutopilotIO} from '../extensions/autopilot-runtime.mjs';
import {browserServerPlan,startBrowserServer,isolatedBrowserConfig} from '../extensions/browser-server.mjs';
const [chrome,out]=process.argv.slice(2);
await mkdir(out,{recursive:true});
const root=await realpath(await mkdtemp(join(tmpdir(),'pdw-worker-browser-'))),cwd=join(root,'project'),trees=join(root,'trees');
await mkdir(cwd);await mkdir(trees);
const git=(...args)=>execFileSync('/usr/bin/git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{cwd,encoding:'utf8'}).trim();
const files=['one.html','two.html'];
for(const file of files)await writeFile(join(cwd,file),'<p>Baseline '+file+'</p>');
await writeFile(join(cwd,'server.mjs'),`import {createServer} from 'node:http';import {readFileSync} from 'node:fs';
createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(readFileSync(req.url==='/two'?'two.html':'one.html'));}).listen(Number(process.env.PORT),'127.0.0.1');`);
git('init','-q','--template=');git('add','.');git('commit','-qm','baseline');
const baseline=git('rev-parse','HEAD');
const server=await isolatedBrowserConfig({argv:[process.execPath,'server.mjs'],inputs:['server.mjs'],port:43210,ready:'/',routes:['/one','/two'],startupMs:8000,lifetimeMs:60000});
const {createBrowserExploration,explorationRuntime}=await import('../extensions/browser-exploration.mjs');
const runtime=await explorationRuntime(chrome);assert.ok(runtime);
const mainEvents=[];
const mainService=await startBrowserServer(await browserServerPlan(cwd,server),server,{home:root,observe:row=>mainEvents.push(row)});
const model={provider:'fixture',id:'local',reasoning:false,input:['text'],contextWindow:32000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}};
const executed=[];
class Agent {
 constructor(options){this.options=options;this.state={messages:[]};}
 abort(){}
 async prompt(raw){
  const job=JSON.parse(raw);assert.ok(job.jobId);
  await this.options.streamFn(model,{},{});
  const tools=this.options.initialState.tools,tool=name=>tools.find(row=>row.name===name),file=job.writeFiles[0];
  const result=await tool('read_review_file').execute('read',{path:file});assert.ok(!result.isError);
  const browser=tool('explore_approved_page');
  if(browser){
   assert.ok(job.skills.some(row=>row.name==='playwright-cli'));
   const call=async input=>(await browser.execute('explore',input)).content[0].text;
   assert.match(await call({action:'open',route:file==='one.html'?'/one':'/two'}),/Opened/);
   assert.match(await call({action:'snapshot'}),new RegExp('Baseline '+file));
   executed.push({jobId:job.jobId,browser:true,file});
  }else {assert.ok(!job.skills?.some(row=>row.name==='playwright-cli'));executed.push({jobId:job.jobId,browser:false,file});}
  assert.ok(!(await tool('write_worker_file').execute('write',{path:file,content:'<p>Updated '+file+'</p>'})).isError);
  this.state.messages.push({role:'assistant',stopReason:'stop',content:[{type:'text',text:'Implemented scoped file'}],usage:{input:10,output:10,cacheRead:0,cacheWrite:0,cost:{total:0}}});
 }
}
const jobs=files.map((file,i)=>({jobId:'job'+i,objective:'Update '+file,dependencies:[],readFiles:[file],writeFiles:[file],createFiles:[],acceptanceCriteria:[{description:'Updated content',path:file,contains:'Updated '+file}],requiredCapabilities:[],estimatedBudget:2}));
try {
 const reuse={...server,reuseExisting:true},events=[],controller=new AbortController();
 const explorer=createBrowserExploration({cwd,files,runtime,serverPlan:await browserServerPlan(cwd,reuse),serverConfig:reuse,
   signal:controller.signal,observe:row=>events.push(row)});
 try {
   assert.match((await explorer.tool.execute('open',{action:'open',route:'/one'})).content[0].text,/Opened/);
   assert.match((await explorer.tool.execute('snapshot',{action:'snapshot'})).content[0].text,/Baseline one.html/);
 }finally{controller.abort();await explorer.close();}
 await mainService.check();assert.match(await (await fetch(mainService.origin)).text(),/Baseline one.html/);
 assert.deepEqual(events.filter(row=>row.action==='server').map(row=>row.state),['reused','released']);
 await writeFile(join(out,'reuse-existing.json'),JSON.stringify({externalRequests:0,events,mainEvents,originalServiceAlive:true},null,2));
 console.log('reuse-existing passed');
 for(const scenario of ['approve-both','deny-second','approval-timeout']){
  executed.length=0;
  const task=createTask({taskText:'Update browser pages',runMode:'auto',mode:'normal'},{kind:'feature',risk:false},baseline);
  task.phase='development';task.planningReads=files;task.outputs.planning={steps:['Update scoped pages'],jobs};
  let active=0,maxActive=0;const approvals=[];
  const io=await createAutopilotIO({task,cwd,config:{allowProviders:['fixture'],allowSwarm:true,swarm:{maxParallel:2,timeoutMs:scenario==='approval-timeout'?1500:60000},autopilot:{scopes:{[cwd]:{files}}},projects:{[cwd]:{browser:{chrome,files,server}}}},gates:[{name:'Local check',argv:[process.execPath,'-e','process.exit(0)']}],Agent,worktreeRoot:trees,
    capabilities:{browser:{mode:'on',eligible:true}},ctx:{model,scopedModels:[],isProjectTrusted:()=>true,modelRegistry:{getAvailable:()=>[model],streamSimple:()=>({})}},save:async()=>{},
    confirm:async(kind,detail,signal)=>{
      if(kind!=='browser-exploration')return kind!=='gate-execution' && kind!=='integration-gates';
      active++;maxActive=Math.max(maxActive,active);approvals.push({jobId:detail.jobId,root:detail.serverPlan.cwd,port:detail.serverPlan.port});
      try{
        if(scenario==='approval-timeout')await new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
        await new Promise(resolve=>setTimeout(resolve,150));
        return scenario!=='deny-second'||detail.jobId!=='job1';
      }finally{active--;}
    }});
  await assert.rejects(io.develop(),cause=>cause.code==='environment'); // withhold integration-gates approval; timeout also keeps development paused
  await writeFile(join(out,scenario+'-raw.json'),JSON.stringify(task,null,2));
  assert.equal(maxActive,1);assert.equal(active,0);
  assert.ok(task.modelCalls.every(row=>row.phase==='development' && row.settled));
  const authorized=task.specialtyTools?.filter(row=>row.state==='authorized')??[];
  if(scenario==='approval-timeout'){
    assert.equal(executed.length,0);assert.equal(authorized.length,0);
    assert.ok(task.modelCalls.every(row=>row.settled && row.requests===0));assert.equal(task.swarmRuns.at(-1).status,'timed-out');
  }else{
    assert.equal(approvals.length,2);assert.notEqual(approvals[0].port,approvals[1].port);
    assert.ok(approvals.every(row=>row.root!==cwd));
    assert.equal(executed.length,2);
    assert.equal(executed.filter(row=>row.browser).length,scenario==='approve-both'?2:1);
    assert.equal(authorized.length,scenario==='approve-both'?2:1);
    if(scenario==='deny-second')assert.ok(task.specialtyTools.some(row=>row.jobId==='job1'&&row.state==='denied'));
    const started=task.specialtyTools.filter(row=>row.action==='server'&&row.state==='started');
    assert.equal(started.length,authorized.length);
    for(const row of started)assert.throws(()=>process.kill(row.pid,0),{code:'ESRCH'});
    assert.ok(task.swarmRuns.at(-1).worktrees.every(row=>row.criteria?.every(item=>item.status==='text-matched')));
  }
  assert.equal(git('rev-parse','HEAD'),baseline);
  await mainService.check();assert.match(await (await fetch(mainService.origin)).text(),/Baseline one.html/);
  await writeFile(join(out,scenario+'.json'),JSON.stringify({measurement:'actual-runtime-swarm-cli-deterministic-agent',externalRequests:0,approvals,maxActive,executed:[...executed],task},null,2));
  console.log(scenario+' passed');
 }
}finally{await mainService.close();await rm(root,{recursive:true,force:true});}
