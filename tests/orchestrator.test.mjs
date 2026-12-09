import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as engine from '../extensions/engine.mjs';
import { captureRevision } from '../extensions/revision.mjs';

import { runAutopilot } from '../extensions/orchestrator.mjs';

const generated = {
  requirements: { scope: 'Update widget label', criteria: ['Widget displays the new label'] },
  design: { design: 'Change the existing widget text', rollback: 'Restore the original label' },
  planning: { steps: ['Update widget text', 'Run the label assertion'] }
};

const brief = { ...generated, assessment: { complexity:'small', escalate:false, affectedFiles:['widget.txt'], dependencies:[] } };

async function fixture(t, options = {}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'pi-orchestrator-')));
  const cwd = join(directory, 'repo');
  await mkdir(cwd);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const git = (args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git(['init', '-q']);
  // Isolated fixture objects; no workflow commit, hooks or Git config changes.
  const entries = [];
  for (const file of options.existingFiles ?? []) {
    await writeFile(join(cwd, file), 'ready\n');
    const blob = git(['hash-object', '-w', '--stdin'], 'ready\n');
    entries.push(`100644 blob ${blob}\t${file}\n`);
  }
  const tree = git(['mktree'], entries.join(''));
  const base = git(['hash-object', '-t', 'commit', '-w', '--stdin'],
    `tree ${tree}\nauthor Fixture <fixture@example.invalid> 1 +0000\ncommitter Fixture <fixture@example.invalid> 1 +0000\n\nFixture baseline\n`);
  git(['update-ref', 'HEAD', base]);
  git(['read-tree', base]);
  let task = engine.createTask({ taskText: 'Update widget label', runMode: options.mode ?? 'auto' },
    { kind: 'feature', risk: options.risk ?? false, lightweight: options.lightweight }, base);
  task.authorization = { files: options.authorizedFiles ?? ['widget.txt'] };
  const statePath = join(directory, 'task.json');
  const controller = new AbortController();
  const calls = [], persisted = [], prompts = [];
  let developmentCount = 0, reviewCount = 0;
  const gates = [{ name: 'label', argv: [process.execPath, '-e',
    "process.exit(require('node:fs').readFileSync('widget.txt','utf8') === 'ready\\n' ? 0 : 7)"] }];
  if (options.risk) gates.push({ name: 'security', tier: 'security', argv: [process.execPath, '-e', 'process.exit(0)'] });
  const saved = async () => JSON.parse(await readFile(statePath, 'utf8'));
  const effect = async phase => {
    const snapshot = await saved();
    assert.equal(snapshot.automation.inFlight, phase, 'persist the operation before its side effects');
    assert.equal(snapshot.id, task.id);
    calls.push(phase);
  };
  const io = {
    signal: controller.signal,
    async save() {
      const value = JSON.stringify(task);
      await writeFile(statePath, value);
      persisted.push(JSON.parse(value));
    },
    snapshot: () => captureRevision(cwd, base),
    // Only the external LLM generation boundary is simulated: phase evidence,
    // proposed code, reviewer verdict and learning text. Git, file mutations,
    // persistence, cancellation, engine transitions and shell gates are real.
    async generate(phase) {
      await effect(phase);
      return structuredClone(phase === 'brief' ? brief : generated[phase]);
    },
    async develop() {
      await effect('development');
      developmentCount++;
      prompts.push(task.automation.repairPrompt);
      await writeFile(join(cwd, 'widget.txt'), developmentCount <= (options.failures ?? 0) ? 'broken\n' : 'ready\n');
      return { implementation: 'Updated widget text and assertion', changedFiles: (await io.snapshot()).files };
    },
    async verify() {
      await effect('verification');
      const before = await io.snapshot();
      const rows = gates.map(gate => {
        const result = spawnSync(gate.argv[0], gate.argv.slice(1), { cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
        return { name: gate.name, argv: gate.argv, exitCode: result.status, ok: result.status === 0, stdout: result.stdout, stderr: result.stderr };
      });
      return { before, after: await io.snapshot(), gates, rows };
    },
    async review(current, revision) {
      await effect('review');
      reviewCount++;
      const results = [{ role: 'reviewer', model: 'simulated-generation/reviewer', ok: true,
        verdict: reviewCount <= (options.blocks ?? 0) ? 'BLOCK' : 'PASS', evidence: 'Read the widget and its acceptance assertion',
        inspectedFiles: [...revision.files], missingFiles: [], findings: [] }];
      if (options.risk) results.push({ ...results[0], role: 'security-reviewer', model: 'simulated-generation/security' });
      return { results, files: revision.files, gates };
    },
    async learn() {
      await effect('learning');
      return { disposition: 'defer', note: 'Keep widget checks local until another example exists', candidates: [{ title: 'Widget checks', status: 'candidate' }] };
    },
    async confirm(kind, detail) {
      const stored = await saved();
      assert.equal(stored.id, task.id);
      calls.push(`confirm:${kind}`);
      if (['requirements', 'planning'].includes(kind)) assert.deepEqual(stored.automation.pending.evidence, detail);
      return true;
    },
    async status(current) { assert.equal((await saved()).phase, current.phase); }
  };
  return { io, cwd, calls, persisted, prompts, gates, saved, controller,
    get task() { return task; }, async reload() { task = await saved(); return task; } };
}

test('unexpected requirement fields pause with actionable field names', async t => {
  const f = await fixture(t);
  const generate = f.io.generate;
  f.io.generate = async phase => ({ ...await generate(phase), extraDebug: 'not in contract' });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'requirements');
  assert.equal(f.task.automation.reason, 'invalid-evidence');
  assert.match(f.task.automation.detail, /extraDebug/);
});

// Catches skipping mandatory stages, review binding, local learning or acceptance provenance.
test('auto completes using real Git/shell evidence and saves complete acceptance provenance', async t => {
  const f = await fixture(t);
  const result = await runAutopilot(f.task, f.io);
  assert.equal(result, f.task);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.requireAgentReview, true);
  assert.deepEqual(f.task.events.map(event => event.to), ['requirements', 'design', 'planning', 'development', 'verification', 'review', 'learning', 'accepted']);
  assert.deepEqual(f.task.outputs.developmentEvidence.changedFiles, ['widget.txt']);
  const actual = await f.io.snapshot();
  assert.equal(f.task.acceptance.taskId, f.task.id);
  assert.equal(f.task.acceptance.commit, actual.commit);
  assert.equal(f.task.acceptance.diffHash, actual.diffHash);
  assert.deepEqual(f.task.acceptance.files, ['widget.txt']);
  assert.equal(f.task.acceptance.verificationRound, 1);
  assert.equal(f.task.acceptance.reviewRound, 1);
  assert.equal(f.task.acceptance.gateSignature, f.task.verified.gates);
  assert.equal(f.task.acceptance.learning.disposition, 'defer');
  assert.equal(f.task.acceptance.learning.source, 'io.learn');
  assert.equal(f.task.learningArtifacts.candidates.length, 1);
  assert.equal(f.task.learningArtifacts.approved, false);
  assert.deepEqual(Object.keys(f.task.outputs.learning).sort(), ['disposition', 'note']);
  assert.equal((await f.saved()).automation.inFlight, null);
  assert.equal(f.task.automation.paused, false);
  assert.ok(f.task.automation.elapsedMs >= 0);
  assert.ok(f.task.automation.steps > 0);
});

// Catches losing nonzero gate evidence or blindly repeating the initial prompt.
test('nonzero real gate exit causes engine rework, then passes with a repair prompt', async t => {
  const f = await fixture(t, { failures: 1 });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.rework, 1);
  assert.equal(f.task.runs[0].rows[0].exitCode, 7);
  assert.equal(f.task.runs[1].rows[0].exitCode, 0);
  assert.match(f.prompts[1], /verification-failed/);
  assert.match(f.prompts[1], /exitCode/);
  assert.match(f.prompts[1], /Update widget label/);
  assert.equal(f.task.acceptance.verificationRound, 2);
});

// Catches bypassing engine's bounded rework policy.
test('a third failed gate round blocks without accepting or invoking learning', async t => {
  const f = await fixture(t, { failures: 10 });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'blocked');
  assert.equal(f.task.rework, 3);
  assert.equal(f.task.runs.length, 3);
  assert.equal(f.calls.filter(call => call === 'development').length, 3);
  assert.equal(f.calls.includes('learning'), false);
  assert.equal(f.task.acceptance, undefined);
});

// Catches treating model approval as permission for a high-risk side effect.
test('high-risk refusal pauses before development with the same task ID', async t => {
  const f = await fixture(t, { risk: true });
  const id = f.task.id;
  f.io.confirm = async kind => { assert.equal(kind, 'high-risk'); return false; };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'development');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.automation.reason, 'high-risk');
  assert.equal(f.calls.includes('development'), false);
  assert.equal((await f.saved()).id, id);
});

// Catches omitting the independent security reviewer in automatic mode.
test('high-risk approval still requires current security review', async t => {
  const f = await fixture(t, { risk: true });
  const review = f.io.review;
  f.io.review = async (...args) => { const value = await review(...args); value.results.pop(); return value; };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'review');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.acceptance, undefined);
  assert.equal(f.calls.filter(call => call === 'confirm:high-risk').length, 1);
});

// Catches regeneration after a human refuses a durable guided artifact.
for (const phase of ['requirements', 'planning']) test(`guided ${phase} refusal persists a reusable artifact across resume`, async t => {
  const f = await fixture(t, { mode: 'guided' });
  const confirm = f.io.confirm;
  f.io.confirm = async (kind, detail) => kind === phase ? false : confirm(kind, detail);
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, phase);
  assert.equal(f.task.automation.paused, true);
  assert.deepEqual((await f.saved()).automation.pending.evidence, generated[phase]);
  assert.equal(f.task.outputs[phase], undefined);
  await f.reload();
  f.io.confirm = confirm;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.calls.filter(call => call === phase).length, 1);
});

// Catches auto-advancing a model-declared ambiguity or taking authorization fields as consent.
test('critical ambiguity pauses and never converts model authorization into consent', async t => {
  const f = await fixture(t);
  f.io.generate = async () => ({ pause: { reason: 'A business decision is required', approved: true }, ...generated.requirements, approved: true });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'requirements');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.outputs.requirements, undefined);
  assert.equal(f.calls.includes('development'), false);
});

// Catches silent replay after a crash may already have changed code or run gates.
for (const phase of ['development', 'verification']) test(`inFlight ${phase} resume requires explicit confirmation and never silently replays`, async t => {
  const f = await fixture(t);
  for (const value of Object.values(generated)) engine.advance(f.task, value);
  if (phase === 'verification') engine.advance(f.task, { implementation: 'Existing widget implementation' });
  f.task.automation = { inFlight: phase };
  let confirmations = 0;
  f.io.confirm = async (kind, detail) => {
    confirmations++;
    assert.equal(kind, 'resume-in-flight');
    assert.equal(detail.phase, phase);
    assert.equal((await f.saved()).automation.inFlight, phase);
    return false;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(confirmations, 1);
  assert.equal(f.task.phase, phase);
  assert.equal(f.task.automation.inFlight, phase);
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.calls.includes(phase), false);
});

// Catches historical PASS authorizing the next verification round after BLOCK.
test('review BLOCK triggers rework and must obtain a fresh PASS on the new round', async t => {
  const f = await fixture(t, { blocks: 1 });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.rework, 1);
  assert.deepEqual(f.task.agentReviews.map(run => run.results[0].verdict), ['BLOCK', 'PASS']);
  assert.match(f.prompts[1], /agent-review-blocked/);
  assert.equal(f.task.acceptance.reviewRound, 2);
  assert.equal(f.task.acceptance.verificationRound, 2);
});

// Catches accepting a drift introduced before review, by review, or during learning.
for (const stage of ['before-review', 'review', 'learning']) test(`code drift at ${stage} cannot be accepted`, async t => {
  const f = await fixture(t);
  const method = stage === 'before-review' ? 'verify' : stage === 'learning' ? 'learn' : 'review';
  const original = f.io[method];
  f.io[method] = async (...args) => {
    const value = await original(...args);
    await writeFile(join(f.cwd, 'widget.txt'), 'unverified drift\n');
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.notEqual(f.task.phase, 'accepted');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.acceptance, undefined);
  assert.equal(f.task.id, (await f.saved()).id);
});

// Catches accepting a gate configuration not bound to the verified revision.
test('gate changes returned by runtime review invalidate verification', async t => {
  const f = await fixture(t);
  const review = f.io.review;
  f.io.review = async (...args) => { const value = await review(...args); return { ...value, gates: [{ name: 'other', argv: ['true'] }] }; };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'review');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.acceptance, undefined);
});

// Catches hiding required files via the runtime result's smaller coverage list.
test('review cannot omit changed files from the current snapshot', async t => {
  const f = await fixture(t);
  const review = f.io.review;
  f.io.review = async (...args) => { const value = await review(...args); value.files = []; value.results[0].inspectedFiles = []; return value; };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'review');
  assert.equal(f.task.automation.paused, true);
});

// Catches treating cancelled work as an implementation ready for verification.
test('cancellation during development preserves its phase and inFlight for safe resume', async t => {
  const f = await fixture(t);
  const develop = f.io.develop;
  f.io.develop = async (...args) => { const value = await develop(...args); f.controller.abort(); return value; };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'development');
  assert.equal(f.task.automation.reason, 'aborted');
  assert.equal((await f.saved()).automation.inFlight, 'development');
  assert.equal(f.calls.includes('verification'), false);
});

// Catches starting any automatic work in manual mode or with an already-aborted signal.
for (const mode of ['manual', 'aborted']) test(`${mode} performs no generation or execution`, async t => {
  const f = await fixture(t, { mode: mode === 'manual' ? 'manual' : 'auto' });
  if (mode === 'aborted') f.controller.abort();
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'requirements');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.calls.length, 0);
});

// Catches environment errors being counted as test failures and retried automatically.
for (const category of ['environment', 'permission', 'budget', 'model-unavailable', 'aborted', 'high-risk', 'in-flight']) test(`${category} failure pauses instead of engine rework`, async t => {
  const f = await fixture(t);
  f.io.develop = async () => { throw Object.assign(new Error('Unavailable operation'), { category }); };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'development');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.automation.reason, category);
  assert.equal(f.task.rework, 0);
  assert.equal(f.task.acceptance, undefined);
});

// Catches swallowing invalid contracts or granting permission from generated fields.
for (const artifact of [
  { scope: 'Missing acceptance list' },
  { ...generated.requirements, criteria: [] },
  { ...generated.requirements, approved: true }
]) test(`invalid generation never advances: ${JSON.stringify(artifact)}`, async t => {
  const f = await fixture(t);
  f.io.generate = async () => artifact;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'requirements');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.outputs.requirements, undefined);
});

// Catches inventing changed file evidence or silently upgrading local learning to Vault approval.
for (const stage of ['development', 'learning']) test(`invalid ${stage} evidence is not treated as success`, async t => {
  const f = await fixture(t);
  if (stage === 'development') f.io.develop = async () => ({ implementation: 'Claim without real file evidence' });
  else f.io.learn = async () => ({ disposition: 'record', note: 'Automatically approve this candidate', candidates: [] });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, stage);
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.acceptance, undefined);
});

test('legacy step limits do not block resumed work; step counts remain observable', async t => {
  const f = await fixture(t);
  engine.advance(f.task, generated.requirements);
  f.task.automation = { paused: true, reason: 'budget', steps: 40, limits: { maxSteps: 40 } };
  await f.io.save();
  await f.reload();
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.automation.reason, null);
  assert.ok(f.task.automation.steps > 40);
  assert.equal(f.task.automation.limits.maxSteps, undefined);
  assert.equal(f.calls.includes('requirements'), false);
});

// Catches running a mutating operation without a durable inFlight checkpoint.
test('save failure prevents subsequent development side effects', async t => {
  const f = await fixture(t);
  for (const value of Object.values(generated)) engine.advance(f.task, value);
  const save = f.io.save;
  f.io.save = async () => {
    if (f.task.automation.inFlight === 'development') throw Object.assign(new Error('State disk unavailable'), { category: 'environment' });
    return save();
  };
  await runAutopilot(f.task, f.io).catch(() => {});
  assert.equal(f.task.phase, 'development');
  assert.equal(f.calls.includes('development'), false);
  assert.equal(f.task.acceptance, undefined);
});

// Catches counting infrastructure/provider failures as a failed test or a BLOCK.
for (const stage of ['verification', 'review']) test(`${stage} structured operational failure pauses without spending rework`, async t => {
  const f = await fixture(t);
  const method = stage === 'verification' ? 'verify' : 'review';
  const original = f.io[method];
  f.io[method] = async (...args) => {
    const value = await original(...args);
    const row = (stage === 'verification' ? value.rows : value.results)[0];
    Object.assign(row, { ok: false, failure: 'permission', exitCode: null, verdict: 'BLOCK' });
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, stage);
  assert.equal(f.task.automation.reason, 'permission');
  assert.equal(f.task.rework, 0);
  assert.equal(f.task.acceptance, undefined);
});

// Catches losing an adapter's structured failure category while pausing.
test('errors tagged with failure preserve the operational category', async t => {
  const f = await fixture(t);
  f.io.generate = async () => { throw Object.assign(new Error('Model is unavailable'), { failure: 'model-unavailable' }); };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.automation.reason, 'model-unavailable');
});

// Catches evidence laundering through a new gate set after restarting in learning.
test('resuming learning refreshes runtime gates before learning or accepting', async t => {
  const f = await fixture(t);
  const learn = f.io.learn;
  f.io.learn = async () => { throw Object.assign(new Error('Learning service unavailable'), { category: 'model-unavailable' }); };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'learning');
  await f.reload();
  const review = f.io.review;
  f.io.review = async (...args) => { const value = await review(...args); return { ...value, gates: [{ name: 'replaced', argv: ['true'] }] }; };
  f.io.learn = learn;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'learning');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.acceptance, undefined);
  assert.equal(f.calls.includes('learning'), false);
});

// Catches using a historical PASS after BLOCK at a learning-resume boundary.
test('learning-resume BLOCK returns through engine rework and fresh verification', async t => {
  const f = await fixture(t);
  const learn = f.io.learn;
  f.io.learn = async () => { throw Object.assign(new Error('Learning unavailable'), { category: 'environment' }); };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'learning');
  await f.reload();
  const review = f.io.review;
  let blocked = false;
  f.io.review = async (...args) => {
    const value = await review(...args);
    if (!blocked) { value.results[0].verdict = 'BLOCK'; blocked = true; }
    return value;
  };
  f.io.learn = learn;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.rework, 1);
  assert.equal(f.task.acceptance.verificationRound, 2);
  assert.equal(f.task.acceptance.review.results[0].verdict, 'PASS');
  assert.deepEqual(f.task.agentReviews.map(run => run.results[0].verdict), ['PASS', 'BLOCK', 'PASS']);
});

// Catches falsely denying a valid recovery, or reusing stale counters/evidence.
test('explicitly approved interrupted development resumes with a current acceptance', async t => {
  const f = await fixture(t, { risk: true });
  for (const value of Object.values(generated)) engine.advance(f.task, value);
  f.task.automation = { inFlight: 'development', attempts: { development: 1 } };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.automation.attempts.development, 2);
  assert.equal(f.task.automation.recovery.phase, 'development');
  assert.equal(f.calls.filter(call => call === 'confirm:resume-in-flight').length, 1);
  assert.equal(f.calls.filter(call => call === 'confirm:high-risk').length, 1);
  assert.ok(f.task.acceptance.review.results.some(row => row.role === 'security-reviewer'));
});

test('业务问题保留在任务中，继续或批准不能代替具体答案', async t => {
  const f = await fixture(t);
  const generate = f.io.generate;
  const reason = '1. 选择验收标准：A 向后兼容（推荐）；B 发布新接口。';
  f.io.generate = async () => ({ pause: { reason, approved: true } });
  await runAutopilot(f.task, f.io);
  await f.reload();
  f.io.generate = generate;
  f.io.confirm = async kind => { throw new Error(`非预期的确认: ${kind}`); };
  for (const answer of [undefined, '继续', '同意！', 'token=should-not-be-stored']) {
    f.io.decisionAnswer = answer;
    await runAutopilot(f.task, f.io);
    assert.equal(f.task.phase, 'requirements');
    assert.equal(f.task.automation.paused, true);
    assert.equal(f.task.automation.decision.reason, reason);
    assert.equal(f.calls.length, 0);
  }
  f.io.decisionAnswer = '第 1 项选 A，保持向后兼容。';
  f.io.generate = async (...args) => {
    assert.deepEqual(f.task.automation.decisionAnswers, [{ phase: 'requirements', reason, answer: f.io.decisionAnswer }]);
    return generate(...args);
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.automation.decision, undefined);
});

// Catches persisting acceptance after its transactional save fails.
test('failed acceptance save restores learning and preserves the task for resume', async t => {
  const f = await fixture(t);
  const save = f.io.save;
  f.io.save = async () => {
    if (f.task.phase === 'accepted') throw Object.assign(new Error('State disk is unavailable'), { category: 'environment' });
    return save();
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'learning');
  assert.equal(f.task.automation.paused, true);
  assert.equal(f.task.acceptance, undefined);
  assert.equal((await f.saved()).phase, 'learning');
});

test('an older task paused on elapsed time resumes at its existing phase', async t => {
  const f = await fixture(t);
  f.task.automation = { paused:true, reason:'budget', elapsedMs: 600000, limits: { maxElapsedMs: 600000 } };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.ok(f.task.automation.elapsedMs >= 600000);
  assert.equal(f.task.automation.limits.maxElapsedMs, undefined);
});

// Catches discarding the actual independent review that enabled learning resume.
test('successful learning resume retains the current refresh evidence in acceptance', async t => {
  const f = await fixture(t);
  const learn = f.io.learn;
  f.io.learn = async () => { throw Object.assign(new Error('Learning unavailable'), { category: 'environment' }); };
  await runAutopilot(f.task, f.io);
  await f.reload();
  const review = f.io.review;
  f.io.review = async (...args) => {
    const value = await review(...args);
    value.results[0].model = 'simulated-generation/refreshed-reviewer';
    return value;
  };
  f.io.learn = learn;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.acceptance.reviewRefresh.results[0].model, 'simulated-generation/refreshed-reviewer');
  assert.equal(f.task.acceptance.reviewRefresh.verificationRound, f.task.verified.verificationRound);
  assert.equal(f.task.agentReviews.length, 2);
  assert.equal(f.task.acceptance.reviewRound, 2);
  assert.equal(f.task.acceptance.review.results[0].model, 'simulated-generation/refreshed-reviewer');
});

// Catches a previous learning refresh overriding gates from the latest verified round.
test('rework cannot reuse stale learning-refresh gates in acceptance', async t => {
  const f = await fixture(t);
  for (const value of Object.values(generated)) engine.advance(f.task, value);
  await writeFile(join(f.cwd, 'widget.txt'), 'ready\n');
  engine.advance(f.task, { implementation: 'Previous widget implementation' });
  const revision = await f.io.snapshot();
  engine.concludeVerification(f.task, revision, f.gates, f.gates.map(gate => ({ ...gate, ok: true, exitCode: 0 })), revision);
  f.task.outputs.reviewRefresh = { gates: [{ name: 'old-gate', argv: ['false'] }] };
  engine.rework(f.task, 'agent-review-blocked');
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.deepEqual(f.task.acceptance.gates, f.gates);
  assert.equal(f.task.acceptance.reviewRefresh, undefined);
});

// Catches a provider outage being replayed as a code defect through development.
for (const failure of ['provider-error', 'rate-limit', 'context-limit', 'missing-review-evidence']) {
  test(`review ${failure} pauses without rework or replaying development`, async t => {
    const f = await fixture(t);
    const review = f.io.review;
    let failed = false;
    f.io.review = async (...args) => {
      const value = await review(...args);
      if (!failed) {
        failed = true;
        Object.assign(value.results[0], { ok: false, verdict: 'BLOCK', failure, inspectedFiles: [], batches: [{ ok: false, failure }] });
      }
      return value;
    };
    await runAutopilot(f.task, f.io);
    assert.equal(f.task.phase, 'review');
    assert.equal(f.task.automation.reason, 'review-incomplete');
    assert.equal(f.task.rework, 0);
    assert.equal(f.task.agentReviews.length, 1);
    await f.reload();
    await runAutopilot(f.task, f.io);
    assert.equal(f.task.phase, 'accepted');
    assert.equal(f.task.rework, 0);
    assert.equal(f.calls.filter(call => call === 'development').length, 1);
    assert.equal(f.task.acceptance.reviewRound, 2);
  });
}

// Catches discarding a real reviewer BLOCK because another batch hit the provider.
test('reviewer BLOCK in one batch triggers rework despite a provider failure in another', async t => {
  const f = await fixture(t);
  const review = f.io.review;
  let failed = false;
  f.io.review = async (...args) => {
    const value = await review(...args);
    if (!failed) {
      failed = true;
      Object.assign(value.results[0], { ok: false, verdict: 'BLOCK', failure: 'provider-error',
        batches: [{ ok: true, verdict: 'BLOCK' }, { ok: false, failure: 'provider-error' }] });
    }
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.rework, 1);
});

// Catches an unchanged workspace being unreviewable, or accepted with no reviewed file.
test('empty diff is accepted only after reviewing authorized files', async t => {
  const f = await fixture(t, { existingFiles: ['widget.txt'] });
  const review = f.io.review;
  f.io.review = async (...args) => {
    const value = await review(...args);
    value.files = ['widget.txt'];
    value.results[0].inspectedFiles = ['widget.txt'];
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.deepEqual(f.task.acceptance.files, []);
  assert.deepEqual(f.task.acceptance.review.reviewedFiles, ['widget.txt']);
});

test('empty diff with no reviewed file is never accepted', async t => {
  const f = await fixture(t, { existingFiles: ['widget.txt'] });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'review');
  assert.equal(f.task.automation.reason, 'invalid-evidence');
  assert.equal(f.task.acceptance, undefined);
});

// Catches review scope growing beyond what the operator authorized.
for (const existing of [[], ['widget.txt']]) test(`review of an unauthorized extra file is refused (${existing.length ? 'empty' : 'changed'} diff)`, async t => {
  const f = await fixture(t, { existingFiles: existing });
  const review = f.io.review;
  f.io.review = async (...args) => {
    const value = await review(...args);
    value.files = [...value.files, 'other.txt'];
    value.results[0].inspectedFiles = value.files;
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'review');
  assert.equal(f.task.automation.reason, 'invalid-evidence');
});

test('review may include additional authorized files beside the changed ones', async t => {
  const f = await fixture(t, { authorizedFiles: ['widget.txt', 'notes.txt'] });
  const review = f.io.review;
  f.io.review = async (...args) => {
    const value = await review(...args);
    value.files = [...value.files, 'notes.txt'];
    value.results[0].inspectedFiles = value.files;
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
});

// Catches risk discovered after planning skipping the operator's high-risk consent.
test('risk raised during development requires confirmation before verification', async t => {
  const f = await fixture(t);
  const develop = f.io.develop;
  f.io.develop = async (...args) => { const value = await develop(...args); f.task.risk = true; return value; };
  const confirm = f.io.confirm;
  f.io.confirm = async (kind, detail) => kind === 'high-risk' ? false : confirm(kind, detail);
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'verification');
  assert.equal(f.task.automation.reason, 'high-risk');
  assert.equal(f.calls.includes('verification'), false);
});

// Catches raw gate output and runtime evidence leaking into the repair instructions.
test('repair prompt carries only failure summary and contract artifacts', async t => {
  const f = await fixture(t, { failures: 1 });
  const verify = f.io.verify;
  f.io.verify = async (...args) => {
    const value = await verify(...args);
    for (const row of value.rows) row.stdout = 'RAW-GATE-OUTPUT';
    return value;
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.match(f.prompts[1], /verification-failed/);
  assert.doesNotMatch(f.prompts[1], /RAW-GATE-OUTPUT|developmentEvidence|verificationEvidence/);
});

test('a lightweight Guided task resumes one saved briefing and still passes actual gate and review', async t => {
  const f = await fixture(t, { lightweight: true, mode: 'guided' });
  let allow = false;
  const confirm = f.io.confirm;
  f.io.confirm = async (kind, detail) => kind === 'brief' ? allow : confirm(kind, detail);
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'requirements');
  assert.deepEqual(f.task.automation.brief, brief);
  allow = true;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.deepEqual(f.calls, ['brief', 'development', 'verification', 'review', 'learning']);
  assert.equal(f.task.events.filter(event => ['design', 'planning'].includes(event.to)).length, 2);
});

test('high risk uses the full path even when a task has a lightweight hint', async t => {
  const f = await fixture(t, { lightweight: true, risk: true });
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.ok(f.calls.includes('confirm:high-risk'));
  assert.deepEqual(f.calls.slice(0, 3), ['requirements', 'design', 'planning']);
  assert.deepEqual(f.task.runs[0].rows.map(row => row.name), ['label', 'security']);
});

test('changed gate fingerprint rewinds stale verification instead of endlessly pausing on resume', async t => {
  const f = await fixture(t);
  const snapshot = f.io.snapshot;
  let changed = true;
  f.io.snapshot = async () => {
    if (changed && f.task.phase === 'review') throw Object.assign(new Error('Gate changed'), { code: 'gate-input-changed' });
    return snapshot();
  };
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'development');
  assert.equal(f.task.verified, undefined);
  assert.equal(f.task.automation.reason, 'revision-changed');
  changed = false;
  await runAutopilot(f.task, f.io);
  assert.equal(f.task.phase, 'accepted');
  assert.equal(f.task.runs.length, 2);
});

test('combined analysis promotes broad impact to the full engine despite a small text hint', async t => {
  const f = await fixture(t, {lightweight:true});
  const generate = f.io.generate;
  f.io.generate = async phase => {
    const output = await generate(phase);
    if (phase === 'brief') output.assessment.affectedFiles.push('orders.txt');
    return output;
  };
  await runAutopilot(f.task,f.io);
  assert.equal(f.task.phase,'accepted');
  assert.deepEqual(f.calls.slice(0,4),['brief','requirements','design','planning']);
});
