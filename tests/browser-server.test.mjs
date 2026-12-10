import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp,realpath,rm,writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { browserServerPlan, startBrowserServer } from '../extensions/browser-server.mjs';
import { validBrowserOperation } from '../extensions/browser-exploration.mjs';

test('dynamic browser only opens configured routes, static browser still accepts exact approved files',()=>{
  assert.equal(validBrowserOperation({action:'open',route:'/form'},[],['/form']),true);
  for (const route of ['/admin','//external.example','http://127.0.0.1:3000/form']) {
    assert.equal(validBrowserOperation({action:'open',route},[],['/form']),false);
  }
  assert.equal(validBrowserOperation({action:'open',file:'page.html'},['page.html']),true);
  assert.equal(validBrowserOperation({action:'open',file:'page.html'},['page.html'],['/form']),false);
});

test('managed dynamic server proves readiness, preserves a foreign listener and cleans up on cancellation',
  {skip:!existsSync(process.platform==='darwin'?'/usr/sbin/lsof':'/usr/bin/lsof')}, async t=>{
    const cwd=await realpath(await mkdtemp(join(tmpdir(),'pi-dynamic-test-')));
    t.after(()=>rm(cwd,{recursive:true,force:true}));
    const neighbor=createServer((_req,res)=>res.end('neighbor'));
    await new Promise(resolve=>neighbor.listen(0,'127.0.0.1',resolve));
    t.after(()=>neighbor.close());
    const port=neighbor.address().port;
    const script='import {createServer} from "node:http";\n'+
      'setTimeout(()=>createServer((_req,res)=>res.end("ready")).listen(Number(process.env.PORT),"127.0.0.1"),250);\n';
    await writeFile(join(cwd,'start.mjs'),script);
    const git=(...args)=>execFileSync('/usr/bin/git',['-c','user.name=Eval','-c','user.email=eval@example.invalid',
      '-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{cwd});
    git('init','-q','--template=');git('add','start.mjs');git('commit','-qm','baseline');
    const config={argv:[process.execPath,'start.mjs'],inputs:['start.mjs'],port,ready:'/ready',
      routes:['/form'],startupMs:8000,lifetimeMs:15000};
    const plan=await browserServerPlan(cwd,config);
    const rows=[];
    const controller=new AbortController();
    const options={home:cwd,signal:controller.signal,observe:row=>rows.push(row)};
    await assert.rejects(startBrowserServer(plan,config,options),/occupied/);
    assert.equal(await (await fetch(plan.origin)).text(),'neighbor');
    await new Promise(resolve=>neighbor.close(resolve));
    await writeFile(join(cwd,'start.mjs'),script+'// changed startup input\n');
    await assert.rejects(startBrowserServer(plan,config,options),/changed/);
    await writeFile(join(cwd,'start.mjs'),script);
    const service=await startBrowserServer(plan,config,options);
    t.after(()=>service.close());
    await service.check();
    assert.equal(await (await fetch(plan.origin+'/form')).text(),'ready');
    controller.abort();
    await service.close();
    assert.equal(rows.filter(row=>row.state==='started').length,1);
    assert.deepEqual(rows.slice(-3).map(row=>row.state),['started','ready','closed']);
    assert.equal(rows.at(-2).pid,rows.at(-3).pid);
    await assert.rejects(fetch(plan.origin));
  });
