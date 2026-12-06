import assert from 'node:assert/strict';
import test from 'node:test';
import * as engine from '../extensions/engine.mjs';

const commit = 'a'.repeat(40);
const revision = { commit, diffHash: 'b'.repeat(64) };
const gates = [{ name: 'check', argv: ['node', 'check.mjs'] }];
const rows = [{ ...gates[0], exitCode: 0, ok: true }];
const evidence = { reviewer: 'Independent reviewer', evidence: 'Inspected all changes and acceptance cases', accept: true };
function taskAtVerification(risk = false) {
  const task = engine.createTask({ taskText: 'Change widget label', mode: 'eco' }, { kind: 'feature', risk }, commit);
  engine.advance(task, { scope: 'Widget label', criteria: ['Label matches requirement'] });
  engine.advance(task, { design: 'Change existing label', rollback: 'Restore original label' });
  engine.advance(task, { steps: ['Change label', 'Verify label'] });
  engine.advance(task, { implementation: 'Updated label only' });
  return task;
}
const pass = { ok: true, verdict: 'PASS', model: 'fixture/reviewer', inspectedFiles: ['widget.txt'], missingFiles: [], evidence: 'Read widget and checked acceptance', findings: [] };

test('acceptance requires latest review tied to task, diff, gates and verification round', () => {
  const task = taskAtVerification();
  task.requireAgentReview = true;
  engine.concludeVerification(task, revision, gates, rows, revision);
  assert.equal(task.phase, 'review');
  assert.throws(() => engine.advance(task, evidence, revision));
  engine.recordReview(task, [pass], revision, gates, ['widget.txt']);
  assert.equal(engine.currentReviewPassed(task, revision, gates), true);
  const run = task.agentReviews.at(-1);
  assert.equal(run.taskId, task.id);
  assert.equal(run.diffHash, revision.diffHash);
  assert.equal(run.verificationRound, 1);
  assert.equal(run.reviewRound, 1);
  engine.advance(task, evidence, revision);
  assert.equal(task.phase, 'learning');
});

test('later BLOCK and reverification cannot reuse an earlier PASS at same commit', () => {
  const task = taskAtVerification();
  task.requireAgentReview = true;
  engine.concludeVerification(task, revision, gates, rows, revision);
  engine.recordReview(task, [pass], revision, gates, ['widget.txt']);
  engine.recordReview(task, [{ ...pass, verdict: 'BLOCK' }], revision, gates, ['widget.txt']);
  assert.equal(engine.currentReviewPassed(task, revision, gates), false);
  assert.equal(task.phase, 'development');
  engine.advance(task, { implementation: 'Rechecked the current source' });
  engine.concludeVerification(task, revision, gates, rows, revision);
  assert.equal(task.verified.verificationRound, 2);
  assert.equal(engine.currentReviewPassed(task, revision, gates), false);
  assert.throws(() => engine.advance(task, evidence, revision));
});

test('code, criteria and gate changes invalidate complete review evidence', () => {
  for (const mutate of [
    task => { task.outputs.requirements.criteria.push('Extra acceptance requirement'); },
    task => { task.verified.diffHash = 'c'.repeat(64); },
    task => { task.verified.gates = 'd'.repeat(64); }
  ]) {
    const task = taskAtVerification();
    engine.concludeVerification(task, revision, gates, rows, revision);
    engine.recordReview(task, [pass], revision, gates, ['widget.txt']);
    mutate(task);
    assert.equal(engine.currentReviewPassed(task, revision, gates), false);
  }
});

test('partial file coverage and empty review results never satisfy acceptance', () => {
  const task = taskAtVerification();
  engine.concludeVerification(task, revision, gates, rows, revision);
  engine.recordReview(task, [pass], revision, gates, ['widget.txt', 'other.txt']);
  assert.equal(engine.currentReviewPassed(task, revision, gates), false);
  engine.recordReview(task, [], revision, gates, ['widget.txt']);
  assert.equal(engine.currentReviewPassed(task, revision, gates), false);
});

for (const failure of ['provider-error', 'rate-limit', 'context-limit', 'missing-review-evidence']) {
  test(`${failure} without a reviewer verdict is recorded but never spends rework`, () => {
    const task = taskAtVerification();
    engine.concludeVerification(task, revision, gates, rows, revision);
    engine.recordReview(task, [{ ...pass, ok: false, verdict: 'BLOCK', failure, batches: [{ ok: false, failure }] }], revision, gates, ['widget.txt']);
    assert.equal(task.phase, 'review');
    assert.equal(task.rework, 0);
    assert.equal(task.agentReviews.length, 1);
    assert.equal(engine.currentReviewPassed(task, revision, gates), false);
  });
}

test('a reviewer BLOCK in one batch still triggers rework beside a provider failure', () => {
  const task = taskAtVerification();
  engine.concludeVerification(task, revision, gates, rows, revision);
  engine.recordReview(task, [{ ...pass, ok: false, verdict: 'BLOCK', failure: 'provider-error',
    batches: [{ ok: true, verdict: 'BLOCK' }, { ok: false, failure: 'provider-error' }] }], revision, gates, ['widget.txt']);
  assert.equal(task.phase, 'development');
  assert.equal(task.rework, 1);
});

test('a review recorded during learning becomes the latest binding record', () => {
  const task = taskAtVerification();
  engine.concludeVerification(task, revision, gates, rows, revision);
  engine.recordReview(task, [pass], revision, gates, ['widget.txt']);
  engine.advance(task, evidence, revision);
  assert.equal(task.phase, 'learning');
  const refreshed = engine.recordReview(task, [{ ...pass, model: 'fixture/second' }], revision, gates, ['widget.txt']);
  assert.equal(refreshed.reviewRound, 2);
  assert.equal(task.agentReviews.at(-1).reviewerModel[0], 'fixture/second');
  assert.equal(engine.currentReviewPassed(task, revision, gates), true);
  engine.recordReview(task, [{ ...pass, verdict: 'BLOCK' }], revision, gates, ['widget.txt']);
  assert.equal(task.phase, 'development');
  assert.equal(engine.currentReviewPassed(task, revision, gates), false);
});

test('high risk requires security review independent of cost and agent count', () => {
  const task = taskAtVerification(true);
  const checks = [...gates, { name: 'security', tier: 'security', argv: ['node', 'security.mjs'] }];
  engine.concludeVerification(task, revision, checks, checks.map(g => ({ ...g, ok: true, exitCode: 0 })), revision);
  engine.recordReview(task, [pass], revision, checks, ['widget.txt']);
  assert.throws(() => engine.advance(task, evidence, revision));
  engine.recordReview(task, [{ ...pass, role: 'security-reviewer' }], revision, checks, ['widget.txt']);
  engine.advance(task, evidence, revision);
  assert.equal(task.phase, 'learning');
});

test('browser check exits unsuccessfully without a browser and emits no passing receipt', async () => {
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const script=fileURLToPath(new URL('../scripts/browser-check.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[script,'/nonexistent/agent-browser','/nonexistent/chrome','/nonexistent/skills',
    'http://127.0.0.1:32541/','Fixture title'],{encoding:'utf8',timeout:5000});
  assert.equal(result.status,1);
  assert.match(result.stderr,/ENOENT/);
  assert.equal(result.stdout,'');
});
