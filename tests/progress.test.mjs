import test from 'node:test';
import assert from 'node:assert/strict';
import { bindWebStop, createProgress, webSessionAnchor } from '../extensions/progress.mjs';
import { workflowNotice, workflowObservation } from '../extensions/observer.mjs';

const symbol = Symbol.for('@agegr/pi-web/session-liveness/v1');

test('Pi Web 开工时记录实际输入，不启动额外模型回合', t => {
  globalThis[symbol] = {version:1};
  t.after(()=>delete globalThis[symbol]);
  const entries = [];
  const ctx = {sessionManager:{getSessionFile:()=>'/fake/session.jsonl',getEntries:()=>entries,
    appendMessage:message=>entries.push({type:'message',message})}};
  webSessionAnchor(ctx,'dev --fast 修复取消流程');
  webSessionAnchor(ctx);
  assert.equal(entries.length,1);
  assert.equal(entries[0].message.role,'user');
  assert.equal(entries[0].message.content[0].text,'dev --fast 修复取消流程');
});

test('Pi Web 停止结束扩展 UI，并取消本次工作；自然结束不触发取消', async t => {
  let lease, releases=0, rejectUi;
  globalThis[symbol] = {version:1,register:options=>{lease=options;return ()=>releases++;}};
  t.after(()=>delete globalThis[symbol]);
  const ctx = {hasUI:true,sessionManager:{getSessionId:()=>'session',getSessionFile:()=>'/fake/session.jsonl'},
    ui:{custom:factory=>new Promise((resolve,reject)=>{
      rejectUi=reject;
      void factory(null,null,null,resolve).then(component=>assert.deepEqual(component.render(),[]));
    })}};
  const controller = new AbortController();
  const stop = bindWebStop(ctx,()=>controller.abort());
  await Promise.resolve();
  assert.equal(lease.isActive(),true);
  rejectUi(new DOMException('Extension UI cancelled by Stop','AbortError'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(controller.signal.aborted,true);
  await stop.close();
  assert.equal(lease.isActive(),false);
  assert.equal(releases,1);
  const normal = bindWebStop(ctx,()=>assert.fail('自然完成不能触发停止'));
  await normal.close();
  assert.equal(releases,2);
});

test('聊天回看按阶段限制明细体积', () => {
  const timeline=createProgress();
  timeline.start('requirements','等待读取授权');
  timeline.start('development','开始开发');
  for(let i=0;i<50;i++) timeline.detail(`工具 ${i} `+'x'.repeat(300));
  assert.equal(timeline.data.phases[1].rows.length,12);
  assert.equal(timeline.data.phases[1].rows.at(-1).length,240);
  assert.ok(timeline.data.phases[0].ended);
  timeline.finish('已暂停');
  assert.equal(timeline.data.current,'已暂停');
  assert.ok(timeline.data.phases[1].ended);
});

test('只读观察只把仍在运行的审批显示为待处理，预算暂停可跨会话查看', () => {
  const task={id:'task',phase:'development',automation:{awaitingApproval:{kind:'gate-execution',time:'2026-12-10T02:00:00Z'}}};
  assert.equal(workflowNotice(workflowObservation(task,false)),undefined);
  assert.equal(workflowNotice(workflowObservation(task,true)).kind,'approval');
  task.automation={paused:true,reason:'budget'};
  assert.equal(workflowNotice(workflowObservation(task,false)).kind,'budget');
  assert.equal(workflowNotice({taskId:'task',state:'unverified-acceptance',accepted:'invalid'}),undefined);
});
