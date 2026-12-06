import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applicableExperiences, decideExperience, deriveExperiences, evaluateExperience, readHistory, repairEvidence } from '../extensions/experience.mjs';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (name, ok) => ({ name, ok, argv: ['true'], exitCode: ok ? 0 : 1, failure: ok ? undefined : 'nonzero-exit' });
function accepted(n, kind, runs, extra = {}) {
  return { schema: 1, id: uuid(n), phase: 'accepted', kind, risk: false, runs: runs.map((rows, index) => ({ rows, commit: 'a'.repeat(40), diffHash: (index ? 'c' : 'b').repeat(64) })), ...extra };
}
const repaired = (n, kind = 'fix', gate = 'Regression') => accepted(n, kind, [[row(gate, false)], [row(gate, true)]], { repairEvidence: [{ gate, rootCause: 'Label is not trimmed', fix: 'Reuse the caption helper', conditions: ['caption'] }] });
const clean = (n, kind = 'fix') => accepted(n, kind, [[row('Regression', true)]]);

test('three accepted tasks repeating one failure-then-repair flow become a single candidate', () => {
  const [candidate, ...rest] = deriveExperiences([repaired(1), repaired(2), repaired(3), clean(4)]);
  assert.equal(rest.length, 0);
  assert.equal(candidate.type, 'checklist');
  assert.match(candidate.pattern.rootCause, /not trimmed/);
  assert.deepEqual(candidate.sources, [uuid(1), uuid(2), uuid(3)]);
  assert.deepEqual(candidate.counterexamples, [uuid(4)]);
  assert.match(candidate.id, /^[a-f0-9]{12}$/);
});

test('two repetitions, unaccepted tasks, or a gate that never recovered do not produce a candidate', () => {
  const blocked = { ...repaired(3), phase: 'blocked' };
  const neverFixed = accepted(5, 'fix', [[row('Regression', false)], [row('Regression', false)], [row('Policy', true)]]);
  assert.deepEqual(deriveExperiences([repaired(1), repaired(2), blocked, neverFixed]), []);
});

test('tasks with the same tools and gate failure but a different purpose are not merged', () => {
  const history = [repaired(1), repaired(2), repaired(3, 'ui'), repaired(4, 'ui'),
    { ...repaired(5), risk: true }, repaired(6, 'fix', 'Lint')];
  assert.deepEqual(deriveExperiences(history), []);
});

test('evaluation needs three current positives and a real counterexample that the pattern rejects', () => {
  const history = [repaired(1), repaired(2), repaired(3), clean(4), repaired(5, 'ui')];
  const [candidate] = deriveExperiences(history);
  assert.deepEqual(evaluateExperience(candidate, history), { ok: true, positives: 3, negatives: 2, failures: [] });
  const withoutNegative = history.slice(0, 3);
  assert.deepEqual(evaluateExperience(deriveExperiences(withoutNegative)[0], withoutNegative).failures, ['no-counterexample']);
  assert.deepEqual(evaluateExperience(candidate, history.slice(1)).failures, ['insufficient-sources']);
  const stale = { ...candidate, counterexamples: [uuid(1)] };
  assert.deepEqual(evaluateExperience(stale, history).failures, ['counterexample-matches']);
});

test('approval requires a passing stored evaluation and only approved entries are retrieved for matching tasks', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'pi-dev-experience-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const history = [repaired(1), repaired(2), repaired(3), clean(4)];
  for (const task of history) await writeFile(join(directory, task.id + '.json'), JSON.stringify(task));
  await writeFile(join(directory, 'current.json'), JSON.stringify({ ...repaired(9), phase: 'development' }));
  await writeFile(join(directory, 'notes.json'), '{"phase":"accepted"}');
  assert.deepEqual((await readHistory(directory)).map(task => task.id), history.map(task => task.id));

  const [candidate] = deriveExperiences(await readHistory(directory));
  const gates = [{ name: 'Regression', argv: ['true'] }];
  const next = { id: uuid(10), kind: 'fix', risk: false, options: { taskText: 'Fix caption regression' } };
  await assert.rejects(decideExperience(directory, candidate.id, 'approve'), /先评测/);
  assert.deepEqual(await applicableExperiences(directory, next, gates), []);

  assert.equal((await decideExperience(directory, candidate.id, 'evaluate')).evaluation.ok, true);
  assert.deepEqual(await applicableExperiences(directory, next, gates), []);
  const approved = await decideExperience(directory, candidate.id, 'approve');
  assert.equal(approved.status, 'approved');
  assert.equal(JSON.parse(await readFile(join(directory, 'experience.json'), 'utf8')).entries[candidate.id].status, 'approved');

  const [hit] = await applicableExperiences(directory, next, gates);
  assert.equal(hit.id, candidate.id);
  assert.match(hit.text, /Regression/);
  assert.deepEqual(await applicableExperiences(directory, { ...next, kind: 'ui' }, gates), []);
  assert.deepEqual(await applicableExperiences(directory, { ...next, risk: true }, gates), []);
  assert.deepEqual(await applicableExperiences(directory, next, [{ name: 'Lint', argv: ['true'] }]), []);

  await decideExperience(directory, candidate.id, 'reject');
  assert.deepEqual(await applicableExperiences(directory, next, gates), []);
  await assert.rejects(decideExperience(directory, 'f'.repeat(12), 'evaluate'), /没有这个候选/);
});

test('three different root causes under the same gate do not form a reusable workflow', () => {
  const history = ['bad fixture data', 'incorrect label', 'incorrect CSS selector'].map((rootCause, index) => {
    const task = repaired(index + 1);
    task.repairEvidence[0].rootCause = rootCause;
    return task;
  });
  assert.deepEqual(deriveExperiences(history), []);
  const [statistic] = deriveExperiences(history.map(task => ({ ...task, repairEvidence: [] })));
  assert.equal(statistic.type, 'statistic');
  assert.ok(evaluateExperience(statistic, history).failures.includes('statistics-only'));
});

test('same conditions and gate but a documented different root cause blocks approval', () => {
  const competing = repaired(4);
  competing.options = { taskText: 'Fix caption alignment' };
  competing.repairEvidence[0].rootCause = 'Incorrect selector';
  const history = [repaired(1), repaired(2), repaired(3), competing, clean(5)];
  assert.deepEqual(evaluateExperience(deriveExperiences(history)[0], history).failures, ['counterexample-matches']);
});

test('new in-scope counterexample revokes approval durably until evaluated and approved again', async t => {
  const directory = await mkdtemp(join(tmpdir(),'exp-refresh-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const initial = [repaired(1),repaired(2),repaired(3),clean(4)];
  const persist = task => writeFile(join(directory,task.id+'.json'),JSON.stringify(task));
  for(const task of initial) await persist(task);
  const {id} = deriveExperiences(initial)[0];
  const retrieve = () => applicableExperiences(directory,{kind:'fix',options:{taskText:'Fix caption'}},[{name:'Regression',argv:['true']}]);
  await decideExperience(directory,id,'evaluate'); await decideExperience(directory,id,'approve');
  assert.equal((await retrieve()).length,1);
  const conflict = repaired(5);
  conflict.options = {taskText:'Fix caption alignment'};
  conflict.repairEvidence[0].rootCause='incorrect selector';
  await persist(conflict);
  assert.deepEqual(await retrieve(),[]);
  const store = JSON.parse(await readFile(join(directory,'experience.json'),'utf8'));
  assert.equal(store.entries[id].status,'stale');
  assert.ok(store.entries[id].history.some(row=>row.status==='approved'));
  await persist(clean(5));
  assert.deepEqual(await retrieve(),[]);
  await assert.rejects(decideExperience(directory,id,'approve'));
  await decideExperience(directory,id,'evaluate'); await decideExperience(directory,id,'approve');
  assert.equal((await retrieve()).length,1);
});

test('repair records and derived candidates preserve exact Java, TypeScript, env and path spelling', () => {
  const rootCause = 'parseUserID() does not call UserService::lookup';
  const fix = 'Use normalizeUserID()  and set API_URL to /Users/Dev';
  const tasks = [1,2,3].map(n => {
    const task = repaired(n);
    task.repairEvidence = [repairEvidence(task,{gate:'Regression',rootCause,fix,conditions:['Caption']})];
    return task;
  });
  const [entry] = deriveExperiences(tasks);
  assert.equal(entry.pattern.rootCause, rootCause);
  assert.equal(entry.pattern.fix, fix);
  assert.deepEqual(entry.pattern.conditions,['Caption']);
  assert.deepEqual(tasks[0].repairEvidence[0].matchingIndex.conditions,['caption']);
  const other = {...tasks[2],repairEvidence:[{...tasks[2].repairEvidence[0],fix:fix.replace('UserID','Userid')}]};
  assert.deepEqual(deriveExperiences([tasks[0],tasks[1],other]),[]);
});
