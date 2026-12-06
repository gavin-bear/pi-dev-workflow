import assert from 'node:assert/strict';
import test from 'node:test';
import { parseArgs, route, validateConfig } from '../extensions/core.mjs';

test('execution mode is independent of cost and agent-count flags', () => {
  assert.equal(parseArgs('--auto --eco --single Change label').runMode, 'auto');
  assert.equal(parseArgs('--guided Change label').runMode, 'guided');
  assert.equal(parseArgs('--manual Change label').runMode, 'manual');
  assert.throws(() => parseArgs('--auto --manual Change label'));
  assert.throws(() => validateConfig({ defaultRunMode: 'silent' }));
});

test('high impact tasks cannot become low risk through fast, eco or single', () => {
  for (const text of ['处理敏感数据', '外部 API 凭据轮换', '执行不可逆操作', '更改核心业务逻辑', '跨模块重大变更']) {
    for (const mode of ['--fast', '--eco', '--single']) assert.equal(route(parseArgs(mode + ' ' + text), {}).risk, true);
  }
  assert.equal(route(parseArgs('修改登录按钮文案'), {}).risk, false);
});

test('Ponytail keeps high-value Advisor delegation separate from runtime agent scheduling', () => {
  for (const [text, expected] of [['跨模块重构', 'chain'], ['根因不明的复杂 Bug', 'swarm'], ['多个独立模块更新', 'swarm']]) {
    const plan = route(parseArgs(text), { delegation: true });
    assert.equal(plan.team, expected);
    assert.equal(plan.execution, 'single');
    assert.equal(plan.lightweight, false);
  }
  assert.equal(route(parseArgs('修改登录按钮文案'), {}).lightweight, true);
  assert.equal(route(parseArgs('修改权限配置'), {}).lightweight, false);
});

test('copy update plus a new order module starts the full workflow', () => {
  assert.equal(route(parseArgs('修改登录按钮文案并实现一个全新的订单模块'),{}).lightweight,false);
});
