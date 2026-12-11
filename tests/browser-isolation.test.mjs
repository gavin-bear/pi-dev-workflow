import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {browserServerPlan,startBrowserServer,isolatedBrowserConfig} from '../extensions/browser-server.mjs';
const git=(cwd,...args)=>execFileSync('/usr/bin/git',['-c','user.name=Test','-c','user.email=test@example.invalid','-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{cwd});
async function project(t) {
  const root=await realpath(await mkdtemp(join(tmpdir(),'pdw-isolation-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(join(root,'server.mjs'),`import {createServer} from 'node:http';import {readFileSync} from 'node:fs';
createServer((_req,res)=>res.end(readFileSync('page.html'))).listen(Number(process.env.PORT),'127.0.0.1');`);
  await writeFile(join(root,'page.html'),'<p>Main checkout</p>');
  git(root,'init','-q','--template=');git(root,'add','.');git(root,'commit','-qm','baseline');
  return root;
}
const config={argv:[process.execPath,'server.mjs'],inputs:['server.mjs'],port:43210,ready:'/',routes:['/'],startupMs:5000,lifetimeMs:20000};
test('dynamic workers use distinct worktrees and ports; cancellation preserves sibling and main services',async t=>{
  const cwd=await project(t), dirs=[join(cwd,'one'),join(cwd,'two')], services=[], rows=[];
  const mainConfig=await isolatedBrowserConfig(config);
  const main=await startBrowserServer(await browserServerPlan(cwd,mainConfig),mainConfig,{home:cwd,observe:()=>{}});
  t.after(()=>main.close());
  for (const [i,dir] of dirs.entries()) {
    git(cwd,'worktree','add','--detach',dir,'HEAD');
    await writeFile(join(dir,'page.html'),'<p>Worker '+i+'</p>');
    const cfg=await isolatedBrowserConfig(config),plan=await browserServerPlan(dir,cfg);
    const controller=new AbortController();
    const service=await startBrowserServer(plan,cfg,{home:dir,signal:controller.signal,observe:row=>rows.push(row)});
    t.after(()=>service.close());services.push({service,controller,plan});
    assert.equal(await (await fetch(service.origin)).text(),'<p>Worker '+i+'</p>');
  }
  assert.notEqual(services[0].service.origin,services[1].service.origin);
  services[0].controller.abort();await services[0].service.close();
  await assert.rejects(fetch(services[0].service.origin));
  await services[1].service.check();
  await main.check();assert.equal(await (await fetch(main.origin)).text(),'<p>Main checkout</p>');
  assert.equal(await (await fetch(services[1].service.origin)).text(),'<p>Worker 1</p>');
  assert.equal(rows.filter(row=>row.state==='started').length,2);
  await assert.rejects(isolatedBrowserConfig({...config,argv:[process.execPath,'server.mjs','--port=43210']}),/\{port\}/);
});
test('approved existing service survives release and cancellation; wrong worktree and changed inputs are refused',async t=>{
  const cwd=await project(t),cfg=await isolatedBrowserConfig(config);
  const child=spawn(process.execPath,['server.mjs'],{cwd,env:{...process.env,PORT:String(cfg.port)},stdio:'ignore'});
  t.after(()=>child.kill());
  for(let i=0;i<50;i++){if(await fetch('http://127.0.0.1:'+cfg.port).then(r=>r.ok).catch(()=>false))break;await new Promise(r=>setTimeout(r,50));}
  const reuse={...cfg,reuseExisting:true},plan=await browserServerPlan(cwd,reuse),rows=[];
  assert.deepEqual(plan.existing.map(row=>row.pid),[child.pid]);
  const controller=new AbortController();
  const service=await startBrowserServer(plan,reuse,{home:cwd,signal:controller.signal,observe:row=>rows.push(row)});
  await service.check();controller.abort();await service.close();
  assert.equal(await (await fetch(service.origin)).text(),'<p>Main checkout</p>');
  assert.deepEqual(rows.map(row=>row.state),['reused','released']);
  const other=await project(t);
  await assert.rejects(browserServerPlan(other,reuse),/another worktree/);
  const watching=await startBrowserServer(plan,reuse,{home:cwd,observe:()=>{}});
  const oldExit=once(child,'exit');child.kill();await oldExit;
  const replacement=spawn(process.execPath,['server.mjs'],{cwd,env:{...process.env,PORT:String(cfg.port)},stdio:'ignore'});
  t.after(()=>replacement.kill());
  for(let i=0;i<50;i++){if(await fetch(service.origin).then(r=>r.ok).catch(()=>false))break;await new Promise(r=>setTimeout(r,50));}
  await assert.rejects(watching.check(),/changed/);await watching.close();
  assert.equal(await (await fetch(service.origin)).text(),'<p>Main checkout</p>');
  await writeFile(join(cwd,'server.mjs'),'// changed');
  await assert.rejects(startBrowserServer(plan,reuse,{home:cwd,observe:()=>{}}),/changed/);
  assert.equal(await (await fetch(service.origin)).text(),'<p>Main checkout</p>');
  const exit=once(replacement,'exit');replacement.kill();await exit;
});

test('workflow approvals serialize callers and propagate cancellation to the pending UI',async t=>{
  const {createAutopilotIO}=await import('../extensions/autopilot-runtime.mjs');
  const {createTask}=await import('../extensions/engine.mjs');
  const cwd=await project(t),baseline=execFileSync('/usr/bin/git',['rev-parse','HEAD'],{cwd,encoding:'utf8'}).trim();
  const task=createTask({taskText:'Update page',runMode:'auto',mode:'normal'},{kind:'feature',risk:false},baseline);
  const controller=new AbortController();let active=0,maxActive=0,uiClosed=false;const shown=[];
  const io=await createAutopilotIO({task,cwd,config:{},gates:[],save:async()=>{},ctx:{scopedModels:[],modelRegistry:{getAvailable:()=>[]}},
    confirm:async(kind,_detail,signal)=>{
      active++;maxActive=Math.max(maxActive,active);shown.push(kind);
      try {await new Promise((resolve,reject)=>{
        if(kind==='held')signal.addEventListener('abort',()=>{uiClosed=true;reject(signal.reason);},{once:true});
        else setTimeout(resolve,20);
      });return true;}finally{active--;}
    }});
  const first=io.confirm('first',{}),second=io.confirm('second',{});
  assert.deepEqual(await Promise.all([first,second]),[true,true]);assert.equal(maxActive,1);
  const held=io.confirm('held',{},controller.signal),queued=io.confirm('queued',{},controller.signal);
  await new Promise(resolve=>setTimeout(resolve,10));controller.abort();
  assert.deepEqual((await Promise.allSettled([held,queued])).map(row=>row.status),['rejected','rejected']);
  assert.ok(uiClosed);assert.equal(active,0);assert.deepEqual(shown,['first','second','held']);
});
