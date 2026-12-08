import { randomUUID } from 'node:crypto';
import { suspectedSecret } from './reviewer.mjs';

export const CONVERSATION = 'pi-dev-workflow/conversation-v1';
const registry = () => globalThis[Symbol.for('@agegr/pi-web/session-liveness/v1')];
export const hasWorkflowCards = () => registry()?.version === 1 && registry()?.workflowCards === 1;
const approvalChoices = ['确认', '拒绝'];
export const legacyTimePause = ({reason, detail} = {}) => reason === 'budget' &&
  /^(?:任务累计执行时间已耗尽|The elapsed execution budget is exhausted)/u.test(detail ?? '');

export function transcriptText(value, limit = 8000) {
  const text = String(value ?? '');
  if (suspectedSecret.test(text) || /\bBearer\s+\S+|:\/\/[^\s/@]+:[^\s/@]+@/iu.test(text)) return '内容含疑似敏感信息，未保存。';
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…（显示已截断）`;
}

export function workflowConversation(pi) {
  const post = (kind, title, detail, metadata = {}) => {
    if (!hasWorkflowCards()) return;
    const content = transcriptText(detail);
    const label = transcriptText(title, 300);
    pi.sendMessage({ customType: CONVERSATION, display: true, content: [label, content].filter(Boolean).join('\n\n'),
      details: { ...metadata, kind, title: label, detail: content } }, { triggerTurn: false });
  };
  return {
    post,
    async approve(ctx, title, description, signal) {
      const id = randomUUID();
      let status = '已取消';
      try {
        const value = await ctx.ui.select(`[pi-dev-workflow:card-confirm] ${id}\n${title.replace(/\s*\n\s*/gu, ' ')}\n\n${description}`, [...approvalChoices], signal ? {signal} : undefined);
        signal?.throwIfAborted();
        status = value === approvalChoices[0] ? '已批准' : value === approvalChoices[1] ? '已拒绝' : '已取消';
        return status === '已批准';
      } finally {
        post('approval', title, description, { id, status });
      }
    },
    async decision(ctx, title, prompt, signal, valid) {
      const id = randomUUID();
      let answer;
      try {
        for (;;) {
          const value = await ctx.ui.input(`[pi-dev-workflow:card-decision] ${id}\n${title}`, prompt, {signal});
          signal?.throwIfAborted();
          if (value === undefined) return;
          if (valid(value)) { answer = value; return value; }
          prompt = '未记录上次输入。请输入不含敏感信息、最多 1600 字的具体答案。';
        }
      } finally {
        post('decision', title, answer ?? '', { id, status: answer === undefined ? '已取消' : '已回复' });
      }
    }
  };
}
