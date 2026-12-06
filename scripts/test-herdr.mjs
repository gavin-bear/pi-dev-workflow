import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir,mkdtemp,readFile,realpath,rm,writeFile } from 'node:fs/promises';
import { dirname,isAbsolute,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { herdrHealth, observeProject } from '../extensions/observer.mjs';

const [herdr,pi,out]=process.argv.slice(2);
if (![herdr,pi,out].every(value=>value && isAbsolute(value))) throw new Error('Use /herdr /pi /new-evidence-dir');
const exec=promisify(execFile);
const root=await realpath(await mkdtemp('/tmp/pi-herdr-eval-'));
const home=join(root,'home'), config=join(root,'herdr.toml'),socket=join(root,'herdr.sock');
const env={HOME:home,HERDR_CONFIG_PATH:config,XDG_CONFIG_HOME:join(root,'config'),XDG_RUNTIME_DIR:join(root,'runtime'),
  HERDR_SOCKET_PATH:socket,HERDR_BIN_PATH:herdr,PATH:[dirname(process.execPath),dirname(pi),'/usr/bin','/bin'].join(':'),
  TERM:'xterm-256color',SHELL:'/bin/sh',PI_OFFLINE:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
const invoke=async (...args)=>(await exec(herdr,args,{env,cwd:root,timeout:12000})).stdout;
const api=async(...args)=>JSON.parse(await invoke(...args)).result;
const packageRoot=fileURLToPath(new URL('../',import.meta.url));
const snapshot=()=>api('api','snapshot').then(result=>result.snapshot);
const wait=async action=>{
  for(let attempt=0;attempt<200;attempt++){
    const value=await action().catch(()=>undefined);
    if(value)return value;
    await delay(100);
  }
  throw new Error('Herdr test timeout');
};
let server;
const panes=[];
try {
  for(const dir of [home,env.XDG_CONFIG_HOME,env.XDG_RUNTIME_DIR,out])await mkdir(dir,{mode:0o700});
  await writeFile(config,'onboarding = false\n');
  assert.equal((await herdrHealth({...env,HERDR_BIN_PATH:'/nonexistent/herdr'})).status,'not-installed');
  assert.equal((await herdrHealth(env)).status,'socket-unavailable');
  server=spawn(herdr,['server'],{env,cwd:root,stdio:'ignore'});
  await wait(()=>snapshot());
  assert.equal((await herdrHealth({...env,HERDR_PANE_ID:'wrong'})).status,'pane-mismatch');
  await mkdir(join(home,'.pi/agent/extensions'),{recursive:true,mode:0o700});
  await invoke('integration','install','pi');
  const plugin=join(home,'.pi/agent/extensions/herdr-agent-state.ts');
  assert.match(await readFile(plugin,'utf8'),/HERDR_INTEGRATION_VERSION=9/);
  const projects=await Promise.all(['single','swarm'].map(async mode=>{
    const parent=join(root,mode);
    await mkdir(parent);
    const cwd=await realpath(parent);
    const git=async(...args)=>exec('/usr/bin/git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd,env});
    await git('init','-q','-b','fixture-dev');
    await writeFile(join(cwd,'app.txt'),'original\n');
    await writeFile(join(cwd,'extra.txt'),'other\n');
    await git('add','app.txt','extra.txt');await git('commit','-qm','fixture');
    const configuration=join(root,mode+'.json'), state=join(root,'state'), agent=join(root,'agent-'+mode), output=join(out,mode+'.json');
    await mkdir(agent);
    const check=mode==='swarm' ?
      "const fs=require('fs');process.exit(fs.readFileSync('app.txt','utf8')==='new swarm app.txt\\n' && fs.readFileSync('extra.txt','utf8')==='new swarm extra.txt\\n'?0:7)" :
      "const fs=require('fs');process.exit(fs.readFileSync('app.txt','utf8')==='auto updated\\n'?0:7)";
    await writeFile(configuration,JSON.stringify({
      allowProviders:['fixture'],allowSwarm:true,observeProjects:[join(root,mode==='swarm'?'single':'swarm')],modelTags:{'fixture/reviewer':['primary'],'fixture/second':['secondary']},
      autopilot:{scopes:{[cwd]:{files:mode==='swarm'?['app.txt','extra.txt']:['app.txt']}}},
      gates:{[cwd]:[{name:'Integrated pair',argv:[process.execPath,'-e',check]}]}
    }));
    return {mode,cwd,configuration,state,agent,output};
  }));
  for(const project of projects){
    const {mode,cwd,configuration,state,agent,output}=project;
    const {root_pane}=await api('workspace','create','--cwd',cwd,'--label',mode,'--no-focus',
      '--env','PI_DEV_WORKFLOW_CONFIG='+configuration,'--env','PI_DEV_WORKFLOW_STATE_DIR='+state,
      '--env','PI_CODING_AGENT_DIR='+agent,'--env','PI_OFFLINE=1');
    project.pane=root_pane.pane_id;
    panes.push(project.pane);
    const argv=['/usr/bin/env','PATH='+env.PATH,'PI_DEV_WORKFLOW_CONFIG='+configuration,'PI_DEV_WORKFLOW_STATE_DIR='+state,
      'PI_CODING_AGENT_DIR='+agent,'PI_OFFLINE=1','PI_DEV_FIXTURE_HERDR_LIVE=1','GIT_CONFIG_NOSYSTEM=1','GIT_CONFIG_GLOBAL=/dev/null',
      process.execPath,join(packageRoot,'scripts','fixtures','herdr-pi-driver.mjs'),
      pi,join(packageRoot,'extensions','index.ts'),join(packageRoot,'scripts','fixtures','provider.ts'),plugin,
      mode==='swarm'?'/dev --auto Implement fixture pair swarm':'/dev --auto Update fixture label',output];
    const quoted=argv.map(value=>"'"+value.replaceAll("'","'\"'\"'")+"'").join(' ');
    const launch=join(root,'run-'+mode+'.sh');
    await writeFile(launch,'#!/bin/sh\nexec '+quoted+'\n',{mode:0o700});
    await invoke('pane','run',project.pane,'/bin/sh',launch);
  }
  const swarm=projects.find(project=>project.mode==='swarm');
  const live=await wait(async ()=>{
    const status=await observeProject(swarm.state,swarm.cwd);
    return status.workflow?.observation==='live' && status.workflow.workers?.some(row=>row.state==='running') ? status : null;
  });
  await writeFile(join(out,'live-worker.json'),JSON.stringify(live,null,2));
  const results=await Promise.all(projects.map(async project=>{
    const receipt=await wait(()=>readFile(project.output,'utf8').then(JSON.parse));
    assert.equal(receipt.pane,project.pane,JSON.stringify(receipt));
    assert.equal(receipt.observed?.workflow?.accepted,true,JSON.stringify(receipt));
    assert.equal(receipt.observed.workflow.execution,project.mode);
    assert.equal(receipt.observed.herdr.status,'connected');
    assert.equal(receipt.observed.herdr.paneMatched,true);
    assert.equal(receipt.observed.projects.length,2);
    assert.ok(receipt.observed.herdr.locations.some(row=>row.project===project.cwd && row.pane===project.pane));
    if(project.mode==='swarm') assert.equal(receipt.observed.workflow.workers.length,2);
    return receipt;
  }));
  const mapped=await wait(async ()=>{
    const status=await herdrHealth(env,projects.map(project=>project.cwd));
    return status.locations?.length===2?status:null;
  });
  await writeFile(join(out,'mapped-workspaces.json'),JSON.stringify(mapped,null,2));
  const after=await snapshot();
  assert.equal(after.workspaces.length,2);
  assert.notEqual(results[0].observed.workflow.taskId,results[1].observed.workflow.taskId);
  await writeFile(join(out,'session.json'),JSON.stringify(after,null,2));
  await invoke('server','stop');
  await wait(async()=>((await herdrHealth(env)).status==='socket-unavailable') || undefined);
  console.log(JSON.stringify({version:after.version,protocol:after.protocol,workspaces:after.workspaces.length,
    receipts:results.map(row=>({pid:row.pid,pane:row.pane,...row.observed})),socketDisconnect:'socket-unavailable'},null,2));
} catch(error) {
  for (const pane of panes) console.error(await invoke('pane','read',pane,'--lines','30').catch(()=>null));
  throw error;
} finally {
  await invoke('server','stop').catch(()=>{});
  server?.kill();
  await rm(root,{recursive:true,force:true});
}
