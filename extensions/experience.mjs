import { acceptanceProjection, acceptanceStatus } from './evaluation.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson } from './engine.mjs';
import { digest, readBoundedFile } from './revision.mjs';
import { safeNote, validProjectFile } from './core.mjs';

const MIN_SOURCES = 3;
const taskFile = /^[a-f0-9-]{36}\.json$/;

const normalize = text => text.trim().toLowerCase().replace(/\s+/g, ' ');
const matchingTerms = values => [...new Set(values.map(normalize))].sort();
const gateKey = ({ argv, tier }) => createHash('sha256').update(JSON.stringify([argv, tier ?? 'standard'])).digest('hex');
const versioned = value => /^[a-f0-9]{40,64}$/.test(value?.commit) && /^[a-f0-9]{64}$/.test(value?.diffHash);

export function repairEvidence(task, input) {
  const { gate, rootCause, fix, conditions, counterConditions = [] } = input ?? {};
  const acceptable = value => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value) &&
    value.length <= 160 && safeNote(value.trim());
  const technical = value => typeof value === 'string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) &&
    value.length <= 160 && safeNote(value.trim());
  if (task.phase !== 'accepted' || typeof gate !== 'string' || !/^[\p{L}\p{N} _-]{1,45}$/u.test(gate) || !technical(rootCause) || !technical(fix) ||
      !Array.isArray(conditions) || !conditions.length || conditions.length > 5 || !conditions.every(acceptable) || !Array.isArray(counterConditions) ||
      counterConditions.length > 5 || !counterConditions.every(acceptable)) {
    throw new Error('请为已验收任务提供 gate、脱敏 rootCause、fix 和适用关键词 conditions');
  }
  const runs = task.runs ?? [];
  const last = runs.at(-1), success = last?.rows?.find(row => row.name === gate && row.ok === true && row.exitCode === 0);
  if (!success || !versioned(last) || !Array.isArray(success.argv)) throw new Error('没有当前版本的成功门禁证据');
  const signature = gateKey(success);
  const failed = runs.slice(0, -1).findLast(run => versioned(run) && run.rows?.some(row =>
    row.name === gate && row.ok === false && Number.isInteger(row.exitCode) && row.exitCode !== 0 && gateKey(row) === signature));
  if (!failed) throw new Error('没有同一实际门禁的先失败、后通过证据');
  const row = failed.rows.find(row => row.name === gate && row.ok === false && gateKey(row) === signature);
  return { gate, signature, category: row.diagnostic?.error ?? row.failure ?? 'nonzero-exit',
    rootCause, fix, conditions:[...conditions],
    ...(counterConditions.length ? {counterConditions:[...counterConditions]} : {}),
    matchingIndex:{conditions:matchingTerms(conditions),counterConditions:matchingTerms(counterConditions)},
    failed: { commit: failed.commit, diffHash: failed.diffHash, exitCode: row.exitCode },
    passed: { commit: last.commit, diffHash: last.diffHash, exitCode: success.exitCode } };
}

// Gate-only co-occurrences are useful statistics, never reusable instructions.
function patternsOf(task) {
  const failed = new Set(), repaired = new Set();
  for (const run of task.runs ?? []) {
    for (const row of run.rows ?? []) {
      if (!row.ok) failed.add(row.name);
      else if (failed.has(row.name)) repaired.add(row.name);
    }
  }
  return [...repaired].map(gate => {
    const base = { kind: task.kind, risk: Boolean(task.risk), gate };
    const recorded = task.repairEvidence?.find(entry => entry.gate === gate);
    if (!recorded) return base;
    try {
      const checked = repairEvidence(task, recorded);
      const { category, rootCause, fix, conditions, counterConditions, signature } = checked;
      return { ...base, category, rootCause, fix, conditions, ...(counterConditions ? {counterConditions} : {}), signature };
    } catch {
      return base;
    }
  });
}
const keyOf = pattern => JSON.stringify([pattern.kind, pattern.risk, pattern.gate, pattern.category,
  pattern.rootCause, pattern.fix, pattern.conditions && matchingTerms(pattern.conditions), pattern.signature,
  ...(pattern.counterConditions?.length ? [matchingTerms(pattern.counterConditions)] : [])]);
const applicableCondition = (pattern, task) => {
  const text = normalize(task.options?.taskText ?? '');
  return pattern.conditions?.every(term => text.includes(normalize(term))) && !pattern.counterConditions?.some(term => text.includes(normalize(term)));
};
const matches = (pattern, task) => patternsOf(task).some(own => keyOf(own) === keyOf(pattern));
const isAccepted = task => task?.phase === 'accepted' && typeof task.id === 'string';

export function deriveExperiences(tasks) {
  const history = tasks.filter(isAccepted);
  const groups = new Map();
  for (const task of history) {
    for (const pattern of patternsOf(task)) {
      const group = groups.get(keyOf(pattern)) ?? { pattern, sources: [] };
      if (!group.sources.includes(task.id)) group.sources.push(task.id);
      groups.set(keyOf(pattern), group);
    }
  }
  return [...groups].filter(([, group]) => group.sources.length >= MIN_SOURCES).map(([key, { pattern, sources }]) => ({
    id: createHash('sha256').update(key).digest('hex').slice(0, 12), type: pattern.rootCause ? 'checklist' : 'statistic', pattern, sources,
    counterexamples: history.filter(task => !matches(pattern, task)).map(task => task.id)
  }));
}

export function evaluateExperience(candidate, tasks) {
  const byId = new Map(tasks.filter(isAccepted).map(task => [task.id, task]));
  const positives = candidate.sources.filter(id => byId.has(id) && matches(candidate.pattern, byId.get(id))).length;
  const present = [...new Set([...candidate.counterexamples, ...[...byId.values()]
    .filter(task => !matches(candidate.pattern,task)).map(task => task.id)])].filter(id => byId.has(id));
  const negatives = present.filter(id => {
    const task = byId.get(id);
    const conflict = applicableCondition(candidate.pattern, task) && patternsOf(task).some(pattern =>
      pattern.kind === candidate.pattern.kind && pattern.risk === candidate.pattern.risk &&
      pattern.gate === candidate.pattern.gate && pattern.signature === candidate.pattern.signature &&
      pattern.rootCause && keyOf(pattern) !== keyOf(candidate.pattern));
    return !conflict && !matches(candidate.pattern, task);
  }).length;
  const failures = [
    ...(!candidate.pattern.rootCause ? ['statistics-only'] : []),
    ...(positives < MIN_SOURCES ? ['insufficient-sources'] : []),
    ...(present.length === 0 ? ['no-counterexample'] : []),
    ...(negatives < present.length ? ['counterexample-matches'] : [])
  ];
  return { ok: failures.length === 0, positives, negatives, failures };
}

export async function readHistory(directory, { includeUnaccepted = false } = {}) {
  const names = (await readdir(directory)).filter(name => taskFile.test(name)).sort();
  const tasks = new Map();
  for (const name of [...names, 'current.json']) {
    const task = await readFile(join(directory, name), 'utf8').then(JSON.parse, error => {
      if (name === 'current.json' && error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (task && name!=='current.json' && name!==task.id+'.json') throw new Error('历史任务文件身份不一致');
    if ((isAccepted(task) || includeUnaccepted && task?.schema === 1) && taskFile.test(task?.id + '.json')) tasks.set(task.id, task);
  }
  return [...tasks.values()];
}

async function readStore(directory) {
  const store = await readFile(join(directory, 'experience.json'), 'utf8').then(JSON.parse, error => {
    if (error.code === 'ENOENT') return { schema: 1, entries: {} };
    throw error;
  });
  if (store?.schema !== 1 || !store.entries || typeof store.entries !== 'object') throw new Error('经验候选状态文件无效');
  return store;
}

export async function listExperiences(directory) {
  const { entries } = await readStore(directory);
  const derived = deriveExperiences(await readHistory(directory));
  const fresh = derived.map(candidate => ({ ...candidate, status: entries[candidate.id]?.status ?? 'candidate',
    evaluation: entries[candidate.id]?.evaluation }));
  return [...fresh, ...Object.values(entries).filter(entry => !derived.some(candidate => candidate.id === entry.id))];
}

export async function decideExperience(directory, id, action) {
  const store = await readStore(directory);
  const history = await readHistory(directory);
  const candidate = deriveExperiences(history).find(item => item.id === id) ?? store.entries[id];
  if (!candidate) throw new Error('没有这个候选。用 /learn candidates 查看当前候选');
  const { id: _id, type, pattern, sources, counterexamples } = candidate;
  const previous = store.entries[id];
  const entry = { history: previous ? [...(previous.history ?? []), { status: previous.status, time: previous.time, evaluation: previous.evaluation }] : [], id, type, pattern, sources, counterexamples, time: new Date().toISOString() };
  if (['reject','revoke'].includes(action)) entry.status = action === 'reject' ? 'rejected' : 'revoked';
  else {
    entry.evaluation = evaluateExperience(entry, history);
    if (action === 'approve' && !(previous?.status === 'evaluated' && previous.evaluation?.ok && entry.evaluation.ok)) {
      throw new Error('候选须先评测并通过适用与反例检查（/learn evaluate），才能批准');
    }
    entry.status = action === 'approve' ? 'approved' : 'evaluated';
  }
  store.entries[id] = entry;
  await saveStore(directory, store);
  return entry;
}

async function saveStore(directory, store) {
  const path = join(directory, 'experience.json'), temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(store, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(temporary, path);
}

export async function applicableExperiences(directory, task, gates) {
  const store = await readStore(directory);
  const { entries } = store;
  const history = await readHistory(directory);
  const current = new Map(deriveExperiences(history).map(candidate => [candidate.id, candidate]));
  let changed = false;
  for (const entry of Object.values(entries)) {
    if (entry.status !== 'approved') continue;
    const candidate = current.get(entry.id);
    const evaluation = candidate && evaluateExperience(candidate, history);
    if (evaluation?.ok) continue;
    (entry.history ??= []).push({ status: entry.status, evaluation: entry.evaluation, time: entry.time });
    Object.assign(entry, { status: 'stale', time: new Date().toISOString(),
      evaluation: evaluation ?? { ok: false, failures: ['insufficient-sources'] } });
    changed = true;
  }
  if (changed) await saveStore(directory, store);
  return Object.values(entries).filter(entry => entry.status === 'approved' && entry.pattern.rootCause &&
    entry.pattern.kind === task.kind && entry.pattern.risk === Boolean(task.risk) &&
    gates.some(gate => gate.name === entry.pattern.gate && gateKey(gate) === entry.pattern.signature) &&
    applicableCondition(entry.pattern, task))
    .map(({ id, pattern, sources }) => ({ id, pattern, sources: sources.length,
      text: `门禁 ${pattern.gate}，失败类别 ${pattern.category}。已核对的根因 ${pattern.rootCause}，修复模式 ${pattern.fix}。只有当前问题符合 ${pattern.conditions.join('、')} 且复现证据一致时才采用。` }));
}

export function learningInference(input,draft,callId) {
  const text=value=>typeof value==='string' && value.length<=160 && !/[\x00-\x1f\x7f]/.test(value) && safeNote(value.trim());
  const list=value=>Array.isArray(value) && value.length<=5 && value.every(text);
  if (!input || Object.keys(input).length!==4 ||
      !['rootCause','fix'].every(key=>input[key]===null || text(input[key])) ||
      !list(input.conditions) || !list(input.counterConditions)) throw new Error('模型草稿包含无效或未脱敏的候选内容');
  return {rootCause:input.rootCause,fix:input.fix,conditions:input.conditions,counterConditions:input.counterConditions,
    confidence:'unconfirmed',source:'model-inference',callId,gate:draft.gate,
    evidence:{sourceTaskIds:draft.sourceTaskIds,verifiedVersion:draft.verifiedVersion,
      failed:draft.evidence.failed,passed:draft.evidence.passed}};
}

export function experienceDrafts(task, snapshot) {
  const last = task.runs?.at(-1);
  if (!versioned(last) || !snapshot || last.commit !== snapshot.commit || last.diffHash !== snapshot.diffHash) return [];
  const files = (snapshot.files ?? []).filter(validProjectFile);
  const clip = text => typeof text === 'string' && safeNote(text) ? text.slice(0,160) : undefined;
  return last.rows.filter(row=>row.ok && row.exitCode===0 && Array.isArray(row.argv)).flatMap(passed => {
    const prior = task.runs.slice(0,-1).findLast(run=>versioned(run) && run.diffHash!==last.diffHash &&
      run.rows.some(row=>!row.ok && Number.isInteger(row.exitCode) && row.exitCode!==0 && Array.isArray(row.argv) &&
        row.name===passed.name && gateKey(row)===gateKey(passed)));
    if (!prior) return [];
    const failed = prior.rows.find(row=>row.name===passed.name && !row.ok);
    return [{ gate:passed.name, rootCause:null, confidence:'unconfirmed',
      fix:clip(task.outputs?.development?.implementation) ?? null, conditions:[], counterConditions:[],
      evidence:{ objective:clip(task.options?.taskText), files, diffHash:snapshot.diffHash,
        failed:{commit:prior.commit,diffHash:prior.diffHash,exitCode:failed.exitCode,diagnostic:failed.diagnostic},
        passed:{commit:last.commit,diffHash:last.diffHash,exitCode:0},
        steps:(task.outputs?.planning?.steps ?? []).map(clip).filter(Boolean),
        corrections:(task.corrections ?? []).map(clip).filter(Boolean).slice(-3),
        review:(task.agentReviews?.at(-1)?.results ?? []).flatMap(row=>(row.findings ?? [])
          .map(finding=>clip(finding.message)).filter(Boolean)).slice(0,4)
      }, sourceTaskIds:[task.id], verifiedVersion:{commit:last.commit,diffHash:last.diffHash} }];
  });
}

function artifactEvidence(candidate, history) {
  if (candidate.type !== 'checklist') return [];
  const result = [];
  const commits = new Set();
  for (const task of history.filter(row=>candidate.sources.includes(row.id))) {
    const proof = task.acceptance;
    if (!versioned(proof) || proof.taskId !== task.id || commits.has(proof.commit) ||
        !sameSnapshot(proof,task.verified) || !proof.files?.length || !proof.files.every(validProjectFile) ||
        !proof.review?.results?.length || !proof.review.results.every(row=>row.ok && row.verdict==='PASS') ||
        !applicableCondition(candidate.pattern,task)) continue;
    const evidence = task.repairEvidence?.find(row=>row.gate===candidate.pattern.gate);
    let repair;
    try { repair = repairEvidence(task,evidence); } catch { continue; }
    if (!sameSnapshot(repair.passed,proof) || sameSnapshot(repair.failed,repair.passed)) continue;
    commits.add(proof.commit);
    result.push({taskId:task.id,files:proof.files,failed:repair.failed,passed:repair.passed,objective:task.options.taskText,
      requirements:task.outputs?.requirements?.criteria ?? [],
      operations:['reproduce-failed-gate','diagnose-confirmed-root-cause','apply-confirmed-fix','verify-same-gate','independent-review']});
  }
  return result;
}
const sameSnapshot = (first,second) => versioned(second) && first.commit===second.commit && first.diffHash===second.diffHash;
const artifactId = /^[a-f0-9]{12}$/;

function artifactText(id, pattern) {
  return [
    '---','name: learned-'+id,'description: 已通过项目历史评测的回归修复流程','---','', '# 项目回归修复',
    '', '适用条件 · '+pattern.conditions.join('、')+'；复现 '+pattern.gate+' 的 '+pattern.category+'，并确认根因为 '+pattern.rootCause+'。',
    '', '不适用条件 · 无法复现、失败类型或根因不同、任务范围不符'+
      (pattern.counterConditions?.length ? '；排除 '+pattern.counterConditions.join('、') : '')+'。',
    '', '输入 · 当前验收条件、门禁失败的脱敏证据、批准范围内的相关代码。',
    '', '执行步骤', '', '1. 用当前批准门禁复现问题并核对根因。', '2. 在授权范围内实施已验证的修复：'+pattern.fix+'。',
    '3. 重新运行相同门禁，请独立审查，并关联本次 Git 版本。',
    '', '输出 · 实际改动文件、当前版本的门禁结果及审查记录。',
    '', '权限与依赖 · 使用任务现有的限权读写及已批准门禁。需要项目原有的 '+pattern.gate+'；不调用额外命令。',
    '', '失败处理 · 停止复用该过程并记录反例，返回现有调试和审查流程。',
    '', '验证 · 同一门禁先失败后通过，结果绑定当前 Git 版本，独立审查通过。',''
  ].join('\n');
}

async function readArtifact(directory,id,{allowDamaged=false}={}) {
  if (!artifactId.test(id)) throw new Error('候选标识无效');
  const root = join(directory,'candidates',id);
  if (await realpath(root) !== root) throw new Error('候选目录不能经过链接');
  const metadata = JSON.parse(await readBoundedFile(root,'metadata.json',32768));
  if (metadata.id!==id || metadata.schema!==1) throw new Error('Skill 候选身份无效');
  const [content,evidence]=await Promise.all([
    readBoundedFile(root,'SKILL.md',32768),
    readBoundedFile(root,'evidence.json',65536).then(JSON.parse)
  ]).catch(()=>[null,null]);
  const damaged=typeof content!=='string' || !Array.isArray(evidence) || digest(content)!==metadata.version ||
    digest(evidence)!==metadata.evidenceHash || !content.startsWith('---\nname: learned-'+id+'\n');
  if (damaged && !allowDamaged) throw new Error('Skill 候选完整性检查失败');
  return {root,metadata,content,evidence,damaged};
}

export async function materializeCandidates(directory) {
  const history = await readHistory(directory);
  const candidates = [];
  for (const candidate of deriveExperiences(history)) {
    const evidence = artifactEvidence(candidate,history);
    if (evidence.length < MIN_SOURCES) continue;
    const { id, pattern } = candidate;
    const parent = join(directory,'candidates'), root = join(parent,id);
    try { candidates.push((await readArtifact(directory,id)).metadata); continue; }
    catch (cause) { if (cause.code !== 'ENOENT') throw cause; }
    const content = artifactText(id,pattern);
    const metadata = {schema:1,requiredExecution:true,id,name:'learned-'+id,version:digest(content),evidenceHash:digest(evidence),status:'proposed',
      kind:pattern.kind,permissions:[],dependencies:[pattern.gate],sourceTaskIds:evidence.map(item=>item.taskId),
      history:[{status:'proposed',time:new Date().toISOString()}]};
    await mkdir(parent,{recursive:true,mode:0o700});
    if (await realpath(parent) !== parent) throw new Error('候选存储目录不能经过链接');
    const staging = await mkdtemp(join(parent,'.proposal-'));
    try {
      await writeFile(join(staging,'SKILL.md'),content,{flag:'wx',mode:0o600});
      await atomicJson(join(staging,'metadata.json'),metadata);
      await atomicJson(join(staging,'evidence.json'),evidence);
      await mkdir(join(staging,'evals'),{mode:0o700});
      await rename(staging,root);
      candidates.push(metadata);
    } finally { await rm(staging,{recursive:true,force:true}); }
  }
  return candidates;
}

async function markArtifactStale({root,metadata}, reason) {
  if (metadata.status==='stale' && metadata.invalidReason===reason) return;
  metadata.history.push({status:'stale',before:metadata.status,reason,time:new Date().toISOString(),
    ...(metadata.executionEvaluation ? {previousEvaluation:metadata.executionEvaluation} : {})});
  metadata.status='stale';
  metadata.invalidReason=reason;
  if (metadata.executionEvaluation) metadata.executionEvaluation={...metadata.executionEvaluation,ok:false,invalidated:reason};
  await atomicJson(join(root,'metadata.json'),metadata);
}

function historicalArtifact(artifact,history,id) {
  const fresh=deriveExperiences(history).find(row=>row.id===id);
  const sources=fresh?artifactEvidence(fresh,history):[];
  const assessment=fresh?evaluateExperience(fresh,history):{ok:false,failures:['no-matching-pattern']};
  const byId=new Map(sources.map(row=>[row.taskId,digest(row)]));
  const ok=!artifact.damaged && assessment.ok && artifact.content===artifactText(id,fresh.pattern) &&
    artifact.evidence.length>=MIN_SOURCES && artifact.evidence.every(row=>byId.get(row.taskId)===digest(row)) &&
    digest(artifact.metadata.sourceTaskIds)===digest(artifact.evidence.map(row=>row.taskId));
  return {fresh,sources,assessment,ok};
}

const trialArms=['with','without','negative'];
const observedSet=rows=>[...new Set(rows.map(row=>JSON.stringify(row)))].sort();
function validateExecution(artifact,history,id,ids) {
  const {metadata}=artifact;
  if (!ids || Object.keys(ids).length!==3 || !trialArms.every(key=>taskFile.test(ids[key]+'.json')) ||
      new Set(Object.values(ids)).size!==3) return {reason:'invalid-trial-ids'};
  const {fresh,ok}=historicalArtifact(artifact,history,id);
  if (!ok) return {reason:'historical-evidence-changed'};
  const [on,off,negative]=trialArms.map(key=>history.find(row=>row.id===ids[key]));
  if (![on,off,negative].every(Boolean)) return {reason:'missing-trial-task'};
  const injected=task=>(task.skillUse ?? []).filter(row=>row.id===metadata.name && row.status==='injected');
  const passed=task=>!task.risk && !metadata.sourceTaskIds.includes(task.id) && acceptanceStatus(task)===true &&
    /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(task.baseline ?? '') &&
    task.acceptance.baseline===task.baseline && task.acceptance.review.human!==true;
  if (![on,off,negative].every(passed)) return {reason:'trial-acceptance-changed'};
  if ([on,off,negative].some(task=>task.kind!==metadata.kind) ||
      [on,off,negative].some((task,index)=>task.options?.skillTrial?.id!==id || task.options.skillTrial.variant!==(index===1?'off':'on')) ||
      !applicableCondition(fresh.pattern,on) || applicableCondition(fresh.pattern,negative) ||
      !injected(on).some(row=>row.contentHash===metadata.version && row.activationStatus==='evaluation-trial') ||
      injected(off).length || injected(negative).length) return {reason:'trial-scope-or-injection-changed'};
  const attribution=(on.attribution ?? []).filter(row=>row.id===metadata.name && row.contentHash===metadata.version &&
    row.status==='verified' && sameSnapshot(row,on.acceptance) &&
    on.acceptance.verification.rows.some(gate=>gate.name===row.gate));
  if (!attribution.length) return {reason:'trial-attribution-changed'};
  if (on.baseline!==off.baseline || on.options.taskText!==off.options.taskText || on.verified.gates!==off.verified.gates ||
      !on.authorization?.scopeSignature || on.authorization.scopeSignature!==off.authorization?.scopeSignature ||
      on.authorization.signature!==off.authorization.signature) return {reason:'trial-baseline-gate-or-scope-mismatch'};
  const observed=task=>({
    environment:task.trialEnvironment ?? null, acceptanceCriteria:task.verified.criteriaHash,
    runtimeOptions:JSON.stringify(Object.fromEntries(Object.entries(task.options).filter(([key])=>key!=='skillTrial'))),
    models:observedSet((task.modelCalls??[]).filter(row=>row.phase!=='learning').map(row=>[row.role,row.provider,row.modelId,row.thinking??null])),
    nonTargetSkills:observedSet((task.skillUse??[]).filter(row=>row.status==='injected' && row.id!==metadata.name).map(row=>[row.id,row.contentHash,row.role,row.phase])),
    knowledge:observedSet((task.knowledgeUse??[]).map(row=>[row.source,row.version,row.status,row.role,row.phase])),
    historicalExperience:observedSet((task.experienceUse??[]).filter(row=>row.id!==id || row.status!=='retrieved')
      .map(row=>[row.id,row.contentHash,row.status,row.role,row.phase]))
  });
  const left=observed(on),right=observed(off);
  const differences=Object.keys(left).filter(key=>digest(left[key])!==digest(right[key]));
  if (!left.environment || !right.environment || !left.models.length || !right.models.length) differences.push('missing-configuration');
  const evaluation={ok:true,type:'execution',candidateId:id,version:metadata.version,sourceHash:metadata.evidenceHash,
    evidence:'observed-injection-and-versioned-attribution',trialIds:ids,baseline:on.baseline,gates:on.verified.gates,
    comparison:{status:differences.length?'incomparable':'comparable',differences,target:'candidate-skill-only'},
    benefit:differences.length?'unproven':'not-established',
    sourceEvidence:[on,off,negative].map(task=>({
      taskId:task.id,baseline:task.baseline,commit:task.acceptance.commit,diffHash:task.acceptance.diffHash,rework:task.rework,
      provider:[...new Set((task.modelCalls ?? []).filter(row=>row.phase!=='learning').map(row=>row.provider))],
      proofHash:digest({acceptance:acceptanceProjection(task),options:task.options,authorization:task.authorization,
        observations:observed(task),skill:(task.skillUse??[]).filter(row=>row.id===metadata.name),
        attribution:task===on?attribution:[]})
    }))};
  return {evaluation};
}

async function verifyExecutionReceipt(artifact,history,id) {
  const receipt=artifact.metadata.executionEvaluation;
  if (!receipt?.ok || !receipt.trialIds) return 'execution-reevaluation-required';
  const {reason,evaluation}=validateExecution(artifact,history,id,receipt.trialIds);
  if (reason) return reason;
  const saved=await readBoundedFile(join(artifact.root,'evals'),'execution.json',65536).then(JSON.parse).catch(()=>null);
  if (digest(evaluation)!==digest(receipt) || digest(saved)!==digest(receipt)) return 'execution-receipt-changed';
  if (artifact.metadata.status==='active' && evaluation.comparison.status!=='comparable') return 'experimental-approval-required';
}

export async function transitionArtifact(directory,id,action,{confirm = async()=>false, overlap = []} = {}) {
  const artifact=await readArtifact(directory,id,{allowDamaged:true});
  const {root,metadata}=artifact;
  if (artifact.damaged && action!=='revoke') {
    await markArtifactStale(artifact,'candidate-content-or-source-changed');
    throw new Error('Skill 候选完整性检查失败');
  }
  if (action === 'revoke') {
    if (!await confirm(metadata)) return metadata;
    metadata.status = 'deprecated';
  } else {
    const history=await readHistory(directory).catch(()=>null);
    if (!history) {
      await markArtifactStale(artifact,'unreadable-history');
      throw new Error('独立执行证据已失效 · unreadable-history');
    }
    const {sources,assessment,ok:historical}=historicalArtifact(artifact,history,id);
    const approved=(await readStore(directory)).entries[id]?.status==='approved';
    const ok=historical && !overlap.includes(metadata.name);
    const evaluation = { ...assessment,ok:!!ok,realSourceCount:sources.length,overlap:overlap.includes(metadata.name),version:metadata.version };
    if (action === 'evaluate') {
      if (['active','experimental','legacy-active'].includes(metadata.status) && (!ok || !approved)) {
        await markArtifactStale(artifact,'historical-evidence-changed');
      } else if (!['active','experimental','legacy-active'].includes(metadata.status)) metadata.status='evaluated';
      if (!ok || !approved) metadata.executionEvaluation = metadata.executionEvaluation ?
        {...metadata.executionEvaluation,ok:false,invalidated:'historical-evidence-changed'} : undefined;
      metadata.evaluation = evaluation;
      await atomicJson(join(root,'evals','latest.json'),evaluation);
    } else {
      const from = {approve:['evaluated'],activate:['approved','legacy-active']}[action];
      if (!from?.includes(metadata.status) || !metadata.evaluation?.ok || !ok || !approved) throw new Error('候选未通过当前评测或对应经验尚未批准');
      if (action==='activate') {
        if (!metadata.executionEvaluation?.ok) throw new Error('先提交独立执行评测，再启用候选 Skill');
        const reason=await verifyExecutionReceipt(artifact,history,id);
        if (reason) {
          await markArtifactStale(artifact,reason);
          throw new Error('独立执行证据已失效 · '+reason);
        }
      }
      const nextStatus=action==='approve' ? 'approved' :
        metadata.executionEvaluation.comparison.status==='comparable' ? 'active' : 'experimental';
      if (!await confirm({...metadata,evaluation,nextStatus})) return metadata;
      if (action==='activate') {
        const latest=await readArtifact(directory,id,{allowDamaged:true});
        const live=await readHistory(directory).catch(()=>null);
        const reason=latest.damaged?'candidate-content-or-source-changed':!live?'unreadable-history':
          digest(latest.metadata)!==digest(metadata)?'candidate-state-changed':
          await verifyExecutionReceipt(latest,live,id);
        if (reason) {
          await markArtifactStale(latest,reason);
          throw new Error('独立执行证据已失效 · '+reason);
        }
      }

      metadata.status = nextStatus;
      if (action==='activate') metadata.requiredExecution=true;
      delete metadata.invalidReason;
    }
  }
  metadata.history.push({status:metadata.status,time:new Date().toISOString()});
  await atomicJson(join(root,'metadata.json'),metadata);
  return metadata;
}

export async function evaluateArtifactExecution(directory,id,ids,{confirm = async()=>false} = {}) {
  const artifact=await readArtifact(directory,id);
  const {root,metadata}=artifact;
  if (!['approved','active','experimental','legacy-active'].includes(metadata.status)) throw new Error('先评测并批准历史经验');
  const history=await readHistory(directory);
  if ((await readStore(directory)).entries[id]?.status!=='approved') throw new Error('候选历史证据已变化，请重新评测');
  const {reason,evaluation}=validateExecution(artifact,history,id,ids);
  if (reason) throw new Error('执行证据未通过 · '+reason);
  if (!await confirm(evaluation)) return metadata;
  if (digest(metadata.executionEvaluation ?? null)!==digest(evaluation) && metadata.status!=='approved') {
    metadata.history.push({status:metadata.status,time:new Date().toISOString(),previousEvaluation:metadata.executionEvaluation});
    metadata.status='approved';
  }
  metadata.executionEvaluation=evaluation;
  metadata.history.push({status:'execution-evaluated',time:new Date().toISOString(),evaluationHash:digest(evaluation)});
  await atomicJson(join(root,'evals','execution.json'),evaluation);
  await atomicJson(join(root,'metadata.json'),metadata);
  return metadata;
}

export async function skillOptimization(directory,id) {
  const {metadata,evidence,damaged}=await readArtifact(directory,id,{allowDamaged:true});
  return {candidateId:id,targetType:'Skill',currentVersion:['active','experimental'].includes(metadata.status)?metadata.version:null,
    proposedVersion:metadata.version,problem:'已核对的修复在多个项目任务中重复出现',
    proposedChange:'仅在当前项目的匹配任务中启用版本锁定的候选 Skill',
    sourceEvidence:(evidence??[]).map(({taskId,passed})=>({taskId,...passed})),
    applicableConditions:'同项目、常规风险、同类任务、通过当前历史反例检查',
    expectedBenefit:'减少重复诊断，实际收益待连续评测',
    potentialRisk:'提示词开销、误匹配、间接引入无关修改',
    evaluationResult:{evidence:metadata.evaluation ?? null,execution:metadata.executionEvaluation ?? null},
    benefit:metadata.executionEvaluation?.benefit ?? 'unproven',
    approvalStatus:damaged?'invalid':metadata.status==='active' && !metadata.requiredExecution && !metadata.executionEvaluation?'legacy-active':metadata.status,invalidReason:metadata.invalidReason,rollbackMethod:'/dev-optimize rollback '+id};
}

export async function skillOptimizations(directory) {
  const ids=(await readdir(join(directory,'candidates')).catch(cause=>{
    if (cause.code==='ENOENT') return [];
    throw cause;
  })).filter(id=>artifactId.test(id));
  return Promise.all(ids.map(id=>skillOptimization(directory,id)));
}

export async function activeArtifacts(directory, applicable, gates, kind, trial) {
  const rows = [];
  const ids = (await readdir(join(directory,'candidates')).catch(cause=>{
    if (cause.code==='ENOENT') return [];
    throw cause;
  })).filter(id=>artifactId.test(id));
  const entries=(await readStore(directory)).entries;
  const history=await readHistory(directory).catch(()=>null);
  for (const id of ids) {
    const artifact=await readArtifact(directory,id,{allowDamaged:true}).catch(()=>undefined);
    if (!artifact || trial?.id===id && trial.variant==='off') continue;
    const {root,metadata}=artifact;
    const active=['active','experimental','legacy-active'].includes(metadata.status);
    if (!active && !(trial?.id===id && trial.variant==='on' && metadata.status==='approved')) continue;
    const entry=entries[id];
    const reason=artifact.damaged?'candidate-content-or-source-changed' :
      !history?'unreadable-history' :
      entry?.status!=='approved' || !historicalArtifact(artifact,history,id).ok?'historical-evidence-changed' :
      active && (metadata.requiredExecution || metadata.executionEvaluation) ? await verifyExecutionReceipt(artifact,history,id) : undefined;
    if (reason) {
      await markArtifactStale(artifact,reason);
      continue;
    }
    if (active && !metadata.requiredExecution && !metadata.executionEvaluation && metadata.status!=='legacy-active') {
      metadata.status='legacy-active';
      metadata.history.push({status:'legacy-active',time:new Date().toISOString()});
      await atomicJson(join(root,'metadata.json'),metadata);
    }
    if (metadata.kind!==kind || !applicable.some(row=>row.id===id) ||
      !gates.some(gate=>metadata.dependencies.includes(gate.name))) continue;
    rows.push({id:'learned-'+id,experienceId:id,name:metadata.name,path:join(root,'SKILL.md'),checkout:root,sourcePath:'SKILL.md',
      contentHash:metadata.version,commit:metadata.version,exclusive:'diagnosis',installed:true,
      activationStatus:trial?.id===id && trial.variant==='on' ? 'evaluation-trial' : metadata.status});
  }
  return rows;
}
