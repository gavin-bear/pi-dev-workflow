import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const [workflow,project,out,chrome]=process.argv.slice(2);
const at=path=>import(pathToFileURL(join(workflow,path)));
const {browserServerPlan,startBrowserServer}=await at('extensions/browser-server.mjs');
const {createBrowserExploration,explorationRuntime}=await at('extensions/browser-exploration.mjs');
const {runTaskProcess}=await at('extensions/task-process.mjs');
const git=(...args)=>execFileSync('/usr/bin/git',['-c','user.name=Eval','-c','user.email=eval@example.invalid','-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{cwd:project,encoding:'utf8'}).trim();
const sock=createServer();
await new Promise(resolve=>sock.listen(0,'127.0.0.1',resolve));
const port=sock.address().port;
await new Promise(resolve=>sock.close(resolve));
const config={argv:[process.execPath,'node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],
  inputs:['package.json','package-lock.json','node_modules/vite/bin/vite.js'],
  port,ready:'/',routes:['/','/other'],startupMs:10000,lifetimeMs:90000};
const gateFile=join(project,'formal.spec.cjs');
const gateExe=join(workflow,'evaluation/browser/node_modules/@playwright/test/cli.js');
const testModule=join(workflow,'evaluation/browser/node_modules/@playwright/test');
await writeFile(gateFile,`const {test,expect}=require(${JSON.stringify(testModule)});
test.use({launchOptions:{executablePath:process.env.CHROME_BINARY,chromiumSandbox:true}});
test('Enter adds exactly one item on the actual React page',async({page})=>{
  await page.goto(process.env.CHECKLIST_ORIGIN);
  const field=page.getByRole('textbox',{name:'Item'});
  await field.fill('Review notes');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await field.press('Enter');
  await expect(page.getByRole('listitem')).toHaveCount(1,{timeout:4000});
  await expect(page.getByRole('listitem')).toHaveText('Review notes');
});`);
git('init','-q','--template=');
git('add','--all');git('commit','-qm','React checklist baseline');
const source=join(project,'App.jsx');
const broken=await readFile(source,'utf8');
const runtime=await explorationRuntime(chrome);
assert.ok(runtime);
const plan=await browserServerPlan(project,config);
const observations=[], gate=[];
const observe=row=>observations.push(row);
await writeFile(join(out,'plan.json'),JSON.stringify({config,plan,runtime},null,2));
async function explore(expected) {
  const browser=createBrowserExploration({cwd:project,files:['App.jsx'],runtime,observe,artifacts:out,serverPlan:plan,serverConfig:config});
  const call=async input=>(await browser.tool.execute('local-evidence',input)).content[0].text;
  try {
    assert.match(await call({action:'open',route:'/'}),/Opened/);
    const snapshot=await call({action:'snapshot'});
    const ref=/"ref":"(e\d+)","role":"textbox"/.exec(snapshot)?.[1] ??
      /"role":"textbox"[^{}]*"ref":"(e\d+)"/.exec(snapshot)?.[1];
    assert.ok(ref,snapshot);
    await call({action:'fill',target:ref,text:'Review notes'});
    await call({action:'press',key:'Enter'});
    assert.match(await call({action:'expect',text:'Review notes'}),expected?/Observed the expected text/:/Observed page mismatch/);
    await call({action:'console'});
    await call({action:'requests'});
    await call({action:'screenshot'});
  } finally { await browser.close(); }
}
async function verify(expected) {
  const server=await startBrowserServer(plan,config,{home:project,observe});
  try {
    const {stdout,stderr}=await runTaskProcess(process.execPath,[gateExe,'test','formal.spec.cjs','--reporter=json','--workers=1'],{
      cwd:project,timeout:45000,env:{...process.env,CHROME_BINARY:chrome,CHECKLIST_ORIGIN:server.origin}
    }).catch(cause=>({stdout:cause.stdout,stderr:cause.stderr,exitCode:cause.code}));
    const report=JSON.parse(stdout);
    assert.equal(report.stats.expected,expected?1:0);
    assert.equal(report.stats.unexpected,expected?0:1);
    gate.push({expected,results:report.stats});
    await writeFile(join(out,expected?'formal-pass.json':'formal-fail.json'),JSON.stringify({report,stderr},null,2));
  } finally { await server.close(); }
}
try {
  await explore(false);
  await verify(false);
  await writeFile(source,broken.replace('// Broken fixture: submitting clears the draft without saving.','setItems(current=>[...current,draft.trim()]);'));
  await explore(true);
  await verify(true);
  await copyFile(source,join(out,'App.fixed.jsx'));
  await writeFile(join(out,'App.baseline.jsx'),broken);
  await copyFile(gateFile,join(out,'formal.spec.cjs'));
  await copyFile(join(project,'package-lock.json'),join(out,'package-lock.json'));
  await copyFile(join(project,'package.json'),join(out,'package.json'));
  await copyFile(join(project,'index.html'),join(out,'index.html'));
  console.log(JSON.stringify({baseline:plan.commit,results:gate}));
} finally {
  await writeFile(join(out,'observations.json'),JSON.stringify(observations,null,2));
}
