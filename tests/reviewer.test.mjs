import assert from 'node:assert/strict';
import { link, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { diffPages, reviewReader, runChild, runReviewer } from '../extensions/reviewer.mjs';

const model = { provider: 'fixture', id: 'review', cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } };
const task = { outputs: { requirements: { criteria: ['Preserve behavior'], scope: ['Approved source'] } } };
const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 0.001 } };
const pass = 'PASS Checked the approved implementation against behavior and boundary conditions.';

// Only the external Agent/provider is replaced; file reads, coverage and review policy are real.
function agentFor(script) {
  let index = 0;
  return class {
    constructor(options) { this.options = options; this.state = { messages: [] }; this.index = index++; }
    abort() { this.aborted = true; }
    async prompt(raw) {
      const result = await script(this, JSON.parse(raw), this.index);
      this.state.messages.push({ role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: pass }], usage, ...result });
    }
  };
}
const textResult = text => ({ content: [{ type: 'text', text }] });
async function readBatch(agent, input) {
  const tool = agent.options.initialState.tools[0];
  for (const range of input.reviewRanges ?? input.approvedFiles.map(path => ({ path }))) {
    await tool.execute('read', { path: range.path, offset: range.offset, length: range.length });
  }
}
async function fixture(t, entries = { 'a.js': 'export const a = 1;\n', 'b.js': 'export const b = 2;\n' }) {
  const cwd = await mkdtemp(join(tmpdir(), 'pi-review-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(entries)) await writeFile(join(cwd, path), text);
  return cwd;
}
const review = (Agent, cwd, files, options) => runReviewer(Agent, {}, model, 'off', cwd, task, files, 'Correctness', options);
const child = (Agent, options = {}, ctx = {}) => runChild(Agent, ctx, {
  model, thinking: 'off', tools: [], systemPrompt: 'Review', input: {}, ...options
});

// Regression: a single real read plus model claims must not authorize the entire scope.
test('one inspected file cannot PASS two approved files or forge inspectedFiles', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async agent => {
    await agent.options.initialState.tools[0].execute('one', { path: 'a.js' });
    return textResult('PASS Both files are safe. ' + JSON.stringify({ inspectedFiles: ['a.js', 'b.js'], reviewedFiles: ['a.js', 'b.js'] }));
  }), cwd, ['a.js', 'b.js']);
  assert.equal(result.ok, false);
  assert.notEqual(result.verdict, 'PASS');
  assert.deepEqual(result.inspectedFiles, ['a.js']);
  assert.deepEqual(result.missingFiles, ['b.js']);
});

test('bare PASS is not review evidence even after every file is read', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async (agent, input) => { await readBatch(agent, input); return textResult('PASS'); }), cwd, ['a.js']);
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'missing-review-evidence');
});

test('complete review preserves inspected compatibility and returns structured evidence', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(readBatch), cwd, ['a.js', 'b.js']);
  assert.equal(result.ok, true);
  assert.equal(result.verdict, 'PASS');
  assert.deepEqual(result.inspectedFiles, ['a.js', 'b.js']);
  assert.deepEqual(result.inspected, result.inspectedFiles);
  assert.deepEqual(result.missingFiles, []);
  assert.deepEqual(result.reviewedFiles, ['a.js', 'b.js']);
  assert.equal(result.severity, 'info');
  assert.ok(result.evidence.length > 0);
  assert.ok(result.findings.every(finding => finding.severity && finding.evidence));
  assert.match(result.readEvidence[0].sha256, /^[a-f0-9]{64}$/);
});

test('large files are paged across bounded independent batches until fully reviewed', async t => {
  const cwd = await fixture(t, { 'large.js': 'const example = 1;\n'.repeat(12_000) });
  const inputs = [];
  const result = await review(agentFor(async (agent, input) => { inputs.push(input); await readBatch(agent, input); }), cwd, ['large.js']);
  assert.equal(result.ok, true);
  assert.ok(inputs.length > 1);
  assert.ok(inputs.every(input => input.reviewRanges.reduce((size, range) => size + range.length, 0) <= 32_768));
  assert.deepEqual(result.reviewedFiles, ['large.js']);
  const ranges = result.readEvidence.filter(entry => entry.path === 'large.js');
  assert.equal(ranges[0].offset, 0);
  // Each ASCII fixture line is 19 bytes, including its newline.
  assert.equal(ranges.at(-1).end, 228_000);
  assert.ok(ranges.length > 8);
});

test('many small files are batched rather than silently exceeding eight reads', async t => {
  const entries = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`file-${i}.js`, 'export default 1;']));
  const cwd = await fixture(t, entries);
  const result = await review(agentFor(readBatch), cwd, Object.keys(entries));
  assert.equal(result.ok, true);
  assert.equal(result.inspectedFiles.length, 19);
  assert.ok(result.batches.length > 1);
});

test('coverage merges real ranges, never duplicate reads or skipped middle bytes', async t => {
  const cwd = await fixture(t, { 'a.js': 'abcdefghijkl' });
  const reader = reviewReader(cwd, ['a.js'], { pageBytes: 4 });
  const read = offset => reader.tool.execute('read', { path: 'a.js', offset, length: 4 });
  await read(0); await read(0); await read(8);
  assert.equal(reader.inspected.has('a.js'), false);
  await read(4);
  assert.equal(reader.inspected.has('a.js'), true);
});

test('UTF-8 byte pages retain complete characters and record actual coverage', async t => {
  const cwd = await fixture(t, { 'a.js': '你🙂好\n你🙂好\n' });
  const reader = reviewReader(cwd, ['a.js'], { pageBytes: 5 });
  for (const offset of [0, 5, 10, 15, 20]) {
    const result = await reader.tool.execute('read', { path: 'a.js', offset, length: 5 });
    assert.notEqual(result.isError, true);
    assert.ok(!result.content[0].text.includes('\uFFFD'));
    assert.equal(reader.inspected.has('a.js'), offset === 20);
  }
});

test('empty files require a successful real read and invalid ranges never count', async t => {
  const cwd = await fixture(t, { 'empty.js': '' });
  const reader = reviewReader(cwd, ['empty.js']);
  for (const offset of [-1, 1, 0.5]) {
    const result = await reader.tool.execute('read', { path: 'empty.js', offset });
    assert.equal(result.isError, true);
    assert.equal(reader.inspected.size, 0);
  }
  assert.notEqual((await reader.tool.execute('read', { path: 'empty.js' })).isError, true);
  assert.equal(reader.inspected.has('empty.js'), true);
});

test('file mutation invalidates accumulated coverage instead of combining revisions', async t => {
  const cwd = await fixture(t, { 'a.js': 'abcdefgh' });
  const reader = reviewReader(cwd, ['a.js'], { pageBytes: 4 });
  await reader.tool.execute('read', { path: 'a.js', offset: 0, length: 4 });
  await writeFile(join(cwd, 'a.js'), 'new version is longer');
  const result = await reader.tool.execute('read', { path: 'a.js', offset: 4, length: 4 });
  assert.equal(result.isError, true);
  assert.equal(reader.inspected.has('a.js'), false);
});

test('unreadable, binary, sensitive and linked sources cannot PASS', async t => {
  const cwd = await fixture(t, { 'a.js': 'safe', 'binary.js': Buffer.from([0, 1]), 'token.js': 'api_key = "abcdefghijklmnop"' });
  await symlink(join(cwd, 'a.js'), join(cwd, 'sym.js'));
  await link(join(cwd, 'a.js'), join(cwd, 'hard.js'));
  for (const path of ['missing.js', 'binary.js', 'token.js', 'sym.js', 'hard.js', '../outside.js']) {
    const result = await review(agentFor(readBatch), cwd, [path]);
    assert.equal(result.ok, false, path);
    assert.notEqual(result.verdict, 'PASS', path);
  }
});

test('credential crossing a page boundary is not exposed or counted', async t => {
  const cwd = await fixture(t, { 'a.js': 'x'.repeat(60) + '\napi_key = abcdefghijklmnopqrstuvwxyz' });
  const reader = reviewReader(cwd, ['a.js'], { pageBytes: 64 });
  const result = await reader.tool.execute('read', { path: 'a.js', offset: 64, length: 64 });
  assert.equal(result.isError, true);
  assert.ok(!JSON.stringify(result).includes('abcdefghijklmnopqrstuvwxyz'));
  assert.equal(reader.inspected.size, 0);
});

test('any BLOCK survives later PASS batches and carries severity and evidence', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async (agent, input, index) => {
    await readBatch(agent, input);
    return textResult(index === 0 ? JSON.stringify({ verdict: 'BLOCK', findings: [{ severity: 'high', evidence: 'a.js: missing validation', message: 'Validate inputs.' }] }) : pass);
  }), cwd, ['a.js', 'b.js'], { batchSize: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.verdict, 'BLOCK');
  assert.equal(result.severity, 'high');
  assert.match(result.evidence, /missing validation/);
  assert.equal(result.findings[0].severity, 'high');
});

test('high severity findings override a contradictory PASS', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    return textResult(JSON.stringify({ verdict: 'PASS', evidence: 'Reviewed implementation.', findings: [{ severity: 'critical', evidence: 'a.js: authorization is absent' }] }));
  }), cwd, ['a.js']);
  assert.equal(result.ok, true);
  assert.equal(result.verdict, 'BLOCK');
  assert.equal(result.severity, 'critical');
});

test('deleted files require caller-provided baseline content that the tool actually reads', async t => {
  const cwd = await fixture(t, {});
  const Agent = agentFor(readBatch);
  const missing = await review(Agent, cwd, ['old.js'], { deletedFiles: ['old.js'] });
  assert.equal(missing.ok, false);
  const complete = await review(Agent, cwd, ['old.js'], { deletedFiles: ['old.js'], baselineFiles: { 'old.js': 'export const old = true;' } });
  assert.equal(complete.ok, true);
  assert.deepEqual(complete.inspectedFiles, ['old.js']);
  assert.equal(complete.readEvidence[0].source, 'baseline');
});

test('caller diff is reviewed in bounded batches, not silently truncated', async t => {
  const cwd = await fixture(t);
  const diff = '+changed behavior\n'.repeat(2000);
  const seen = [];
  const result = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    if (input.diff) seen.push(input.diff);
  }), cwd, ['a.js'], { diff, batchBytes: 4096 });
  assert.equal(result.ok, true);
  assert.equal(seen.join(''), diff);
  assert.ok(seen.every(part => Buffer.byteLength(part) <= 4096));
});

test('UTF-8 diff budget counts three batches when byte division would round to two', async t => {
  const cwd = await fixture(t);
  const diff = 'a'.repeat(32_767) + '界' + 'b'.repeat(32_766);
  assert.equal(Buffer.byteLength(diff), 65_536);
  const seen = [];
  const result = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    if (input.diff) seen.push(input.diff);
  }), cwd, ['a.js'], { diff });
  assert.equal(result.verdict, 'PASS');
  assert.equal(seen.join(''), diff);
  assert.deepEqual(seen.map(page => Buffer.byteLength(page)), [32_767, 32_768, 1]);
  assert.deepEqual(diffPages(diff), seen);
});

for (const [error, failure] of [
  [Object.assign(new Error('private provider response'), { status: 429 }), 'rate-limit'],
  [new Error('context length exceeded: private prompt'), 'context-limit'],
  [Object.assign(new Error('private response'), { status: 403 }), 'permission'],
  [Object.assign(new Error('private response'), { name: 'AbortError' }), 'aborted'],
  [new Error('private provider response'), 'provider-error']
]) {
  test(`thrown child errors are classified as ${failure} without exposing provider data`, async () => {
    let result;
    try { result = await child(agentFor(async () => { throw error; })); }
    catch { assert.fail('runChild must return a sanitized failure, not leak the raw exception'); }
    assert.equal(result.ok, false);
    assert.equal(result.failure, failure);
    assert.ok(!JSON.stringify(result).includes('private'));
  });
}

test('assistant error messages are classified without returning raw text', async () => {
  const result = await child(agentFor(async () => ({ stopReason: 'error', errorMessage: '429 rate limit private payload', ...textResult('private payload') })));
  assert.equal(result.failure, 'rate-limit');
  assert.equal(result.text, '');
});

test('timeout cancels and rejects even a late stop response, with confirmation', async () => {
  const Agent = agentFor(async () => { await new Promise(resolve => setTimeout(resolve, 35)); });
  const result = await child(Agent, { timeoutMs: 5, cancelGraceMs: 100 });
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'aborted');
  assert.deepEqual(result.cancellation, { requested: true, reason: 'timeout', confirmed: true });
});

test('pre-aborted external signal cannot start a successful child', async () => {
  const controller = new AbortController();
  controller.abort(new Error('private abort reason'));
  let started = false;
  const result = await child(agentFor(async () => { started = true; }), { signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'aborted');
  assert.equal(started, false);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('maxOutput is forwarded while maxTurns is enforced at the stream boundary', async () => {
  const tokens = [];
  const ctx = { modelRegistry: { streamSimple: (_model, _context, options) => { tokens.push(options.maxTokens); return {}; } } };
  const Agent = agentFor(async agent => {
    for (let i = 0; i < 4; i++) agent.options.streamFn(model, {}, {});
  });
  const result = await child(Agent, { maxTurns: 2, maxOutput: 321 }, ctx);
  assert.deepEqual(tokens, [321, 321]);
  assert.equal(result.requests, 2);
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'turn-limit');
});

test('toolCallLimit prevents extra tool side effects and cannot be ignored by the model', async () => {
  let calls = 0;
  const tool = { name: 'example', execute: async () => { calls++; return { content: [] }; } };
  const result = await child(agentFor(async agent => {
    const wrapped = agent.options.initialState.tools[0];
    await wrapped.execute('1', {}); await wrapped.execute('2', {});
  }), { tools: [tool], toolCallLimit: 1 });
  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'tool-call-limit');
});

test('output beyond maxText is not truncated into a successful review', async () => {
  const result = await child(agentFor(async () => textResult('PASS ' + 'x'.repeat(200))), { maxText: 80 });
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'output-limit');
  assert.ok(result.text.length <= 80);
});

test('missing usage or missing pricing is unknown cost, never a free request', async () => {
  for (const options of [
    { model, response: { usage: undefined } },
    { model: { provider: 'fixture', id: 'unpriced' }, response: { usage: { ...usage, cost: { total: 0 } } } }
  ]) {
    const result = await child(agentFor(async () => options.response), { model: options.model });
    assert.equal(result.usage.cost, null);
    assert.equal(result.usage.costKnown, false);
  }
  const priced = await child(agentFor(async () => ({})));
  assert.equal(priced.usage.cost, 0.001);
  assert.equal(priced.usage.costKnown, true);
});

test('legacy runChild defaults still allow a normal result and cap output tokens at 700', async () => {
  let options;
  const ctx = { modelRegistry: { streamSimple: (_model, _context, value) => { options = value; return {}; } } };
  const result = await child(agentFor(async agent => { agent.options.streamFn(model, {}, {}); }), {}, ctx);
  assert.equal(result.ok, true);
  assert.equal(options.maxTokens, 700);
  assert.equal(result.text, pass);
});

test('an explicit report severity cannot be hidden behind low-severity findings', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    return textResult(JSON.stringify({ verdict: 'PASS', severity: 'critical', findings: [{ severity: 'low', evidence: 'a.js: unsafe behavior remains' }] }));
  }), cwd, ['a.js']);
  assert.equal(result.verdict, 'BLOCK');
  assert.equal(result.severity, 'critical');
});

test('a tool cancellation cannot be converted into success by ignoring its signal', async () => {
  const controller = new AbortController();
  const result = await child(agentFor(async agent => {
    await agent.options.initialState.tools[0].execute('read', {}, controller.signal);
  }), { tools: [{ name: 'read', execute: async () => { controller.abort(); return { content: [] }; } }] });
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'aborted');
  assert.equal(result.cancellation.requested, true);
});

test('unspecified runChild toolCallLimit retains the legacy uncapped worker behavior', async () => {
  let calls = 0;
  const result = await child(agentFor(async agent => {
    for (let i = 0; i < 12; i++) await agent.options.initialState.tools[0].execute(String(i), {});
  }), { tools: [{ name: 'worker', execute: async () => { calls++; return { content: [] }; } }] });
  assert.equal(result.ok, true);
  assert.equal(calls, 12);
});

test('a noncooperative child returns bounded unconfirmed cancellation, never PASS', async () => {
  const result = await child(agentFor(async () => new Promise(() => {})), { timeoutMs: 5, cancelGraceMs: 5 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.cancellation, { requested: true, reason: 'timeout', confirmed: false });
});

test('live caller abort is forwarded to provider and late responses cannot succeed', async () => {
  const controller = new AbortController();
  let providerSignal;
  const ctx = { modelRegistry: { streamSimple: (_model, _context, options) => { providerSignal = options.signal; return {}; } } };
  const result = await child(agentFor(async agent => {
    agent.options.streamFn(model, {}, {});
    controller.abort();
  }), { signal: controller.signal }, ctx);
  assert.equal(result.ok, false);
  assert.equal(providerSignal.aborted, true);
  assert.deepEqual(result.cancellation, { requested: true, reason: 'signal', confirmed: true });
});

test('a missing later page cannot borrow earlier batch evidence or model coverage claims', async t => {
  const cwd = await fixture(t, { 'a.js': 'abcdefghijkl' });
  const result = await review(agentFor(async (agent, input, index) => {
    if (index !== 1) await readBatch(agent, input);
    return textResult(JSON.stringify({ verdict: 'PASS', evidence: 'All bytes were checked.', inspectedFiles: ['a.js'] }));
  }), cwd, ['a.js'], { batchBytes: 4, batchSize: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.verdict, 'BLOCK');
  assert.deepEqual(result.inspectedFiles, []);
  assert.deepEqual(result.missingFiles, ['a.js']);
  assert.deepEqual(result.reviewedFiles, []);
});

test('mutating a fully read file before review finishes invalidates its evidence', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    await writeFile(join(cwd, 'a.js'), 'changed after inspection');
  }), cwd, ['a.js']);
  assert.equal(result.ok, false);
  assert.deepEqual(result.inspected, []);
  assert.deepEqual(result.readEvidence, []);
});

test('BLOCK is preserved when another batch has a provider failure', async t => {
  const cwd = await fixture(t);
  const result = await review(agentFor(async (agent, input, index) => {
    if (index === 1) throw new Error('private provider response');
    await readBatch(agent, input);
    return textResult('BLOCK a.js lacks input validation.');
  }), cwd, ['a.js', 'b.js'], { batchSize: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.verdict, 'BLOCK');
  assert.equal(result.failure, 'provider-error');
  assert.match(result.evidence, /lacks input validation/);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.equal(result.usage.cost, null);
});

test('malformed findings, empty scope and unapproved baseline data cannot grant PASS', async t => {
  const cwd = await fixture(t);
  const malformed = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    return textResult(JSON.stringify({ verdict: 'PASS', evidence: 'Reviewed.', findings: [{ severity: 'high', evidence: '' }] }));
  }), cwd, ['a.js']);
  assert.equal(malformed.ok, false);
  assert.equal((await review(agentFor(readBatch), cwd, [])).ok, false);
  assert.equal((await review(agentFor(readBatch), cwd, ['absent.js'], { baselineFiles: { 'absent.js': 'not explicitly deleted' } })).ok, false);
});

test('tool failures cannot smuggle arbitrary private strings into failure categories', async () => {
  let toolResponse;
  const result = await child(agentFor(async agent => {
    toolResponse = await agent.options.initialState.tools[0].execute('read', {});
  }), { tools: [{ name: 'read', execute: async () => ({ isError: true, content: [{ type: 'text', text: 'private payload' }], details: { failure: 'private payload' } }) }] });
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'tool-error');
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(!JSON.stringify(toolResponse).includes('private'));
});

test('batch prompts do not grow with unrelated approved file names', async t => {
  const entries = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`file-${i}-${'x'.repeat(120)}.js`, 'export default 1;']));
  const cwd = await fixture(t, entries);
  const sizes = [];
  const result = await review(agentFor(async (agent, input) => {
    sizes.push(Buffer.byteLength(JSON.stringify(input)));
    await readBatch(agent, input);
  }), cwd, Object.keys(entries));
  assert.equal(result.ok, true);
  assert.ok(sizes.every(size => size < 8000), 'A small batch must not inherit the full 13KB manifest');
});

// Removing the shared budgets would let independent batches spend the cap repeatedly.
for (const [limits, requests, reads] of [
  [{ totalRequestLimit: 3 }, 3, 1],
  [{ totalToolCallLimit: 2 }, 4, 2]
]) test(`review enforces shared budget ${JSON.stringify(limits)} across multi-request batches`, async t => {
  const cwd = await fixture(t, { 'a.js': 'a', 'b.js': 'b', 'c.js': 'c', 'd.js': 'd' });
  let sent = 0;
  const ctx = { modelRegistry: { streamSimple: () => { sent++; return {}; } } };
  const Agent = agentFor(async (agent, input) => {
    agent.options.streamFn(model, {}, {});
    agent.options.streamFn(model, {}, {});
    await readBatch(agent, input);
  });
  const result = await runReviewer(Agent, ctx, model, 'off', cwd, task, ['a.js', 'b.js', 'c.js', 'd.js'], 'Review', { batchSize: 1, ...limits });
  assert.equal(sent, requests);
  assert.equal(result.requests, requests);
  assert.equal(result.readEvidence.length, reads);
  assert.equal(result.ok, false);
  assert.equal(result.verdict, 'BLOCK');
  assert.equal(result.failure, 'budget');
});

test('review deadline applies to all batches rather than restarting each timeout', async t => {
  const cwd = await fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const result = await review(agentFor(async (agent, input) => {
    await readBatch(agent, input);
    t.mock.timers.tick(60);
  }), cwd, ['a.js', 'b.js'], { batchSize: 1, deadlineMs: 1050 });
  assert.equal(result.batches.length, 1);
  assert.equal(result.ok, false);
  assert.equal(result.failure, 'budget');
});

test('review deadline cancels a pending child rather than waiting for its per-batch timeout', async t => {
  const cwd = await fixture(t);
  const started = Date.now();
  const result = await review(agentFor(async () => new Promise(() => {})), cwd, ['a.js'], {
    timeoutMs: 1000, deadlineMs: Date.now() + 40, cancelGraceMs: 1
  });
  assert.equal(result.ok, false);
  assert.equal(result.batches[0].cancellation.reason, 'timeout');
  assert.ok(['aborted', 'budget'].includes(result.failure));
  assert.ok(result.batches[0].cancellation.requested);
  assert.ok(Date.now() - started < 500, 'global deadline must shorten the 1000ms batch timeout');
});

test('zero global budget cannot start review and exact successful budgets still PASS', async t => {
  const cwd = await fixture(t);
  for (const options of [{ totalRequestLimit: 0 }, { totalToolCallLimit: 0 }, { deadlineMs: Date.now() - 1 }]) {
    const result = await review(agentFor(readBatch), cwd, ['a.js'], options);
    assert.equal(result.failure, 'budget');
    assert.equal(result.batches.length, 0);
    assert.equal(result.verdict, 'BLOCK');
  }
  const ctx = { modelRegistry: { streamSimple: () => ({}) } };
  const result = await runReviewer(agentFor(async (agent, input) => {
    agent.options.streamFn(model, {}, {});
    await readBatch(agent, input);
  }), ctx, model, 'off', cwd, task, ['a.js', 'b.js'], 'Review', { batchSize: 1, totalRequestLimit: 2, totalToolCallLimit: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.requests, 2);
  assert.equal(result.toolCalls, 2);
});

test('usage from only one of several Provider requests cannot be treated as fully known', async () => {
  const result = await child(agentFor(async agent => {
    agent.options.streamFn(model, {}, {});
    agent.options.streamFn(model, {}, {});
  }), {}, { modelRegistry: { streamSimple: () => ({}) } });
  assert.equal(result.requests, 2);
  assert.equal(result.usage.costKnown, false);
  assert.equal(result.usage.cost, null);
});

test('partial token usage with a zero cost field is still unknown, not a free request', async () => {
  const result = await child(agentFor(async () => ({ usage: { output: 5, cost: { total: 0 } } })));
  assert.equal(result.usage.costKnown, false);
  assert.equal(result.usage.cost, null);
});
