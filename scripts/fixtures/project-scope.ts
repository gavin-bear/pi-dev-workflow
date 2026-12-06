import { join } from 'node:path';
import { resolveSafeTarget } from '../../extensions/core.mjs';

export default function projectScope(pi) {
  const allowed = new Set(JSON.parse(process.env.PI_DEV_PROJECT_SCOPE ?? '[]'));
  pi.on('tool_call', async (event, ctx) => {
    if (event.toolName !== 'read' && event.toolName !== 'write') return { block: true, reason: 'Project replay permits read and write only.' };
    const target = await resolveSafeTarget(ctx.cwd, event.input.path, event.toolName === 'write');
    if (!target || ![...allowed].some(path => join(ctx.cwd, path) === target.actual)) {
      return { block: true, reason: 'Outside the project evaluation file scope.' };
    }
  });
}
