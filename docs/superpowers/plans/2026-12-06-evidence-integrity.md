# Pi Dev Workflow 1.5.2 证据完整性实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 修复 N09–N12，使重复任务、首次通过、对照变量和候选执行收益都由原始证据决定。

**架构：** 复用 `evaluation.mjs` 的记录规范化与比较入口，复用 `experience.mjs` 的执行收据和状态转换。新增字段保持向后兼容，旧记录证据不足时降级为 `unknown` 或 `incomparable`，不改写原始 JSON。

**技术栈：** Node.js 22.19+、Node 内置测试、现有 Pi 1.8.0 RPC、确定性 Provider、临时 Git 项目。

---

## 文件结构

- 修改 `extensions/evaluation.mjs`：重算首次通过、任务身份去重、目标变量及执行差异。
- 修改 `extensions/experience.mjs`：分离候选可运行性、对照有效性和收益状态。
- 修改 `scripts/evaluate.mjs`：在证据投影中保存真实返工数据。
- 修改 `tests/evaluation.test.mjs`：N09–N11 与旧记录兼容反例。
- 修改 `tests/experience.test.mjs` 或现有候选集成测试：N12 激活边界。
- 修改 `scripts/test-pi-rpc.mjs`：真实 RPC 的候选试用与失效回归。
- 修改 `package.json` 和交付文档：1.5.2 版本、证据、限制和回退说明。

### 任务 1：任务身份与首次通过

**文件：**
- 修改：`extensions/evaluation.mjs`
- 修改：`scripts/evaluate.mjs`
- 测试：`tests/evaluation.test.mjs`

- [ ] **步骤 1：编写失败测试**

```js
const [result] = compareEvaluations([firstRun, replayedRun], [otherTask]);
assert.equal(result.arms[0].total, 2);
assert.equal(result.arms[0].unique, 1);
assert.ok(result.issues.includes('duplicate-task-id'));

const normalized = normalizeRun({ ...acceptedReworkRun,
  metrics: { ...acceptedReworkRun.metrics, firstPass: true } });
assert.equal(normalized.metrics.firstPass, 'invalid');
assert.ok(normalized.integrityIssues.includes('contradictory-first-pass'));
```

矛盾声明的整个运行记录为 `invalid`，因此不进入有效样本。只有未伪造且证据完整的返工记录重算为 `false`。

- [ ] **步骤 2：运行测试验证失败**

运行：`node --test tests/evaluation.test.mjs`

预期：新断言失败，重复任务被计数，伪造 `firstPass: true` 被保留。

- [ ] **步骤 3：编写最少实现代码**

```js
function evidenceFirstPass(row, accepted) {
  if (accepted !== true) return accepted === false ? false : accepted;
  const round = row.taskEvidence?.acceptance?.verificationRound;
  const rework = row.taskEvidence?.rework;
  if (Number.isSafeInteger(rework) && rework >= 0) return rework === 0;
  if (Number.isSafeInteger(round) && round >= 1) return round === 1;
  return unknown;
}
```

比较阶段按有效 `taskId` 建立跨组计数。缺失身份的损坏记录继续使用 `invalid-run-id`，不凭空分配任务身份。`acceptanceProjection` 增加 `rework: task.rework`。

- [ ] **步骤 4：运行测试验证通过**

运行：`node --test tests/evaluation.test.mjs`

预期：全部通过。再运行 `npm test`，确认既有 300 项无回归。

- [ ] **步骤 5：记录变更基线**

运行：`shasum -a 256 extensions/evaluation.mjs scripts/evaluate.mjs tests/evaluation.test.mjs`

### 任务 2：目标变量真实差异

**文件：**
- 修改：`extensions/evaluation.mjs`
- 测试：`tests/evaluation.test.mjs`

- [ ] **步骤 1：编写失败测试**

```js
const sameSkill = compareEvaluations([skillOff], [{ ...otherArm,
  experiment: { ...otherArm.experiment, skill: 'off' } }])[0];
assert.equal(sameSkill.comparison, 'incomparable');
assert.ok(sameSkill.issues.includes('unchanged-target:skill'));

const claimedSwarm = { ...swarmRun, execution: 'single', workerJobs: [] };
assert.ok(compareEvaluations([singleRun], [claimedSwarm])[0].issues
  .includes('unobserved-target:schedule'));
```

- [ ] **步骤 2：运行测试验证失败**

运行：`node --test tests/evaluation.test.mjs`

预期：相同目标配置及无 Worker 的 Swarm 仍被标记为 comparable。

- [ ] **步骤 3：编写最少实现代码**

```js
for (const field of targets ?? []) {
  if (arms.some(rows => rows.some(row =>
    !isDeepStrictEqual(row.experiment?.[field], rows[0].experiment?.[field])))) {
    issues.add('unstable-arm:' + field);
  }
  if (arms.every(rows => isDeepStrictEqual(
    rows[0]?.experiment?.[field], arms[0][0]?.experiment?.[field]))) {
    issues.add('unchanged-target:' + field);
  }
}
```

对 `schedule` 检查实际 `execution` 与 `workerJobs`，对 `skill` 和 `knowledge` 检查相应记录。仅检查声明需要证明的臂，普通 `harness` 对照继续使用行为门禁边界。

- [ ] **步骤 4：运行测试验证通过**

运行：`node --test tests/evaluation.test.mjs && npm test`

预期：全部通过，无可比性旧测试被绕过。

- [ ] **步骤 5：记录变更基线**

运行：`shasum -a 256 extensions/evaluation.mjs tests/evaluation.test.mjs`

### 任务 3：候选试用与收益分离

**文件：**
- 修改：`extensions/experience.mjs`
- 测试：`tests/experience.test.mjs`
- 集成：`scripts/test-pi-rpc.mjs`

- [ ] **步骤 1：编写失败测试**

```js
assert.equal(evaluation.ok, true);
assert.equal(evaluation.comparison.status, 'incomparable');
assert.equal(evaluation.benefit, 'unproven');
const activated = await transitionArtifact(directory, id, 'activate', {
  confirm: async () => true
});
assert.equal(activated.status, 'experimental');
assert.equal(activated.executionEvaluation.benefit, 'unproven');
```

另加反例，确认 `experimental` 可以加载、撤销和失效，但不会生成 `benefit: verified`。

- [ ] **步骤 2：运行测试验证失败**

运行：现有候选执行测试文件及对应 RPC 用例。

预期：不可比执行记录激活后仍返回 `active`，且没有独立收益字段。

- [ ] **步骤 3：编写最少实现代码**

```js
const comparable = differences.length === 0;
const evaluation = {
  ok: true,
  comparison: { status: comparable ? 'comparable' : 'incomparable', differences },
  benefit: comparable ? 'measured' : 'unproven'
};
```

`activate` 根据当前重新核验的收据选择 `active` 或 `experimental`。`activeArtifacts`、`skillOptimization` 和撤销逻辑接受 `experimental`，但报告明确显示试用和收益未证明。旧 `legacy-active` 规则不变。

- [ ] **步骤 4：运行测试验证通过**

运行：`npm test` 和真实 `scripts/test-pi-rpc.mjs`。

预期：候选可运行性与收益分离，真实 RPC 中激活、注入、撤销和失效均符合状态合同。

- [ ] **步骤 5：记录变更基线**

运行：`shasum -a 256 extensions/experience.mjs scripts/test-pi-rpc.mjs`

### 任务 4：固定评测、文档与发布包

**文件：**
- 修改：`package.json`
- 修改：`CHANGELOG.md`、`INSTALL.md`、`LIMITATIONS.md`、`EVALUATION.md`、`VALIDATION.md`
- 创建：外部中文交付文档、原始日志、SHA256SUMS 和 `pi-dev-workflow-1.5.2.zip`

- [ ] **步骤 1：更新版本和证据说明**

版本改为 `1.5.2`。文档记录 N09–N12 修复、试用语义、旧记录降级规则、实际命令和已知未验收项。

- [ ] **步骤 2：执行完整验证**

运行：`npm test`、真实 Pi RPC、固定评测、隔离安装更新回退卸载及 doctor。

预期：所有执行命令保留退出码和原始日志。外部模型与用户项目保持未验收。

- [ ] **步骤 3：从最终 ZIP 复验**

解压最终 ZIP 到新目录，再运行 `npm test` 和关键集成测试，核对包内外文档逐字节一致。

- [ ] **步骤 4：生成发布校验**

运行：`shasum -a 256 outputs/pi-dev-workflow-1.5.2.zip`

交付包、部署手册、变更日志、架构说明、评测说明、验收报告、原始数据、已知限制、回退说明和校验清单。
