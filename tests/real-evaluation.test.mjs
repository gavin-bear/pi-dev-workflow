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
  await writeFile(gate,'import {readFileSync} from "node:fs"; process.exit(readFileSync("app.mjs","utf8").includes("New") ? 0 : 1);\n');
  const git=(...argv)=>execFileSync('/usr/bin/git',['-c','user.name=Eval','-c','user.email=eval@example.invalid',
    '-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...argv],{cwd,encoding:'utf8'}).trim();
  git('init','-q','--template=');
  git('add','app.mjs');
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
});
