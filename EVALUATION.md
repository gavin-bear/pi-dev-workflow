# Pi Dev Workflow 1.9.1 评测

## 1.9.1 本轮说明

单文件版 `/eval run` 现在以通过验证的真实Node启动既有脚本，原生Node沿用原可执行文件。支持绝对路径PI_DEV_WORKFLOW_NODE；运行时不可验证、过旧或为Pi/Bun则拒绝；探测超时复用既有受管进程清理。完整官方单文件离线RPC已通过，未发外部模型请求。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

在信任的项目中用 /eval list 查看套件。先后运行 /eval run pair-single、/eval run pair-swarm、/eval compare pair-single pair-swarm。Pi 路径不在 PATH 时，设 PI_DEV_WORKFLOW_PI 为绝对路径。也可在解压目录直接运行。

~~~sh
node scripts/evaluate.mjs /绝对/pi matrix /绝对/结果目录
node scripts/test-evaluation.mjs /绝对/pi /绝对/结果目录
node scripts/evaluate.mjs /绝对/pi debug-skill-on /绝对/结果目录 /绝对/Superpowers检出
~~~

| 用例 | 固定目标 |
| --- | --- |
| copy | 按钮文案从 Submit 到 Continue。 |
| feature | 购物车累加金额和空输入。 |
| debug | 修复 slug 空白边界，先复现真实门禁失败。 |
| cross | 跨折扣与 checkout 模块修改。 |
| pair | 两个独立模块，比较 Single 和 Swarm。 |
| access | 只有 editor 允许编辑，配置安全门禁。 |
| frontend | 纯函数层检查有效值和空值的表单结果。 |
| knowledge | 审批临时 Vault 正文、检索重试限制并运行门禁。 |

固定组包括 feature-plain / feature-workflow、debug-ponytail-on / debug-ponytail-off、debug-skill-on / debug-skill-off、pair-single / pair-swarm、pair-role-default / pair-role-split、knowledge-on / knowledge-off。另有 budget-stop。候选 Skill 的启用、停用和不适用反例由完整 RPC 脚本验证。

实际指标来自任务状态、预算账本、工具记录和 Git diff。unrelatedChanges 按固定文件范围计算；范围内无关修改仍需审查。Plain Pi 组仅比较行为门禁，工作流 accepted 为 unknown。缺失的 Token、费用及用量不填零。超时、中断、环境错误和暂停的样本保留。测量类别、运行时版本、任务、Git 基线及验收合同不同的组不能直接比较。至少重复运行数轮才可讨论稳定性。确定性用量不用于推断真实外部模型收益。

## 真实项目离线对照

准备一个可信本地 Git 仓库，以及你核对过的项目测试命令和参考修改。指定完整的提交哈希，运行器从该提交创建临时 Git Worktree，让普通 Pi 和 Workflow 各自使用同一份明确的文件范围、参考修改和项目门禁。每组默认独立运行两次，可指定 1–5 次。运行器使用临时 Pi 配置和本地确定性 Provider。保留完整运行记录以区分门禁失败、中断、无法运行和未验收。

~~~sh
node scripts/evaluate.mjs /绝对/pi project-baseline /绝对/证据 /绝对/仓库 /绝对/合同.json
node scripts/evaluate.mjs /绝对/pi project-plain /绝对/证据 /绝对/仓库 /绝对/合同.json 2
node scripts/evaluate.mjs /绝对/pi project-workflow /绝对/证据 /绝对/仓库 /绝对/合同.json 2
node scripts/evaluate.mjs --compare-project /绝对/证据
~~~

合同字段如下。

~~~json
{
  "id": "example",
  "baseline": "填写已提交的完整 Git 哈希",
  "objective": "变更目标和必须保持的行为",
  "files": ["src/app.js"],
  "gates": [{"name": "Project E2E", "argv": ["/绝对/node", "/绝对/可信门禁脚本.mjs"]}],
  "browserGate": "Project E2E",
  "gateInputs": ["/绝对/可信门禁脚本.mjs", "/绝对/工具版本锁.json"],
  "reference": [{"path":"src/app.js","from":"唯一原文","to":"预期替换内容"}]
}
~~~

`browserGate` 可省略。设置后，该名称需与 `gates` 中的一项匹配，Workflow 将该项记入 UI 需求。测试应断言实际行为并以非零代码报告失败。运行器验证外部可执行文件和 `gateInputs` 的内容。项目内测试应由 Git 基线锁定，文件写入范围应排除门禁、测试配置及依赖锁，测试依赖应在运行前备妥。门禁以本机权限运行并可访问网络，仅使用你信任的仓库和命令。需要离线时请准备离线测试命令。只读取已提交基线。含项目内 `.pi` 资源的提交需先准备不包含该目录的批准基线。清理临时工作树后保留 JSON 证据。公开或转交记录之前请核对路径、任务契约及审查内容是否可以分享。

普通 Pi 与 Workflow 用同一套独立门禁对照，Workflow 还需通过自身门禁与独立审查才能获得 `accepted`。确定性 Provider 执行事先定义的参考修改。记录可证明运行和门禁接线，真实模型质量、费用和收益须另行实测。外部实测需单独批准数据、Provider、模型及费用上限。

### 浏览器复跑示例

公开仓库使用 [Playwright Cart](https://github.com/radekBednarik/playwright-cart/tree/256d7799cd7be04d6ec7aefd0f608c9bc692e855) 的固定提交 `256d7799cd7be04d6ec7aefd0f608c9bc692e855`，MIT。项目测试目录为 `packages/e2e/tests`。在 `evaluation/browser` 用 `npm ci --ignore-scripts` 安装锁定工具，并提供本机 Chrome/Chromium。合同将 `gates[0].argv` 设为 Node、包内 `evaluation/browser/project-todo-gate.mjs` 和浏览器的绝对路径。将该脚本、同目录的 `project-todo.config.mjs`、`package-lock.json` 和浏览器加入 `gateInputs`。文件范围选择 `packages/e2e/demo-app/index.html`。参考修改把 `data-testid="todo-input" type="text"` 改为 `data-testid="todo-input" aria-label="Todo item" type="text"`。门禁对该工作树的 loopback 页面运行上游 accessibility 和 todo 测试。

## Java、TypeScript 和 Python 小型项目

| 项目 | 基线与目标 | 测试 |
| --- | --- | --- |
| evaluation/projects/spring | Spring Boot 3.2.4，GET /caption 默认值。目标为去除边缘空白并保留 APIReady 大小写。 | Java 17+，mvn test；PI_EVAL_TARGET=1 加入目标断言。 |
| evaluation/projects/react | React 19.2.3 的 TypeScript Caption。保留转义和 status 语义，空白给默认文案。 | npm ci --ignore-scripts 后 npm test；PI_EVAL_TARGET=1 加入目标断言。 |
| evaluation/projects/python | stdin 到 UTF-8 JSON 清单。目标为标签去重并保留顺序和大小写。 | python3 -m unittest -v；PI_EVAL_TARGET=1 加入目标断言。 |

~~~sh
node scripts/test-projects.mjs /绝对/mvn /绝对/npm /绝对/python3
~~~

脚本建立每个项目的两个 Worktree，复核基线通过、未实现目标失败以及参考补丁通过。依赖放在临时目录，从 Maven Central 和 npm registry 获取。参考补丁是确定性输入，无模型参与。

真实外部试用需先确认模型、允许发送的数据和费用，在同一 Git 基线复现实验条件。可用既有工作流与 /dev-state --report 导出实际任务证据。固定运行器没有外部 Provider 入口。分别保管外部实测与夹具证据。

记录读取时按文件名核对 UUID，分别展示 runner、Workflow 终态和可核验证据。`runId` 标识一次结果文件，`taskId` 标识实际任务。任一身份在同组或跨组重复时，记录仍显示在 outcomes，但不增加独立样本。真正独立的任务即使产生相同代码也可分别计数。

`firstPass` 不信任结果 JSON 中的派生声明。读取器依据当前验收的 `verificationRound` 及实际 `rework` 重算。返工后为 `false`，矛盾声明为 `invalid`，缺少可核验证据时为 `unknown`。旧记录可用有效验收轮次重算，不能仅恢复其旧派生字段。

缺失真实证据、重复身份、未声明差异或运行配置未知时，不产生有效严格比较样本。允许变化的实验维度由固定套件对预先声明。目标变量必须组内稳定且组间不同，并具备实际执行证据。Swarm 需要至少两个真实 Worker 工作项，Skill 和知识需要相应注入记录，模型路由使用实际调用记录，Ponytail 使用各调用的角色级别。仅修改实验标签、两组值相同或声称 Swarm 但实际执行为 Single 都会标为 `incomparable`。

候选 Skill 的 `execution.ok` 只表示三组独立试验可核验。`comparison.status` 表示对照是否可比，`benefit` 表示收益结论。不可比记录为 `unproven`，即使可比也先记为 `not-established`，需要真实效果和足够样本才能讨论收益。不可比候选经人工确认只能进入 `experimental`，保留加载前复核、撤销和失效机制。

## 1.7.1 浏览器候选及原始证据

专项使用公开 Playwright Cart 的固定 Git 基线，生成三个 Workflow、两个 Plain Pi、一个原始基线及一个预期负例的原始记录。它会创建新输出目录与隔离 Git 检出。

```zsh
node scripts/test-regression.mjs /路径/pi /路径/playwright-cart \
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" /路径/新专项目录
```

`firstVerificationPass` 描述首次正式门禁。`firstPass` 还须证明完整任务没有返工。旧记录缺少返工字段时保留 `unknown`，验收和可核实的首次门禁照常记录。矛盾统计字段记入 `metricIssues`，原始 JSON 保持原样。

只有调用随包 `scripts/browser-behavior.mjs` 的指定门禁会记录该类型的浏览器操作证明。合同参数包括程序、Chrome、项目相对 HTML 路径和准确名称。`negativeReference` 与 `project-negative` 用于合同预先定义的负例。普通项目门禁继续用于正式验收。

解压验收包后，用 `node scripts/evaluate.mjs --compare-project /验收包/browser/project-runs` 重算对照。原始合同、每次运行 JSON、门禁输出和正式审查收据均在独立验收包。只为可信公开数据或明确批准的数据设置 `PI_DEV_EVAL_RAW=1`。完整 RPC、截图及 Trace 可能保存页面内容和代码片段，分享前须核对。

外部模型实测需要明确批准 Provider、Model ID、角色、可发送文件和数据、单次及总预算。固定 Git 基线、验收条件和行为门禁后，Plain Pi 与 Workflow 使用相同任务说明独立执行，保留失败、暂停和中断。外部模型不使用确定性夹具的参考修改。

## 1.9.0 真实模型对照

先在可信 Git 项目的 Pi 会话查看 `/models-health`。将允许的 Provider 加入工作流的 `allowProviders`，再准备 JSON 合同。

```json
{
  "id": "caption-change",
  "baseline": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "objective": "Update the button caption to Save Preferences",
  "files": ["src/Caption.jsx"],
  "gates": [{"name": "Behavior", "argv": ["/absolute/path/to/node", "tests/caption.mjs"]}],
  "gateInputs": [],
  "model": "provider/model-id",
  "thinking": "off",
  "budget": {"usdPerArm": 5, "requestsPerArm": 12, "durationMsPerArm": 240000}
}
```

`node scripts/evaluate.mjs --real-model /absolute/contract.json` 离线校验合同。`/eval real-model /absolute/contract.json` 在 Pi 内复核实际模型、发送范围和费用。逐次批准后才使用原生认证发起请求。每组在独立的同基线 Git 副本运行，共用正式行为门禁。第一组是带精确文件工具的普通 Pi SDK Agent，第二组是现有 Single Workflow。合同拒绝参考答案字段、显式门禁文件、常见测试和依赖配置进入模型的写入范围。费用在每组最大请求数下保守预留，缺失成本保留 `unknown`。

`/eval report` 查看原始样本摘要，`/eval compare real-model-plain real-model-workflow` 对照。离线复核可用 `node scripts/evaluate.mjs --compare-real-model /absolute/evaluations`。普通组行为通过与 Workflow accepted 独立计量。运行默认记录统计与脱敏诊断，模型原始提示、响应与认证数据不作为评测日志。真实模型请求仍需获得实际许可。公开项目的确定性回放保持原命令和独立测量类型。
