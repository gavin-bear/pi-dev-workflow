import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { riskyPath, safeNote, safeTarget, validProjectFile } from './core.mjs';
import { atomicJson, projectDirectory, sameRevision } from './engine.mjs';
import { evaluationRuns, evidenceId } from './evaluation.mjs';
import { digest, gitRead, readBoundedFile } from './revision.mjs';
import { suspectedSecret } from './reviewer.mjs';

const gitId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const sha256 = /^[a-f0-9]{64}$/;
const proposalId = /^web-[a-f0-9]{12}$/;
const dirName = 'browser-regressions';
const browserRequire = createRequire(new URL('../evaluation/browser/package.json', import.meta.url));
const loadedBrowserModules=new Map();
const lockFile = new URL('../evaluation/browser/package-lock.json', import.meta.url);
const runnerHash = digest(await readFile(new URL(import.meta.url), 'utf8'));
const now = () => new Date().toISOString();
const recipeText = recipe => JSON.stringify(recipe,null,2)+'\n';
const clean = (value, max) => typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) && safeNote(value);
const fields = ['file','name','gate','contract','baseline','evidenceDir','chrome'];

export function browserRecipe(input) {
  if (!input || !fields.every(key=>Object.hasOwn(input,key)) || Object.keys(input).length !== fields.length ||
      !validProjectFile(input.file) || !/^[\w./-]+\.html?$/.test(input.file) ||
      input.file.split('/').some(part=>part.startsWith('.') || /secret|credential/i.test(part)) || riskyPath(input.file) ||
      !clean(input.name,100) || !clean(input.gate,80) || !gitId.test(input.baseline) || !sha256.test(input.contract) ||
      ![input.evidenceDir,input.chrome].every(path=>clean(path,800) && isAbsolute(path))) throw new Error('浏览器候选需要安全的 HTML 路径、可访问名称、门禁、评测合同、Git 基线、收据目录和 Chrome 路径');
  return { schema:1, type:'static-html-browser-test', file:input.file,
    assertion:{textbox:input.name, action:'enter-adds-listitem', value:'Pi workflow regression item'},
    dependencies:['Playwright 1.65.2','Chromium or Chrome'], permissions:['read-only committed HTML','disposable local browser'] };
}

const actionName='enter-adds-listitem';
const actionSteps=['navigate','locate','fill','pre-enter-absent','enter','no-enter-control','assert'];
const behaviorFailures=['named-textbox-missing','keyboard-result-missing','preexisting-test-item','item-created-before-enter','duplicate-test-item','page-script-error'];
export const behaviorSource='bundled-browser-behavior';
export const behaviorImplementation=runnerHash;
// 1.7.1 receipts can be identified, but their positive assertion did not check pre-Enter state.
const historicalExecutors=new Set(['0dacb6c2b771318023d16d37a046b796b6fa05361ebd3f539bd86c57a205ec34']);

export function browserCandidateIdentity(project,origin,request) {
  const recipe=browserRecipe(request);
  const version=digest([recipeText(recipe),fields.map(key=>request[key])]);
  return {version,id:'web-'+digest([project,origin,version]).slice(0,12)};
}

export function selectRegressionSources(rows, request, project) {
  const sources=new Map(), byRevision=new Map(), observations=[], conflicts=[];
  for (const row of rows) {
    if (row.project!==project || !sha256.test(project ?? '') || row.contract!==request.contract ||
        row.baseline!==request.baseline || !evidenceId.test(row.id)) continue;
    const gate=Array.isArray(row.commonGates) ? row.commonGates.find(item=>item.name===request.gate) : undefined;
    const proof=gate?.browser;
    const issues=row.integrityIssues;
    if (!proof || row.runnerStatus!=='completed' || !Array.isArray(issues) ||
        issues.some(issue=>issue!=='workflow-common-gate-mismatch') ||
        !Array.isArray(row.experiment?.scope) || !row.experiment.scope.includes(request.file) ||
        !gitId.test(row.commonRevision?.commit ?? '') || !sha256.test(row.commonRevision?.diffHash ?? '') ||
        proof.schema!==1 || proof.source!==behaviorSource || !sha256.test(proof.implementation ?? '') ||
        proof.implementation!==row.experiment.runtime?.browserVerifier || proof.taskId!==(row.taskId ?? null) ||
        proof.project!==project || proof.contract!==request.contract || !sameRevision(proof.revision,row.commonRevision) ||
        proof.file!==request.file || proof.locator?.role!=='textbox' || proof.locator?.name!==request.name ||
        proof.locator?.exact!==true || proof.assertion?.action!==actionName ||
        proof.assertion.value!=='Pi workflow regression item' || !sha256.test(proof.fileHash ?? '') ||
        proof.exitCode!==gate.exitCode) {
      observations.push({runId:row.id,kind:'unverified-evidence'});
      continue;
    }
    if (proof.implementation!==behaviorImplementation) {
      observations.push({runId:row.id,taskId:row.taskId ?? null,implementation:proof.implementation,
        kind:historicalExecutors.has(proof.implementation)?'historical-executor-replay-required':'unknown-executor'});
      continue;
    }
    const executed=typeof proof.browserVersion==='string' && proof.blockedRequests===0 &&
      (proof.errors===0 || proof.outcome==='page-script-error' && proof.scriptErrors>0);
    const passed=executed && gate.exitCode===0 && proof.outcome==='passed' &&
      JSON.stringify(proof.steps)===JSON.stringify(actionSteps);
    const failed=executed && gate.exitCode===1 && behaviorFailures.includes(proof.outcome);
    let kind='environment-failure';
    if (passed) kind='passed';
    if (failed) {
      kind=row.arm==='baseline' && row.behaviorIntent==='baseline-negative' && row.commonRevision.commit===row.baseline ?
        'baseline-negative' : row.arm==='negative' && row.behaviorIntent==='expected-negative' ?
          'expected-negative' : 'unexpected-regression';
    }
    if (kind==='unexpected-regression') conflicts.push({kind,runIds:[row.id]});
    observations.push({kind,runId:row.id,taskId:row.taskId ?? null,revision:row.commonRevision,proof});
    if (passed || failed) {
      const key=digest([row.commonRevision.commit,row.commonRevision.diffHash]);
      const versions=byRevision.get(key) ?? {passed:[],failed:[],hashes:new Set()};
      versions[passed?'passed':'failed'].push(row.id);
      versions.hashes.add(proof.fileHash);
      byRevision.set(key,versions);
    }
    if (passed && !issues.length && row.arm==='workflow' && row.metrics?.accepted===true && evidenceId.test(row.taskId) &&
        row.taskEvidence?.acceptance?.review?.results?.some(review=>review.inspectedFiles?.includes(request.file)) &&
        !sources.has(row.taskId)) {
      sources.set(row.taskId,{runId:row.id,taskId:row.taskId,revision:row.commonRevision,evidenceHash:digest(proof)});
    }
  }
  for (const {passed,failed,hashes} of byRevision.values()) {
    if (passed.length && failed.length || hashes.size>1) conflicts.push({kind:'contradictory-evidence',runIds:[...passed,...failed]});
  }
  return {sources:[...sources.values()].sort((a,b)=>a.taskId.localeCompare(b.taskId)),conflicts,observations};
}

async function sourceEvidence(request,project) {
  if (await realpath(request.evidenceDir)!==request.evidenceDir) throw new Error('使用收据目录的真实绝对路径');
  return selectRegressionSources(await evaluationRuns(request.evidenceDir),request,project);
}

export function discoverRegression(rows,project,evidenceDir,chrome) {
  const candidates=new Map();
  for (const row of rows.filter(row=>row.project===project)) {
    for (const {name:gate,browser} of Array.isArray(row.commonGates)?row.commonGates:[]) {
      if (!browser || browser.outcome!=='passed') continue;
      const request={file:browser.file,name:browser.locator?.name,gate,contract:row.contract,baseline:row.baseline,evidenceDir,chrome};
      try { browserRecipe(request); } catch { continue; }
      candidates.set(digest(request),request);
    }
  }
  return [...candidates.values()].filter(request=>{
    const evidence=selectRegressionSources(rows,request,project);
    return evidence.sources.length>=3 && !evidence.conflicts.length;
  });
}

async function projectRevision(cwd, request, commit) {
  if (!gitId.test(commit ?? '') || (await gitRead(cwd,['rev-parse','--show-toplevel'])).trim() !== cwd ||
      !await safeTarget(cwd,request.file,true)) throw new Error('需要 Git 工作区根目录、完整提交及安全 HTML 路径');
  await gitRead(cwd,['merge-base','--is-ancestor',request.baseline,commit]).catch(()=>{
    throw new Error('测试版本必须来自候选的 Git 基线');
  });
  const entry = await gitRead(cwd,['ls-tree',commit,'--',request.file]);
  if (!/^100644 blob [a-f0-9]+\t/.test(entry) || entry.split('\t')[1]?.trimEnd() !== request.file) {
    throw new Error('只能测试 Git 中的普通 HTML 文件');
  }
  const size = Number((await gitRead(cwd,['cat-file','-s',commit+':'+request.file])).trim());
  if (!Number.isSafeInteger(size) || size < 1 || size > 256*1024) throw new Error('HTML 文件大小不在允许范围内');
  const html = await gitRead(cwd,['cat-file','blob',commit+':'+request.file]);
  if (html.includes('\0') || suspectedSecret.test(html)) throw new Error('HTML 包含未授权内容');
  return { html, commit, fileHash:digest(html) };
}

export async function installedTree(root) {
  const digestStream=createHash('sha256');
  const files=(await readdir(root,{recursive:true,withFileTypes:true}))
    .filter(entry=>!entry.isDirectory()).map(entry=>join(entry.parentPath,entry.name).slice(root.length+1)).sort();
  for (const file of files) {
    const absolute=join(root,file);
    if (!(await lstat(absolute)).isFile() || await realpath(absolute)!==absolute) throw new Error('浏览器模块包含非普通文件');
    const hash=createHash('sha256');
    for await (const chunk of createReadStream(absolute)) hash.update(chunk);
    digestStream.update(JSON.stringify([file,hash.digest('hex')]));
  }
  return digestStream.digest('hex');
}

export async function chromeIdentity(chrome) {
  if (await realpath(chrome) !== chrome || !(await stat(chrome)).isFile()) throw new Error('使用浏览器可执行文件的真实绝对路径');
  await access(chrome, constants.X_OK);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(chrome)) hash.update(chunk);
  const name=basename(chrome)+' Framework';
  const framework=process.platform==='darwin' && await realpath(join(dirname(dirname(chrome)),'Frameworks',
    name+'.framework','Versions','Current',name)).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  const native=framework && await stat(framework,{bigint:true});
  return {chrome,executableHash:hash.digest('hex'),
    ...(native?{framework:{path:framework,identity:digest([native.dev,native.ino,native.size,native.mtimeNs,native.ctimeNs].map(String))}}:{})};
}

export async function browserIdentity(chrome) {
  const lock = JSON.parse(await readFile(lockFile,'utf8'));
  const requireTest = createRequire(browserRequire.resolve('@playwright/test/package.json'));
  const requirePlaywright = createRequire(requireTest.resolve('playwright/package.json'));
  const version = requirePlaywright('playwright-core/package.json').version;
  if (version !== lock.packages['node_modules/@playwright/test/node_modules/playwright-core'].version || version !== '1.65.2') {
    throw new Error('安装锁定的 Playwright 依赖');
  }
  if (digest(await readFile(new URL(import.meta.url),'utf8')) !== runnerHash) throw new Error('回归执行器已变化，请重启 Pi');
  return {...await chromeIdentity(chrome),playwright:version,coreEntry:requirePlaywright.resolve('playwright-core'),
    installedCoreHash:await installedTree(dirname(requirePlaywright.resolve('playwright-core/package.json'))),
    lockHash:digest(lock),runnerHash};
}

async function browserTest(recipe, html, runtime, artifacts) {
  const loaded=loadedBrowserModules.get(runtime.coreEntry);
  if (loaded && loaded!==runtime.installedCoreHash) throw new Error('浏览器模块已加载旧版本，请重启 Pi');
  const {chromium} = browserRequire(runtime.coreEntry);
  loadedBrowserModules.set(runtime.coreEntry,runtime.installedCoreHash);
  const home = await mkdtemp(join(tmpdir(),'pi-dev-regression-'));
  const start = Date.now();
  const steps=[];
  let browser, version = null, outcome = 'environment', errors = 0, blockedRequests = 0, scriptErrors = 0;
  try {
    browser = await chromium.launch({ executablePath:runtime.chrome, headless:true, chromiumSandbox:true, timeout:12000,
      env:{HOME:home, TMPDIR:home, PATH:'/usr/bin:/bin'}, args:['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] });
    version = browser.version();
    const url = 'http://127.0.0.1/';
    async function preparePage(tracing=false) {
      const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
      if (tracing) await context.tracing.start({screenshots:true,snapshots:true});
      // Each isolated context serves only its initial GET for the exact Git blob.
      let served=false;
      await context.route('**/*', async route=>{
        if (!served && route.request().url()===url && route.request().method()==='GET') {
          served=true;
          return route.fulfill({contentType:'text/html; charset=utf-8',body:html,headers:{
            'content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'"
          }});
        }
        blockedRequests++;
        await route.abort();
      });
      const page=await context.newPage();
      page.on('pageerror',()=>{errors++;scriptErrors++;});
      page.on('console',message=>{if(message.type()==='error')errors++;});
      page.on('websocket',()=>errors++);
      const response=await page.goto(url,{timeout:5000});
      const input=page.getByRole('textbox',{name:recipe.assertion.textbox,exact:true});
      const items=page.getByRole('listitem');
      const exactText=page.getByText(recipe.assertion.value,{exact:true});
      return {context,page,response,input,item:items.and(exactText).or(items.filter({has:exactText}))};
    }
    const {context,page,response,input,item}=await preparePage(!!artifacts);
    const waitFor = (locator,state,timeout)=>locator.waitFor({state,timeout}).then(()=>true,error=>{
      if (error.name!=='TimeoutError') throw error;
      return false;
    });
    if (response?.ok()) {
      steps.push('navigate');
      if (await input.count() !== 1 || !await input.isVisible()) outcome = 'named-textbox-missing';
      else if (await item.count() !== 0) outcome = 'preexisting-test-item';
      else {
        const control=await preparePage();
        if (!control.response?.ok() || await control.input.count()!==1 || await control.item.count()!==0) {
          throw new Error('No equivalent control page');
        }
        steps.push('locate');
        await Promise.all([input.fill(recipe.assertion.value,{timeout:2000}),control.input.fill(recipe.assertion.value,{timeout:2000})]);
        steps.push('fill');
        if (await item.count()!==0 || await control.item.count()!==0) outcome='item-created-before-enter';
        else {
          steps.push('pre-enter-absent');
          const watchdog=1500;
          const treatment=async ()=>{
            await input.press('Enter',{timeout:2000});
            steps.push('enter');
            const deadline=Date.now()+watchdog;
            const visible=await waitFor(item.first(),'visible',watchdog);
            const duplicate=visible && await waitFor(item.nth(1),'attached',Math.max(1,deadline-Date.now()));
            return {visible,duplicate};
          };
          const [noEnter,{visible,duplicate}]=await Promise.all([
            waitFor(control.item.first(),'attached',watchdog+500),treatment()
          ]);
          if (noEnter || await control.item.count()!==0) outcome='item-created-before-enter';
          else {
            steps.push('no-enter-control');
            outcome=!visible?'keyboard-result-missing':duplicate || await item.count()!==1?'duplicate-test-item':'passed';
            if (outcome==='passed') steps.push('assert');
          }
        }
      }
    }
    if (artifacts) {
      await page.screenshot({path:join(artifacts,'page.png'),timeout:3000});
      await context.tracing.stop({path:join(artifacts,'trace.zip')});
    }
    if (blockedRequests || errors && !scriptErrors) outcome='page-error-or-blocked-request';
    else if (scriptErrors) outcome='page-script-error';
  } catch {
    outcome = 'environment';
  } finally {
    try { await browser?.close(); }
    finally { await rm(home,{recursive:true,force:true}); }
  }
  return {outcome,steps,browserVersion:version, errors, scriptErrors, blockedRequests, elapsedMs:Date.now()-start};
}

async function state(directory,{create=true} = {}) {
  const folder = join(directory,dirName);
  if (create) await mkdir(folder,{recursive:true,mode:0o700});
  const actual=await realpath(folder).catch(error=>{if(error.code==='ENOENT' && !create) return undefined;throw error;});
  if (actual!==undefined && actual!==folder) throw new Error('浏览器候选目录不能经过链接');
  const exists = await lstat(join(folder,'index.json')).then(()=>true,error=>{
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const value = exists ? JSON.parse(await readBoundedFile(folder,'index.json',512*1024)) : {schema:1,entries:{}};
  if (value?.schema !== 1 || !value.entries || typeof value.entries !== 'object') throw new Error('浏览器候选状态文件无效');
  return {folder, value, save:()=>atomicJson(join(folder,'index.json'),value)};
}

export async function browserOptimizations(directory) {
  return Object.values((await state(directory,{create:false})).value.entries).map(entry=>{
    const runs=(entry.history ?? []).filter(row=>row.execution?.version===entry.proposedVersion);
    return {...entry,effect:{status:runs.length?'observed':'unknown',runs:runs.length,
      passed:runs.filter(row=>row.execution.ok===true).length,benefit:'unknown'}};
  });
}

async function candidateInputs(folder,entry) {
  if (!entry.origin) throw new Error('旧候选缺少浏览器行为证据，请重新提名');
  const recipe=browserRecipe(entry.request);
  const actual=await readBoundedFile(folder,entry.id+'.test.json',8192);
  if (actual!==recipeText(recipe) ||
      browserCandidateIdentity(entry.project,entry.origin,entry.request).version!==entry.proposedVersion) throw new Error('候选测试已修改');
  const evidence=await sourceEvidence(entry.request,entry.project);
  return {recipe,evidence};
}

function requireSources(entry,evidence) {
  if (evidence.conflicts.length) throw new Error('出现浏览器回归或同版本矛盾证据');
  if (entry.origin==='evidence-derived' && evidence.sources.length<3 ||
      !entry.sourceEvidence.every(old=>evidence.sources.some(source=>digest(old)===digest(source)))) throw new Error('来源收据已变化');
}

async function activeInputs(folder,entry) {
  if (entry.status!=='active' || !entry.evaluation?.ok || entry.evaluation.version!==entry.proposedVersion) {
    throw new Error('浏览器候选没有有效批准');
  }
  const {recipe,evidence}=await candidateInputs(folder,entry);
  requireSources(entry,evidence);
  const runtime=await browserIdentity(entry.request.chrome);
  if (digest(runtime)!==digest(entry.evaluation.runtime)) throw new Error('浏览器执行依赖已变化');
  return {recipe,runtime,evidence};
}

export const formalBrowserScript=fileURLToPath(new URL('../scripts/browser-regression-gate.mjs',import.meta.url));

export async function matchingBrowserRegression(directory,cwd,taskText,required) {
  const {folder,value,save}=await state(directory,{create:false});
  const entry=Object.values(value.entries).find(item=>item.status==='active' && item.project===digest(cwd) &&
    (required ? item.id===required : [item.request.file,item.request.name].some(term=>taskText.toLowerCase().includes(term.toLowerCase()))));
  if (!entry) return null;
  try {
    const {recipe,evidence}=await activeInputs(folder,entry);
    return {id:entry.id,file:recipe.file,behavior:recipe.assertion,version:entry.proposedVersion,origin:entry.origin,
      sources:evidence.sources.map(source=>source.taskId),gate:{name:'Browser regression '+entry.id,
        argv:[process.execPath,formalBrowserScript,directory,cwd,entry.id,entry.proposedVersion],tier:'standard'}};
  } catch (error) {
    entry.status='stale';
    entry.history.push({time:now(),before:'active',status:'stale',reason:error.message});
    const assessment=await candidateInputs(folder,entry).catch(()=>null);
    if (assessment) entry.sourceAssessment=assessment.evidence;
    await save();
    return null;
  }
}

export async function formalBrowserInputs(cwd,argv) {
  const [node,script,directory,project,id,version,...extra]=argv;
  if (script!==formalBrowserScript || extra.length || node!==process.execPath || !isAbsolute(directory ?? '') ||
      !isAbsolute(project ?? '') || !proposalId.test(id ?? '') || !sha256.test(version ?? '') ||
      directory!==projectDirectory(dirname(directory),project) || await realpath(project)!==project) throw new Error('正式浏览器门禁身份无效');
  if (cwd!==project && (await gitRead(cwd,['rev-parse','--path-format=absolute','--git-common-dir'])).trim()!==
      (await gitRead(project,['rev-parse','--path-format=absolute','--git-common-dir'])).trim()) throw new Error('浏览器门禁超出批准项目');
  const {folder,value}=await state(directory,{create:false});
  const entry=value.entries[id];
  if (entry?.project!==digest(project) || entry.proposedVersion!==version) throw new Error('正式门禁的候选或版本已缺失');
  const {recipe,runtime}=await activeInputs(folder,entry);
  const head=(await gitRead(cwd,['rev-parse','HEAD'])).trim();
  await gitRead(cwd,['merge-base','--is-ancestor',entry.request.baseline,head]);
  const html=await readBoundedFile(cwd,recipe.file,256*1024);
  return {recipe,runtime,html,browserVersion:entry.evaluation.positive.browserVersion,
    fingerprint:digest([entry.id,entry.proposedVersion,entry.evaluation,entry.sourceEvidence,digest(html),runtime])};
}

export async function runFormalBrowser(cwd,argv) {
  const input=await formalBrowserInputs(cwd,argv);
  const result=await browserTest(input.recipe,input.html,input.runtime);
  const same=input.fingerprint===(await formalBrowserInputs(cwd,argv)).fingerprint &&
    result.browserVersion===input.browserVersion;
  const exitCode=same && result.outcome==='passed'?0:same && behaviorFailures.includes(result.outcome)?1:2;
  return {...result,file:input.recipe.file,exitCode};
}

export async function recordFormalBrowserFailure(directory,task) {
  const pinned=task.requiredBrowserGate;
  const run=task.runs.at(-1);
  const failed=run?.rows.find(row=>row.name===pinned?.name && row.ok===false && row.exitCode===1 &&
    JSON.stringify(row.argv)===JSON.stringify(pinned.argv));
  if (!failed) return false;
  const {value,save}=await state(directory,{create:false});
  const entry=value.entries[pinned.argv[4]];
  if (entry?.status!=='active' || entry.proposedVersion!==pinned.argv[5]) return false;
  entry.history.push({time:now(),before:'active',status:'stale',reason:'formal-browser-regression',
    evidence:{taskId:task.id,commit:run.commit,diffHash:run.diffHash,gate:failed.name,exitCode:failed.exitCode}});
  entry.status='stale';
  await save();
  return true;
}

// All callers hold the existing per-project state lock.
export async function browserOptimization(directory,cwd,action,{id,request,positive,negative,origin='operator-proposed',confirm=async()=>false} = {}) {
  const {folder,value,save} = await state(directory);
  if (action==='discover') {
    if (![request?.evidenceDir,request?.chrome].every(path=>clean(path,800) && isAbsolute(path)) ||
        await realpath(request.evidenceDir)!==request.evidenceDir) throw new Error('请指定收据目录和 Chrome 的真实绝对路径');
    const proposals=discoverRegression(await evaluationRuns(request.evidenceDir),digest(cwd),request.evidenceDir,request.chrome);
    const entries=[];
    for (const input of proposals) entries.push(await browserOptimization(directory,cwd,'propose',{request:input,origin:'evidence-derived'}));
    return entries;
  }
  if (action==='propose') {
    const recipe = browserRecipe(request);
    await projectRevision(cwd,request,request.baseline);
    if (await realpath(request.evidenceDir) !== request.evidenceDir) throw new Error('使用收据目录的真实绝对路径');
    const evidence=await sourceEvidence(request,digest(cwd));
    if (origin==='evidence-derived' && evidence.sources.length<3 || evidence.conflicts.length) throw new Error('来源不足或有冲突');
    const sources=evidence.sources;
    const identity=browserCandidateIdentity(digest(cwd),origin,request);
    const version=identity.version;
    id=identity.id;
    if (value.entries[id]) return value.entries[id];
    const entry = { id, targetType:'supplemental-browser-check', currentVersion:'disabled', proposedVersion:version,
      project:digest(cwd), origin, request, sourceEvidence:sources, sourceAssessment:evidence, status:'proposed', history:[],
      problem:origin==='evidence-derived'?'独立任务重复验证相同操作':'操作者指定的浏览器检查',
      expectedBenefit:'一条项目命令复查同一行为；节约量未知',
      potentialRisk:'仅支持单个静态 HTML 和固定交互，额外启动浏览器',
      rollbackMethod:'/dev-optimize rollback '+id };
    await atomicJson(join(folder,id+'.test.json'),recipe);
    value.entries[id] = entry;
    await save();
    return entry;
  }
  if (action==='run') id = Object.values(value.entries).find(entry=>entry.status==='active')?.id;
  if (!id && action==='run') return null;
  const entry = proposalId.test(id ?? '') && value.entries[id];
  if (!entry || entry.project !== digest(cwd)) throw new Error('没有本项目的浏览器候选');
  const transition = async (status, reason) => {
    entry.history.push({time:now(),before:entry.status,status,reason,evaluationHash:entry.evaluation && digest(entry.evaluation),
      ...(reason==='independent-browser-evaluation'?{evaluation:entry.evaluation}:{}),
      ...(reason.startsWith('reuse:')?{execution:entry.lastRun}:{}),
      ...(entry.sourceAssessment?.conflicts.length?{conflicts:entry.sourceAssessment.conflicts}:{})});
    entry.status = status;
    await save();
    return entry;
  };
  if (action==='rollback') {
    if (!await confirm({id,action,status:entry.status})) return null;
    return transition('revoked','operator-rollback');
  }
  if (action==='run' && entry.status!=='active' || action==='apply' && entry.status!=='evaluated' ||
      action==='evaluate' && entry.status==='active') throw new Error('候选当前状态不允许该操作');
  const input = entry.request;
  const recipe = browserRecipe(input);
  const check = async () => {
    const {evidence}=await candidateInputs(folder,entry);
    entry.sourceAssessment=evidence;
    requireSources(entry,evidence);
    return browserIdentity(input.chrome);
  };
  const checked = async () => {
    try { return await check(); }
    catch (error) {
      await transition('stale','candidate-source-or-runtime-invalid');
      throw error;
    }
  };
  const runtime = await checked();
  if (action==='evaluate') {
    if (positive===negative) throw new Error('正反例必须是不同提交');
    const [pass,fail] = await Promise.all([projectRevision(cwd,input,positive),projectRevision(cwd,input,negative)]);
    if (pass.fileHash===fail.fileHash) throw new Error('正反例必须有不同页面内容');
    if (!await confirm({id,action,recipe,runtime,positive,negative})) return null;
    if (digest(runtime)!==digest(await checked())) return transition('stale','runtime-changed');
    const [first,second] = [await browserTest(recipe,pass.html,runtime),await browserTest(recipe,fail.html,runtime)];
    const stable = digest(runtime)===digest(await checked());
    entry.evaluation = { version:entry.proposedVersion, time:now(), runtime,
      positive:{commit:positive,fileHash:pass.fileHash,...first}, negative:{commit:negative,fileHash:fail.fileHash,...second},
      ok:stable && first.outcome==='passed' && !!first.browserVersion && first.browserVersion===second.browserVersion &&
        behaviorFailures.includes(second.outcome),
      benefit:'unknown' };
    return transition(entry.evaluation.ok?'evaluated':'stale','independent-browser-evaluation');
  }
  const evaluation = entry.evaluation;
  if (!evaluation?.ok || evaluation.version!==entry.proposedVersion || digest(runtime)!==digest(evaluation.runtime)) {
    return transition('stale','evaluation-or-runtime-changed');
  }
  if (action==='apply') {
    if (Object.values(value.entries).some(item=>item.status==='active')) throw new Error('请先回滚当前启用的浏览器检查');
    if (!await confirm({id,action,recipe,evaluation,policy:'通过 /ship 复查已提交的 HTML；不更改正式验收标准'})) return null;
    if (digest(runtime)!==digest(await checked())) return transition('stale','runtime-changed');
    return transition('active','operator-approved');
  }
  if (action!=='run') throw new Error('不支持的候选操作');
  const commit = (await gitRead(cwd,['rev-parse','HEAD'])).trim();
  const current = await projectRevision(cwd,input,commit);
  const stillCurrent = async () => (await gitRead(cwd,['rev-parse','HEAD'])).trim()===current.commit &&
    digest(await readBoundedFile(cwd,input.file,256*1024))===current.fileHash;
  if (!await stillCurrent()) throw new Error('浏览器复查仅使用已提交的目标文件');
  if (!await confirm({id,action,commit,version:entry.proposedVersion,recipe})) return null;
  if (!await stillCurrent()) throw new Error('审批期间目标版本已变化，请重新运行');
  if (digest(runtime)!==digest(await checked())) return transition('stale','runtime-changed');
  const result = await browserTest(recipe,current.html,runtime);
  const stable = digest(runtime)===digest(await checked()) && result.browserVersion===evaluation.positive.browserVersion &&
    await stillCurrent().catch(()=>false);
  entry.lastRun = {time:now(),commit,fileHash:current.fileHash,version:entry.proposedVersion,...result,
    ok:stable && result.outcome==='passed'};
  return transition(entry.lastRun.ok ? 'active' : 'stale','reuse:'+result.outcome);
}

export async function observeBrowserBehavior(cwd, file, name, chrome, artifacts) {
  const recipe=browserRecipe({file,name,chrome,gate:'Browser behavior',contract:'0'.repeat(64),
    baseline:'0'.repeat(40),evidenceDir:cwd});
  const html=await readBoundedFile(cwd,file,256*1024);
  const runtime=await browserIdentity(chrome);
  const result=await browserTest(recipe,html,runtime,artifacts);
  if (digest(runtime)!==digest(await browserIdentity(chrome))) throw new Error('浏览器执行依赖在验证中变化');
  const exitCode=result.outcome==='passed'?0:behaviorFailures.includes(result.outcome)?1:2;
  return {schema:1,source:behaviorSource,implementation:behaviorImplementation,file,
    locator:{role:'textbox',name,exact:true},assertion:{action:actionName,value:recipe.assertion.value},
    fileHash:digest(html),...result,exitCode};
}
