import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const binary = process.argv[2];
if (!binary || !isAbsolute(binary)) throw new Error('Usage: node scripts/test-pi-rpc.mjs /absolute/path/to/pi');
const root = await realpath(await mkdtemp(join(tmpdir(), 'pi-dev-rpc-')));
const cwd = join(root, 'repo');
const HOME = join(root, 'home');
const agent = join(root, 'agent');
const config = join(root, 'config.json');
const vault = join(root, 'vault');
const env = {
  PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME, GIT_CONFIG_NOSYSTEM: '1',
  PI_CODING_AGENT_DIR: agent, PI_DEV_WORKFLOW_PI:binary, PI_OFFLINE: '1', PI_DEV_WORKFLOW_CONFIG: config,
  PI_DEV_WORKFLOW_STATE_DIR: join(root, 'state')
};

let processHandle;
const transcript=process.env.PI_DEV_TEST_RPC_LOG;
if (transcript && !isAbsolute(transcript)) throw new Error('RPC log path must be absolute');
const log=(direction,line)=>{if(transcript) appendFileSync(transcript,JSON.stringify({direction,line})+'\n',{mode:0o600});};

const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'ignore' });
try {
  await Promise.all([cwd, HOME, agent, vault].map(path => mkdir(path)));
  git('init', '-q', '-b', 'fixture-dev');
  await writeFile(join(cwd, 'app.txt'), 'old\n');
  await writeFile(join(cwd, 'extra.txt'), 'other\n');
  await writeFile(join(cwd, 'third.txt'), 'third\n');
  git('add', 'app.txt', 'extra.txt', 'third.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline');
  const version = execFileSync(binary, ['--version'], { cwd, env, encoding: 'utf8' }).trim();
  const gate = { name: 'Fixture check', argv: [process.execPath, '-e', 'process.exit(7)'] };
  let configOverrides = {};
  const saveConfig = () => writeFile(config, JSON.stringify({
    defaultRunMode: 'manual', allowSwarm: true, agentFailover: true, requireAgentReview: true,
    knowledgeTerms: { [cwd]: ['widget'] }, obsidian: { workspace: cwd, vault, project: 'fixture' },
    gates: { [cwd]: [gate] }, models: { byRole: {
      worker: ['fixture/reviewer'], reviewer: ['fixture/fails', 'fixture/reviewer'], architect: ['fixture/reviewer']
    } }, ...configOverrides
  }));
  await saveConfig();

  const packagePath = fileURLToPath(new URL('../', import.meta.url));
  let sequence = 0;
  let confirmRequest = () => true;
  const confirmations = [];
  function launch() {
    const child = spawn(binary, [
      '--mode', 'rpc', '--no-session', '--offline', '--approve', '--no-extensions', '--no-skills',
      '--no-context-files', '-e', join(packagePath, 'extensions', 'index.ts'), '--skill', join(packagePath, 'skills'),
      '-e', join(packagePath, 'scripts', 'fixtures', 'provider.ts')
    ], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const waiting = new Map();
    const notifications = [];
    const settles = [];
    let buffer = '';
    let stderr = '';
    const send=line=>{log('stdin',line);child.stdin.write(JSON.stringify(line)+'\n');};
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2000); log('stderr',chunk); });
    child.on('exit', code => {
      for (const done of waiting.values()) done({ success: false, error: 'Pi exited ' + code + ' ' + stderr });
    });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      buffer += chunk;
      let eol;
      while ((eol = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 1);
        if (!line.trim()) continue;
        log('stdout',line);
        const record = JSON.parse(line);
        if (record.type === 'extension_ui_request' && record.method === 'notify') notifications.push(record.message);
        if (record.type === 'extension_ui_request' && record.method === 'confirm') {
          confirmations.push(record);
          send({ id: record.id, type: 'extension_ui_response', confirmed: confirmRequest(record) });
        }
        if (record.type === 'response') waiting.get(record.id)?.(record);
        if (record.type === 'agent_settled') settles.shift()?.();

      }
    });
    processHandle = child;
    return {
      async prompt(message, expected, waitForWorker = false) {
        const settle = waitForWorker ? new Promise(resolve => settles.push(resolve)) : null;
        const id = 'fixture-' + ++sequence;
        const before = notifications.length;
        const result = await new Promise(resolve => {
          const timer = setTimeout(() => {
            waiting.delete(id);
            resolve({ success: false, error: 'RPC timeout: ' + message + ' · ' + stderr });
          }, process.env.PI_DEV_TEST_CHROME ? 60_000 : 15_000);
          waiting.set(id, response => {
            clearTimeout(timer);
            waiting.delete(id);
            resolve(response);
          });
          send({ id, type: 'prompt', message });
        });
        assert.equal(result.success, true, JSON.stringify(result));
        if (settle) {
          const limit = setTimeout(() => settles.shift()?.(), 6000);
          await settle;
          clearTimeout(limit);
        }
        const notice = notifications.slice(before).join('\n');
        if (!expected.test(notice) && /^\/dev(?: |$)/.test(message) && notice.includes('已暂停')) {
          const state=await this.prompt('/dev-state --audit',/"automation"/);
          console.error(JSON.stringify(JSON.parse(state.slice(state.indexOf('\n{')+1)).automation));
        }
        assert.match(notice, expected, [message, notice, stderr].filter(Boolean).join('\n'));
        return notice;
      },
      async close() {
        const exited = once(child, 'exit');
        child.stdin.end();
        await exited;
        processHandle = undefined;
      }
    };
  }

  let client,id,metrics;
  if (!process.env.PI_DEV_TEST_BROWSER_ONLY) {
  client=launch();
  await client.prompt('/eval list',/pair-swarm/);
  await client.prompt('/eval run pair-single',/"accepted":true/);
  await client.prompt('/eval report pair-single',/"measurement": "deterministic-provider"/);
  await client.prompt('/models-health',/"connectivity": "not-tested"/);
  await client.prompt('/models-stats',/\[\]/);
  await client.prompt('/workflow-doctor', /Skill 缺失或不可自动调用 无/);
  await client.prompt('/dev --dry-run Check widget', /Advisor:single/);
  const previous = await client.prompt('/learn save Widget test starts with the cancel path.', /笔记已保存/);
  const filename = previous.match(/[0-9-]{10}-[a-f0-9-]{36}\.md/)[0];
  const opened = await client.prompt('/dev --single Check widget', /requirements/);
  assert.ok(opened.includes(filename));
  id = opened.match(/[a-f0-9-]{36}/)[0];
  await client.prompt('/dev-advance {"scope":"Widget action","criteria":["Cancel restores widget"]}', /design/);
  await client.prompt('/dev-advance {"design":"Reuse component","rollback":"Revert commit"}', /planning/);
  await client.prompt('/dev-advance {"steps":["Change widget","Check cancel"]}', /development/);
  await client.prompt('/dev-run', /fixture\/reviewer/, true);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'new\n');
  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'widget update');
  await client.prompt('/dev-advance {"implementation":"Widget update complete"}', /development/);
  await client.prompt('/dev-state --audit', /"exitCode": 7/);
  await client.close();

  gate.argv[2] = 'process.exit(0)';
  await saveConfig();
  client = launch();
  const recovered = await client.prompt('/dev-resume', /development/);
  assert.ok(recovered.includes(id));
  await client.prompt('/dev-swarm [{"task":"Change widget","files":["app.txt"]},{"task":"Change other file","files":["APP.txt"]}]', /重叠/);
  const swarm = await client.prompt('/dev-swarm [{"task":"Change widget","files":["app.txt"]},{"task":"Change other file","files":["extra.txt"]},{"task":"Change third file","files":["third.txt"]}]', /integrated/);
  assert.equal(await readFile(join(cwd, 'extra.txt'), 'utf8'), 'other\n');
  assert.equal(await readFile(join(cwd, 'third.txt'), 'utf8'), 'third\n');
  const parent = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, env, encoding: 'utf8' }).trim();
  const integrated = swarm.match(/集成提交 ([a-f0-9]{40})/)[1];
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'cherry-pick', parent + '..' + integrated);
  await client.prompt('/dev-advance {"implementation":"Widget fix verified again"}', /review/);
  await client.prompt('/dev-advance {"reviewer":"Fixture reviewer","evidence":"Premature approval","accept":true}', /要求当前验证版本/);
  await client.prompt('/dev-agent-review {"files":["app.txt"]}', /PASS 已用受限读取工具验证变更/);
  await client.prompt('/dev-state --audit', /"from": "fixture\/fails"/);
  const agentReview = await client.prompt('/dev-agent-review {"files":["app.txt"],"mode":"arena","model":"fixture/reviewer"}', /PASS 已用受限读取工具验证变更/);
  assert.equal(agentReview.match(/PASS/g)?.length, 2);
  await client.prompt('/dev-advance {"reviewer":"Fixture reviewer","evidence":"Reviewed widget and regression","accept":true}', /learning/);
  await client.prompt('/dev-candidate', /"type": "note"/);
  await client.prompt('/dev-advance {"disposition":"record","note":"Widget changes need the cancel check."}', /accepted/);
  await client.prompt('/learn search changes need', /[0-9-]{10}-[a-f0-9-]{36}\.md/);
  const state = await client.prompt('/dev-state --audit', /"exitCode": 0/);
  assert.ok(state.includes(id));
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'new swarm app.txt\n');
  assert.equal(await readFile(join(cwd, 'extra.txt'), 'utf8'), 'new swarm extra.txt\n');
  assert.equal(await readFile(join(cwd, 'third.txt'), 'utf8'), 'new swarm third.txt\n');
  await client.prompt('/dev Change separate views', /requirements/);
  await client.prompt('/dev-advance {"scope":"Both views","criteria":["Views render"]}', /design/);
  await client.prompt('/dev-advance {"design":"Two separate views","rollback":"Revert the boundary commits"}', /planning/);
  await client.prompt('/dev-advance {"steps":["Prepare both"],"jobs":[{"task":"Update widget","files":["app.txt"]},{"task":"Update side view","files":["extra.txt"]}]}', /development/);
  await client.prompt('/dev-run', /worker-failed|integrated/);
  const routed = await client.prompt('/dev-state --audit', /"swarmRuns"/);
  assert.ok(routed.includes('"status": "worker-failed"'), 'Identical fixture writes must not yield new integration commits');
  await client.prompt('/dev-abandon', /abandoned/);
  await client.close();

  gate.argv[2] = "if(require('node:fs').readFileSync('app.txt','utf8') !== 'auto repaired\\n') { console.error('not ok 1 - preserves widget'); console.error('AssertionError: password=fixture-never-send'); console.error('    at app.txt:1:1'); process.exit(7); }";
  await saveConfig();
  client = launch();
  await client.prompt('/dev --auto --single Update widget source', /accepted/);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'auto repaired\n');
  const autoAudit = await client.prompt('/dev-state --audit', /"acceptance"/);
  assert.match(autoAudit, /"exitCode": 7/);
  assert.match(autoAudit, /"exitCode": 0/);
  assert.match(autoAudit, /"verificationRound": 2/);
  assert.match(autoAudit, /"approved": false/);
  assert.match(autoAudit, /"status": "injected"/);
  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'operator accepts automatic fixture update');
  await client.close();

  configOverrides = { defaultRunMode: 'guided' };
  gate.argv[2] = 'process.exit(0)';
  await saveConfig();
  const requirementsApproval = record => record.title === '确认需求';
  const guidedStart = confirmations.length;
  confirmRequest = record => !requirementsApproval(record);
  client = launch();
  await client.prompt('/dev Update widget with guidance', /已暂停 · requirements/);
  assert.ok(confirmations.slice(guidedStart).some(requirementsApproval));
  const paused = await client.prompt('/dev-state --audit', /"requirements": 1/);
  assert.match(paused, /"pending"/);
  await client.close();
  confirmRequest = () => true;
  client = launch();
  await client.prompt('/dev-resume', /accepted/);
  const guidedAudit = await client.prompt('/dev-state --audit', /"requirements": 1/);
  assert.match(guidedAudit, /"acceptance"/);
  const guidedApprovals = confirmations.slice(guidedStart);
  assert.ok(guidedApprovals.some(row => row.title === '确认实施计划'));
  assert.ok(!guidedApprovals.some(row => row.title === '授权模型服务或资源上限变更'));
  await client.close();
  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'operator accepts guided fixture update');

  const dirtyApproval = record => record.title.includes('工作区有未提交改动');
  const originalApp = await readFile(join(cwd, 'app.txt'));
  await writeFile(join(cwd, 'app.txt'), 'operator local changes\n');
  await writeFile(join(cwd, 'local-draft.txt'), 'untracked draft\n');
  const status = () => execFileSync('git', ['status', '--porcelain=v1'], { cwd, env, encoding:'utf8' });
  const originalStatus = status();
  client = launch();
  let since = confirmations.length;
  confirmRequest = record => !requirementsApproval(record);
  await client.prompt('/dev Update widget with guidance', /已暂停 · requirements/);
  assert.equal(confirmations.slice(since).filter(dirtyApproval).length, 1);
  const currentTask = async () => {
    const notice = await client.prompt('/dev-state --audit', /"taskId"/);
    return JSON.parse(notice.slice(notice.indexOf('\n{') + 1)).observation.taskId;
  };
  const pausedTaskId = await currentTask();
  since = confirmations.length;
  confirmRequest = record => !dirtyApproval(record);
  await client.prompt('/dev --manual Open another task', /已取消开工/);
  assert.equal(await currentTask(), pausedTaskId);
  const rejected = confirmations.slice(since).filter(dirtyApproval);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].message, new RegExp(pausedTaskId.slice(0, 8)));
  assert.equal(status(), originalStatus);
  since = confirmations.length;
  confirmRequest = () => true;
  await client.prompt('/dev --manual Open another task', /requirements/);
  assert.notEqual(await currentTask(), pausedTaskId);
  assert.equal(confirmations.slice(since).filter(dirtyApproval).length, 1);
  assert.equal(status(), originalStatus);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'operator local changes\n');
  assert.equal(await readFile(join(cwd, 'local-draft.txt'), 'utf8'), 'untracked draft\n');
  since = confirmations.length;
  await client.prompt('/dev --manual Do not replace an active task', /还有未停止的任务/);
  assert.equal(confirmations.slice(since).filter(dirtyApproval).length, 0);
  await client.prompt('/dev-abandon', /abandoned/);
  await client.close();
  await writeFile(join(cwd, 'app.txt'), originalApp);
  await rm(join(cwd, 'local-draft.txt'));
  console.log('Dirty workspace confirmation RPC PASS');

  const security = { name: 'Fixture security', tier: 'security', argv: [process.execPath, '-e', 'process.exit(0)'] };
  configOverrides = { gates: { [cwd]: [gate, security] } };
  await saveConfig();
  const highRiskApproval = record => record.title === '批准高风险实施';
  confirmRequest = record => !highRiskApproval(record);
  since = confirmations.length;
  env.PI_DEV_FIXTURE_PONYTAIL = 'on';
  client = launch();
  await client.prompt('/dev --auto --eco --single Update authentication policy', /accepted/);
  assert.ok(!confirmations.slice(since).some(highRiskApproval));
  const riskAudit = await client.prompt('/dev-state --audit', /"role": "security-reviewer"/);
  assert.match(riskAudit, /"tier": "security"/);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'auth updated\n');
  await client.close();
  confirmRequest = () => true;
  delete env.PI_DEV_FIXTURE_PONYTAIL;
  configOverrides = { gates: { [cwd]: [{ ...gate, argv: [process.execPath, '-e', 'process.exit(0)'] }] } };
  await saveConfig();
  client = launch();
  await client.prompt('/dev --manual Tune widget copy', /requirements/);
  await client.prompt('/dev-advance {"scope":"Widget copy","criteria":["Copy changed"]}', /design/);
  await client.prompt('/dev-advance {"design":"Edit the text","rollback":"Revert the change"}', /planning/);
  await client.prompt('/dev-advance {"steps":["Edit and check"]}', /development/);
  await writeFile(join(cwd, 'app.txt'), 'changed widget copy\n');
  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'widget copy');
  await client.prompt('/dev-advance {"implementation":"Widget copy changed"}', /review/);
  await client.prompt('/dev-agent-review {"files":["app.txt"],"model":"fixture/reviewer"}', /PASS/);
  configOverrides.agentBudgetUsd = 1;
  await saveConfig();
  await client.prompt('/dev-agent-review {"files":["app.txt"],"model":"fixture/over-budget-block"}', /实际费用未知或累计美元预算已耗尽/);
  const blockedAudit = await client.prompt('/dev-state --audit', /agent-review-blocked/);
  const audit = JSON.parse(blockedAudit.slice(blockedAudit.indexOf('\n{') + 1));
  assert.ok(audit.manualReviewBudget.reportedKnownUsd > configOverrides.agentBudgetUsd);
  assert.ok(audit.manualReviewBudget.requests > 0 && audit.manualReviewBudget.toolCalls > 0);
  assert.equal(audit.agentReviews.at(-1).results[0].verdict, 'BLOCK');
  assert.match(blockedAudit, /"reviewRound": 2/);
  assert.match(blockedAudit, /"verdict": "BLOCK"/);
  assert.match(blockedAudit, / · development · /);
  await client.prompt('/dev-abandon', /abandoned/);
  await client.close();
  configOverrides = { allowBashWithConfirmation: true };
  await saveConfig();
  await writeFile(join(cwd, 'auth-rules.txt'), 'original fixture rules\n');
  await symlink('auth-rules.txt', join(cwd, 'config alias.txt'));
  client = launch();
  await client.prompt('/dev --manual Exercise fixture tool approvals', /requirements/);
  await client.prompt('/dev-advance {"scope":"Exercise fixture tool approvals","criteria":["Approval checks apply"]}', /design/);
  await client.prompt('/dev-advance {"design":"Use fixture file tools","rollback":"Restore fixtures"}', /planning/);
  await client.prompt('/dev-advance {"steps":["Run approval checks"]}', /development/);
  const shellApproval = record => record.title === '允许这次 shell 工具调用（Git、项目外或边界不明）？';
  confirmRequest = record => !shellApproval(record);
  since = confirmations.length;
  await client.prompt('/dev-run', /fixture\/reviewer/, true);
  assert.equal(confirmations.slice(since).filter(shellApproval).length, 1);
  assert.ok(!confirmations.slice(since).some(highRiskApproval));
  await assert.rejects(readFile(join(cwd, 'shell-marker.txt')), { code: 'ENOENT' });
  assert.equal(await readFile(join(cwd, 'auth-rules.txt'), 'utf8'), 'updated fixture rules\n');
  const refused = await client.prompt('/dev-state --audit', / · 高风险 · /);
  const refusalEvidence = JSON.parse(refused.slice(refused.indexOf('\n{') + 1)).riskEvidence;
  assert.deepEqual(refusalEvidence.map(row => row.value), ['auth-rules.txt']);
  await client.close();
  confirmRequest = () => true;
  client = launch();
  await client.prompt('/dev-run', /fixture\/reviewer/, true);
  assert.equal(await readFile(join(cwd, 'shell-marker.txt'), 'utf8'), 'fixture');
  assert.equal(await readFile(join(cwd, 'auth-rules.txt'), 'utf8'), 'updated fixture rules\n');
  await client.close();
  client = launch();
  const approved = await client.prompt('/dev-state --audit', / · 高风险 · /);
  const evidence = JSON.parse(approved.slice(approved.indexOf('\n{') + 1)).riskEvidence;
  assert.deepEqual(evidence.map(row => row.value).sort(), ['auth-rules.txt', 'bash']);
  assert.ok(!approved.includes('printf fixture >'));
  await client.close();
  // Matched A/B runs on the same starting Git revision and fixed fixture Provider.
  await rm(join(cwd, 'config alias.txt'));
  await rm(join(cwd, 'auth-rules.txt'));
  await rm(join(cwd, 'shell-marker.txt'));
  await writeFile(join(cwd, 'shared.mjs'), "export const caption = label => label.trim();\n");
  await writeFile(join(cwd, 'reuse.mjs'), "import { caption } from './shared.mjs';\nexport const button = caption('Start');\n");
  await writeFile(join(cwd, 'package.json'), '{"type":"module","dependencies":{}}\n');
  git('add', 'reuse.mjs', 'shared.mjs', 'package.json');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'matched caption baseline');
  const sameBaseline = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, env, encoding: 'utf8' }).trim();
  const checks = [
    { name: 'Caption regression', argv: [process.execPath, '--input-type=module', '-e',
      "import assert from 'node:assert/strict'; import {button} from './reuse.mjs'; import {caption} from './shared.mjs'; assert.equal(button,'Continue'); assert.equal(caption('  x  '),'x');"] },
    { name: 'Existing manifest', argv: [process.execPath, '-e',
      "const assert=require('node:assert/strict'); assert.deepEqual(require('./package.json').dependencies,{});"] }
  ];
  metrics = [];
  for (const enabled of [true, false]) {
    const arm = enabled ? 'on' : 'off';
    env.PI_DEV_FIXTURE_PONYTAIL = arm;
    await rm(env.PI_DEV_WORKFLOW_STATE_DIR, { recursive: true, force: true });
    configOverrides = { delegation: true, ponytail: { enabled }, gates: { [cwd]: checks } };
    await saveConfig();
    client = launch();
    await client.prompt('/dev --dry-run --quality Update fixture caption', enabled ? /Advisor:single/ : /Advisor:chain/);
    await client.prompt('/dev --auto --quality --model=fixture/reviewer Update fixture caption', /accepted/);
    const trace = await client.prompt('/dev-state --audit', /"acceptance"/);
    const audit = JSON.parse(trace.slice(trace.indexOf('\n{') + 1));
    assert.equal(audit.acceptance.commit, sameBaseline);
    const changed = execFileSync('git', ['diff', '--name-only', sameBaseline], { cwd, env, encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(changed, ['reuse.mjs']);
    assert.deepEqual(audit.runs[0].rows.map(row => row.exitCode), [0, 0]);
    assert.equal(audit.runs.length, 1);
    assert.equal(audit.modelCalls.filter(call => call.phase === 'development').length, 1);
    assert.equal(audit.modelCalls.filter(call => call.phase === 'brief').length, 1);
    assert.equal(audit.modelCalls.some(call => ['requirements', 'design', 'planning'].includes(call.phase)), false);
    assert.equal(audit.modelCalls.filter(call => call.role === 'reviewer').length, 1);
    const upcoming = { file: 'reuse.mjs', line: 2, solution: 'Reuse the caption helper',
      limitation: 'Only fixed labels', reason: 'Matches existing UI', upgradeWhen: 'Add locale support when requested', status: 'open' };
    if (enabled) {
      confirmRequest = record => !/保存已核对的技术债/.test(record.title);
      await client.prompt('/dev-debt ' + JSON.stringify(upcoming), /技术债未写入/);
      confirmRequest = () => true;
      const note = await client.prompt('/dev-debt ' + JSON.stringify(upcoming), /技术债已保存/);
      const file = note.match(/[0-9-]{10}-[a-f0-9-]{36}\.md/)[0];
      const saved = await readFile(join(vault, 'Pi-Dev', 'fixture', file), 'utf8');
      assert.ok(saved.includes(sameBaseline));
      assert.match(saved, /file: "reuse.mjs"\nline: 2\nstatus: "open"/);
      assert.match(saved, /Caption regression · exit 0/);
      const reattempt = await client.prompt('/dev-debt ' + JSON.stringify(upcoming), /技术债已保存/);
      assert.ok(reattempt.includes(file));
      await client.prompt('/dev-debt ' + JSON.stringify({ ...upcoming, line: 200 }), /当前已验收版本的实际变更文件/);
    }
    const numstat = execFileSync('git', ['diff', '--numstat', sameBaseline], { cwd, env, encoding: 'utf8' }).trim().split('\t');
    const newFiles = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd, env, encoding: 'utf8' }).trim();
    assert.equal(newFiles, '');
    assert.match(await readFile(join(cwd, 'reuse.mjs'), 'utf8'), /import \{ caption \} from '\.\/shared\.mjs'/);
    metrics.push({ arm, changedFiles: changed.length, linesAdded: +numstat[0], linesDeleted: +numstat[1],
      newFiles: 0, newDependencies: Object.keys(JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')).dependencies).length,
      agentCalls: audit.modelCalls.length, providerRequests: audit.modelCalls.reduce((total, row) => total + row.requests, 0),
      inputTokens: audit.budget.inputTokens, outputTokens: audit.budget.outputTokens,
      firstPass: audit.runs.length === 1, gates: audit.runs[0].rows.map(row => row.exitCode) });
    await client.close();
    git('restore', 'reuse.mjs');
  }
  delete env.PI_DEV_FIXTURE_PONYTAIL;
  await writeFile(join(cwd, 'package.json'), '{"type":"module","scripts":{"test":"node test.js"}}\n');
  const originalTest = "import assert from 'node:assert/strict'; import fs from 'node:fs'; assert.equal(fs.readFileSync('app.txt','utf8'),'auto updated\\n');\n";
  await writeFile(join(cwd, 'test.js'), originalTest);
  await writeFile(join(cwd, 'app.txt'), 'npm baseline\n');
  git('add', 'package.json', 'test.js', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'npm regression baseline');
  configOverrides = { gates: { [cwd]: [{ name: 'Wrapped npm test', argv: ['/usr/bin/env', 'npm', 'test'] }] } };
  await saveConfig();
  const gateRequests = [];
  confirmRequest = record => {
    if (record.title !== '批准在当前版本执行门禁') return true;
    gateRequests.push(JSON.parse(record.message));
    return false;
  };
  client = launch();
  await client.prompt('/dev --auto --model=fixture/reviewer Check npm workflow', /已暂停 · permission/);
  await client.close();
  await writeFile(join(cwd, 'test.js'), "import fs from 'node:fs'; fs.writeFileSync('gate-executed.txt','fixture');\n");
  client = launch();
  await client.prompt('/dev-resume', /已暂停 · permission/);
  assert.equal(gateRequests.length, 2);
  assert.notEqual(gateRequests[0].fingerprint, gateRequests[1].fingerprint);
  await assert.rejects(readFile(join(cwd, 'gate-executed.txt')), { code: 'ENOENT' });
  await client.close();
  await writeFile(join(cwd, 'test.js'), originalTest);
  confirmRequest = () => true;
  client = launch();
  await client.prompt('/dev-resume', /accepted/);
  await client.close();

  git('add', 'app.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'pre-write guard baseline');
  configOverrides = { gates: { [cwd]: [gate] } };
  await saveConfig();
  client = launch();
  await client.prompt('/dev --auto --model=fixture/reviewer Exercise proposed content guard', /已暂停 · high-risk/);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'auto updated\n');
  await client.close();
  configOverrides = { gates: { [cwd]: [gate, security] } };
  await saveConfig();
  client = launch();
  await client.prompt('/dev-resume', /accepted/);
  assert.equal(await readFile(join(cwd, 'app.txt'), 'utf8'), 'DROP TABLE accounts;\n');
  await client.prompt('/dev-state --audit', /"tier": "security"/);
  await client.close();
  git('add','app.txt');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','content guard');
  for (const mode of ['swarm','chain','create','adaptive']) {
    for (const file of ['app.txt','extra.txt']) await writeFile(join(cwd,file),'base '+mode+'\n');
    git('add','app.txt','extra.txt');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','planned '+mode);
    const targets = mode === 'create' ? ['app.txt','extra.txt','new.txt'] : ['app.txt','extra.txt'];
    const check = "const fs=require('node:fs');for(const p of "+JSON.stringify(targets)+") if(fs.readFileSync(p,'utf8')!=='new swarm '+p+'\\n') process.exit(8)";
    configOverrides = {allowProviders:['fixture'],modelTags:{'fixture/reviewer':['primary'],'fixture/second':['secondary']},
      autopilot:{scopes:{[cwd]:{files:['app.txt','extra.txt'],createFiles:mode==='create'?['new.txt']:[]}}},
      gates:{[cwd]:[{name:'Integrated pair',argv:[process.execPath,'-e',check]}]}};
    await saveConfig();
    client=launch();
    const result = await client.prompt('/dev --auto Implement fixture pair '+mode,/accepted|已暂停/);
    const raw=await client.prompt('/dev-state --audit',/"automation"/);
    const audit=JSON.parse(raw.slice(raw.indexOf('{\n  "')));
    assert.match(result,/accepted/,JSON.stringify({detail:audit.automation, runs:audit.swarmRuns}));
    if (mode==='adaptive') {assert.equal(audit.reassessment,'independent-work'); assert.equal(audit.revisedPlan.jobs.length,2);}
    const run=audit.swarmRuns.at(-1);
    for (const row of audit.modelCalls) {
      for (const key of ['modelId','provider','role','selectionReason','thinking','requestCount','tokenUsage','estimatedCost','result']) assert.ok(Object.hasOwn(row,key),key);
    }
    assert.equal(run.status,'integrated'); assert.equal(run.applied,true);
    assert.equal(run.preMergeReview.commit,run.commit);
    assert.equal(run.preMergeReview.passed,true);
    assert.ok(run.worktrees.every(row => row.executionState === 'integrated' && row.criteria.every(check => check.status === 'text-matched' || check.status === 'verified')));
    assert.deepEqual(run.worktrees.map(row=>row.model),['fixture/reviewer','fixture/second']);
    assert.equal(run.gates[0].exitCode,0);
    if (mode === 'swarm') assert.ok(run.worktrees.every(row => row.criteria.some(item =>
      item.status === 'verified' && item.evidence.gate === 'Integrated pair' && item.evidence.exitCode === 0)));
    const injected = audit.skillUse.find(row=>row.status==='injected');
    await client.prompt('/dev-attribution '+JSON.stringify({kind:'skill',id:injected.id,contentHash:injected.contentHash,
      action:'Checked both fixture outputs',gate:'Integrated pair'}),/verified/);
    assert.equal(audit.acceptance.commit,run.commit);
    assert.equal(audit.acceptance.verification.rows[0].exitCode,0);
    assert.ok(audit.acceptance.review.results.every(r=>r.verdict==='PASS'));
    if (mode==='chain') assert.equal(execFileSync('git',['rev-parse',run.worktrees[1].commit+'^'],{cwd,env,encoding:'utf8'}).trim(),run.worktrees[0].commit);
    console.log(JSON.stringify({mode,task:audit.acceptance.taskId,workers:run.worktrees.map(r=>r.model),commit:run.commit,gate:0,review:'PASS',phase:'accepted'}));
    await client.close();
  }
  for (const scenario of ['budget','interrupted','failed-gate']) {
    await writeFile(join(cwd,'app.txt'),'before '+scenario+'\n');
    git('add','app.txt');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm',scenario);
    const branchHead = () => execFileSync('git',['rev-parse','HEAD'],{cwd,env,encoding:'utf8'}).trim();
    configOverrides = {allowProviders:['fixture'],modelTags:{'fixture/reviewer':['primary'],'fixture/second':['secondary']},
      autopilot:scenario==='budget'?{budgetUsd:0.02}:{budgetUsd:1},
      gates:{[cwd]:[{name:'Pair gate',argv:[process.execPath,'-e', scenario==='failed-gate' ?
        "process.exit(require('fs').readFileSync('app.txt','utf8')==='auto repaired\\n'?0:7)" : 'process.exit(0)']}]}};
    // Ensure the second worker also has real work after the previous accepted task.
    await writeFile(join(cwd,'extra.txt'),'second '+scenario+'\n');
    git('add','extra.txt');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--amend','--no-edit','-q');
    const initial = branchHead();
    await saveConfig();
    if (scenario==='interrupted') env.PI_DEV_FIXTURE_STOP_WORKER='1';
    if (scenario==='budget') env.PI_DEV_FIXTURE_BUDGET_PRICING='1';
    client=launch();
    delete env.PI_DEV_FIXTURE_BUDGET_PRICING;
    if (scenario==='interrupted') {
      const child = processHandle;
      await assert.rejects(client.prompt('/dev --auto Implement fixture pair interrupted',/accepted/),/Pi exited 87/);
      assert.equal(child.exitCode,87);
      delete env.PI_DEV_FIXTURE_STOP_WORKER;
      const [project] = await readdir(env.PI_DEV_WORKFLOW_STATE_DIR);
      const dir = join(env.PI_DEV_WORKFLOW_STATE_DIR,project);
      const state = JSON.parse(await readFile(join(dir,'current.json'),'utf8'));
      assert.equal(state.automation.inFlight,'development');
      assert.equal(state.swarmRuns.at(-1).status,'running');
      assert.equal(Number(await readFile(join(dir,'.lock'),'utf8')),child.pid);
      assert.equal(branchHead(),initial);
      await rm(join(dir,'.lock'));
      client=launch();
      await client.prompt('/dev-resume',/accepted/);
      assert.ok(confirmations.some(r => r.title === '批准重试上次中断的操作'));
    } else if (scenario==='budget') {
      await client.prompt('/dev --auto Implement fixture pair budget',/已暂停 · budget/);
      const trace = await client.prompt('/dev-state --audit',/"automation"/);
      const audit=JSON.parse(trace.slice(trace.indexOf('\n{')+1));
      assert.ok(!audit.swarmRuns?.length);
      assert.ok(!audit.modelCalls.some(r=>r.role.startsWith('worker-')));
      assert.equal(branchHead(),initial);
      await client.prompt('/dev-abandon',/abandoned/);
    } else {
      await client.prompt('/dev --auto Implement fixture pair failed-gate',/已暂停/);
      const trace = await client.prompt('/dev-state --audit',/"automation"/);
      const audit=JSON.parse(trace.slice(trace.indexOf('\n{')+1));
      assert.equal(audit.swarmRuns.at(-1).gates[0].exitCode,7);
      assert.equal(branchHead(),initial);
      await client.prompt('/dev-resume',/accepted/);
      assert.equal(await readFile(join(cwd,'app.txt'),'utf8'),'auto repaired\n');
    }
    console.log('Planned worker RPC PASS '+scenario);
    await client.close();
  }
  for (const scenario of ['partial','review-blocked','protected','manual','merge-then-review']) {
    git('checkout','-B',scenario === 'protected' ? 'main' : 'fixture-dev');
    for (const path of ['app.txt','extra.txt']) await writeFile(join(cwd,path),'baseline '+scenario+'\n');
    if (scenario === 'partial') await rm(join(cwd,'new.txt'),{force:true});
    git('add','-A');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm',scenario);
    const localHead = () => execFileSync('git',['rev-parse','HEAD'],{cwd,env,encoding:'utf8'}).trim();
    const old = localHead();
    const integration = scenario === 'manual' ? 'manual-merge' : scenario === 'merge-then-review' ? 'merge-then-review' : 'review-before-merge';
    configOverrides = {allowProviders:['fixture'],modelTags:{'fixture/reviewer':['primary'],'fixture/second':['secondary']},
      autopilot:{integration, scopes:{[cwd]:{files:['app.txt','extra.txt'],createFiles:scenario === 'partial' ? ['new.txt'] : []}}},
      gates:{[cwd]:[{name:'Intentionally shallow gate',argv:[process.execPath,'-e','process.exit(0)']}]}};
    if (scenario === 'review-blocked') env.PI_DEV_FIXTURE_BLOCK_INTEGRATION='1';
    await saveConfig();
    client=launch();
    await client.prompt('/dev --auto --task=feature Implement fixture pair '+scenario,scenario === 'merge-then-review' ? /accepted/ : /已暂停/);
    const trace = await client.prompt('/dev-state --audit',/"automation"/);
    const {swarmRuns, acceptance} = JSON.parse(trace.slice(trace.indexOf('\n{')+1));
    const run = swarmRuns.at(-1);
    if (scenario === 'merge-then-review') {
      assert.equal(acceptance.commit,run.commit);
      assert.equal(localHead(),run.commit);
      assert.equal(run.preMergeReview,undefined);
    } else {
      assert.equal(localHead(),old);
      if (scenario === 'partial') {
        assert.equal(run.worktrees[1].executionState,'changed');
        assert.deepEqual(run.worktrees[1].actualModifiedFiles,['extra.txt']);
        assert.deepEqual(run.worktrees[1].unverified,[1]);
        assert.equal(run.gates,undefined);
        await client.prompt('/dev-abandon',/abandoned/);
      } else if (scenario === 'review-blocked') {
        assert.equal(run.preMergeReview.passed,false);
        await client.prompt('/dev-abandon',/abandoned/);
      } else {
        assert.equal(run.preMergeReview.passed,true);
        assert.equal(run.applied,undefined);
        git('merge','--ff-only',run.commit);
        await client.prompt('/dev-resume',/accepted/);
        assert.equal(localHead(),run.commit);
      }
    }
    delete env.PI_DEV_FIXTURE_BLOCK_INTEGRATION;
    console.log('1.3.1 isolated job/integration RPC PASS '+scenario);
    await client.close();
  }
  if (process.env.PI_DEV_TEST_UPSTREAM) {
    const checkout = process.env.PI_DEV_TEST_UPSTREAM;
    client=launch();
    await client.prompt('/dev-skills preview core', /superpowers-debug/);
    await client.prompt('/dev-skills install superpowers-debug '+checkout, /installed/);
    await client.prompt('/dev-skills install superpowers-debug '+checkout, /installed/);
    await client.prompt('/dev-skills list', /"versions": 1/);
    await client.prompt('/dev-skills uninstall superpowers-debug', /disabled/);
    await client.prompt('/dev-skills restore superpowers-debug', /installed/);
    const initialOverrides = configOverrides;
    configOverrides = {...configOverrides,skillBindings:{[cwd]:[{id:'superpowers-debug',checkout}]}};
    await saveConfig();
    await client.prompt('/dev-skills uninstall superpowers-debug', /其他来源仍可能加载.*legacy-binding/);
    await client.prompt('/dev-skills restore superpowers-debug', /installed/);
    configOverrides = initialOverrides;
    await saveConfig();
    await client.close();

    const notes = join(vault,'Pi-Dev','fixture');
    await mkdir(notes,{recursive:true});
    await writeFile(join(notes,'project-caption.md'),
      '# Project notes\n\nCaption memory uses the dedicated fixture helper.\n\nUnrelated inventory details stay local.\n');
    configOverrides = {allowProviders:['fixture'], skillBindings:{[cwd]:[{id:'superpowers-debug',checkout}]},
      gates:{[cwd]:[{name:'Caption recovery',argv:[process.execPath,'-e',
        "const text=require('node:fs').readFileSync('app.txt','utf8');process.exit(text==='auto repaired\\n'?0:7)"]}]}};
    await saveConfig();
    client=launch();
    await client.prompt('/learn knowledge approve {"file":"project-caption.md","kind":"adr","terms":["caption memory"]}',/知识已批准/);
    await client.close();
    let learnedId, comparisonBase;
    const trialIds={};
    for (const scenario of ['first','second','third','reuse','control','negative','conflict','stale']) {
      if (scenario==='control') git('reset','--hard',comparisonBase);
      else {
        await writeFile(join(cwd,'app.txt'),'distinct baseline '+scenario+'\n');
        git('add','app.txt');
        git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','caption '+scenario);
      }
      if (scenario==='reuse') comparisonBase=execFileSync('git',['rev-parse','HEAD'],{cwd,env,encoding:'utf8'}).trim();
      if (scenario === 'first') env.PI_DEV_FIXTURE_EXPECT_NOTE='1';
      if (scenario === 'second') {
        await writeFile(join(notes,'project-caption.md'),'# Different revision\n\nCaption memory has changed.\n');
        env.PI_DEV_FIXTURE_EXPECT_NOTE='0';
      }
      env.PI_DEV_FIXTURE_EXPECT_UPSTREAM='1';
      env.PI_DEV_FIXTURE_EXPECT_LEARNED=['reuse','conflict'].includes(scenario) ? '1' : '0';
      client=launch();
      const trial = scenario==='reuse' || scenario==='negative' ? ' --trial-skill='+learnedId :
        scenario==='control' ? ' --without-skill='+learnedId : '';
      const objective = scenario==='negative' ? 'Fix copy formatting unrelated to the approved rule' :
        'Restore caption memory '+(scenario==='control'?'reuse':scenario);
      await client.prompt('/dev --auto --task=fix'+trial+' '+objective,/accepted/);
      const notice = await client.prompt('/dev-state --audit',/"automation"/);
      const audit = JSON.parse(notice.slice(notice.indexOf('\n{')+1));
      assert.equal(audit.acceptance.verification.rows[0].exitCode,0);
      assert.equal(audit.skillUse.filter(row=>row.id==='superpowers-debug' && row.status==='injected').length,['reuse','conflict'].includes(scenario)?0:2);
      if (scenario!=='negative') assert.ok(audit.skillSelection.some(row=>row.omitted.some(item=>item.id==='superpowers-debug' && item.reason==='exclusive-group')));
      if (scenario === 'first') assert.ok(audit.knowledgeUse.some(row=>row.status==='injected' && row.source==='project-caption.md'));
      else assert.ok(!audit.knowledgeUse?.length);
      if (scenario === 'first') {
        await client.prompt('/learn draft',/"confidence": "unconfirmed"/);
        const savedOverrides=configOverrides;
        configOverrides={...configOverrides,agentBudgetUsd:1,models:{byRole:{learning:['fixture/learner']}}};
        await saveConfig();
        const draft=await client.prompt('/learn draft --suggest',/"source": "model-inference"/);
        assert.match(draft,/"rootCause": null/);
        assert.match(draft,/"confidence": "unconfirmed"/);
        await client.prompt('/models-health --probe fixture/learner',/"connectivity":"responded"/);
        configOverrides=savedOverrides;
        await saveConfig();
        assert.ok(audit.attribution.some(row=>row.source==='observed-guarded-repair' && row.status==='verified'));
        const debug = audit.skillUse.find(row=>row.id==='superpowers-debug' && row.status==='injected');
        await client.prompt('/dev-attribution '+JSON.stringify({kind:'skill',id:debug.id,contentHash:debug.contentHash,
          action:'Read the current source, reproduce exit seven, repair the caption and rerun the same gate',gate:'Caption recovery'}),/verified/);
      }
      if (scenario === 'reuse' || scenario === 'conflict') {
        const applied = audit.skillUse.find(row=>row.id==='learned-'+learnedId && row.status==='injected');
        assert.ok(applied);
        assert.equal(applied.activationStatus,scenario==='reuse'?'evaluation-trial':'experimental');
        await client.prompt('/dev-attribution '+JSON.stringify({kind:'skill',id:applied.id,contentHash:applied.contentHash,
          action:'Reproduced the same failing caption gate, applied the repair and ran the approved regression',gate:'Caption recovery'}),/verified/);
      }
      const repair = {gate:'Caption recovery',rootCause:scenario==='conflict'?'Different fixture renderer':'Fixture label used the wrong branch',
        fix:scenario==='conflict'?'Correct the fixture renderer':'Use the fixture recovery output',conditions:['caption memory']};
      if (!['reuse','control','negative','stale'].includes(scenario)) await client.prompt('/learn evidence '+JSON.stringify(repair),/已记录门禁/);
      if (scenario === 'third') {
        const artifacts = await client.prompt('/learn artifacts',/"status": "proposed"/);
        learnedId = artifacts.match(/"id": "([a-f0-9]{12})"/)[1];
        const entry = await client.prompt('/learn artifact evaluate '+learnedId,/"ok": true/);
        assert.match(entry,/"realSourceCount": 3/);
        await client.prompt('/learn evaluate '+learnedId,/通过/);
        await client.prompt('/learn approve '+learnedId,/approved/);
        await client.prompt('/learn artifact approve '+learnedId,/"status": "approved"/);
        await client.prompt('/learn artifact activate '+learnedId,/先提交独立执行评测/);
        const [project] = await readdir(env.PI_DEV_WORKFLOW_STATE_DIR);
        const folder = join(env.PI_DEV_WORKFLOW_STATE_DIR,project,'candidates',learnedId);
        assert.match(await readFile(join(folder,'SKILL.md'),'utf8'), new RegExp('name: learned-'+learnedId));
        assert.equal(JSON.parse(await readFile(join(folder,'evidence.json'),'utf8')).length,3);
        assert.equal(JSON.parse(await readFile(join(folder,'evals','latest.json'),'utf8')).ok,true);
      }
      if (scenario==='reuse') trialIds.with=audit.acceptance.taskId;
      if (scenario==='control') trialIds.without=audit.acceptance.taskId;
      if (scenario==='negative') {
        trialIds.negative=audit.acceptance.taskId;
        const recordExecution=()=>client.prompt('/learn artifact execution '+learnedId+' '+JSON.stringify(trialIds),/"executionEvaluation":/);
        const receipt=await recordExecution();
        const artifact=JSON.parse(receipt.slice(receipt.indexOf('{')));
        console.log('Candidate execution evidence '+JSON.stringify(artifact.executionEvaluation));
        assert.equal(artifact.executionEvaluation.comparison.status,'incomparable');
        assert.equal(artifact.executionEvaluation.benefit,'unproven');
        const [project]=await readdir(env.PI_DEV_WORKFLOW_STATE_DIR);
        const directory=join(env.PI_DEV_WORKFLOW_STATE_DIR,project);
        const artifactRoot=join(directory,'candidates',learnedId);
        const { activeArtifacts,transitionArtifact }=await import('../extensions/experience.mjs');
        const training=join(directory,trialIds.with+'.json');
        const restoreApproval=async()=>{
          await client.prompt('/learn artifact evaluate '+learnedId,/"ok": true/);
          await client.prompt('/learn artifact approve '+learnedId,/"status": "approved"/);
          await recordExecution();
        };
        const trialActivation=await transitionArtifact(directory,learnedId,'activate',{confirm:async()=>true});
        assert.equal(trialActivation.status,'experimental');
        await transitionArtifact(directory,learnedId,'revoke',{confirm:async()=>true});
        await restoreApproval();
        console.log('Incomparable candidate limited to explicitly approved experimental use');
        for (const [arm,path] of [['with',training],['without',join(directory,trialIds.without+'.json')],
          ['negative',join(directory,'current.json')]]) {
          const backup=await readFile(path);
          await rm(path);
          await assert.rejects(transitionArtifact(directory,learnedId,'activate',{confirm:async()=>true}),/missing-trial-task/);
          await writeFile(path,backup);
          await restoreApproval();
          console.log('Rejected activation after missing '+arm+' trial evidence');
        }
        const activeSelection=()=>activeArtifacts(directory,[{id:learnedId}],[{name:'Caption recovery'}],'fix');
        const metadataPath=join(artifactRoot,'metadata.json');
        const beforeMigration=await readFile(metadataPath);
        const legacy=JSON.parse(beforeMigration);
        legacy.status='active';delete legacy.requiredExecution;delete legacy.executionEvaluation;
        await writeFile(metadataPath,JSON.stringify(legacy));
        assert.equal((await activeSelection()).length,1);
        assert.equal(JSON.parse(await readFile(metadataPath,'utf8')).status,'legacy-active');
        await writeFile(metadataPath,beforeMigration);
        console.log('Migrated old active candidate to explicit legacy-active');

        for (const field of ['git','baseline','gate','attribution','body']) {
          const path=field==='body'?join(artifactRoot,'SKILL.md'):training;
          const backup=await readFile(path,'utf8');
          await client.prompt('/learn artifact activate '+learnedId,/"status": "experimental"/);
          assert.equal((await activeSelection()).length,1);
          if(field==='body') await writeFile(path,backup+' modified');
          else {
            const task=JSON.parse(backup);
            if(field==='git') task.acceptance.diffHash='e'.repeat(64);
            if(field==='baseline') delete task.baseline;
            if(field==='gate') task.acceptance.verification.rows[0].exitCode=1;
            if(field==='attribution') task.attribution=task.attribution.filter(row=>row.id!=='learned-'+learnedId);
            await writeFile(path,JSON.stringify(task));
          }
          assert.equal((await activeSelection()).length,0);
          assert.equal(JSON.parse(await readFile(join(artifactRoot,'metadata.json'),'utf8')).status,'stale');
          await writeFile(path,backup);
          await restoreApproval();
          console.log('Rejected active loading after changed '+field+' evidence');
        }
        await client.prompt('/dev-optimize preview',/"targetType": "Skill"/);
        confirmRequest=record=>!record.title?.includes('项目 Skill 优化');
        await client.prompt('/dev-optimize apply '+learnedId,/"approvalStatus": "approved"/);
        confirmRequest=()=>true;
        await client.prompt('/dev-optimize apply '+learnedId,/"approvalStatus": "experimental"/);
        assert.ok(confirmations.some(record=>record.title?.includes('仅进入试用')));
        await client.prompt('/dev-optimize preview',/"benefit": "unproven"/);
        await client.prompt('/dev-optimize rollback '+learnedId,/"approvalStatus": "deprecated"/);
        await client.prompt('/learn artifact evaluate '+learnedId,/"ok": true/);
        await client.prompt('/learn artifact approve '+learnedId,/"status": "approved"/);
        await client.prompt('/learn artifact activate '+learnedId,/"status": "experimental"/);
      }
      if (scenario === 'stale') {
        assert.doesNotMatch(JSON.stringify(audit.skillUse),new RegExp('learned-'+learnedId));
        await client.prompt('/learn artifacts',/"status": "stale"/);
        await client.prompt('/dev-optimize apply '+learnedId,/未通过当前评测/);
      }
      console.log(JSON.stringify({ecosystem:scenario,task:audit.id ?? audit.acceptance.taskId,git:audit.acceptance.commit,
        gate:audit.acceptance.verification.rows[0].exitCode,candidate:learnedId ?? null}));
      await client.close();
    }
  }
  }
  if (process.env.PI_DEV_TEST_CHROME) {
    const chrome=process.env.PI_DEV_TEST_CHROME;
    const gatePath=join(packagePath,'scripts','playwright-gate.mjs');
    const falseReceipt=join(root,'browser-negative');
    configOverrides={gates:{[cwd]:[{name:'Behavior check',argv:[process.execPath,'-e','process.exit(0)']}]}};
    await saveConfig();
    client=launch();
    await client.prompt('/dev --auto --task=ui Exercise browser interaction gate',/已暂停/);
    await client.prompt('/dev-state --audit',/缺少需求指定的唯一浏览器/);
    await client.close();
    // The browser test is the only gate that matters for this requirement. Configure
    // a true failing fixture on each round, providing a fresh report directory.
    for(const [route,out] of [['/broken',falseReceipt],['/',join(root,'browser-positive')]]){
      // A trusted fixture entry creates a fresh evidence directory for each retry.
      const wrapper=join(root,'approved-browser.mjs');
      await writeFile(wrapper,`import {spawnSync} from 'node:child_process';import {randomUUID} from 'node:crypto';
        import {mkdirSync} from 'node:fs';mkdirSync(${JSON.stringify(out)},{recursive:true});
        const r=spawnSync(process.execPath,[${JSON.stringify(gatePath)},${JSON.stringify(chrome)},${JSON.stringify(route)},
        ${JSON.stringify(out)}+'/'+randomUUID()],{stdio:'inherit'});process.exit(r.status??1);`);
      configOverrides={gates:{[cwd]:[{name:'Browser behavior',argv:[process.execPath,wrapper]}]}};
      await saveConfig();
      client=launch();
      if(route==='/broken') await client.prompt('/dev-resume',/blocked/);
      else await client.prompt('/dev --auto --task=ui Exercise browser interaction gate',/accepted/);
      const auditText=await client.prompt('/dev-state --audit',route==='/'?/"accepted": true/:/"exitCode": 1/);
      const audit=JSON.parse(auditText.slice(auditText.indexOf('\n{')+1)), run=audit.runs.at(-1);
      assert.equal(run.rows[0].exitCode,route==='/'?0:1);
      console.log('Formal browser task '+JSON.stringify({route,taskId:run.taskId,commit:run.commit,
        diffHash:run.diffHash,round:run.verificationRound,gate:run.rows[0],accepted:audit.metrics.accepted}));
      if(route==='/broken') await client.prompt('/dev-abandon',/abandoned/);
      await client.close();
      const [dir]=await readdir(out);
      const receipt=JSON.parse(await readFile(join(out,dir,'receipt.json'),'utf8'));
      assert.equal(receipt.ok,route==='/');
      assert.equal(receipt.counts[route==='/'?'expected':'unexpected'],1);
      console.log('Formal browser gate '+JSON.stringify(receipt));
    }
  }
  if (!process.env.PI_DEV_TEST_BROWSER_ONLY) {
  console.log('RPC regression PASS: wrapped npm gate fingerprint and refusal, combined briefing, and proposed high-risk write blocked until a security gate is configured.');
  console.log('Ponytail fixture A/B ' + JSON.stringify(metrics));
  console.log(`Pi ${version} RPC PASS: manual task ${id}; real gate failure/restart; three isolated Worktree writers/integration; failover and Arena complete reads; approved fixture Vault; Auto failure→repair→reverification→review→local candidate→accepted; configured Guided decline→restart→reuse artifact→accepted; high-risk eco/single requires security gate and independent reviewer; Manual budget-overrun BLOCK supersedes PASS; opaque Manual Bash can be denied and allowed; project symlink writes persist risk across restart. Deterministic local Provider.`);
  }
} finally {
  if (processHandle && processHandle.exitCode === null) {
    const exited = once(processHandle, 'exit');
    processHandle.kill('SIGKILL');
    await exited;
  }
  await rm(root, { recursive: true, force: true });
}
