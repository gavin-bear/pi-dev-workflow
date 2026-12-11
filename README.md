# Pi Dev Workflow 1.9.1

## 1.9.1 本轮说明

官方macOS单文件RPC超时已修复；真实Pi Web运行中停止、宿主重启恢复与过期卡片补验通过。当前360项自动化、29项RW。最新 [补验报告](evidence/1.9.1/followup/REPORT.md) 区分本地机制、真实宿主和真实模型证据。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

安装、用户配置、状态迁移、完整 Skill 清单以及验证方式见 [中文部署手册](INSTALL.md)。

- 新增 [更新日志](CHANGELOG.md)、[已知问题与限制](LIMITATIONS.md)、[验收用例](evaluation/acceptance-cases.md)。
- [默认配置示例](config/config.example.json)
- [固定版本 Skill Registry](config/skill-catalog.json)
- [Obsidian 工程经验模板](obsidian/lesson-template.md)

1.9.0 增加经明确批准的原生模型对照入口和受管动态浏览器探索。项目内常规操作继续沿用 Auto 的低摩擦流程，门禁定义及启动配置变更触发重新确认。 [真实使用回归合同](REAL-WORLD-REGRESSIONS.md) · [本版验收](VALIDATION.md) · [2.0 需求追踪](ACCEPTANCE-2.0.md)

1.7.1 从实际浏览器操作收据识别重复检查，并保留人工提名入口。候选可作为补充检查运行，也可经明确确认成为当前任务的必要门禁。2.0 验收证据和缺口见 [需求追踪](ACCEPTANCE-2.0.md)。1.6.0 支持在真实项目的锁定 Git 基线上重复运行 Plain Pi 和 Workflow，并对照同一项目门禁。1.5.2 修复任务身份去重、首次通过重算、目标实验差异和候选 Skill 试用边界。1.5.1 加固候选执行收据、用量账本、浏览器与 Herdr 证据。1.5.0 增加隔离评测、待确认模型草稿及候选 Skill 独立试验。保留持久状态机、原生 Model Registry、独立 SDK Agent、Worktree、门禁、风险保护、Skill Registry、Obsidian 与安装回退。`/dev` 默认 Auto，在明确授权范围内自动推进；`--guided` 保留需求和计划确认，`--manual` 保留逐阶段 JSON。当前自动路由、权限与恢复流程见 [部署手册](INSTALL.md)。

项目内安全文件读写、可识别的项目内直接命令及门禁免授权；需求和计划等业务确认保留。显式 Git 命令、隔离工作树集成、项目外路径、无法判断边界的命令、新增模型 Provider 及资源上限上调仍需确认。受保护路径、审查只读和精确写入范围不放宽；命令分类不是操作系统沙箱，项目脚本内部的间接 Git、文件及网络操作不在其拦截范围内。

受管主会话与自动编排阶段都可用 `dev_find_clues` 按文件名定位或按字面量搜源码，无须逐次确认；查指定文件的本地 Git 提交记录仍需授权。查询结果只是线索，不代替正式读取或验收，也不会扩大写入范围。不会因为命令自称只读就放开 Bash、Python、Node.js 或 `ctx_execute` 的任意执行。

离线测试使用 npm test，无须安装 npm 依赖。

[评测任务](EVALUATION.md) · [技术架构](ARCHITECTURE.md) · [验收报告](VALIDATION.md) · [已知限制](LIMITATIONS.md)

[浏览器验证](BROWSER.md) · [Herdr 观察](HERDR.md) · [当前依赖锁](DEPENDENCIES.md)


最新浏览器剩余事项已补齐：真实Web探索中停止、动态Worker隔离、显式已有服务复用，364/364自动化与31项RW检查、解压安装包官方单文件RPC和升级/回退均通过。原始证据及仍阻断2.0的项目/批准清单见 [浏览器补验报告](evidence/1.9.1/browser-followup/REPORT.md)。外部模型请求0。
