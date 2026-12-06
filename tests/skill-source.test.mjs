import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveRegistry, loadPhaseSkills } from '../extensions/skill-registry.mjs';

async function fixture(t, ignored = false) {
  const root = await mkdtemp(join(tmpdir(), 'pi-skill-source-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = async (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  await git(root, ['init', '-q']);
  await writeFile(join(root, '.gitignore'), ignored ? 'SKILL.md\n' : '');
  await writeFile(join(root, 'SKILL.md'), '---\nname: fixture\ndescription: Local test only\n---\nRead approved source.\n');
  await git(root, ['add', '.']);
  await git(root, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']);
  const commit = (await git(root, ['rev-parse', 'HEAD'])).trim();
  const catalog = { skills: { fixture: { name: 'fixture', path: 'SKILL.md', commit, kinds: ['feature'], phases: ['development'], commands: [], exclusive: 'fixture' } } };
  return { root, git, catalog, resolve: () => resolveRegistry(catalog, [{ id: 'fixture', checkout: root }], 'feature', 'development', { git }) };
}

test('pinned tracked skill yields content hash for actual source bytes', async t => {
  const f = await fixture(t);
  const result = await f.resolve();
  assert.equal(result.approved.length, 1);
  assert.match(result.approved[0].contentHash, /^[a-f0-9]{64}$/);
});

test('ignored skill is not part of the pinned commit and must not be loaded', async t => {
  const f = await fixture(t, true);
  const result = await f.resolve();
  assert.equal(result.approved.length, 0);
  assert.equal(result.omitted[0].reason, 'source-not-pinned');
});

test('skip-worktree cannot hide skill bytes changed after pinning', async t => {
  const f = await fixture(t);
  await f.git(f.root, ['update-index', '--skip-worktree', 'SKILL.md']);
  await writeFile(join(f.root, 'SKILL.md'), 'Unapproved changed instruction.');
  const result = await f.resolve();
  assert.equal(result.approved.length, 0);
  assert.equal(result.omitted[0].reason, 'source-not-pinned');
});

test('skill directory is not accepted as readable skill source', async t => {
  const f = await fixture(t);
  await mkdir(join(f.root, 'folder'));
  f.catalog.skills.fixture.path = 'folder';
  const result = await f.resolve();
  assert.equal(result.approved.length, 0);
});

test('phase loader sends actual built-in and pinned bytes with hashes but no verified claim', async t => {
  const f = await fixture(t);
  const result = await loadPhaseSkills('feature', 'development', await f.resolve());
  assert.deepEqual(result.loaded.map(row => row.name), ['dev-feature', 'fixture']);
  assert.ok(result.loaded.every(row => row.content.length && /^[a-f0-9]{64}$/.test(row.contentHash) && row.status === 'loaded'));
  const review = await loadPhaseSkills('fix', 'review');
  assert.equal(review.loaded[0].name, 'dev-review');
});

test('phase loader rechecks actual bytes rather than trusting an earlier approved descriptor', async t => {
  const f = await fixture(t);
  const approved = await f.resolve();
  await writeFile(join(f.root, 'SKILL.md'), 'Different instructions after selection');
  const result = await loadPhaseSkills('feature', 'development', approved);
  assert.deepEqual(result.loaded.map(row => row.name), ['dev-feature']);
  assert.equal(result.omitted[0].reason, 'source-changed');
});

test('combined brief selects design and planning with shared exclusion and skips implementation', async t => {
  const f = await fixture(t);
  for (const [id,phase,group] of [['design','design','design'],['planning','planning','plan'],['duplicate','requirements','design']]) {
    f.catalog.skills[id] = {...f.catalog.skills.fixture,name:id,phases:[phase],exclusive:group};
  }
  const selection = await resolveRegistry(f.catalog,['fixture','design','planning','duplicate'].map(id=>({id,checkout:f.root})),
    'feature','brief',{git:f.git});
  assert.deepEqual(selection.approved.map(row=>row.id),['design','planning']);
  assert.deepEqual(selection.omitted,[{id:'duplicate',reason:'exclusive-group'}]);
});
