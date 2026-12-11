import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { projectGateInputs } from '../evaluation/project.mjs';
import { digest, gitRead, readBoundedFile } from './revision.mjs';
import { runTaskProcess } from './task-process.mjs';

const exec = promisify(execFile);
const lsof = process.platform==='darwin'?'/usr/sbin/lsof':'/usr/bin/lsof';

// Allocate a distinct port before asking approval; startup still rejects races.
export async function isolatedBrowserConfig(config) {
  if (config.argv.some(arg=>arg.includes(String(config.port)) && !arg.includes('{port}'))) {
    throw new Error('Worker server argv must use {port} or the PORT environment variable');
  }
  const socket=createServer();
  await new Promise((resolve,reject)=>{socket.once('error',reject);socket.listen(0,'127.0.0.1',resolve);});
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  return {...config,port,reuseExisting:false};
}

async function existingIdentity(port,cwd,signal) {
  const rows=await listeners(port,signal);
  if (!rows.length || rows.some(row=>row.address!=='127.0.0.1:'+port)) throw new Error('Existing service must listen only on approved loopback');
  const identities=await Promise.all([...new Set(rows.map(row=>row.pid))].map(async pid=>{
    const options={signal,timeout:2000,maxBuffer:32768};
    const location=await exec(lsof,['-a','-p',String(pid),'-d','cwd','-Fn'],options);
    if (!location.stdout.split('\n').includes('n'+cwd)) throw new Error('Existing service belongs to another worktree');
    const identity=await exec('/bin/ps',['-o','lstart=,command=','-p',String(pid)],options);
    if (!identity.stdout.trim()) throw new Error('Existing service identity unavailable');
    return {pid,identity:identity.stdout.trim()};
  }));
  return identities.sort((a,b)=>a.pid-b.pid);
}

export async function browserServerPlan(cwd, config) {
  const { argv, inputs, port, ready, routes, startupMs, lifetimeMs } = config;
  const entries = await Promise.all(inputs.map(async path => {
    const target = join(cwd,path);
    if (await realpath(target)!==target || !(await lstat(target)).isFile()) throw new Error('启动输入须为项目内普通文件');
    return [path,digest(await readBoundedFile(cwd,path,8*1024*1024))];
  }));
  const [executable] = await projectGateInputs({ gates:[{argv}], gateInputs:[] });
  const commit = (await gitRead(cwd,['rev-parse','HEAD'])).trim();
  const existing=config.reuseExisting ? await existingIdentity(port,cwd) : undefined;
  return { cwd, commit, argv:argv.map(arg=>arg.replaceAll('{port}',String(port))), inputs, entries, executable, ...(existing?{existing}:{}), origin:'http://127.0.0.1:'+port, port, ready, routes,startupMs,lifetimeMs };
}

async function listeners(port,signal) {
  const stdout=await exec(lsof,['-nP','-Fpn','-iTCP:'+port,'-sTCP:LISTEN'],{signal,timeout:2000,maxBuffer:32*1024})
    .then(result=>result.stdout,cause=>{
      if (cause.code===1 && !cause.stdout && !cause.stderr) return '';
      throw cause;
    });
  let pid;
  return stdout.split('\n').flatMap(line=>{
    if (line.startsWith('p')) pid=Number(line.slice(1));
    return line.startsWith('n')?[{pid,address:line.slice(1)}]:[];
  });
}

export async function startBrowserServer(plan, config, {home,signal,observe,onUnconfirmed}) {
  const { cwd, port, origin, argv }=plan;
  const tag={action:'server',origin,commit:plan.commit,planHash:digest(plan)};
  const stop = new AbortController();
  const lifetime = AbortSignal.timeout(plan.lifetimeMs);
  const signals = [stop.signal,lifetime,...(signal?[signal]:[])];
  const active = AbortSignal.any(signals);
  const startup = AbortSignal.any([active,AbortSignal.timeout(plan.startupMs)]);
  const pause = state => observe({...tag,state});
  const fingerprint=async()=>digest(await browserServerPlan(cwd,config))===tag.planHash;
  let pid, processResult, exited=false, unconfirmed=false, closed=false;

  async function ownsListener(checkSignal) {
    if (plan.existing) return digest(await existingIdentity(port,cwd,checkSignal))===digest(plan.existing);
    if (!pid || exited) return false;
    const rows=await listeners(port,checkSignal);
    if (!rows.length) return false;
    if (!rows.every(row=>row.address==='127.0.0.1:'+port && Number.isSafeInteger(row.pid) && row.pid>0)) {
      throw new Error('Development server is not confined to the approved loopback address');
    }
    const groups=await Promise.all(rows.map(row=>exec('/bin/ps',['-o','pgid=','-p',String(row.pid)],{signal:checkSignal,timeout:1000})));
    if (!groups.every(row=>Number(row.stdout.trim())===pid)) throw new Error('Development server listener is not owned by this task');
    return true;
  }

  async function close() {
    if (closed) return;
    closed=true;
    stop.abort();
    await processResult;
    if (!processResult) return;
    await pause(unconfirmed?'cleanup-unconfirmed':'closed');
  }

  try {
    startup.throwIfAborted();
    if (!await fingerprint()) throw new Error('Server plan changed');
    if (plan.existing) {
      const response=await fetch(origin+plan.ready,{redirect:'manual',signal:startup});
      await response.body?.cancel();
      if (!response.ok || !await ownsListener(startup)) throw new Error('Existing service unavailable');
      await observe({...tag,state:'reused',pids:plan.existing.map(row=>row.pid)});
      return {origin,close:async()=>{if (!closed) {closed=true;stop.abort();await pause('released');}},async check(){
        active.throwIfAborted();
        if (!await ownsListener(active) || !await fingerprint()) throw new Error('Existing service changed after approval');
      }};
    }
    if ((await listeners(port,startup)).length) throw new Error('Server port is occupied');
    processResult=runTaskProcess(argv[0],argv.slice(1),{ cwd, signal:active, timeout:plan.lifetimeMs, maxBuffer:128*1024,
      env:{HOME:home,TMPDIR:home,PATH:dirname(process.execPath)+':/usr/bin:/bin',HOST:'127.0.0.1',PORT:String(port),CI:'1'},
      onSpawn:value=>{pid=value;},
      onUnconfirmed:()=>{unconfirmed=true;onUnconfirmed?.();}
    }).then(()=>{exited=true;},()=>{exited=true;});
    await observe({...tag,state:'started',pid});
    while (!exited) {
      startup.throwIfAborted();
      if (await ownsListener(startup)) {
        const response=await fetch(origin+plan.ready,{redirect:'manual',signal:AbortSignal.any([startup,AbortSignal.timeout(1000)])}).catch(()=>null);
        await response?.body?.cancel();
        if (response?.ok && await ownsListener(startup) && await fingerprint()) {
          await observe({...tag,state:'ready',pid});
          return { origin,close, async check() {
            active.throwIfAborted();
            if (!await ownsListener(active) || !await fingerprint()) throw new Error('Development server changed after approval');
          } };
        }
      }
      await delay(150,undefined,{signal:startup});
    }
    throw new Error('Development server exited before readiness');
  } catch (cause) {
    try { await pause(signal?.aborted?'cancelled':startup.aborted?'startup-timeout':'server-unavailable'); }
    finally { await close(); }
    throw cause;
  }
}
