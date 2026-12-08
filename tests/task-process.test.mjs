import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runTaskProcess } from '../extensions/task-process.mjs';

const live = async pid => {
  try { process.kill(pid,0); }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  if (process.platform === 'linux') {
    const stat = await readFile(`/proc/${pid}/stat`,'utf8').catch(()=> '');
    return !!stat && stat[stat.lastIndexOf(')')+2] !== 'Z';
  }
  return true;
};

test('停止清理保留标准输出的后台进程及 Linux 独立进程组，不影响邻居', {skip:process.platform==='win32'}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'pdw-stop-'));
  const neighbor = spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
  t.after(async () => { neighbor.kill(); await rm(dir,{recursive:true,force:true}); });
  const file = join(dir,'pids');
  const controller = new AbortController();
  const result = assert.rejects(runTaskProcess(process.execPath,['-e',`
    const {spawn} = require('node:child_process');
    const child = (detached,stdio) => spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached,stdio});
    const a=child(false,'inherit');
    const b=process.platform==='linux' ? child(true,'ignore') : null;
    require('node:fs').writeFileSync(process.argv[1],JSON.stringify([process.pid,a.pid,...b?[b.pid]:[]]));
    setInterval(()=>{},1000);
  `,file],{signal:controller.signal,timeout:5000}),{name:'AbortError'});
  let pids;
  try {
    for (let i=0;i<100 && !pids;i++) {
      try { pids=JSON.parse(await readFile(file,'utf8')); } catch { await delay(20); }
    }
    assert.ok(pids);
  } finally { controller.abort(); await result; }
  assert.deepEqual(await Promise.all(pids.map(live)),pids.map(()=>false));
  assert.ok(await live(neighbor.pid));
});

test('保留门禁输出和退出码，不把失败当作取消', {skip:process.platform==='win32'}, async () => {
  assert.deepEqual(await runTaskProcess(process.execPath,['-e','console.log("ok")']),{stdout:'ok\n',stderr:''});
  await assert.rejects(runTaskProcess(process.execPath,['-e','console.error("bad");process.exitCode=7']),{code:7,stderr:'bad\n'});
});
