import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { advance, createTask } from '../extensions/engine.mjs';
import { createAutopilotIO, prepareAutopilotScope, resolveAutopilotScope } from '../extensions/autopilot-runtime.mjs';
import { runAutopilot } from '../extensions/orchestrator.mjs';

async function repo(t, extra = []) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'pi-auto-runtime-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  for (const path of ['app.txt', ...extra]) await writeFile(join(cwd, path), 'original\n');
  git('add', 'app.txt', ...extra);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline');
  return { cwd, baseline: git('rev-parse', 'HEAD').trim() };
}
test('default Git scope accepts 80 eligible files but does not truncate 81', async t => {
  const extra = Array.from({ length: 79 }, (_, i) => `file-${i}.txt`);
  const { cwd } = await repo(t, [...extra, '.env']);
  const scope = await resolveAutopilotScope(cwd, {});
  assert.equal(scope.files.length, 80);
  assert.ok(!scope.files.includes('.env'));
  await writeFile(join(cwd, 'overflow.txt'), 'tracked');
  execFileSync('git', ['add', 'overflow.txt'], { cwd });
  await assert.rejects(resolveAutopilotScope(cwd, {}), /未配置显式 scope.*81 项，上限 80 项.*拆批/);
});

test('explicit scope counts files and createFiles together, preserves fallback, and rejects unsafe paths', async t => {
  const { cwd } = await repo(t, ['.env']);
  const explicit = scope => resolveAutopilotScope(cwd, { autopilot: { scopes: { [cwd]: scope } } });
  const createFiles = Array.from({ length: 79 }, (_, i) => `new-${i}.txt`);
  assert.equal((await explicit({ files: ['app.txt'], createFiles })).approvedFiles.length, 80);
  await assert.rejects(explicit({ files: ['app.txt'], createFiles: [...createFiles, createFiles[0]] }), /显式清单.*81 项，上限 80 项/);
  for (const scope of [
    { files: ['*.txt'] }, { files: ['.env'] }, { files: ['app.txt', '../outside.txt'] },
    { files: [], createFiles: ['src/**/*.txt'] }, { files: [], createFiles: ['.pi/config.json'] }
  ]) await assert.rejects(explicit(scope), /不合法、不可访问或受保护/);
  const small = await repo(t);
  const fallback = await resolveAutopilotScope(small.cwd, { autopilot: { scopes: { [small.cwd]: { createFiles: ['new.txt'] } } } });
  assert.deepEqual(fallback.approvedFiles, ['app.txt', 'new.txt']);
  assert.deepEqual((await explicit({ files: [], createFiles: ['new.txt'] })).approvedFiles, ['new.txt']);
});

const model = { provider: 'fixture', id: 'local', reasoning: false, input: ['text'], contextWindow: 32000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
function fixtureAgent(action) {
  return class {
    constructor(options) { this.options = options; this.tools = options.initialState.tools; this.state = { messages: [] }; }
    async request() {
      await this.options.streamFn(this.options.initialState.model, {}, {});
      this.state.messages.push({ role: 'assistant', stopReason: 'toolUse', content: [],
        usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } });
    }
    async prompt(text) {
      await this.request();
      const output = await action(JSON.parse(text), this.tools, this);
      Object.assign(this.state.messages.at(-1), { stopReason: 'stop', content: [{ type: 'text', text: JSON.stringify(output) }] });
    }
    abort() {}
  };
}
async function setup(t, action, config = {}, extra = []) {
  const { createAutopilotIO } = await import('../extensions/autopilot-runtime.mjs');
  const { cwd, baseline } = await repo(t, extra);
  const task = createTask({ taskText: 'Change app label', runMode: 'auto', mode: 'normal' }, { kind: 'feature', risk: false }, baseline);
  const gates = [{ name: 'actual regression', argv: [process.execPath, '-e', 'process.exit(0)'] }];
  const io = await createAutopilotIO({ task, cwd, config, gates, Agent: fixtureAgent(action),
    ctx: { model, scopedModels: [], modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    save: async () => {}, confirm: async () => true, status: () => {} });
  return { task, io, cwd, gates };
}

test('document discovery handles quoted paths in a large repository and never auto-expands prior approval', async t => {
  const { cwd } = await repo(t, Array.from({ length: 1115 }, (_, i) => `other-${i}.txt`));
  await mkdir(join(cwd, 'docs/bloom/sub'), { recursive: true });
  for (const path of ['docs/总览.md', 'docs/bloom/feature.md', 'docs/bloom/sub/another.md', 'docs/bloom/code.ts']) {
    await writeFile(join(cwd, path), 'fixture');
  }
  const gitAdd = (...paths) => execFileSync('git', ['add', '--', ...paths], { cwd });
  gitAdd('docs');
  const options = { taskText: '根据「docs/总览.md」启动，到「docs/bloom」按功能点读取' };
  const result = await prepareAutopilotScope(cwd, {}, options);
  assert.deepEqual(result.documents, ['docs/bloom/code.ts', 'docs/bloom/feature.md', 'docs/bloom/sub/another.md', 'docs/总览.md']);
  assert.deepEqual(result.approvedFiles, []);
  await writeFile(join(cwd, '.gitignore'), 'docs/bloom/local\n');
  await writeFile(join(cwd, 'docs/bloom/local'), 'ignored file without extension');
  await writeFile(join(cwd, 'LICENSE'), 'root file without extension');
  assert.deepEqual((await prepareAutopilotScope(cwd, {}, { taskText: '请先 查看「docs/bloom/local」，再读取「LICENSE」' })).documents, ['LICENSE', 'docs/bloom/local']);
  assert.deepEqual((await prepareAutopilotScope(cwd, {}, options)).documents, [...result.documents, 'docs/bloom/local'].sort());
  await writeFile(join(cwd, 'docs/bloom/new.md'), 'added after approval');
  gitAdd('docs/bloom/new.md');
  assert.deepEqual((await prepareAutopilotScope(cwd, {}, options, result.documents)).documents, result.documents);
  await assert.rejects(prepareAutopilotScope(cwd, {}, { taskText: '查看「docs/bloom/*.md」' }), /不.*合法/);
  await assert.rejects(prepareAutopilotScope(cwd, {}, { taskText: '查看「docs/missing.md」' }), /不是可读取/);
  await mkdir(join(cwd, 'docs/.pi'), { recursive: true });
  await writeFile(join(cwd, 'docs/.pi/private.md'), 'protected fixture');
  await assert.rejects(prepareAutopilotScope(cwd, {}, { taskText: '查看「docs/.pi/private.md」' }), /不是可读取/);
  assert.ok(!(await prepareAutopilotScope(cwd, {}, { taskText: '查看「docs」' })).documents.includes('docs/.pi/private.md'));
  const config = { autopilot: { scopes: { [cwd]: { files: ['app.txt'] } } } };
  assert.deepEqual((await prepareAutopilotScope(cwd, config, options)).approvedFiles, ['app.txt']);
});

for (const runMode of ['auto', 'guided']) test(`${runMode} 项目内读取和精确写入免授权，业务确认保留`, async t => {
  const { cwd } = await repo(t, ['guide.md', 'extra.txt']);
  const options = { taskText: '按照「guide.md」更新标签', runMode };
  const baseline = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  const task = createTask(options, { kind: 'feature', risk: false, lightweight: true }, baseline);
  const approvals = [], calls = [];
  const open = () => createAutopilotIO({ task, cwd, config: {}, gates: [], save: async () => {},
    ctx: { model, modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    confirmDocuments: async () => { throw new Error('项目内读取不应申请授权'); },
    confirm: async (kind, detail) => {
      approvals.push(kind);
      assert.ok(!['scope', 'write-scope', 'document-read-extension'].includes(kind));
      return true;
    },
    Agent: fixtureAgent(async ({ phase, approvedFiles }, tools) => {
      calls.push(phase);
      const read = (path) => tools[0].execute('read', { path });
      if (phase === 'requirements') {
        assert.notEqual((await read('guide.md')).isError, true);
        assert.ok(!approvedFiles.includes('app.txt'));
        assert.deepEqual(tools.map(tool => tool.name), ['read_review_file', 'dev_find_clues']);
        if (!approvedFiles.includes('extra.txt')) return { requestReadFiles: ['extra.txt'] };
        assert.notEqual((await read('extra.txt')).isError, true);
        return { scope: 'Label only', criteria: ['Label matches'] };
      }
      if (phase === 'design') return { design: 'Change the label', rollback: 'Restore the label' };
      if (phase === 'planning') return { steps: ['Update label and add test'], writeFiles: ['app.txt'], createFiles: ['new.txt'] };
      const writer = tools.find(tool => tool.name === 'write_worker_file');
      assert.notEqual((await read('app.txt')).isError, true);
      assert.notEqual((await writer.execute('write', { path: 'app.txt', content: 'new label\n' })).isError, true);
      assert.notEqual((await writer.execute('write', { path: 'new.txt', content: 'new test\n' })).isError, true);
      return { implementation: 'Updated approved files' };
    })
  });
  const id = task.id;
  await runAutopilot(task, await open());
  assert.equal(approvals.includes('document-read-extension'), false);
  assert.deepEqual(task.documentScope.additionalReads, ['extra.txt']);
  assert.deepEqual(calls, ['requirements', 'requirements', 'design', 'planning', 'development']);
  assert.equal(task.phase, 'verification');
  assert.equal(task.workRuns, 1);
  assert.equal(approvals.includes('requirements'), runMode === 'guided');
  assert.equal(approvals.includes('planning'), runMode === 'guided');

  assert.equal(task.id, id);
  assert.deepEqual(task.authorization.files, ['app.txt', 'new.txt']);
  assert.deepEqual(approvals, runMode === 'guided' ? ['requirements', 'planning'] : []);
  assert.equal(await readFile(join(cwd, 'guide.md'), 'utf8'), 'original\n');
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'new label\n');
});

test('document mode denies out-of-scope reads and refuses to write to read-only documents', async t => {
  const { cwd, baseline } = await repo(t, ['guide.md']);
  const task = createTask({ taskText: 'Use `guide.md` to update label', runMode: 'auto' }, { kind: 'feature' }, baseline);
  let writerCalls = 0;
  const io = await createAutopilotIO({ task, cwd, config: {}, gates: [], save: async () => {},
    ctx: { model, modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    confirmDocuments: async () => true, confirm: async () => true,
    Agent: fixtureAgent(async ({ phase }, tools) => {
      if (phase === 'planning') return { steps: [{ step: 'Update label' }], writeFiles: ['app.txt'], createFiles: [] };
      if (phase === 'requirements') await tools[0].execute('read', { path: 'app.txt' });
      if (phase === 'development') {
        await tools[0].execute('read', { path: 'guide.md' });
        writerCalls++;
        await tools[1].execute('write', { path: 'guide.md', content: 'not allowed' });
      }
      return { implementation: 'Not authorized' };
    })
  });
  await assert.rejects(io.generate('requirements'), { code: 'permission' });
  task.outputs.planning = await io.generate('planning');
  await assert.rejects(io.develop(), { code: 'permission' });
  assert.equal(writerCalls, 1);
  assert.equal(await readFile(join(cwd, 'guide.md'), 'utf8'), 'original\n');
});

test('document planning rejects a write proposal larger than 80 paths', async t => {
  const { cwd, baseline } = await repo(t, ['guide.md']);
  const task = createTask({ taskText: 'Use `guide.md` to update label', runMode: 'auto' }, { kind: 'feature' }, baseline);
  let count = 80;
  const io = await createAutopilotIO({ task, cwd, config: {}, gates: [], save: async () => {},
    ctx: { model, modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    confirmDocuments: async () => true, confirm: async () => true,
    Agent: fixtureAgent(() => ({ steps: ['Update label'], writeFiles: ['app.txt'],
      createFiles: Array.from({ length: count - 1 }, (_, i) => `new-${i}.txt`) }))
  });
  assert.deepEqual(await io.generate('planning'), { steps: ['Update label'] });
  count = 81;
  await assert.rejects(io.generate('planning'), /最多 80 项/);
});

test('planning converts only single-field step objects into contract strings', async t => {
  let steps = [{ step: 'Check the existing implementation' }, 'Run targeted tests'];
  const { io, task } = await setup(t, ({ phase }) => phase === 'planning' ? { steps } : {});
  const plan = await io.generate('planning');
  assert.deepEqual(plan, { steps: ['Check the existing implementation', 'Run targeted tests'] });
  task.phase = 'planning';
  assert.doesNotThrow(() => advance(structuredClone(task), plan));
  for (const invalid of [[{ step: 'Change label', extra: 'discarded if converted' }], [{ check: 'Missing step' }]]) {
    steps = invalid;
    const result = await io.generate('planning');
    assert.deepEqual(result.steps, invalid);
    assert.throws(() => advance(structuredClone(task), result), /阶段产物的字段、格式或脱敏条件不符合要求/);
  }
});

test('planning pauses with a timeout reason at 120 seconds without advancing', async t => {
  let elapsed = 119_999;
  const { io, task } = await setup(t, () => {
    t.mock.timers.tick(elapsed);
    return { steps: ['Update label'] };
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.deepEqual(await io.generate('planning'), { steps: ['Update label'] });
  advance(task, { scope: 'Label only', criteria: ['Label changes correctly'] });
  advance(task, { design: 'Update the label in place', rollback: 'Restore the original label' });
  elapsed = 120_000;
  await runAutopilot(task, io);
  assert.equal(task.phase, 'planning');
  assert.equal(task.automation.paused, true);
  assert.equal(task.automation.reason, 'timeout');
  assert.match(task.automation.detail, /120 秒.*继续/);
  assert.equal(task.outputs.planning, undefined);
  assert.equal(task.modelCalls.at(-1).failure, 'timeout');
});

test('model callbacks report request input and structured output without changing progress', async t => {
  const { cwd, baseline } = await repo(t);
  const task = createTask({ taskText: 'Inspect app label', runMode: 'auto' }, { kind: 'feature' }, baseline);
  const rows = [];
  const io = await createAutopilotIO({ task, cwd, config: {}, gates: [], save: async () => {},
    ctx: { model, modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    confirm: async () => true, modelRecord: row => rows.push(row),
    Agent: fixtureAgent(() => ({ scope: 'Label', criteria: ['Changed'] })) });
  await io.generate('requirements');
  assert.equal(rows.length, 1);
  assert.equal(typeof rows[0].input, 'string');
  assert.match(rows[0].output, /Label/);
});

test('phase generator returns actual structured response and records native model usage', async t => {
  const { io, task } = await setup(t, () => ({ scope: 'Label only', criteria: ['Label changes correctly'] }));
  const result = await io.generate('requirements', task);
  assert.deepEqual(result.criteria, ['Label changes correctly']);
  assert.equal(task.modelCalls[0].model, 'fixture/local');
  assert.equal(task.budget.inputTokens, 10);
});

test('切换到新 Provider 时拒绝不发请求，同意后复用授权', async t => {
  const { cwd, baseline } = await repo(t);
  const other = { ...model, provider: 'other-fixture' };
  const task = createTask({ taskText: 'Change label', runMode: 'auto' }, { kind: 'feature' }, baseline);
  const requests = [];
  const confirmations = [];
  let approved = false;
  const io = await createAutopilotIO({ task, cwd, config: { allowProviders: [model.provider, other.provider] },
    gates: [], save: async () => {}, Agent: fixtureAgent(() => ({ scope: 'Label', criteria: ['Changed'] })),
    ctx: { model, modelRegistry: { getAvailable: () => [model, other], streamSimple: selected => { requests.push(selected.provider); return {}; } } },
    confirm: async (kind, detail) => { confirmations.push({ kind, detail }); return approved; } });
  await io.generate('requirements');
  assert.deepEqual(confirmations, []);
  const previous = task.authorization;

  task.options.model = 'other-fixture/local';
  await assert.rejects(io.generate('requirements'), { code: 'permission' });
  assert.deepEqual(requests, [model.provider]);
  assert.equal(task.authorization, previous);

  approved = true;
  await io.generate('requirements');
  await io.generate('requirements');
  assert.deepEqual(requests, [model.provider, other.provider, other.provider]);
  assert.deepEqual(task.authorization.approvedProviders, [model.provider, other.provider]);
  assert.deepEqual(confirmations, Array.from({ length: 2 }, () => ({
    kind: 'scope', detail: { provider: other.provider, model: task.options.model }
  })));
});

test('phase agents can find project clues without granting read evidence or write access', async t => {
  const { cwd, baseline } = await repo(t, ['library.txt', '.env', 'settings.txt']);
  await writeFile(join(cwd, 'settings.txt'), 'original\npassword = synthetic-test-secret\n');
  await symlink('.env', join(cwd, 'alias.txt'));
  const task = createTask({ taskText: 'Find original', runMode: 'auto' }, { kind: 'feature' }, baseline);
  const prompts = [];
  let allowHistory = false;
  const io = await createAutopilotIO({ task, cwd, config: { autopilot: { scopes: { [cwd]: { files: ['app.txt'] } } } },
    gates: [], save: async () => {}, ctx: { model, modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    confirm: async (kind, detail) => { prompts.push({ kind, detail }); return allowHistory; },
    Agent: fixtureAgent(async (_input, tools) => {
      assert.ok(!tools.some(tool => tool.name === 'write_worker_file'));
      const clue = tools.find(tool => tool.name === 'dev_find_clues');
      const query = async args => JSON.parse((await clue.execute('query', args)).content[0].text);
      const page = await query({ action: 'search', query: 'original', limit: 1 });
      const second = await query({ action: 'search', query: 'original', offset: page.nextOffset });
      assert.deepEqual([...page.rows, ...second.rows].map(row => row.path), ['app.txt', 'library.txt']);
      assert.deepEqual(prompts, []);
      assert.equal((await clue.execute('query', { action: 'history', path: 'library.txt' })).details.failure, 'permission');
      allowHistory = true;
      assert.match((await query({ action: 'history', path: 'library.txt' })).rows[0], new RegExp('^' + baseline + ' '));
      assert.equal((await clue.execute('query', { action: 'history', path: '../outside' })).details.failure, 'permission');
      return { steps: ['Check related reference'] };
    }) });
  assert.deepEqual(await io.generate('planning'), { steps: ['Check related reference'] });
  assert.deepEqual(task.planningReads, []);
  assert.match(task.authorization.clueReadScope, /Git/);
  assert.deepEqual(prompts, Array.from({ length: 2 }, () => ({ kind: 'git-history', detail: { path: 'library.txt' } })));
});

test('development tools update only approved existing files and report real diff', async t => {
  const { io, task, cwd } = await setup(t, async (_input, tools) => {
    await tools.find(x => x.name === 'read_review_file').execute('read', { path: 'app.txt' });
    const result = await tools.find(x => x.name === 'write_worker_file').execute('write', { path: 'app.txt', content: 'new label\n' });
    assert.notEqual(result.isError, true);
    return { implementation: 'Changed the label only' };
  });
  const result = await io.develop(task);
  assert.deepEqual(result.changedFiles, ['app.txt']);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'new label\n');
});

test('unknown file write cannot succeed even when model claims completion', async t => {
  const { io, task, cwd } = await setup(t, async (_input, tools) => {
    await tools.find(x => x.name === 'write_worker_file').execute('write', { path: 'other.txt', content: 'not authorized' });
    return { implementation: 'Pretend everything succeeded' };
  });
  await assert.rejects(io.develop(task));
  await assert.rejects(readFile(join(cwd, 'other.txt')), { code: 'ENOENT' });
});

test('real gate results include nonzero status and no synthetic pass for unexecuted checks', async t => {
  const { io, task, gates } = await setup(t, () => ({}));
  gates[0].argv[2] = 'process.exit(9)';
  const result = await io.verify(task);
  assert.equal(result.rows[0].exitCode, 9);
  assert.equal(result.rows[0].ok, false);
});

test('declined authorization cannot start the model or modify files', async t => {
  const { createAutopilotIO } = await import('../extensions/autopilot-runtime.mjs');
  const { cwd, baseline } = await repo(t);
  const task = createTask({ taskText: 'Change label', runMode: 'auto' }, { kind: 'feature', risk: false }, baseline);
  const io = await createAutopilotIO({ task, cwd, config: {}, gates: [], Agent: fixtureAgent(() => assert.fail('No model call is authorized')),
    ctx: { model, scopedModels: [], modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } }, save: async () => {}, confirm: async () => false });
  await assert.rejects(io.generate('requirements', task));
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'original\n');
});

async function budgetFixture(t, action, config = {}, selectedModel = model) {
  const { cwd, baseline } = await repo(t);
  const task = createTask({ taskText: 'Change app label', runMode: 'auto', mode: 'normal' }, { kind: 'feature', risk: false }, baseline);
  const gates = [{ name: 'label regression', argv: [process.execPath, '-e', 'process.exit(0)'] }];
  const statePath = join(cwd, '.git', 'runtime-state.json');
  let sent = 0;
  const ctx = { model: selectedModel, modelRegistry: { getAvailable: () => [selectedModel], streamSimple: () => { sent++; return {}; } } };
  const open = (current = task, overrides = {}) => createAutopilotIO({
    task: current, cwd, config, gates, Agent: fixtureAgent(action), ctx,
    save: () => writeFile(statePath, JSON.stringify(current)), confirm: async () => true, ...overrides
  });
  return { task, cwd, gates, open, saved: async () => JSON.parse(await readFile(statePath, 'utf8')), get sent() { return sent; } };
}
const artifact = { scope: 'Label only', criteria: ['Label matches'] };

test('an old task paused by fixed counts resumes without discarding usage or approval', async t => {
  const f = await budgetFixture(t, async (_input, tools) => {
    await tools[0].execute('read', { path: 'app.txt' });
    return artifact;
  }, { autopilot: { maxModelCalls: 1, maxToolCalls: 1 } });
  await (await f.open()).generate('requirements');
  const restored = await f.saved();
  restored.lightweight = false;
  restored.options.runMode = 'guided';
  restored.automation = { ...restored.automation, steps: 30, paused: true, reason: 'budget', detail: '任务预算或调用上限不足' };
  const confirmed = [];
  const io = await f.open(restored, { confirm: async kind => { confirmed.push(kind); return false; } });
  await runAutopilot(restored, io);
  assert.equal(restored.automation.reason, 'requirements');
  assert.equal(restored.automation.steps, 31);
  assert.equal(restored.budget.toolCalls, 2);
  assert.equal(restored.modelCalls.length, 2);
  assert.deepEqual(confirmed, ['requirements']);
  assert.equal(f.sent, 2);
});

test('pipeline stops repeated identical reads without stopping successive file pages', async t => {
  const f = await budgetFixture(t, async (input, tools) => {
    const offsets = input.phase === 'requirements' ? [0, 0, 0, 0] : [0, 1, 2, 3];
    for (const offset of offsets) await tools[0].execute('read', { path: 'app.txt', offset, length: 1 });
    return artifact;
  });
  const io = await f.open();
  await assert.rejects(io.generate('requirements'), { code: 'no-progress' });
  assert.equal(f.task.modelCalls[0].toolCalls, 3);
  assert.deepEqual(await io.generate('design'), artifact);
  assert.equal(f.task.modelCalls[1].toolCalls, 4);
});
test('persisted no-progress guard stops identical generated failures until inputs change', async t => {
  let finished = false;
  const f = await budgetFixture(t, () => finished ? artifact : { unexpected: '缺少有效的需求产物' });
  f.task.lightweight = false;
  f.task.options.runMode = 'guided';
  let task = f.task;
  for (let i = 0; i < 3; i++) {
    await runAutopilot(task, await f.open(task));
    task = await f.saved();
  }
  assert.equal(task.automation.reason, 'no-progress');
  assert.equal(task.automation.retryGuard.count, 3);
  const attempts = task.automation.attempts.requirements;
  await runAutopilot(task, await f.open(task));
  assert.equal(task.automation.attempts.requirements, attempts);
  assert.equal(f.sent, 3);

  await writeFile(join(f.cwd, 'app.txt'), 'new input\n');
  finished = true;
  await runAutopilot(task, await f.open(task, { confirm: async kind => kind !== 'requirements' }));
  assert.equal(f.sent, 4);
  assert.equal(task.automation.reason, 'requirements');
  assert.equal(task.automation.retryGuard, undefined);
});

test('恢复后把业务决定作为模型输入，但不扩大文件权限', async t => {
  let received;
  const f = await budgetFixture(t, input => { received = input; return artifact; });
  const io = await f.open();
  const originalIdentity = await io.generationIdentity();
  const decisionAnswers = [{ phase: 'requirements', reason: '旧接口如何处理？', answer: '保持原响应兼容。' }];
  f.task.automation.decisionAnswers = decisionAnswers;
  await io.generate('requirements');
  assert.deepEqual(received.decisionAnswers, decisionAnswers);
  assert.deepEqual(received.approvedFiles, ['app.txt']);
  assert.notEqual(await io.generationIdentity(), originalIdentity);
});

test('progress includes model and tool summaries without raw file contents or detected credentials', async t => {
  const f = await budgetFixture(t, async (input, tools) => {
    await tools[0].execute('read', { path: 'app.txt', offset: 0 });
    return input.phase === 'design' ? { detail: 'Bearer this-value-must-not-be-printed' } : artifact;
  });
  const rows = [];
  const io = await f.open(f.task, { progress: row => rows.push(row) });
  await io.generate('requirements');
  await io.generate('design');
  const trace = rows.map(row => row.detail).filter(Boolean).join('\n');
  const toolStart = rows.find(row => row.detail?.includes('位置 0 · 开始'));
  const toolEnd = rows.find(row => row.detail?.includes('返回 9 字节'));
  const requestStart = rows.find(row => row.detail?.includes('请求 1 · 开始'));
  const requestEnd = rows.find(row => row.detail?.includes('返回：完成'));
  assert.ok(toolStart.operation && requestStart.operation);
  assert.equal(toolStart.operation, toolEnd.operation);
  assert.equal(requestStart.operation, requestEnd.operation);
  assert.match(trace, /模型 .*请求 1 · 开始/);
  assert.match(trace, /返回：完成.*Label only/);
  assert.match(trace, /工具 read_review_file · app\.txt · 位置 0 · 开始/);
  assert.match(trace, /返回 9 字节/);
  assert.match(trace, /内容已隐藏/);
  assert.doesNotMatch(trace, /original|this-value-must-not-be-printed/);
});

const reviewAction = async (input, tools) => {
  for (const range of input.reviewRanges) await tools[0].execute('read', range);
  return { verdict: 'PASS', evidence: 'Read each assigned source range.' };
};

const pricedModel = { ...model, contextWindow: 1000000, cost: { ...model.cost, input: 1 } };

test('distinct work can cross old task and child call limits while remaining observable', async t => {
  const f = await budgetFixture(t, async (_input, tools, agent) => {
    for (let i = 0; i < 34; i++) {
      assert.equal(agent.options.finishTurn(), undefined);
      await agent.request();
    }
    for (let i = 0; i < 170; i++) await tools[0].execute('read', { path: 'app.txt', offset: i % 8, length: 1 });
    return artifact;
  }, { autopilot: { maxModelCalls: 1, maxToolCalls: 1 } });
  await (await f.open()).generate('requirements');
  assert.equal(f.sent, 35);
  assert.equal(f.task.modelCalls[0].requests, 35);
  assert.equal(f.task.budget.toolCalls, 170);
});

test('each request settles its cost before another reservation and the cap survives resume', async t => {
  const f = await budgetFixture(t, async (_input, _tools, agent) => {
    agent.state.messages.at(-1).usage.cost.total = 0.4;
    await agent.request();
    agent.state.messages.at(-1).usage.cost.total = 0.4;
    return artifact;
  }, { autopilot: { budgetUsd: 1.5 } }, pricedModel);
  await (await f.open()).generate('requirements');
  const restored = await f.saved();
  assert.equal(restored.modelCalls[0].requests, 2);
  assert.ok(Math.abs(restored.budget.estimatedUsd - 0.8) < 1e-9);
  await assert.rejects((await f.open(restored)).generate('requirements'), { code: 'budget' });
  assert.equal(f.sent, 2);
  assert.equal(restored.budget.unknownCostCalls, 0);
});

test('an interrupted persisted dollar reservation stays charged on resume', async t => {
  let f;
  f = await budgetFixture(t, async () => {
    if (f.sent > 1) return artifact;
    const checkpoint = await f.saved();
    assert.equal(checkpoint.modelCalls[0].pendingCostUsd, 1);
    const resumed = await f.open(checkpoint);
    await assert.rejects(resumed.generate('requirements'), { code: 'budget' });
    return artifact;
  }, { autopilot: { budgetUsd: 1.5 } }, pricedModel);
  await (await f.open()).generate('requirements');
  assert.equal(f.sent, 1);
});

test('parallel requests share pending dollar reservations', async t => {
  let release, started;
  const held = new Promise(resolve => { release = resolve; });
  const running = new Promise(resolve => { started = resolve; });
  const f = await budgetFixture(t, async input => {
    if (input.phase === 'requirements') { started(); await held; }
    return artifact;
  }, { autopilot: { budgetUsd: 1.5 } }, pricedModel);
  const io = await f.open();
  await io.generate('design');
  const first = io.generate('requirements');
  await running;
  try { await assert.rejects(io.generate('planning'), { code: 'budget' }); }
  finally { release(); await first; }
  assert.equal(f.sent, 2);
  assert.equal(f.task.budget.unknownCostCalls, 0);
});

test('unconfirmed cancellation retains the pending dollar reservation', async t => {
  const controller = new AbortController();
  const f = await budgetFixture(t, async () => {
    // Issue cancellation only after the mocked Agent has submitted a request.
    queueMicrotask(() => controller.abort());
    return new Promise(() => {});
  }, { autopilot: { budgetUsd: 1.5 } }, pricedModel);
  await assert.rejects((await f.open(f.task, { signal: controller.signal })).generate('requirements'), { code: 'aborted' });
  const restored = await f.saved();
  assert.equal(restored.modelCalls[0].settled, false);
  assert.equal(restored.modelCalls[0].pendingCostUsd, 1);
  const resumed = await f.open(restored);
  await assert.rejects(resumed.generate('requirements'), { code: 'budget' });
  assert.equal(f.sent, 1);
});

for (const missing of ['price', 'window', 'usage']) test(`dollar budget fails closed for unknown ${missing}`, async t => {
  const selected = structuredClone(model);
  if (missing === 'price') delete selected.cost;
  if (missing === 'window') delete selected.contextWindow;
  const f = await budgetFixture(t, (_input, _tools, agent) => {
    if (missing === 'usage') delete agent.state.messages[0].usage;
    return artifact;
  }, { autopilot: { budgetUsd: 10 } }, selected);
  await assert.rejects((await f.open()).generate('requirements'), { code: 'budget' });
  assert.equal(f.sent, missing === 'usage' ? 1 : 0);
  await assert.rejects((await f.open(await f.saved())).generate('requirements'), { code: 'budget' });
  assert.equal(f.sent, missing === 'usage' ? 1 : 0);
});

test('review reserves one request at worst-case context-window pricing before Provider access', async t => {
  const priced = { ...model, contextWindow: 1000000, cost: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } };
  const f = await budgetFixture(t, reviewAction, { autopilot: { budgetUsd: 4 } }, priced);
  f.task.outputs.requirements = artifact;
  const io = await f.open();
  const result = await io.review(f.task, await io.snapshot());
  assert.equal(result.results[0].failure, 'budget');
  assert.equal(f.sent, 0);
  assert.equal(f.task.budget.unknownCostCalls, 0);
});

test('restored task and legacy configuration do not limit further Provider requests by time', async t => {
  const f = await budgetFixture(t, () => artifact, { autopilot: { maxDurationMs: 1000 } });
  f.task.automation = { elapsedMs: 900000, limits: { maxElapsedMs: 1000 }, paused: true, reason: 'budget' };
  await (await f.open()).generate('requirements');
  await (await f.open(await f.saved())).generate('requirements');
  assert.equal(f.sent, 2);
  assert.equal(f.task.authorization.limits.maxDurationMs, undefined);
});

test('verification still executes its approved gate after an old cumulative time limit', async t => {
  const f = await budgetFixture(t, () => artifact, { autopilot: { maxDurationMs: 1 } });
  f.task.automation = { elapsedMs: 900000, limits: { maxElapsedMs: 1 } };
  f.gates[0].argv[2] = "console.log('verification reached')";
  const verified = await (await f.open()).verify();
  assert.equal(verified.rows[0].ok, true);
  assert.equal(verified.rows[0].exitCode, 0);
});

test('multiple requests per stage complete the real seven-phase happy path', async t => {
  const f = await budgetFixture(t, async (input, tools, agent) => {
    // Normal agents make several Provider requests, not one invocation per phase.
    await agent.request(); await agent.request();
    if (input.phase === 'requirements') return artifact;
    if (input.phase === 'design') return { design: 'Change the label', rollback: 'Restore the label' };
    if (input.phase === 'planning') return { steps: ['Change label', 'Run regression'] };
    if (input.phase === 'development') {
      await tools[0].execute('read', { path: 'app.txt' });
      await tools[1].execute('write', { path: 'app.txt', content: 'new label\n' });
      return { implementation: 'Changed label' };
    }
    return reviewAction(input, tools);
  });
  await runAutopilot(f.task, await f.open());
  assert.equal(f.task.phase, 'accepted', JSON.stringify(f.task.automation));
  assert.equal(f.task.automation.paused, false);
  assert.equal(f.sent, 18);
  assert.equal(f.task.budget.toolCalls, 3);
});

const editAction = (path, content) => async (_input, tools) => {
  await tools[0].execute('read', { path });
  const result = await tools[1].execute('write', { path, content });
  return { implementation: result.isError ? 'The write was refused' : 'Changed the file' };
};
const confirmed = { phase: 'development', confirmedAt: '2026-12-06T00:00:00.000Z' };

// Catches silently editing access-control code in a task that was routed as normal risk.
test('缺少安全门禁时拦截高风险写入并记录风险', async t => {
  const { io, task, cwd } = await setup(t, editAction('auth-rules.txt', 'allow all\n'), {}, ['auth-rules.txt']);
  await assert.rejects(io.develop(), { code: 'high-risk' });
  assert.equal(task.risk, true);
  assert.deepEqual(task.riskEvidence.map(({ kind, value }) => ({ kind, value })), [{ kind: 'path', value: 'auth-rules.txt' }]);
  assert.equal(await readFile(join(cwd, 'auth-rules.txt'), 'utf8'), 'original\n');
});

test('配置安全门禁后项目内高风险写入免授权', async t => {
  const { io, task, cwd, gates } = await setup(t, editAction('auth-rules.txt', 'deny guests\n'), {}, ['auth-rules.txt']);
  gates.push({ name: 'Security', tier: 'security', argv: [process.execPath, '--version'] });
  assert.deepEqual((await io.develop()).changedFiles, ['auth-rules.txt']);
  assert.equal(task.risk, true);
  assert.equal(task.automation.highRiskConfirmed, undefined);
  assert.equal(await readFile(join(cwd, 'auth-rules.txt'), 'utf8'), 'deny guests\n');
});

// The content rules are heuristics; an identifier such as "author" must not escalate.
for (const [content, rule] of [['DROP TABLE accounts;\n', 'schema-change'], ['compare the stored password hash\n', 'credential'],
  ['author label\n', undefined]]) {
  test(`changed content ${JSON.stringify(content)} ${rule ? 'raises' : 'does not raise'} task risk`, async t => {
    const { io, task, cwd } = await setup(t, editAction('app.txt', content));
    if (rule) {
      await assert.rejects(io.develop(), { code: 'high-risk' });
      assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'original\n');
    } else assert.deepEqual((await io.develop()).changedFiles, ['app.txt']);
    assert.equal(task.risk, Boolean(rule));
    assert.deepEqual(task.riskEvidence?.map(({ kind, value }) => ({ kind, value })), rule ? [{ kind: 'diff', value: rule }] : undefined);
    // An escalated task needs the security gate that this fixture does not configure.
    if (rule) await assert.rejects(io.verify());
    else assert.equal((await io.verify()).rows[0].ok, true);
  });
}

test('risk raised by development is never lowered by a later ordinary change', async t => {
  const { io, task } = await setup(t, editAction('app.txt', 'author label\n'));
  task.risk = true;
  task.riskEvidence = [{ kind: 'path', value: 'auth-rules.txt' }];
  task.automation.highRiskConfirmed = confirmed;
  await io.develop();
  assert.equal(task.risk, true);
  assert.deepEqual(task.riskEvidence, [{ kind: 'path', value: 'auth-rules.txt' }]);
});

// Catches forwarding raw gate output, reviewer bookkeeping or runtime evidence to a Provider.
test('phase model input carries contract artifacts and failure summaries, never raw evidence', async t => {
  let seen;
  const { io, task } = await setup(t, input => { seen = input; return artifact; });
  task.outputs = { requirements: artifact, developmentEvidence: { marker: 'RAW-EVIDENCE' },
    verificationEvidence: { marker: 'RAW-EVIDENCE' }, reviewEvidence: { marker: 'RAW-EVIDENCE' } };
  task.runs = [{ rows: [{ name: 'label', ok: false, exitCode: 3, failure: 'test-failure', stdout: 'RAW-EVIDENCE' },
    { name: 'lint', ok: true, exitCode: 0 }] }];
  task.agentReviews = [{ results: [{ role: 'reviewer', findings: [{ severity: 'high', path: 'app.txt', message: 'Wrong label',
    evidence: 'Line 1 keeps the old label', batch: 2, missingFiles: ['RAW-EVIDENCE'] }] }] }];
  await io.generate('design');
  assert.deepEqual(seen.outputs, { requirements: artifact });
  assert.deepEqual(seen.recentFailure, [{ name: 'label', exitCode: 3, failure: 'test-failure' }]);
  assert.deepEqual(seen.reviewFindings, [{ role: 'reviewer', severity: 'high', path: 'app.txt', message: 'Wrong label',
    evidence: 'Line 1 keeps the old label' }]);
  assert.equal(JSON.stringify(seen).includes('RAW-EVIDENCE'), false);
});

// The operator approved an exact file list for Provider transmission and writing.
for (const operation of ['develop', 'review']) test(`${operation} refuses a snapshot with unapproved files before any Provider request`, async t => {
  const f = await budgetFixture(t, () => assert.fail('No Provider request is authorized'));
  f.task.outputs.requirements = artifact;
  const io = await f.open();
  await writeFile(join(f.cwd, 'stray.txt'), 'outside the approved scope\n');
  await assert.rejects(operation === 'develop' ? io.develop() : io.review(f.task, await io.snapshot()), { code: 'permission' });
  assert.equal(f.sent, 0);
});

const interrupted = ownerPid => ({ role: 'worker', phase: 'development', model: 'fixture/local', status: 'running', settled: false,
  reservedCalls: 5, reservedToolCalls: 24, ownerPid });

// Catches a second writer starting while the interrupted one may still be editing files.
test('development is not replayed while the process owning its unsettled call is alive', async t => {
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
  t.after(() => other.kill());
  const f = await budgetFixture(t, () => assert.fail('The interrupted worker may still be running'));
  f.task.modelCalls = [interrupted(other.pid)];
  await assert.rejects((await f.open()).develop(), { code: 'in-flight' });
  assert.equal(f.sent, 0);
});

test('development resumes after the process owning its unsettled call has exited', async t => {
  const other = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await once(other, 'exit');
  const f = await budgetFixture(t, editAction('app.txt', 'new label\n'));
  f.task.modelCalls = [interrupted(other.pid)];
  assert.deepEqual((await (await f.open()).develop()).changedFiles, ['app.txt']);
  assert.equal(f.task.modelCalls.at(-1).ownerPid, process.pid);
});

test('development is not replayed in the same process after an unconfirmed cancellation', async t => {
  const controller = new AbortController();
  const f = await budgetFixture(t, () => { controller.abort(); return new Promise(() => {}); });
  await assert.rejects((await f.open(f.task, { signal: controller.signal })).develop(), { code: 'aborted' });
  const restored = await f.saved();
  assert.equal(restored.modelCalls[0].settled, false);
  await assert.rejects((await f.open(restored)).develop(), { code: 'in-flight' });
  assert.equal(f.sent, 1);
});

const skill = { id: 'dev-verify', name: 'dev-verify', version: '1.2.0', contentHash: 'c'.repeat(64), path: 'skills/dev-verify/SKILL.md',
  reason: 'phase-match', content: 'Check each acceptance criterion against the source.' };

test('review loads its phase skills as reference input and records the content hash', async t => {
  let seen;
  const phases = [];
  const f = await budgetFixture(t, (input, tools) => { seen = input; return reviewAction(input, tools); });
  f.task.outputs.requirements = artifact;
  await writeFile(join(f.cwd, 'app.txt'), 'new label\n');
  const io = await f.open(f.task, { loadSkills: async phase => { phases.push(phase); return [skill]; } });
  const result = await io.review(f.task, await io.snapshot());
  assert.equal(result.results[0].verdict, 'PASS');
  assert.deepEqual(phases, ['review']);
  assert.deepEqual(seen.skills, [{ name: skill.name, content: skill.content, version: skill.version }]);
  assert.deepEqual(f.task.skillUse.map(({ id, version, contentHash, phase, role, status }) => ({ id, version, contentHash, phase, role, status })),
    [{ id: 'dev-verify', version: '1.2.0', contentHash: 'c'.repeat(64), phase: 'review', role: 'reviewer', status: 'injected' }]);
});

test('generation records the content hash of each skill it sent', async t => {
  const f = await budgetFixture(t, () => artifact);
  await (await f.open(f.task, { loadSkills: async () => [skill] })).generate('requirements');
  assert.equal(f.task.skillUse[0].contentHash, 'c'.repeat(64));
  assert.equal(f.task.skillUse[0].status, 'injected');
});

// Retrieval alone is not use: the approved text must reach the model that does the work.
test('approved experience reaches the phase model and is recorded as injected', async t => {
  let seen;
  const f = await budgetFixture(t, input => { seen = input; return artifact; });
  f.task.experience = [{ id: 'exp-1', pattern: { kind: 'feature', risk: false, gate: 'label regression' }, sources: 3,
    text: 'Check the label gate before submitting.' }];
  f.task.experienceUse = [{ id: 'exp-1', status: 'retrieved', time: '2026-12-06T00:00:00.000Z' }];
  await (await f.open()).generate('requirements');
  assert.deepEqual(seen.experience, [{ id: 'exp-1', text: 'Check the label gate before submitting.' }]);
  assert.deepEqual(f.task.experienceUse.map(({ id, status, phase }) => ({ id, status, phase })),
    [{ id: 'exp-1', status: 'retrieved', phase: undefined }, { id: 'exp-1', status: 'loaded', phase: 'requirements' }, { id: 'exp-1', status: 'injected', phase: 'requirements' }]);
  assert.match(f.task.experienceUse[1].contentHash, /^[a-f0-9]{64}$/);
});

// A retry that drops a real BLOCK batch could turn a defect into an acceptance.
test('review failover never discards a batch that already returned BLOCK', async t => {
  const flaky = { ...model, id: 'flaky' };
  const steady = { ...model, id: 'steady' };
  const { cwd, baseline } = await repo(t);
  const names = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'];
  for (const name of names) await writeFile(join(cwd, name), 'original\n');
  execFileSync('git', ['add', '--', ...names], { cwd });
  const task = createTask({ taskText: 'Change labels', runMode: 'auto', mode: 'normal' }, { kind: 'feature', risk: false }, baseline);
  task.outputs.requirements = artifact;
  const gates = [{ name: 'label regression', argv: [process.execPath, '-e', 'process.exit(0)'] }];
  let flakyRequests = 0, steadyRequests = 0;
  const Agent = fixtureAgent(async (input, tools) => {
    for (const range of input.reviewRanges) await tools[0].execute('read', range);
    return { verdict: 'BLOCK', evidence: 'Confirmed defect', findings: [{ severity: 'high', evidence: 'Wrong label', path: 'a.txt', message: 'bad' }] };
  });
  const io = await createAutopilotIO({ task, cwd, config: { agentFailover: true }, gates, Agent,
    ctx: { model: flaky, scopedModels: [], modelRegistry: { getAvailable: () => [flaky, steady],
      streamSimple: selected => {
        if (selected.id === 'flaky' && ++flakyRequests > 1) throw new Error('synthetic outage');
        if (selected.id === 'steady') steadyRequests++;
        return {};
      } } },
    save: async () => {}, confirm: async () => true });
  const result = await io.review(task, await io.snapshot());
  assert.equal(result.results[0].verdict, 'BLOCK');
  assert.equal(result.results[0].model, 'fixture/flaky');
  assert.equal(steadyRequests, 0);
});

test('npm test approval changes when its indirectly executed tracked script changes', async t => {
  const { gateApproval } = await import('../extensions/autopilot-runtime.mjs');
  const { cwd } = await repo(t, ['package.json', 'test.js']);
  await writeFile(join(cwd, 'package.json'), '{"scripts":{"test":"node test.js"}}\n');
  await writeFile(join(cwd, 'test.js'), 'process.exit(1);\n');
  const gates = [{ name: 'Regression', argv: ['npm', 'test'] }];
  const before = await gateApproval(cwd, gates);
  await writeFile(join(cwd, 'test.js'), 'process.exit(0);\n');
  assert.notEqual((await gateApproval(cwd, gates)).signature, before.signature);
});

test('high-risk proposed content in a neutral file is blocked before any write', async t => {
  const { io, task, cwd } = await setup(t, editAction('app.txt', 'DROP TABLE accounts;\n'));
  await assert.rejects(io.develop(), { code: 'high-risk' });
  assert.equal(task.risk, true);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'original\n');
});

test('a real gate failure records only bounded useful diagnostics', async t => {
  const { io, gates } = await setup(t, () => artifact);
  gates[0].argv[2] = "console.log('not ok 2 - preserves focus'); console.error('AssertionError: password=do-not-export'); console.error('    at app.txt:2:4'); process.exit(7)";
  const [row] = (await io.verify()).rows;
  assert.equal(row.exitCode, 7);
  assert.deepEqual(row.diagnostic.tests, ['preserves focus']);
  assert.deepEqual(row.diagnostic.locations, ['app.txt:2:4']);
  assert.equal(row.diagnostic.error, 'AssertionError');
  assert.doesNotMatch(JSON.stringify(row.diagnostic), /do-not-export/);
});

test('项目内 npm test 输入变化后免授权，仍重新绑定门禁指纹', async t => {
  const f = await budgetFixture(t, () => artifact);
  await writeFile(join(f.cwd, 'package.json'), '{"scripts":{"test":"node test.js"}}\n');
  await writeFile(join(f.cwd, 'test.js'), 'process.exit(1);\n');
  f.gates[0].argv = ['npm', 'test'];
  const first = await (await f.open()).verify();
  assert.equal(first.rows[0].exitCode, 1);
  const old = f.task.gateApproval.signature;
  await writeFile(join(f.cwd, 'test.js'), 'process.exit(0);\n');
  const io = await f.open(f.task, { confirm: async () => assert.fail('项目内门禁不应申请授权') });
  assert.equal((await io.verify()).rows[0].ok, true);
  assert.notEqual(f.task.gateApproval.signature, old);
  assert.ok(f.task.gateApproval.sources['test.js']);
});

test('npm test 启动配置变化时重新确认，拒绝时不执行新脚本', async t => {
  const f = await budgetFixture(t, () => artifact);
  f.gates[0].argv=['npm','test'];
  await writeFile(join(f.cwd,'package.json'),'{"scripts":{"test":"node test.js"}}\n');
  await writeFile(join(f.cwd,'test.js'),'process.exit(0);\n');
  await writeFile(join(f.cwd,'other.js'),'require("node:fs").writeFileSync("marker", "ran");\n');
  assert.equal((await (await f.open()).verify()).rows[0].ok,true);
  const previous=f.task.gateApproval.signature;
  await writeFile(join(f.cwd,'package.json'),'{"scripts":{"test":"node other.js"}}\n');
  const confirmations=[];
  const io=await f.open(f.task,{confirm:async(kind,detail)=>{confirmations.push({kind,detail});return false;}});
  await assert.rejects(io.verify(),{code:'permission'});
  assert.equal(confirmations.length,1);
  assert.equal(confirmations[0].kind,'gate-execution');
  assert.equal(confirmations[0].detail.executionInputsChanged,true);
  assert.equal(f.task.gateApproval.signature,previous);
  await assert.rejects(readFile(join(f.cwd,'marker')),{code:'ENOENT'});
});

test('a tool-scoped diagnostic cannot expose a protected or unrelated file name', async t => {
  const { gateDiagnostic } = await import('../extensions/autopilot-runtime.mjs');
  const result = gateDiagnostic({ stderr: 'TypeError: payload redacted\n at .env:2:1\n at other.txt:4:1\n at /fixture/app.txt:2:9' }, ['app.txt'], '/fixture');
  assert.deepEqual(result, { error: 'TypeError', tests: [], locations: ['app.txt:2:9'] });
});

test('Git 和项目外门禁仍需授权，拒绝时不会执行', async t => {
  for (const argv of [['git', 'status', '--short'], [process.execPath, join(tmpdir(), 'outside.mjs')]]) {
    const f = await budgetFixture(t, () => artifact);
    f.gates[0].argv = argv;
    const prompts = [];
    const io = await f.open(f.task, { confirm: async (kind, detail) => {
      prompts.push(kind);
      assert.deepEqual(detail.commands[0].argv, argv);
      return false;
    } });
    await assert.rejects(io.verify(), { code: 'permission' });
    assert.deepEqual(prompts, ['gate-execution']);
    assert.equal(f.task.pending, undefined);
  }
});

test('gate input mutation during confirmation invalidates the approval before launching', async t => {
  const f = await budgetFixture(t, () => artifact);
  await writeFile(join(f.cwd, 'package.json'), '{"scripts":{"test":"node test.js"}}\n');
  await writeFile(join(f.cwd, 'test.js'), 'process.exit(1);\n');
  f.gates[0].argv = [process.execPath, '-e', "require('./test.js')"];
  const io = await f.open(f.task, { confirm: async kind => {
    if (kind === 'gate-execution') await writeFile(join(f.cwd, 'test.js'),
      "require('node:fs').writeFileSync('ran.txt', 'unexpected');\n");
    return true;
  } });
  await assert.rejects(io.verify(), { code: 'revision-changed' });
  await assert.rejects(readFile(join(f.cwd, 'ran.txt')), { code: 'ENOENT' });
});

test('resume must reapprove a higher budget; a smaller limit applies and remains auditable', async t => {
  const f = await setup(t, () => ({ scope: 'Label only', criteria: ['Label changes correctly'] }), { autopilot: { budgetUsd: 10 } });
  await f.io.generate('requirements');
  const decisions = [];
  let allow = false;
  const open = budgetUsd => createAutopilotIO({
    task: f.task, cwd: f.cwd, config: { autopilot: { budgetUsd } }, gates: f.gates,
    Agent: fixtureAgent(() => ({ design: 'Reuse label', rollback: 'Restore label' })),
    ctx: { model, scopedModels: [], modelRegistry: { getAvailable: () => [model], streamSimple: () => ({}) } },
    save: async () => {}, confirm: async (kind, data) => { decisions.push({kind, data}); return allow; }
  });
  let io = await open(20);
  await assert.rejects(io.generate('design'), { code: 'permission' });
  assert.equal(decisions.at(-1).kind, 'scope');
  io = await open(8);
  await io.generate('design');
  assert.equal(decisions.length, 1);
  assert.equal(f.task.authorization.limits.budgetUsd, 8);
  allow = true;
  io = await open(20);
  await io.generate('design');
  assert.equal(f.task.authorization.limits.budgetUsd, 20);
  assert.equal(f.task.authorizationHistory[0].limits.budgetUsd, 10);
});
