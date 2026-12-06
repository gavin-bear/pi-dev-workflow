import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareEvaluations } from '../extensions/evaluation.mjs';
import { projectEvaluation } from '../evaluation/project.mjs';

const baseline='a'.repeat(40);
const contract={id:'project-demo',baseline,objective:'Make the Save button accessible',
  files:['src/app.js'],browserGate:'Browser',gates:[{name:'Browser',argv:['/usr/bin/true']}],
  reference:[{path:'src/app.js',from:'bad',to:'good'}]};

test('project evaluation locks the exact Git baseline, write scope and browser gate',()=>{
  const project=projectEvaluation(contract);
  assert.equal(project.baseline,baseline);
  assert.throws(()=>projectEvaluation({...contract,baseline:'HEAD'}));
  assert.throws(()=>projectEvaluation({...contract,browserGate:'missing'}));
  assert.throws(()=>projectEvaluation({...contract,reference:[{path:'test.mjs',from:'a',to:'b'}]}));
  assert.throws(()=>projectEvaluation({...contract,gates:[{name:'Browser',argv:['npm','test']}]}));
});

test('project replay compares independently verified shared behavior without claiming external-model results',()=>{
  const evidence={harness:'plain',ponytail:true,skill:'default',schedule:'adaptive',models:['fixture/reviewer'],
    knowledge:'off',history:'fresh-project',scope:['src/app.js'],budgets:{},provider:'fixture',thinking:'off',runtime:{projectGates:['Browser']}};
  const row=(arm,n)=>({id:'a0000000-0000-4000-8000-'+String(n).padStart(12,'0'),started:'2026-01-01T00:00:00Z',
    scenario:'project-demo',baseline,contract:'b'.repeat(64),suite:'project-'+arm,measurement:'project-deterministic-provider',
    experiment:{...evidence,harness:arm},runnerStatus:'completed',status:'gate-passed',resultScope:'behavior gate only',
    commonRevision:{commit:baseline,diffHash:'b'.repeat(64)},commonGates:[{name:'Browser',exitCode:0}],execution:arm==='workflow'?'single':undefined,
    taskEvidence:arm==='workflow'?{id:'b0000000-0000-4000-8000-'+String(n).padStart(12,'0'),phase:'development'}:undefined,
    taskId:arm==='workflow'?'b0000000-0000-4000-8000-'+String(n).padStart(12,'0'):undefined,
    modelRecords:[{provider:'fixture',modelId:'reviewer',thinking:'off',requestCount:1}]});
  const a=[row('plain',1),row('plain',2)],b=[row('workflow',3),row('workflow',4)];
  const [result]=compareEvaluations(a,b);
  assert.equal(result.comparison,'comparable');
  assert.equal(result.measurement,'project-deterministic-provider');
  assert.deepEqual(result.arms.map(row=>row.behavior.passed),[2,2]);
  assert.deepEqual(result.arms.map(row=>row.accepted),[0,0]);
  assert.equal(compareEvaluations(a,b.map(row=>({...row,commonRevision:{commit:baseline,diffHash:'b'.repeat(64)},commonGates:[]})))[0].comparison,'incomparable');
  assert.equal(compareEvaluations(a,b.map(row=>({...row,modelRecords:[{...row.modelRecords[0],modelId:'other'}]})))[0].comparison,'incomparable');
  assert.equal(compareEvaluations(a,b.map(row=>({...row,experiment:{...row.experiment,harness:'plain'}})))[0].comparison,'incomparable');
});
