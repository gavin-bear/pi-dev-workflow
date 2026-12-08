import assert from 'node:assert/strict';
import test from 'node:test';
import { CONVERSATION, hasWorkflowCards, legacyTimePause, transcriptText, workflowConversation } from '../extensions/conversation.mjs';

const key = Symbol.for('@agegr/pi-web/session-liveness/v1');

test('卡片依赖新版 Web，批准、拒绝、停止分别记录且不触发模型回合', async t => {
  const previous = globalThis[key];
  t.after(() => { if (previous) globalThis[key] = previous; else delete globalThis[key]; });
  const messages = [];
  const cards = workflowConversation({ sendMessage: (...entry) => messages.push(entry) });
  globalThis[key] = { version: 1 };
  assert.equal(hasWorkflowCards(), false);
  cards.post('progress', '需求', '不影响旧版');
  assert.equal(messages.length, 0);
  globalThis[key] = { version: 1, workflowCards: 1 };
  const used = new Set();
  for (const [value, approved, status] of [['确认', true, '已批准'], ['拒绝', false, '已拒绝'], [undefined, false, '已取消']]) {
    const ctx = { ui: { select: async (title, choices) => {
      const id = title.match(/^\[pi-dev-workflow:card-confirm\] (\S+)/u)?.[1];
      assert.ok(id && !used.has(id));
      used.add(id);
      assert.deepEqual(choices, ['确认', '拒绝']);
      assert.ok(title.endsWith('\n\n读取 README.md'));
      return value;
    } } };
    assert.equal(await cards.approve(ctx, '授权', '读取 README.md'), approved);
    const [message, options] = messages.at(-1);
    assert.equal(message.customType, CONVERSATION);
    assert.equal(message.details.status, status);
    assert.equal(message.details.detail, '读取 README.md');
    assert.equal(options.triggerTurn, false);
  }
  const controller = new AbortController();
  await assert.rejects(cards.approve({ ui: { select: async () => { controller.abort(); return '确认'; } } }, '授权', '内容', controller.signal), { name: 'AbortError' });
  assert.equal(messages.at(-1)[0].details.status, '已取消');
  const replies = ['继续', '选择 A'];
  assert.equal(await cards.decision({ ui: { input: async () => replies.shift() } }, '业务问题', '请选择', new AbortController().signal,
    value => value === '选择 A'), '选择 A');
  assert.equal(messages.at(-1)[0].details.detail, '选择 A');
});

test('保留旧时间暂停与费用预算的区别，会话记录隐藏敏感值并明确截断', () => {
  assert.equal(legacyTimePause({ reason: 'budget', detail: '任务累计执行时间已耗尽' }), true);
  assert.equal(legacyTimePause({ reason: 'budget', detail: '实际模型用量未知或任务美元预算已耗尽' }), false);
  assert.doesNotMatch(transcriptText('Authorization: Bearer ABCDEFG'), /ABCDEFG/u);
  assert.match(transcriptText('abcdefghijklmnopqrstuvwxyz', 5), /截断/u);
});
