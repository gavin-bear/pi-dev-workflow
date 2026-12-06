import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createTask, advance, concludeVerification, gateRequirements, rework, withProjectState } from '../extensions/engine.mjs';

const base = 'a'.repeat(40);
const revision = 'b'.repeat(40);
const config = [
  { name: 'regression', argv: ['node', 'test.mjs'] },
  { name: 'security', argv: ['node', 'policy.mjs'], tier: 'security' }
];
const rows = config.map(gate => ({ name: gate.name, argv: gate.argv, exitCode: 0, ok: true }));
function draft(risk = false) {
  const task = createTask({ taskText: 'Build widget', mode: 'fast', single: true }, { kind: 'feature', risk }, base);
  advance(task, { scope: 'Widget action', criteria: ['Cancel restores initial widget'] });
  advance(task, { design: 'Use existing component', rollback: 'Revert the commit' });
  advance(task, { steps: ['Update widget', 'Assert restored state'] });
  return task;
}
function verify(task) {
  advance(task, { implementation: 'Widget change staged for review' });
}

test('typed workflow stages cannot bypass verification or reuse evidence from another revision', () => {
  const task = draft();
  assert.equal(task.phase, 'development');
  assert.throws(() => advance(task, { reviewer: 'Reviewer', evidence: 'manual review', accept: true }, revision));
  verify(task);
  assert.throws(() => advance(task, { reviewer: 'Reviewer', evidence: 'manual review', accept: true }, revision));
  concludeVerification(task, revision, config, rows, revision);
  assert.equal(task.phase, 'review');
  assert.throws(() => advance(task, { reviewer: 'Reviewer', evidence: 'manual review', accept: true }, base));
  advance(task, { reviewer: 'Reviewer', evidence: 'Reviewed widget action and tests', accept: true }, revision);
  assert.throws(() => advance(task, { disposition: 'defer', note: 'Revisit later' }, base));
  advance(task, { disposition: 'defer', note: 'Revisit after another example' }, revision);
  assert.equal(task.phase, 'accepted');
});

test('fast, eco or single cannot omit high risk gates and risk is monotonic', () => {
  const task = draft(true);
  assert.throws(() => gateRequirements(task, config.slice(0, 1)));
  assert.throws(() => gateRequirements(task, []));
  assert.doesNotThrow(() => gateRequirements(task, config));
  const low = createTask({ taskText: 'Change UI', mode: 'eco' }, { kind: 'ui', risk: false }, base);
  advance(low, { scope: 'Change the login form', criteria: ['Login remains valid'], risk: 'high' });
  assert.equal(low.risk, true);
  assert.throws(() => gateRequirements(low, config.slice(0, 1)));
});

test('gate failure, incomplete evidence and source drift trigger bounded rework', () => {
  const task = draft();
  verify(task);
  concludeVerification(task, revision, config, rows.slice(0, 1), revision);
  assert.equal(task.phase, 'development');
  verify(task);
  concludeVerification(task, revision, config, rows, base);
  assert.equal(task.phase, 'development');
  verify(task);
  concludeVerification(task, revision, config, [{ ...rows[0], ok: false, exitCode: 1 }], revision);
  assert.equal(task.phase, 'blocked');
  assert.equal(task.runs.length, 3);
  assert.equal(task.runs[2].rows[0].exitCode, 1);
  assert.throws(() => rework(task, 'no escape'));
});

test('a new store instance sees the same history and concurrent mutations are rejected', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-dev-engine-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'repo');
  const state = join(dir, 'state');
  let path;
  await withProjectState(state, cwd, async store => {
    path = store.path;
    await store.save(draft());
    await assert.rejects(withProjectState(state, cwd, () => {}));
  });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).phase, 'development');
  await withProjectState(state, cwd, async store => {
    assert.equal(store.task.phase, 'development');
    verify(store.task);
    await store.save();
  });
  await withProjectState(state, cwd, async store => {
    assert.equal(store.task.phase, 'verification');
  });
});


test('planning accepts two scoped jobs and rejects overlapping automatic Swarm work', () => {
  const task = createTask({ taskText: 'Add footer' }, { kind: 'feature', risk: false }, base);
  advance(task, { scope: 'Both views', criteria: ['Views render'] });
  advance(task, { design: 'Scoped changes', rollback: 'Revert commits' });
  const jobs = [{ task: 'First view', files: ['view.ts'] }, { task: 'Second view', files: ['VIEW.ts'] }];
  assert.throws(() => advance(task, { steps: ['Prepare both'], jobs }));
  jobs[1].files[0] = 'footer.ts';
  advance(task, { steps: ['Prepare both'], jobs });
  assert.equal(task.phase, 'development');
  assert.deepEqual(task.outputs.planning.jobs, jobs);
});

test('explicit browser behavior requires a unique configured gate even with another passing gate', async () => {
  const {gateRequirements}=await import('../extensions/engine.mjs');
  const task={outputs:{requirements:{browserGate:'Browser behavior'}}};
  const unit={name:'Unit test',argv:['true']}, browser={name:'Browser behavior',argv:['npm','run','test:e2e']};
  assert.throws(()=>gateRequirements(task,[unit]),/浏览器行为门禁/);
  assert.throws(()=>gateRequirements(task,[unit,browser,browser]),/浏览器行为门禁/);
  assert.doesNotThrow(()=>gateRequirements(task,[unit,browser]));
});

test('an explicitly required browser candidate is pinned to its exact gate and blocks acceptance on failure', () => {
  const task=createTask({taskText:'Check keyboard interaction',requiredBrowser:'web-000000000000'},{kind:'ui',risk:false},base);
  assert.throws(()=>gateRequirements(task,config),/候选门禁/);
  const pinned={name:'Browser regression web-000000000000',argv:['node','browser-regression-gate.mjs','locked-version'],tier:'standard'};
  task.requiredBrowserGate=pinned;
  assert.throws(()=>gateRequirements(task,[...config,{...pinned,argv:['true']}]),/固定版本/);
  assert.throws(()=>gateRequirements(task,[...config,pinned,pinned]),/固定版本/);
  const gates=[...config,pinned];
  gateRequirements(task,gates);
  task.phase='verification';
  const rows=gates.map(gate=>({...gate,ok:gate!==pinned,exitCode:gate===pinned?1:0}));
  concludeVerification(task,revision,gates,rows,revision);
  assert.equal(task.phase,'development');
  assert.equal(task.verified,undefined);
  assert.deepEqual(task.requiredBrowserGate,pinned);
  assert.throws(()=>gateRequirements(task,config),/候选门禁/);
});
