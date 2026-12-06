import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { overlapsPolicy } from './engineering-policy.mjs';
import { atomicJson } from './engine.mjs';
import { isWithin, validProjectFile } from './core.mjs';
import { readBoundedFile } from './revision.mjs';

export async function readCatalog() {
  return JSON.parse(await readFile(new URL('../config/skill-catalog.json', import.meta.url), 'utf8'));
}

export async function hasExecutable(command) {
  const roots = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
  for (const path of roots) {
    try {
      await access(join(path, command), constants.X_OK);
      return true;
    } catch {
      // Continue through PATH without executing an optional dependency.
    }
  }
  return false;
}

export async function resolveRegistry(catalog, bindings, kind, phase, { git, executable = hasExecutable }) {
  const approved = [], omitted = [];
  const groups = new Set();
  for (const binding of bindings) {
    const entry = catalog.skills[binding.id];
    if (!Object.hasOwn(catalog.skills, binding.id)) {
      omitted.push({ id: binding.id, reason: 'unknown-entry' });
      continue;
    }
    if (!entry.kinds.includes(kind) || !(phase === 'brief' ? ['requirements', 'design', 'planning'] : [phase]).some(stage => entry.phases.includes(stage))) continue;
    if (groups.has(entry.exclusive)) {
      omitted.push({ id: binding.id, reason: 'exclusive-group' });
      continue;
    }
    const directory = await realpath(binding.checkout).catch(() => undefined);
    if (!directory) {
      omitted.push({ id: binding.id, reason: 'checkout-missing' });
      continue;
    }
    const head = await git(directory, ['rev-parse', '--verify', 'HEAD']).catch(() => '');
    if (head.trim() !== entry.commit) {
      omitted.push({ id: binding.id, reason: 'revision-mismatch' });
      continue;
    }
    const path = await realpath(join(directory, entry.path)).catch(() => undefined);
    const status = await git(directory, ['status', '--porcelain=v1', '--untracked-files=all']).catch(() => 'error');
    if (!path || !isWithin(directory, path) || status.trim()) {
      omitted.push({ id: binding.id, reason: 'checkout-not-clean' });
      continue;
    }
    const content = await readBoundedFile(directory, entry.path, 32768).catch(() => undefined);
    const pinned = await git(directory, ['show', entry.commit + ':' + entry.path]).catch(() => undefined);
    if (content === undefined || content !== pinned) {
      omitted.push({ id: binding.id, reason: 'source-not-pinned' });
      continue;
    }
    const available = await Promise.all(entry.commands.map(executable));
    if (!available.every(Boolean)) {
      omitted.push({ id: binding.id, reason: 'optional-dependency-missing' });
      continue;
    }
    groups.add(entry.exclusive);
    approved.push({ id: binding.id, name: entry.name, path, checkout: directory, sourcePath: entry.path,
      commit: entry.commit, exclusive: entry.exclusive, roles:entry.roles, installed: true, contentHash: createHash('sha256').update(content).digest('hex') });
  }
  return { approved, omitted };
}

export async function bundledPonytail(id) {
  const catalog = await readCatalog();
  const entry = catalog.skills[id];
  if (entry?.bundled !== true) throw new Error('未登记的内置 Ponytail Skill');
  const root = fileURLToPath(new URL('../vendor/ponytail/', import.meta.url));
  const content = await readBoundedFile(root, entry.path, 32768);
  if (createHash('sha256').update(content).digest('hex') !== entry.contentHash) throw new Error('Ponytail Skill 内容校验失败');
  return { id, name: entry.name, installed: true, content, version: entry.commit, path: join(root, entry.path),
    contentHash: entry.contentHash, reason: 'bundled-pinned-source' };
}

export async function loadPhaseSkills(kind, phase, registry = { approved: [], omitted: [] }, policy = { level: 'off' }) {
  const name = phase === 'review' ? 'dev-review' : phase === 'verification' ? 'dev-verify' :
    kind === 'fix' ? 'dev-debug' : kind === 'ui' ? 'dev-ui' : 'dev-feature';
  const root = fileURLToPath(new URL('../skills/', import.meta.url));
  const content = await readBoundedFile(root, name + '/SKILL.md', 32768);
  const loaded = [{ id: name, name, version: '1.4.0', path: join(root, name, 'SKILL.md'), content,
    contentHash: createHash('sha256').update(content).digest('hex'), status: 'loaded', reason: `${kind}/${phase}` }];
  const omitted = [...registry.omitted];
  let bytes = Buffer.byteLength(content);
  const groups = new Set();
  for (const skill of registry.approved) {
    if (skill.roles?.length && policy.role && !skill.roles.includes(policy.role)) {
      omitted.push({ id:skill.id, reason:'role-mismatch' });
      continue;
    }
    if (groups.has(skill.exclusive)) {
      omitted.push({ id: skill.id, reason: 'exclusive-group' });
      continue;
    }
    if (overlapsPolicy(skill, policy)) {
      omitted.push({ id: skill.id, reason: 'policy-overlap' });
      continue;
    }
    const source = await readBoundedFile(skill.checkout, skill.sourcePath, 32768).catch(() => undefined);
    if (source === undefined || createHash('sha256').update(source).digest('hex') !== skill.contentHash) {
      omitted.push({ id: skill.id, reason: 'source-changed' });
    } else if (/^disable-model-invocation:\s*true\s*$/m.test(source)) {
      omitted.push({ id: skill.id, reason: 'automatic-invocation-disabled' });
    } else if (loaded.some(row => row.name === skill.name)) {
      omitted.push({ id: skill.id, reason: 'duplicate-name' });
    } else if (bytes + Buffer.byteLength(source) > 32768) {
      omitted.push({ id: skill.id, reason: 'context-budget' });
    } else {
      if (skill.exclusive) groups.add(skill.exclusive);
      bytes += Buffer.byteLength(source);
      loaded.push({ ...skill, content: source, version: skill.commit, status: 'loaded', reason: `${kind}/${phase}:pinned-binding` });
    }
  }
  if (phase === 'review' && policy.level !== 'off') {
    const source = await bundledPonytail('ponytail-review');
    const rubric = /^## 2\. Look for\n([\s\S]+?)^## 3\./m.exec(source.content)?.[1]?.trim();
    if (!rubric) throw new Error('Ponytail 审查规则缺失');
    if (bytes + Buffer.byteLength(rubric) <= 32768) loaded.push({ ...source, content: rubric,
      contentHash: createHash('sha256').update(rubric).digest('hex'), reason: 'bundled-review-rubric' });
    else omitted.push({ id: source.id, reason: 'context-budget' });
  }
  return { loaded, omitted };
}

const hash = text => createHash('sha256').update(text).digest('hex');
const managedId = /^[a-z][a-z0-9-]{0,63}$/;
const revisionId = /^[a-f0-9]{40}\.[a-f0-9]{64}$/;

export async function installedSkills(directory) {
  const root = await realpath(directory).catch(cause => {
    if (cause.code !== 'ENOENT') throw cause;
  });
  if (!root) return {};
  if (root !== directory) throw new Error('Skill 存储目录不能经过链接');
  const exists = await lstat(join(directory,'skills-installed.json')).then(() => true,cause => {
    if (cause.code === 'ENOENT') return false;
    throw cause;
  });
  if (!exists) return {};
  const contents = await readBoundedFile(directory, 'skills-installed.json', 512 * 1024);
  const state = JSON.parse(contents);
  if (!state || Array.isArray(state) || typeof state !== 'object') throw new Error('Skill 安装记录无效');
  return state;
}

async function checkInstalled(directory, id, record) {
  if (!managedId.test(id) || !record || !revisionId.test(record.revision)) throw new Error('Skill 版本不可用');
  const root = join(directory, 'skill-versions', id, record.revision);
  if (await realpath(root) !== root) throw new Error('Skill 安装目录不能经过链接');
  const manifest = JSON.parse(await readBoundedFile(root,'metadata.json',32768));
  if (manifest.id !== id || manifest.revision !== record.revision ||
      manifest.commit + '.' + hash(JSON.stringify(manifest.files)) !== record.revision ||
      hash(JSON.stringify(manifest)) !== record.manifestHash) throw new Error('Skill 安装记录不匹配');
  for (const [file, expected] of Object.entries(manifest.files)) {
    if (hash(await readBoundedFile(root,file,65536)) !== expected) throw new Error('Skill 文件完整性检查失败');
  }
  return { root, manifest };
}

export async function manageSkill(directory, catalog, { id, action, checkout, revision }, { git, executable = hasExecutable, confirm }) {
  if (!managedId.test(id) || !Object.hasOwn(catalog.skills,id)) throw new Error('未登记的 Skill');
  const entry = catalog.skills[id], lock = entry.installLock;
  const state = await installedSkills(directory);
  const previous = state[id] ?? { active:null, versions:[], history:[] };
  // An upgrade from 1.4.0 can infer the cursor from the active or last disabled version.
  const previousRevision = previous.active?.revision ?? previous.history.findLast(row => row.action === 'uninstall')?.before?.revision;
  const pointer = previous.pointer ?? previous.versions.findIndex(row => row.revision === previousRevision);
  let next;
  const conflicts = () => Object.entries(state).filter(([key,slot]) => key !== id && slot.active &&
    (catalog.skills[key]?.name === entry.name || entry.exclusive && catalog.skills[key]?.exclusive === entry.exclusive)).map(([key])=>key);
  const checkConflicts = () => {
    const blocked = conflicts();
    if (blocked.length) throw new Error('同一范围已启用重名或同组 Skill：' + blocked.join(', '));
  };
  if (action === 'install' || action === 'update') {
    if (!lock || entry.bundled || !['MIT','Apache-2.0'].includes(entry.license) ||
      !/^[a-f0-9]{40}$/.test(entry.commit) || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(entry.repo) ||
      !isAbsolute(checkout ?? '')) throw new Error('该来源没有可安装的固定版本，或缺少绝对检出目录');
    if (action === 'update' && !previous.active) throw new Error('请先安装 Skill');
    const folder = await realpath(checkout);
    const expectedOrigin = 'https://github.com/' + entry.repo;
    const origin = (await git(folder,['config','--local','--get','remote.origin.url'])).trim();
    if (![expectedOrigin,expectedOrigin+'.git'].includes(origin) ||
        (await git(folder,['rev-parse','--verify','HEAD'])).trim() !== entry.commit) {
      throw new Error('来源或固定 Git Commit 不匹配');
    }
    const slash = entry.path.lastIndexOf('/') + 1;
    const sources = Object.entries(lock.files).map(([path, expected]) => [path,path.slice(slash),expected]);
    sources.push([lock.licensePath, 'LICENSE', lock.licenseHash]);
    if (!sources.some(([path]) => path === entry.path) || sources.length > 16 ||
        sources.some(([path,target,expected]) => !validProjectFile(path.replace(/^\.pi\//,'pi/')) || !validProjectFile(target) ||
          !/^[a-f0-9]{64}$/.test(expected)) || new Set(sources.map(([,target])=>target)).size !== sources.length) {
      throw new Error('Skill 文件锁格式无效');
    }
    const files = Object.fromEntries(sources.map(([,target,expected])=>[target,expected]));
    const manifest = { id, name: entry.name, repo: entry.repo, license: entry.license, commit: entry.commit, files,
      revision: entry.commit + '.' + hash(JSON.stringify(files)) };
    next = { revision: manifest.revision, manifestHash: hash(JSON.stringify(manifest)) };
    if (previous.active?.revision === next.revision) {
      await checkInstalled(directory,id,previous.active);
      return previous;
    }
    const dependencies = await Promise.all(entry.commands.map(async command => ({command,available:await executable(command)})));
    checkConflicts();
    if (!await confirm({ action, id, from:origin, commit:entry.commit, license:entry.license, files, dependencies, scope:directory })) return previous;
    const documents = new Map();
    for (const [path,target,expected] of sources) {
      const content = await git(folder,['show',entry.commit+':'+path]);
      if (Buffer.byteLength(content)>65536 || hash(content)!==expected) throw new Error('Skill 或许可证内容与固定版本不符');
      documents.set(target,content);
    }
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(documents.get('SKILL.md') ?? '')?.[1];
    if (!front || !front.split(/\r?\n/).includes('name: '+entry.name)) throw new Error('Skill 名称或头部格式无效');
    const root = join(directory,'skill-versions',id);
    await mkdir(root,{recursive:true,mode:0o700});
    if (await realpath(root) !== root) throw new Error('Skill 存储目录不能经过链接');
    if (previous.versions.some(version=>version.revision===next.revision)) await checkInstalled(directory,id,next);
    else {
      const staging = await mkdtemp(join(root,'.write-'));
      try {
        for (const [file,body] of documents) {
          await mkdir(dirname(join(staging,file)),{recursive:true,mode:0o700});
          await writeFile(join(staging,file),body,{flag:'wx',mode:0o600});
        }
        await atomicJson(join(staging,'metadata.json'),manifest);
        try { await rename(staging, join(root,next.revision)); }
        catch (cause) {
          if (!['EEXIST','ENOTEMPTY'].includes(cause.code)) throw cause;
          await checkInstalled(directory,id,next);
        }
      } finally { await rm(staging,{recursive:true,force:true}); }
    }
  } else {
    if (!['rollback','uninstall','restore','activate','needs-review','deprecate'].includes(action)) throw new Error('未知 Skill 操作');
    if (action === 'uninstall' && !previous.active) return previous;
    if (action === 'rollback' && (!previous.active || pointer < 1)) throw new Error('没有更早的已安装版本');
    if (action === 'restore' && previous.active) throw new Error('Skill 已启用');
    if (['needs-review','deprecate'].includes(action) && !previous.active) throw new Error('请先安装 Skill');
    next = ['needs-review','deprecate'].includes(action) ? previous.active : action === 'rollback' ? previous.versions[pointer - 1] :
      action === 'restore' ? previous.versions[pointer] :
      action === 'activate' ? previous.versions.find(row => row.revision === revision) : null;
    if (action !== 'uninstall') {
      checkConflicts();
      await checkInstalled(directory,id,next);
    }
    if (!await confirm({action,id,scope:directory,previous:previous.active?.revision,next:next?.revision})) return previous;
  }
  const versions = next && !previous.versions.some(row => row.revision === next.revision) ?
    [...previous.versions,next] : previous.versions;
  const lifecycle = action==='needs-review' ? 'needs-review' : action==='deprecate' ? 'deprecated' : next ? 'active' : 'installed';
  const slot = { active:next, versions, lifecycle,
    pointer: next ? versions.findIndex(row => row.revision === next.revision) : pointer,
    history:[...previous.history,{action,lifecycle,before:previous.active,after:next,time:new Date().toISOString()}] };
  Object.defineProperty(state,id,{value:slot,enumerable:true,configurable:true});
  await atomicJson(join(directory,'skills-installed.json'), state);
  return slot;
}

export async function managedRegistry(catalog, directory, kind, phase, allowed) {
  const approved = [], omitted = [];
  for (const [id,{active,lifecycle}] of Object.entries(await installedSkills(directory))) {
    const entry = catalog.skills[id];
    if (!active || ['needs-review','deprecated'].includes(lifecycle) || allowed && !allowed.includes(id) || !entry?.kinds.includes(kind) ||
      !(phase === 'brief' ? ['requirements','design','planning'] : [phase]).some(stage=>entry.phases.includes(stage))) continue;
    try {
      const { root, manifest } = await checkInstalled(directory,id,active);
      if (manifest.name !== entry.name || manifest.repo !== entry.repo || manifest.license !== entry.license) throw new Error('source-changed');
      if (!(await Promise.all(entry.commands.map(hasExecutable))).every(Boolean)) {
        omitted.push({ id, reason:'optional-dependency-missing' });
        continue;
      }
      approved.push({ id,name:entry.name,checkout:root,path:join(root,'SKILL.md'),sourcePath:'SKILL.md',installed:true,
        commit:manifest.commit,contentHash:manifest.files['SKILL.md'],exclusive:entry.exclusive,roles:entry.roles });
    } catch { omitted.push({ id, reason:'installed-integrity-failed' }); }
  }
  return { approved, omitted };
}
