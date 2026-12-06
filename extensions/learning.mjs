import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readBoundedFile } from './revision.mjs';
import { noteBasename, safeNote, validProjectFile } from './core.mjs';

export function deriveCandidate(task) {
  const failedGates = new Map();
  for (const run of task.runs) {
    for (const row of run.rows) {
      if (!row.ok) failedGates.set(row.name, (failedGates.get(row.name) ?? 0) + 1);
    }
  }
  const repeatedGate = [...failedGates].find(([, times]) => times >= 2);
  const correction = (task.corrections ?? []).find(item =>
    task.corrections.filter(other => other === item).length >= 2);
  const type = correction ? 'rule' : 'note';
  const signal = correction ? `重复人工纠正：${correction}` :
    repeatedGate ? `统计提醒，门禁重复失败：${repeatedGate[0]}` : '由已通过的门禁和批准的审查提取经验。';
  const gates = task.runs.at(-1)?.rows.filter(row => row.ok).map(row => row.name).join('、') ?? '';
  return { type, signal, gates, git: task.verified.commit };
}

export async function writeApprovedCandidate(folder, task, note) {
  if (!safeNote(note.trim())) throw new Error('经验内容不符合脱敏或长度要求');
  const candidate = task.learningCandidate ?? deriveCandidate(task);
  if (!safeNote(candidate.signal)) throw new Error('候选摘要不符合脱敏或长度要求');
  const hash = createHash('sha256').update(JSON.stringify([candidate.type, candidate.signal, note.trim()])).digest('hex');
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
  const prior = (await readdir(folder, { withFileTypes: true })).find(item => item.isFile() &&
    noteBasename(item.name) && item.name.endsWith(id + '.md'));
  if (prior) return { name: prior.name, duplicate: true };
  const date = task.events[0].time.slice(0, 10);
  const name = `${date}-${id}.md`;
  const markdown = [
    '# 已批准的工程经验', '', '候选类型 ' + candidate.type, '版本 1', '任务 ' + task.id,
    'Git ' + candidate.git, '通过的门禁 ' + candidate.gates, '',
    candidate.signal, '', note.trim(), '',
    '依次核对适用任务和反例，再决定是否把此经验转成可执行文件。'
  ].join('\n') + '\n';
  await writeFile(join(folder, name), markdown, { flag: 'wx', mode: 0o600 });
  return { name, duplicate: false };
}

const debtFields = ['solution', 'limitation', 'reason', 'upgradeWhen'];
export function validateDebt(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['file', 'line', 'status', ...debtFields].includes(key)) ||
      !validProjectFile(input.file) || !Number.isSafeInteger(input.line) || input.line < 1 ||
      !['open', 'planned', 'resolved'].includes(input.status) ||
      !debtFields.every(key => typeof input[key] === 'string' && !/[\x00-\x1f\x7f]/.test(input[key]) && safeNote(input[key].trim()))) {
    throw new Error('技术债须提供项目文件、行号、脱敏的 solution、limitation、reason、upgradeWhen 和状态');
  }
  return { file: input.file, line: input.line, status: input.status,
    ...Object.fromEntries(debtFields.map(key => [key, input[key].trim()])) };
}

export async function writeApprovedDebt(folder, task, debt) {
  const rows = task.runs.at(-1).rows.map(({ name, exitCode }) => ({ name, exitCode }));
  const hash = createHash('sha256').update(JSON.stringify([task.id, task.verified, debt])).digest('hex');
  const id = hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-' + hash.slice(12, 16) + '-' + hash.slice(16, 20) + '-' + hash.slice(20, 32);
  const name = task.events[0].time.slice(0, 10) + '-' + id + '.md';
  const values = [task.id, task.verified.commit, task.verified.diffHash, task.verified.gates, task.verified.verificationRound, debt.file, debt.line, debt.status];
  const headings = ['task_id', 'git_commit', 'diff_hash', 'gate_signature', 'verification_round', 'file', 'line', 'status'];
  const properties = headings.map((key, index) => key + ': ' + JSON.stringify(values[index]));
  const text = ['---', ...properties, 'tags: [pi-dev, technical-debt]', '---', '', '# 已确认技术债', '',
    '## 临时解决方案', debt.solution, '', '## 当前限制', debt.limitation, '', '## 采用理由', debt.reason, '',
    '## 升级条件', debt.upgradeWhen, '', '## 验证结果', ...rows.map(row => '- ' + row.name + ' · exit ' + row.exitCode), ''
  ].join('\n');
  try {
    await writeFile(join(folder, name), text, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST' || await readBoundedFile(folder, name) !== text) throw error;
  }
  return { name, ...debt, commit: task.verified.commit, diffHash: task.verified.diffHash };
}

const knowledgeKinds = new Set(['project','adr','glossary','constraint','lesson','debt','experience','skill-candidate','automation-candidate']);
const knowledgeFile = name => typeof name === 'string' && validProjectFile(name) && !name.includes('/') && /\.md$/i.test(name);
const knowledgeTerms = terms => Array.isArray(terms) && terms.length > 0 && terms.length <= 6 &&
  terms.every(term => typeof term === 'string' && term.length <= 50 && safeNote(term) && !/[\x00-\x1f]/.test(term));
const knowledgeHash = content => createHash('sha256').update(content).digest('hex');

export async function knowledgeApproval(folder, {file, kind, terms} = {}) {
  if (!knowledgeFile(file) || !knowledgeKinds.has(kind) || !knowledgeTerms(terms)) throw new Error('需要项目内 Markdown 文件、知识类型及 1–6 个相关词');
  const content = await readBoundedFile(folder,file,12000);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content)) throw new Error('知识笔记必须为普通文本');
  return { record:{ file,kind,terms:[...new Set(terms.map(term=>term.trim().toLowerCase()))],version:knowledgeHash(content) }, content };
}

export async function knowledgeIndex(directory) {
  try {
    const state = JSON.parse(await readFile(join(directory,'knowledge.json'),'utf8'));
    if (Array.isArray(state) && state.length <= 100) return state;
    throw new Error('知识审批索引无效');
  } catch (cause) {
    if (cause.code === 'ENOENT') return [];
    throw cause;
  }
}

export async function relevantKnowledge(folder, index, taskText, maxBytes = 2200) {
  if (!folder) return [];
  const matches = [];
  const query = taskText.toLowerCase();
  for (const entry of index) {
    if (!knowledgeFile(entry.file) || !knowledgeKinds.has(entry.kind) || !knowledgeTerms(entry.terms)) continue;
    const terms = entry.terms.filter(term => query.includes(term));
    if (!terms.length) continue;
    const text = await readBoundedFile(folder,entry.file,12000).catch(()=>null);
    if (!text || knowledgeHash(text) !== entry.version) continue;
    const blocks = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'').replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g,'')
      .split(/\r?\n\s*\r?\n/).map(block=>block.trim()).filter(block=>
        block.length <= 450 && safeNote(block) && !/^[<>!#]/.test(block));
    const paragraphs = blocks.map(body => ({body,score:terms.filter(term=>body.toLowerCase().includes(term)).length}))
      .filter(row=>row.score>0).sort((a,b)=>b.score-a.score);
    if (paragraphs.length) matches.push({ source:entry.file, version:entry.version, kind:entry.kind,
      score:terms.length+paragraphs[0].score, excerpt:paragraphs[0].body });
  }
  matches.sort((a,b)=>b.score-a.score || a.source.localeCompare(b.source));
  let bytes = 0;
  return matches.filter(row => {
    bytes += Buffer.byteLength(JSON.stringify(row));
    return bytes <= maxBytes;
  }).slice(0,4);
}
