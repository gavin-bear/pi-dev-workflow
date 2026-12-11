import assert from 'node:assert/strict';
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { nodeScriptRuntime } from '../extensions/task-process.mjs';

test('native Node uses its own executable; compiled Pi resolves a separate validated Node',async()=>{
  assert.equal(await nodeScriptRuntime({executable:process.execPath,bun:undefined,override:undefined}),process.execPath);
  assert.equal(await nodeScriptRuntime({executable:'/compiled/pi',bun:'fixture',override:process.execPath}),process.execPath);
  await assert.rejects(nodeScriptRuntime({bun:'fixture',override:'node'}),/绝对路径/);
  await assert.rejects(nodeScriptRuntime({bun:'fixture',override:undefined,path:'/absent-node-path'}),/需要 Node/);
});

test('a Pi-like executable cannot masquerade as the script runtime or hang indefinitely',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'pi-runtime-negative-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const candidate=join(root,'pi');
  await writeFile(candidate,'#!/bin/sh\nprintf \'{"node":"26.3.0","bun":"1.4.4","executable":"/compiled/pi"}\\n\'\n');
  await chmod(candidate,0o700);
  await assert.rejects(nodeScriptRuntime({bun:'fixture',override:candidate}),/真实 Node/);
  await writeFile(candidate,'#!/bin/sh\nprintf \'{"node":"22.18.0","bun":null,"executable":"/old/node"}\\n\'\n');
  await assert.rejects(nodeScriptRuntime({bun:'fixture',override:candidate}),/>=22.19/);
  await writeFile(candidate,'#!/bin/sh\nprintf \'Pi usage\\n\'\n');
  await assert.rejects(nodeScriptRuntime({bun:'fixture',override:candidate}),/无法验证/);
});


test('runtime probing reaps a candidate that ignores SIGTERM within a bounded cleanup window',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'pi-runtime-timeout-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const candidate=join(root,'hung-node'), pidFile=join(root,'pid');
  await writeFile(candidate,'#!'+process.execPath+'\n'+
    'require("node:fs").writeFileSync('+JSON.stringify(pidFile)+',String(process.pid));'+
    'process.on("SIGTERM",()=>{});setInterval(()=>{},1000);\n');
  await chmod(candidate,0o700);
  const started=performance.now();
  await assert.rejects(nodeScriptRuntime({bun:'fixture',override:candidate}),/无法验证/);
  assert.ok(performance.now()-started<12000,'runtime probe exceeded cleanup window');
  const {readFile}=await import('node:fs/promises');
  const pid=Number(await readFile(pidFile,'utf8'));
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
});
