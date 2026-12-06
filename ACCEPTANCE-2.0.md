# Pi Dev Workflow 2.0 需求追踪

以规格第 15 节的实际编号为准，共 **44 项**。等级仅记录本版复跑所支持的范围。E2 为本版自动化测试，E3 为真实 Pi/SDK/Git 加确定性 Provider，E4 为对应真实外部工具实测，E5 为用户项目独立业务验收。旧版证据仅作历史参考。

下表源码路径相对安装包。原始证据见独立验收包内 `logs/` 与 `browser/`。`core-pi-rpc.jsonl` 为原始 RPC，`core-pi-rpc.log` 为场景结果。发布阻断按合同 M 项及其实际缺口判断。

| 编号 | 当前状态 | 源码 | 本版证据与等级 | 限制 | 阻断 2.0 |
| --- | --- | --- | --- | --- | --- |
| F01 | 实现 | `scripts/deploy.sh` | E3，`logs/deploy.log` 的安装、失败更新恢复、更新、回退、卸载及认证校验 | macOS、Pi 1.8.0 | 否 |
| F02 | 实现 | `extensions/orchestrator.mjs`、`index.ts` | E3，核心 RPC Auto 与项目 Workflow 原始任务 | 模型使用确定性夹具，真实模型见 E03 | 否 |
| F03 | 实现 | `extensions/core.mjs`、`orchestrator.mjs` | E3，核心 RPC Combined Brief 与小任务 | 真实任务调度收益待测 | 否 |
| F04 | 实现 | `extensions/orchestrator.mjs`、`autopilot-runtime.mjs` | E3，核心 RPC 复合任务及 adaptive 场景 | 扩展语义任务待试用 | 否 |
| F05 | 实现 | `extensions/index.ts`、`orchestrator.mjs` | E3，Manual、Guided 拒绝恢复、Auto 原始 RPC | macOS | 否 |
| F06 | 实现 | `extensions/index.ts` | E2/E3，路由测试与核心 RPC dry run | 动态计划保留未知 | 否 |
| A01 | 实现 | `extensions/autopilot-runtime.mjs`、`swarm.mjs` | E3，核心 RPC swarm、create 及真实 Git 隔离和审查 | 模型语义质量见 E03 | 否 |
| A02 | 实现 | `extensions/swarm.mjs`、`autopilot-runtime.mjs` | E3，核心 RPC chain 的中间提交 | 有界任务图 | 否 |
| A03 | 实现 | `extensions/swarm.mjs`、`engine.mjs` | E2/E3，Swarm 测试及隔离工作项场景 | 跨工具写入仍依赖项目权限 | 否 |
| A04 | 实现 | `extensions/swarm.mjs`、`engine.mjs` | E3，核心 RPC partial 及实际集成门禁 | 业务验收仍由项目配置 | 否 |
| A05 | 实现 | `extensions/orchestrator.mjs`、`autopilot-runtime.mjs` | E3，adaptive、interrupted、budget RPC | 异常现场恢复需要指定范围 | 否 |
| A06 | 部分实现 | `extensions/index.ts`、`reviewer.mjs` | E3，核心 RPC Arena 独立只读读档 | 完整 Judge 延期 | 否，S 项 |
| M01 | 实现 | `extensions/index.ts` | E3，核心 RPC 模型健康检查及真实本地 Pi 离线注册表 | 检查元数据，连通性未测 | 否 |
| M02 | 实现 | `extensions/core.mjs`、`autopilot-runtime.mjs` | E3，chain、swarm 使用不同模型及角色账本 | 外部模型语义质量待测 | 否 |
| M03 | 实现 | `extensions/core.mjs`、`autopilot-runtime.mjs` | E2/E3，能力约束、角色覆盖、soft/hard budget 与故障转移 | 真实 Provider 受单独许可约束 | 否 |
| M04 | 实现 | `extensions/autopilot-runtime.mjs`、`swarm.mjs` | E2/E3，核心 RPC 预算不足、暂停和审查超额 | 未提供真实外部收费样本 | 否 |
| M05 | 暂缓 | `extensions/evaluation.mjs`、`core.mjs` | E2，仅角色统计和人工配置 | 样本不足，暂无真实数据驱动的排序建议 | 否，S 项 |
| S01 | 实现 | `extensions/skill-registry.mjs` | E2，三次回退版本、卸载来源及安装回归 | 固定离线导入 | 否 |
| S02 | 实现 | `extensions/skill-registry.mjs`、`engineering-policy.mjs` | E2/E3，阶段互斥、合并阶段和核心 RPC | 注入与应用分开 | 否 |
| S03 | 部分验收 | `extensions/engineering-policy.mjs`、`autopilot-runtime.mjs` | E3，修复闭环、脚本触发和 Ponytail 夹具 A/B | 夹具结果可证明接线，真实收益未知 | 否，本项流程证据已覆盖，收益归 E04 |
| S04 | 部分实现 | `extensions/skill-registry.mjs`、`BROWSER.md` | E4，本版实际 Chrome 与 Playwright | Graphify/RTK 未在本版复跑 | 否，S 项 |
| Q01 | 实现 | `extensions/engine.mjs`、`autopilot-runtime.mjs`、`regression.mjs` | E3/E4，版本变更拒绝、正式浏览器失败的原始任务 | 浏览器候选只覆盖固定交互 | 否 |
| Q02 | 实现 | `extensions/reviewer.mjs`、`engine.mjs` | E3，独立审查收据、review-blocked、BLOCK 覆盖 | 审查语义用夹具 | 否 |
| Q03 | 实现 | `extensions/core.mjs`、`autopilot-runtime.mjs`、`engine.mjs` | E3，高风险 eco/single、实际权限拒绝、安全门禁 | 仍需要项目维护门禁 | 否 |
| Q04 | 实现 | `extensions/swarm.mjs`、`autopilot-runtime.mjs` | E3，review-blocked、protected、隔离合并测试 | 远端策略和语义冲突需人工处理 | 否 |
| Q05 | 部分验收 | `extensions/regression.mjs`、`scripts/browser-behavior.mjs` | E4，真实 Chrome 正反例、七组截图与 Trace、正式门禁确实挡住验收 | 公开项目静态页面。用户业务 E2E 未验收 | 是 |
| Q06 | 未验收 | `skills/dev-ui/`、`extensions/regression.mjs` | E4，仅公开页面的可访问定位和操作 | 真实设计系统、响应式及视觉人工验收待测 | 否，S 项 |
| K01 | 实现 | `extensions/learning.mjs`、`index.ts` | E2/E3，实际试验 Vault、批准检索、哈希变化和项目范围 | Markdown 及词匹配 | 否 |
| K02 | 实现 | `extensions/learning.mjs`、`core.mjs`、`index.ts` | E2/E3，Vault 项目范围及受限工具测试 | 已授权进程按本机权限运行 | 否 |
| L01 | 实现 | `extensions/experience.mjs`、`index.ts` | E2/E3，保留原文、未确认草稿和 Auto 候选 | Learning Agent 真实外部语义待验 | 否 |
| L02 | 实现 | `extensions/experience.mjs`、`regression.mjs`、`evaluation.mjs` | E2/E3/E4，来源回归测试及三个真实浏览器重复运行、两种负例 | 浏览器自动发现是一种确定性交互 | 否 |
| L03 | 实现 | `extensions/experience.mjs`、`index.ts` | E2，候选 SKILL.md、执行收据、三组对照和批准测试 | 真实模型使用效果未证实 | 否，本项流程证据已覆盖，收益归 E04 |
| L04 | 实现 | `extensions/regression.mjs`、`scripts/browser-regression-gate.mjs` | E3/E4，候选 JSON、独立执行、人工批准请求及撤销 | 静态 HTML，固定键盘操作 | 否 |
| L05 | 实现 | `extensions/experience.mjs`、`regression.mjs` | E2/E3/E4，历史经验新反例、冲突分类、失效拒绝、复评和撤销 | 按关联读取时复核 | 否 |
| E01 | 实现 | `extensions/evaluation.mjs` | E2/E3，N17 回归、重复身份、实际对照原始结果 | 缺少返工证据保留 unknown | 否 |
| E02 | 实现 | `scripts/evaluate.mjs`、`evaluation/project.mjs` | E2/E3，七条独立 Git 项目记录、基线和负例，另有中断与预算 RPC | 模型为确定性夹具 | 否 |
| E03 | 未验收 | `extensions/index.ts`、`scripts/evaluate.mjs` | E3，夹具与原生离线登记；外部模型 E0 | 缺少模型、数据与费用授权 | 是 |
| E04 | 未验收 | `extensions/evaluation.mjs`、`scripts/evaluate.mjs` | E3/E4，公开项目对照；用户项目 E5 未取得 | 同任务回放样本不支持业务收益 | 是 |
| E05 | 实现 | `extensions/regression.mjs`、`index.ts` | E3/E4，候选评测、批准、后续复用、失效和撤销 | 收益 unknown | 否 |
| O01 | 实现 | `extensions/observer.mjs`、`index.ts` | E2/E3，核心 RPC 审计及账本、状态来源测试 | 终端观察接口 | 否 |
| O02 | 本版部分验收 | `extensions/observer.mjs`、`scripts/test-herdr.mjs` | E2，本版读取及降级测试；旧版独立工具证据为历史 | 本版未复跑实际 Herdr 多项目 | 否，S 项 |
| P01 | 实现 | `extensions/core.mjs`、`index.ts`、`autopilot-runtime.mjs` | E2/E3，越界写入、恶意内容、Bash 和预算拒绝 | 本地进程及可信工具链有相应权限 | 否 |
| P02 | 已验收主要路径 | `extensions/engine.mjs`、`autopilot-runtime.mjs`、`swarm.mjs` | E2/E3，暂停、旧证据拒绝、RPC 终止及恢复 | 无进程无损恢复承诺 | 否 |
| D01 | 实现 | `INSTALL.md`、`VALIDATION.md`、`LIMITATIONS.md` | E2，版本、归档、同字节手册和原始记录可核验 | 外部证据独立归档 | 否 |
