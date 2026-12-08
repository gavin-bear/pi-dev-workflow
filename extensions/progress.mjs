const phases = {
  requirements: '需求', brief: '需求与计划', design: '设计', planning: '计划', development: '开发',
  integration: '集成', verification: '验证', review: '审查', learning: '经验沉淀', accepted: '已验收'
};
const registry = () => globalThis[Symbol.for('@agegr/pi-web/session-liveness/v1')];
export const PROGRESS = 'pi-dev-workflow/progress';
export const chatPromptTitle = (title, prefix) => registry()?.version === 1 ? `[pi-dev-workflow:${prefix}] ${title}` : title;
export const phaseLabel = phase => Object.hasOwn(phases, phase) ? phases[phase] : phase;

export function webSessionAnchor(ctx, command = '/dev · 工程工作流', initialOnly = true) {
  if (registry()?.version !== 1) return;
  const session = ctx.sessionManager;
  if (!session.getSessionFile() || (initialOnly && session.getEntries().some(entry => entry.type === 'message' &&
      ['user', 'assistant'].includes(entry.message?.role)))) return;
  // 当前 Pi 的扩展类型只声明只读接口；Web 宿主实际提供 SessionManager。
  if (typeof session.appendMessage !== 'function') return;
  session.appendMessage({ role: 'user', content: [{ type: 'text', text: command }], timestamp: Date.now() });
}

export function bindWebStop(ctx, onStop) {
  if (!ctx.hasUI || registry()?.version !== 1 || typeof ctx.ui.custom !== 'function') return {close:() => {}};
  let closed = false, dismiss;
  const release = registry().register({name:'pi-dev-workflow',sessionId:ctx.sessionManager.getSessionId(),
    sessionFile:ctx.sessionManager.getSessionFile() || undefined,isActive:()=>!closed});
  // 不认领侧栏卡片：Pi Web 的原生停止会取消会话中的待处理 UI 请求。
  // 延后返回组件，宿主只保留取消监听，不创建阻塞输入框。
  const watch = Promise.resolve().then(() => ctx.ui.custom((_tui,_theme,_keys,done) => new Promise(resolve => {
    dismiss = () => { done(); resolve({render:()=>[],invalidate:()=>{}}); };
    if (closed) queueMicrotask(dismiss);
  }))).then(() => { if (!closed) onStop(); }, () => { if (!closed) onStop(); });
  return {async close() { closed=true; release(); dismiss?.(); await watch; }};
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
