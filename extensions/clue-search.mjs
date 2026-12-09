import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { isWithin, resolveSafeTarget, validProjectFile } from './core.mjs';
import { suspectedSecret } from './reviewer.mjs';
import { readBoundedFile } from './revision.mjs';

const exec = promisify(execFile);
const actions = ['list', 'search', 'history'];
const result = (value, failure) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  details: failure ? { failure } : {}, ...(failure ? { isError: true } : {})
});

export const clueTool = {
  name: 'dev_find_clues', label: '查找项目线索',
  description: '只读查询：list 列出 Git 跟踪及未忽略的文件（可按文件名筛选）；search 按字面量搜索当前文件内容；history 查询指定文件的本地提交时间和哈希。path 默认为项目根目录（限定审计则默认为审计范围）；用 nextOffset 翻页。不能执行任意命令，也不代替正式读写和验收证据。',
  parameters: {
    type: 'object', required: ['action'], additionalProperties: false,
    properties: {
      action: { type: 'string', enum: actions }, path: { type: 'string' }, query: { type: 'string', maxLength: 160 },
      offset: { type: 'integer', minimum: 0, maximum: 100000 }, limit: { type: 'integer', minimum: 1, maximum: 50 }
    }
  }
};

export function createClueTool(cwd, scope, confirmHistory) {
  return { ...clueTool, async execute(_id, args, signal) {
    const { action, path, query = '', offset = 0, limit = 25 } = args ?? {};
    if (!actions.includes(action) || typeof query !== 'string' || query.length > 160 || /[\x00-\x1f\x7f]/.test(query) ||
        (action === 'search' && !query.trim()) || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return result('查询参数无效。', 'invalid-input');
    try {
      signal?.throwIfAborted();
      const root = await realpath(cwd);
      const prefix = path ?? (scope && relative(root, scope.candidate) || '.');
      const check = async file => {
        if (file !== '.' && (!validProjectFile(file) || suspectedSecret.test(file))) return;
        const target = await resolveSafeTarget(root, file, false);
        if (!target || target.candidate !== join(root, file) || target.candidate !== target.actual ||
            (scope && (!isWithin(scope.candidate, target.candidate) || !isWithin(scope.actual, target.actual)))) return;
        const info = await lstat(target.actual).catch(() => undefined);
        return info?.isFile() && info.nlink === 1 ? 'file' : info?.isDirectory() ? 'directory' : undefined;
      };
      const kind = await check(prefix);
      if (!kind) return result('路径不存在或超出安全读取范围。', 'permission');
      if (action === 'history' && kind !== 'file') return result('history 需要指定一个现有的安全文件。', 'invalid-input');

      // 固定 Git 子命令和参数；不调用 shell、分页器、外部 diff，也不允许远程补取对象。
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
      const git = async (...argv) => (await exec('git', [
        '--no-pager', '--no-optional-locks', '--no-replace-objects', '--literal-pathspecs',
        '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', ...argv
      ], { cwd: root, env: { ...env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
        signal, timeout: 5000, maxBuffer: 4 * 1024 * 1024 })).stdout;
      if (await realpath((await git('rev-parse', '--show-toplevel')).trim()) !== root) {
        return result('请在 Git 项目根目录查询。', 'permission');
      }
      if (action === 'history') {
        if (!await confirmHistory?.(prefix)) return result('Git 历史查询未获授权。', 'permission');
        signal?.throwIfAborted();
        if (await check(prefix) !== 'file') return result('授权后查询目标已变化。', 'permission');
        const rows = (await git('log', '--format=%H %aI', '--no-notes', '--no-show-signature',
          `--skip=${offset}`, `--max-count=${limit + 1}`, '--', prefix)).trim().split('\n').filter(Boolean);
        if (!rows.every(row => /^[a-f0-9]{40,64} [0-9T:+Z-]+$/.test(row))) throw new Error('Unexpected Git output');
        return result({ rows: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
      }
      const inventory = kind === 'file' ? [prefix] : [...new Set((await git('ls-files', '-z', '--cached', '--others', '--exclude-standard',
        '--', prefix)).split('\0').filter(file => file && !isAbsolute(file) && (prefix === '.' || file.startsWith(prefix + sep))))].sort();
      const rows = [];
      const needle = query.toLowerCase();
      let cursor = offset, searchedBytes = 0;
      for (; cursor < Math.min(inventory.length, offset + 300) && rows.length < limit; cursor++) {
        signal?.throwIfAborted();
        if (searchedBytes >= 4 * 1024 * 1024) break;
        const file = inventory[cursor];
        if (action === 'list' && !file.toLowerCase().includes(needle)) continue;
        if (await check(file) !== 'file') continue;
        if (action === 'list') { rows.push({ path: file }); continue; }
        const text = await readBoundedFile(root, file, 256 * 1024).catch(() => undefined);
        if (text === undefined) continue;
        searchedBytes += Buffer.byteLength(text);
        const lines = text.split('\n');
        const line = lines.findIndex(text => text.toLowerCase().includes(needle));
        if (line < 0) continue;
        const start = Math.max(0, lines[line].toLowerCase().indexOf(needle) - 60);
        rows.push({ path: file, line: line + 1, text: lines[line].slice(start, start + 240) });
      }
      signal?.throwIfAborted();
      return result({ rows, nextOffset: cursor < inventory.length && cursor <= 100000 ? cursor : null });
    } catch {
      return signal?.aborted ? result('已取消查询。', 'aborted') : result('无法完成只读查询；请检查项目或缩小查询范围。', 'unavailable');
    }
  } };
}
