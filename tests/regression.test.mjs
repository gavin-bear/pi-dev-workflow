import test from 'node:test';
import assert from 'node:assert/strict';
import { selectRegressionSources, browserRecipe, discoverRegression, behaviorImplementation, browserCandidateIdentity } from '../extensions/regression.mjs';

const sha = character => character.repeat(64);
const request = {file:'public/index.html',name:'Todo item',gate:'Browser checks',contract:sha('a'),
  baseline:'b'.repeat(40), evidenceDir:'/results', chrome:'/Applications/Chrome'};
const project=sha('d'), verifier=behaviorImplementation;
const uid = number => '00000000-0000-4000-8000-' + String(number).padStart(12,'0');
const receipt = number => ({ id:uid(number), taskId:uid(number+10), contract:request.contract, baseline:request.baseline,
  measurement:'project-deterministic-provider', runnerStatus:'completed', integrityIssues:[], status:'accepted',
  arm:'workflow', metrics:{accepted:true}, experiment:{scope:[request.file],runtime:{projectGates:[request.gate]}},
  commonRevision:{commit:request.baseline,diffHash:sha('c')}, commonGates:[{name:request.gate,exitCode:0}],
  taskEvidence:{acceptance:{review:{results:[{inspectedFiles:[request.file]}]}}} });

test('regression nomination requires independent scoped task receipts and reports live conflicts', () => {
  const plain = [receipt(1),receipt(2),receipt(3)];
  assert.equal(selectRegressionSources(plain,request,project).sources.length,0);
  const observed=(row,outcome='passed',intent='required')=>{
    const gate=row.commonGates[0];
    const observation={schema:1,source:'bundled-browser-behavior',implementation:verifier,steps:outcome==='passed'?['navigate','locate','fill','pre-enter-absent','enter','no-enter-control','assert']:[],
      file:request.file,locator:{role:'textbox',name:request.name,exact:true},assertion:{action:'enter-adds-listitem',value:'Pi workflow regression item'},
      outcome,browserVersion:'157.0.0.0',fileHash:sha('f'),errors:0,blockedRequests:0};
    return {...row,project,behaviorIntent:intent,experiment:{...row.experiment,runtime:{...row.experiment.runtime,browserVerifier:verifier}},
      commonGates:[{...gate,browser:{...observation,taskId:row.taskId,project,contract:row.contract,revision:row.commonRevision,exitCode:gate.exitCode}}]};
  };
  const rows=plain.map(row=>observed(row));
  assert.equal(selectRegressionSources(rows,request,project).sources.length,3);
  const unknown = structuredClone(rows);
  for (const row of unknown) {
    row.experiment.runtime.browserVerifier = row.commonGates[0].browser.implementation = sha('e');
  }
  const untrusted = selectRegressionSources(unknown,request,project);
  assert.equal(untrusted.sources.length,0);
  assert.ok(untrusted.observations.every(row=>row.kind==='unknown-executor'));
  const legacy=structuredClone(rows);
  for (const row of legacy) {
    row.experiment.runtime.browserVerifier = row.commonGates[0].browser.implementation =
      '0dacb6c2b771318023d16d37a046b796b6fa05361ebd3f539bd86c57a205ec34';
    row.commonGates[0].browser.steps=['navigate','locate','fill','enter','assert'];
  }
  const historical=selectRegressionSources(legacy,request,project);
  assert.equal(historical.sources.length,0);
  assert.ok(historical.observations.every(row=>row.kind==='historical-executor-replay-required'));
  assert.equal(selectRegressionSources(rows,request,sha('0')).sources.length,0);
  const replay = observed({...receipt(3),taskId:rows[0].taskId});
  assert.equal(selectRegressionSources([rows[0],rows[1],replay],request,project).sources.length,2);
  const failed = {...receipt(4),status:'paused',metrics:{accepted:'unknown'},commonGates:[{name:request.gate,exitCode:1}]};
  const baseline = observed({...failed,arm:'baseline',commonRevision:{commit:request.baseline,diffHash:sha('1')}},'named-textbox-missing','baseline-negative');
  const expected = observed({...failed,id:uid(5),arm:'negative',commonRevision:{commit:request.baseline,diffHash:sha('2')}},'keyboard-result-missing','expected-negative');
  const outage=observed({...failed,id:uid(6),commonGates:[{name:request.gate,exitCode:2}]},'environment');
  const normal=selectRegressionSources([...rows,baseline,expected,outage],request,project);
  assert.deepEqual(normal.conflicts,[]);
  const discovered=discoverRegression([...rows,baseline,expected,outage],project,request.evidenceDir,request.chrome);
  assert.deepEqual(discovered,[request]);
  assert.deepEqual(discoverRegression(plain,project,request.evidenceDir,request.chrome),[]);
  assert.ok(normal.observations.some(row=>row.kind==='baseline-negative'));
  assert.ok(normal.observations.some(row=>row.kind==='expected-negative'));
  assert.ok(normal.observations.some(row=>row.kind==='environment-failure'));
  const actual=observed(failed,'keyboard-result-missing');
  const conflict=selectRegressionSources([...rows,baseline,expected,outage,actual],request,project);
  assert.ok(conflict.conflicts.some(row=>row.kind==='unexpected-regression'));
  assert.ok(conflict.conflicts.some(row=>row.kind==='contradictory-evidence' && row.runIds.length===4));
  const mismatch={...actual,integrityIssues:['workflow-common-gate-mismatch'],
    commonRevision:{diffHash:actual.commonRevision.diffHash,commit:actual.commonRevision.commit}};
  const replayMismatch=selectRegressionSources([...rows,mismatch],request,project);
  assert.ok(replayMismatch.conflicts.some(row=>row.kind==='unexpected-regression'));
  assert.ok(replayMismatch.conflicts.some(row=>row.kind==='contradictory-evidence' && row.runIds.length===4));
  assert.equal(selectRegressionSources([...rows,{...actual,contract:sha('0')}],request,project).conflicts.length,0);
  assert.equal(selectRegressionSources([...rows,{...actual,integrityIssues:['unsupported-success']}],request,project).conflicts.length,0);
});

test('the generated browser recipe has a narrow literal input and a fixed interaction', () => {
  const recipe = browserRecipe(request);
  assert.equal(recipe.assertion.action,'enter-adds-listitem');
  assert.equal(recipe.assertion.textbox,'Todo item');
  for (const file of ['../private.html','.git/fixture.html','secret.html','src/page.js','src/:page.html']) {
    assert.throws(() => browserRecipe({...request,file}));
  }
  assert.throws(() => browserRecipe({...request,name:'token=unsafe'}));
  assert.throws(() => browserRecipe({...request,command:'sh'}));
});


test('browser candidate identity covers gate, receipt migration and browser path', () => {
  const identity = browserCandidateIdentity('/project','operator-proposed',request);
  assert.deepEqual(browserCandidateIdentity('/project','operator-proposed',Object.fromEntries(Object.entries(request).reverse())),identity);
  for (const change of [{gate:'Other gate'},{evidenceDir:'/moved'},{chrome:'/Other/Chrome'}]) {
    const updated=browserCandidateIdentity('/project','operator-proposed',{...request,...change});
    assert.notEqual(updated.id,identity.id);
    assert.notEqual(updated.version,identity.version);
  }
});
