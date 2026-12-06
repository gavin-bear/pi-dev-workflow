import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

async function setup(t) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'pi-revision-')));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = args => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q']);
  await writeFile(join(cwd, 'app.txt'), 'original\n');
  await writeFile(join(cwd, 'removed.txt'), 'old implementation\n');
  git(['add', 'app.txt', 'removed.txt']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline']);
  return { cwd, base: git(['rev-parse', 'HEAD']).trim() };
}

test('snapshot includes tracked, untracked and deleted changes with stable content identity', async t => {
  const { captureRevision } = await import('../extensions/revision.mjs');
  const { cwd, base } = await setup(t);
  await writeFile(join(cwd, 'app.txt'), 'changed\n');
  await writeFile(join(cwd, 'new.txt'), 'added\n');
  await unlink(join(cwd, 'removed.txt'));
  const before = await captureRevision(cwd, base);
  assert.deepEqual(before.files, ['app.txt', 'new.txt', 'removed.txt']);
  assert.match(before.diff, /original/);
  assert.match(before.diff, /old implementation/);
  assert.equal(before.deletedFiles.includes('removed.txt'), true);
  assert.equal(before.commit, base);
  assert.equal((await captureRevision(cwd, base)).diffHash, before.diffHash);
  await writeFile(join(cwd, 'new.txt'), 'another change\n');
  assert.notEqual((await captureRevision(cwd, base)).diffHash, before.diffHash);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'changed\n');
});

test('snapshot refuses credential paths and content instead of sending them for review', async t => {
  const { captureRevision } = await import('../extensions/revision.mjs');
  const { cwd, base } = await setup(t);
  await writeFile(join(cwd, '.env'), 'synthetic private value\n');
  await assert.rejects(captureRevision(cwd, base));
  await unlink(join(cwd, '.env'));
  await writeFile(join(cwd, 'app.txt'), 'api_key=synthetic-private-credential\n');
  await assert.rejects(captureRevision(cwd, base));
});
