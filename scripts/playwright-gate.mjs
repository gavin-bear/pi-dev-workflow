import { spawn } from 'node:child_process';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { dirname,isAbsolute,join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startFixture } from '../evaluation/browser/fixture.mjs';
import { digest } from '../extensions/revision.mjs';

const [binary,scenario,output]=process.argv.slice(2);
if (![binary,output].every(path=>path && isAbsolute(path)) || !['/','/broken','/page-error','/unavailable','/slow'].includes(scenario)) {
  throw new Error('Usage: node scripts/playwright-gate.mjs /Chrome / /absolute-evidence-dir');
}
const project=fileURLToPath(new URL('../evaluation/browser/',import.meta.url));
const config=join(project,'playwright.config.mjs');
const playwrightVersion=JSON.parse(await readFile(join(project,'node_modules','@playwright','test','package.json'),'utf8')).version;
if(playwrightVersion!=='1.65.2')throw new Error('Install the locked @playwright/test dependency');
const report=join(output,'result.json');
await mkdir(output,{mode:0o700,recursive:false});
const server=await startFixture();
const start=performance.now();
let signal;
const args=['test','--config',config];
const child=spawn(join(project,'node_modules','.bin','playwright'),args,{cwd:project,detached:true,stdio:'inherit',
  env:{PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:output,PI_DEV_BROWSER_BINARY:binary,
    PI_DEV_BROWSER_ORIGIN:server.origin,PI_DEV_BROWSER_CASE:scenario,PI_DEV_BROWSER_JSON:report,PI_DEV_BROWSER_OUTPUT:join(output,'artifacts')}});
let stopTimer;
const cancel=reason=>{
  if(signal || !child.pid)return;
  signal=reason;
  try {process.kill(-child.pid,'SIGTERM');} catch { /* already closed */ }
  stopTimer=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{/* already closed */}},3000).unref();
};
const deadline=setTimeout(()=>cancel('timeout'),22000);
process.once('SIGTERM',()=>cancel('SIGTERM'));
process.once('SIGINT',()=>cancel('SIGINT'));
try {
  const exitCode=await new Promise(resolve=>{
    child.once('error',()=>resolve(null));
    child.once('close',resolve);
  });
  const groupAlive=()=>{
    if (!child.pid) return false;
    try {process.kill(-child.pid,0);return true;} catch {return false;}
  };
  for(let attempt=0;attempt<50 && groupAlive();attempt++) await delay(100);
  const groupRemaining=groupAlive();
  const json=JSON.parse(await readFile(report,'utf8').catch(()=>'null'));
  const counts=json?.stats;
  const ok=!signal && !groupRemaining && exitCode===0 && counts?.expected===1 && !counts.skipped && !counts.unexpected && !counts.flaky;
  const observed=json?.suites?.[0]?.specs?.[0]?.tests?.[0]?.results?.[0]?.attachments?.find(item=>item.name==='browser-observation');
  const observation=observed?.body?JSON.parse(Buffer.from(observed.body,'base64').toString()):null;
  const receipt={ok,scenario,exitCode,signal:signal??null,elapsedMs:Math.round(performance.now()-start),counts,
    browser:'chromium',browserObservation:observation,testCommand:args,playwrightVersion,processGroup:child.pid,groupRemaining,
    tests:digest(await readFile(join(project,'form.spec.mjs'),'utf8')),configuration:digest(await readFile(config,'utf8')),
    fixture:digest(await readFile(join(project,'fixture.mjs'),'utf8'))};
  await writeFile(join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(receipt));
  if (!ok) process.exitCode=signal==='SIGINT'||signal==='SIGTERM'?130:1;
} finally {
  clearTimeout(deadline);clearTimeout(stopTimer);
  await server.close();
}
