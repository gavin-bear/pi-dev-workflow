import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { checkRW, parseContracts } from '../scripts/check-rw.mjs';
const root=new URL('../',import.meta.url);
const original=await readFile(new URL('REAL-WORLD-REGRESSIONS.md',root),'utf8');
const coverage=await readFile(new URL('config/rw-tests.json',root),'utf8');
async function check(document=original, mapping=coverage) {
  return checkRW({baselineText:original,baselineCoverage:JSON.parse(coverage),read:async path=>{
    if (path==='REAL-WORLD-REGRESSIONS.md') return document;
    if (path==='config/rw-tests.json') return mapping;
    return readFile(new URL(path,root),'utf8');
  }});
}
test('RW maintenance preserves all existing contracts; ordinary refactoring needs no new ID',async()=>{
  const result=await check(); assert.equal(result.contracts,parseContracts(original).size); assert.deepEqual(result.errors,[]);
});
test('RW checker rejects silent deletion, duplicate IDs and weakened protected behavior',async()=>{
  const row=original.split('\n').find(line=>line.startsWith('| RW-01 |'));
  assert.match((await check(original.replace(row,''))).errors.join(),/removed/);
  await assert.rejects(check(original.replace(row,row+'\n'+row)),/Duplicate/);
  assert.match((await check(original.replace('81 不截断','81 可截断'))).errors.join(),/Protected behavior/);
  await assert.rejects(check(original.replace(row,row.replace(' | B1 |',' |  |'))),/Missing RW field/);
});
test('RW checker rejects broken tests, invalid replacement cycles and unsupported status evidence',async()=>{
  const map=JSON.parse(coverage);map['RW-01'].tests=['tests/not-present.test.mjs'];
  assert.match((await check(original,JSON.stringify(map))).errors.join(),/Missing test|mapping removed/);
  map['RW-01'].supersededBy='RW-02';map['RW-02'].supersededBy='RW-01';
  assert.match((await check(original,JSON.stringify(map))).errors.join(),/replacement/);
  const row=original.split('\n').find(line=>line.startsWith('| RW-05 |'));
  assert.match((await check(original.replace(row,row.split('|').map((cell,index)=>index===9?' 已通过 ':index===10?' B1 ':cell).join('|')))).errors.join(),/current evidence/);
});

test('RW trusted baseline detects removal of historical test definitions despite a surviving noop',async()=>{
  const result=await checkRW({baselineText:original,baselineTests:{'tests/progress.test.mjs':"test('historical protected behavior',()=>{});"},
    read:async path=>path==='REAL-WORLD-REGRESSIONS.md'?original:path==='config/rw-tests.json'?coverage:
      path==='tests/progress.test.mjs'?"test('noop',()=>{});":readFile(new URL(path,root),'utf8')});
  assert.match(result.errors.join(),/Historical test removed/);
});
