import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, route, projectCapabilities, allowsSpecialty, browserContract, validateConfig } from '../extensions/core.mjs';

test('backend tasks use project gates and skip browser and design dependencies', () => {
  const task = parseArgs('修复 API 返回的页面数据');
  const plan = route(task,{});
  const result = projectCapabilities(task,{},'/repo',['pom.xml','src/main/java/example/Order.java'],plan);
  assert.equal(result.profile,'backend');
  assert.equal(result.browser.eligible,false);
  assert.equal(allowsSpecialty('ui-ux-pro-max',result),false);
  assert.equal(allowsSpecialty('superpowers-debug',result),true);
});

test('fullstack role routing uses worker ownership and honours explicit off', () => {
  const options = parseArgs('修改前端页面及 Java API');
  const plan = route(options,{});
  const result = projectCapabilities(options,{},'/repo',['pom.xml','web/app.tsx'],plan);
  assert.equal(result.profile,'fullstack');
  assert.equal(allowsSpecialty('dev-ui',result,{files:['src/main/java/Order.java'],phase:'development'}),false);
  assert.equal(allowsSpecialty('dev-ui',result,{files:['web/app.tsx'],phase:'development'}),true);
  assert.equal(allowsSpecialty('impeccable',result,{files:['web/app.tsx'],phase:'development'}),false);
  const off = parseArgs('--browser=off 修改前端页面');
  const disabled = projectCapabilities(off,{projects:{'/repo':{capabilities:{browser:'on'}}}},'/repo',['web/app.tsx'],plan);
  assert.equal(disabled.browser.eligible,false);
  assert.throws(()=>browserContract(disabled,{requiredBrowserGate:{name:'required'}},[]),/浏览器/);
  assert.throws(()=>browserContract(disabled,{},[{name:'E2E',capability:'browser'}]),/浏览器/);
  assert.throws(()=>browserContract(disabled,{outputs:{requirements:{browserGate:'configured'}}},[{name:'configured'}]),/浏览器/);
  const inherited = validateConfig({projects:{'/repo':{profile:'backend',capabilities:{browser:'off'}}}});
  assert.equal(projectCapabilities(parseArgs('--browser=on 表单交互'),inherited,'/repo',[],plan).browser.eligible,false);
});

test('disabled exploration denies unapproved URLs, raw commands and injected Browser options', async () => {
  const {validBrowserOperation}=await import('../extensions/browser-exploration.mjs');
  const allowed=['web/index.html'];
  assert.ok(validBrowserOperation({action:'open',file:allowed[0]},allowed));
  assert.ok(validBrowserOperation({action:'fill',target:'f1e23',text:'Synthetic test value'},allowed));
  for (const input of [{action:'open',file:'https://example.com'},
    {action:'eval',text:'ignored'},{action:'snapshot',config:'/elsewhere'},{action:'click',target:'#some-element'},
    {action:'fill',target:'e1',text:'--config=alternate'}]) assert.equal(validBrowserOperation(input,allowed),false);
});

test('an explicitly required project browser gate stays bound when the configuration changes', async () => {
  const {gateRequirements}=await import('../extensions/engine.mjs');
  const browser={name:'UI behavior',argv:['playwright','test'],capability:'browser'};
  const unit={name:'Unit test',argv:['go','test','./...']};
  const task={requiredProjectBrowserGates:[browser]};
  assert.doesNotThrow(()=>gateRequirements(task,[unit,browser]));
  assert.throws(()=>gateRequirements(task,[unit]),/必要项目浏览器门禁缺失/);
  assert.throws(()=>gateRequirements(task,[unit,{...browser,argv:['playwright','--version']}]),/必要项目浏览器门禁缺失/);
});
