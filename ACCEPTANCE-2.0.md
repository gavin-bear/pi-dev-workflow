# Pi Dev Workflow 2.0 需求追踪

延续第 15 节的 **44 项**编号。按负责人本轮提供的第 15 节级别恢复：39 项 M；A06、M05、S04、Q06、O02 为 S；没有 O 项。E05 保持 M。E2 为自动化测试，E3 为真实 Pi/SDK/Git 加确定性 Provider，E4 为真实外部工具实测，E5 为用户项目独立业务验收。表中原有证据仍属 1.8.0；1.9.0 历史复跑及原始证据见 [验收记录](VALIDATION.md)。

下表源码路径相对安装包。原始证据见独立验收包内 `logs/`、`regression/`、`specialties/`、`chrome/` 与 `herdr/`。`logs/pi-rpc.jsonl` 为原始 RPC，`logs/pi-rpc.log` 为场景结果。发布阻断按合同 M 项及其实际缺口判断。

| 编号 | 合同级别 | 当前状态 | 源码 | 本版证据与等级 | 限制 | 阻断 2.0 |
| --- | --- | --- | --- | --- | --- | --- |
| F01 | M | 实现 | `scripts/deploy.sh` | E3，`logs/deploy.log` 的安装、失败更新恢复、更新、回退、卸载及认证校验 | macOS、Pi 1.8.0 | 否 |
| F02 | M | 实现 | `extensions/orchestrator.mjs`、`index.ts` | E3，核心 RPC Auto 与项目 Workflow 原始任务 | 模型使用确定性夹具，真实模型见 E03 | 否 |
| F03 | M | 实现 | `extensions/core.mjs`、`orchestrator.mjs` | E3，核心 RPC Combined Brief 与小任务 | 真实任务调度收益待测 | 否 |
| F04 | M | 实现 | `extensions/orchestrator.mjs`、`autopilot-runtime.mjs` | E3，核心 RPC 复合任务及 adaptive 场景 | 扩展语义任务待试用 | 否 |
| F05 | M | 实现 | `extensions/index.ts`、`orchestrator.mjs` | E3，Manual、Guided 拒绝恢复、Auto 原始 RPC | macOS | 否 |
| F06 | M | 实现 | `extensions/index.ts` | E2/E3，项目画像、开关、技能和专项能力 Dry Run | 动态计划保留未知 | 否 |
| A01 | M | 实现 | `extensions/autopilot-runtime.mjs`、`swarm.mjs` | E3，核心 RPC 与跨技术栈 Swarm 原始任务 | 模型语义质量见 E03 | 否 |
| A02 | M | 实现 | `extensions/swarm.mjs`、`autopilot-runtime.mjs` | E3，核心 RPC chain 的中间提交 | 有界任务图 | 否 |
| A03 | M | 实现 | `extensions/swarm.mjs`、`engine.mjs` | E2/E3，Swarm 测试及隔离工作项场景 | 跨工具写入仍依赖项目权限 | 否 |
| A04 | M | 实现 | `extensions/swarm.mjs`、`engine.mjs` | E3，核心 RPC partial 及实际集成门禁 | 业务验收仍由项目配置 | 否 |
| A05 | M | 实现 | `extensions/orchestrator.mjs`、`autopilot-runtime.mjs` | E3，adaptive、interrupted、budget RPC | 异常现场恢复需要指定范围 | 否 |
| A06 | S | 部分实现 | `extensions/index.ts`、`reviewer.mjs` | E3，核心 RPC Arena 独立只读读档 | 完整 Judge 延期 | 否，S 项 |
| M01 | M | 实现 | `extensions/index.ts` | E3，本版核心 RPC 模型健康及确定性本地注册表 | 检查元数据，连通性未测 | 否 |
| M02 | M | 实现 | `extensions/core.mjs`、`autopilot-runtime.mjs` | E3，chain、swarm 使用不同模型及角色账本 | 外部模型语义质量待测 | 否 |
| M03 | M | 实现 | `extensions/core.mjs`、`autopilot-runtime.mjs` | E2/E3，能力约束、角色覆盖、soft/hard budget 与故障转移 | 真实 Provider 受单独许可约束 | 否 |
| M04 | M | 实现 | `extensions/autopilot-runtime.mjs`、`swarm.mjs` | E2/E3，核心 RPC 预算不足、暂停和审查超额 | 未提供真实外部收费样本 | 否 |
| M05 | S | 暂缓 | `extensions/evaluation.mjs`、`core.mjs` | E2，仅角色统计和人工配置 | 样本不足，暂无真实数据驱动的排序建议 | 否，S 项 |
| S01 | M | 实现 | `extensions/skill-registry.mjs` | E2，三次回退版本、卸载来源及安装回归 | 固定离线导入 | 否 |
| S02 | M | 实现 | `extensions/skill-registry.mjs`、`engineering-policy.mjs` | E2/E3，按角色/文件过滤、阶段去重及全栈实测 | 注入与应用分开 | 否 |
| S03 | M | 部分验收 | `extensions/engineering-policy.mjs`、`autopilot-runtime.mjs` | E3，修复闭环、脚本触发和 Ponytail 夹具 A/B | 夹具结果可证明接线，真实收益未知 | 否，本项流程证据已覆盖，收益归 E04 |
| S04 | S | 部分实现 | `extensions/skill-registry.mjs`、`BROWSER.md` | E4，使用真实 Playwright CLI 开发探索与稳定 Core 门禁 | Graphify/RTK 未在本版复跑 | 否，S 项 |
| Q01 | M | 实现 | `extensions/engine.mjs`、`autopilot-runtime.mjs`、`regression.mjs` | E3/E4，版本变更拒绝、正式浏览器失败的原始任务 | 浏览器候选只覆盖固定交互 | 否 |
| Q02 | M | 实现 | `extensions/reviewer.mjs`、`engine.mjs` | E3，独立审查收据、review-blocked、BLOCK 覆盖 | 审查语义用夹具 | 否 |
| Q03 | M | 实现 | `extensions/core.mjs`、`autopilot-runtime.mjs`、`engine.mjs` | E3，高风险 eco/single、实际权限拒绝、安全门禁 | 仍需要项目维护门禁 | 否 |
| Q04 | M | 实现 | `extensions/swarm.mjs`、`autopilot-runtime.mjs` | E3，review-blocked、protected、隔离合并测试 | 远端策略和语义冲突需人工处理 | 否 |
| Q05 | M | 部分验收 | `extensions/browser-server.mjs`、`extensions/browser-exploration.mjs`、`extensions/regression.mjs` | E4，真实 React/Vite 页面、Playwright CLI、正式 Playwright Test 正反例、公开项目候选与门禁 | 夹具由本地操作者修复，真实项目的业务 E2E 尚待用户验收 | 是 |
| Q06 | S | 未验收 | `skills/dev-ui/`、`extensions/regression.mjs` | E4，公开及合成页面的可访问定位和操作 | 真实设计系统、响应式及视觉人工验收待测 | 否，S 项 |
| K01 | M | 实现 | `extensions/learning.mjs`、`index.ts` | E2/E3，实际试验 Vault、批准检索、哈希变化和项目范围 | Markdown 及词匹配 | 否 |
| K02 | M | 实现 | `extensions/learning.mjs`、`core.mjs`、`index.ts` | E2/E3，Vault 项目范围及受限工具测试 | 已授权进程按本机权限运行 | 否 |
| L01 | M | 实现 | `extensions/experience.mjs`、`index.ts` | E2/E3，保留原文、未确认草稿和 Auto 候选 | Learning Agent 真实外部语义待验 | 否 |
| L02 | M | 实现 | `extensions/experience.mjs`、`regression.mjs`、`evaluation.mjs` | E2/E3/E4，来源回归测试及三个真实浏览器重复运行、两种负例 | 浏览器自动发现是一种确定性交互 | 否 |
| L03 | M | 实现 | `extensions/experience.mjs`、`index.ts` | E2，候选 SKILL.md、执行收据、三组对照和批准测试 | 真实模型使用效果未证实 | 否，本项流程证据已覆盖，收益归 E04 |
| L04 | M | 实现 | `extensions/regression.mjs`、`scripts/browser-regression-gate.mjs` | E3/E4，候选 JSON、独立执行、人工批准请求及撤销 | 静态 HTML，固定键盘操作 | 否 |
| L05 | M | 实现 | `extensions/experience.mjs`、`regression.mjs` | E2/E3/E4，历史经验新反例、冲突分类、失效拒绝、复评和撤销 | 按关联读取时复核 | 否 |
| E01 | M | 实现 | `extensions/evaluation.mjs` | E2/E3，N17 回归、重复身份、实际对照原始结果 | 缺少返工证据保留 unknown | 否 |
| E02 | M | 实现 | `scripts/evaluate.mjs`、`evaluation/project.mjs` | E2/E3，七条独立 Git 项目记录、基线和负例，另有中断与预算 RPC | 模型为确定性夹具 | 否 |
| E03 | M | 已实现入口，真实对照待验收 | `extensions/real-evaluation.mjs`、`extensions/evaluation.mjs`、`scripts/evaluate.mjs` | E2，授权闸门、参考答案拒绝、同门禁和独立证据类型；外部模型 E0 | 缺少模型、数据与费用授权 | 是 |
| E04 | M | 未验收 | `extensions/evaluation.mjs`、`scripts/evaluate.mjs` | E3/E4，公开项目对照；用户项目 E5 未取得 | 同任务回放样本不支持业务收益 | 是 |
| E05 | M | 部分验收 | `extensions/regression.mjs`、`extensions/experience.mjs`、`extensions/index.ts` | E3/E4，本轮公开项目候选评测、人工批准、实际复用和回滚；复用结果可在优化预览查看 | 用户项目实效和长期观察待验收，收益 `unknown` | 是 |
| O01 | M | 实现 | `extensions/observer.mjs`、`index.ts` | E2/E3，核心 RPC 状态、实际专项事件与 Worker 生命周期 | 终端观察接口 | 否 |
| O02 | S | 部分验收 | `extensions/observer.mjs`、`scripts/test-herdr.mjs` | E4，本版两个真实 Herdr Workspace、Pi Pane 与断线降级 | 跨项目通知与自动定位未实现 | 否，S 项 |
| P01 | M | 实现 | `extensions/core.mjs`、`index.ts`、`autopilot-runtime.mjs` | E2/E3，越界写入、恶意内容、Bash 和预算拒绝 | 本地进程及可信工具链有相应权限 | 否 |
| P02 | M | 已验收主要路径 | `extensions/engine.mjs`、`autopilot-runtime.mjs`、`swarm.mjs` | E2/E3，暂停、旧证据拒绝、RPC 终止及恢复 | 无进程无损恢复承诺 | 否 |
| D01 | M | 实现 | `INSTALL.md`、`VALIDATION.md`、`LIMITATIONS.md` | E2，版本、归档、同字节手册和原始记录可核验 | 外部证据独立归档 | 否 |

**2.0 阻断项**　Q05 用户业务 E2E、E03 获准真实模型评测、E04 用户项目与净收益、E05 用户环境中受控优化的效果追踪。级别恢复不代表补齐验收证据；本轮复验见 `evidence/1.9.1/REPORT.md`。

四项的输入清单、逐组执行批准、建议预算及通过条件见 [逐组批准验收方案](ACCEPTANCE-2.0-PLAN.md)。该方案待批准，不改变本矩阵的合同级别或验收状态。

## 1.9.1 发布预验收

39 M / 5 S已准确恢复；测试与真实宿主机制证据见 [本轮报告](evidence/1.9.1/REPORT.md)。矩阵中的历史证据不改称本轮证据。Q05/E03/E04/E05仍阻断2.0；没有用户业务项目、外部模型授权和长期优化效果时，只交付1.9.1阶段版本。

### 2026-12-11 宿主补验更新

官方macOS单文件完整离线RPC/TUI与真实Pi Web11场景通过，当前360项自动化、29项RW。原28项保护字段不变，Q05/E03/E04/E05仍阻断2.0。原始证据见evidence/1.9.1/followup/REPORT.md及其列出的日志、SSE、截图、快照。


## 浏览器补验（2026-12-11）

补齐真实Pi Web探索导航停止、动态Worker独立工作树/端口与串行审批、显式已有服务复用及取消保留。364项自动化与31项RW检查通过；确定性Agent与真实CLI证据见 [补验报告](evidence/1.9.1/browser-followup/REPORT.md)。外部模型请求0；Q05/E03/E04/E05仍阻断2.0，原44项级别不变。
