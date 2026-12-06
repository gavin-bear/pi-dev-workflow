import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { backend, frontend, javaFile, pageFile } from '../evaluation/specialties.mjs';
import { projectDirectory } from '../extensions/engine.mjs';

const [pi,java,chrome,out]=process.argv.slice(2);
if (![pi,java,chrome,out].every(value=>isAbsolute(value ?? ''))) throw new Error('Usage: node scripts/test-specialties.mjs /pi /java /Chrome /output');
const repo=fileURLToPath(new URL('../',import.meta.url));
const root=await realpath(await mkdtemp(join(tmpdir(),'pi-specialties-')));
const offline=join(root,'no-browser-workflow');
const state=join(root,'state');
await mkdir(out,{mode:0o700});
try {
  await mkdir(offline);
  await Promise.all(['package.json','extensions','skills','evaluation','vendor','config','scripts'].map(name=>
    cp(join(repo,name),join(offline,name),{recursive:true,filter:path=>!path.includes('/node_modules')})));
  for (const mode of ['backend','frontend','fullstack']) {
    const cwd=join(root,mode),home=join(root,mode+'-home'),agent=join(root,mode+'-agent'),config=join(root,mode+'.json');
    const env={HOME:home,PATH:dirname(process.execPath)+':/usr/bin:/bin',PI_OFFLINE:'1',
      PI_CODING_AGENT_DIR:agent,PI_DEV_WORKFLOW_STATE_DIR:state,PI_DEV_WORKFLOW_CONFIG:config,
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',JAVA_TOOL_OPTIONS:'-Djava.net.useSystemProxies=false'};
    const git=(...args)=>execFileSync('/usr/bin/git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd,env,encoding:'utf8'}).trim();
    await Promise.all([cwd,home,agent].map(path=>mkdir(path)));
    git('init','-q','-b','fixture-dev');
    const gates=[];
    if (mode!=='frontend') {
      await writeFile(join(cwd,javaFile),backend(false));
      gates.push({name:'Java service',argv:[java,javaFile]});
    }
    if (mode!=='backend') {
      await mkdir(join(cwd,dirname(pageFile)));
      await writeFile(join(cwd,pageFile),frontend(false));
      gates.push({name:'UI behavior',capability:'browser',argv:[process.execPath,
        join(repo,'scripts','browser-behavior.mjs'),chrome,pageFile,'Todo item']});
    }
    git('add','--all');
    git('commit','-qm','Independent project baseline');
    const baseline=git('rev-parse','HEAD');
    const browser={chrome:mode==='backend'?'/no-such-browser':chrome,files:[pageFile]};
    const settings={allowProviders:['fixture'],allowSwarm:mode==='fullstack',
      projects:{[cwd]:{browser}},gates:{[cwd]:gates}};
    await writeFile(config,JSON.stringify(settings,null,2));
    const release=mode==='backend'?offline:repo;
    const child=spawn(pi,['--mode','rpc','--no-session','--offline','--approve','--no-extensions','--no-skills','--no-context-files',
      '-e',join(release,'extensions','index.ts'),'-e',join(release,'scripts','fixtures','provider.ts'),'--provider','fixture','--model','reviewer'],
      {cwd,env,stdio:['pipe','pipe','pipe']});
    const stopped=new Promise(resolve=>child.once('close',resolve));
    const transcript=[];
    const send=row=>{transcript.push({direction:'stdin',row});child.stdin.write(JSON.stringify(row)+'\n');};
    let active,seq=0;
    child.stderr.on('data',text=>transcript.push({direction:'stderr',text:text.toString()}));
    createInterface({input:child.stdout}).on('line',line=>{
      transcript.push({direction:'stdout',line});
      const row=JSON.parse(line);
      if (row.type==='extension_ui_request' && row.method==='notify') active?.notices.push(row.message);
      if (row.type==='extension_ui_request' && row.method==='confirm') send({type:'extension_ui_response',id:row.id,confirmed:true});
      if (row.type==='response' && active?.id===row.id) active.resolve(row);
    });
    async function ask(message) {
      const id='specialty-'+ ++seq,notices=[];
      const response=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(null),60000);
        active={id,notices,resolve:row=>{clearTimeout(timer);resolve(row);}};
        send({id,type:'prompt',message});
      });
      assert.equal(response?.success,true,JSON.stringify(response));
      return notices.join('\n');
    }
    const taskText='Implement specialty '+mode;
    try {
      const dry=JSON.parse(await ask('/dev --auto --dry-run '+taskText.replace('backend','backend API').replace('frontend','frontend UI')));
      assert.equal(dry.projectProfile,mode);
      if (mode==='backend') {
        assert.equal(dry.optionalTools.playwrightCli.candidate,false);
        assert.equal(dry.skillCandidates.includes('dev-ui'),false);
      } else {
        const conflict=await ask('/dev --auto --browser=off '+taskText);
        assert.match(conflict,/已明确关闭/);
      }
      const response=await ask('/dev --auto '+taskText);
      const task=JSON.parse(await readFile(join(projectDirectory(state,cwd),'current.json'),'utf8'));
      if (task.phase!=='accepted') await writeFile(join(out,mode+'-failed-task.json'),JSON.stringify(task,null,2));
      assert.match(response,/accepted/);
      const observed=JSON.parse(await ask('/dev-observe'));
      assert.equal(observed.workflow.accepted,true);
      assert.equal(observed.herdr.status,'not-installed');
      assert.equal(task.baseline,baseline);
      assert.equal(task.phase,'accepted');
      assert.ok(task.acceptance.verification.rows.every(gate=>gate.exitCode===0));
      assert.ok(task.acceptance.review.results.every(row=>row.verdict==='PASS'));
      const actions=task.specialtyTools ?? [];
      if (mode==='backend') {
        assert.equal(actions.length,0);
        assert.ok(task.skillSelection.every(row=>!row.loaded.some(skill=>skill.id==='dev-ui')));
      } else {
        assert.ok(actions.some(row=>row.action==='expect' && row.state==='expected-text-missing'));
        assert.ok(actions.some(row=>row.action==='expect' && row.state==='completed'));
        assert.ok(actions.some(row=>row.action==='close' && row.state==='closed'));
        const artifacts=join(projectDirectory(state,cwd),'browser-artifacts',task.id);
        for (const name of await readdir(artifacts)) await cp(join(artifacts,name),join(out,mode+'-'+name));
      }
      if (mode==='fullstack') {
        assert.equal(task.execution,'swarm');
        assert.deepEqual([...new Set(actions.map(row=>row.jobId))],['specialty-page']);
        assert.equal(task.swarmRuns.at(-1).worktrees.length,2);
        assert.ok(task.skillSelection.some(row=>row.role==='worker-1' && row.loaded.some(skill=>skill.id==='dev-feature')));
        assert.ok(task.skillSelection.some(row=>row.role==='worker-2' && row.loaded.some(skill=>skill.id==='dev-ui')));
      }
      await writeFile(join(out,mode+'.json'),JSON.stringify({dry,task,observed},null,2));
      console.log(JSON.stringify({mode,phase:task.phase,profile:task.projectProfile,execution:task.execution,actions:actions.length,
        gates:task.acceptance.verification.rows.map(row=>({name:row.name,exitCode:row.exitCode}))}));
    } finally {
      child.stdin.end();
      await stopped;
      await writeFile(join(out,mode+'-rpc.jsonl'),transcript.map(row=>JSON.stringify(row)).join('\n')+'\n');
    }
  }
} finally { await rm(root,{recursive:true,force:true}); }
