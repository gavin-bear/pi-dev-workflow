# Pi Dev Workflow 1.9.1 部署与使用手册

## 1.9.1 本轮说明

官方Pi单文件可继续使用原入口。隔离 `/eval run` 脚本需要Node.js>=22.19：默认从PATH发现并验证；可设置 `PI_DEV_WORKFLOW_NODE=/绝对路径/node`。此项只为脚本评测选择运行时，不重装Pi或迁移认证；没有或无效Node会明确报错。已从官方macOS单文件实际完成完整离线RPC。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

macOS · 2026-12-07

这版将 `/dev` 接入持久状态机。开发结果只有在指定 Git 版本通过门禁、审查和经验处置后才能进入 `accepted`。独立执行模式使用 Pi 自身的 Agent SDK。原 1.0 的 `streamSimple` 文字调用在界面和记录中称为 **Advisor**。

Autopilot：`/dev` 默认 **Auto**，在授权范围内自动推进；`--guided` 保留需求与计划确认，`--manual` 保留下方逐阶段 JSON 流程。显式的 `defaultRunMode` 和已创建任务的运行方式不变。Single 将修改留在工作区。自动工作树计划覆盖隔离提交及集成门禁，分支更新方式依据集成策略。变更与限制见 [CHANGELOG.md](CHANGELOG.md) 和 [LIMITATIONS.md](LIMITATIONS.md)。

## 部署、更新与回退

- 在终端核对 `pi --version`、`node --version`、`git --version`。测试基线为官方 **Pi 1.8.0 / macOS arm64**、Node 24.13.0、Apple Git 2.50.1。其它 Pi 版本先临时加载再决定是否部署。 [Pi 1.8.0 官方发布](https://github.com/earendil-works/pi/releases/tag/v1.8.0)
- 解压 ZIP，保留固定绝对目录。先在可信 Git 项目根目录临时试用，工作区须有初始提交。下方临时加载沿用 Pi 自身的会话模型。测试命令只查看配置与路由。 [Pi CLI](https://docs.pi.dev/latest/cli)
- 脚本使用 Pi 官方本地包命令。工作流配置存放在 `~/.config/pi-dev-workflow/config.json`，可通过 `PI_DEV_WORKFLOW_CONFIG` 覆盖。它与 Pi 的模型和认证文件分开。 [Pi 包管理](https://docs.pi.dev/latest/packages)

```zsh
# 在可信的项目根目录执行，先改成真实解压路径
PI_DEV_PKG="/你的/解压目录/pi-dev-workflow"
pi --offline --no-extensions --no-skills --no-context-files \
  -e "$PI_DEV_PKG/extensions/index.ts" --skill "$PI_DEV_PKG/skills"

# 进入 Pi 后，执行
# /workflow-doctor
# /dev --dry-run 修复页面取消操作回归
```

| 操作 | 终端命令 |
| --- | --- |
| 用户范围安装 | `sh "$PI_DEV_PKG/scripts/deploy.sh" install` |
| 项目范围安装 | 从项目根目录运行 `sh "$PI_DEV_PKG/scripts/deploy.sh" --local install` |
| 健康检查 | `sh "$PI_DEV_PKG/scripts/deploy.sh" doctor`，然后在 Pi 中执行 `/workflow-doctor` |
| 更新 | 从新包脚本运行 `sh "/新包/scripts/deploy.sh" update "/旧包"` |
| 回退 | 从要恢复的包运行 `sh "/目标旧包/scripts/deploy.sh" rollback "/当前包"`。回到 1.0 时，用 `pi remove "/当前包"` 和 `pi install "/1.0包"` |
| 卸载 | 从当前包运行 `sh "$PI_DEV_PKG/scripts/deploy.sh" uninstall` |

更新、回退和卸载沿用原安装范围。项目级操作在动作前加 `--local`。Pi 提示项目未信任时，先检查项目配置和扩展，再用 `--local --approve` 明确授权这次操作。更新先移除旧声明，注册新包失败时脚本尝试恢复旧声明。用 `pi list` 核对结果后重启 Pi。独立配置、任务状态、工作树、Pi 会话和 Vault 笔记保留为用户数据。若需显式指定 Pi 二进制，设 `PI_DEV_WORKFLOW_PI` 为其绝对路径。 [Pi 包更新和卸载](https://docs.pi.dev/latest/packages)

## 从 1.8.0 升级与回退

先结束使用必要浏览器门禁的旧任务，保留 1.8.0 解压目录。将 1.9.0 解压到新目录，用新包的 `scripts/deploy.sh update /旧包目录` 更新。需要回退时，用 1.8.0 包的 `scripts/deploy.sh rollback /当前包目录`，随后重启 Pi。继续使用已有 Pi 配置、认证、任务历史与 Vault。

1.7.1 的浏览器收据和审批可供追溯。重新运行旧评测合同以生成新版收据，再重新提名、评测、批准。更换收据目录、门禁名称或 Chrome 路径时也采用同一流程。将新任务显式绑定新候选 ID。

## 项目画像与按需工具

用户配置的 `projects` 用 `pwd -P` 返回的绝对路径作为键。默认画像为 `auto`，也可设为 `backend`、`frontend`、`fullstack`、`cli`、`data`、`automation` 或 `infrastructure`。信息不足时显示 `unknown`。任务路由还参考实际需求、验收合同、变更和 Worker 文件范围。

`browser`、`visual` 和 `herdr` 支持 `auto`、`on` 和 `off`。项目或任务一方明确关闭时，该关闭优先。

```text
/dev --dry-run --profile=backend --browser=off 修复订单接口返回值
/dev --auto --visual=off 修复浏览器表单的回车提交
/dev-observe --projects
```

后端项目使用自身 Maven、Gradle、pytest、Go Test、类型检查或其他已有门禁。Playwright、Agent Browser 与 Herdr 均可选。需要专项能力时参考 [浏览器配置](BROWSER.md) 和 [Herdr 观察](HERDR.md)。自定义浏览器门禁建议标明 `"capability": "browser"`。已纳入验收合同的必要门禁必须通过。全部 Skill ID、上游版本、适用范围和依赖见 [完整 Skill 清单](DEPENDENCIES.md)。

## 可实际试用的最小流程

把包内 `config/config.example.json` 复制到项目之外，按下面示例增加门禁。项目键用 `pwd -P` 获取。请填入项目实际存在、可独立运行的命令。

### 自动与引导模式

```text
/dev 修复取消操作的回归            # 默认 Auto；项目内操作免授权
/dev --guided 修复取消操作的回归   # 另外确认需求与计划
/dev --manual 修复取消操作的回归   # 原逐阶段 JSON 流程
```

新开 `/dev` 时，如果工作区有未提交或未跟踪改动，会先询问是否继续。拒绝会保留原任务和工作区；允许后直接开工，不会自动提交、暂存或清理已有改动。恢复历史任务、自动合并前的干净工作区要求，以及文件写入范围校验不变。

首次自动执行不再为项目内文件弹授权卡片。开发 Agent 仍受精确范围（可用 `autopilot.scopes` 限定，含 `createFiles`）限制，写前必须完整读取原文件；工作区出现范围外变更时直接拒绝。显式 Git、项目外和边界不明命令、新增模型 Provider、资源上限上调仍需确认。Guided 在需求与计划处暂停，拒绝后产物保留，`/dev-resume` 复用。风险只能上升：命中高风险路径或内容规则后，仍需要 security 门禁和独立安全审查。取消未确认的开发调用不会被重放；确认进程已结束后用 `/dev-resume` 恢复。

#### 从需求中指定只读文档

未配置项目 scope 时，Guided / Auto 可以识别命令中明确点名的仓库相对文件或目录，不限扩展名。建议用引号标明路径，尤其是含空格或无扩展名的路径。例如：

```text
/dev 根据「docs/需求总览.md」开发取消流程，按「docs/features」下对应的功能文档读取
```

目录递归发现其中可安全读取的普通文件，不受 Git 跟踪状态或 `.gitignore` 影响，不跟随符号链接，也不纳入受保护路径。初始只读清单最多 80 项，目录里后来添加的文件不自动纳入；Agent 可按精确路径补充读取，校验通过后无需授权。文件内容只发送给当前会话或已批准的 Provider。

计划给出现有文件的改写和新文件的创建清单，合计最多 80 项；通过路径校验后无需另外确认。文档和补充源码不会仅因已读取就变成可写。Guided 仍需确认需求和计划，Auto 不在这两处例行暂停。此流程使用单 Agent 实施。路径找不到时请核对命令；已有显式 scope 或需求未指明文档时沿用原文件范围策略。

#### 大型仓库的文件范围配置

在 `~/.config/pi-dev-workflow/config.json` 中合并以下配置；若设置了 `PI_DEV_WORKFLOW_CONFIG`，则编辑它指向的文件。把项目键替换为 Pi 工作目录的 `pwd -P` 输出，把文件名替换为本次任务实际需要的仓库相对路径。

```json
{
  "autopilot": {
    "scopes": {
      "/Users/you/Projects/app": {
        "files": ["src/cancel.ts", "tests/cancel.test.ts"],
        "createFiles": ["tests/cancel-retry.test.ts"]
      }
    }
  }
}
```

`files` 是现有文件，`createFiles` 是允许创建的文件。不需要创建文件时填 `"createFiles": []`；只授权新文件时填 `"files": []`，因为省略 `files` 仍会使用 Git 跟踪文件。未配置项目 scope 时，默认使用通过安全检查的 Git 跟踪文件。两份清单合计最多 80 项，不接受通配符、越界或受保护路径。超过上限请按功能点拆批，不会自动截取或扩大范围。

新建 Guided / Auto 任务时，范围不合规不会创建任务。修正配置后重新运行原创建命令；若任务已经落盘，修正配置后运行 `/dev-resume`，保留原任务 ID 和阶段，继续原有授权确认流程，不需要用 `/dev-advance` 绕行。Manual 模式不使用这项预检。

### 手工 JSON 流程

在 Pi 中逐步执行。每条 `/dev-advance` 的 JSON 由操作者核对并提交。

```json
{
  "gates": {
    "/Users/you/Projects/app": [
      {"name":"回归测试","argv":["npm","test"]},
      {"name":"项目安全校验","tier":"security","argv":["npm","run","security-check"]}
    ]
  }
}
```

在 Pi 中逐步执行。每条 `/dev-advance` 的 JSON 由操作者核对并提交。

```text
/dev --manual 修复取消操作的回归
/dev-advance {"scope":"调整取消操作","criteria":["取消后恢复原状态"]}
/dev-advance {"design":"复用现有组件的复位函数","rollback":"回滚对应本地提交"}
/dev-advance {"steps":["更新取消操作","运行回归测试"]}
/dev-run
```

审阅工作区修改并创建本地提交，再执行以下命令。强制门禁确认框会显示实际 argv。

```text
/dev-advance {"implementation":"已审核变更并提交到当前分支"}
/dev-agent-review {"files":["src/widget.ts"],"mode":"chain"}
/dev-advance {"reviewer":"实际复核者","evidence":"复核了该提交的取消操作与回归用例","accept":true}
/dev-candidate
/dev-advance {"disposition":"defer","note":"已审阅候选，等待更多适用案例"}
/dev-state --audit
```

`src/widget.ts` 要换成实际允许发送给审查模型的文件。独立审查 Agent 是显式启动项，人工审查也可用于提交审查证据。无 Vault 时，可用 `defer` 完成经验处置。

### 阶段、验收与恢复

| 阶段 | 输入与输出 | 进入下一阶段的条件 |
| --- | --- | --- |
| `requirements` | 自然语言任务 → `scope`、`criteria[]`、可选 `risk:"high"` | 操作者提交有效范围和可验证条件。 |
| `design` | 已批准需求 → `design`、`rollback` | 有实施设计与回滚说明。 |
| `planning` | 已批准设计 → `steps[]` | 有实际执行步骤，可补两条互斥的 `jobs`。 |
| `development` | 已批准计划 → 主 Agent、手工实施或明确批准的 Swarm，产出本地提交 | 提交 `implementation`。主 Agent 每任务最多启动六次。 |
| `verification` | 干净的 Git HEAD、门禁 argv → 任务 ID、Git 提交、退出码、耗时与脱敏失败类型 | 门禁确认后逐项运行。全部成功且前后 Git 状态稳定才进入审查。配置缺失、拒绝执行、工作区未提交时停在本阶段。 |
| `review` | 绑定已验证提交 → 审查者、证据、布尔 `accept` | 人工核对并提交证据。配置 `requireAgentReview:true` 时还须有当前提交的独立 Agent 审查通过记录。真实审查 Agent 如返回 BLOCK，代码直接退回开发。拒绝审查也会退回。 |
| `learning` | 已通过门禁及审查 → 本地候选、`disposition:"record"\|"defer"`、`note` | 明确处置候选，复核提交和门禁签名。选择记录时须确认 Obsidian 写入。 |
| `accepted` | 代码版本、验证记录、审查与经验处置 | 验收终态。此状态针对记录的版本。 |
| `blocked`、`abandoned` | 返工超限或主动结束 | 返工最多两轮，第三次失败阻塞。用 `/dev-abandon` 结束并保留历史后可开新任务。 |

`/dev-state [--audit]` 查看当前阶段与记录。`/dev-resume` 默认恢复当前工作区最新的任务，不依赖原会话；用 `/dev-resume <8 位任务编号>` 可指定历史暂停任务。普通消息「继续」不会恢复工作流。中断于 verification 时，`/dev-advance` 会重新核对并执行门禁，保留中断前已落盘的记录。证据随 Git 提交和门禁配置签名绑定。审查或沉淀时若提交或门禁签名变化，重新返工并验证。高风险词、显式高风险标记、变化路径或增删内容触发的高风险策略同时要求普通门禁与 `tier:"security"`。Manual 主 Agent 在写入高风险路径前仍会记录风险证据。快模式、低成本模式与 Single 都走同一验收路径。

Pi Web 的日常入口是聊天中的 `dev 任务描述` 或 `dev --fast 任务描述`，也兼容 `/dev`。聊天只默认展示阶段与结果；工具、模型和门禁摘要可在原会话说「展开进度」回看。业务问题会具体列出待选事项；直接回答具体选择，单说「继续」不算作答。其他操作仍可说「做到哪了」「刚才为什么停了」「给我验收报告」或「先不做这个了」。

要在 Pi Web 的普通聊天输入框中完成确认，并让所有会话的执行过程默认折叠，请部署 [Pi Web 宿主补丁](patches/pi-web/README.md)。未部署补丁的宿主仍使用原生确认或输入对话框；授权仍必须在发起运行的会话处理。

Guided/Auto 在 Pi Web 点击原生「停止」后，会取消待批准事项、子 Agent、并行 Worker 和受管命令，保留已落盘的检查点和文件改动。受管命令用 POSIX 进程组隔离；Linux 还会清理保留了任务归属标记的独立进程组，受管浏览器另走专用会话关闭。主动脱离进程组并清除环境、或由外部服务代为启动的工作不在通用进程清理覆盖内；项目门禁不应这样启动后台工作。无法确认已知资源停止时，不报告「已暂停」，也不允许继续或替换任务。终端和 RPC 的兼容停止入口仍是 `/dev-pause`。

任务状态放在 `PI_DEV_WORKFLOW_STATE_DIR` 或 `~/.config/pi-dev-workflow/state/`，按规范项目路径分目录。每项目同时有一个当前任务。已结束的任务在下次建任务时归档；已确认暂停的任务可在工作区干净时随新建任务归档，保留原 ID。恢复历史任务需要明确指定编号，不会自动回滚或混用未提交改动。任务状态由文件锁和原子替换保护。断电或强制退出若留下 `.lock`，确认没有相关 Pi 或门禁进程运行后，再移除该项目状态目录下的这一份锁；保留任务 JSON 和工作树。状态目录可由 `/dev-state` 获得。若命令因锁无法显示路径，其子目录名是项目 `pwd -P` 字符串（无尾部换行）的 SHA-256。

## Agent 模式与权限

| 模式 | 执行路径 |
| --- | --- |
| Single | `/dev --single`，由主 Agent 运行开发，操作者可以用人工审查完成验收。 |
| Chain | 开发通过后执行 `/dev-agent-review {"files":[...],"mode":"chain"}`。新的 SDK Agent 独立读取指定文件，与开发上下文隔离。 |
| Arena | 在同一审查命令用 `"mode":"arena"`，串行运行两位独立审查者并共享全局资源上限，侧重正确性与兼容集成。BLOCK 会退回开发，最终通过仍由操作者核对。 |
| Swarm | 进入 development 后，明确将两个可拆分子任务委派给独立工作树。工作树内有受限读取、改写工具。整合和门禁在第三工作树完成，主工作区由操作者应用。 |
| Advisor | `--advisor=chain\|swarm\|arena`，兼容旧 `--team` 参数，须配置 `delegation:true`。仅独立文字建议，主 Agent 负责执行。 |

Manual 的显式 Swarm 需要配置 `allowSwarm:true`。支持 2 到 8 个子任务、互斥的现有已跟踪文件，以及干净的 Git 工作区。工作树创建串行执行，Worker 并行度有上限。每个子任务最多 6 个文件。启动前核对文件、模型和 integration 门禁。在开发中可用 `/dev-swarm` 升级。若批准的规划同时提交了 `jobs` 数组并启用 `allowSwarm`，普通或质量模式下首次 `/dev-run` 会自动选择 Swarm，仍需确认后执行。Single、fast 和 eco 不会自动升级。Swarm 每任务最多启动两次。

```text
/dev-swarm [{"task":"实现组件中的空状态","files":["src/empty.ts"]},{"task":"实现取消逻辑","files":["src/cancel.ts"]}]
```

成功时会给出集成提交与临时工作树目录；基础提交、各 Worker 子提交及集成路径见 `/dev-state --audit`。在主工作区人工核对工作树与提交后，在 Git 中应用 `BASE..INTEGRATED` 这段提交，再运行受管的 `/dev-advance`。工作树发生冲突时会保留现场；可用 `git -C "集成目录" status` 与 `git -C "集成目录" diff --name-only --diff-filter=U` 查看。已完成或放弃时换回主工作区，用 `git worktree remove` 管理这些路径。初版将语义冲突交给操作者，避免未经验证的合并。

独立 Agent 复用 Pi Agent SDK 的上下文、模型流和工具循环。审查只能读取已确认的项目文件，Swarm 工作者只能读写各自明确分配的文件。每个子 Agent 有请求数、超时和单文件限制。Manual 的 `/dev-run` 对可识别的项目内直接 Bash 命令免授权；Git、项目外或边界不明的命令仍需确认。缺少必要确认、租约已变化或状态无法保存时，调用会被拒绝。受管文件写入同时核对输入路径和实际目标，失效或越界链接和检查期间目标变更会被拒绝。命令分类不隔离项目脚本内部的间接操作。高风险证据在写入前持久保存，可用 `/dev-state --audit` 查看。工具拦截运行于 Pi 扩展层。获批的 Bash 和门禁以本地进程权限运行。不要在任务文字、门禁 argv、项目文件或笔记中包含凭据。Provider 侧收到的内容还要遵守项目保密策略。 [Pi SDK](https://docs.pi.dev/latest/sdk) · [pi-subagents 方案评估来源](https://github.com/nicobailon/pi-subagents/tree/v0.90.0)

## 模型配置与预算

`/models-sync [--all] [过滤词]` 展示 Pi 原生注册表。候选取已具认证条件的模型、会话允许范围与可选 Provider 白名单的交集，无须重新填写 Key。保留模式、任务、角色的顺序规则。显式 `/dev --model=provider/id --thinking=low 任务` 固定主模型候选和 Thinking，切换仍需许可。Pi scoped model 的 Thinking 固定值优先。对于审查用 JSON 的 `"model":"provider/id"` 和 `"thinking":"low"`。

`modelTags` 使用完整模型 ID 与自定义能力组，`modelRequirements.roles` 和 `modelRequirements.tasks` 追加过滤条件。Pi 明确声明的 `reasoning`、`image` 可用于过滤；未知属性和模型名不会自动推断能力。Swarm 可按 `worker-N` 设置模型。通用 `worker` 可提供默认偏好，具体角色的能力和其他强制条件继续生效。开启 `agentFailover` 后，审查模型发生 Provider 错误时，可切到已在确认框列出的候选再试一次；只要已有批次返回真实 BLOCK，就保留阻断结论而不再转移。显式固定的模型保持固定。命令 `/models-config` 和 `/models-stats` 保留。 [Pi 模型注册表](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/src/core/model-registry.ts)

Auto/Guided 任务不再按固定模型请求数、工具调用数或编排步数停机，这些次数仍可审计。旧配置 `autopilot.maxModelCalls` 和 `autopilot.maxToolCalls` 可保留，但已不生效。连续重复读取同一未变化区间，或阶段反复返回同一暂停原因/无效产物且输入未变化，会暂停；不同分页或输入更新不算重复。

配置 `autopilot.budgetUsd`（未指定时用 `agentBudgetUsd`）后，每次发送模型请求前按模型标价和上下文上限预留该次费用，回复后按实际用量结算。并行 Worker 共用任务额度。价格或历史费用未知时拒发新请求，未确认停止的请求保留预留。执行超时与人工停止不变。

Manual 独立审查仍按源文件与 diff 页数估算全部批次，各角色与故障转移共享请求、工具和总时长上限，可配置 `agentBudgetUsd`。实际费用未知或累计超额时，停止后续角色和故障转移，本轮不能用于通过验收。已发现的有效 BLOCK 仍保存并触发返工。主会话、Advisor 与 Manual Swarm 的整单费用仍由 Provider 或其他预算系统管理。审查和 Swarm 的模型用量、工具读取范围及子提交可用 `/dev-state --audit` 核对。

## Ponytail 工程策略

Ponytail 默认启用，由本工作流按角色配置 `lite/full/ultra/off`。全局停用设置 `"ponytail":{"enabled":false}`。请参阅 [Ponytail 集成与评测](PONYTAIL.md) 的六个随附 Skill、命令、版本及重复注入说明。

## 完整 Skill 清单与安装

必需且随包提供的是 `dev-feature`、`dev-debug`、`dev-ui`、`dev-review`、`dev-verify`。包内 `config/skill-catalog.json` 登记以下来源。可选项包含仓库、固定 Git 提交、许可证、文件路径、适用阶段和互斥组。Ponytail 六项随包提供。五项自有 Skill 继续提供工作流基础能力。

| 上游 | 登记项及名称 |
| --- | --- |
| Superpowers · MIT | `superpowers-debug` (`systematic-debugging`)、`superpowers-tdd` (`test-driven-development`) |
| Matt Pocock · MIT | `matt-grill` (`grill-with-docs`)、`matt-design` (`codebase-design`) |
| pstack · MIT | `pstack-blast-radius` (`blast-radius`)、`pstack-work-evidence` (`show-me-your-work`) |
| Karpathy 社区整理 · README 声明 MIT | `karpathy-guidelines` |
| Ponytail · MIT（随附） | `ponytail`、`ponytail-review`、`ponytail-audit`、`ponytail-debt`、`ponytail-gain`、`ponytail-help` |
| Addy Osmani · MIT | `addy-context` (`context-engineering`)、`addy-tdd` (`test-driven-development`) |
| Modern Web Guidance · Apache-2.0 | `modern-web` (`modern-web-guidance`) |
| UI UX Pro Max · MIT | `ui-ux` (`ui-ux-pro-max`) |
| Impeccable · Apache-2.0 | `impeccable` |
| Microsoft Playwright CLI · Apache-2.0 | `playwright-cli`（官方 Skill 登记供人工阅读，与 Agent Browser 同组） |
| Agent Browser · Apache-2.0 | `agent-browser` |
| Graphify · Apache-2.0 与 MIT 文件需按组件核查 | `graphify` |
| Obsidian 官方 · MIT | `obsidian-markdown` |

安装管理器默认使用操作者已批准并检出的 Git 仓库，仅导入目录锁定的 Markdown 和许可证。下例中的 Git 网络操作由操作者显式执行。

```bash
git clone --no-checkout https://github.com/obra/superpowers.git "$CHECKOUT"
git -C "$CHECKOUT" checkout --detach 22f0b463e7a5e579904dd6211a520321035526f7
```

```text
/dev-skills preview core
/dev-skills preview frontend
/dev-skills preview context
/dev-skills preview memory
/dev-skills --catalog
/dev-skills install superpowers-debug /绝对/检出目录
/dev-skills list
/dev-skills fix development
/dev-skills update superpowers-debug /绝对/新版固定提交检出目录
/dev-skills rollback superpowers-debug
/dev-skills activate superpowers-debug <完整 revision>
/dev-skills uninstall superpowers-debug
/dev-skills restore superpowers-debug
```

在 `install|update ID` 后加 `--user` 存入用户范围；`list` 同时显示项目、用户、旧绑定和 Pi 可见 Skill 命令。`uninstall ID --user` 等使用同一范围。用户范围需在配置中按项目显式启用，例如 `"userSkills":{"/绝对/项目":["superpowers-debug"]}`。未传 `--user` 的安装归当前项目。更新以新插件包登记的锁为准；同提交重复安装幂等。卸载停用 Skill，保留以前验证过的本地版本供恢复。连续 rollback 沿已安装历史向前移动，restore 恢复停用时的版本，activate 显式选择已安装版本。卸载时会提示仍可加载的其他来源。旧 `skillBindings` 保留。

预览状态区分 `bundled`、`locked` 与 `registered-only`。项目安装、项目允许的用户安装、旧绑定在同一阶段做重名及互斥检查。实测的 Auto/Guided SDK 路径会记录 `Installed`、`Loaded` 和 `Injected`。可通过 `/dev-attribution` 按验收版本登记人工 `Applied` 和 `Verified`。对 Systematic Debugging，程序能额外记录已观察的“失败、受限工具读写、同一门禁通过、独立审查通过”链路。各状态证据可查 `/dev-state --audit`。辅助资料文件仅按锁导入，SDK 不会自动递归读取或执行。 [Pi Skill 加载规则](https://docs.pi.dev/latest/skills)

`extraSkills` 仍支持显式在 Pi 中加载的旧式名称映射，生产项目优先使用固定版本清单。早期清单中的 `brainstorming`、`writing-plans`、`executing-plans`、`using-git-worktrees`、`verification-before-completion`、`requesting-code-review`、`receiving-code-review`、`subagent-driven-development`、`dispatching-parallel-agents`、`finishing-a-development-branch`、`writing-skills`、`grill-me`、`to-spec`、`to-tickets`、`tdd`、`diagnose`、`improve-codebase-architecture`、`handoff`、`ask-matt`、`poteto-mode`、`arena`、`swarm`、`architect`、`interrogate`、`create-verification-skill`、`reflect`、`automate-me`、`unslop`、Obsidian 官方格式与 CLI Skill 仍属上游可选流程。本包未复刻或验证这些宿主专用钩子。

Graphify、RTK 在目录中也有固定来源与版本。自行审阅上游安装说明可选安装，`/dev-skills --tools` 检查 PATH 可见性。Graphify 的参与目录和网络调用由操作者控制；RTK 的 CLI 和 engine 许可不同。Prompt Chat Skill、Code-Constraints-Skill 与原讨论的 Prompt Optimizer 仍需明确上游身份。本包不会自动拉取仓库或执行上游安装器。 [Graphify](https://github.com/Graphify-Labs/graphify) · [RTK 许可证](https://github.com/rtk-ai/rtk#license)

## 工作项验收证据

`{description,path,contains}` 只记录 `text-matched` 及文件摘要。业务行为用 `{description,gate}` 绑定唯一的已配置门禁，在隔离集成版本实际退出 0 后才记录 `verified`。目标工作区门禁及独立审查仍然必需。

## Obsidian 与经验候选

配置 `obsidian.workspace` 为项目绝对路径，`vault` 为本地 Vault，`project` 为小写项目标识。将需批准的 Markdown 放在 `<Vault>/Pi-Dev/<project>/` 根目录。每条审批同时限定分类、任务关键词、笔记正文散列和当前项目。分类支持 `project`、`adr`、`glossary`、`constraint`、`lesson`、`debt`、`experience`、`skill-candidate`、`automation-candidate`。

```text
/learn knowledge approve {"file":"payment-adr.md","kind":"adr","terms":["支付重试"]}
/learn knowledge list
/learn knowledge revoke payment-adr.md
```

自动阶段最多取 4 条相关段落，共 2,200 字节。变更后的笔记需重新批准。笔记只作参考，审计记录来源、版本及摘录散列；旧 `knowledgeTerms` 仍控制仅显示文件名的本地检索。 [Obsidian 本地存储格式](https://obsidian.md/help/data-storage)

`/learn draft` 查看从同一门禁先失败后通过、实际文件与版本、修复阶段、纠正和审查中抽取的草稿。无法核对根因时显示 `null` 和 `unconfirmed`。使用 `/learn evidence` 核对或补充 `rootCause`、`fix`、`conditions` 和可选的 `counterConditions`。重复工具或门禁只产生统计提醒。

至少三个不同 Git 基线、同根因和修复条件的已验收任务，具备不同版本的失败与通过、实际修改和独立审查时，生成项目私有的候选 `SKILL.md`、`metadata.json`、`evidence.json` 及评测记录。用以下命令检查、审批与撤销。

```text
/learn candidates
/learn evaluate <候选 ID>
/learn approve <候选 ID>
/learn artifacts
/learn artifact evaluate <候选 ID>
/learn artifact approve <候选 ID>
/learn artifact activate <候选 ID>
/learn artifact revoke <候选 ID>
```

1.5.x 新候选须先完成下节独立执行评测再激活。通过审批及激活后，匹配的 Auto/Guided 开发阶段会加载确切版本，优先于一般调试 Skill。最新历史给出同场景不同根因时停止复用。候选不进入 Pi 全局 Skill 目录，无脚本及新增权限。人可通过 `/dev-correction` 登记纠正；技术债记录方式见 [Ponytail 手册](PONYTAIL.md)。

### 可选本地 UI 门禁

提供 `scripts/browser-check.mjs`，可显式登记为项目门禁。需要 Agent Browser 0.45.0、同版本的 `skill-data` 和本机 Chrome 或 Firefox，使用独立临时会话和 loopback 限制。门禁要求指定 URL 与标题、按钮 `#check` 的实际点击、`#result` 显示 `Fixture verified`、Console 留下 `fixture-clicked` 且没有错误，以及有效 PNG。项目测试页面需提供对应测试入口。示例命令如下。1.5.1 真实复测通过；推荐的 Playwright Test 门禁、截图和反例见 [浏览器验证](BROWSER.md)。

```bash
node /绝对/插件/scripts/browser-check.mjs /绝对/agent-browser /绝对/Chrome /绝对/skill-data 'http://127.0.0.1:3000/' 'Project ready'
```

## 证据与版本边界

| 层次 | 使用方式 |
| --- | --- |
| 本地自动测试 | `npm test`，使用合成 Provider 元数据、临时 Git 和 Vault。覆盖正常与失败转换、高风险门禁、路径限制、Skill 版本和互斥、Worktree 冲突、经验去重。 |
| 真实 Pi 集成 | `node scripts/test-pi-rpc.mjs /绝对/Pi`。设置 `PI_DEV_TEST_UPSTREAM=/绝对/已检出的Superpowers` 额外验证 Skill 与 Memory。使用真实 Pi 与独立本地模型 fixture，测试开发工具写入、门禁失败、退出后恢复、Swarm 与集成、故障转移、Arena、Vault、受管 Bash 和链接写入确认、超预算 BLOCK，以及终态。 |
| 真实 Pi 包管理 | `node scripts/test-deploy.mjs /绝对/Pi /绝对/已解压的1.5.2/pi-dev-workflow`。隔离 HOME 与 agent 目录，核对安装、更新、回退、卸载、健康检查及合成设置和认证文件。 |
| 人工验收 | 实际 Provider 的费用与限流、真实项目的脚本与 UI、选装 Skill 或 CLI 的真实环境表现、Obsidian 桌面和同步需跑对应项目的验收。 |

Manual 的多 Agent 范围以此手册为准。Swarm 只调度已明确拆分并由操作者确认的互斥工作项。Manual Arena 串行运行两位独立审查者，高风险再追加安全审查者。审查通过后由操作者提交阶段产物。模型重试尚未覆盖主会话或在写入途中的子 Agent。学习候选使用当前任务与已批准的跨任务经验；自动生成可执行工件与完整上游 Skill 适配仍有待扩展。

阶段模型可读取授权文件，并接收任务文本、规划产物、脱敏失败摘要、已批准 Skill 与经验正文；原始门禁输出和运行时证据不外发。Skill 与经验注入均记录内容哈希与使用状态，可用 `/dev-state --audit` 核对。

本机浏览器验收使用 `node scripts/test-browser.mjs /绝对/agent-browser /绝对/Chrome /绝对/skill-data`。可设 `PI_DEV_BROWSER_SCREENSHOT=/绝对/新截图.png` 保存证据。支持用 `PI_DEV_BROWSER_CDP=127.0.0.1:端口` 连接独立且临时的 Chrome 进程，保留 Chrome 安全保护。测试验证按钮结果、Console、截图及失败反例。1.5.0 的历史环境限制及本次成功记录见验收报告。

## 评测与可选学习

使用 /eval list、/eval run SUITE、/eval compare A B 和 /eval report [SUITE] 运行固定评测。真实项目离线回放可以指定现有仓库、完整 Git 提交、文件范围和项目门禁。运行命令与合同见 [评测手册](EVALUATION.md)。

/models-health 读取原生注册表和会话元数据。默认连通性为 not-tested。/models-health --probe PROVIDER/MODEL 须有可信项目、Provider 白名单、agentBudgetUsd 及明确确认。它只发送固定短句。/models-stats 按项目和角色汇总实际状态，保留会话 Advisor 汇总；--session 只显示会话。/dev-state --report 显示目标、交付版本、门禁、审查、模型账本和候选。终端阶段、当前请求与门禁由真实事件驱动。

/learn draft --suggest 仅适用于常规风险的已验收任务。需要明确的 allowProviders 和任务美元预算。确认后，用已核对的 Git 差异和脱敏失败证据发一次限定请求。角色模型偏好用 models.byRole.learning。模型根因与修复草稿保留 unconfirmed；请用 /learn evidence 人工确认。

### 独立候选评测及撤销

先用 /learn evaluate ID、/learn approve ID 评估并批准历史经验，再用 /learn artifact evaluate ID、/learn artifact approve ID 核对候选文件。准备三个新的已验收任务，保留各自任务 ID。

1. 在隔离工作区使用 /dev --auto --trial-skill=ID 目标。确认试验，记录候选在通过门禁的版本上的使用归因。
2. 恢复到相同 Git 基线，使用 /dev --auto --without-skill=ID 目标。两组使用同样的描述、配置、文件授权和门禁。
3. 使用 /dev --auto --trial-skill=ID 不适用目标验证反例。
4. 运行 /learn artifact execution ID {"with":"WITH_TASK_ID","without":"WITHOUT_TASK_ID","negative":"NEGATIVE_TASK_ID"}，确认保存收据。启用组需具备当前版本的实际应用归因。
5. 用 `/dev-optimize preview` 查看来源、版本、对照、收益和状态。用 `/dev-optimize apply ID` 确认启用或试用。对照不可比时确认框明确提示 `experimental` 试用。用 `/dev-optimize rollback ID` 撤销。新的冲突历史会使收据与候选失效。

/dev-skills stats [ID] 展示注册版本、角色、实际归因和验收状态。/dev-skills conflicts 展示互斥或多个加载来源。使用 /dev-skills needs-review ID 或 /dev-skills deprecate ID 停止托管加载并保留版本。用 activate ID REVISION 确认恢复。已有旧绑定和原生 Pi Skill 仍按自身配置加载。

### 项目浏览器回归

适用于单个包含内联代码的可信静态 HTML。测试按可访问名称定位文本框，检查输入前与填入后目标均不存在，再按 Enter，核对恰好新增一条精确匹配的条目。按 [浏览器验证](BROWSER.md) 安装锁定的可选 Playwright 依赖，准备 Chrome 的真实绝对路径。

1. 在项目根目录运行 `/learn regression discover {"evidenceDir":"/绝对路径/收据目录","chrome":"/Chrome/可执行文件"}`。同项目、同合同至少三个不同任务 ID 的有效验收，且执行器实际观察到相同的元素定位、Enter 和新增列表项断言时，生成 `evidence-derived` 候选。项目身份绑定原仓库的真实绝对路径。手工指定时用 `/learn regression propose JSON`，在上述 JSON 中加 `file`、`name`、`gate`、`contract` 和 `baseline`，候选始终标记为 `operator-proposed`。保持收据目录可读。
2. 使用 `/learn regression evaluate ID 正例提交 反例提交`。两个提交须来自同一基线且页面内容不同。正例通过且反例命中行为断言才可进入 `evaluated`。浏览器启动失败或被拦截的请求属于环境问题。实际页面脚本异常单独记录。
3. 用 `/dev-optimize preview` 查看证据，再用 `/dev-optimize apply ID` 审批启用。每个项目启用一项。用 `/ship --regression` 确认复查当前已提交的目标文件。该命令提供补充证据。
4. 任务说明提到候选文件或可访问名称时，`/dev` 会提示已批准候选及其行为、版本和来源。若要把它纳入正式验收，用 `/dev --require-browser=web-ID 任务说明` 并确认。原正式门禁和候选一同执行。失败、撤销、依赖变化或证据缺失均阻止该任务通过对应门禁。即使行为失败使候选停用，任务仍保留此必要门禁。需复评时先结束当前任务，再核对 Git 版本、重新评测并批准。
5. 用 `/dev-optimize rollback ID` 撤销。新冲突收据、原始收据或测试文件损坏、执行器变化及复查失败会停用候选，保留版本和审批历史。

## 1.5.2 评测与候选状态

评测 JSON 区分 `runnerStatus`、`workflowStatus` 和版本绑定的任务验收。比较同时核对运行 ID 与任务 ID。重复、失败、暂停和中断的记录可追溯。首次通过从验收轮次及返工证据重算。配置目标值不同且完成的运行具备实际目标策略证据时，才具备对应的对照资格。缺失证据和冲突声明的处理见 [评测说明](EVALUATION.md)。

候选 Skill 激活前、确认后及每次加载前复核正文、来源、三组任务、版本、门禁和归因。确认单次 `--trial-skill` 后，注入记录标记为 `evaluation-trial`。获准在匹配任务试用的不可比候选标记为 `experimental`，收益为 `unproven`。可比对照允许进入 `active`，收益字段仍需足够的真实数据支持。收据或证据变化时停止加载并记录失效原因。仅关闭候选 Skill 的 `--without-skill` 仍保留独立批准的历史经验。

真实浏览器验证见 [浏览器验证](BROWSER.md)。可选 Herdr 只读观察见 [Herdr](HERDR.md)。当前版本上游锁见 [依赖与版本锁](DEPENDENCIES.md)。
