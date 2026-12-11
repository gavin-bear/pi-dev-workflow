import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const releaseBaseline = 'b0bd00c1522b8694811c486124fee074a63c8b1a';
export function parseContracts(text) {
  const matrix = text.split('## 行为矩阵')[1]?.split('\n## ')[0];
  if (!matrix) throw new Error('RW matrix missing');
  const rows = matrix.split('\n').filter(line => /^\| RW-\d+ \|/.test(line)).map(line =>
    line.split('|').slice(1,-1).map(cell => cell.trim()));
  if (!rows.length) throw new Error('RW matrix missing');
  const contracts = new Map();
  for (const cells of rows) {
    const [id] = cells;
    if (!/^RW-\d{2,}$/.test(id) || contracts.has(id)) throw new Error('Duplicate or invalid RW ID: '+id);
    if (cells.length!==10 || cells.some(cell => !cell)) throw new Error('Missing RW field: '+id);
    contracts.set(id, cells);
  }
  return contracts;
}

export async function checkRW({ root, baselineText, baselineCoverage, baselineTests = {}, read = path => readFile(resolve(root,path),'utf8') }) {
  const current = parseContracts(await read('REAL-WORLD-REGRESSIONS.md'));
  const previous = parseContracts(baselineText);
  const coverage = JSON.parse(await read('config/rw-tests.json'));
  const errors = [];
  for (const [id, prior] of previous) {
    const row = current.get(id);
    if (!row) { errors.push('Historical contract removed: '+id); continue; }
    // These columns are the behavioral contract. Never infer equivalence from a diff.
    for (const index of [1,2,3,4,5]) if (row[index] !== prior[index]) errors.push('Protected behavior changed; independent approved migration required: '+id);
    if (row[8] !== prior[8] && !/^evidence\//.test(row[9])) errors.push('Changed status needs current evidence path: '+id);
  }
  for (const [id,row] of current) {
    const record = coverage[id];
    if (!record || !Array.isArray(record.tests) || !record.tests.length || !record.evidenceKind) {
      errors.push('Missing test/evidence mapping: '+id); continue;
    }
    for (const file of record.tests) {
      if (!/^tests\/[\w-]+\.test\.mjs$/.test(file)) { errors.push('Invalid test reference: '+id); continue; }
      try { if (!/\btest\(/.test(await read(file))) errors.push('No test definition: '+file); }
      catch { errors.push('Missing test reference: '+file); }
    }
    if (/^evidence\//.test(row[9])) {
      if (row[9].includes('..')) errors.push('Unsafe evidence path: '+id);
      else try { await read(row[9]); } catch { errors.push('Missing evidence: '+id); }
    }
    if (!previous.has(id) && !/^evidence\//.test(row[9])) errors.push('New contract needs source evidence: '+id);
    if (baselineCoverage?.[id]?.tests.some(file=>!record.tests.includes(file))) errors.push('Historical test mapping removed: '+id);
  }
  for (const id of Object.keys(coverage)) if (!current.has(id)) errors.push('Mapping references missing contract: '+id);
  for (const [file,source] of Object.entries(baselineTests)) {
    try {
      const currentSource=await read(file);
      const titles=text=>[...text.matchAll(/\btest\(\s*(['"`])([^\n]+?)\1/g)].map(match=>match[2]);
      for (const title of (Array.isArray(source)?source:titles(source))) if (!titles(currentSource).includes(title)) errors.push('Historical test removed: '+file+' :: '+title);
    } catch { errors.push('Historical test file removed: '+file); }
  }
  // A replacement never deletes the old row; its destination must exist and be acyclic.
  for (const [id,record] of Object.entries(coverage)) {
    const seen = new Set([id]); let target=record.supersededBy;
    while (target) {
      if (!current.has(target) || seen.has(target)) { errors.push('Invalid replacement relation: '+id); break; }
      seen.add(target); target=coverage[target]?.supersededBy;
    }
  }
  return { contracts:current.size, baselineContracts:previous.size, errors,
    behaviorEquivalence:'requires-black-box-tests-and-independent-review' };
}

async function main() {
  const args=process.argv.slice(2), root=process.cwd();
  if (args.length && !(args.length===2 && args[0]==='--base' && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(args[1]))) throw new Error('Usage: npm run check:rw -- [--base <full SHA>]');
  const base=args[1] ?? releaseBaseline;
  const show = path => execFileSync('git',['show',base+':'+path],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  if (!existsSync(resolve(root,'.git')) && !args.length) {
    const bytes=await readFile(resolve(root,'config/rw-baseline.json'));
    if (createHash('sha256').update(bytes).digest('hex')!=='b442cb1963f2b6817487fb6ac2eb2a27a724ed8a0e037286525edb580e371a5a') throw new Error('Bundled RW baseline integrity failure');
    const bundle=JSON.parse(bytes);
    const result=await checkRW({root,baselineText:bundle.document,baselineTests:bundle.testTitles});
    console.log(JSON.stringify({...result,baseline:bundle.commit,mode:'archive-offline',independentReviewRequired:'unknown'},null,2));
    if(result.errors.length)process.exitCode=1;
    return;
  }
  const baselineText=show('REAL-WORLD-REGRESSIONS.md');
  let baselineCoverage;
  try { baselineCoverage=JSON.parse(show('config/rw-tests.json')); } catch { /* initial bootstrap */ }
  const testFiles=execFileSync('git',['ls-tree','-r','--name-only',base,'--','tests'],{cwd:root,encoding:'utf8'}).trim().split('\n').filter(file=>file.endsWith('.test.mjs'));
  const baselineTests=Object.fromEntries(testFiles.map(file=>[file,show(file)]));
  const result=await checkRW({root,baselineText,baselineCoverage,baselineTests});
  const changes=execFileSync('git',['diff',base,'--name-only','--','scripts/check-rw.mjs','tests','config/rw-tests.json','config/rw-baseline.json','REAL-WORLD-REGRESSIONS.md','.github'],{cwd:root,encoding:'utf8'}).trim().split('\n').filter(Boolean);
  changes.push(...execFileSync('git',['ls-files','--others','--exclude-standard','--','scripts/check-rw.mjs','tests','config/rw-tests.json','config/rw-baseline.json','REAL-WORLD-REGRESSIONS.md','.github'],{cwd:root,encoding:'utf8'}).trim().split('\n').filter(Boolean));
  console.log(JSON.stringify({...result,baseline:base,independentReviewRequired:changes.length>0,reviewScope:changes},null,2));
  if (result.errors.length) process.exitCode=1;
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) await main();
