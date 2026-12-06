import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname,isAbsolute,join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startFixture } from '../evaluation/browser/fixture.mjs';

const [chrome,agent,guide,out]=process.argv.slice(2);
if (![chrome,agent,guide,out].every(path=>path && isAbsolute(path))) throw new Error('Use /Chrome /agent-browser /skill-data /new-evidence-dir');
const project=fileURLToPath(new URL('../evaluation/browser/',import.meta.url));
const cli=join(project,'node_modules','.bin','playwright-cli'), test=join(project,'node_modules','.bin','playwright');
const exec=promisify(execFile);
const root=await mkdtemp('/tmp/pi-ui-');
await mkdir(out,{recursive:true,mode:0o700});
const fixture=await startFixture();
const rows=[];
let stop;
const controller=new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{stop=signal;controller.abort();});
async function run(tool,command,args,options={}){
  const t=performance.now();
  let stdout='',stderr='',status=0;
  try { ({stdout,stderr}=await exec(command,args,{...options,encoding:'utf8',timeout:25000,maxBuffer:1024*1024,
    ...(!options.cleanup?{signal:controller.signal}:{})})); }
  catch(error) {({stdout='',stderr=''}=error);status=error.killed?'timeout':error.name==='AbortError'?'interrupted':error.code??'failed';}
  rows.push({tool,args,status,elapsedMs:Math.round(performance.now()-t),outputBytes:Buffer.byteLength(stdout)+Buffer.byteLength(stderr),stdout,stderr});
  return {stdout,status};
}
async function browserArm(tool) {
  const dir=join(root,tool);
  await mkdir(dir);
  const env={HOME:dir,PATH:dirname(process.execPath)+':/usr/bin:/bin',TMPDIR:dir,XDG_CACHE_HOME:dir,PWTEST_SOCKETS_DIR:join(dir,'sock'),
    AGENT_BROWSER_SOCKET_DIR:dir,AGENT_BROWSER_SKILLS_DIR:guide,AGENT_BROWSER_NO_VERSION_CHECK:'1',
    AGENT_BROWSER_AUTOSAVE_INTERVAL_MS:'0'};
  const session=tool+'-'+randomUUID().slice(0,8), config=join(dir,'settings.json');
  await writeFile(config,JSON.stringify({browser:{browserName:'chromium',isolated:true,launchOptions:{executablePath:chrome,chromiumSandbox:true},
      contextOptions:{serviceWorkers:'block'}},network:{allowedOrigins:[fixture.origin]},outputMode:'stdout'}));
  const playwright=tool==='playwright-cli', command=playwright?cli:agent;
  const _args=playwright?['-s='+session]:['--session',session,'--allowed-domains','127.0.0.1','--executable-path',chrome];
  const r=async (...args)=>{
    const result=await run(tool,command,[..._args,...args],{env,cwd:dir});
    assert.equal(result.status,0,tool+' '+args[0]);
    return result.stdout;
  };
  try {
    const version=await r('--version');
    assert.match(version,playwright?/0\.1\.25/:/0\.45\.0/);
    await r('open',fixture.origin+'/',...(playwright?['--config='+config]:[]));
    assert.match(await r('snapshot',...(playwright?[]:['-i'])),/Name/i);
    await r('fill','#name','Fixture User');
    await r('click','#check');
    const read=async()=>playwright?await r('snapshot'):await r('get','text','#result');
    assert.match(await read(),/Saved Fixture User/);
    const capture=await r('console');
    const consoleText=await readFile(join(dir,/\(([^()\n]*console[^()\n]*)\)/i.exec(capture)?.[1]??'no-file'),'utf8').catch(()=>capture);
    assert.match(consoleText,/fixture-saved/);
    const png=join(out,tool+'.png');
    if(playwright){
      const original=join(dir,'fixture-proof.png');
      await r('screenshot','--filename='+original);
      await writeFile(png,await readFile(original));
    }else await r('screenshot',png);
    assert.equal((await readFile(png)).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    await r(playwright?'goto':'open',fixture.origin+'/broken');
    await r('fill','#name','Fixture User');await r('click','#check');
    assert.match(await read(),/Ready/);
    assert.doesNotMatch(await read(),/Saved Fixture User/);
    await r(playwright?'goto':'open',fixture.origin+'/page-error');
    const observed=playwright?await r('console','error'):await r('errors');
    const errors=await readFile(join(dir,/\(([^()\n]*console[^()\n]*)\)/i.exec(observed)?.[1]??'no-file'),'utf8').catch(()=>observed);
    assert.match(errors,/fixture-page-error/);
    return {status:'passed',version:version.trim()};
  } catch(error){return {status:'failed',reason:error.message};}
  finally {
    await run(tool,command,[..._args,'close'],{env,cwd:dir,cleanup:true});
    if(playwright) await run(tool,command,['list'],{env,cwd:dir,cleanup:true});
  }
}
try {
  const selected={chrome:(await run('chromium',chrome,['--version'])).stdout.trim(),
    playwright:await browserArm('playwright-cli'),agentBrowser:await browserArm('agent-browser')};
  const behavior=[];
  for(const [name,route,expected] of [['positive','/',0],['broken','/broken',1],['page-error','/page-error',1],
      ['unavailable','/unavailable',1],['timeout','/slow',1]]){
    if(stop)break;
    const report=join(out,name+'.json');
    const result=await run('playwright-test',test,['test','--config',join(project,'playwright.config.mjs')],{
      cwd:project,env:{HOME:root,PATH:dirname(process.execPath)+':/usr/bin:/bin',PI_DEV_BROWSER_BINARY:chrome,
        PI_DEV_BROWSER_ORIGIN:fixture.origin,PI_DEV_BROWSER_CASE:route,PI_DEV_BROWSER_JSON:report,
        PI_DEV_BROWSER_OUTPUT:join(out,name)}});
    const json=JSON.parse(await readFile(report,'utf8').catch(()=>'null'));
    behavior.push({name,expected,exitCode:result.status,counts:json?.stats,verified:result.status===expected &&
      (expected===0?json?.stats?.expected===1:json?.stats?.unexpected===1)});
  }
  const summary={selected,behavior,signal:stop??null};
  await writeFile(join(out,'summary.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify(summary,null,2));
  if(stop || !behavior.every(row=>row.verified) || behavior.length!==5) process.exitCode=stop?130:1;
} finally {
  await fixture.close();
  await writeFile(join(out,'commands.json'),JSON.stringify(rows,null,2));
  await rm(root,{recursive:true,force:true});
}
