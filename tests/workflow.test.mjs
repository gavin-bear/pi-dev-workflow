import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import factory from '../extensions/index.ts';
import { createTask, withProjectState } from '../extensions/engine.mjs';
import { chooseModel, eligible, parseArgs, route, safeTarget, validateConfig } from '../extensions/core.mjs';

const main = { provider: 'local', id: 'main' };
const peer = { provider: 'teams', id: 'peer' };

test('task precedence, explicit override, modes, and delegation routes', () => {
  assert.equal(route(parseArgs('修复页面报错'), {}).kind, 'fix');
  assert.equal(route(parseArgs('--task=ui 修复页面报错'), {}).kind, 'ui');
  assert.equal(route(parseArgs('--quality 跨模块重构'), { delegation: true, ponytail: { enabled: false } }).team, 'chain');
  assert.equal(route(parseArgs('根因不明的回归'), { delegation: true, ponytail: { enabled: false } }).team, 'swarm');
  assert.equal(route(parseArgs('比较多方案'), { delegation: true, ponytail: { enabled: false } }).team, 'arena');
  assert.equal(route(parseArgs('--eco 根因不明的回归'), { delegation: true, ponytail: { enabled: false } }).team, 'single');
  assert.equal(route(parseArgs('--single --quality 跨模块'), { delegation: true, ponytail: { enabled: false } }).team, 'single');
  assert.throws(() => parseArgs('--eco --quality 冲突'));
  assert.throws(() => parseArgs('--unknown a'));
  assert.throws(() => validateConfig({ extraSkills: { ui: 'bad' } }));
});

test('model preferences cannot bypass allowed scope and provider policy', () => {
  const models = { byRole: { reviewer: ['teams/peer'] }, byMode: { eco: { reviewer: ['local/main'] } } };
  assert.equal(chooseModel([main, peer], main, { models }, { mode: 'eco', role: 'reviewer' }), main);
  assert.equal(chooseModel([main, peer], main, { models }, { mode: 'normal', role: 'reviewer' }), peer);
  assert.deepEqual(eligible([main, peer], [{ model: peer }], ['local']), []);
  assert.equal(chooseModel([main], main, { models }, { role: 'reviewer' }), main);
  assert.equal(chooseModel([peer], main, {}, { role: 'worker' }), undefined);
});

test('denies path traversal, sensitive file names, symlink escape and protected skill writes', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'pi-dev-paths-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'project');
  await mkdir(root);
  await writeFile(join(temp, 'outside'), 'x');
  await writeFile(join(root, '.env'), 'synthetic');
  await symlink(join(temp, 'outside'), join(root, 'alias'));
  await symlink(join(root, '.env'), join(root, 'inner'));
  await symlink(join(temp, 'absent'), join(root, 'dangling'));
  assert.equal(await safeTarget(root, 'missing/ok', true), true);
  assert.equal(await safeTarget(root, '../outside', false), false);
  assert.equal(await safeTarget(root, 'alias', false), false);
  assert.equal(await safeTarget(root, 'inner', false), false);
  assert.equal(await safeTarget(root, 'dangling', true), false);
  assert.equal(await safeTarget(root, '.env', true), false);
  assert.equal(await safeTarget(root, '@~/new', true), false);
  assert.equal(await safeTarget(root, new URL('file:///tmp/dev-workflow-test').href, true), false);
  await mkdir(join(root, 'Space dir'));
  await symlink(join(temp, 'outside'), join(root, 'Space dir', 'alias'));
  assert.equal(await safeTarget(root, 'Space\u00a0dir/alias', true), false);
  assert.equal(await safeTarget(root, 'new', true, [await realpath(root)]), false);
});

async function harness(t) {
  const temp = await mkdtemp(join(tmpdir(), 'pi-dev-workflow-'));
  const cwd = await realpath(temp);
  const configPath = join(cwd, 'workflow.json');
  const previous = process.env.PI_DEV_WORKFLOW_CONFIG;
  const previousState = process.env.PI_DEV_WORKFLOW_STATE_DIR;
  process.env.PI_DEV_WORKFLOW_CONFIG = configPath;
  process.env.PI_DEV_WORKFLOW_STATE_DIR = join(cwd, 'state');
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  git('init', '-q');
  await writeFile(join(cwd, '.gitignore'), 'state/\nworkflow.json\nvault/\n');
  git('add', '.gitignore');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture root');
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_DEV_WORKFLOW_CONFIG;
    else process.env.PI_DEV_WORKFLOW_CONFIG = previous;
    if (previousState === undefined) delete process.env.PI_DEV_WORKFLOW_STATE_DIR;
    else process.env.PI_DEV_WORKFLOW_STATE_DIR = previousState;
    await rm(temp, { recursive: true, force: true });
  });
  const hostCommands = [];
  const commands = new Map(), hooks = new Map(), tools = new Map(), entries = [], prompts = [], calls = [], messages = [], displayed = [];
  let current = main;
  const ctx = {
    cwd, isProjectTrusted: () => true, hasUI: true, isIdle: () => true, hasPendingMessages: () => false,
    scopedModels: [],
    get model() { return current; },
    ui: {
      notify: (message, level) => messages.push({ message, level }),
      confirm: async () => true, setStatus: () => {}
    },
    getSystemPromptOptions: () => ({
      skills: ['dev-feature', 'dev-debug', 'dev-ui', 'dev-review', 'dev-verify'].map(name => ({
        name, filePath: fileURLToPath(new URL(`../skills/${name}/SKILL.md`, import.meta.url))
      }))
    }),
    sessionManager: { getBranch: () => entries },
    modelRegistry: {
      getAll: () => [main, peer],
      getAvailable: () => [main, peer],
      streamSimple(model, context, options) {
        calls.push({ model, context, options });
        return {
          async result() {
            return { stopReason: 'stop', content: [{ type: 'text', text: '模拟独立建议' }], usage: { input: 10, output: 5 } };
          }
        };
      }
    }
  };
  factory({
    getCommands: () => hostCommands,
    registerCommand: (name, command) => commands.set(name, command.handler),
    registerTool: tool => tools.set(tool.name, tool),
    on: (event, handler) => hooks.set(event, handler),
    setModel: async model => { current = model; return true; },
    sendUserMessage: async prompt => { prompts.push(prompt); },
    sendMessage: (message, options) => displayed.push({ message, options }),
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data })
  });
  return {
    ctx, cwd, configPath, git, entries, prompts, calls, messages, displayed, hostCommands,
    configure: config => writeFile(configPath, JSON.stringify({ defaultRunMode: 'manual', ...config })),
    run: (command, args = '') => commands.get(command)(args, ctx),
    input: text => hooks.get('input')({text,source:'interactive'},ctx),
    tool: (toolName, input) => hooks.get('tool_call')({ toolName, input }, ctx),
    clues: args => tools.get('dev_find_clues').execute('clues', args, undefined, undefined, ctx),
    settle: () => hooks.get('agent_settled')({}, ctx)
  };
}

test('聊天启动和只读查询；工作区有未提交改动时确认后才替换已暂停任务', async t => {
  const h = await harness(t);
  await h.configure({});
  assert.equal(await h.input('继续'), undefined);
  assert.equal(await h.input('dev 应该怎么使用这个单词？').then(result=>result.action),'handled');
  assert.match(h.displayed.at(-1).message.content,/\/dev-resume <8 位任务编号>/);
  assert.equal((await h.input('做到哪了')).action,'handled');
  assert.match(h.displayed.at(-1).message.content,/requirements/);
  let old;
  const stateRoot=process.env.PI_DEV_WORKFLOW_STATE_DIR;
  await withProjectState(stateRoot,h.cwd,async store=>{
    old=store.task.id;
    store.task.options.runMode='guided';
    store.task.automation={paused:true,reason:'aborted'};
    await store.save();
  });
  const dirty=join(h.cwd,'uncommitted.txt');
  await writeFile(dirty,'旧任务现场');
  const confirmations=[];
  let approved=false;
  h.ctx.ui.confirm=async (title,detail)=>{ confirmations.push({title,detail}); return approved; };
  await h.input('dev 新任务');
  assert.match(confirmations[0].title,/未提交改动/);
  assert.ok(confirmations[0].detail.includes(old.slice(0,8)));
  assert.match(h.messages.at(-1).message,/已取消开工/);
  await withProjectState(stateRoot,h.cwd,async store=>{
    assert.equal(store.task.id,old);
    assert.deepEqual(await store.pausedTasks(),[]);
  });
  approved=true;
  await h.input('dev 新任务');
  await withProjectState(stateRoot,h.cwd,async store=>{
    assert.notEqual(store.task.id,old);
    assert.equal((await store.pausedTasks())[0].id,old);
  });
  assert.equal(confirmations.length,2);
  assert.equal(await readFile(dirty,'utf8'),'旧任务现场');
  const shortId = old.slice(0,8);
  const displayedBefore = h.displayed.length;
  const notifiedBefore = h.messages.length;
  for (const text of ['继续', '请继续上次的任务！', `继续 ${shortId}`]) {
    assert.equal(await h.input(text), undefined);
  }
  h.entries.length = 0;
  assert.equal(await h.input('继续'), undefined);
  assert.equal(h.displayed.length, displayedBefore);
  assert.equal(h.messages.length, notifiedBefore);
  await h.run('dev-abandon');
  await h.run('dev-resume', old);
  assert.match(h.displayed.at(-1).message.content, /这张卡片对应的任务目前不可直接恢复/);
  await h.run('dev-resume', shortId);
  assert.match(h.messages.at(-1).message,/恢复历史任务前，工作区必须没有未提交改动/);
  assert.equal(confirmations.length,3);
  await unlink(dirty);
  await h.run('dev-resume', shortId);
  await withProjectState(stateRoot, h.cwd, store => assert.equal(store.task.id, old));
});

test('/dev-state reads an active approval snapshot without acquiring or removing its lock', async t => {
  const h = await harness(t);
  await h.configure({});
  await h.run('dev','增加说明');
  await withProjectState(process.env.PI_DEV_WORKFLOW_STATE_DIR,h.cwd,async store=>{
    store.task.automation = {observerPid:process.pid,awaitingApproval:{kind:'document-read-extension'}};
    await store.save();
    await h.run('dev-state');
    assert.match(h.messages.at(-1).message,/等待原会话批准 · document-read-extension/);
    await h.run('dev-resume');
    assert.match(h.messages.at(-1).message,/项目状态已锁定/);
  });
});

test('extension dry-run then Chain calls, task resume and guarded tool lifecycle', async t => {
  const h = await harness(t);
  await h.configure({
    delegation: true,
    ponytail: { enabled: false },
    models: { byRole: { reviewer: ['teams/peer'] } }
  });
  await h.run('workflow-doctor');
  assert.match(h.messages.at(-1).message, /Skill 缺失或不可自动调用 无/);
  await h.run('models-sync', 'teams');
  assert.match(h.messages.at(-1).message, /teams\/peer/);
  await h.run('dev', '--quality --dry-run 跨模块功能');
  assert.equal(h.prompts.length + h.calls.length + h.entries.length, 0);
  assert.match(h.messages.at(-1).message, /chain/);
  await h.run('dev', '--quality 跨模块功能');
  await h.run('dev-advance', '{"scope":"修改按钮","criteria":["取消可以恢复"]}');
  await h.run('dev-advance', '{"design":"沿用组件","rollback":"回滚提交"}');
  await h.run('dev-advance', '{"steps":["实现变更","运行测试"]}');
  await h.run('dev-run');
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].model, peer);
  assert.match(h.calls[1].context.messages[0].content, /上游建议/);
  assert.match(h.prompts[0], /dev-feature/);
  assert.match(h.prompts[0], /模拟独立建议/);
  h.ctx.ui.confirm = async () => false;
  assert.equal((await h.tool('bash', { command: 'git status' })).block, true);
  assert.equal((await h.tool('write', { path: 'feature.txt' })), undefined);
  await h.settle();
  assert.equal(await h.tool('bash', { command: 'true' }), undefined);
  await h.run('dev-resume');
  assert.match(h.messages.at(-1).message, /development/);
  assert.equal(h.prompts.length, 1);
  await h.run('models-stats');
  assert.match(h.messages.at(-1).message, /teams\/peer/);
});

test('review only reads, default model switch requires enablement, untrusted project cannot run', async t => {
  const h = await harness(t);
  await h.run('review', '看文件');
  assert.equal((await h.tool('write', { path: 'data.txt' })).block, true);
  assert.equal((await h.tool('mcp_unrelated', {})).block, true);
  await h.settle();
  await h.configure({ models: { byRole: { reviewer: ['teams/peer'] } } });
  await h.run('review', '看文件');
  assert.equal(h.prompts.length, 1);
  assert.match(h.messages.at(-1).message, /保留了当前模型/);
  await h.configure({ allowModelSwitch: true, models: { byRole: { reviewer: ['teams/peer'] } } });
  await h.run('review', '看文件');
  assert.equal(h.ctx.model, peer);
  await h.settle();
  h.ctx.isProjectTrusted = () => false;
  await h.run('dev', '添加功能');
  assert.match(h.messages.at(-1).message, /信任项目/);
});

test('Ponytail audit needs explicit scope and approval and uses read-only project tools', async t => {
  const h = await harness(t);
  await h.configure({});
  await mkdir(join(h.cwd, 'src'));
  await writeFile(join(h.cwd, 'src', 'valid.txt'), 'fixture');
  await writeFile(join(h.cwd, 'outside.txt'), 'fixture');
  await symlink('../outside.txt', join(h.cwd, 'src', 'alias'));
  await h.run('dev-ponytail', 'audit');
  assert.match(h.messages.at(-1).message, /相对路径/);
  h.ctx.ui.confirm = async () => false;
  await h.run('dev-ponytail', 'audit src');
  assert.equal(h.prompts.length, 0);
  h.ctx.ui.confirm = async () => true;
  await h.run('dev-ponytail', 'audit src');
  assert.match(h.prompts[0], /Audit the whole repo/);
  assert.equal(await h.tool('read', { path: 'src/valid.txt' }), undefined);
  assert.equal(await h.tool('dev_find_clues', { action: 'search', query: 'fixture' }), undefined);
  h.ctx.ui.confirm = async () => assert.fail('只读查找不应再确认');
  const result = await h.clues({ action: 'search', query: 'fixture' });
  assert.deepEqual(JSON.parse(result.content[0].text).rows, [{ path: 'src/valid.txt', line: 1, text: 'fixture' }]);
  assert.equal((await h.clues({ action: 'list', path: '.' })).isError, true);
  assert.equal((await h.tool('read', { path: 'outside.txt' }))?.block, true);
  assert.equal((await h.tool('read', { path: 'src/alias' }))?.block, true);
  assert.equal((await h.tool('write', { path: 'src/valid.txt' }))?.block, true);
  assert.equal((await h.tool('bash', { command: 'true' }))?.block, true);
});

test('受管会话的线索列表分页，并在工作流结束后拒绝返回授权中的历史', async t => {
  const h = await harness(t);
  await h.configure({});
  await mkdir(join(h.cwd, 'src'));
  await writeFile(join(h.cwd, 'src', 'first.txt'), 'reference');
  await writeFile(join(h.cwd, 'src', 'second.txt'), 'reference');
  await writeFile(join(h.cwd, 'src', '.env'), 'fixture');
  h.git('add', 'src/first.txt');
  h.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'record reference');
  await h.run('dev-ponytail', 'audit src');

  h.ctx.ui.confirm = async () => assert.fail('列表分页和保护路径应在确认前判断');
  const parse = result => JSON.parse(result.content[0].text);
  const first = parse(await h.clues({ action: 'list', limit: 1 }));
  assert.deepEqual(first.rows, [{ path: 'src/first.txt' }]);
  assert.ok(Number.isInteger(first.nextOffset));
  assert.deepEqual(parse(await h.clues({ action: 'list', limit: 1, offset: first.nextOffset })), {
    rows: [{ path: 'src/second.txt' }], nextOffset: null
  });
  assert.equal((await h.clues({ action: 'history', path: 'src/.env' })).details.failure, 'permission');

  const history = () => h.clues({ action: 'history', path: 'src/first.txt' });
  h.ctx.ui.confirm = async (title, path) => {
    assert.equal(title, '允许查询本地 Git 历史？');
    assert.equal(path, 'src/first.txt');
    return false;
  };
  assert.equal((await history()).details.failure, 'permission');
  h.ctx.ui.confirm = async () => true;
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: h.cwd, encoding: 'utf8' }).trim();
  const { rows, nextOffset } = parse(await history());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].split(' ')[0], commit);
  assert.equal(nextOffset, null);

  h.ctx.ui.confirm = async () => { await h.settle(); return true; };
  await assert.rejects(history(), /工作流会话或项目信任已变化/);
});

test('a native Ponytail command or globally visible duplicate Skill blocks managed main-session injection', async t => {
  const h = await harness(t);
  await h.configure({});
  h.hostCommands.push({ name: 'ponytail' });
  await h.run('review', '检查组件');
  assert.equal(h.prompts.length, 0);
  assert.match(h.messages.at(-1).message, /Ponytail 原生扩展/);
  h.hostCommands.pop();
  const previous = h.ctx.getSystemPromptOptions;
  h.ctx.getSystemPromptOptions = () => ({ skills: [...previous().skills, { name: 'ponytail-review', filePath: '/fixture/SKILL.md' }] });
  await h.run('review', '检查组件');
  assert.equal(h.prompts.length, 0);
  assert.match(h.messages.at(-1).message, /Ponytail 原生扩展/);
});

test('quality gate stops at first failure and records exit status', async t => {
  const h = await harness(t);
  await h.configure({
    gates: { [h.cwd]: [
      { name: '成功', argv: [process.execPath, '-e', 'process.exit(0)'] },
      { name: '失败', argv: [process.execPath, '-e', 'process.exit(1)'] },
      { name: '跳过', argv: [process.execPath, '-e', 'process.exit(0)'] }
    ] }
  });
  await h.run('ship');
  assert.equal(h.entries.length, 0);
  await h.run('ship', '--run');
  assert.deepEqual(h.entries.map(entry => entry.data.ok), [true, false]);
  assert.match(h.messages.at(-1).message, /后续检查未运行/);
});

test('Obsidian writes confirmed notes and only reports matching file names', async t => {
  const h = await harness(t);
  const vault = join(h.cwd, 'vault');
  await mkdir(vault);
  await h.configure({ obsidian: { vault, workspace: h.cwd, project: 'example' } });
  h.ctx.ui.confirm = async () => false;
  await h.run('learn', 'save 审查并修正空状态');
  assert.deepEqual(await readdir(vault), []);
  h.ctx.ui.confirm = async () => true;
  await h.run('learn', 'candidate 审查并修正空状态');
  const folder = join(vault, 'Pi-Dev', 'example');
  const [name] = await readdir(folder);
  assert.match(await readFile(join(folder, name), 'utf8'), /待评估/);
  await h.run('learn', 'search 空状态');
  assert.equal(h.messages.at(-1).message, name);
  await h.run('learn', 'save password=synthetic');
  assert.match(h.messages.at(-1).message, /疑似凭据/);
  h.ctx.cwd = vault;
  await h.run('learn', 'search 空状态');
  assert.match(h.messages.at(-1).message, /工作目录.*不匹配/);
});


test('managed /dev blocks incomplete gates, reworks on failure, then accepts a verified Git commit', async t => {
  const h = await harness(t);
  const testGate = { name: 'Regression', argv: [process.execPath, '-e', 'process.exit(1)'] };
  const securityGate = { name: 'Policy', tier: 'security', argv: [process.execPath, '-e', 'process.exit(0)'] };
  await h.configure({ gates: { [h.cwd]: [testGate] } });
  await h.run('dev', '--fast --single 增加支付流程验收');
  await h.run('dev-advance', '{"scope":"支付变更","criteria":["操作有结果"]}');
  await h.run('dev-advance', '{"design":"边界保持","rollback":"回滚提交"}');
  await h.run('dev-advance', '{"steps":["运行验收"]}');
  await h.run('dev-advance', '{"implementation":"完成修改"}');
  assert.match(h.messages.at(-1).message, /需要常规门禁和 security 门禁/);
  await h.configure({ gates: { [h.cwd]: [testGate, securityGate] } });
  await h.run('dev-advance');
  assert.match(h.messages.at(-1).message, /development/);
  await h.run('dev-state', '--audit');
  assert.match(h.messages.at(-1).message, /"exitCode": 1/);
  testGate.argv[2] = 'process.exit(0)';
  await h.configure({ gates: { [h.cwd]: [testGate, securityGate] } });
  await h.run('dev-advance', '{"implementation":"完成返工"}');
  assert.match(h.messages.at(-1).message, /review/);
  await h.run('dev-advance', '{"reviewer":"Second reviewer","evidence":"Checked change and tests","accept":true}');
  assert.match(h.messages.at(-1).message, /learning/);
  await h.run('dev-advance', '{"disposition":"defer","note":"等待更多验收点"}');
  assert.match(h.messages.at(-1).message, /accepted/);
});

test('manual phase commands cannot downgrade independent review of an automatic task', async t => {
  const h = await harness(t);
  await h.configure({ gates: { [h.cwd]: [{ name: 'check', argv: [process.execPath, '-e', 'process.exit(0)'] }] } });
  await h.run('dev', '--auto Change a widget label');
  await h.run('dev-advance', '{"scope":"Widget label","criteria":["Label matches requirement"]}');
  await h.run('dev-advance', '{"design":"Change label","rollback":"Restore label"}');
  await h.run('dev-advance', '{"steps":["Check existing label"]}');
  await h.run('dev-advance', '{"implementation":"Label inspected"}');
  assert.match(h.messages.at(-1).message, /review/);
  await h.run('dev-advance', '{"reviewer":"Human","evidence":"No independent agent was run","accept":true}');
  assert.match(h.messages.at(-1).message, /要求当前验证版本/);
  await h.run('dev-state');
  assert.match(h.messages.at(-1).message, / · review · /);
});

test('a flow repeated by three accepted tasks is proposed, evaluated, approved, then retrieved for the next matching task', async t => {
  const h = await harness(t);
  const gate = { name: 'Regression', argv: [process.execPath, '-e', "process.exit(Number(require('node:fs').readFileSync('state/fixture-exit','utf8')))"] };
  const setGate = async code => {
    await mkdir(join(h.cwd, 'state'), { recursive: true });
    await writeFile(join(h.cwd, 'state', 'fixture-exit'), String(code));
    await h.configure({ gates: { [h.cwd]: [gate] } });
  };
  async function complete(command, text, { failFirst }) {
    await setGate(failFirst ? 1 : 0);
    await h.run(command, '--single ' + text);
    await h.run('dev-advance', '{"scope":"列表排序","criteria":["顺序稳定"]}');
    await h.run('dev-advance', '{"design":"沿用比较函数","rollback":"回滚提交"}');
    await h.run('dev-advance', '{"steps":["修改比较函数","运行回归"]}');
    await h.run('dev-advance', '{"implementation":"完成修改"}');
    if (failFirst) {
      assert.match(h.messages.at(-1).message, /development/);
      await setGate(0);
      await h.run('dev-advance', '{"implementation":"完成返工"}');
    }
    assert.match(h.messages.at(-1).message, /review/);
    await h.run('dev-advance', '{"reviewer":"Second reviewer","evidence":"Checked change and tests","accept":true}');
    await h.run('dev-advance', '{"disposition":"defer","note":"等待更多验收点"}');
    assert.match(h.messages.at(-1).message, /accepted/);
    if (failFirst) {
      await h.run('learn', 'evidence ' + JSON.stringify({
        gate: 'Regression', rootCause: '比较函数漏处理相等项', fix: '复用稳定的比较函数', conditions: ['列表排序']
      }));
      assert.match(h.messages.at(-1).message, /验证版本/);
    }
  }
  await complete('fix', '修正列表排序一', { failFirst: true });
  await complete('fix', '修正列表排序二', { failFirst: true });
  await h.run('learn', 'candidates');
  assert.match(h.messages.at(-1).message, /没有达到三次/);
  await complete('fix', '修正列表排序三', { failFirst: true });
  await complete('refactor', '整理排序模块命名', { failFirst: true });
  await complete('fix', '修正列表排序四', { failFirst: false });

  await h.run('learn', 'candidates');
  const [, id] = /([a-f0-9]{12}) · candidate · fix · Regression · 来源 3/.exec(h.messages.at(-1).message) ?? [];
  assert.ok(id, h.messages.at(-1).message);
  assert.doesNotMatch(h.messages.at(-1).message, /refactor/);
  await h.run('learn', 'approve ' + id);
  assert.match(h.messages.at(-1).message, /先评测/);
  await h.run('learn', 'evaluate ' + id);
  assert.match(h.messages.at(-1).message, /适用 3 · 反例 2 · 通过/);
  h.ctx.ui.confirm = async () => false;
  await h.run('learn', 'approve ' + id);
  await h.run('learn', 'candidates');
  assert.match(h.messages.at(-1).message, new RegExp(id + ' · evaluated'));
  h.ctx.ui.confirm = async () => true;
  await h.run('learn', 'approve ' + id);
  assert.match(h.messages.at(-1).message, new RegExp(id + ' · approved'));

  await setGate(0);
  await h.run('refactor', '--single 整理排序模块注释');
  await h.run('dev-state', '--audit');
  assert.doesNotMatch(h.messages.at(-1).message, new RegExp(id));
  await h.run('dev-abandon');
  await h.run('fix', '--single 修正列表排序五');
  assert.match(h.messages.at(-1).message, new RegExp('已批准经验 · ' + id));
  await h.run('dev-state', '--audit');
  const audit = JSON.parse(h.messages.at(-1).message);
  assert.deepEqual(audit.experienceUse.map(item => [item.id, item.status]), [[id, 'retrieved']]);
  assert.match(audit.experienceUse[0].contentHash, /^[a-f0-9]{64}$/);
});

test('manual review budget estimates every source and diff batch before loading the SDK', async t => {
  const h = await harness(t);
  const git = (...args) => execFileSync('git', args, { cwd: h.cwd, stdio: 'ignore' });
  await writeFile(join(h.cwd, 'app.txt'), 'original\n');
  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'app baseline');
  Object.assign(main, { contextWindow: 1000, cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } });
  t.after(() => { delete main.contextWindow; delete main.cost; });
  const gate = { name: 'Regression', argv: [process.execPath, '-e', 'process.exit(0)'] };
  await h.configure({ agentBudgetUsd: 0.01, gates: { [h.cwd]: [gate] } });
  await h.run('dev', '调整组件标签');
  await h.run('dev-advance', '{"scope":"组件标签","criteria":["标签更新"]}');
  await h.run('dev-advance', '{"design":"改一处","rollback":"回滚提交"}');
  await h.run('dev-advance', '{"steps":["修改文件","运行验证"]}');
  await writeFile(join(h.cwd, 'app.txt'), 'updated\n');
  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'change');
  await h.run('dev-advance', '{"implementation":"已提交修改"}');
  assert.match(h.messages.at(-1).message, /review/);
  await h.run('dev-agent-review', '{"files":["app.txt"]}');
  assert.match(h.messages.at(-1).message, /保守费用预算不足/);
});

test('项目内高风险路径写入免授权，仍记录风险并要求安全门禁', async t => {
  const h = await harness(t);
  const gate = { name: 'Regression', argv: [process.execPath, '-e', 'process.exit(0)'] };
  await h.configure({ gates: { [h.cwd]: [gate] } });
  await h.run('dev', '调整组件标签');
  await h.run('dev-advance', '{"scope":"组件标签","criteria":["标签更新"]}');
  await h.run('dev-advance', '{"design":"改一处","rollback":"回滚提交"}');
  await h.run('dev-advance', '{"steps":["修改文件","运行验证"]}');
  await h.run('dev-run');
  h.ctx.ui.confirm = async () => assert.fail('项目内写入不应申请授权');
  assert.equal(await h.tool('write', { path: 'auth-rules.txt' }), undefined);
  await writeFile(join(h.cwd, 'auth-rules.txt'), 'deny guests\n');
  await h.run('dev-state');
  assert.match(h.messages.at(-1).message, /高风险/);
});

async function beginManualDevelopment(h, config = {}) {
  await h.configure(config);
  await h.run('dev', '--manual 调整组件标签');
  await h.run('dev-advance', '{"scope":"组件标签","criteria":["标签更新"]}');
  await h.run('dev-advance', '{"design":"改一处","rollback":"回滚提交"}');
  await h.run('dev-advance', '{"steps":["修改文件","运行验证"]}');
  await h.run('dev-run');
  assert.equal(h.prompts.length, 1);
}

const manualState = (h, action = store => store.task) => withProjectState(join(h.cwd, 'state'), h.cwd, action);

async function trackScopeOverflow(h) {
  await Promise.all(Array.from({ length: 80 }, (_, i) => writeFile(join(h.cwd, `fixture-${i}.txt`), 'scope fixture')));
  h.git('add', '.');
}

test('Guided and Auto scope preflight does not create a task; Manual still works', async t => {
  const h = await harness(t);
  await trackScopeOverflow(h);
  h.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'scope overflow');
  await h.configure({ defaultRunMode: 'guided' });
  h.ctx.ui.confirm = async () => assert.fail('Preflight should not request approval');
  for (const args of ['调整组件标签', '--auto 调整组件标签']) {
    await h.run('dev', args);
    assert.equal(await manualState(h), undefined);
    const { message, options } = h.displayed.at(-1);
    assert.equal(message.display, true);
    assert.equal(options.triggerTurn, false);
    assert.match(message.content, /未创建任务[\s\S]*未配置显式 scope.*81 项，上限 80 项/);
    for (const hint of [h.configPath, `autopilot.scopes[${JSON.stringify(h.cwd)}].files`, '.createFiles', '重新运行原创建命令']) {
      assert.ok(message.content.includes(hint), hint);
    }
  }
  await h.configure({ autopilot: { scopes: { [h.cwd]: { files: ['../outside'] } } } });
  await h.run('dev', '--auto 调整组件标签');
  assert.equal(await manualState(h), undefined);
  assert.match(h.displayed.at(-1).message.content, /files 第 1 项 包含不合法/);
  await h.run('dev', '--manual 调整组件标签');
  assert.equal((await manualState(h)).options.runMode, 'manual');
  await h.run('dev-resume');
  assert.match(h.messages.at(-1).message, /\/dev-advance <JSON>/);
  assert.equal(h.calls.length, 0);
});

test('document discovery persists a new Guided or Auto task without read approval', async t => {
  for (const mode of ['guided', 'auto']) {
    await t.test(mode, async child => {
      const h = await harness(child);
      await trackScopeOverflow(h);
      await mkdir(join(h.cwd, 'docs/bloom'), { recursive: true });
      const ignoreFile = join(h.cwd, '.gitignore');
      await writeFile(ignoreFile, (await readFile(ignoreFile, 'utf8')) + 'docs/\n');
      await writeFile(join(h.cwd, 'docs/bloom/guide.md'), 'document');
      h.git('add', '.gitignore');
      h.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'scope and ignored documents');
      const prompts = [];
      h.ctx.ui.confirm = async (title, detail) => { prompts.push({ title, detail }); return false; };
      await h.run('dev', `--${mode} 根据「docs/bloom」更新标签`);
      const task = await manualState(h);
      assert.deepEqual(task.documentScope.documents, ['docs/bloom/guide.md']);
      assert.equal(task.phase, 'requirements');
      assert.deepEqual(task.authorization.readFiles, ['docs/bloom/guide.md']);
      assert.equal(prompts.length, 0);
      assert.equal(h.calls.length, 0);
    });
  }
});

test('范围配置修复后恢复同一任务，项目内文件不再申请授权', async t => {
  const h = await harness(t);
  await trackScopeOverflow(h);
  h.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'scope overflow');
  const options = parseArgs('--guided 调整组件标签');
  const baseline = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: h.cwd, encoding: 'utf8' }).trim();
  const older = createTask(options, route(options, {}), baseline);
  older.automation = { paused: true, reason: 'aborted' };
  const task = createTask(options, route(options, {}), baseline);
  await manualState(h, async store => {
    await store.save(older);
    await store.save(task, { replacePaused: true });
  });
  await h.run('dev-state');
  assert.match(h.messages.pop().message, /用 \/dev-resume 恢复/);
  const persisted = await manualState(h);
  const approvals = [];
  h.ctx.ui.confirm = async (title, detail) => { approvals.push({ title, detail }); return false; };
  await h.run('dev-resume');
  assert.deepEqual(await manualState(h), persisted);
  assert.equal(approvals.length, 0);
  assert.match(h.displayed.at(-1).message.content, /文件授权受阻[\s\S]*保存配置后运行 \/dev-resume/);
  assert.ok(h.displayed.at(-1).message.content.includes(task.id));
  assert.ok(!h.displayed.at(-1).message.content.includes('/dev-advance'));
  assert.equal(h.messages.length, 0);

  await h.configure({ autopilot: { scopes: { [h.cwd]: { files: ['fixture-0.txt'], createFiles: ['new.txt'] } } } });
  await h.run('dev-resume', task.id.slice(0,8));
  const resumed = await manualState(h);
  assert.equal(resumed.id, task.id);
  assert.equal(resumed.phase, task.phase);
  assert.deepEqual(resumed.authorization.files, ['fixture-0.txt', 'new.txt']);
  assert.equal(approvals.length, 0);
  assert.equal(h.calls.length, 0);
  assert.equal(h.displayed.filter(row=>row.message.customType==='pi-dev-workflow/scope-block').length, 1);
  assert.match(h.displayed.at(-1).message.content,/已暂停/);
  assert.ok(h.messages.every(({ message }) => !message.includes('/dev-advance')));
});

test('默认 Auto，恢复时先展示保存的业务问题并记录具体回复', async t => {
  const h = await harness(t);
  const titles = [];
  h.ctx.ui.confirm = async title => { titles.push(title); return false; };
  await h.run('dev', '调整组件标签');
  assert.equal((await manualState(h)).options.runMode, 'auto');
  assert.deepEqual(titles, []);
  const reason = '接口返回方式：A 保持旧字段（推荐）；B 改用新字段。';
  await manualState(h, async store => {
    Object.assign(store.task.automation, { decision: { phase: 'requirements', reason }, reason: 'model-pause' });
    await store.save();
  });
  const replies = ['继续', 'A'];
  h.ctx.ui.input = async title => {
    assert.ok(title.includes(reason));
    return replies.shift();
  };
  await h.run('dev-resume');
  assert.deepEqual(replies, []);
  assert.deepEqual((await manualState(h)).automation.decisionAnswers, [{ phase: 'requirements', reason, answer: 'A' }]);
  assert.deepEqual(titles, []);
});

test('项目内 Bash 免授权，Git 与边界不明命令仅确认一次并保留风险证据', async t => {
  const h = await harness(t);
  await beginManualDevelopment(h, { allowBashWithConfirmation: true });
  const input = { command: 'true # fixture-private-command' };
  const prompts = [];
  h.ctx.ui.confirm = async title => {
    prompts.push(title);
    return false;
  };
  assert.equal((await h.tool('bash', input))?.block, true);
  assert.equal(prompts.length, 1);
  assert.equal((await manualState(h)).risk, false);
  assert.equal(await h.tool('bash', { command: 'npm test' }), undefined);
  assert.equal(prompts.length, 1);
  assert.equal((await h.tool('bash', { command: 'git status' }))?.block, true);
  assert.equal((await h.tool('bash', { command: 'cat ../outside.txt' }))?.block, true);
  assert.equal((await h.tool('bash', { command: 'npm test\ngit status' }))?.block, true);
  h.ctx.ui.confirm = async () => true;
  assert.equal(await h.tool('bash', input), undefined);
  await h.settle();
  const task = await manualState(h);
  assert.equal(task.risk, true);
  assert.ok(task.riskEvidence.some(({ kind, value, phase }) =>
    kind === 'tool' && value === 'bash' && phase === 'development'));
  assert.ok(!JSON.stringify(task).includes('fixture-private-command'));
});

test('managed Manual Bash blocks when the worker changed or risk cannot be saved', async t => {
  const h = await harness(t);
  await beginManualDevelopment(h, { allowBashWithConfirmation: true });
  h.ctx.ui.confirm = async () => true;
  await manualState(h, async store => {
    // Hold the real project lock while the tool tries to persist approval.
    assert.equal((await h.tool('bash', { command: 'true' }))?.block, true);
    assert.equal(store.task.risk, false);
    store.task.worker.token = 'another-worker';
    await store.save();
  });
  assert.equal((await h.tool('bash', { command: 'true' }))?.block, true);
  assert.equal((await manualState(h)).risk, false);
});

test('项目内别名写入免授权，但仍按真实路径记录风险', async t => {
  const h = await harness(t);
  await writeFile(join(h.cwd, 'auth-rules.txt'), 'fixture');
  await symlink('auth-rules.txt', join(h.cwd, 'config alias.txt'));
  await beginManualDevelopment(h);
  const input = { path: '@config\u00a0alias.txt' };
  h.ctx.ui.confirm = async () => assert.fail('项目内别名写入不应申请授权');
  assert.equal(await h.tool('edit', input), undefined);
  const task = await manualState(h);
  assert.equal(task.risk, true);
  assert.ok(task.riskEvidence.some(({ kind, value }) => kind === 'path' && value === 'auth-rules.txt'));
});

test('managed Manual write checks the resolved parent for new files and blocks unresolved links', async t => {
  const h = await harness(t);
  await mkdir(join(h.cwd, 'auth-rules'));
  await symlink('auth-rules', join(h.cwd, 'config'));
  await symlink('missing', join(h.cwd, 'broken'));
  await beginManualDevelopment(h);
  let prompts = 0;
  h.ctx.ui.confirm = async () => { prompts++; return false; };
  assert.equal((await h.tool('write', { path: 'broken/sub/new.txt' }))?.block, true);
  assert.equal(prompts, 0);
  assert.equal(await h.tool('write', { path: 'config/sub/new.txt' }), undefined);
  assert.equal(prompts, 0);
  assert.equal((await manualState(h)).risk, true);
});

test('项目内别名重定向后重新核对目标，越界链接仍阻止写入', async t => {
  const h = await harness(t);
  await writeFile(join(h.cwd, 'auth-rules.txt'), 'fixture');
  await writeFile(join(h.cwd, 'security-rules.txt'), 'fixture');
  const alias = join(h.cwd, 'rules.txt');
  await symlink('auth-rules.txt', alias);
  await beginManualDevelopment(h);
  h.ctx.ui.confirm = async () => assert.fail('项目内别名写入不应申请授权');
  assert.equal(await h.tool('write', { path: 'rules.txt' }), undefined);
  await unlink(alias);
  await symlink('security-rules.txt', alias);
  assert.equal(await h.tool('write', { path: 'rules.txt' }), undefined);
  assert.ok((await manualState(h)).riskEvidence.some(row => row.value === 'security-rules.txt'));
  await unlink(alias);
  await symlink(tmpdir(), alias);
  assert.equal((await h.tool('write', { path: 'rules.txt/outside.txt' }))?.block, true);
});

test('manual verification scans changed content and demands the security gate', async t => {
  const h = await harness(t);
  const git = (...args) => execFileSync('git', args, { cwd: h.cwd, stdio: 'ignore' });
  const gate = { name: 'Regression', argv: [process.execPath, '-e', 'process.exit(0)'] };
  await h.configure({ gates: { [h.cwd]: [gate] } });
  await h.run('dev', '调整组件标签');
  await h.run('dev-advance', '{"scope":"组件标签","criteria":["标签更新"]}');
  await h.run('dev-advance', '{"design":"改一处","rollback":"回滚提交"}');
  await h.run('dev-advance', '{"steps":["修改文件","运行验证"]}');
  await writeFile(join(h.cwd, 'notes.txt'), 'DROP TABLE accounts;\n');
  git('add', 'notes.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'change');
  await h.run('dev-advance', '{"implementation":"已提交修改"}');
  assert.match(h.messages.at(-1).message, /需要常规门禁和 security 门禁/);
  await h.run('dev-state');
  assert.match(h.messages.at(-1).message, /高风险/);
});

test('项目内高风险编辑免授权，仍检查跨片段变更的最终文本', async t => {
  const h = await harness(t);
  const path = 'notes.txt';
  await writeFile(join(h.cwd, path), 'REVIEW TABLE accounts;\n');
  await beginManualDevelopment(h);
  h.ctx.ui.confirm = async () => assert.fail('项目内编辑不应申请授权');
  const action = { path, edits: [{ oldText: 'REVIEW', newText: 'DROP' }] };
  assert.equal(await readFile(join(h.cwd, path), 'utf8'), 'REVIEW TABLE accounts;\n');
  assert.equal(await h.tool('edit', action), undefined);
  assert.ok((await manualState(h)).riskEvidence.some(row => row.value === 'schema-change'));
});
