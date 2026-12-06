import { readFileSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const gateDir=fileURLToPath(new URL('./',import.meta.url));
const browser=process.argv[2];
if (!isAbsolute(browser ?? '')) throw new Error('Pass the absolute Chromium or Chrome executable path');
const browserTools=join(gateDir,'node_modules');
const project=process.cwd();
const app=join(project,'packages/e2e/demo-app/index.html');
statSync(app);
const server=createServer((request,response)=>{
  if (request.url!=='/') { response.writeHead(404).end(); return; }
  response.setHeader('Content-Type','text/html; charset=utf-8');
  response.end(readFileSync(app));
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const dependencyLink=join(project,'packages/e2e/node_modules');
let linked=false;
try {
  symlinkSync(browserTools,dependencyLink,'dir');
  linked=true;
  const child=spawn(process.execPath,[join(browserTools,'@playwright/test/cli.js'),'test','--config',join(gateDir,'project-todo.config.mjs'),
    'accessibility.spec.ts','todo.spec.ts'],{env:{...process.env,PUBLIC_BROWSER:browser,PUBLIC_PROJECT:project,
    PUBLIC_ORIGIN:'http://127.0.0.1:'+server.address().port},stdio:'inherit'});
  const result=await once(child,'close');
  process.exitCode=result[0]??1;
} finally { if (linked) unlinkSync(dependencyLink); server.close(); }
