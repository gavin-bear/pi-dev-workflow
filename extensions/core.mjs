import { realpath, lstat, readdir, stat } from 'node:fs/promises';
import { ponytailLevels, ponytailRoles, rolePolicy } from './engineering-policy.mjs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export const roles = {
  scout: '识别最关键的调查方向，列出可验证的假设',
  architect: '设计最小实现与迁移步骤，指出兼容性风险',
  reviewer: '独立列出验收反例、回归风险和复查证据',
  designer: '列出交互状态、响应式与可访问性验收项',
  worker: '实现并验证需求'
};

const profiles = ['auto','backend','frontend','fullstack','cli','data','automation','infrastructure'];
const capabilityModes = ['auto','on','off'];
const specialties = {
  browser: ['playwright-cli','agent-browser'],
  visual: ['dev-ui','modern-web','modern-web-guidance','ui-ux','ui-ux-pro-max','impeccable']
};
const uiFile = path => !/^(?:docs|scripts)\//.test(path) && /(?:\.(?:tsx|jsx|vue|svelte|html?|css|scss)$|(?:^|\/)(?:frontend|web|client)\/.*\.[cm]?[jt]s$)/i.test(path);
const backendFile = path => /(?:\.(?:java|kt|go|cs)$|^(?:pom\.xml|go\.mod|build\.gradle(?:\.kts)?|pyproject\.toml|requirements\.txt)$|(?:^|\/)(?:backend|server|api)\/.*\.[cm]?[jt]s$)/i.test(path);
const uiIntent = /(?:前端|网页|页面(?:布局|交互|渲染|样式)|界面|表单|按钮|可访问性|浏览器|\b(?:css|ui|browser|playwright|responsive|frontend|web page|e2e|accessibility|keyboard)\b)/i;
const apiIntent = /(?:后端|接口|数据库|\b(?:backend|api|database|server[- ]side)\b)/i;

export async function projectInventory(cwd) {
  const root = (await readdir(cwd,{withFileTypes:true})).filter(row=>row.isDirectory() || row.isFile());
  const nested = await Promise.all(root.filter(row=>row.isDirectory() &&
    /^(?:apps|packages|src|web|frontend|backend|client|server|infra|public)$/.test(row.name)).slice(0,10).map(async row=>
    (await readdir(resolve(cwd,row.name),{withFileTypes:true})).filter(entry=>entry.isFile())
      .slice(0,128).map(entry=>row.name+'/'+entry.name)));
  return [...root.map(row=>row.name),...nested.flat()];
}

export const isBrowserGate = gate => gate.capability==='browser' || (gate.argv ?? []).some(arg=>
  /(?:^|\/)(?:playwright(?:-cli)?|agent-browser)(?:\.js)?$|(?:^|\/)browser-(?:behavior|regression-gate)\.mjs$|(?:^|\/)playwright-gate\.mjs$/.test(arg));

export function projectCapabilities(options, config, cwd, files, plan) {
  const project = config.projects?.[cwd];
  const selected = options.profile ?? project?.profile ?? 'auto';
  const web = files.some(uiFile) || files.some(path=>/(?:^|\/)(?:vite|next|nuxt|vue)\.config\./.test(path));
  const server = files.some(backendFile);
  const detection = web && server ? 'fullstack' : web ? 'frontend' :
    files.some(path=>/^(?:infra|terraform|ansible|k8s)$|\.tf$/.test(path)) ? 'infrastructure' :
    files.some(path=>/^(?:warehouse|dbt_project\.yml|dags)$/.test(path)) ? 'data' :
    files.includes('bin') || files.includes('cmd') ? 'cli' : server || files.includes('package.json') ? 'backend' :
    files.some(path=>/\.(?:py|sh)$/.test(path)) ? 'automation' : 'unknown';
  const profile = selected === 'auto' ? detection : selected;
  const text=options.taskText ?? '';
  const ui = options.task === 'ui' || uiIntent.test(text) ||
    (plan.kind === 'ui' && !apiIntent.test(text) && ['frontend','fullstack'].includes(profile));
  const settings = Object.fromEntries(['browser','visual','herdr'].map(key=>[key,
    project?.capabilities?.[key] === 'off' || options.capabilities?.[key] === 'off' ? 'off' :
      options.capabilities?.[key] ?? project?.capabilities?.[key] ?? 'auto']));
  const capability = (name, relevant) => ({mode:settings[name],eligible:settings[name]!=='off' && relevant,
    reason:settings[name]==='off'?'explicitly-disabled':relevant?'task-match':'no-relevant-task-evidence'});
  const formal = !!options.requiredBrowser || (config.gates?.[cwd] ?? []).some(isBrowserGate);
  return { profile, profileSource:selected==='auto'?'project-files':'operator', taskType:plan.kind, ui,
    browser:capability('browser',ui || formal),visual:capability('visual',ui),
    herdr:capability('herdr',true) };
}

export function allowsSpecialty(id, capabilities, {files, phase} = {}) {
  if (!capabilities) return true;
  if (specialties.browser.includes(id)) return false; // Raw upstream CLI instructions require a separate guarded tool.
  if (!specialties.visual.includes(id)) return true;
  const relevant = capabilities.visual.mode !== 'off' && (files?.length ? files.some(uiFile) : capabilities.visual.eligible);
  return relevant && (id !== 'impeccable' || !phase || phase === 'review') &&
    (!['ui-ux','ui-ux-pro-max'].includes(id) || !phase || ['brief','requirements','design'].includes(phase));
}

export function browserFiles(capabilities, config, cwd, files, worker = false) {
  if (capabilities?.browser.mode === 'off' || (!worker && !capabilities?.browser.eligible)) return [];
  return (config.projects?.[cwd]?.browser?.files ?? []).filter(file=>files.includes(file));
}

export const browserRoute = value => typeof value==='string' && value.length<=200 &&
  /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(value);

function validBrowserServer(server) {
  const boundedInt = (value,min,max) => Number.isSafeInteger(value) && value>=min && value<=max;
  return server && Object.keys(server).every(key=>['argv','inputs','port','ready','routes','startupMs','lifetimeMs','reuseExisting'].includes(key)) &&
    (server.reuseExisting===undefined || typeof server.reuseExisting==='boolean') &&
    Array.isArray(server.argv) && server.argv.length>=2 && server.argv.length<=20 && isAbsolute(server.argv[0]) &&
    server.argv.every(value=>typeof value==='string' && value.length<=512 && !/[\x00-\x1f\x7f]/.test(value)) &&
    Array.isArray(server.inputs) && server.inputs.length>=1 && server.inputs.length<=12 && server.inputs.every(validProjectFile) &&
    Array.isArray(server.routes) && server.routes.length>=1 && server.routes.length<=12 && server.routes.every(browserRoute) &&
    browserRoute(server.ready) && boundedInt(server.port,1024,65535) &&
    boundedInt(server.startupMs,1000,60000) && boundedInt(server.lifetimeMs,server.startupMs,180000);
}

export function browserContract(capabilities, task, gates) {
  if (capabilities.browser.mode === 'off' && (task.options?.requiredBrowser || task.requiredBrowserGate ||
    task.outputs?.requirements?.browserGate || task.requiredProjectBrowserGates?.length || gates.some(isBrowserGate))) {
    throw new Error('浏览器能力已明确关闭，但当前验收合同包含必要浏览器门禁。请操作者确认并调整能力配置或重新批准任务合同。');
  }
}

const skills = {
  feature: 'dev-feature',
  fix: 'dev-debug',
  ui: 'dev-ui',
  review: 'dev-review',
  refactor: 'dev-feature',
  docs: 'dev-feature'
};

export function parseArgs(args) {
  const modes = new Set(['fast', 'quality', 'eco']);
  const kinds = Object.keys(skills);
  const options = { mode: 'normal', single: false, dry: false };
  let rest = args.trim();
  while (rest.startsWith('--')) {
    const [flag] = rest.split(/\s+/);
    rest = rest.slice(flag.length).trimStart();
    if (flag === '--') break;
    if (modes.has(flag.slice(2))) {
      if (options.mode !== 'normal') throw new Error('每次只使用一种成本模式');
      options.mode = flag.slice(2);
    } else if (['--auto', '--guided', '--manual'].includes(flag)) {
      if (options.runMode) throw new Error('每次只使用一种运行方式');
      options.runMode = flag.slice(2);
    } else if (flag === '--single') options.single = true;
    else if (flag.startsWith('--profile=') && profiles.includes(flag.slice(10))) options.profile=flag.slice(10);
    else if (/^--(?:browser|visual|herdr)=(?:auto|on|off)$/.test(flag)) {
      const [key,value]=flag.slice(2).split('=');
      options.capabilities ??= {};
      if (Object.hasOwn(options.capabilities,key)) throw new Error('每项专项能力只能指定一次');
      options.capabilities[key]=value;
    }
    else if (/^--require-browser=web-[a-f0-9]{12}$/.test(flag)) {
      if (options.requiredBrowser) throw new Error('每次任务只可指定一个候选浏览器门禁');
      options.requiredBrowser=flag.slice('--require-browser='.length);
    }
    else if (/^--(?:trial-skill|without-skill)=[a-f0-9]{12}$/.test(flag)) {
      if (options.skillTrial) throw new Error('一次试验只能指定一个候选 Skill');
      const [variant,id]=flag.slice(2).split('=');
      options.skillTrial={ id, variant:variant==='trial-skill'?'on':'off' };
    }
    else if (flag === '--dry-run') options.dry = true;
    else if (/^--model=[^\s/]+\/[^\s]+$/.test(flag)) options.model = flag.slice(8);
    else if (/^--thinking=(off|minimal|low|medium|high|xhigh)$/.test(flag)) options.thinking = flag.slice(11);
    else if (flag.startsWith('--task=') && kinds.includes(flag.slice(7))) options.task = flag.slice(7);
    else if (/^--(?:team|advisor)=(chain|swarm|arena)$/.test(flag)) options.team = flag.split('=')[1];
    else throw new Error('不支持的 /dev 参数');
  }
  return { ...options, taskText: rest };
}

export function route(options, config) {
  const text = options.taskText;
  const kind = options.task ?? (
    /审查|代码评审|\breview\b/i.test(text) ? 'review' :
    /报错|回归|修复|崩溃|\bbug\b|\bfix\b/i.test(text) ? 'fix' :
    /页面|前端|可访问性|\bui\b|\bcss\b/i.test(text) ? 'ui' :
    /重构|\brefactor\b/i.test(text) ? 'refactor' :
    /文档|\bdocs\b|readme/i.test(text) ? 'docs' : 'feature'
  );
  const risk = /支付|资金|鉴权|权限|认证|数据库迁移|生产环境|敏感数据|凭据|不可逆|核心业务|跨模块重大|auth|payment|migration|credential|sensitive data|irreversible|production/i.test(text);
  const alternatives = /多方案|方案对比|compare (?:multiple )?(?:options|approaches)/i.test(text);
  const parallel = /独立模块|根因不明|independent modules|unknown root cause/i.test(text);
  const complex = risk || parallel || alternatives || /跨模块|多个模块|兼容性|cross[- ]module|compatibility|redesign|refactor/i.test(text);
  const lightweight = !complex && !['refactor', 'review'].includes(kind) && text.length <= 100 &&
    !/并(?:实现|开发|新增|添加)|全新.*模块|并且|同时|以及|[；;\n]| and |改造|新增.*功能/i.test(text) &&
    /修改.*(?:文案|错别字)|更新.*(?:文案|标签)|update (?:the )?(?:fixture )?(?:caption|label)|fix (?:a |the )?typo/i.test(text);
  let team = 'single';
  if (config.delegation && !options.single && !['fast', 'eco'].includes(options.mode)) {
    const highThreshold = rolePolicy(config, 'orchestrator', 'planning', kind).level !== 'off';
    team = options.team ?? (alternatives ? 'arena' : parallel ? 'swarm' :
      complex || (!highThreshold && options.mode === 'quality') ? 'chain' : 'single');
  }
  const delegates = team === 'chain' ? [kind === 'ui' ? 'designer' : 'architect', 'reviewer'] :
    team === 'swarm' ? ['scout', kind === 'ui' ? 'designer' : 'reviewer'] :
    team === 'arena' ? ['architect', 'architect'] : [];
  const main = kind === 'review' ? 'reviewer' : 'worker';
  const selectedSkills = [...new Set([skills[kind], 'dev-verify', ...(config.extraSkills?.[kind] ?? [])])];
  return { kind, risk, team, delegates, main, skills: selectedSkills, lightweight, execution: 'single' };
}

export const riskyPath = path => /(?:auth|security|permission|payment|migrat|凭据|鉴权|权限|支付)/i.test(path);

// Heuristics over changed lines. They only ever raise risk, and name the rule instead of quoting the match.
const contentRisks = [
  ['schema-change', /\b(?:DROP|TRUNCATE|ALTER)\s+(?:TABLE|DATABASE|COLUMN)\b/i],
  ['credential', /passw(?:or)?d|credential|secret|api[_-]?key|access[_-]?token|private[_-]?key|凭据|密钥/i],
  ['access-control', /authenticat|authoriz|permission|\b(?:chmod|chown|GRANT|REVOKE)\b|鉴权|权限|认证/i],
  ['payment', /payment|billing|refund|支付|资金|退款/i]
];
export const riskSignals = (files, changedText) => [
  ...files.filter(riskyPath).map(value => ({ kind: 'path', value })),
  ...contentRisks.filter(([, pattern]) => pattern.test(changedText)).map(([value]) => ({ kind: 'diff', value }))
];

// Trim unchanged context from both ends. Include removed lines as well as additions.
export function proposedRisk(paths, previous, next) {
  if (previous === next) return riskSignals(paths, '');
  const before = previous.split('\n'), after = next.split('\n');
  let start = 0, endBefore = before.length, endAfter = after.length;
  while (start < endBefore && start < endAfter && before[start] === after[start]) start++;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return riskSignals(paths, [...before.slice(start, endBefore), ...after.slice(start, endAfter)].join('\n'));
}

export function raiseRisk(task, signals, phase) {
  const known = new Set((task.riskEvidence ?? []).map(({ kind, value }) => kind + ':' + value));
  const added = signals.filter(({ kind, value }) => !known.has(kind + ':' + value));
  if (!added.length) return;
  task.risk = true;
  task.riskEvidence = [...task.riskEvidence ?? [], ...added.map(signal => ({ ...signal, phase, time: new Date().toISOString() }))];
}

export const modelKey = model => model ? model.provider + '/' + model.id : '无';

export function eligible(available, scoped, providers) {
  const scopedIds = new Set(scoped.map(entry => modelKey(entry.model)));
  return available.filter(model =>
    (!scopedIds.size || scopedIds.has(modelKey(model))) &&
    (!providers.length || providers.includes(model.provider))
  );
}

function modelRoleLineage(role, inheritance = {}) {
  const result = [], visited = new Set(), active = new Set();
  const visit = name => {
    if (active.has(name)) throw new Error('roleInheritance 存在循环继承');
    if (visited.has(name)) return;
    active.add(name);
    result.push(name);
    const parents = Object.hasOwn(inheritance, name) ? inheritance[name] : [];
    // Explicit parents are additive: a worker-N cannot drop the worker baseline.
    for (const parent of [...parents, ...(/^worker-\d+$/.test(name) ? ['worker'] : [])]) visit(parent);
    active.delete(name);
    visited.add(name);
  };
  visit(role);
  return result;
}

function validateRoleRouting(config) {
  const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const isRole = value => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value);
  const isList = value => Array.isArray(value) && value.every(item =>
    typeof item === 'string' && item.trim().length > 0 && item === item.trim());
  if ('roleInheritance' in config) {
    if (!isObject(config.roleInheritance) || Object.entries(config.roleInheritance).some(([role, parents]) =>
      !isRole(role) || !Array.isArray(parents) || !parents.every(isRole))) {
      throw new Error('roleInheritance 须按角色配置父角色名称数组');
    }
    for (const role of Object.keys(config.roleInheritance)) modelRoleLineage(role, config.roleInheritance);
  }
  if ('rolePolicies' in config && (!isObject(config.rolePolicies) ||
    Object.entries(config.rolePolicies).some(([role, policy]) => !isRole(role) || !isObject(policy) ||
      Object.keys(policy).some(key => !['allowProviders', 'privacy', 'maxCostUsd', 'permissions', 'minContextWindow', 'thinking'].includes(key)) ||
      ('allowProviders' in policy && !isList(policy.allowProviders)) ||
      ('minContextWindow' in policy && (!Number.isSafeInteger(policy.minContextWindow) || policy.minContextWindow < 1)) ||
      ('thinking' in policy && !levels.includes(policy.thinking)) ||
      ('privacy' in policy && !['any', 'private'].includes(policy.privacy)) ||
      ('maxCostUsd' in policy && (!Number.isFinite(policy.maxCostUsd) || policy.maxCostUsd < 0)) ||
      ('permissions' in policy && !isList(policy.permissions))))) {
    throw new Error('rolePolicies 须配置 allowProviders 数组、privacy(any/private)、非负 maxCostUsd 或 permissions 标签数组');
  }
}

const levels = ['off','minimal','low','medium','high','xhigh'];
export function roleThinking(role, config) {
  const minimum = Math.max(0,...modelRoleLineage(role,config.roleInheritance).map(name =>
    levels.indexOf(config.rolePolicies?.[name]?.thinking)));
  return levels[minimum];
}
export function effectiveThinking(model, role, config, scoped, preference) {
  if (!model.reasoning) return 'off';
  const entry = scoped?.find(row => modelKey(row.model) === modelKey(model));
  const requested = entry?.thinkingLevel ?? preference ?? (['architect','reviewer','security-reviewer'].includes(role) ? 'high' : 'medium');
  return levels[Math.max(levels.indexOf(requested), levels.indexOf(roleThinking(role,config)))];
}

export function chooseModel(models, current, config, { mode, kind, role, model, fallback = true, estimatedTokens, requiredCapabilities = [], minContextWindow = 0, thinking, discover = false, scopedModels = [], onSelect }) {
  // Validate even direct callers; invalid policies must never silently route a model.
  validateRoleRouting(config);
  const lineage = modelRoleLineage(role, config.roleInheritance);
  const choices = lineage.flatMap(name => [
    ...(config.models?.byMode?.[mode]?.[name] ?? []),
    ...(config.models?.byTask?.[kind]?.[name] ?? []),
    ...(config.models?.byRole?.[name] ?? [])
  ]);
  const policies = lineage.flatMap(name => config.rolePolicies?.[name] ? [config.rolePolicies[name]] : []);
  minContextWindow = Math.max(minContextWindow, ...policies.map(policy => policy.minContextWindow ?? 0));
  const minimumThinking = roleThinking(role,config);
  const required = [
    ...requiredCapabilities,
    ...lineage.flatMap(name => config.modelRequirements?.roles?.[name] ?? []),
    ...(config.modelRequirements?.tasks?.[kind] ?? []),
    // Permissions are eligibility tags, not runtime tool grants.
    ...policies.flatMap(policy => policy.permissions ?? []),
    ...(policies.some(policy => policy.privacy === 'private') ? ['private'] : [])
  ];
  const maxCostUsd = Math.min(...policies.map(policy => policy.maxCostUsd ?? Infinity));
  const select = id => models.find(candidate => {
    if (modelKey(candidate) !== id) return false;
    if ((minimumThinking !== 'off' || thinking && thinking !== 'off') && !candidate.reasoning) return false;
    const pinned = scopedModels.find(row => modelKey(row.model) === id)?.thinkingLevel;
    if (pinned && levels.indexOf(pinned) < levels.indexOf(minimumThinking)) return false;
    if (minContextWindow && !(candidate.contextWindow >= minContextWindow)) return false;
    if (config.allowProviders?.length && !config.allowProviders.includes(candidate.provider)) return false;
    // Each declared role allowlist applies independently; an empty one denies all.
    if (policies.some(policy => policy.allowProviders && !policy.allowProviders.includes(candidate.provider))) return false;
    const tags = new Set(config.modelTags?.[id] ?? []);
    if (candidate.reasoning === true) tags.add('reasoning');
    if (candidate.input?.includes('image')) tags.add('image');
    if (!required.every(tag => tags.has(tag))) return false;
    if (maxCostUsd !== Infinity) {
      // Pi prices are USD per million tokens. Missing estimates/prices fail closed.
      // This is a routing estimate, not a replacement for runtime spend limits.
      if (!['input', 'output'].every(key => Number.isSafeInteger(estimatedTokens?.[key]) && estimatedTokens[key] >= 0 &&
        Number.isFinite(candidate.cost?.[key]) && candidate.cost[key] >= 0)) return false;
      const estimate = (estimatedTokens.input * candidate.cost.input + estimatedTokens.output * candidate.cost.output) / 1e6;
      if (!Number.isFinite(estimate) || estimate > maxCostUsd) return false;
    }
    return true;
  });
  const chosen = model ? select(model) : choices.map(select).find(Boolean);
  const currentMatch = !model && !chosen && fallback ? select(modelKey(current)) : undefined;
  const result = chosen ?? currentMatch ?? (!model && discover ? models.map(m => select(modelKey(m))).find(Boolean) : undefined);
  if (result && onSelect) onSelect(model ? 'explicit override' : chosen ? 'configured role/task preference' :
    currentMatch ? 'eligible current session model' : 'eligible registry discovery');
  return result;
}

export function isWithin(root, path) {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

const sensitive = /^(?:\.env(?:\..*)?|\.pi|\.git|\.obsidian|\.ssh|\.aws|\.gnupg|\.config|\.netrc|\.npmrc|\.pypirc|auth\.json|models\.json|.*(?:secret|credential).*|id_(?:rsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx))$/i;
const hasSensitivePart = (root, path) => relative(root, path).split(sep).some(part => sensitive.test(part));

export async function resolveSafeTarget(cwd, raw, write, skillRoots = []) {
  if (typeof raw !== 'string' || !raw || raw.includes('\0')) return;
  // Apply Pi file tools' shorthand handling before checking the path.
  const input = raw.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ').replace(/^@/, '');
  if (!input || input.startsWith('~') || input.startsWith('file://')) return;
  const root = await realpath(cwd);
  const candidate = resolve(root, input);
  if (write && skillRoots.some(path => isWithin(path, candidate))) return;
  if (!isWithin(root, candidate) && (write || !skillRoots.some(path => isWithin(path, candidate)))) return;
  let checked = candidate;
  while (true) {
    let entry;
    try {
      entry = await lstat(checked);
    } catch (error) {
      if (error.code !== 'ENOENT' || !write || checked === root) return;
      checked = dirname(checked);
      continue;
    }
    try {
      // Failure to resolve an existing entry (including a dangling link) is never
      // treated as a missing leaf. Missing leaves inherit the resolved parent's path.
      const existing = await realpath(checked);
      const target = entry.isSymbolicLink() ? await stat(existing) : entry;
      if (checked !== candidate && !target.isDirectory()) return;
      if (!target.isFile() && !target.isDirectory()) return;
      if (target.isFile() && target.nlink > 1) return;
      const actual = resolve(existing, relative(checked, candidate));
      if (write && skillRoots.some(path => isWithin(path, actual))) return;
      if (isWithin(root, actual) && isWithin(root, candidate)) {
        if (hasSensitivePart(root, candidate) || hasSensitivePart(root, actual)) return;
        return { root, candidate, actual };
      }
      if (!write && skillRoots.some(path =>
        isWithin(path, candidate) && isWithin(path, actual) &&
        !hasSensitivePart(path, actual) && !hasSensitivePart(path, candidate))) return { root, candidate, actual };
      return;
    } catch {
      return;
    }
  }
}

export async function safeTarget(cwd, raw, write, skillRoots = []) {
  return Boolean(await resolveSafeTarget(cwd, raw, write, skillRoots));
}

// 这里只判断直接命令的权限边界，不把项目脚本当作操作系统沙箱。
export async function projectCommandNeedsApproval(cwd, argv) {
  if (!Array.isArray(argv) || !argv.length || argv.some(arg => typeof arg !== 'string' || !arg || /[\x00-\x1f\x7f]/.test(arg))) return true;
  const [command, ...args] = argv;
  const executable = basename(command).replace(/\.exe$/i, '');
  if (!['node', 'npm', 'pnpm', 'yarn', 'mvn', 'mvnw', 'gradle', 'gradlew', 'python', 'python3', 'pytest',
    'go', 'cargo', 'ls', 'cat', 'head', 'tail', 'mkdir', 'cp', 'mv', 'rm', 'touch'].includes(executable)) return true;
  if (args.some(arg => /^(?:-[ecpr]|--(?:eval|print|require|import)(?:=|$))/.test(arg) ||
      /(?:^|[^a-z])(?:git|push|publish|deploy|install|add|upload|curl|wget|ssh|scp|sudo)(?:$|[^a-z])/i.test(arg) ||
      /(?:https?:\/\/|file:\/\/|\$|`|[;&|<>])/.test(arg))) return true;
  if (command.includes('/')) {
    const actual = await realpath(resolve(cwd, command)).catch(() => undefined);
    const runtime = isAbsolute(command) && actual && (actual === process.execPath ||
      ['/usr/bin', '/usr/local/bin', '/bin'].some(root => isWithin(root, actual)));
    if (!runtime && !await safeTarget(cwd, command, false)) return true;
  }
  // 系统运行时的绝对路径不是数据访问目标；其余显式路径均须落在项目内。
  for (const arg of args) {
    const value = arg.startsWith('-') && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg;
    if (value.startsWith('~') || value.startsWith('@')) return true;
    if (!value.startsWith('-') || value.includes('/')) {
      if (!await safeTarget(cwd, value, true)) return true;
    }
  }
  return false;
}

export function validProjectFile(path) {
  return typeof path === 'string' && path.length > 0 && path.length < 220 &&
    !isAbsolute(path) && !/^[@~]/.test(path) && !path.includes('://') &&
    !/[\x00-\x1f\x7f\u00a0\u2000-\u200a\u202f\u205f\u3000]/.test(path) &&
    !path.split(sep).some(part => !part || ['.', '..'].includes(part));
}

export function validateConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('配置应为 JSON 对象');
  if ('defaultRunMode' in config && !['manual', 'guided', 'auto'].includes(config.defaultRunMode)) throw new Error('默认运行方式须为 manual、guided 或 auto');
  const isList = value => Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0);
  const validMap = (value, predicate) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(predicate);
  for (const key of ['delegation', 'allowModelSwitch', 'allowBashWithConfirmation', 'allowSwarm', 'agentFailover', 'requireAgentReview']) {
    if (key in config && typeof config[key] !== 'boolean') throw new Error('开关配置须为布尔值');
  }
  if ('ponytail' in config) {
    const policy = config.ponytail;
    if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
        Object.keys(policy).some(key => !['enabled', 'roles'].includes(key)) ||
        ('enabled' in policy && typeof policy.enabled !== 'boolean') ||
        ('roles' in policy && (!validMap(policy.roles, level => ponytailLevels.includes(level)) ||
          Array.isArray(policy.roles) || Object.keys(policy.roles).some(role => !ponytailRoles.includes(role))))) {
      throw new Error('ponytail 配置只接受 enabled 和受支持的角色级别');
    }
  }
  if ('allowProviders' in config && !isList(config.allowProviders)) throw new Error('allowProviders 须为字符串数组');
  if ('knowledgeTerms' in config && !validMap(config.knowledgeTerms, terms => isList(terms) &&
    terms.length <= 6 && terms.every(term => term.trim() && term.length <= 60))) {
    throw new Error('知识检索词须按项目配置，每项目最多六个');
  }
  if ('modelTags' in config && !validMap(config.modelTags, isList)) throw new Error('模型能力标签须为字符串数组');
  if ('modelRequirements' in config && (!validMap(config.modelRequirements, value => validMap(value, isList)) ||
    Object.keys(config.modelRequirements).some(key => !['roles', 'tasks'].includes(key)))) {
    throw new Error('能力要求须按 roles 和 tasks 分别配置');
  }
  validateRoleRouting(config);
  if ('agentBudgetUsd' in config && (!Number.isFinite(config.agentBudgetUsd) || config.agentBudgetUsd <= 0)) {
    throw new Error('独立 Agent 的预算须为正数');
  }
  const bounded = (group, limits) => group && typeof group === 'object' && !Array.isArray(group) &&
    Object.entries(limits).every(([key, max]) => !(key in group) || (Number.isSafeInteger(group[key]) && group[key] >= 1 && group[key] <= max));
  if ('swarm' in config && (!bounded(config.swarm, { maxParallel: 8, timeoutMs: 3600000 }) ||
    Object.keys(config.swarm).some(key => !['maxParallel', 'timeoutMs'].includes(key)))) {
    throw new Error('swarm 仅支持 maxParallel(1..8) 与 timeoutMs(1..3600000)');
  }
  if ('autopilot' in config) {
    const auto = config.autopilot;
    // 具体路径由工作区的自动执行范围校验处理，以便报告项目键及出错位置。
    const fileList = value => value === undefined || Array.isArray(value);
    // 旧调用次数配置仍可读取，受管工作流不再用它们限制执行。
    if (!bounded(auto, { maxDurationMs: 3600000 }) ||
      Object.keys(auto).some(key => !['maxModelCalls', 'maxToolCalls', 'maxDurationMs', 'budgetUsd', 'scopes', 'integration', 'protectedBranches'].includes(key)) ||
      ('integration' in auto && !['review-before-merge','merge-then-review','manual-merge'].includes(auto.integration)) ||
      ('protectedBranches' in auto && (!Array.isArray(auto.protectedBranches) || auto.protectedBranches.length > 64 ||
        !auto.protectedBranches.every(branch => typeof branch === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,127}$/.test(branch)))) ||
      ('budgetUsd' in auto && (!Number.isFinite(auto.budgetUsd) || auto.budgetUsd <= 0)) ||
      ('scopes' in auto && (!validMap(auto.scopes, scope => scope && typeof scope === 'object' && !Array.isArray(scope) &&
        Object.keys(scope).every(key => ['files', 'createFiles'].includes(key)) && fileList(scope.files) && fileList(scope.createFiles)) ||
        !Object.keys(auto.scopes).every(isAbsolute)))) {
      throw new Error('autopilot 配置无效，请检查 maxDurationMs、budgetUsd、scopes、integration 或 protectedBranches');
    }
  }
  if ('skillBindings' in config && !validMap(config.skillBindings, bindings => Array.isArray(bindings) &&
    bindings.length <= 20 && bindings.every(binding => binding && typeof binding.id === 'string' &&
      typeof binding.checkout === 'string' && isAbsolute(binding.checkout)))) {
    throw new Error('Skill 绑定须按项目配置 id 与检出目录的绝对路径');
  }
  if ('userSkills' in config && (!validMap(config.userSkills, ids => Array.isArray(ids) && ids.length <= 20 &&
      ids.every(id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id))) ||
      !Object.keys(config.userSkills).every(isAbsolute))) throw new Error('用户 Skill 应按项目绝对路径授权');
  if ('extraSkills' in config && !validMap(config.extraSkills, isList)) throw new Error('extraSkills 须按任务列出名称数组');
  if ('models' in config) {
    const map = config.models;
    if (!map || typeof map !== 'object' || Array.isArray(map) ||
      ('byRole' in map && !validMap(map.byRole, isList)) ||
      ['byMode', 'byTask'].some(key => key in map && !validMap(map[key], value => validMap(value, isList)))) {
      throw new Error('models 路由配置格式错误');
    }
  }
  if ('observeProjects' in config && (!isList(config.observeProjects) || config.observeProjects.length>12 ||
    !config.observeProjects.every(isAbsolute))) throw new Error('观察范围须为最多十二个项目真实绝对路径');
  if ('projects' in config && (!validMap(config.projects, row=>row && typeof row==='object' && !Array.isArray(row) &&
    Object.keys(row).every(key=>['profile','capabilities','browser'].includes(key)) &&
    (row.profile===undefined || profiles.includes(row.profile)) &&
    (row.capabilities===undefined || validMap(row.capabilities, value=>capabilityModes.includes(value)) &&
      Object.keys(row.capabilities).every(key=>['browser','visual','herdr'].includes(key))) &&
    (row.browser===undefined || row.browser && Object.keys(row.browser).every(key=>['chrome','files','server'].includes(key)) &&
      typeof row.browser.chrome==='string' && isAbsolute(row.browser.chrome) &&
      Array.isArray(row.browser.files) && row.browser.files.length<=12 &&
      (row.browser.server===undefined || validBrowserServer(row.browser.server)) &&
      row.browser.files.every(file=>validProjectFile(file) && (row.browser.server ? uiFile(file) : /\.html?$/.test(file))))) ||
    !Object.keys(config.projects).every(isAbsolute))) throw new Error('项目画像或专项能力配置无效');
  if ('gates' in config && !validMap(config.gates, list => Array.isArray(list) && list.length <= 8 &&
    list.every(gate => typeof gate?.name === 'string' && /^[\p{L}\p{N} _-]{1,45}$/u.test(gate.name) &&
      isList(gate.argv) && gate.argv.length >= 1 &&
      (gate.tier === undefined || ['standard', 'security'].includes(gate.tier)) &&
      (gate.capability === undefined || gate.capability === 'browser')))) throw new Error('gates 须按工作目录声明 name 和 argv');
  if (config.obsidian != null && (typeof config.obsidian.vault !== 'string' || !isAbsolute(config.obsidian.vault) ||
    typeof config.obsidian.workspace !== 'string' || !isAbsolute(config.obsidian.workspace) ||
    !/^[a-z0-9][a-z0-9-]{0,49}$/.test(config.obsidian.project ?? ''))) throw new Error('Obsidian 须配置绝对 vault、workspace 路径与 project slug');
  return config;
}

export function safeNote(text) {
  return text.length >= 3 && text.length <= 1600 && !/(?:-----BEGIN .*PRIVATE KEY|(?:api[_ -]?key|token|password|secret)\s*[:=]|\bsk-[A-Za-z0-9_-]{12,}|\b(?:ghp_|github_pat_|xox[baprs]-)\w+|Bearer\s+\S+)/i.test(text);
}

export const noteBasename = name => /^\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.md$/.test(basename(name)) && basename(name) === name;
