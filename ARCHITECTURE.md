# Pi Dev Workflow 1.9.1 技术架构

## 1.9.1 本轮说明

`nodeScriptRuntime` 位于现有task-process模块，区分编译Bun/Pi与原生Node。运行时探测使用既有runTaskProcess，保留停止未确认；评测、状态机、权限与Provider批准机制不另起实现。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

Auto 和 Guided 由 orchestrator.mjs 驱动 engine.mjs 的持久状态机。autopilot-runtime.mjs 负责 SDK 调用、模型约束、授权、门禁和 Worktree 集成。Manual 复用 Git、门禁与审查证据。Advisor 使用单独的会话统计。

| 模块 | 状态与边界 |
| --- | --- |
| core.mjs、engineering-policy.mjs | 参数、模型能力、Provider 白名单、Thinking、Ponytail 与项目风险。Model Registry 由 Pi 提供。 |
| reviewer.mjs、swarm.mjs、revision.mjs | 受限工具、实际请求计量、可取消执行、Git Worktree、版本与门禁证据。文本匹配和行为验证各自留证。 |
| skill-registry.mjs | 导入固定 Git 内容，校验文件与许可证哈希，管理项目/用户范围、指针、互斥和停用。 |
| learning.mjs、experience.mjs | Vault 审批和摘录、候选原文与索引、历史一致性、反例失效及待确认模型草稿。 |
| evaluation.mjs、evaluation/scenarios.mjs | 根据任务状态计算指标，按运行及任务身份去重，从验收证据重算首次通过，核对目标变量的配置与实际执行差异。 |
| scripts/evaluate.mjs | 临时 HOME、Pi agent 目录和 Git Worktree 运行真实 Pi RPC。固定行为门禁在 Worker 的写入范围外。 |
| scripts/test-projects.mjs | 为三个技术栈建立独立 Git 基线及对照 Worktree，实际执行基线和目标门禁。 |

每个项目沿用原状态目录和规范路径散列。评测结果按 evaluations/运行ID.json 原子落盘，保留未结束、暂停与预算不足的样本。工作流时钟与端到端墙钟时间分别记录。

候选目录的 evals/latest.json 保存历史一致性。evals/execution.json 保存同基线的启用和禁用组以及新反例，并分别记录执行可运行性、对照可比性及收益状态。历史证据一致、实际门禁及审查通过、注入与归因可核对时，操作者才能批准试用或启用。可比对照可进入 active，不可比对照只能进入 experimental，二者都不自动宣称收益。优化命令只改当前项目候选 Skill 的启用状态。版本、来源、评测、批准与撤销事件留档。现有核心权限、认证、预算上限、保护分支和正式路由配置由操作者维护。

浏览器沿现有 requirements 与 gates 关联；正式 E2E 仍由现有门禁执行器启动获准进程。Herdr 向原生 Pi 会话提供可选的只读观察端，SDK Worker 与验收状态保留在 Workflow。

## 1.7.0 项目浏览器候选

`regression.mjs` 在现有项目锁内保存版本化测试声明、运行收据引用、隔离浏览器正反例、批准与停用记录。`/learn regression` 负责提名和评测，`/dev-optimize` 负责策略变更，`/ship --regression` 在人工确认后复查当前 Git 提交。补充结果独立于状态机的正式验收证据。

## 1.7.1 评测与门禁接线

随包浏览器执行器输出实际步骤、定位和断言。项目评测将该证明绑定到任务、仓库路径哈希、Git 版本、合同和实际退出码。经验发现按已验收任务去重，行为冲突可以来自验收后的独立重跑。缺少返工数据影响首次通过统计，验收复核继续以门禁和审查证据为准。

`/dev` 为相关任务提示有效候选。明确选择后，任务保存带版本的完整候选门禁命令，使用已有门禁脉络审批、执行和验收。执行前后校验候选与依赖。候选失效时正式门禁条目继续保留。

## 按项目和工作项分配专项能力

`core.mjs` 根据项目配置、文件及任务信号提供能力偏好，显式关闭优先。现有 Skill Registry 在读取前按职责过滤，Swarm 使用已批准的写入和创建路径，Reviewer 使用实际差异。实现 Agent 需另行批准页面和模型后方可使用 Playwright CLI。项目能力偏好与实际运行证据分别记录。

`browser-exploration.mjs` 提供独立的本地服务和 CLI 会话。`regression.mjs` 负责正式的版本绑定断言与候选复用。`engine.mjs` 继续检查必要门禁，Manual 在独立审查后使用同一验收收据格式。

`observer.mjs` 汇集获准项目持久状态和 Herdr 快照。Worker 生命周期源于现有 Worktree 执行器。工程审批和状态变更继续由 Pi 工作流处理。

## 1.9.0 评测和动态浏览器

`real-evaluation.mjs` 使用当前 Pi 会话的原生 Model Registry，在临时 Git 副本运行普通 SDK Agent 与现有 `runAutopilot`。两组共享固定行为门禁和同一模型合同。专用评测范围不注入项目级线索、技能或知识。测量类型、行为验收与工作流验收各自留证。

`browser-server.mjs` 在工作流已批准的项目和版本内启动动态服务，并用监听地址、进程组和实际就绪响应确认身份。浏览器操作继续使用现有 Playwright CLI 适配器，正式门禁通过原验证阶段执行。静态 HTML 的服务、回执和候选协议继续兼容。
