import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createProgress, progressPanel, webSessionAnchor } from '../extensions/progress.mjs';

const symbol = Symbol.for('@agegr/pi-web/session-liveness/v1');

test('Pi Web 在首个普通消息前为独立工作流保存会话，不启动模型回合', t => {
  globalThis[symbol] = {version:1};
  t.after(()=>delete globalThis[symbol]);
  const entries = [], messages = [];
  const ctx = {sessionManager:{getSessionFile:()=>'/fake/session.jsonl',getEntries:()=>entries,
    appendMessage:message=>entries.push({type:'message',message})}};
  const pi = {sendMessage:(message,options)=>messages.push({message,options})};
  webSessionAnchor(pi,ctx);
  webSessionAnchor(pi,ctx);
  assert.equal(entries.length,1);
  assert.equal(entries[0].message.role,'user');
  assert.equal(messages.length,1);
  assert.equal(messages[0].options.triggerTurn,false);
});

test('面板按阶段接收增量、限制明细体积并在结束后释放会话保护', async t => {
  let lease, claim, releases = 0, draws = 0;
  globalThis[symbol] = {version:1,register:options=>{lease=options;return ()=>releases++;}};
  t.after(()=>delete globalThis[symbol]);
  const ctx = {hasUI:true,sessionManager:{getSessionId:()=>'session',getSessionFile:()=>'/fake/session.jsonl'},
    ui:{custom:factory=>{factory({requestRender:()=>draws++});return Promise.resolve();}}};
  const pi = {events:{emit:(event,value)=>{assert.equal(event,'pi-web/v1/claim-ui');claim=value;}},
    getCommands:()=>[{name:'dev',source:'extension',sourceInfo:{origin:'package',baseDir:fileURLToPath(new URL('..',import.meta.url))}}]};
  const timeline = createProgress();
  const render = progressPanel(pi,ctx,timeline.data);
  await Promise.resolve();
  assert.equal(claim.entry,'./extensions/web-progress.mjs');
  assert.equal(lease.sessionId,'session');
  assert.equal(lease.isActive(),true);
  assert.equal(claim.placement,'panel');
  timeline.start('requirements','等待读取授权');
  render();
  assert.equal(claim.props().current,'等待读取授权');
  timeline.start('development','开始开发');
  for(let i=0;i<50;i++) timeline.detail(`工具 ${i} `+'x'.repeat(300));
  assert.equal(claim.props().phases[1].rows.length,12);
  assert.equal(claim.props().phases[1].rows.at(-1).length,240);
  assert.ok(claim.props().phases[0].ended);
  timeline.finish('已暂停');
  render(true);
  assert.equal(lease.isActive(),false);
  assert.equal(releases,1);
  assert.equal(draws,2);
});
