import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pi = process.argv[2];
const baseline = process.argv[3];
if (!pi || !isAbsolute(pi) || !baseline || !isAbsolute(baseline)) {
  throw new Error('Usage: node scripts/test-deploy.mjs /absolute/path/to/pi /absolute/path/to/previous-release');
}
const root = await realpath(await mkdtemp(join(tmpdir(), 'pi-dev-install-')));
const source = fileURLToPath(new URL('../', import.meta.url));
const previous = join(root, 'old');
const current = join(root, 'new');
const home = join(root, 'home');
const agent = join(root, 'agent');
const cwd = join(root, 'project');
const settings = join(agent, 'settings.json');
const auth = join(agent, 'auth.json');
const env = {
  PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME: home,
  PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', PI_DEV_WORKFLOW_PI: pi
};
function run(program,args,overrides={}) {
  const result=spawnSync(program,args,{cwd,env:{...env,...overrides},encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
  if (process.env.PI_DEV_TEST_DEPLOY_RAW==='1') console.log(JSON.stringify({program,args,
    exitCode:result.status,signal:result.signal,stdout:result.stdout,stderr:result.stderr}));
  if (result.error) throw result.error;
  if (result.status!==0) throw new Error(result.stderr || 'Exit '+result.status);
  return result.stdout;
}
const invoke=(folder,args,overrides)=>run('/bin/sh',[join(folder,'scripts/deploy.sh'),...args],overrides);
const list=()=>run(pi,['list']);
try {
  await Promise.all([home, agent, cwd].map(path => mkdir(path)));
  const previousVersion = JSON.parse(await readFile(join(baseline, 'package.json'), 'utf8')).version;
  const currentVersion = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')).version;
  assert.notEqual(previousVersion,currentVersion,'The two packages must have different versions');
  console.log('Testing deployment from '+previousVersion+' to '+currentVersion);
  await cp(baseline, previous, { recursive: true });
  await cp(source, current, { recursive: true });
  await writeFile(settings, '{"quietStartup":true}\n');
  await writeFile(auth, '{}\n', { mode: 0o600 });
  invoke(previous, ['install']);
  invoke(previous, ['install']);
  assert.equal(JSON.parse(await readFile(settings, 'utf8')).packages.length, 1);
  assert.ok(list().includes(previous));
  const failingPi = join(root, 'failing-pi');
  await writeFile(failingPi, '#!/bin/sh\nif [ "$1" = install ] && [ "$2" = "$FAIL_PACKAGE" ]; then exit 7; fi\nexec "$REAL_PI" "$@"\n', { mode: 0o700 });
  assert.throws(() => invoke(current, ['update', previous], {
    PI_DEV_WORKFLOW_PI: failingPi, REAL_PI: pi, FAIL_PACKAGE: current
  }));
  assert.ok(list().includes(previous));
  assert.ok(!list().includes(current));
  invoke(current, ['update', previous]);
  assert.ok(list().includes(current));
  assert.ok(!list().includes(previous));
  invoke(previous, ['rollback', current]);
  assert.ok(list().includes(previous));
  assert.ok(!list().includes(current));
  invoke(previous, ['uninstall']);
  assert.ok(!list().includes(previous));
  invoke(current, ['--local', 'install']);
  const projectSettings = JSON.parse(await readFile(join(cwd, '.pi', 'settings.json'), 'utf8'));
  const installed = projectSettings.packages.map(item =>
    resolve(cwd, '.pi', typeof item === 'string' ? item : item.source));
  assert.ok(installed.includes(current), JSON.stringify({ actual: projectSettings.packages, installed, current }));
  assert.throws(() => invoke(current, ['--local', 'uninstall']), /not trusted/);
  invoke(current, ['--local', '--approve', 'uninstall']);
  invoke(current, ['doctor']);
  assert.equal((JSON.parse(await readFile(settings, 'utf8'))).quietStartup, true);
  assert.equal(await readFile(auth, 'utf8'), '{}\n');
  console.log('Pi isolated deployment PASS: global install → update → rollback → uninstall; local install/removal; doctor; preserved fixture settings and auth bytes');
} finally {
  await rm(root, { recursive: true, force: true });
}
