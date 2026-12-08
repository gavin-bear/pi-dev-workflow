import * as engine from './engine.mjs';
import { safeNote, validProjectFile } from './core.mjs';
import { failureEvidence } from './autopilot-runtime.mjs';
import { digest } from './revision.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const files = value => Array.isArray(value) && value.every(validProjectFile);
const fault = (category, message) => Object.assign(new Error(message), { category });
const requireEvidence = (condition, message) => {
  if (!condition) throw fault('invalid-evidence', message);
};
const safeMessage = value => typeof value === 'string' && safeNote(value) ? value : 'Operation needs operator attention';
export function validDecisionAnswer(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return Boolean(text && safeNote(text.padEnd(3)) &&
    !/^(?:(?:请)?继续(?:执行|任务)?|确认|同意|批准|好的?|ok|yes|continue)[。！!\s]*$/iu.test(text));
}

// Validation stays in engine, including jobs, sanitization and optional fields.
// Adapter-only evidence (changedFiles/candidates) is never forwarded to advance.
function contractEvidence(task, value, revision, extra = []) {
  requireEvidence(object(value), 'Expected a structured phase artifact');
  const contract = engine.phaseContract(task.phase);
  requireEvidence(!!contract, 'This phase cannot receive an artifact');
  const allowed = new Set([...Object.keys(contract.required), ...Object.keys(contract.optional ?? {})]);
  requireEvidence(Object.keys(value).every(key => allowed.has(key) || extra.includes(key)), 'Unexpected phase artifact fields');
  const evidence = Object.fromEntries(Object.entries(value).filter(([key]) => allowed.has(key)));
  try { engine.advance(structuredClone(task), evidence, revision); }
  catch (error) { throw fault('invalid-evidence', safeMessage(error.message)); }
  return evidence;
}

function failureCategory(error) {
  if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return 'aborted';
  if (['EACCES', 'EPERM'].includes(error?.code)) return 'permission';
  const categories = ['environment', 'permission', 'budget', 'model-unavailable', 'aborted', 'high-risk', 'in-flight',
    'invalid-evidence', 'revision-changed', 'review-incomplete', 'model-pause', 'no-progress'];
  return [error?.category, error?.kind, error?.code, error?.failure].find(value => categories.includes(value)) ?? 'environment';
}

function operationalFailure(value) {
  const categories = ['environment', 'permission', 'budget', 'model-unavailable', 'aborted'];
  for (const entry of [value, ...(Array.isArray(value?.rows) ? value.rows : []),
    ...(Array.isArray(value?.results) ? value.results : [])]) {
    const category = [entry?.category, entry?.failure].find(item => categories.includes(item));
    if (category) throw fault(category, 'The runtime reported an operational failure');
  }
}

/**
 * Drive and return the same task, or pause it without changing its engine phase.
 * io.save() durably stores task; io.snapshot() returns the real current revision.
 * generate(phase, task), develop(task), verify(task), review(task, revision),
 * learn(task), confirm(kind, detail), status(task), signal are supplied by runtime.
 * Runtime owns SDK/tools, permissions, actual Git/gates, reviewer independence,
 * cancellation of ongoing operations and the project-state lock. No shell or
 * Vault writes are performed here. Reinvoke with the persisted task to resume.
 * Tagged adapter errors use category (or kind/code). Persistence failures reject.
 * io.decisionAnswer is user text for the decision already saved on the task.
 * Confirmation kinds: requirements, planning, high-risk, resume-in-flight.
 */
export async function runAutopilot(task, io) {
  if (engine.terminal(task.phase)) return task;
  const mode = task.options?.runMode ?? 'manual';
  const automation = task.automation ??= {};
  automation.startedAt ??= new Date().toISOString();
  automation.elapsedMs ??= 0;
  automation.steps ??= 0;
  automation.attempts ??= {};
  automation.limits ??= {};
  delete automation.limits.maxSteps;
  automation.inFlight ??= null;
  automation.paused = false;
  automation.reason = null;
  delete automation.detail;
  if (['auto', 'guided'].includes(mode)) task.requireAgentReview = true;
  let tick = Date.now();
  const clock = () => {
    const now = Date.now();
    automation.elapsedMs += Math.max(0, now - tick);
    tick = now;
  };
  const save = async () => { clock(); await io.save(); };
  const check = () => {
    if (io.signal?.aborted) throw fault('aborted', 'The operation was cancelled');
    clock();
    if (automation.limits.maxElapsedMs != null && automation.elapsedMs >= automation.limits.maxElapsedMs) {
      throw fault('budget', 'The elapsed execution budget is exhausted');
    }
  };
  const pause = async (reason, detail) => {
    automation.paused = true;
    automation.reason = reason;
    automation.detail = safeMessage(detail);
    await save();
  };
  const confirm = async (kind, detail) => {
    check();
    await save();
    check();
    const approved = typeof io.confirm === 'function' && await io.confirm(kind, detail) === true;
    check();
    return approved;
  };
  const checkRetryGuard = async () => {
    const repeated = automation.retryGuard;
    if (repeated?.phase !== task.phase || repeated.count < 3 || automation.pending || typeof io.generationIdentity !== 'function') return;
    if (await io.generationIdentity() === repeated.input) throw fault('no-progress', repeatedGenerationMessage);
    delete automation.retryGuard;
  };
  let attemptedGeneration, attemptedArtifact;
  const repeatedGenerationMessage = '同一阶段在输入未变化时连续三次返回同一暂停原因或无效产物。请更新项目输入或模型后再试。';
  const invoke = async (phase, action) => {
    check();
    attemptedGeneration = ['brief', 'requirements', 'design', 'planning'].includes(phase) ? task.phase : undefined;
    attemptedArtifact = undefined;
    automation.inFlight = phase;
    automation.attempts[phase] = (automation.attempts[phase] ?? 0) + 1;
    await save();
    check();
    io.phaseStarted?.(phase);
    const result = await action();
    if (attemptedGeneration && result !== undefined && !Object.hasOwn(result ?? {}, 'pause')) attemptedArtifact = digest(result);
    check();
    operationalFailure(result);
    if (object(result) && Object.hasOwn(result, 'pause')) {
      const reason = typeof result.pause?.reason === 'string' ? result.pause.reason.trim() : '';
      requireEvidence(safeNote(reason), '模型未提供可展示的具体业务问题');
      automation.decision = { phase: task.phase, reason };
      throw fault('model-pause', reason);
    }
    io.phaseCompleted?.(phase);
    return result;
  };
  const complete = async () => {
    automation.inFlight = null;
    if (automation.retryGuard?.phase !== task.phase) delete automation.retryGuard;
    await save();
  };
  const snapshot = async () => {
    check();
    const revision = await io.snapshot();
    check();
    requireEvidence(object(revision) && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(revision.commit) &&
      /^[0-9a-f]{64}$/.test(revision.diffHash) && files(revision.files), 'Invalid runtime revision snapshot');
    return revision;
  };
  const verifiedSnapshot = async () => {
    let revision;
    try { revision = await snapshot(); }
    catch (error) {
      if (error.code !== 'gate-input-changed') throw error;
      engine.rework(task, 'verification-stale');
      throw fault('revision-changed', error.message);
    }
    if (!engine.sameRevision(task.verified, revision) || task.verified.criteriaHash !== engine.criteriaSignature(task)) {
      throw fault('revision-changed', 'Current code or criteria differ from the verified version');
    }
    return revision;
  };
  const reviewShape = (value, revision) => {
    requireEvidence(object(value) && Array.isArray(value.results) && value.results.every(object) &&
      Array.isArray(value.gates) && files(value.files) && value.files.length > 0, 'Invalid runtime review evidence');
    const authorized = task.authorization?.files ?? [];
    requireEvidence(revision.files.every(file => value.files.includes(file)) &&
      value.files.every(file => revision.files.includes(file) || authorized.includes(file)),
    'Review must cover the current snapshot files within the authorized scope');
  };
  // Every actual review becomes the latest bound record, so an earlier PASS never outlives it.
  const recordReview = (value, revision) => {
    const phase = task.phase;
    if (task.verified.gates !== engine.gateSignature(value.gates)) throw fault('review-incomplete', 'Current gates no longer match the verified version');
    engine.recordReview(task, value.results, revision, value.gates, value.files);
    task.outputs.reviewEvidence = structuredClone(value);
    if (task.phase !== phase) return false;
    if (!engine.currentReviewPassed(task, revision, value.gates)) throw fault('review-incomplete', 'Current independent review is incomplete');
    return true;
  };
  const repairPrompt = () => 'Repair the failed acceptance checks using the actual prior evidence. Do not bypass gates or review.\n' +
    JSON.stringify({ task: task.options.taskText, reason: task.events.at(-1)?.reason, outputs: engine.phaseArtifacts(task),
      failedGates: (task.runs.at(-1)?.rows ?? []).filter(row => !row.ok).map(failureEvidence),
      findings: (task.agentReviews?.at(-1)?.results ?? []).flatMap(row => (row.findings ?? []).map(
        ({ severity, path, message, evidence }) => ({ role: row.role, severity, path, message, evidence }))) });

  try {
    await save();
    check();
    if (mode === 'manual') await pause('manual', 'Continue this task through manual phase commands');
    else if (!['auto', 'guided'].includes(mode)) await pause('invalid-evidence', 'Unknown execution mode');
    else {
      requireEvidence(automation.limits.maxElapsedMs == null || (Number.isFinite(automation.limits.maxElapsedMs) && automation.limits.maxElapsedMs > 0),
        'Invalid automation limits');
      if (automation.decision) {
        if (!validDecisionAnswer(io.decisionAnswer)) await pause('model-pause', automation.decision.reason);
        else {
          (automation.decisionAnswers ??= []).push({ ...automation.decision, answer: io.decisionAnswer.trim() });
          delete automation.decision;
          await save();
        }
      }
      if (!automation.paused) await checkRetryGuard();
      if (!automation.paused && ['development', 'verification'].includes(automation.inFlight)) {
        const phase = automation.inFlight;
        if (!await confirm('resume-in-flight', { taskId: task.id, phase, attempts: automation.attempts[phase] ?? 0 })) {
          await pause('resume-in-flight', 'Confirm the interrupted operation before attempting it again');
        } else {
          automation.recovery = { phase, confirmedAt: new Date().toISOString() };
          await complete();
        }
      }
      // A runtime gate refresh is necessary when resuming directly in learning;
      // there is no review invocation earlier in this execution to recheck gates.
      let reviewFresh = false;
      while (!automation.paused && !engine.terminal(task.phase)) {
        check();
        if (task.phase === 'blocked') { await pause('blocked', 'The engine rework limit has been reached'); break; }
        automation.steps++;
        const phase = task.phase;
        // Risk can be raised by requirements or by actual changes, so consent is checked at every later phase.
        if (task.risk && !automation.highRiskConfirmed && ['development', 'verification', 'review', 'learning'].includes(phase)) {
          if (!await confirm('high-risk', { taskId: task.id, phase, requirements: task.outputs.requirements,
            planning: task.outputs.planning, riskEvidence: task.riskEvidence, proposal: automation.pendingHighRiskWrite })) {
            await pause('high-risk', 'High-risk work requires explicit operator confirmation');
            break;
          }
          automation.highRiskConfirmed = { phase, confirmedAt: new Date().toISOString(),
            ...(automation.pendingHighRiskWrite ? { proposal: automation.pendingHighRiskWrite } : {}) };
          delete automation.pendingHighRiskWrite;
          await save();
        }
        if (phase === 'requirements' && task.lightweight && !task.risk && !automation.pending?.evidence && !io.separateBriefing) {
          const phases = ['requirements', 'design', 'planning'];
          const combined = automation.brief ?? await invoke('brief', () => io.generate('brief', task));
          requireEvidence(object(combined) && Object.keys(combined).every(key => phases.includes(key) || key === 'assessment') &&
            phases.every(name => object(combined[name])), 'Expected three structured briefing artifacts');
          const candidate = structuredClone(task);
          const evidence = phases.map(name => {
            const value = contractEvidence(candidate, combined[name]);
            engine.advance(candidate, value);
            return value;
          });
          const assessment = combined.assessment;
          const complex = !assessment || assessment.complexity !== 'small' || assessment.escalate !== false ||
            !files(assessment.affectedFiles) || assessment.affectedFiles.length !== 1 ||
            !Array.isArray(assessment.dependencies) || assessment.dependencies.length > 0 || combined.planning.steps.length > 3;
          if (complex || candidate.risk || combined.planning.jobs?.length) {
            task.risk ||= candidate.risk;
            task.lightweight = false;
            delete automation.brief;
            await complete();
            continue;
          }
          automation.brief = combined;
          await complete();
          if (mode === 'guided' && !await confirm('brief', combined)) {
            await pause('requirements', 'The combined plan is saved and awaits confirmation');
            break;
          }
          for (const artifact of evidence) engine.advance(task, artifact);
          delete automation.brief;
          await complete();
        } else if (['requirements', 'design', 'planning'].includes(phase)) {
          let evidence;
          if (automation.pending?.phase === phase) evidence = contractEvidence(task, automation.pending.evidence);
          else {
            const value = await invoke(phase, () => io.generate(phase, task));
            evidence = contractEvidence(task, value);
            automation.pending = { phase, evidence };
            await complete();
          }
          if (mode === 'guided' && ['requirements', 'planning'].includes(phase) && !await confirm(phase, evidence)) {
            await pause(phase, 'The generated artifact is saved and awaiting confirmation');
            break;
          }
          check();
          engine.advance(task, evidence);
          delete automation.pending;
          await complete();
        } else if (phase === 'development') {
          if (task.outputs.requirements?.browserGate && io.gates) engine.gateRequirements(task,io.gates);

          await io.prepareDevelopment?.();
          check();
          if (task.rework) automation.repairPrompt = repairPrompt();
          task.workRuns = (task.workRuns ?? 0) + 1;
          const value = await invoke(phase, () => io.develop(task));
          if (value?.replanRequested === true && task.reassessment && !task.replan) {
            await complete();
            continue;
          }
          requireEvidence(object(value) && files(value.changedFiles), 'Development must report actual changedFiles');
          // Runtime may attach revision and tool evidence; only implementation goes to engine.
          const evidence = contractEvidence(task, { implementation: value.implementation });
          task.outputs.developmentEvidence = structuredClone(value);
          engine.advance(task, evidence);
          await complete();
        } else if (phase === 'verification') {
          const value = await invoke(phase, () => io.verify(task));
          requireEvidence(object(value) && object(value.before) && object(value.after) && Array.isArray(value.gates) &&
            Array.isArray(value.rows) && value.rows.every(object), 'Invalid runtime verification evidence');
          engine.concludeVerification(task, value.before, value.gates, value.rows, value.after);
          task.outputs.verificationEvidence = structuredClone(value);
          delete task.outputs.reviewRefresh;
          reviewFresh = false;
          await complete();
        } else if (phase === 'review') {
          const revision = await verifiedSnapshot();
          const value = await invoke(phase, () => io.review(task, revision));
          reviewShape(value, revision);
          await verifiedSnapshot();
          if (recordReview(value, revision)) {
            engine.advance(task, { reviewer: 'Independent agent reviewers',
              evidence: `Current verification round ${task.verified.verificationRound}, review round ${task.agentReviews.at(-1).reviewRound} passed`, accept: true }, revision);
            reviewFresh = true;
          }
          await complete();
        } else if (phase === 'learning') {
          let revision = await verifiedSnapshot();
          if (!reviewFresh) {
            const value = await invoke('review', () => io.review(task, revision));
            reviewShape(value, revision);
            revision = await verifiedSnapshot();
            if (!recordReview(value, revision)) { await complete(); continue; }
            task.outputs.reviewRefresh = { ...structuredClone(value), taskId: task.id,
              commit: revision.commit, diffHash: revision.diffHash, verificationRound: task.verified.verificationRound,
              reviewRound: task.agentReviews.at(-1).reviewRound, time: new Date().toISOString() };
            reviewFresh = true;
            await complete();
          }
          if (!engine.currentReviewPassed(task, revision)) throw fault('review-incomplete', 'A current independent review is required for learning');
          const value = await invoke(phase, () => io.learn(task));
          requireEvidence(object(value) && value.disposition === 'defer' && Array.isArray(value.candidates), 'Automatic learning may only save local deferred candidates');
          const evidence = contractEvidence(task, value, revision, ['candidates']);
          task.learningArtifacts = { taskId: task.id, source: 'io.learn', disposition: 'defer', note: evidence.note,
            candidates: structuredClone(value.candidates), approved: false, commit: revision.commit, diffHash: revision.diffHash,
            verificationRound: task.verified.verificationRound, reviewRound: task.agentReviews.at(-1).reviewRound,
            time: new Date().toISOString() };
          // Persist learning candidates before the final snapshot and acceptance.
          await complete();
          revision = await verifiedSnapshot();
          if (!engine.currentReviewPassed(task, revision)) throw fault('review-incomplete', 'Review no longer covers the acceptance revision');
          check();
          const beforeAcceptance = structuredClone(task);
          task.acceptance = engine.acceptanceRecord(task,revision,task.outputs.reviewEvidence?.gates,task.learningArtifacts);
          engine.advance(task, evidence, revision);
          try { await complete(); }
          catch (error) {
            // Roll back the complete in-memory transaction if acceptance was not
            // durably saved. Engine remains the only phase transition authority.
            delete task.acceptance;
            Object.assign(task, beforeAcceptance, { automation });
            throw error;
          }
        } else throw fault('invalid-evidence', 'Unsupported engine phase');
      }
    }
  } catch (error) {
    // Keep uncertain development/verification checkpoints for explicit recovery.
    if (!['development', 'verification'].includes(automation.inFlight)) automation.inFlight = null;
    let reason = io.signal?.aborted ? 'aborted' : failureCategory(error);
    let detail = error?.message;
    if (attemptedGeneration === task.phase && ['model-pause', 'invalid-evidence'].includes(reason) && typeof io.generationIdentity === 'function') {
      const input = await io.generationIdentity().catch(() => undefined);
      if (input) {
        const previous = automation.retryGuard;
        const failure = safeMessage(detail);
        const artifact = attemptedArtifact ?? error?.artifactHash;
        const same = previous?.input === input && previous.phase === task.phase && previous.reason === reason &&
          previous.failure === failure && previous.artifact === artifact;
        const count = same ? previous.count + 1 : 1;
        automation.retryGuard = { phase: task.phase, input, reason, failure, artifact, count };
        if (count >= 3) { reason = 'no-progress'; detail = repeatedGenerationMessage; }
      }
    }
    await pause(reason, detail);
  }
  await save();
  // Presentation is not an execution or evidence authority.
  if (typeof io.status === 'function') await io.status(task);
  return task;
}
