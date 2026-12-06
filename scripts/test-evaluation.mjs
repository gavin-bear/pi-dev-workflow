import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { compareEvaluations, evaluationRuns } from '../extensions/evaluation.mjs';

const [pi,output,upstream]=process.argv.slice(2);
if (![pi,output].every(path=>path && isAbsolute(path))) throw new Error('Use absolute paths to Pi and the output directory');
const runner=fileURLToPath(new URL('./evaluate.mjs',import.meta.url));
function launch(suite,directory=output) {
  const processHandle=spawn(process.execPath,[runner,pi,suite,directory,...(upstream?[upstream]:[])],{stdio:'inherit'});
  const finished=new Promise((resolve,reject)=>{
    processHandle.once('error',reject);
    processHandle.once('close',resolve);
  });
  return {processHandle,finished};
}
const root=await realpath(await mkdtemp(join(tmpdir(),'pi-eval-cancel-')));
try {
  for (const suite of ['pair-single','pair-single','pair-swarm','budget-stop']) assert.equal(await launch(suite).finished,0);
  const rows=await evaluationRuns(output);
  const single=rows.filter(row=>row.suite==='pair-single');
  const swarm=rows.filter(row=>row.suite==='pair-swarm');
  const [comparison]=compareEvaluations(single,swarm);
  assert.equal(comparison.comparison,'comparable');
  assert.ok(comparison.arms[0].total>=2);
  assert.ok(single.every(row=>row.execution==='single' && row.metrics.accepted===true && !row.workerJobs));
  assert.ok(swarm.every(row=>row.execution==='swarm' && row.metrics.accepted===true && row.workerJobs.length===2 &&
    row.workerJobs.every(job=>job.criteria.every(item=>item.status==='verified' && item.evidence.exitCode===0))));
  assert.ok(rows.some(row=>row.suite==='budget-stop' && row.status==='paused' && row.metrics.failureReason==='budget' && !row.workerJobs));
  const interrupted=launch('pair-swarm',root);
  try {
    for(let attempt=0;attempt<200;attempt++){
      if ((await evaluationRuns(root)).length) break;
      await delay(10);
    }
    assert.equal((await evaluationRuns(root)).length,1);
    interrupted.processHandle.kill('SIGTERM');
    assert.equal(await interrupted.finished,130);
  } finally {
    interrupted.processHandle.kill('SIGTERM');
    await interrupted.finished;
  }
  const [receipt]=await evaluationRuns(root);
  assert.equal(receipt.status,'interrupted');
  assert.equal(receipt.failureReason,'operator-interrupted');
  assert.equal(receipt.baseline,single[0].baseline);
  await writeFile(join(output,receipt.id+'.json'),await readFile(join(root,receipt.id+'.json'),'utf8'));
  console.log('Repeatability, same baseline, named behavioral criteria, budget-stop, and interrupted receipt verified.');
  console.log('Interrupted run '+JSON.stringify(receipt));
} finally {
  await rm(root,{recursive:true,force:true});
}
