import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { browserIdentity, observeBrowserBehavior } from '../extensions/regression.mjs';

const [chrome,output]=process.argv.slice(2);
if (![chrome,output].every(value=>isAbsolute(value ?? ''))) throw new Error('Usage: node scripts/test-browser-reliability.mjs /Chrome /evidence-dir');
await mkdir(output,{mode:0o700});
const cwd=await realpath(await mkdtemp(join(tmpdir(),'pi-browser-contract-')));
function run(file,argv) {
  const {status,signal,stdout,stderr}=spawnSync(file,argv,{encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024});
  return {file,argv,status,signal,stdout,stderr};
}
const before=await browserIdentity(chrome);
const boot=run(chrome,['--version']);
const app=dirname(dirname(dirname(chrome)));
const signatures=process.platform==='darwin' && before.framework && app.endsWith('.app')?
  [before.framework.path,app].map(path=>run('/usr/bin/codesign',['--verify','--deep','--strict','--verbose=2',path])):[];
try {
  const cases=[
    ['positive',"input.onkeydown=e=>{if(e.key==='Enter') add()}",'',0,'passed'],
    ['no-enter','void 0','',1,'keyboard-result-missing'],
    ['input-inserts','input.oninput=add','',1,'item-created-before-enter'],
    ['debounced-input','input.oninput=()=>setTimeout(add,450)','',1,'item-created-before-enter'],
    ['delayed-duplicate',"input.onkeydown=e=>{if(e.key==='Enter'){add();setTimeout(add,450)}}",'',1,'duplicate-test-item'],
    ['duplicate',"input.onkeydown=e=>{if(e.key==='Enter'){add();add()}}",'',1,'duplicate-test-item'],
    ['already-exists','void 0','<li>Pi workflow regression item</li>',1,'preexisting-test-item'],
    ['script-error',"throw new Error('fixture script error')",'',1,'page-script-error']
  ];
  const outcomes=[];
  for (const [id,operation,markup,expected,outcome] of cases) {
    const entry=join(output,id);
    await mkdir(entry);
    const html='<label>Todo item<input></label><ul>'+markup+'</ul><script>const input=document.querySelector("input");'+
      'const add=()=>{const item=document.createElement("li");item.textContent=input.value;document.querySelector("ul").append(item)};'+operation+'</script>';
    await writeFile(join(cwd,'fixture.html'),html);
    const receipt=await observeBrowserBehavior(cwd,'fixture.html','Todo item',chrome,entry);
    await writeFile(join(entry,'receipt.json'),JSON.stringify({expected,outcome,...receipt},null,2));
    assert.equal(receipt.exitCode,expected,id);
    assert.equal(receipt.outcome,outcome,id);
    outcomes.push({id,...receipt});
  }
  const after=await browserIdentity(chrome);
  assert.deepEqual(after,before,'Chrome or browser installation changed during tests');
  assert.equal(boot.status,0);
  assert.ok(outcomes.every(row=>boot.stdout.includes(row.browserVersion)));
  await writeFile(join(output,'chrome-snapshot.json'),JSON.stringify({before,after,boot,signatures,
    observedVersions:[...new Set(outcomes.map(row=>row.browserVersion))]},null,2));
  console.log(JSON.stringify(outcomes,null,2));
} finally { await rm(cwd,{recursive:true,force:true}); }
