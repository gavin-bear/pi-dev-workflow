import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { safeTarget, validProjectFile } from './core.mjs';
import { suspectedSecret } from './reviewer.mjs';

const exec = promisify(execFile);
export const digest = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');

export function changedText(revision) {
  const lines = [];
  let hunk = false;
  for (const line of revision.diff.split('\n')) {
    if (line.startsWith('diff --git ')) hunk = false;
    else if (line.startsWith('@@')) hunk = true;
    else if (hunk && /^[+-]/.test(line)) lines.push(line.slice(1));
  }
  // Untracked files are absent from the Git diff.
  for (const [path, content] of Object.entries(revision.contents)) if (!Object.hasOwn(revision.originalContents, path)) lines.push(content);
  return lines.join('\n');
}

export async function gitRead(cwd, args) {
  const { stdout } = await exec('git', ['-c', 'core.fsmonitor=false', '--no-optional-locks', ...args], {
    cwd, encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024
  });
  return stdout;
}

export async function readBoundedFile(cwd, path, maxBytes = 512 * 1024) {
  if (!validProjectFile(path) || !await safeTarget(cwd, path, false)) throw new Error('文件不在批准的安全范围内');
  const file = await open(resolve(cwd, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) throw new Error('文件超过读取限制或包含链接');
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const data = buffer.subarray(0, bytesRead);
    if (data.length > maxBytes || data.includes(0)) throw new Error('文件不是允许范围内的文本');
    const text = data.toString('utf8');
    if (suspectedSecret.test(text)) throw new Error('文件包含疑似凭据，已停止传输');
    return text;
  } finally { await file.close(); }
}

export async function captureRevision(cwd, baseline) {
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(baseline)) throw new Error('任务基线不是有效 Git 提交');
  const root = await realpath(cwd);
  if (await realpath((await gitRead(root, ['rev-parse', '--show-toplevel'])).trim()) !== root) throw new Error('请在 Git 项目根目录运行');
  const commit = (await gitRead(root, ['rev-parse', 'HEAD'])).trim();
  const tracked = (await gitRead(root, ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', baseline, '--'])).split('\0').filter(Boolean);
  const untracked = (await gitRead(root, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  const files = [...new Set([...tracked, ...untracked])].sort();
  if (files.length > 80) throw new Error('变更文件超出本轮审查上限，请拆分任务');
  const deletedFiles = [], contents = {}, originalContents = {};
  let total = 0;
  for (const path of files) {
    if (!validProjectFile(path) || !await safeTarget(root, path, true)) throw new Error('变更涉及受保护路径，已停止');
    try { contents[path] = await readBoundedFile(root, path); }
    catch (error) {
      if (error.code !== 'ENOENT' && await safeTarget(root, path, false)) throw error;
      const exists = await open(resolve(root, path), constants.O_RDONLY | constants.O_NOFOLLOW).then(async f => { await f.close(); return true; }, e => {
        if (e.code === 'ENOENT') return false;
        throw e;
      });
      if (exists) throw error;
      deletedFiles.push(path);
    }
    if (tracked.includes(path)) {
      const old = await gitRead(root, ['show', baseline + ':' + path]).catch(() => '');
      if (Buffer.byteLength(old) > 512 * 1024 || old.includes('\0') || suspectedSecret.test(old)) throw new Error('原始文件不满足审查安全限制');
      originalContents[path] = old;
    }
    total += Buffer.byteLength(contents[path] ?? '') + Buffer.byteLength(originalContents[path] ?? '');
    if (total > 2 * 1024 * 1024) throw new Error('变更超出审查上下文总量上限');
  }
  const diff = await gitRead(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--unified=3', baseline, '--']);
  if (suspectedSecret.test(diff)) throw new Error('差异包含疑似凭据，已停止传输');
  const diffHash = digest({ baseline, commit, files, contents, originalContents, diff });
  return { commit, diffHash, files, deletedFiles, diff, contents, originalContents };
}
