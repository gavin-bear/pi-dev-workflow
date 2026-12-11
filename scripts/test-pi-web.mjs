// Real pinned Pi Web host + actual workflow; model responses are deterministic and offline.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { projectDirectory } from '../extensions/engine.mjs';
const [host,chrome,output]=process.argv.slice(2);
if (![host,chrome,output].every(value=>isAbsolute(value ?? ''))) throw new Error('Usage: node scripts/test-pi-web.mjs /pinned-built-pi-web /Chrome /evidence');
const workflow=fileURLToPath(new URL('../',import.meta.url));
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:host,encoding:'utf8'}).trim(),'2ca2638e95d3381ae7f4a6404a63b09f031be2f3');
execFileSync('git',['apply','--reverse','--check',join(workflow,'patches/pi-web/chat-workflow.patch')],{cwd:host});
const {chromium}=await import(pathToFileURL(join(host,'node_modules/playwright/index.mjs')));
const root=await realpath(await mkdtemp(join(tmpdir(),'pi-web-real-workflow-')));
const agent=join(root,'agent'), cwd=join(root,'project'), state=join(root,'state'), home=join(root,'home');
await Promise.all([agent,cwd,state,home,output].map(path=>mkdir(path,{recursive:true})));
const config=join(root,'config.json');
const control=join(root,'gate-control');
const gateMarker=join(root,'gate-running.json');
const delayControl=join(root,'model-delay');await writeFile(delayControl,'off');
await writeFile(control,'pass');
const browserMarker=join(root,'browser-request.json');
const browserProbe=createServer();await new Promise(resolve=>browserProbe.listen(0,'127.0.0.1',resolve));
const browserPort=browserProbe.address().port;await new Promise(resolve=>browserProbe.close(resolve));
await writeFile(join(cwd,'page.html'),'<p>Browser stop fixture</p>');
await writeFile(join(cwd,'server.mjs'),`import {createServer} from 'node:http';import {writeFileSync} from 'node:fs';
createServer((req,res)=>{if(req.url==='/hold'){writeFileSync(${JSON.stringify(browserMarker)},JSON.stringify({pid:process.pid,url:req.url}));}else res.end('ready');}).listen(Number(process.env.PORT),'127.0.0.1');`);
const gate={name:'Widget behavior',argv:[process.execPath,'gate.mjs']};
await writeFile(join(cwd,'gate.mjs'),`import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const control=process.env.PI_DEV_WEB_GATE_CONTROL;
if (await readFile(control,'utf8')==='hold') {
  await writeFile(process.env.PI_DEV_WEB_GATE_MARKER,JSON.stringify({pid:process.pid,started:new Date().toISOString()}));
  while (await readFile(control,'utf8')==='hold') await delay(100);
}
assert.equal(await readFile('app.txt','utf8'),'auto updated\\n');
`);
const settings={allowProviders:['fixture'],gates:{[cwd]:[gate]},autopilot:{scopes:{[cwd]:{files:['app.txt','page.html']}}},projects:{[cwd]:{browser:{chrome,files:['page.html'],server:{argv:[process.execPath,'server.mjs'],inputs:['server.mjs'],port:browserPort,ready:'/',routes:['/hold'],startupMs:8000,lifetimeMs:60000}}}}};
await writeFile(config,JSON.stringify(settings));
await writeFile(join(cwd,'app.txt'),'old\n');
const git=(...argv)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false',...argv],{cwd,encoding:'utf8'}).trim();
git('init','-q','--template=');git('add','app.txt','gate.mjs','page.html','server.mjs');git('commit','-qm','offline host baseline');
await writeFile(join(agent,'settings.json'),JSON.stringify({packages:[workflow],extensions:[join(workflow,'scripts/fixtures/provider.ts')],defaultProvider:'fixture',defaultModel:'reviewer',quietStartup:true}));
const id=randomUUID(), sessions=join(agent,'sessions','test');await mkdir(sessions,{recursive:true});
const timestamp=new Date().toISOString();
const sessionFile=join(sessions,'session_'+id+'.jsonl');
await writeFile(sessionFile,JSON.stringify({type:'session',version:3,id,timestamp,cwd})+'\n');
const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const base='http://127.0.0.1:'+port;
const hostEnv={PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:home,TMPDIR:root,PI_CODING_AGENT_DIR:agent,
  PI_OFFLINE:'1',PI_WEB_PASSWORD:'',NEXT_TELEMETRY_DISABLED:'1',PI_DEV_WORKFLOW_CONFIG:config,PI_DEV_WORKFLOW_STATE_DIR:state,
  PI_DEV_WEB_GATE_CONTROL:control,PI_DEV_WEB_GATE_MARKER:gateMarker,PI_DEV_FIXTURE_WEB_DELAY:delayControl};
let hostRun, generation=0;
function startHost() {
  const log=createWriteStream(join(output,'server-'+(++generation)+'.log'));
  const server=spawn(process.execPath,[join(host,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',String(port)],
    {cwd:host,env:hostEnv,stdio:['ignore','pipe','pipe']});
  const exited=once(server,'exit');
  server.stdout.pipe(log);server.stderr.pipe(log);
  hostRun={server,exited,log};
}
async function stopHost() {
  if(!hostRun)return;
  const {server,exited,log}=hostRun;hostRun=undefined;
  server.kill('SIGTERM');const timer=setTimeout(()=>server.kill('SIGKILL'),7000);
  try { await exited; } finally {clearTimeout(timer);log.end();}
}
const wire=[];
let eventController, eventReader;
async function collectEvents() {
  eventController?.abort();
  eventController=new AbortController();
  const active=eventController;
  eventReader=(async()=>{
    const response=await fetch(base+'/api/agent/'+id+'/events',{signal:active.signal});
    assert.equal(response.status,200);
    let pending='';
    const decoder=new TextDecoder();
    for await(const chunk of response.body){
      const raw=decoder.decode(chunk,{stream:true});
      appendFileSync(join(output,'host-events.sse'),raw);
      pending+=raw;
      let end;
      while((end=pending.indexOf('\n'))>=0){
        const line=pending.slice(0,end);pending=pending.slice(end+1);
        if(line.startsWith('data: '))wire.push(JSON.parse(line.slice(6)));
      }
    }
  })().catch(cause=>{if(!active.signal.aborted)throw cause;});
  // Observe errors promptly; awaited again on shutdown.
  eventReader.catch(()=>{});
}
startHost();
let browser,context,page;
const receipts=[];
async function poll(fn,ms=30000) {const until=Date.now()+ms;let result;while(Date.now()<until){result=await fn();if(result)return result;await delay(150);}throw new Error('Timeout: '+String(fn));}
const taskFile=join(projectDirectory(state,cwd),'current.json');
const task=()=>readFile(taskFile,'utf8').then(JSON.parse).catch(()=>null);
try {
  await poll(()=>fetch(base+'/api/sessions').then(r=>r.ok).catch(()=>false));
  browser=await chromium.launch({executablePath:chrome,chromiumSandbox:true});
  context=await browser.newContext({viewport:{width:1280,height:800},locale:'en-US'});
  await context.tracing.start({screenshots:true,snapshots:true});
  page=await context.newPage();page.setDefaultTimeout(15000);
  await page.goto(base+'/?session='+id,{waitUntil:'domcontentloaded'});
  await collectEvents();
  const composer=page.locator('textarea').last();
  const submit=async message=>{await composer.fill(message);await page.getByRole('button',{name:'Send',exact:true}).click();};
  const stopWorkflow=async()=>{const stop=page.getByTitle('Stop agent',{exact:true});if(!await stop.isVisible())await page.getByRole('button',{name:'More controls',exact:true}).last().click();await stop.click();};
  const saveTask=async(name,value)=>writeFile(join(output,name+'.json'),JSON.stringify(value,null,2));
  const pausedTask=async taskId=>poll(async()=>{const current=await task();return current?.id===taskId && current.automation?.paused && !current.automation?.running && current;});
  for (const query of ['/','/dev']) {
    await composer.fill(query);
    await page.getByRole('button',{name:/^\/dev-state(?:\s|$)/}).waitFor();
    assert.equal(await page.getByRole('button',{name:/^\/dev-progress(?:\s|$)/}).count(),0);
  }
  await composer.fill('/dev-prog');
  await page.getByRole('button',{name:/^\/dev-progress(?:\s|$)/}).waitFor();
  receipts.push({scenario:'latest-slash-menu-optimization',status:'passed',sourceCommit:'b0bd00c1522b8694811c486124fee074a63c8b1a'});
  await composer.fill('/dev --single Update widget source');
  await page.getByRole('button',{name:'Send',exact:true}).click();
  const accepted=await poll(async()=>{const current=await task();return current?.phase==='accepted' && current;});
  assert.equal(await readFile(join(cwd,'app.txt'),'utf8'),'auto updated\n');
  await page.screenshot({path:join(output,'wide.png'),fullPage:true});
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByText(/Update widget source/).first().waitFor();
  const persisted=await readFile(sessionFile,'utf8');
  assert.match(persisted,/Update widget source/);
  assert.match(persisted,/pi-dev-workflow/);
  await page.setViewportSize({width:390,height:844});
  const hideSidebar=page.getByRole('button',{name:'Hide sidebar',exact:true});
  if(await hideSidebar.isVisible())await hideSidebar.click();
  await page.waitForFunction(()=>{
    const sidebar=document.querySelector('#session-sidebar');
    const backdrop=document.querySelector('.sidebar-overlay-backdrop');
    return sidebar && sidebar.getBoundingClientRect().right<=1 && (!backdrop || Number(getComputedStyle(backdrop).opacity)===0);
  });
  await page.screenshot({path:join(output,'narrow.png'),fullPage:true});
  receipts.push({scenario:'first-dev-refresh-session',status:'passed',taskId:accepted.id,phase:accepted.phase,modelCalls:accepted.modelCalls.length});
  // A fresh Guided task waits for a real workflow approval card; Stop must cancel the whole task.
  await writeFile(join(cwd,'app.txt'),'old\n');
  git('add','app.txt');git('commit','--allow-empty','-qm','next clean task baseline');
  await composer.fill('/dev --guided --single Update widget source');
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await page.getByRole('button',{name:'确认',exact:true}).waitFor();
  const oldApproval=await poll(()=>wire.findLast(event=>event.type==='extension_ui_request' && event.method==='select' && event.title.includes('card-confirm')));
  const waiting=await task();
  const stop=page.getByTitle('Stop agent',{exact:true});
  if (!await stop.isVisible()) await page.getByRole('button',{name:'More controls',exact:true}).last().click();
  await stop.click();
  const paused=await poll(async()=>{const current=await task();return current?.id===waiting.id && current.automation?.paused && current;});
  assert.notEqual(paused.phase,'accepted');
  assert.equal(await readFile(join(cwd,'app.txt'),'utf8'),'old\n');
  await page.screenshot({path:join(output,'stopped-approval.png'),fullPage:true});
  receipts.push({scenario:'stop-while-awaiting-approval',status:'passed',taskId:paused.id,phase:paused.phase,pause:paused.automation.paused});
  await saveTask('approval-stopped',paused);
  // A real host process restart must keep pending artifacts without replaying model work.
  eventController.abort();await eventReader;
  await stopHost();startHost();
  await poll(()=>fetch(base+'/api/sessions').then(r=>r.ok).catch(()=>false));
  await page.reload({waitUntil:'domcontentloaded'});await collectEvents();
  await submit('/dev-state');
  await page.getByRole('button',{name:'继续任务',exact:true}).last().waitFor();
  const afterRestart=await task();
  assert.equal(afterRestart.id,paused.id);
  assert.deepEqual(afterRestart.automation.attempts,paused.automation.attempts);
  assert.deepEqual(afterRestart.budget,paused.budget);
  assert.deepEqual(afterRestart.modelCalls,paused.modelCalls);
  await page.getByRole('button',{name:'继续任务',exact:true}).last().click();
  await page.getByRole('button',{name:'确认',exact:true}).waitFor();
  const newApproval=await poll(()=>wire.findLast(event=>event.type==='extension_ui_request' && event.method==='select' && event.title.includes('card-confirm') && event.id!==oldApproval.id));
  const beforeStale=await task();
  // Replay the original expired request in the actual browser, through the native host endpoint.
  const staleResponse=await page.evaluate(async({id,requestId})=>{
    const response=await fetch('/api/agent/'+id,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({type:'extension_ui_response',id:requestId,value:'确认'})});
    return {status:response.status,body:await response.json()};
  },{id,requestId:oldApproval.id});
  await delay(300);
  const afterStale=await task();
  assert.equal(afterStale.phase,'requirements');
  assert.deepEqual(afterStale.modelCalls,beforeStale.modelCalls);
  assert.deepEqual(afterStale.automation.pending,beforeStale.automation.pending);
  assert.equal(afterStale.automation.awaitingApproval.kind,'requirements');
  await page.screenshot({path:join(output,'expired-approval-ignored.png'),fullPage:true});
  receipts.push({scenario:'expired-approval-after-host-restart',status:'passed',oldRequest:oldApproval.id,currentRequest:newApproval.id,
    transport:staleResponse,semantic:'old response ignored; current task and pending approval unchanged'});
  await page.getByRole('button',{name:'确认',exact:true}).click();
  await poll(async()=>{const current=await task();return current?.automation?.awaitingApproval?.kind==='planning';});
  await page.getByRole('button',{name:'确认',exact:true}).click();
  await poll(async()=>{const current=await task();return current?.id===paused.id && current.phase==='accepted' && current;});
  const resumed=await task();
  assert.equal(resumed.automation.attempts.requirements,paused.automation.attempts.requirements);
  receipts.push({scenario:'persisted-guided-task-resume',status:'passed',taskId:resumed.id,requirementsAttempts:resumed.automation.attempts.requirements,phase:resumed.phase});
  await saveTask('guided-resumed',resumed);

  // A long-running real project gate gives the browser a cancellable managed process.
  await page.setViewportSize({width:1280,height:800});
  await writeFile(join(cwd,'app.txt'),'old\n');git('add','app.txt');git('commit','--allow-empty','-qm','controlled gate baseline');
  await writeFile(control,'hold');
  await submit('/dev --single Update widget source');
  const gateProcess=await poll(()=>readFile(gateMarker,'utf8').then(JSON.parse).catch(()=>null));
  const gateTask=await task();assert.equal(gateTask.phase,'verification');
  await page.screenshot({path:join(output,'gate-running.png'),fullPage:true});
  await stopWorkflow();
  const gatePaused=await pausedTask(gateTask.id);
  assert.notEqual(gatePaused.phase,'accepted');assert.equal(gatePaused.automation.stopUnconfirmed,undefined);
  await poll(()=>{try{process.kill(gateProcess.pid,0);return false;}catch(cause){if(cause.code==='ESRCH')return true;throw cause;}});
  const implemented=await readFile(join(cwd,'app.txt'),'utf8');
  assert.equal(implemented,'auto updated\n');
  await saveTask('gate-stopped',gatePaused);
  await page.screenshot({path:join(output,'gate-stopped.png'),fullPage:true});
  receipts.push({scenario:'stop-during-real-quality-gate',status:'passed',taskId:gatePaused.id,pid:gateProcess.pid,
    cleanup:'process confirmed absent',phase:gatePaused.phase,developmentAttempts:gatePaused.automation.attempts.development});

  eventController.abort();await eventReader;await stopHost();startHost();
  await poll(()=>fetch(base+'/api/sessions').then(r=>r.ok).catch(()=>false));
  await page.reload({waitUntil:'domcontentloaded'});await collectEvents();
  await writeFile(control,'pass');
  await submit('/dev-resume '+gatePaused.id);
  await page.getByRole('button',{name:'确认',exact:true}).waitFor();
  const guardedResume=await task();
  assert.equal(guardedResume.id,gatePaused.id);
  assert.equal(guardedResume.automation.awaitingApproval.kind,'resume-in-flight');
  assert.deepEqual(guardedResume.budget,gatePaused.budget);
  assert.deepEqual(guardedResume.modelCalls,gatePaused.modelCalls);
  assert.equal(await readFile(join(cwd,'app.txt'),'utf8'),implemented);
  await page.screenshot({path:join(output,'resume-before-retry-approval.png'),fullPage:true});
  await page.getByRole('button',{name:'确认',exact:true}).click();
  const gateAccepted=await poll(async()=>{const current=await task();return current?.id===gatePaused.id && current.phase==='accepted' && current;});
  assert.equal(gateAccepted.automation.attempts.development,gatePaused.automation.attempts.development);
  assert.equal(await readFile(join(cwd,'app.txt'),'utf8'),implemented);
  await saveTask('gate-resumed',gateAccepted);
  receipts.push({scenario:'resume-gate-after-host-restart',status:'passed',taskId:gateAccepted.id,
    developmentReplayed:false,retryExplicitlyApproved:true,phase:gateAccepted.phase});

  // Old persisted resume buttons must not select an archived task instead of the new current one.
  await writeFile(join(cwd,'app.txt'),'old\n');git('add','app.txt');git('commit','--allow-empty','-qm','stale card baseline');
  await submit('/dev --guided --single Update widget source');
  await page.getByRole('button',{name:'确认',exact:true}).waitFor();
  const archived=await task();await stopWorkflow();await pausedTask(archived.id);
  await submit('/dev --guided --single Update widget source');
  await page.getByRole('button',{name:'确认',exact:true}).waitFor();
  const replacement=await task();assert.notEqual(replacement.id,archived.id);
  await stopWorkflow();await pausedTask(replacement.id);
  await page.getByRole('button',{name:'继续任务',exact:true}).first().click();
  await page.getByText('这张卡片对应的任务目前不可直接恢复，请查看当前任务状态。',{exact:true}).last().waitFor();
  const stillCurrent=await task();assert.equal(stillCurrent.id,replacement.id);assert.equal(stillCurrent.automation.paused,true);
  await page.screenshot({path:join(output,'expired-resume-card-rejected.png'),fullPage:true});
  receipts.push({scenario:'expired-resume-card-rejects-task-replacement',status:'passed',archived:archived.id,current:replacement.id});
  await saveTask('task',stillCurrent);

  for (const phase of ['requirements','development','review']) {
    await writeFile(join(cwd,'app.txt'),'old\n');git('add','app.txt');git('commit','--allow-empty','-qm','cancellable '+phase+' baseline');
    await writeFile(delayControl,phase);
    await submit('/dev --single Update widget source');
    const started=await poll(()=>readFile(delayControl+'.jsonl','utf8').then(raw=>raw.trim().split('\n').map(JSON.parse).findLast(event=>event.phase===phase && event.state==='started')).catch(()=>null));
    const active=await task();assert.equal(active.phase,phase);
    await page.screenshot({path:join(output,'model-'+phase+'-running.png'),fullPage:true});
    await stopWorkflow();
    const cancelled=await pausedTask(active.id);
    await poll(()=>readFile(delayControl+'.jsonl','utf8').then(raw=>raw.trim().split('\n').map(JSON.parse).some(event=>event.phase===phase && event.state==='aborted')));
    assert.equal(cancelled.phase,phase);assert.equal(cancelled.automation.reason,'aborted');
    assert.equal(cancelled.automation.stopUnconfirmed,undefined);
    assert.ok(cancelled.modelCalls.every(call=>call.settled!==false));
    assert.equal(cancelled.acceptance,undefined);
    await saveTask('cancelled-'+phase,cancelled);
    await page.screenshot({path:join(output,'model-'+phase+'-stopped.png'),fullPage:true});
    receipts.push({scenario:'stop-during-'+phase+'-provider-request',status:'passed',taskId:active.id,
      providerPid:started.pid,providerAbortObserved:true,requestSettled:true,phase:cancelled.phase});
  }
  await writeFile(delayControl,'off');
  await writeFile(join(cwd,'app.txt'),'old\n');git('add','app.txt');git('commit','--allow-empty','-qm','browser cancellation baseline');
  await submit('/dev --single --browser=on Explore browser stop');
  await page.getByRole('button',{name:'确认',exact:true}).waitFor();
  assert.equal((await task()).automation.awaitingApproval.kind,'browser-exploration');
  await page.getByRole('button',{name:'确认',exact:true}).click();
  const navigation=await poll(()=>readFile(browserMarker,'utf8').then(JSON.parse).catch(()=>null));
  const exploring=await task();assert.equal(exploring.phase,'development');
  await page.screenshot({path:join(output,'browser-exploring.png'),fullPage:true});
  await stopWorkflow();const explorationStopped=await pausedTask(exploring.id);
  assert.equal(explorationStopped.automation.stopUnconfirmed,undefined);
  assert.equal(explorationStopped.acceptance,undefined);
  assert.ok(explorationStopped.specialtyTools.some(row=>row.action==='open' && row.state==='cancelled'));
  assert.ok(!explorationStopped.modelCalls.some(row=>row.phase==='review'));
  assert.throws(()=>process.kill(navigation.pid,0),{code:'ESRCH'});
  await assert.rejects(fetch('http://127.0.0.1:'+browserPort));
  await delay(500);assert.equal((await task()).modelCalls.length,explorationStopped.modelCalls.length);
  await saveTask('browser-stopped',explorationStopped);
  await writeFile(join(output,'browser-navigation.json'),JSON.stringify(navigation,null,2));
  await page.screenshot({path:join(output,'browser-stopped.png'),fullPage:true});
  receipts.push({scenario:'stop-during-browser-navigation',status:'passed',taskId:exploring.id,serverPid:navigation.pid,
    serverExited:true,noReviewOrAcceptance:true,phase:explorationStopped.phase});
  await writeFile(join(output,'model-cancellation.jsonl'),await readFile(delayControl+'.jsonl'));
  await writeFile(join(output,'session.jsonl'),await readFile(sessionFile));
  await writeFile(join(output,'receipt.json'),JSON.stringify({hostBaseline:'2ca2638e95d3381ae7f4a6404a63b09f031be2f3',measurement:'real-pi-web-host-deterministic-provider',externalRequests:0,receipts},null,2));
  console.log(JSON.stringify(receipts));
} catch(cause) {
  if(page) await page.screenshot({path:join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await writeFile(join(output,'failure.json'),JSON.stringify({error:cause.message,receipts,task:await task()},null,2));
  throw cause;
} finally {
  if(context) await context.tracing.stop({path:join(output,'trace.zip')}).catch(()=>{});
  await browser?.close();
  eventController?.abort();await eventReader;
  await stopHost();
  await rm(root,{recursive:true,force:true});
}
