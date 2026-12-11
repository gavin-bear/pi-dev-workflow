import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const exec = promisify(execFile);

function sendGroup(pid, signal) {
  if (!pid) return false;
  try { process.kill(-pid, signal); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

async function groupAlive(pid) {
  try { if (!sendGroup(pid, 0)) return false; }
  catch (error) {
    // macOS may report EPERM while a process group contains only zombies.
    if (error.code !== 'EPERM') throw error;
  }
  // Zombies cannot run or receive signals, even if their process group still exists.
  const { stdout } = await exec('ps', ['-A', '-o', 'pgid=,stat='], {timeout:1000, maxBuffer:4*1024*1024});
  return stdout.split('\n').some(line => {
    const [group, state] = line.trim().split(/\s+/);
    return Number(group) === pid && state && !state.startsWith('Z');
  });
}

const marker = 'PI_DEV_WORKFLOW_PROCESS_SCOPE';
async function ownsProcess(pid, token) {
  try {
    const env = await readFile(`/proc/${pid}/environ`, 'utf8');
    return env.split('\0').includes(`${marker}=${token}`);
  } catch (error) {
    if (['ENOENT','ESRCH','EACCES','EPERM'].includes(error.code)) return false;
    throw error;
  }
}

export function taskProcessScope() {
  const token = randomUUID();
  async function ownedPids() {
    if (process.platform !== 'linux') return [];
    const pids = (await readdir('/proc')).filter(name => /^\d+$/.test(name));
    const found = [];
    for (let i=0;i<pids.length;i+=32) {
      await Promise.all(pids.slice(i,i+32).map(async pid => {
        if (await ownsProcess(pid,token)) found.push(Number(pid));
      }));
    }
    return found;
  }
  async function signalOwned(signal) {
    for (const pid of await ownedPids()) {
      if (!await ownsProcess(pid,token)) continue;
      try { process.kill(pid,signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
  return {env:{[marker]:token},ownedPids,signalOwned};
}

export async function stopTaskScope(scope, pid) {
  const group = async () => await groupAlive(pid) || (await scope.ownedPids()).length > 0;
  if (!await group()) return;
  sendGroup(pid, 'SIGTERM');
  await scope.signalOwned('SIGTERM');
  for (let i=0; i<40; i++) {
    if (!await group()) return;
    await delay(100);
  }
  sendGroup(pid, 'SIGKILL');
  for (let i=0; i<10; i++) {
    await scope.signalOwned('SIGKILL');
    if (!await group()) return;
    await delay(100);
  }
  throw new Error('无法确认任务子进程已退出');
}

// 每次命令使用自己的进程组；Linux 还回收继承了任务标记的独立进程组。
export async function runTaskProcess(file, args, {cwd, signal, timeout = 120_000, maxBuffer = 1024*1024, onUnconfirmed, onSpawn, env = process.env} = {}) {
  signal?.throwIfAborted();
  if (process.platform === 'win32') throw Object.assign(new Error('当前平台不支持受管进程组'), {code:'ENOTSUP'});
  const scope = taskProcessScope();
  const child = spawn(file, args, {cwd, detached:true, shell:false, stdio:['ignore','pipe','pipe'],env:{...env,...scope.env}});
  const output = {stdout:[], stderr:[]};
  const sizes = {stdout:0, stderr:0};
  let failure, cleanup, timer;
  const stop = () => cleanup ??= stopTaskScope(scope,child.pid).catch(() => {
    failure = Object.assign(new Error('无法确认任务子进程已退出'), {code:'WORKFLOW_STOP_UNCONFIRMED'});
    onUnconfirmed?.();
  });
  let stopped;
  const cancelled = new Promise(resolve => { stopped = resolve; });
  const cancel = (error) => { failure ??= error; void stop().then(() => stopped({})); };
  const abort = () => cancel(new DOMException('任务已取消', 'AbortError'));
  try {
    const exited = new Promise(resolve => {
      child.once('error', error => { cancel(error); resolve({}); });
      // 不能等 close：派生的后台进程可能继续占有 stdout/stderr。
      child.once('exit', (code, signal) => resolve({code, signal}));
    });
    if (child.pid) onSpawn?.(child.pid);
    for (const name of ['stdout','stderr']) child[name].on('data', chunk => {
      sizes[name] += chunk.length;
      if (sizes[name] <= maxBuffer) output[name].push(chunk);
      else cancel(Object.assign(new Error('命令输出超限'), {code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'}));
    });
    signal?.addEventListener('abort', abort, {once:true});
    if (signal?.aborted) abort();
    timer = setTimeout(() => cancel(Object.assign(new Error('命令超时'), {code:'ETIMEDOUT'})), timeout);
    // 清理未能确认时不能无限等待进程退出，也不能报告已经暂停。
    const status = await Promise.race([exited, cancelled]);
    await stop();
    const result = Object.fromEntries(Object.entries(output).map(([key, chunks]) => [key, Buffer.concat(chunks).toString('utf8')]));
    if (!failure && status.code !== 0) failure = Object.assign(new Error('命令未成功退出'), status);
    if (failure) throw Object.assign(failure, result);
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    child.stdout.destroy(); child.stderr.destroy();
    child.unref();
  }
}

// Compiled Pi embeds Bun: its execPath launches Pi, not a general JS runtime.
// Only script-based utilities need Node; ordinary in-process workflow stays native.
export async function nodeScriptRuntime({ executable = process.execPath, bun = process.versions.bun,
  override = process.env.PI_DEV_WORKFLOW_NODE, path = process.env.PATH } = {}) {
  let candidate = override;
  if (candidate !== undefined && (typeof candidate !== 'string' || !candidate.startsWith('/') || /[\x00-\x1f]/.test(candidate))) {
    throw new Error('PI_DEV_WORKFLOW_NODE 必须是 Node.js 可执行文件的绝对路径');
  }
  if (!candidate && !bun) return executable;
  if (!candidate) {
    candidate = await exec('/usr/bin/which',['node'],{env:{PATH:path ?? ''},timeout:3000,maxBuffer:4096})
      .then(result=>result.stdout.trim()).catch(()=>undefined);
  }
  if (!candidate?.startsWith('/')) throw new Error('隔离脚本评测需要 Node.js >=22.19；请安装 Node 或设置 PI_DEV_WORKFLOW_NODE，不能用 Pi 单文件作为脚本运行时');
  let runtime;
  try {
    const result=await runTaskProcess(candidate,['--input-type=module','-e',
      'console.log(JSON.stringify({node:process.versions.node,bun:process.versions.bun??null,executable:process.execPath}))'],
      {timeout:3000,maxBuffer:4096,env:{PATH:path ?? ''}});
    runtime=JSON.parse(result.stdout.trim());
  } catch (cause) {
    if (cause.code==='WORKFLOW_STOP_UNCONFIRMED') throw cause;
    throw new Error('无法验证 Node.js 脚本运行时；请将 PI_DEV_WORKFLOW_NODE 指向实际 Node 可执行文件');
  }
  const [major,minor]=String(runtime.node).split('.').map(Number);
  if (runtime.bun || !Number.isInteger(major) || !(major>22 || major===22 && minor>=19) ||
      typeof runtime.executable!=='string' || !runtime.executable.startsWith('/')) {
    throw new Error('隔离脚本评测需要真实 Node.js >=22.19，不能使用 Pi/Bun 单文件或不兼容运行时');
  }
  return candidate;
}
