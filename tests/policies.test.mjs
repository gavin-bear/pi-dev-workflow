import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chooseModel, safeNote, validateConfig } from '../extensions/core.mjs';
import { deriveCandidate, writeApprovedCandidate } from '../extensions/learning.mjs';
import { readCatalog, resolveRegistry } from '../extensions/skill-registry.mjs';
import { validateJobs } from '../extensions/swarm.mjs';

test('model names do not grant capabilities and override cannot bypass requirements', () => {
  const unknown = { provider: 'custom', id: 'vision-thinking-cheap' };
  const tagged = { provider: 'custom', id: 'normal', input: ['text', 'image'], reasoning: true };
  const config = {
    modelRequirements: { roles: { reviewer: ['reasoning', 'review-approved'] }, tasks: { ui: ['image'] } },
    modelTags: { 'custom/normal': ['review-approved'] },
    models: { byRole: { reviewer: ['custom/vision-thinking-cheap', 'custom/normal'] } }
  };
  const selection = { role: 'reviewer', kind: 'ui' };
  assert.equal(chooseModel([unknown, tagged], unknown, config, selection), tagged);
  assert.equal(chooseModel([unknown, tagged], tagged, config, { ...selection, model: 'custom/vision-thinking-cheap' }), undefined);
});

test('fixed skill registry rejects dirty and mismatched sources and resolves mutual exclusion', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-dev-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalog = await readCatalog();
  const ids = ['superpowers-tdd', 'addy-tdd'];
  for (const id of ids) {
    await mkdir(join(root, id, 'skills', 'test-driven-development'), { recursive: true });
    await writeFile(join(root, id, catalog.skills[id].path), 'synthetic fixture');
  }
  const bindings = ids.map(id => ({ id, checkout: join(root, id) }));
  const git = async (checkout, [action]) => {
    const id = ids.find(candidate => checkout.endsWith(candidate));
    return action === 'status' ? '' : action === 'show' ? 'synthetic fixture' : catalog.skills[id].commit;
  };
  const intact = await resolveRegistry(catalog, bindings, 'feature', 'development', { git });
  assert.equal(intact.approved[0].id, ids[0]);
  assert.deepEqual(intact.omitted, [{ id: ids[1], reason: 'exclusive-group' }]);
  const drift = await resolveRegistry(catalog, bindings, 'feature', 'development', { git: async () => 'other' });
  assert.equal(drift.approved.length, 0);
  assert.equal(drift.omitted[0].reason, 'revision-mismatch');
  const dirty = await resolveRegistry(catalog, bindings, 'feature', 'development', {
    git: async (path, args) => args[0] === 'status' ? ' M SKILL.md' : git(path, args)
  });
  assert.equal(dirty.approved.length, 0);
  assert.equal(dirty.omitted[0].reason, 'checkout-not-clean');
});

test('configuration rejects unbounded swarm and autopilot limits before any run starts', () => {
  const valid = {
    swarm: { maxParallel: 3, timeoutMs: 600000 },
    autopilot: { maxModelCalls: 32, maxToolCalls: 160, maxDurationMs: 600000, budgetUsd: 2,
      scopes: { '/work/project': { files: ['src/app.ts'], createFiles: ['src/new.ts'] } } }
  };
  assert.equal(validateConfig(valid), valid);
  for (const swarm of [{ maxParallel: 0 }, { maxParallel: 9 }, { maxParallel: 1.5 }, { timeoutMs: 0 },
    { timeoutMs: 3600001 }, { workers: 3 }, []]) {
    assert.throws(() => validateConfig({ swarm }), /swarm/);
  }
  for (const autopilot of [{ maxModelCalls: 129 }, { maxToolCalls: 0 }, { maxDurationMs: 3600001 }, { budgetUsd: 0 },
    { scopes: { relative: { files: ['a.ts'] } } }, { scopes: { '/work/project': { files: ['../a.ts'] } } },
    { scopes: { '/work/project': { files: 'a.ts' } } }, { unlimited: true }]) {
    assert.throws(() => validateConfig({ autopilot }), /autopilot/);
  }
});

test('swarm requires explicit disjoint files, including case folded paths', () => {
  const jobs = [{ task: 'Update widget', files: ['app.ts'] }, { task: 'Update footer', files: ['APP.ts'] }];
  assert.throws(() => validateJobs(jobs, safeNote), /重叠/);
  jobs[1].files = ['../outside.ts'];
  assert.throws(() => validateJobs(jobs, safeNote));
  jobs[1].files = ['footer.ts'];
  assert.equal(validateJobs(jobs, safeNote), jobs);
});

test('learning classifies repeated failures and saves each approved candidate once', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'pi-dev-learning-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const task = {
    id: 'sample', verified: { commit: 'b'.repeat(40) }, events: [{ time: '2026-12-06T00:00:00Z' }],
    runs: [
      { rows: [{ name: 'Regression', ok: false }] },
      { rows: [{ name: 'Regression', ok: false }] },
      { rows: [{ name: 'Regression', ok: true }] }
    ]
  };
  const candidate = deriveCandidate(task);
  assert.equal(candidate.type, 'note');
  assert.match(candidate.signal, /统计提醒/);
  const saved = await writeApprovedCandidate(folder, task, 'Review regression script before adoption.');
  assert.equal(saved.duplicate, false);
  assert.match(await readFile(join(folder, saved.name), 'utf8'), /通过的门禁 Regression/);
  assert.deepEqual(await writeApprovedCandidate(folder, task, 'Review regression script before adoption.'), {
    name: saved.name, duplicate: true
  });
  await assert.rejects(writeApprovedCandidate(folder, task, 'password=synthetic'));
});

test('swarm preserves a conflicting integration worktree and leaves the parent untouched', async t => {
  const { execFileSync } = await import('node:child_process');
  const { swarmRun } = await import('../extensions/swarm.mjs');
  const root = await mkdtemp(join(tmpdir(), 'pi-dev-conflict-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  await mkdir(cwd);
  const git = async (dir, args) => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  });
  await git(cwd, ['init', '-q']);
  await writeFile(join(cwd, 'widget.txt'), 'baseline\n');
  await git(cwd, ['add', 'widget.txt']);
  await git(cwd, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline']);
  const base = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
  class FixtureAgent {
    constructor({ initialState }) {
      this.state = { messages: [] };
      this.writer = initialState.tools.find(tool => tool.name === 'write_worker_file');
    }
    async prompt(message) {
      const input = JSON.parse(message);
      await this.writer.execute('dummy', { path: 'widget.txt', content: input.task + '\n' });
      this.state.messages.push({ role: 'assistant', stopReason: 'stop', content: [] });
    }
  }
  const result = await swarmRun({
    Agent: FixtureAgent, ctx: {}, cwd, root, base, git, gates: [],
    jobs: ['first writer', 'second writer'].map(task => ({ task, files: ['widget.txt'] })),
    models: [{ provider: 'fixture', id: 'writer' }, { provider: 'fixture', id: 'writer' }],
    save() {}, testIntegration: () => assert.fail('Conflicting source cannot run integration tests')
  });
  assert.equal(result.status, 'integration-conflict-or-failure');
  assert.match(await git(result.integration, ['diff', '--name-only', '--diff-filter=U']), /widget\.txt/);
  assert.equal(await readFile(join(cwd, 'widget.txt'), 'utf8'), 'baseline\n');
});
