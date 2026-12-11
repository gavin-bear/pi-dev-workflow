import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { projectEvaluation } from '../evaluation/project.mjs';
import { compareEvaluations, evaluationRuns, realModelMeasurement } from '../extensions/evaluation.mjs';
import { runRealEvaluation } from '../extensions/real-evaluation.mjs';

const model = { provider:'test-provider', id:'test-model', api:'test',baseUrl:'https://example.invalid',
  contextWindow:32768,maxTokens:4096,reasoning:false,cost:{input:1,output:1,cacheRead:1,cacheWrite:1} };
const budget = { usdPerArm:0.2,requestsPerArm:4,durationMsPerArm:20000 };

test('real-model project contract rejects reference edits and writable formal checks', () => {
  const input={id:'labels',baseline:'a'.repeat(40),objective:'Update a label',files:['app.mjs'],
    gates:[{name:'gate',argv:[process.execPath,'gate.mjs']}],model:'test-provider/test-model',thinking:'off',budget};
  assert.equal(projectEvaluation(input,{realModel:true}).model,input.model);
  for (const altered of [
    {...input,reference:[]},{...input,negativeReference:[]},{...input,model:'fixture/reviewer'},
    {...input,files:['gate.mjs']},{...input,files:['package.json']},{...input,files:['src/widget.spec.ts']},
    {...input,budget:{...budget,requestsPerArm:0}}
  ]) assert.throws(()=>projectEvaluation(altered,{realModel:true}));
  assert.throws(()=>projectEvaluation(input));
});

test('real-model measurement requires approval and runs the same actual gate in both arms', async t => {
  const tmp=await realpath(await mkdtemp(join(tmpdir(),'pi-real-test-')));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const cwd=join(tmp,'project'), output=join(tmp,'results'), gate=join(tmp,'gate.mjs');
  await mkdir(cwd);
  await writeFile(join(cwd,'app.mjs'),'export const caption = "Old";\n');
  await writeFile(join(cwd,'.gitignore'),'generated/\n');
  await writeFile(gate,'import {readFileSync} from "node:fs"; process.exit(readFileSync("app.mjs","utf8").includes("New") ? 0 : 1);\n');
  const git=(...argv)=>execFileSync('/usr/bin/git',['-c','user.name=Eval','-c','user.email=eval@example.invalid',
    '-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...argv],{cwd,encoding:'utf8'}).trim();
  git('init','-q','--template=');
  git('add','app.mjs','.gitignore');
  git('commit','-qm','baseline');
  const baseline=git('rev-parse','HEAD');
  const contract=projectEvaluation({id:'labels',baseline,objective:'Update the caption to New',files:['app.mjs'],
    gates:[{name:'caption',argv:[process.execPath,gate]}],model:'test-provider/test-model',thinking:'off',budget},{realModel:true});
  let requests=0,loads=0;
  const ctx={isProjectTrusted:()=>true,modelRegistry:{getAvailable:()=>[model],streamSimple(_model,context){
    requests++;
    assert.equal(JSON.stringify(context).includes('"reference"'),false);
  }}};
  class Agent {
    constructor(options) { this.options=options; this.state={messages:[]}; }
    async prompt(text) {
      const input=JSON.parse(text);
      const {initialState,streamFn}=this.options;
      await streamFn(initialState.model,{messages:[{role:'user',content:input}]});
      const plain=!input.phase;
      if (plain) {
        await initialState.tools[0].execute('read',{path:'app.mjs'});
        const write=await initialState.tools[1].execute('write',{path:'app.mjs',content:'export const caption = "New";\n'});
        assert.equal(write.isError,undefined);
      }
      this.state.messages.push({role:'assistant',content:[{type:'text',text:plain?'Updated caption.':
        JSON.stringify({pause:{reason:'Which product convention should apply?'}})}],stopReason:'stop'});
    }
  }
  const params={contract,cwd,output,ctx,config:{allowProviders:[model.provider]},loadAgent:async()=>{loads++;return Agent;}};
  await assert.rejects(runRealEvaluation({...params,config:{allowProviders:['excluded']},confirm:async()=>true}),/模型/);
  const [declined]=await runRealEvaluation({...params,confirm:async()=>false});
  assert.equal(declined.status,'cancelled');
  assert.equal(requests,0);
  assert.equal(loads,0);
  const gateScript=await readFile(gate,'utf8');
  const changed=await runRealEvaluation({...params,confirm:async()=>{
    await writeFile(gate,gateScript+'// replaced after approval\n');
    return true;
  }});
  assert.deepEqual(changed.map(row=>row.failureReason),['gate-inputs-changed','gate-inputs-changed']);
  assert.equal(requests,0);
  assert.equal(loads,0);
  await writeFile(gate,gateScript);
  const [plain,workflow]=await runRealEvaluation({...params,confirm:async detail=>{
    assert.equal(detail.measurement,realModelMeasurement);
    assert.deepEqual(detail.files,['app.mjs']);
    assert.equal(detail.baseline,baseline);
    assert.equal(detail.maxTotalUsd,0.4);
    return true;
  }});
  assert.equal(plain.runnerStatus,'completed',JSON.stringify(plain));
  assert.equal(workflow.runnerStatus,'completed',JSON.stringify(workflow));
  assert.equal(requests,2);
  assert.equal(plain.commonGates[0].exitCode,0);
  assert.equal(workflow.commonGates[0].exitCode,1);
  assert.equal(plain.metrics.accepted,'unknown');
  assert.equal(plain.metrics.reportedCost,'unknown');
  assert.equal(plain.measurement,realModelMeasurement);
  assert.equal(workflow.contract,plain.contract);
  assert.equal((await evaluationRuns(output)).length,5);
  assert.equal(compareEvaluations([plain],[{...workflow,measurement:'project-deterministic-provider'}])[0].comparison,'incomparable');
  assert.equal(await readFile(join(cwd,'app.mjs'),'utf8'),'export const caption = "Old";\n');
  const ignored=await runRealEvaluation({...params,contract:{...contract,createFiles:['generated/new.mjs']},
    output:join(tmp,'ignored-results'),confirm:async()=>true});
  assert.deepEqual(ignored.map(row=>row.failureReason),['source-scope','source-scope']);
  assert.equal(requests,2,'ignored creation scope must not send requests');
  const {symlink}=await import('node:fs/promises');
  const linkedOutput=join(tmp,'linked-results');await mkdir(linkedOutput);
  await symlink(cwd,join(linkedOutput,'changes'));
  await assert.rejects(runRealEvaluation({...params,output:linkedOutput,confirm:async()=>true}),/证据目录/);
  assert.equal(requests,2,'evidence symlink must be rejected before any request');

});

test('real-model new file scope rejects tests, aliases, overlap, dependencies and gate targets',()=>{
  const input={id:'new-file',baseline:'a'.repeat(40),objective:'Add a formatter',files:['app.mjs'],
    createFiles:['src/formatter.mjs'],gates:[{name:'gate',argv:[process.execPath,'gate.mjs']}],
    model:'test-provider/test-model',thinking:'off',budget};
  assert.deepEqual(projectEvaluation(input,{realModel:true}).createFiles,['src/formatter.mjs']);
  for (const createFiles of [['../escape.mjs'],['src//file.mjs'],['src/./file.mjs'],['src\\file.mjs'],
    ['APP.mjs'],['src/a.mjs','src/A.mjs'],['gate.mjs'],['tests/new.mjs'],['src/widget.spec.ts'],['package.json'],['.pi/code.mjs']]) {
    assert.throws(()=>projectEvaluation({...input,createFiles},{realModel:true}));
  }
});

test('restricted SDK creates only absent approved files and refuses links, cancellation and unread replacements', async t=>{
  const { plainTools }=await import('../extensions/real-evaluation.mjs');
  const { symlink }=await import('node:fs/promises');
  const cwd=await realpath(await mkdtemp(join(tmpdir(),'pi-create-test-')));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  await writeFile(join(cwd,'app.mjs'),'old');
  await mkdir(join(cwd,'actual'));
  await symlink(join(cwd,'actual'),join(cwd,'alias'));
  const contract={files:['app.mjs'],createFiles:['src/new.mjs','alias/no.mjs','cancelled.mjs'],gates:[]};
  const controller=new AbortController();
  const [reader,writer]=plainTools(cwd,contract,controller.signal,'feature');
  const write=(path,content='export const caption="Ready";\n',signal)=>writer.execute('write',{path,content},signal);
  assert.equal((await write('app.mjs')).isError,true);
  assert.equal((await write('../escape.mjs')).isError,true);
  assert.equal((await write('alias/no.mjs')).isError,true);
  assert.equal((await write('src/new.mjs')).isError,undefined);
  assert.equal(await readFile(join(cwd,'src/new.mjs'),'utf8'),'export const caption="Ready";\n');
  assert.equal((await write('src/new.mjs','overwrite')).isError,true);
  assert.equal((await write('cancelled.mjs','late',AbortSignal.abort())).isError,true);
  await reader.execute('read',{path:'app.mjs'});
  assert.equal((await write('app.mjs','new')).isError,undefined);
  assert.equal(await readFile(join(cwd,'app.mjs'),'utf8'),'new');
  await reader.execute('read-created',{path:'src/new.mjs'});
  assert.equal((await write('src/new.mjs','export const caption="Repaired";\n')).isError,undefined);
  assert.match(await readFile(join(cwd,'src/new.mjs'),'utf8'),/Repaired/);
  controller.abort();
  assert.equal((await write('app.mjs','late')).isError,true);
});
