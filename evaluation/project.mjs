import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { validProjectFile } from '../extensions/core.mjs';

export function projectEvaluation(contract, { realModel = false } = {}) {
  const unique = items=>new Set(items).size===items.length;
  const text = (value,max)=>typeof value==='string' && value.trim().length>0 &&
    value.length<=max && !value.includes('\0');
  const allowed = ['id','baseline','objective','files','browserGate','gates','gateInputs',
    ...(realModel ? ['model','thinking','budget','createFiles'] : ['reference','negativeReference'])];
  if (!contract || Object.keys(contract).some(key=>!allowed.includes(key)) ||
      !/^[a-z0-9][a-z0-9-]{0,59}$/.test(contract.id ?? '') ||
      !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(contract.baseline ?? '') ||
      !text(contract.objective,1600) || contract.objective.startsWith('/') ||
      !Array.isArray(contract.files) || !contract.files.length || contract.files.length>20 ||
      !contract.files.every(validProjectFile) || !unique(contract.files)) throw new Error('无效的真实项目评测合同或 Git 基线');
  const {gates, browserGate, reference, negativeReference, files, gateInputs=[]}=contract;
  if (!Array.isArray(gateInputs) || gateInputs.length>24 ||
      !gateInputs.every(path=>text(path,512) && isAbsolute(path)) || !unique(gateInputs)) throw new Error('无效的外部门禁输入文件');
  if (!Array.isArray(gates) || !gates.length || gates.length>8 ||
      !gates.every(gate=>gate && Object.keys(gate).every(key=>['name','argv',...(realModel?['tier']:[])].includes(key)) &&
        (gate.tier===undefined || ['standard','security'].includes(gate.tier)) &&
        text(gate.name,80) && Array.isArray(gate.argv) && gate.argv.length && gate.argv.length<=20 &&
        gate.argv.every(arg=>text(arg,512)) && isAbsolute(gate.argv[0])) ||
      !unique(gates.map(gate=>gate.name)) || (browserGate!==undefined && !gates.some(gate=>gate.name===browserGate))) {
    throw new Error('请配置唯一命名的项目门禁、绝对路径可执行文件及有效的 browserGate');
  }
  if (realModel) {
    const { model, thinking, budget, createFiles=[] } = contract;
    if (!Array.isArray(createFiles) || files.length+createFiles.length>20 ||
        !createFiles.every(path=>validProjectFile(path) && !path.includes('\\') && path.split('/').every(part=>part && part!=='.' && part!=='..')) ||
        !unique([...files,...createFiles].map(path=>path.toLowerCase()))) throw new Error('无效的新建范围或重叠路径');
    const writable=[...files,...createFiles];
    const integer = (value,min,max) => Number.isSafeInteger(value) && value>=min && value<=max;
    if (typeof model!=='string' || !/^[\w.-]+\/[\w./:-]{1,160}$/.test(model) || model.startsWith('fixture/') ||
        !['off','minimal','low','medium','high','xhigh'].includes(thinking) || !budget ||
        Object.keys(budget).some(key=>!['usdPerArm','requestsPerArm','durationMsPerArm'].includes(key)) ||
        !Number.isFinite(budget.usdPerArm) || budget.usdPerArm<=0 || !integer(budget.requestsPerArm,1,100) ||
        !integer(budget.durationMsPerArm,1000,900000) || writable.some(path =>
          /(?:^|\/)(?:\.[^/]+|(?:__)?tests?(?:__)?|specs?|fixtures?|e2e)(?:\/|$)|(?:[._-](?:test|spec)\.|(?:Test|Spec)\.[^.]+$)|(?:^|\/)(?:package(?:-lock)?\.json|pom\.xml|pyproject\.toml|(?:[^/]*\.)?config\.[^/]+|[^/]*lock(?:\.[^/]*)?)$/i.test(path)) ||
        gates.some(gate=>gate.argv.some(arg=>writable.includes(arg.replace(/^\.\//,''))))) {
      throw new Error('真实模型合同需要固定模型、Thinking 和每组预算，写入范围须排除门禁、测试与依赖配置');
    }
    return { id:contract.id, baseline:contract.baseline, objective:contract.objective, files, gates, browserGate, gateInputs,
      model, thinking, budget, createFiles };
  }
  const validReference=edits=>Array.isArray(edits) && edits.length && edits.length<=files.length &&
      edits.every(edit=>edit && Object.keys(edit).every(key=>['path','from','to'].includes(key)) &&
        files.includes(edit.path) && text(edit.from,4000) && typeof edit.to==='string' &&
        edit.to.length<=4000 && edit.from!==edit.to && !edit.to.includes('\0')) && unique(edits.map(edit=>edit.path));
  if (!validReference(reference) || negativeReference!==undefined && (!browserGate || !validReference(negativeReference))) {
    throw new Error('参考修改只能用于有限数量的已批准文件');
  }
  return {id:contract.id, baseline:contract.baseline, objective:contract.objective, files, gates, browserGate, gateInputs, reference,
    ...(negativeReference===undefined?{}:{negativeReference})};
}

export function projectCases(project, referenceContents) {
  return Object.fromEntries(project.reference.map(({path,from,to})=>{
    const content=referenceContents[path];
    const needle=content?.indexOf(from) ?? -1;
    if (needle<0 || content.indexOf(from,needle+from.length)>=0) throw new Error('参考修改须在锁定版本中唯一匹配：'+path);
    return [path,content.slice(0,needle)+to+content.slice(needle+from.length)];
  }));
}

// The Git baseline locks project tests and their configuration. Bind the shared
// runtime separately to explicitly declared files outside that Git snapshot.
export async function projectGateInputs(project, { absoluteArguments = false } = {}) {
  const args=absoluteArguments ? project.gates.flatMap(gate=>gate.argv.slice(1).filter(isAbsolute)) : [];
  const paths=[...new Set([...project.gates.map(gate=>gate.argv[0]),...args,...project.gateInputs])];
  return Promise.all(paths.map(async path=>{
    const info=await stat(path);
    if (!info.isFile()) throw new Error('外部门禁输入须为普通文件');
    const hash=createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex');
  }));
}
