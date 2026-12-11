import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs, { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { safeNote } from '../extensions/core.mjs';
import { swarmRun, validateJobs } from '../extensions/swarm.mjs';

const exec = promisify(execFile);
const model = { provider: 'fixture', id: 'worker' };
const jobsFor = count => Array.from({ length: count }, (_, i) => ({ task: `Update module ${i + 1}`, files: [`file-${i + 1}.txt`] }));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

// Only the external Agent is substituted. Its tools, runChild, Git and files are real.
function agentFor(script = writeJob, onAbort = () => {}) {
  return class {
    constructor(options) { this.options = options; this.state = { messages: [] }; }
    abort() { onAbort(this); }
    async prompt(raw) {
      await script(this, JSON.parse(raw));
      this.state.messages.push({ role: 'assistant', stopReason: 'stop', content: [] });
    }
  };
}
async function writeJob(agent, job) {
  const writer = agent.options.initialState.tools.find(tool => tool.name === 'write_worker_file');
  return writer.execute('write', { path: job.files[0], content: job.task + '\n' });
}

async function fixture(t, count = 3) {
  const root = await mkdtemp(join(tmpdir(), 'pi-swarm-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  await mkdir(cwd);
  // Isolate fixture repositories from the developer's machine configuration.
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '0', GIT_TERMINAL_PROMPT: '0' };
  const calls = [];
  const git = async (dir, args, options = {}) => {
    calls.push({ dir, args: [...args] });
    return (await exec('git', args, { cwd: dir, env, encoding: 'utf8', signal: options.signal })).stdout;
  };
  await git(cwd, ['init', '-q']);
  const jobs = jobsFor(count);
  for (const job of jobs) await writeFile(join(cwd, job.files[0]), 'baseline\n');
  await git(cwd, ['add', '--', ...jobs.flatMap(job => job.files)]);
  await git(cwd, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline']);
  const base = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
  calls.length = 0;
  const saved = [];
  const options = {
    Agent: agentFor(), ctx: {}, root, cwd, jobs, base, git, models: jobs.map(() => model), gates: [],
    testIntegration: async () => [], save: run => { saved.push(structuredClone(run)); }
  };
  return { root, cwd, env, git, calls, saved, options };
}
async function snapshot(cwd) {
  return Promise.all(['.git/HEAD', '.git/index', '.git/config', 'file-1.txt'].map(path => readFile(join(cwd, path))));
}
async function installHook(f, name, script) {
  const path = join(f.cwd, '.git', 'hooks', name);
  await writeFile(path, '#!/bin/sh\n' + script + '\n');
  await chmod(path, 0o755);
}

// Catches the former exactly-two restriction without weakening the ownership contract.
test('validateJobs accepts 2 through 8 explicit independent jobs, at most six files each', () => {
  for (const count of [2, 3, 8]) {
    const jobs = jobsFor(count);
    jobs[0].files = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'f.txt'];
    assert.equal(validateJobs(jobs, safeNote), jobs);
  }
});

test('validateJobs rejects invalid shape, size, paths and casefold/Unicode ownership overlap', () => {
  for (const count of [0, 1, 9]) assert.throws(() => validateJobs(jobsFor(count), safeNote));
  for (const job of [
    { task: 'Update module', files: [] },
    { task: 'Update module', files: Array.from({ length: 7 }, (_, i) => `${i}.txt`) },
    { task: '   ', files: ['a.txt'] },
    { task: 'Update module', files: ['../a.txt'] },
    { task: 'Update module', files: ['a.txt'], dependsOn: [] },
    { task: 'Update module', files: ['a.txt', 'A.txt'] }
  ]) assert.throws(() => validateJobs([job, jobsFor(2)[1]], safeNote));
  for (const files of [['widget.txt', 'WIDGET.txt'], ['café.txt', 'cafe\u0301.txt']]) {
    assert.throws(() => validateJobs(files.map(path => ({ task: 'Update module', files: [path] })), safeNote), /重叠/);
  }
});

// A successful run must really integrate all workers, without touching even a dirty parent index.
test('three workers integrate real commits and preserve parent files, HEAD, index and config', async t => {
  const f = await fixture(t);
  await writeFile(join(f.cwd, 'file-1.txt'), 'staged parent\n');
  await f.git(f.cwd, ['add', '--', 'file-1.txt']);
  await writeFile(join(f.cwd, 'file-1.txt'), 'unstaged parent\n');
  const before = await snapshot(f.cwd);
  const result = await swarmRun({ ...f.options, jobs: validateJobs(f.options.jobs, safeNote) });
  assert.equal(result.status, 'integrated');
  assert.equal(result.worktrees.length, 3);
  assert.ok(result.worktrees.every(row => row.ok && /^[a-f0-9]{40}$/.test(row.commit)));
  for (const job of f.options.jobs) assert.equal(await readFile(join(result.integration, job.files[0]), 'utf8'), job.task + '\n');
  assert.equal((await f.git(result.integration, ['rev-list', '--count', `${f.options.base}..HEAD`])).trim(), '3');
  assert.deepEqual(await snapshot(f.cwd), before);
  assert.equal(f.saved.at(-1).status, 'integrated');
});

test('legacy two-worker calls still integrate without any new options', async t => {
  const f = await fixture(t, 2);
  assert.equal((await swarmRun(f.options)).status, 'integrated');
});

// Holding a first wave open exposes eager Promise.all dispatch, not just eventual completion.
for (const [maxParallel, count, limit] of [[undefined, 5, 3], [1, 3, 1], [2, 4, 2], [8, 8, 8]]) {
  test(`worker concurrency is bounded at ${limit} (${maxParallel === undefined ? 'default' : 'configured'})`, async t => {
    const f = await fixture(t, count);
    let active = 0, peak = 0, started = 0;
    const ready = deferred(), release = deferred();
    t.after(() => release.resolve());
    const Agent = agentFor(async (agent, job) => {
      active++; started++; peak = Math.max(peak, active);
      if (started === limit) ready.resolve();
      try { await release.promise; await writeJob(agent, job); }
      finally { active--; }
    });
    // A worker that dies in Git never reaches the Agent; fail instead of waiting forever.
    const git = (...args) => f.git(...args).catch(cause => { ready.reject(cause); throw cause; });
    const pending = swarmRun({ ...f.options, Agent, git, ...(maxParallel === undefined ? {} : { maxParallel }) });
    await ready.promise;
    await delay(100);
    const firstWave = started;
    release.resolve();
    const result = await pending;
    assert.equal(firstWave, limit);
    assert.equal(peak, limit);
    assert.equal(started, count);
    assert.equal(result.status, 'integrated');
  });
}

// Concurrent `git worktree add` reads a sibling's half-written admin directory and fails.
test('parallel workers never overlap worktree creation in the shared repository', async t => {
  const f = await fixture(t, 8);
  let adding = 0, peak = 0;
  const git = async (dir, args, options) => {
    if (args[0] !== 'worktree') return f.git(dir, args, options);
    peak = Math.max(peak, ++adding);
    try { await delay(20); return await f.git(dir, args, options); }
    finally { adding--; }
  };
  const result = await swarmRun({ ...f.options, git, maxParallel: 8 });
  assert.equal(peak, 1);
  assert.equal(result.status, 'integrated');
});

test('invalid scheduling limits fail before creating worktrees or running git', async t => {
  const f = await fixture(t, 2);
  for (const maxParallel of [0, 9, 1.5, NaN, '2', null]) {
    await assert.rejects(swarmRun({ ...f.options, maxParallel }), /maxParallel/);
  }
  for (const timeoutMs of [0, -1, 1.5, Infinity, '10', null, 2 ** 31]) {
    await assert.rejects(swarmRun({ ...f.options, timeoutMs }), /timeoutMs/);
  }
  assert.deepEqual(f.calls, []);
  assert.deepEqual(await readdir(f.root), ['project']);
});

test('already-aborted runs start no worker or git operation and expose failure', async t => {
  const f = await fixture(t);
  const controller = new AbortController();
  controller.abort();
  const result = await swarmRun({ ...f.options, signal: controller.signal });
  assert.notEqual(result.status, 'integrated');
  assert.equal(result.failure, 'aborted');
  assert.deepEqual(f.calls, []);
  assert.equal(f.saved.at(-1).failure, 'aborted');
});

// Catches both missing signal propagation and dispatch of queued jobs after cancellation.
test('external cancellation aborts the active child/provider and never starts queued workers', async t => {
  const f = await fixture(t);
  const controller = new AbortController();
  let started = 0, aborted = 0, providerSignal;
  const Agent = agentFor(async (agent, job) => {
    started++;
    agent.options.streamFn(model, {}, {});
    await writeJob(agent, job);
    controller.abort();
  }, () => { aborted++; });
  const result = await swarmRun({
    ...f.options, Agent, maxParallel: 1, signal: controller.signal,
    ctx: { modelRegistry: { streamSimple(_model, _context, options) { providerSignal = options.signal; } } }
  });
  assert.equal(result.failure, 'aborted');
  assert.equal(started, 1);
  assert.equal(aborted, 1);
  assert.equal(providerSignal.aborted, true);
  assert.equal(result.worktrees[0].failure, 'aborted');
  assert.ok(result.worktrees.slice(1).every(row => row.failure === 'not-started'));
  assert.equal(await readFile(join(result.worktrees[0].worktree, 'file-1.txt'), 'utf8'), 'Update module 1\n');
  assert.deepEqual(await readdir(result.directory), ['worker-1']);
  assert.equal(result.integration, undefined);
});

// An in-flight open may finish after cancellation: the writer must not truncate that handle.
test('writer checks cancellation after opening the file, before truncation', async t => {
  const f = await fixture(t, 2);
  const controller = new AbortController();
  const original = fs.open;
  let intercepted = false;
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await original(...args);
    if (String(args[0]).endsWith('/worker-1/file-1.txt')) { intercepted = true; controller.abort(); }
    return handle;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const result = await swarmRun({ ...f.options, maxParallel: 1, signal: controller.signal });
  assert.equal(intercepted, true);
  assert.equal(await readFile(join(result.worktrees[0].worktree, 'file-1.txt'), 'utf8'), 'baseline\n');
  assert.equal(result.failure, 'aborted');
});

test('tool-local cancellation also prevents writes', async t => {
  const f = await fixture(t, 2);
  const Agent = agentFor(async (agent, job) => {
    const controller = new AbortController();
    controller.abort();
    const writer = agent.options.initialState.tools.find(tool => tool.name === 'write_worker_file');
    await writer.execute('cancelled', { path: job.files[0], content: 'must not write\n' }, controller.signal);
  });
  const result = await swarmRun({ ...f.options, Agent, maxParallel: 1 });
  assert.notEqual(result.status, 'integrated');
  assert.equal(result.worktrees[0].failure, 'aborted');
  assert.equal(await readFile(join(result.worktrees[0].worktree, 'file-1.txt'), 'utf8'), 'baseline\n');
});

// A child may ignore abort; a total deadline still has to stop dispatch and late writes.
test('total timeout bounds an uncooperative child and prevents late writes or queued workers', async t => {
  const f = await fixture(t);
  let started = 0, aborted = 0;
  const finish = deferred(), prompted = deferred();
  const Agent = agentFor(async (agent, job) => {
    started++;
    prompted.resolve();
    await finish.promise;
    await writeJob(agent, job);
  }, () => { aborted++; });
  const startedAt = Date.now();
  const pending = swarmRun({ ...f.options, Agent, maxParallel: 1, timeoutMs: 400 });
  // Safety release makes the old implementation fail rather than hang for its 75s child timeout.
  const fallback = setTimeout(() => finish.resolve(), 1200);
  t.after(() => { clearTimeout(fallback); finish.resolve(); });
  await prompted.promise;
  const result = await pending;
  assert.equal(result.failure, 'timeout');
  assert.ok(Date.now() - startedAt < 1000);
  assert.equal(started, 1);
  assert.equal(aborted, 1);
  finish.resolve();
  await delay(20);
  assert.equal(await readFile(join(result.worktrees[0].worktree, 'file-1.txt'), 'utf8'), 'baseline\n');
  assert.deepEqual(await readdir(result.directory), ['worker-1']);
});

test('total deadline includes integration gates and ignores their late success', async t => {
  const f = await fixture(t, 2);
  let gatesStarted = false, gateSignal;
  const result = await swarmRun({
    ...f.options, timeoutMs: 700,
    testIntegration: async (_cwd, _gates, options) => {
      gatesStarted = true; gateSignal = options?.signal;
      await delay(900);
      return [];
    }
  });
  assert.equal(gatesStarted, true);
  assert.equal(result.failure, 'timeout');
  assert.equal(gateSignal.aborted, true);
  await delay(300);
  assert.notEqual(result.status, 'integrated');
  assert.equal(f.saved.at(-1).failure, 'timeout');
});

// A real executable pre-commit hook, including custom hooksPath, must be honored.
test('failing hooks fail the swarm and retain staged worker changes', async t => {
  const f = await fixture(t, 2);
  const hookDir = join(f.root, 'hooks');
  await mkdir(hookDir);
  const hook = join(hookDir, 'pre-commit');
  await writeFile(hook, '#!/bin/sh\nprintf rejected > hook-ran\nexit 1\n');
  await chmod(hook, 0o755);
  Object.assign(f.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: hookDir });
  const before = await snapshot(f.cwd);
  const result = await swarmRun(f.options);
  assert.equal(result.status, 'worker-failed');
  assert.ok(result.failure);
  assert.equal(result.integration, undefined);
  for (const row of result.worktrees) {
    assert.equal(row.ok, false);
    assert.ok(row.failure);
    assert.equal(await readFile(join(row.worktree, 'hook-ran'), 'utf8'), 'rejected');
    assert.ok(await f.git(row.worktree, ['diff', '--cached', '--name-only']));
    assert.equal((await f.git(row.worktree, ['rev-parse', 'HEAD'])).trim(), f.options.base);
  }
  assert.deepEqual(await snapshot(f.cwd), before);
});

test('integration hook failure preserves integration and worker commits for recovery', async t => {
  const f = await fixture(t, 2);
  await installHook(f, 'prepare-commit-msg', 'case "$PWD" in */integration) printf rejected > hook-ran; exit 1;; esac\nexit 0');
  const result = await swarmRun(f.options);
  assert.equal(result.status, 'integration-conflict-or-failure');
  assert.ok(result.failure);
  assert.ok(result.worktrees.every(row => row.ok && row.commit));
  assert.equal(await readFile(join(result.integration, 'hook-ran'), 'utf8'), 'rejected');
  assert.ok(await f.git(result.integration, ['diff', '--cached', '--name-only']));
});

test('git arguments never bypass hooks/signing or persist config', async t => {
  const f = await fixture(t, 2);
  const result = await swarmRun(f.options);
  assert.equal(result.status, 'integrated');
  for (const { dir, args } of f.calls) {
    assert.ok(!args.some(arg => /core\.hooksPath|commit\.gpgsign=false|--no-verify|--no-gpg-sign/i.test(arg)), args.join(' '));
    assert.ok(!args.includes('config'));
    if (dir === f.cwd) assert.ok(args.includes('worktree') && args.includes('add'));
  }
});

test('configured signing is attempted and signing failure retains the worktrees', async t => {
  const f = await fixture(t, 2);
  const signer = join(f.root, 'signer');
  await writeFile(signer, '#!/bin/sh\nprintf attempted > signing-attempted\nexit 1\n');
  await chmod(signer, 0o755);
  Object.assign(f.env, {
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'commit.gpgSign', GIT_CONFIG_VALUE_0: 'true',
    GIT_CONFIG_KEY_1: 'gpg.program', GIT_CONFIG_VALUE_1: signer
  });
  const result = await swarmRun(f.options);
  assert.equal(result.status, 'worker-failed');
  assert.ok(result.failure);
  for (const row of result.worktrees) {
    assert.ok(row.failure);
    assert.equal(await readFile(join(row.worktree, 'signing-attempted'), 'utf8'), 'attempted');
    assert.equal((await f.git(row.worktree, ['rev-parse', 'HEAD'])).trim(), f.options.base);
  }
});

test('child failures retain their classification and never integrate partial edits', async t => {
  const f = await fixture(t, 2);
  const Agent = agentFor(async (agent, job) => {
    await writeJob(agent, job);
    throw Object.assign(new Error('provider unavailable'), { status: 429 });
  });
  const result = await swarmRun({ ...f.options, Agent });
  assert.equal(result.status, 'worker-failed');
  assert.ok(result.failure);
  assert.ok(result.worktrees.every(row => row.failure === 'rate-limit' && !row.ok));
  assert.equal(result.integration, undefined);
});

test('verification exceptions return inspectable failure and preserve integration', async t => {
  const f = await fixture(t, 2);
  const result = await swarmRun({ ...f.options, testIntegration: async () => { throw new Error('gate process failed'); } });
  assert.equal(result.status, 'integration-verification-failed');
  assert.ok(result.failure);
  assert.equal(basename(result.integration), 'integration');
  assert.equal((await f.git(result.integration, ['rev-parse', 'HEAD'])).trim(), result.commit);
  assert.equal(f.saved.at(-1).failure, result.failure);
});

test('planned jobs check DAG order, missing dependencies and cross-worker file ownership', async () => {
  const { orderPlannedJobs } = await import('../extensions/swarm.mjs');
  const job = (jobId,path) => ({jobId,objective:'Change fixture',dependencies:[],readFiles:[],writeFiles:[path],createFiles:[],acceptanceCriteria:['Fixture passes'],requiredCapabilities:[],estimatedBudget:3});
  const first = job('alpha','a.txt'), second=job('beta','b.txt');
  assert.throws(()=>orderPlannedJobs([first,{...second,writeFiles:['A.txt']}],()=>true));
  assert.throws(()=>orderPlannedJobs([first,{...second,readFiles:['a.txt']}],()=>true));
  assert.throws(()=>orderPlannedJobs([{...first,dependencies:['beta']},{...second,dependencies:['alpha']}],()=>true));
  assert.throws(()=>orderPlannedJobs([first,{...second,dependencies:['missing']}],()=>true));
  assert.deepEqual(orderPlannedJobs([{...second,dependencies:['alpha'],readFiles:['a.txt']},first],()=>true).map(j=>j.jobId),['alpha','beta']);
});

test('planned job preflight counts full reads, paged dependencies, replacements and creates', async () => {
  const { workerResources } = await import('../extensions/swarm.mjs');
  const { reviewPageBytes } = await import('../extensions/reviewer.mjs');
  const job = { readFiles: ['a.txt','dependency.txt'], writeFiles: ['a.txt'], createFiles: ['new.txt'] };
  assert.deepEqual(workerResources(job, new Map([['a.txt', 1], ['dependency.txt', reviewPageBytes * 2 + 1]])),
    { writes: 2, reads: 4, tools: 6 });
  assert.throws(() => workerResources({readFiles: [], createFiles: [], writeFiles: Array(7).fill().map((_, i) => 'f' + i)},
    new Map(Array(7).fill().map((_, i) => ['f' + i, 1]))), /写入/);
});

test('file text is not behavioral verification and a bound gate requires an actual exit-zero result', async t => {
  const {checkJobCriteria, bindJobGates} = await import('../extensions/swarm.mjs');
  const {mkdtemp,writeFile,rm,realpath} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join}=await import('node:path');
  const cwd=await realpath(await mkdtemp(join(tmpdir(),'pi-criterion-')));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  await writeFile(join(cwd,'app.js'),'// normalizeUserID is not implemented');
  const [text,behavior] = await checkJobCriteria(cwd,[
    {description:'contains identifier',path:'app.js',contains:'normalizeUserID'},
    {description:'normalizes IDs',gate:'User regression'}
  ]);
  assert.equal(text.status,'text-matched');
  assert.equal(behavior.status,'awaiting-gate');
  assert.equal(bindJobGates([behavior],[{name:'User regression',ok:true}])[0].status,'unverified');
  assert.equal(bindJobGates([behavior],[{name:'User regression',ok:true,exitCode:0}])[0].status,'verified');
});

test('browser factory cancellation before child start reports settled zero-request usage',async t=>{
  const f=await fixture(t,2);let started=0;
  const factory=async(_cwd,signal)=>{started++;await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));};
  const result=await swarmRun({...f.options,timeoutMs:400,workerBrowsers:[factory,factory]});
  assert.equal(result.status,'timed-out');assert.ok(started>0);
  for(const row of result.worktrees.filter(row=>row.started)){
    assert.equal(row.childStarted,undefined);assert.equal(row.requests,0);
    assert.equal(row.transmitted,false);assert.deepEqual(row.usage,{costKnown:true,cost:0});
  }
});
