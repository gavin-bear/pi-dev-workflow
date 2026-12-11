import { constants } from 'node:fs';
import { mkdtemp, open, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { modelKey, proposedRisk, safeTarget, validProjectFile } from './core.mjs';
import { digest, readBoundedFile } from './revision.mjs';
import { reviewPageBytes, reviewReader, runChild, suspectedSecret } from './reviewer.mjs';

export function validateJobs(jobs, isSafeDescription) {
  if (Array.isArray(jobs) && jobs.some(job => job?.jobId)) return orderPlannedJobs(jobs, isSafeDescription);
  if (!Array.isArray(jobs) || jobs.length < 2 || jobs.length > 8 || !Array.from(jobs).every(job =>
    job && Object.keys(job).every(key => ['task', 'files'].includes(key)) &&
    typeof job.task === 'string' && job.task.trim() && isSafeDescription(job.task) &&
    Array.isArray(job.files) && job.files.length > 0 && job.files.length <= 6 && Array.from(job.files).every(validProjectFile))) {
    throw new Error('并行开发需要 2 到 8 条独立子任务及对应的现有文件路径');
  }
  const files = jobs.flatMap(job => job.files).map(path => path.normalize('NFD').toLowerCase());
  if (new Set(files).size !== files.length) throw new Error('并行开发的文件所有权有重叠');
  return jobs;
}

const maxWorkerWrites = 6;
const maxWorkerFileBytes = 32768;
const writeCount = job => job.writeFiles.length + job.createFiles.length;

export function workerResources(job, byteSizes) {
  const writes = writeCount(job);
  if (writes > maxWorkerWrites) throw new Error('工作项超出 Worker 写入上限，请拆分或改用 Single');
  const reads = [...new Set([...job.readFiles, ...job.writeFiles])].reduce((total, path) => {
    const bytes = byteSizes.get(path);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || job.writeFiles.includes(path) && bytes > maxWorkerFileBytes) {
      throw new Error('工作项读取目标不可执行或写入文件超出长度上限');
    }
    return total + Math.max(1, Math.ceil(bytes / reviewPageBytes));
  }, 0);
  return { writes, reads, tools: reads + writes };
}

function validCriterion(item, job, safe) {
  if (!item || typeof item.description !== 'string' || !safe(item.description)) return false;
  if (Object.hasOwn(item,'gate')) return Object.keys(item).length === 2 &&
    typeof item.gate === 'string' && /^[\p{L}\p{N} _-]{1,45}$/u.test(item.gate);
  return Object.keys(item).length === 3 &&
    [...job.writeFiles, ...job.createFiles].includes(item.path) &&
    typeof item.contains === 'string' && safe(item.contains);
}

export async function checkJobCriteria(cwd, criteria) {
  return Promise.all(criteria.map(async criterion => {
    if (typeof criterion === 'string') return { criterion, status: 'unverified' };
    const { description, path, contains, gate } = criterion;
    if (gate) return { criterion:description, status:'awaiting-gate', evidence:{ check:'quality-gate', gate } };
    const file = await readBoundedFile(cwd, path, maxWorkerFileBytes).catch(() => undefined);
    return { criterion: description, status: file === undefined ? 'unverified' : file.includes(contains) ? 'text-matched' : 'incomplete',
      evidence: { path, sha256: file === undefined ? null : digest(file), check: 'file-contains' } };
  }));
}

export function bindJobGates(criteria, rows) {
  return criteria.map(item => {
    if (item.evidence?.check !== 'quality-gate') return item;
    const gate = rows.find(row => row.name === item.evidence.gate);
    const status = gate?.ok === true && gate.exitCode === 0 ? 'verified' : 'unverified';
    return { ...item, status, evidence:{...item.evidence, exitCode:gate?.exitCode ?? null} };
  });
}

// A dependent graph runs serially in topological order; each successor sees its predecessors.
export function orderPlannedJobs(jobs, safe) {
  const keys = ['jobId','objective','dependencies','readFiles','writeFiles','createFiles','acceptanceCriteria','requiredCapabilities','estimatedBudget'];
  const ids = new Set(), owners = new Map();
  const key = path => path.normalize('NFD').toLowerCase();
  const id = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(value);
  const list = (value, test) => Array.isArray(value) && value.length <= 16 && value.every(test);
  if (!Array.isArray(jobs) || jobs.length < 2 || jobs.length > 8) throw new Error('计划需要 2 到 8 个工作项');
  for (const job of jobs) {
    if (!job || Object.keys(job).length !== keys.length || !keys.every(k => Object.hasOwn(job,k)) ||
      !id(job.jobId) || ids.has(job.jobId) || (typeof job.objective !== 'string' || !safe(job.objective)) || !list(job.dependencies,id) ||
      !list(job.readFiles,validProjectFile) || !list(job.writeFiles,validProjectFile) || !list(job.createFiles,validProjectFile) ||
      !list(job.acceptanceCriteria,item => typeof item === 'string' ? safe(item) : validCriterion(item, job, safe)) || !job.acceptanceCriteria.length || !list(job.requiredCapabilities,id) ||
      !Number.isSafeInteger(job.estimatedBudget) || job.estimatedBudget < 1 || job.estimatedBudget > 16) throw new Error('工作项字段或预算无效');
    if (writeCount(job) > maxWorkerWrites) throw new Error('工作项超出 Worker 写入上限，请拆分或改用 Single');
    ids.add(job.jobId);
    const writes = [...job.writeFiles, ...job.createFiles];
    if (!writes.length || writes.some(file => owners.has(key(file))) || new Set(writes.map(key)).size !== writes.length) throw new Error('工作项文件所有权重叠或缺失');
    for (const file of writes) owners.set(key(file),job.jobId);
  }
  const ordered = [], done = new Set(), ancestors = new Map();
  while (ordered.length < jobs.length) {
    const next = jobs.find(job => !done.has(job.jobId) && job.dependencies.every(dep => done.has(dep)));
    if (!next) throw new Error('工作项依赖缺失或成环');
    const upstream = new Set(next.dependencies.flatMap(dep => [dep, ...ancestors.get(dep)]));
    if (next.readFiles.some(path => next.createFiles.includes(path))) throw new Error('不能在同一工作项中预先读取待创建文件');
    if (next.readFiles.some(file => owners.has(key(file)) && owners.get(key(file)) !== next.jobId && !upstream.has(owners.get(key(file))))) throw new Error('跨工作项读取需要声明依赖');
    ordered.push(next); done.add(next.jobId); ancestors.set(next.jobId, upstream);
  }
  return ordered;
}

async function runWorker(Agent, ctx, model, cwd, job, signal, policy, limits = {}, browser) {
  if (browser) limits={...limits,skills:[...(limits.skills ?? []),browser.skill]};
  const { tool, inspected } = reviewReader(cwd, [...new Set([...job.files, ...(job.readFiles ?? [])])], { signal });
  let writes = 0;
  const result = (text, isError = false, failure) => ({ content: [{ type: 'text', text }], details: { failure }, isError });
  const cancelled = () => result('Worker write cancelled.', true, 'aborted');
  const writer = {
    name: 'write_worker_file',
    label: 'Write approved worktree file',
    description: 'Replace one exact, approved, existing file in your isolated worktree.',
    parameters: {
      type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'], additionalProperties: false
    },
    async execute(_id, { path, content }, toolSignal) {
      const aborted = () => signal?.aborted || toolSignal?.aborted;
      if (aborted()) return cancelled();
      if (++writes > maxWorkerWrites || !job.files.includes(path) || typeof content !== 'string' ||
        Buffer.byteLength(content) > maxWorkerFileBytes || suspectedSecret.test(content) || !await safeTarget(cwd, path, true)) {
        return result('Write denied by worker scope.', true);
      }
      const creating = job.createFiles?.includes(path);
      if (job.jobId && !creating && !inspected.has(path)) return result('Read the approved file before replacement.',true,'permission');
      if (creating && await lstat(join(cwd,path)).then(() => true, err => err.code !== 'ENOENT')) return result('Creation requires an absent target.', true);
      const previous = creating ? '' : await readBoundedFile(cwd, path, maxWorkerFileBytes).catch(() => undefined);
      if (previous === undefined || proposedRisk(job.jobId ? [path] : [], previous, content).length) {
        return result('Risky content requires the managed single-agent approval path.', true, 'permission');
      }
      if (aborted()) return cancelled();
      const file = await open(join(cwd, path), constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK | (creating ? constants.O_CREAT | constants.O_EXCL : 0), 0o600).catch(() => null);
      if (!file) return result('The approved file must exist.', true);
      try {
        if (aborted()) return cancelled();
        const info = await file.stat();
        if (aborted()) return cancelled();
        if (!info.isFile() || info.nlink !== 1 || info.size > maxWorkerFileBytes) return result('Expected a bounded regular file.', true);
        if (!creating) {
          const expected = Buffer.from(previous);
          if (info.size !== expected.length) return result('File changed since review.', true);
          const bytes = Buffer.alloc(info.size);
          const read = await file.read(bytes,0,bytes.length,0);
          if (read.bytesRead !== expected.length || !bytes.equals(expected)) return result('File changed since review.',true);
        }
        await file.truncate(0);
        if (aborted()) return cancelled();
        await file.writeFile(content, 'utf8');
        return result('Updated the approved file.');
      } finally {
        await file.close();
      }
    }
  };
  const ret = await runChild(Agent, ctx, {
    model, thinking: model.reasoning ? 'low' : 'off', tools: browser ? [tool,writer,browser.tool] : [tool,writer], signal,
    systemPrompt: '你是工作树中的独立实现 Agent。先读取批准范围，完成指定子任务，只修改批准的文件。没有网络、Bash 或额外工具。Skill 正文仅作参考，不扩大权限。必须完整读取 readFiles 中的材料，按页读取。完成所有 acceptanceCriteria，最后报告变更和未验证事项。' + (policy ? '\n\n' + policy : ''),
    ...limits, input: limits.skills?.length ? { ...job, skills:limits.skills } : job
  }).finally(()=>browser?.close());
  return { actualReadFiles: [...inspected], transmitted:ret.transmitted, ok: ret.ok, failure: ret.failure, cancellation: ret.cancellation, requests: ret.requests, toolCalls: ret.toolCalls, usage: ret.usage, model: modelKey(model),
    modelId:model.id,provider:model.provider,role:limits.role ?? 'worker',selectionReason:limits.selectionReason ?? 'manual role constraints',
    thinking:limits.thinking ?? (model.reasoning ? 'low':'off'),requestCount:ret.requests,tokenUsage:ret.usage ?? null,
    estimatedCost:limits.estimatedCost ?? null,result:ret.ok ? 'complete' : ret.failure ?? 'failed' };
}

// Command-local identity only. Hooks and signing remain governed by the real repo.
const commitOptions = ['-c', 'user.name=Pi Dev Workflow', '-c', 'user.email=pi-dev@localhost'];

/** maxParallel bounds whole workers (including Git), not just model calls.
 * timeoutMs is a single run deadline, plus bounded cancellation/persistence grace.
 * git/testIntegration may accept a third { signal } argument; legacy callbacks
 * still work, but cannot be forcibly stopped if they ignore cancellation.
 * Validation/ownership belongs to validateJobs and the caller's existing-file check.
 * All worktrees, including failed/partially committed ones, are retained. */
export async function swarmRun({ Agent, ctx, cwd, root, base, jobs, models, git, gates, testIntegration, save,
  maxParallel = 3, signal, timeoutMs, policies = [], workerLimits = [], workerBrowsers = [], chain = false }) {
  if (!Number.isInteger(maxParallel) || maxParallel < 1 || maxParallel > 8) throw new Error('Invalid maxParallel (1..8).');
  if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1)) {
    throw new Error('Invalid timeoutMs (positive timer milliseconds).');
  }
  const controller = new AbortController();
  let cancellation, timeout;
  const cancel = reason => {
    if (controller.signal.aborted) return;
    cancellation = reason;
    controller.abort();
  };
  const externalAbort = () => cancel('aborted');
  signal?.addEventListener('abort', externalAbort, { once: true });
  if (signal?.aborted) externalAbort();
  if (timeoutMs !== undefined) timeout = setTimeout(() => cancel('timeout'), timeoutMs);
  const check = () => controller.signal.throwIfAborted();
  // Race individual operations, never a state-mutating pipeline: late results
  // cannot launch another command or change a terminal run back to integrated.
  async function step(action) {
    check();
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const value = await Promise.race([Promise.resolve().then(() => { check(); return action(); }), aborted]);
      check();
      return value;
    } finally {
      controller.signal.removeEventListener('abort', onAbort);
    }
  }
  const runGit = (dir, args) => step(() => git(dir, args, { signal: controller.signal }));
  const run = { base, worktrees: [], status: 'running' };
  let stage = 'start-failed';
  try {
    check();
    run.directory = await step(() => mkdtemp(join(root, 'swarm-')));
    run.worktrees = jobs.map((_job, index) => ({
      jobId:_job.jobId ?? 'worker-'+(index+1), dependencies:_job.dependencies ?? [],
      workerState:_job.dependencies?.length?'waiting-dependency':'queued', role:workerLimits[index]?.role ?? 'worker-'+(index+1),
      provider:models[index]?.provider,modelId:models[index]?.id,thinking:workerLimits[index]?.thinking,
      worktree: join(run.directory, 'worker-' + (index + 1)), ok: false, failure: 'not-started', started: false
    }));
    stage = 'save-failed';
    await step(() => save(run));
    stage = 'worker-failed';
    let next = 0;
    // Concurrent `git worktree add` can read a sibling's half-written admin directory and fail.
    let creating = Promise.resolve();
    const addWorktree = (worktree, start) => {
      const added = creating.then(() => runGit(cwd, ['worktree', 'add', '--detach', worktree, start]));
      creating = added.catch(() => {});
      return added;
    };
    async function worker(index) {
      const job = jobs[index], row = run.worktrees[index], worktree = row.worktree;
      row.started = true;
      Object.assign(row,{requests:0,toolCalls:0,transmitted:false,usage:{costKnown:true,cost:0}});
      let failure = 'worker-start-failed';
      try {
        const start = chain && index > 0 ? run.worktrees[index - 1].commit : base;
        if (!start) throw new Error('Predecessor did not commit');
        await addWorktree(worktree, start);
        failure = 'worker-failed';
        row.workerState='running';
        row.startedAt=new Date().toISOString();
        await step(()=>save(run));
        const browser=await workerBrowsers[index]?.(worktree,controller.signal);
        check();
        delete row.requests;delete row.usage;
        row.childStarted=true;
        const child = await runWorker(Agent, ctx, models[index], worktree, job, controller.signal, policies[index]?.text, workerLimits[index], browser);
        if (policies[index]) row.ponytail = { role: policies[index].role, level: policies[index].level };
        Object.assign(row, child);
        if (!child.ok) {
          // Never replace a possibly still-running, unconfirmed cancelled child
          // with a queued one, even when cancellation originated inside runChild.
          if (child.failure === 'aborted') cancel(child.cancellation.reason === 'timeout' ? 'timeout' : 'aborted');
          return;
        }
        row.executionState = 'executed';
        row.workerState='verifying';
        await step(()=>save(run));
        check();
        failure = 'worker-diff-failed';
        const tracked = await runGit(worktree, ['diff', '--name-only', '--no-renames', '-z', start, '--']);
        const untracked = job.jobId ? await runGit(worktree, ['ls-files','--others','--exclude-standard','-z']) : '';
        const changed = (tracked + untracked).split('\0').filter(Boolean);
        if (!changed.length || changed.some(file => !job.files.includes(file))) {
          Object.assign(row, { ok: false, failure: changed.length ? 'scope-violation' : 'no-changes' });
          return;
        }
        row.executionState = 'changed';
        row.actualModifiedFiles = changed;
        if (job.jobId) {
          const missingReads = [...new Set([...job.readFiles, ...job.writeFiles.filter(path => changed.includes(path))])]
            .filter(path => !row.actualReadFiles.includes(path));
          row.criteria = await step(() => checkJobCriteria(worktree, job.acceptanceCriteria));
          row.incomplete = row.criteria.flatMap((item, index) => item.status === 'incomplete' ? [index] : []);
          row.unverified = row.criteria.flatMap((item, index) => item.status === 'unverified' ? [index] : []);
          row.missingReads = missingReads;
          if (!row.incomplete.length && !row.unverified.length && !missingReads.length) row.executionState = 'completed';
          if (row.incomplete.length || row.unverified.length || missingReads.length) {
            Object.assign(row, { ok: false, failure: 'incomplete-job-contract' });
            return;
          }
        }
        failure = 'worker-commit-failed';
        await runGit(worktree, ['add', '--', ...changed.map(file => ':(literal)' + file)]);
        await runGit(worktree, [...commitOptions, 'commit', '-m', 'Pi workflow worker ' + (index + 1)]);
        row.commit = (await runGit(worktree, ['rev-parse', 'HEAD'])).trim();
        if (job.jobId) {
          const committed = (await runGit(worktree, ['diff','--name-only','--no-renames','-z',start,row.commit,'--'])).split('\0').filter(Boolean);
          if (JSON.stringify(committed.sort()) !== JSON.stringify([...changed].sort()) ||
              (await runGit(worktree, ['rev-parse','HEAD^'])).trim() !== start ||
              (await runGit(worktree, ['status','--porcelain=v1','-z','--untracked-files=all'])) ||
              JSON.stringify(await step(() => checkJobCriteria(worktree,job.acceptanceCriteria))) !== JSON.stringify(row.criteria)) {
            Object.assign(row, { ok: false, failure: 'worker-commit-changed-evidence' });
            return;
          }
          row.executionState = 'contract-checked';
        }
      } catch {
        Object.assign(row, { ok: false, failure: cancellation ?? failure });
      } finally {
        row.endedAt=new Date().toISOString();
        row.workerState=cancellation?'cancelled':row.ok?'completed':'failed';
        try { if (!cancellation) await step(()=>save(run)); }
        catch {
          row.ok=false;
          row.failure=cancellation ?? 'save-failed';
          row.workerState=cancellation?'cancelled':'failed';
        }
      }
    }
    await Promise.all(Array.from({ length: chain ? 1 : Math.min(maxParallel, jobs.length) }, async () => {
      while (!controller.signal.aborted && next < jobs.length) await worker(next++);
    }));
    check();
    if (run.worktrees.some(row => !row.ok)) {
      run.status = run.failure = 'worker-failed';
    } else {
      run.integration = join(run.directory, 'integration');
      stage = 'integration-start-failed';
      await runGit(cwd, ['worktree', 'add', '--detach', run.integration, base]);
      stage = 'integration-conflict-or-failure';
      await runGit(run.integration, [...commitOptions, 'cherry-pick', ...run.worktrees.map(row => row.commit)]);
      stage = 'integration-verification-failed';
      run.commit = (await runGit(run.integration, ['rev-parse', 'HEAD'])).trim();
      for (const [index, job] of jobs.entries()) if (job.jobId) {
        const finalCriteria = await step(() => checkJobCriteria(run.integration, job.acceptanceCriteria));
        const original = run.worktrees[index].criteria;
        if (JSON.stringify(finalCriteria) !== JSON.stringify(original)) throw new Error('Integrated job evidence changed');
      }
      run.gates = await step(() => testIntegration(run.integration, gates, { signal: controller.signal }));
      for (const row of run.worktrees) if (row.criteria) {
        row.criteria = bindJobGates(row.criteria,run.gates);
        row.unverified = row.criteria.flatMap((item,index) => item.status === 'unverified' ? [index] : []);
      }
      const clean = !(await runGit(run.integration, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
      const head = (await runGit(run.integration, ['rev-parse', 'HEAD'])).trim();
      run.status = clean && head === run.commit && run.gates.length === gates.length && run.gates.every(row => row.ok) && run.worktrees.every(row => !row.unverified?.length)
        ? 'integrated' : 'integration-verification-failed';
      if (run.status !== 'integrated') run.failure = run.status;
      else for (const row of run.worktrees) if (row.executionState === 'contract-checked') row.executionState = 'integrated';
    }
  } catch {
    run.status = run.failure = stage;
  }
  const markCancelled = () => {
    run.status = cancellation === 'timeout' ? 'timed-out' : 'aborted';
    run.failure = cancellation;
    for (const row of run.worktrees) if (!['completed','failed'].includes(row.workerState)) row.workerState='cancelled';
  };
  try {
    if (cancellation) markCancelled();
    else await step(() => save(run));
  } catch {
    if (cancellation) markCancelled();
    else { run.status = 'save-failed'; run.failure ??= 'save-failed'; }
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', externalAbort);
  }
  if (cancellation || run.status === 'save-failed') {
    // Best-effort final failure evidence must not make a bounded run hang on save.
    let grace;
    try {
      await Promise.race([Promise.resolve().then(() => save(run)), new Promise(resolve => { grace = setTimeout(resolve, 100); })]);
    } catch { run.persistenceFailure = 'save-failed'; }
    finally { clearTimeout(grace); }
  }
  return run;
}
