import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeNote } from './core.mjs';
import { validateJobs } from './swarm.mjs';

export const terminal = phase => ['accepted', 'abandoned'].includes(phase);

const contracts = {
  requirements: { required: { scope: 'text', criteria: 'list' }, optional: { risk: ['high', 'normal'], browserGate:'text' }, next: 'design' },
  design: { required: { design: 'text', rollback: 'text' }, next: 'planning' },
  planning: { required: { steps: 'list' }, optional: { jobs: 'jobs' }, next: 'development' },
  development: { required: { implementation: 'text' }, next: 'verification' },
  review: { required: { reviewer: 'text', evidence: 'text', accept: 'boolean' }, next: 'learning' },
  learning: { required: { disposition: ['record', 'defer'], note: 'text' }, next: 'accepted' }
};

export function phaseContract(phase) {
  return contracts[phase];
}

function transition(task, next, reason) {
  task.events.push({ from: task.phase, to: next, reason, time: new Date().toISOString() });
  task.phase = next;
}

export function createTask(options, route, baseline) {
  if (!safeNote(options.taskText)) throw new Error('请使用 3 到 1600 字的已脱敏任务说明');
  return {
    schema: 1,
    id: randomUUID(),
    phase: 'requirements',
    baseline,
    kind: route.kind,
    risk: route.risk,
    ...(route.lightweight ? { lightweight: true } : {}),
    options,
    outputs: {},
    rework: 0,
    workRuns: 0,
    runs: [],
    events: [{ from: null, to: 'requirements', reason: 'created', time: new Date().toISOString() }]
  };
}

const valueMatches = (value, rule) => {
  if (Array.isArray(rule)) return rule.includes(value);
  if (rule === 'jobs') {
    try { return !!validateJobs(value, safeNote); }
    catch { return false; }
  }
  if (rule === 'boolean') return typeof value === 'boolean';
  const isText = item => typeof item === 'string' && safeNote(item.trim());
  if (rule === 'list') return Array.isArray(value) && value.length > 0 && value.length <= 10 && value.every(isText);
  return isText(value);
};

export function advance(task, evidence, revision) {
  const phase = task.phase;
  const contract = phaseContract(phase);
  if (!contract || !evidence || typeof evidence !== 'object' || Array.isArray(evidence)) throw new Error('当前阶段没有可接收的产物');
  const { required, optional = {}, next } = contract;
  if (!Object.entries(required).every(([key, rule]) => valueMatches(evidence[key], rule)) ||
    !Object.keys(evidence).every(key => Object.hasOwn(required, key) || (Object.hasOwn(optional, key) && valueMatches(evidence[key], optional[key])))) {
    throw new Error('阶段产物的字段、格式或脱敏条件不符合要求');
  }
  if (['review', 'learning'].includes(phase) && (!task.verified || !sameRevision(task.verified, revision) ||
    task.verified.criteriaHash !== criteriaSignature(task))) {
    throw new Error('当前代码版本或验收标准与已验证的版本不一致');
  }
  if (['review', 'learning'].includes(phase) && (phase !== 'review' || evidence.accept) &&
    (task.requireAgentReview || task.risk || task.agentReviews?.length) && !currentReviewPassed(task, revision)) {
    throw new Error('项目要求当前验证版本的完整独立审查，高风险还须安全审查');
  }
  task.outputs[phase] = evidence;
  if (phase === 'requirements') task.risk ||= evidence.risk === 'high';
  if (phase === 'review' && !evidence.accept) return rework(task, 'review-rejected');
  transition(task, next, 'operator-evidence');
}

export function gateRequirements(task, gates) {
  if (!gates.length) throw new Error('缺少必需质量门禁');
  const pinned=task.requiredBrowserGate;
  if (task.options?.requiredBrowser || pinned) {
    const matching=pinned && gates.filter(gate=>gate.name===pinned.name);
    if (matching?.length!==1 || gateSignature(matching)!==gateSignature([pinned])) {
      throw new Error('缺少该任务批准的浏览器候选门禁及固定版本');
    }
  }
  for (const required of task.requiredProjectBrowserGates ?? []) {
    const matching=gates.filter(gate=>gate.name===required.name);
    if (matching.length!==1 || gateSignature(matching)!==gateSignature([required])) {
      throw new Error('必要项目浏览器门禁缺失或已变化，请恢复原合同');
    }
  }
  const browserGate=task.outputs?.requirements?.browserGate;
  if (browserGate && gates.filter(gate=>gate.name===browserGate).length!==1) throw new Error('缺少需求指定的唯一浏览器行为门禁');
  if (task.risk && (!gates.some(gate => gate.tier === 'security') ||
    !gates.some(gate => (gate.tier ?? 'standard') === 'standard'))) {
    throw new Error('高风险任务需要常规门禁和 security 门禁');
  }
}

export const gateSignature = gates => createHash('sha256').update(JSON.stringify(gates.map(
  ({ name, argv, tier, capability }) => [name, argv, tier ?? 'standard', ...(capability?[capability]:[])]
))).digest('hex');

export function rework(task, reason) {
  if (!['verification', 'review', 'learning'].includes(task.phase)) throw new Error('当前阶段不能回到开发');
  task.rework++;
  delete task.verified;
  delete task.learningCandidate;
  transition(task, task.rework <= 2 ? 'development' : 'blocked', reason);
}

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const revisionOf = revision => typeof revision === 'string' ? { commit: revision, diffHash: hash(revision) } : revision;
export const sameRevision = (left, right) => !!left && !!right &&
  revisionOf(left).commit === revisionOf(right).commit && revisionOf(left).diffHash === revisionOf(right).diffHash;
export const criteriaSignature = task => hash(task.outputs.requirements);

export function concludeVerification(task, revision, gates, rows, after) {
  if (task.phase !== 'verification') throw new Error('当前阶段不能提交门禁记录');
  gateRequirements(task, gates);
  const complete = rows.length === gates.length && rows.every((row, index) =>
    row.ok === true && row.exitCode === 0 && row.name === gates[index].name &&
    JSON.stringify(row.argv) === JSON.stringify(gates[index].argv));
  const version = revisionOf(revision);
  const validCommit = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(version?.commit) &&
    /^[0-9a-f]{64}$/.test(version?.diffHash) && sameRevision(version, after);
  task.verificationRound = (task.verificationRound ?? 0) + 1;
  task.runs.push({ taskId: task.id, commit: version?.commit, diffHash: version?.diffHash,
    verificationRound: task.verificationRound, after: revisionOf(after) ?? null, rows, time: new Date().toISOString() });
  if (!complete || !validCommit) return rework(task, complete ? 'git-version-changed' : 'verification-failed');
  task.verified = { commit: version.commit, diffHash: version.diffHash, gates: gateSignature(gates),
    verificationRound: task.verificationRound, criteriaHash: criteriaSignature(task),
    ...(rows[0]?.executionSignature ? { executionSignature: rows[0].executionSignature } : {}) };
  transition(task, 'review', 'verified');
}

const reviewOutages = ['provider-error', 'rate-limit', 'context-limit', 'missing-review-evidence'];
// A BLOCK synthesized only because the reviewer could not run is not a code finding.
export const confirmedBlock = row => row.verdict === 'BLOCK' && (row.ok === true ||
  !reviewOutages.includes(row.failure) || (row.batches ?? []).some(batch => batch.verdict === 'BLOCK'));

export const phaseArtifacts = task => Object.fromEntries(
  ['requirements', 'design', 'planning', 'development'].filter(phase => task.outputs[phase]).map(phase => [phase, task.outputs[phase]]));

export function recordReview(task, results, revision, gates, files, { mode = 'chain', human = false } = {}) {
  if (!['review', 'learning'].includes(task.phase) || !sameRevision(task.verified, revision) || task.verified.gates !== gateSignature(gates)) {
    throw new Error('审查不对应当前已验证版本');
  }
  task.agentReviews ??= [];
  const run = {
    taskId: task.id, commit: task.verified.commit, diffHash: task.verified.diffHash,
    gateSignature: task.verified.gates, verificationRound: task.verified.verificationRound,
    reviewRound: task.agentReviews.length + 1, criteriaHash: criteriaSignature(task),
    reviewerModel: results.map(row => row.model ?? (human ? 'human' : 'unknown')),
    reviewedFiles: [...new Set(files)], mode, human, results, time: new Date().toISOString()
  };
  task.agentReviews.push(run);
  if (results.some(confirmedBlock)) rework(task, 'agent-review-blocked');
  return run;
}

export function currentReviewPassed(task, revision, gates) {
  const run = task.agentReviews?.at(-1);
  if (!run || !task.verified || !sameRevision(task.verified, revision) || !sameRevision(run, revision) ||
    run.taskId !== task.id || run.gateSignature !== task.verified.gates ||
    (gates && run.gateSignature !== gateSignature(gates)) ||
    run.verificationRound !== task.verified.verificationRound ||
    run.criteriaHash !== criteriaSignature(task) || task.verified.criteriaHash !== criteriaSignature(task)) return false;
  const complete = run.results.length > 0 && run.results.every(row => {
    const inspected = row.inspectedFiles ?? row.inspected ?? [];
    return row.ok === true && row.verdict === 'PASS' && !(row.missingFiles?.length) &&
      typeof row.evidence === 'string' && row.evidence.trim().length >= 3 &&
      run.reviewedFiles.every(file => inspected.includes(file));
  });
  return complete && (!task.risk || run.results.some(row => row.role === 'security-reviewer' ||
    (run.human && row.role === 'security-human' && row.approved === true)));
}

export function acceptanceRecord(task, revision, gates, learning) {
  if (!currentReviewPassed(task,revision,gates)) throw new Error('当前版本缺少通过的独立审查');
  return {taskId:task.id,commit:revision.commit,diffHash:revision.diffHash,
    files:[...revision.files],revision:structuredClone(revision),baseline:task.baseline,
    gateSignature:task.verified.gates,criteriaHash:task.verified.criteriaHash,
    verificationRound:task.verified.verificationRound,reviewRound:task.agentReviews.at(-1).reviewRound,
    verification:structuredClone(task.runs.at(-1)),review:structuredClone(task.agentReviews.at(-1)),
    gates:structuredClone(gates),reviewRefresh:structuredClone(task.outputs.reviewRefresh),
    learning:structuredClone(learning),time:new Date().toISOString()};
}

export function abandon(task) {
  if (terminal(task.phase)) throw new Error('当前任务已结束');
  transition(task, 'abandoned', 'operator-abandoned');
}

export async function atomicJson(path, value) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export const projectDirectory = (root, cwd) => join(root, createHash('sha256').update(cwd).digest('hex'));

export async function withProjectState(root, cwd, action) {
  const directory = projectDirectory(root, cwd);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, '.lock');
  try {
    await writeFile(lock, String(process.pid) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('项目状态已锁定。若 Pi 异常退出，请参照手册核对并清理指定锁文件');
    throw error;
  }
  try {
    const path = join(directory, 'current.json');
    let task;
    try {
      task = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (task && (task.schema !== 1 || !/^[a-f0-9-]{36}$/.test(task.id))) throw new Error('任务状态版本或标识无效');
    let writes=Promise.resolve();
    return await action({
      path,
      get task() { return task; },
      async pausedTasks() {
        const names = (await readdir(directory)).filter(name => /^[a-f0-9-]{36}\.json$/.test(name) && name !== `${task?.id}.json`);
        const rows = await Promise.all(names.map(async name => JSON.parse(await readFile(join(directory,name),'utf8'))));
        return rows.filter(row => row.schema === 1 && !terminal(row.phase) && row.automation?.paused && !row.automation.stopUnconfirmed);
      },
      save(next = task, {replacePaused = false} = {}) {
        const write=writes.then(async ()=>{
          if (!next) throw new Error('没有可保存的任务');
          if (task && next.id !== task.id) {
            if (!terminal(task.phase) && !(replacePaused && task.automation?.paused && !task.automation.stopUnconfirmed && !task.worker)) {
              throw new Error('工作区已有未结束任务');
            }
            await atomicJson(join(directory, task.id + '.json'), task);
          }
          await atomicJson(path, next);
          task = next;
        });
        writes=write.catch(()=>{});
        return write;
      }
    });
  } finally {
    await unlink(lock);
  }
}
