import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
const [pi,index,fixture,plugin,description,output]=process.argv.slice(2);
const child=spawn(pi,['--mode','rpc','--no-session','--offline','--approve','--no-extensions','--no-skills',
  '--no-context-files','-e',index,'-e',fixture,'-e',plugin,'--provider','fixture','--model','reviewer'],
  {env:process.env,stdio:['pipe','pipe','inherit']});
let step=0;
const prompts=[description,'/dev-observe --projects','/dev-state --audit'];
const notices=[];
const run=()=>child.stdin.write(JSON.stringify({id:'request-'+step,type:'prompt',message:prompts[step]})+'\n');
createInterface({input:child.stdout}).on('line',async line=>{
  let record;
  try{record=JSON.parse(line);}catch{return;}
  if(record.type==='extension_ui_request' && record.method==='confirm'){
    child.stdin.write(JSON.stringify({id:record.id,type:'extension_ui_response',confirmed:true})+'\n');
  }
  if(record.type==='extension_ui_request' && record.method==='notify')notices.push(record.message);
  if(record.type==='response' && record.id==='request-'+step){
    if(!record.success) {await writeFile(output,JSON.stringify({error:record.error}));child.stdin.end();return;}
    if(++step<prompts.length)run();
    else {
      const observed=notices.findLast(note=>note.includes('"workflow"'));
      await writeFile(output,JSON.stringify({pid:child.pid,pane:process.env.HERDR_PANE_ID,
        observed:observed?JSON.parse(observed):null,notices},null,2));
      setTimeout(()=>child.stdin.end(),12000);
    }
  }
});
child.once('spawn',run);
child.once('exit',code=>{process.exitCode=code??1;});
