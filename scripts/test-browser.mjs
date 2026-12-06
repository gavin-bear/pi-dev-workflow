import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const [binary,browserBinary,guideDir,engine='chrome'] = process.argv.slice(2);
assert.ok(binary && browserBinary && guideDir, 'Pass absolute paths to Agent Browser 0.45.0 and Chrome');
const server = createServer((req,res) => {
  if (req.url === '/favicon.ico') { res.writeHead(204);res.end();return; }
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
  res.end(`<!doctype html><html lang="en"><title>Fixture</title><h1>Project ready</h1>
    <button id="check">Check</button><output id="result">Pending</output>
    <script>document.getElementById('check').onclick = () => {
      document.getElementById('result').textContent='Fixture verified';
      console.log('fixture-clicked');
      ${req.url === '/error' ? "console.error('fixture-console-error');" : ''}
    };</script></html>`);
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const run = (heading, path='/') => exec(process.execPath,[fileURLToPath(new URL('./browser-check.mjs',import.meta.url)),
    binary,browserBinary,guideDir,'http://127.0.0.1:'+server.address().port+path,heading,engine],{timeout:50000});
  const {stdout} = await run('Project ready');
  assert.deepEqual(JSON.parse(stdout).verified,['loopback URL','visible heading','button result','console','PNG screenshot']);
  await assert.rejects(run('Incorrect copy'), /Loopback UI acceptance did not match/);
  await assert.rejects(run('Project ready','/error'), /Console evidence/);
  console.log('Agent Browser loopback UI PASS, including wrong-heading counterexample');
  console.log(stdout.trim());
} finally { await new Promise(resolve=>server.close(resolve)); }
