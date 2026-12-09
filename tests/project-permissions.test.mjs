import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { projectCommandNeedsApproval } from '../extensions/core.mjs';

test('项目内直接命令免授权，Git、项目外及不透明命令仍需授权', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pi-project-permissions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  await mkdir(cwd);
  await writeFile(join(cwd, 'test.mjs'), '');
  await writeFile(join(root, 'outside.mjs'), '');
  await symlink(join(root, 'outside.mjs'), join(cwd, 'alias.mjs'));
  for (const argv of [
    ['npm', 'test'], ['npm', 'run', 'build'], ['mvn', 'test'],
    [process.execPath, '--test', 'test.mjs'], ['mkdir', 'src/new'], ['rm', 'obsolete.txt']
  ]) assert.equal(await projectCommandNeedsApproval(cwd, argv), false, JSON.stringify(argv));
  for (const argv of [
    ['git', 'status'], ['/usr/bin/git', 'commit', '-m', '更新'], ['npm', 'run', 'deploy'],
    ['npm', 'publish'], ['npm', '--prefix', '../', 'test'], ['npm', '--prefix=/tmp', 'test'],
    ['node', '../outside.mjs'], ['node', 'alias.mjs'], ['cat', '.env'],
    ['node', '-e', 'process.exit(0)'], ['bash', '-c', 'git push'], ['curl', 'https://example.invalid'],
    ['rm', '/tmp/file'], ['rm', '~/file'], ['node', '--require=../outside.mjs', 'test.mjs']
  ]) assert.equal(await projectCommandNeedsApproval(cwd, argv), true, JSON.stringify(argv));
});
