import assert from 'node:assert/strict';
import test from 'node:test';
import { rolePolicy } from '../extensions/engineering-policy.mjs';
import { parseArgs, route, validateConfig } from '../extensions/core.mjs';
import { readCatalog, loadPhaseSkills } from '../extensions/skill-registry.mjs';

test('Ponytail is default-on with scoped roles and an explicit off switch', () => {
  const design = rolePolicy({}, 'architect', 'design', 'ui');
  assert.equal(design.level, 'ultra');
  assert.match(design.text, /平台原生/);
  assert.notEqual(design.text, rolePolicy({}, 'worker', 'development', 'ui').text);
  assert.equal(rolePolicy({}, 'security-reviewer', 'review').level, 'off');
  assert.equal(rolePolicy({ ponytail: { enabled: false, roles: { architect: 'ultra' } } }, 'architect', 'design').text, '');
  assert.equal(rolePolicy({ ponytail: { roles: { debugger: 'lite', implementer: 'ultra' } } }, 'worker-2', 'development', 'fix').level, 'lite');
  assert.throws(() => validateConfig({ ponytail: { roles: { architect: 'unsafe' } } }));
});
test('Ponytail needs explicit Advisor selection and off restores the earlier router', () => {
  const task = parseArgs('--quality 调整按钮文案');
  assert.equal(route(task, { delegation: true }).team, 'single');
  assert.equal(route(task, { delegation: true, ponytail: { enabled: false } }).team, 'chain');
  assert.equal(route(parseArgs('--advisor=chain 调整按钮文案'), { delegation: true }).team, 'chain');
});
test('six pinned Ponytail Skills are bundled, while managed inputs suppress the duplicate ladder', async () => {
  const catalog = await readCatalog();
  const ponytail = Object.entries(catalog.skills).filter(([key]) => key.startsWith('ponytail'));
  assert.equal(ponytail.length, 6);
  for (const [, row] of ponytail) {
    assert.equal(row.commit, 'ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10');
    assert.equal(row.license, 'MIT');
    assert.equal(row.bundled, true);
  }
  const { loaded, omitted } = await loadPhaseSkills('fix', 'development', {
    approved: [{ id: 'karpathy-guidelines', name: 'karpathy-guidelines' }, { id: 'ponytail', name: 'ponytail' }], omitted: []
  }, rolePolicy({}, 'worker', 'development', 'fix'));
  assert.deepEqual(loaded.map(row => row.id), ['dev-debug']);
  assert.deepEqual(omitted.map(row => row.reason), ['policy-overlap', 'policy-overlap']);
});
