import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { taskMetrics } from './evaluation.mjs';

const exec=promisify(execFile);
export async function herdrHealth(env=process.env) {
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
    return {status:'connected',version,protocol:snapshot.protocol,workspaces:snapshot.workspaces.length,
      paneMatched:!!pane,observer:'read-only',officialPiReport:!!pane && (snapshot.agents??[]).some(row=>
        (row.pane_id===current || row.paneId===current) && (row.agent==='pi' || row.kind==='pi'))};
  } catch {return {status:'socket-unavailable',version,observer:'native-pi'};}
}

export function workflowObservation(task) {
  if (!task?.id) return {status:'no-task'};
  const run=task.swarmRuns?.at(-1);
  const metrics=taskMetrics(task);
  return {taskId:task.id,phase:task.phase,execution:task.execution??'unknown',
    state:task.automation?.paused?'paused':task.automation?.awaitingApproval?'waiting-approval':task.phase==='accepted' && metrics.accepted!==true?'unverified-acceptance':task.phase,reason:task.automation?.reason??null,
    awaitingApproval:task.automation?.awaitingApproval,accepted:metrics.accepted,modelCalls:metrics.modelCalls,ledger:metrics.ledger,
    reportedCost:metrics.reportedCost,gate:task.pending?.rows?.at(-1)?.name,
    agents:(task.modelCalls??[]).map(row=>({callId:row.callId,role:row.role,model:row.model,started:row.started,ended:row.ended,result:row.result})),
    workers:run?.worktrees?.map(row=>({jobId:row.jobId,commit:row.commit,state:row.executionState??'unknown',failure:row.failure})),
    intervention:'/dev-state --audit · /dev-resume · /dev-abandon'};
}
