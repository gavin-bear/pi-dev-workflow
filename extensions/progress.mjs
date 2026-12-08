import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const phases = {
  requirements: '需求', brief: '需求与计划', design: '设计', planning: '计划', development: '开发',
  integration: '集成', verification: '验证', review: '审查', learning: '经验沉淀', accepted: '已验收'
};
const registry = () => globalThis[Symbol.for('@agegr/pi-web/session-liveness/v1')];
export const PROGRESS = 'pi-dev-workflow/progress';
export const phaseLabel = phase => Object.hasOwn(phases, phase) ? phases[phase] : phase;

export function webSessionAnchor(pi, ctx) {
  if (registry()?.version !== 1) return;
  const session = ctx.sessionManager;
  if (!session.getSessionFile() || session.getEntries().some(entry => entry.type === 'message' &&
      ['user', 'assistant'].includes(entry.message?.role))) return;
  // 当前 Pi 的扩展类型只声明只读接口；Web 宿主实际提供 SessionManager。
  if (typeof session.appendMessage !== 'function') return;
  session.appendMessage({ role: 'user', content: [{ type: 'text', text: '/dev · 工程工作流' }], timestamp: Date.now() });
  pi.sendMessage({customType:PROGRESS,display:true,content:'已打开工作流会话。运行状态也可在同一工作区通过 `/dev-state` 查看。'}, {triggerTurn:false});
}

export function progressPanel(pi, ctx, data) {
  const web = registry();
  if (!ctx.hasUI || web?.version !== 1 || typeof ctx.ui.custom !== 'function') return;
  let redraw = () => {};
  const release = data.done ? () => {} : web.register({name:'pi-dev-workflow',sessionId:ctx.sessionManager.getSessionId(),
    sessionFile:ctx.sessionManager.getSessionFile() || undefined,isActive:()=>!data.done});
  const source = pi.getCommands?.().find(command=>command.name==='dev' && command.source==='extension')?.sourceInfo;
  const card = fileURLToPath(new URL('./web-progress.mjs',import.meta.url));
  const relativeCard = source?.origin==='package' && source.baseDir && isAbsolute(source.baseDir)
    ? relative(resolve(source.baseDir),card).split(sep).join('/') : 'web-progress.mjs';
  void Promise.resolve().then(()=>ctx.ui.custom((tui) => {
    pi.events.emit('pi-web/v1/claim-ui',{entry:'./'+relativeCard,placement:'panel',props:()=>data});
    redraw = () => tui.requestRender();
    return {render:()=>[],invalidate:()=>{}};
  })).catch(() => {});
  return (done = false) => {
    if (done) release();
    try { redraw(); } catch { /* 界面已关闭时不影响任务 */ }
  };
}

export function createProgress() {
  const data = {title:'开发工作流',current:'准备任务',started:Date.now(),done:false,phases:[]};
  let phase;
  return {
    data,
    start(key, status, separate = false) {
      if (!phase || phase.key !== key || separate) {
        if (phase) phase.ended = Date.now();
        phase = {id:(phase?.id ?? 0)+1,key,label:phaseLabel(key),started:Date.now(),rows:[],omitted:0};
        data.phases.push(phase);
        if (data.phases.length > 16) data.phases.shift();
      }
      data.current = status;
      this.detail(status);
    },
    detail(text) {
      if (!phase || data.done) return;
      if (phase.rows.length === 12) { phase.rows.shift(); phase.omitted++; }
      phase.rows.push(String(text).slice(0, 240));
    },
    finish(status) {
      data.current = status;
      data.done = true;
      if (phase) phase.ended = Date.now();
    }
  };
}
