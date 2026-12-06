import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseModel, validateConfig } from '../extensions/core.mjs';

const cheap = { provider: 'local', id: 'cheap', cost: { input: 1, output: 2 } };
const capable = {
  provider: 'local', id: 'capable', reasoning: true, input: ['text', 'image'],
  cost: { input: 2, output: 4 }
};
const remote = { ...capable, provider: 'remote' };
const selection = { mode: 'normal', kind: 'feature', role: 'worker-1', fallback: false };
const pick = (config, options = {}, models = [cheap, capable, remote], current = cheap) =>
  chooseModel(models, current, config, { ...selection, ...options });

// These cases catch retrying with role=worker, which discards worker-1 requirements.
for (const [tag, candidate] of [
  ['reasoning', { ...cheap, id: 'reasoning-vision-private', input: ['image'] }],
  ['image', { ...cheap, id: 'reasoning-vision-private', reasoning: true }]
]) {
  test(`inherited preferences do not bypass required ${tag}`, () => {
    const config = {
      models: { byRole: { worker: [`local/${candidate.id}`, 'local/capable'] } },
      modelRequirements: { roles: { 'worker-1': [tag] } }
    };
    assert.equal(pick(config, {}, [candidate, capable]), capable);
    assert.equal(pick(config, { model: `local/${candidate.id}`, fallback: true }, [candidate, capable]), undefined);
    assert.equal(pick(config, { fallback: true }, [candidate]), undefined);
  });
}

test('worker-N inherits worker preferences by default without enabling current fallback', () => {
  const config = { models: { byRole: { worker: ['local/capable'] } } };
  assert.equal(pick(config), capable);
  assert.equal(pick(config, { role: 'worker-12' }), capable);
  assert.equal(pick(config, { role: 'worker-not-number' }), undefined);
});

test('specific role preferences precede inherited mode, task and role preferences', () => {
  const config = {
    models: {
      byMode: { normal: { worker: ['local/cheap'] } },
      byRole: { 'worker-1': ['local/capable'] }
    }
  };
  assert.equal(pick(config), capable);
});

test('inherited preferences preserve mode before task before role order', () => {
  const config = {
    models: {
      byMode: { normal: { worker: ['remote/capable'] } },
      byTask: { feature: { worker: ['local/capable'] } },
      byRole: { worker: ['local/cheap'] }
    }
  };
  assert.equal(pick(config), remote);
  assert.equal(pick(config, { mode: 'eco' }), capable);
  assert.equal(pick(config, { mode: 'eco', kind: 'fix' }), cheap);
});

test('explicit transitive inheritance accumulates parent, child and task capabilities', () => {
  const config = {
    roleInheritance: { specialist: ['reviewer'], reviewer: ['worker'] },
    modelRequirements: {
      roles: { specialist: ['image'], reviewer: ['reasoning'], worker: ['approved'] },
      tasks: { feature: ['task-approved'] }
    },
    modelTags: { 'local/capable': ['approved', 'task-approved'] },
    models: { byRole: { worker: ['local/cheap', 'local/capable'] } }
  };
  assert.equal(pick(config, { role: 'specialist' }), capable);
  for (const tags of [['approved'], ['task-approved'], []]) {
    assert.equal(pick({ ...config, modelTags: { 'local/capable': tags } }, { role: 'specialist' }), undefined);
  }
});

test('multiple parents contribute requirements even when a preferred parent has a match', () => {
  const config = {
    roleInheritance: { specialist: ['first', 'second'], first: ['base'], second: ['base'] },
    modelRequirements: { roles: { first: ['reasoning'], second: ['image'], base: ['approved'] } },
    models: { byRole: { first: ['local/cheap'], second: ['local/capable'] } },
    modelTags: { 'local/capable': ['approved'] }
  };
  assert.equal(validateConfig(config), config);
  assert.equal(pick(config, { role: 'specialist' }), capable);
  assert.equal(pick({ ...config, modelTags: {} }, { role: 'specialist' }), undefined);
});

test('explicit worker-N inheritance cannot remove the default worker constraints', () => {
  for (const parents of [[], ['alternative']]) {
    const config = {
      roleInheritance: { 'worker-1': parents },
      models: { byRole: { 'worker-1': ['local/cheap'], worker: ['local/capable'] } },
      modelRequirements: { roles: { worker: ['reasoning'] } }
    };
    assert.equal(pick(config), capable);
    assert.equal(pick(config, { model: 'local/cheap' }), undefined);
  }
});

test('provider allowlists intersect across the child, all parents and global policy', () => {
  const config = {
    allowProviders: ['local', 'remote'],
    roleInheritance: { 'worker-1': ['reviewer'] },
    rolePolicies: {
      'worker-1': { allowProviders: ['local', 'remote'] },
      reviewer: { allowProviders: ['local', 'other'] },
      worker: { allowProviders: ['local'] }
    },
    models: { byRole: { 'worker-1': ['remote/capable'], worker: ['local/capable'] } }
  };
  assert.equal(pick(config), capable);
  assert.equal(pick(config, { model: 'remote/capable' }), undefined);
  assert.equal(pick(config, { fallback: true }, [remote], remote), undefined);
  assert.equal(pick({ ...config, allowProviders: ['remote'] }), undefined);
  assert.equal(pick({ ...config, rolePolicies: { ...config.rolePolicies, worker: { allowProviders: [] } } }), undefined);
});

test('global provider restriction also filters explicit models without role policies', () => {
  assert.equal(pick({ allowProviders: ['local'] }, { model: 'remote/capable' }), undefined);
  assert.equal(pick({ allowProviders: [] }, { model: 'remote/capable' }), remote);
});

test('private policy is inherited and cannot be weakened to any by a child', () => {
  const config = {
    rolePolicies: { worker: { privacy: 'private' }, 'worker-1': { privacy: 'any' } },
    models: { byRole: { 'worker-1': ['local/cheap'], worker: ['local/capable'] } },
    modelTags: { 'local/capable': ['private'] }
  };
  assert.equal(pick(config), capable);
  assert.equal(pick(config, { model: 'local/cheap' }), undefined);
  assert.equal(pick(config, { fallback: true }, [cheap]), undefined);
  const namedPrivate = { provider: 'private', id: 'private' };
  assert.equal(pick(config, { model: 'private/private' }, [namedPrivate]), undefined);
});

test('permissions are required model tags, unioned across roles, not inferred from names', () => {
  const config = {
    rolePolicies: { worker: { permissions: ['repo-read'] }, 'worker-1': { permissions: ['repo-write'] } },
    models: { byRole: { worker: ['local/cheap', 'local/capable'] } },
    modelTags: { 'local/cheap': ['repo-write'], 'local/capable': ['repo-read', 'repo-write'] }
  };
  assert.equal(pick(config), capable);
  assert.equal(pick(config, { model: 'local/cheap' }), undefined);
  assert.equal(pick({ ...config, modelTags: { 'local/capable': ['repo-read'] } }), undefined);
});

test('explicit model cannot bypass any accumulated constraint or fall back to a compliant model', () => {
  const config = {
    models: { byRole: { worker: ['local/capable'] } },
    modelRequirements: { roles: { worker: ['reasoning'] }, tasks: { feature: ['image'] } },
    rolePolicies: {
      worker: { allowProviders: ['local'], privacy: 'private', maxCostUsd: 0.01, permissions: ['approved'] }
    },
    modelTags: { 'local/capable': ['private', 'approved'] }
  };
  const options = { model: 'local/capable', fallback: true, estimatedTokens: { input: 1000, output: 1000 } };
  assert.equal(pick(config, options), capable);
  const variants = [
    [{ ...capable, reasoning: false }, config, options],
    [{ ...capable, input: ['text'] }, config, options],
    [remote, config, { ...options, model: 'remote/capable' }],
    [capable, { ...config, modelTags: { 'local/capable': ['approved'] } }, options],
    [capable, { ...config, modelTags: { 'local/capable': ['private'] } }, options],
    [capable, config, { ...options, estimatedTokens: { input: 10000, output: 10000 } }]
  ];
  for (const [candidate, policy, request] of variants) {
    assert.equal(pick(policy, request, [candidate]), undefined);
  }
  assert.equal(pick(config, { ...options, model: 'local/cheap' }), undefined);
});

test('budget uses USD per million input/output tokens and the strictest inherited ceiling', () => {
  const config = {
    rolePolicies: { worker: { maxCostUsd: 0.003 }, 'worker-1': { maxCostUsd: 1 } },
    models: { byRole: { worker: ['local/capable', 'local/cheap'] } }
  };
  const estimatedTokens = { input: 1000, output: 1000 }; // cheap=$0.003; capable=$0.006
  assert.equal(pick(config, { estimatedTokens }), cheap);
  assert.equal(pick(config, { estimatedTokens, model: 'local/capable' }), undefined);
  assert.equal(pick(config, { estimatedTokens, fallback: true }, [capable], capable), undefined);
  assert.equal(pick({ ...config, rolePolicies: { worker: { maxCostUsd: 1 }, 'worker-1': { maxCostUsd: 0.003 } } }, { estimatedTokens }), cheap);
  assert.equal(pick(config, { estimatedTokens: { input: 1000, output: 1001 } }), undefined);
});

test('budget fails closed when token estimates or model prices are unknown or invalid', () => {
  const config = { rolePolicies: { worker: { maxCostUsd: 1 } } };
  for (const estimatedTokens of [undefined, {}, { input: 1000 }, { input: -1, output: 1 },
    { input: Infinity, output: 1 }, { input: '1000', output: 1 }, { input: 1.5, output: 1 }]) {
    assert.equal(pick(config, { model: 'local/cheap', estimatedTokens }), undefined);
  }
  for (const cost of [undefined, {}, { input: 0 }, { input: 0, output: -1 },
    { input: 0, output: Infinity }, { input: '0', output: 0 }]) {
    assert.equal(pick(config, { model: 'local/cheap', estimatedTokens: { input: 1, output: 1 } }, [{ ...cheap, cost }]), undefined);
  }
});

test('zero budget permits known free models but not unknown prices', () => {
  const free = { ...cheap, cost: { input: 0, output: 0 } };
  const config = { rolePolicies: { worker: { maxCostUsd: 0 } } };
  const options = { model: 'local/cheap', estimatedTokens: { input: 1000, output: 1000 } };
  assert.equal(validateConfig(config), config);
  assert.equal(pick(config, options, [free]), free);
  assert.equal(pick(config, options), undefined);
});

test('no policy preserves legacy fallback and explicit selection, within supplied model scope', () => {
  assert.equal(pick({}, { fallback: true }), cheap);
  assert.equal(pick({}), undefined);
  assert.equal(pick({}, { model: 'local/capable' }), capable);
  assert.equal(pick({}, { model: 'local/capable' }, [cheap]), undefined);
  assert.equal(pick({}, { fallback: true }, [capable]), undefined);
});

const invalidConfigs = [
  ['inheritance must be a map', { roleInheritance: [] }],
  ['inheritance cannot be null', { roleInheritance: null }],
  ['parents must be arrays', { roleInheritance: { worker: 'reviewer' } }],
  ['parent role must be nonempty', { roleInheritance: { worker: [''] } }],
  ['role key must be valid', { roleInheritance: { ' ': ['worker'] } }],
  ['self cycle', { roleInheritance: { worker: ['worker'] } }],
  ['transitive cycle', { roleInheritance: { worker: ['reviewer'], reviewer: ['worker'] } }],
  ['implicit worker cycle', { roleInheritance: { worker: ['worker-1'] } }],
  ['policies must be a map', { rolePolicies: [] }],
  ['policy must be an object', { rolePolicies: { worker: [] } }],
  ['policy cannot be null', { rolePolicies: { worker: null } }],
  ['policy role must be valid', { rolePolicies: { ' ': {} } }],
  ['unknown policy field', { rolePolicies: { worker: { provider: ['local'] } } }],
  ['providers must be an array', { rolePolicies: { worker: { allowProviders: 'local' } } }],
  ['providers cannot be blank', { rolePolicies: { worker: { allowProviders: [' '] } } }],
  ['privacy enum', { rolePolicies: { worker: { privacy: 'secret' } } }],
  ['negative budget', { rolePolicies: { worker: { maxCostUsd: -1 } } }],
  ['nonfinite budget', { rolePolicies: { worker: { maxCostUsd: Infinity } } }],
  ['budget must be numeric', { rolePolicies: { worker: { maxCostUsd: '1' } } }],
  ['permissions must be an array', { rolePolicies: { worker: { permissions: 'read' } } }],
  ['permissions cannot be blank', { rolePolicies: { worker: { permissions: [''] } } }]
];
for (const [name, config] of invalidConfigs) {
  test(`rejects invalid model routing config: ${name}`, () => {
    assert.throws(() => validateConfig(config), /roleInheritance|rolePolicies/);
    assert.throws(() => pick(config, { model: 'local/cheap' }), /roleInheritance|rolePolicies/);
  });
}

test('routing schema keeps legacy roles/tasks requirement arrays', () => {
  const config = {
    roleInheritance: { specialist: ['worker'] },
    rolePolicies: { worker: { allowProviders: ['local'], privacy: 'private', maxCostUsd: 1, permissions: ['repo-read'] } },
    modelRequirements: { roles: { worker: ['reasoning'] }, tasks: { ui: ['image'] } }
  };
  assert.equal(validateConfig(config), config);
  assert.throws(() => validateConfig({ modelRequirements: { roles: { worker: 'reasoning' } } }));
  assert.throws(() => validateConfig({ modelRequirements: { worker: ['reasoning'] } }));
});

test('registry discovery applies job capabilities, inherited context and thinking before fallback', () => {
  const large={...capable,contextWindow:64000}, tiny={...cheap,contextWindow:8000};
  const cfg={rolePolicies:{worker:{thinking:'low',minContextWindow:32000}},modelTags:{'local/capable':['testing']}};
  const opts={discover:true,requiredCapabilities:['testing']};
  assert.equal(pick(cfg,opts,[tiny,large]),large);
  assert.equal(pick(cfg,{...opts,model:'local/cheap'},[tiny,large]),undefined);
  assert.equal(pick(cfg,opts,[{...large,contextWindow:1000}]),undefined);
  assert.equal(pick(cfg,opts,[{...large,reasoning:false}]),undefined);
});
