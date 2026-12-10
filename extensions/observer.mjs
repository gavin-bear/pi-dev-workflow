import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { taskMetrics } from './evaluation.mjs';
import { projectDirectory } from './engine.mjs';
import { readBoundedFile } from './revision.mjs';
import { legacyTimePause } from './conversation.mjs';

const exec=promisify(execFile);
export async function herdrHealth(env=process.env,projects=[]) {
  const bin=env.HERDR_BIN_PATH && isAbsolute(env.HERDR_BIN_PATH)?env.HERDR_BIN_PATH:'herdr';
  const opts={env,timeout:1500,maxBuffer:512*1024};
  let version;
  try { version=(await exec(bin,['--version'],opts)).stdout.trim(); }
  catch(error) { return {status:error.code==='ENOENT'?'not-installed':'unavailable',observer:'native-pi'}; }
  if (version!=='herdr 0.9.5') return {status:'unsupported-version',version:/^herdr [0-9.]+$/.test(version)?version:'unknown',observer:'native-pi'};
  if (!env.HERDR_SOCKET_PATH || !isAbsolute(env.HERDR_SOCKET_PATH)) return {status:'no-local-session',version,observer:'native-pi'};
  try {
    const socket=await lstat(env.HERDR_SOCKET_PATH);
    if (!socket.isSocket() || process.getuid && socket.uid!==process.getuid()) return {status:'invalid-local-socket',version,observer:'native-pi'};
    const reply=JSON.parse((await exec(bin,['api','snapshot'],opts)).stdout);
    const snapshot=reply.result?.snapshot;
    if(reply.result?.type!=='session_snapshot' || snapshot?.protocol!==22 || snapshot?.version!=='0.9.5' ||
      !Array.isArray(snapshot.panes) || !Array.isArray(snapshot.workspaces)) return {status:'incompatible-socket',version,observer:'native-pi'};
    const current=env.HERDR_PANE_ID;
    const pane=current && snapshot.panes.find(row=>row.id===current || row.pane_id===current);
    if (current && !pane) return {status:'pane-mismatch',version,observer:'native-pi'};
    const locations=[];
    for (const project of projects) {
      for (const agent of (snapshot.agents ?? []).filter(row=>row.agent==='pi' || row.kind==='pi')) {
        const path=agent.foreground_cwd ?? agent.cwd;
        if (path!==project || !/^w[0-9]+$/.test(agent.workspace_id ?? '') || !/^w[0-9]+:p[0-9]+$/.test(agent.pane_id ?? '')) continue;
        locations.push({project,workspace:agent.workspace_id,pane:agent.pane_id,state:
          /^[a-z-]{1,30}$/.test(agent.agent_status ?? '')?agent.agent_status:'unknown',currentPane:agent.pane_id===current});
      }
    }
    return {status:'connected',version,protocol:snapshot.protocol,workspaces:snapshot.workspaces.length,
      paneMatched:!!pane,observer:'read-only',locations,officialPiReport:!!pane && (snapshot.agents??[]).some(row=>
        (row.pane_id===current || row.paneId===current) && (row.agent==='pi' || row.kind==='pi'))};
  } catch {return {status:'socket-unavailable',version,observer:'native-pi'};}
}

export async function observeProject(root, cwd) {
  const directory=projectDirectory(root,cwd);
  try {
    if (await realpath(directory)!==directory) return {project:cwd,status:'unavailable'};
    const info=await lstat(join(directory,'current.json'));
    if (!info.isFile()) return {project:cwd,status:'unavailable'};
    const task=JSON.parse(await readBoundedFile(directory,'current.json',4*1024*1024));
    const lock=await readBoundedFile(directory,'.lock',32).catch(()=>null);
    const text=lock?.trim();
    const pid=text && /^[1-9][0-9]{0,8}$/.test(text) ? Number(text) : null;
    const owner=task.automation?.observerPid;
    let live=false;
    if (pid && pid===owner && (task.automation?.inFlight || task.automation?.awaitingApproval)) {
      try { process.kill(pid,0); live=true; } catch { /* stale or unknown */ }
    }
    return {project:cwd,name:basename(cwd),updatedAt:info.mtime.toISOString(),
      workflow:workflowObservation(task,live)};
  } catch (error) {
    return {project:cwd,status:error.code==='ENOENT'?'no-task':'unavailable'};
  }
}

export function workflowObservation(task,live=false) {
  if (!task?.id) return {status:'no-task'};
  const run=task.swarmRuns?.at(-1);
  const metrics=taskMetrics(task);
  const lastGate=(task.acceptance?.verification?.rows ?? task.pending?.rows ?? task.runs?.at(-1)?.rows)?.at(-1);
  const currentGate=live?task.automation?.currentGate:null;
  return {taskId:task.id,projectProfile:task.projectProfile??'unknown',phase:task.phase,mode:task.options?.runMode??'unknown',
    risk:task.risk,rework:task.rework,
    observation:live?'live':'persisted',execution:task.execution??'unknown',
    state:task.automation?.stopUnconfirmed?'stop-unconfirmed':task.automation?.awaitingApproval && live?'waiting-approval':task.automation?.paused?'paused':
      task.phase==='accepted' && metrics.accepted!==true?'unverified-acceptance':
        task.automation?.inFlight && !live && !['accepted','abandoned'].includes(task.phase)?'stale':task.phase,
    reason:task.automation?.reason??null,
    legacyTimePause: legacyTimePause(task.automation),
    awaitingApproval:live?task.automation?.awaitingApproval:null,
    accepted:metrics.accepted,modelCalls:metrics.modelCalls,ledger:metrics.ledger,
    budget:{limits:task.authorization?.limits??null,used:task.budget??null},reportedCost:metrics.reportedCost,
    gate:currentGate ?? lastGate?.name,gateExitCode:lastGate?.exitCode,
    browser:task.specialtyTools?.at(-1) ?? null,
    agents:(task.modelCalls??[]).map(row=>({callId:row.callId,role:row.role,model:row.model,started:row.started,ended:row.ended,
      state:!row.ended && !live?'stale':row.result,thinking:row.thinking,requests:row.requests,toolCalls:row.toolCalls})),
    workers:run?.worktrees?.map(row=>({jobId:row.jobId,dependencies:row.dependencies,worktree:row.worktree,commit:row.commit,
      role:row.role,provider:row.provider,modelId:row.modelId,thinking:row.thinking,
      startedAt:row.startedAt,endedAt:row.endedAt,elapsedMs:row.startedAt && row.endedAt?Date.parse(row.endedAt)-Date.parse(row.startedAt):null,
      requests:row.requests??null,toolCalls:row.toolCalls??null,
      state:!live && ['running','verifying','queued','waiting-dependency'].includes(row.workerState)?'stale':
        row.workerState ?? row.executionState ?? 'unknown',failure:row.failure})),
    intervention:'/dev-state --audit · /dev-pause · /dev-resume · /dev-abandon'};
}

export function workflowNotice(workflow) {
  if (!workflow?.taskId) return undefined;
  if (workflow.state==='waiting-approval' && workflow.observation==='live' && workflow.awaitingApproval?.time) {
    return {kind:'approval',stamp:workflow.awaitingApproval.time,text:'等待原会话审批'};
  }
  if (workflow.state==='stop-unconfirmed') return {kind:'stop',text:'任务停止未确认'};
  if (workflow.state==='paused' && workflow.reason==='budget') return {kind:'budget',text:'任务因预算暂停'};
  if (workflow.state==='paused' && ['environment','timeout','review-incomplete','invalid-evidence'].includes(workflow.reason)) {
    return {kind:'failure',stamp:workflow.reason,text:'任务执行遇到问题并暂停'};
  }
  if (workflow.accepted===true && workflow.state==='accepted') return {kind:'accepted',text:'任务已验收'};
}
