# Pi Dev Workflow 1.9.0 验收

## 基线与回归保护

本轮从干净的 `dev/1.9.0` 开始，HEAD 为 `e3c85184d491ea510d4577262635ba4877aa9278`。GitHub 的 `dev/1.9.0` 为 `01d1cac4bcae9b569d8c0f115a52314b1663c6c9`，`master` 为 `e07c9e16b4072b410d68255b1583dfd94a5925a4`。保留 [真实使用回归合同](REAL-WORLD-REGRESSIONS.md) 的原始字节和既有测试。验收包的 `source-sha256.txt` 固定本轮交付文件。

原始基线在 macOS 宿主通过 345 项。受限沙箱运行有一项进程清理无法确认，宿主重跑通过相同断言。仓库历史 `evidence/test-logs.zip` 的 `npm-test.log` 记录 309 项通过，无法用该文件独立印证历史文档所述的 314 项。本轮基线和交付版本分别取证。

环境为 macOS 27.0 arm64、Node 26.13.1、npm 11.20.0、Git 2.56.0、Pi 1.8.0 Node CLI、Java 21.0.12.1、Chrome 158.0.8127.108、Playwright CLI 0.1.25、Playwright Test 1.65.2 和 Herdr 0.9.5。外部模型请求数为零。

## 本轮原始证据

| 验收项 | 结果与原始证据 |
| --- | --- |
| 自动化回归 | **351 通过，0 失败、取消或跳过**。保留原 345 项，新增真实评测授权和证据隔离、受管动态服务、门禁入口重验及观察状态。见 `logs/npm-test.log`。 |
| 真实 Pi RPC | Node CLI 离线通过。项目内文件和直接命令、包装命令拒绝和门禁指纹、Auto / Guided / Manual、独立审查、Swarm / Chain、费用和中断恢复均有实际 RPC 记录。Provider 为确定性夹具。见 `logs/pi-rpc-final.log` 和 `logs/pi-rpc-final.jsonl`。 |
| Pi TUI | 真实 PTY 中显示 Guided 原生确认。按 Escape 拒绝后停在需求阶段且工作区干净。见 `tui/`。 |
| Pi Web | 固定上游 `2ca2638e95d3381ae7f4a6404a63b09f031be2f3` 应用补丁后生产构建，回复解析 5/5。真实 Chrome 在 1280px 和 390px 核对阶段明细、模型折叠、卡片批准/拒绝、错误提示出现后的按钮顺序与右下角位置、具体业务回复、刷新和定位恢复命令。见 `web/`。测试使用上游扩展夹具，整任务取消传播还由仓库测试与离线 RPC 单独覆盖。 |
| 浏览器与按需调度 | 正式浏览器行为正反例通过。Java 在没有浏览器依赖的 Workflow 副本中完成；静态前端、Java + 前端在真实 Chrome 中探索并通过正式门禁，后者使用隔离 Worker。见 `chrome/` 和 `specialties/`。 |
| 动态 React | 真实 React 19.1.0 与 Vite 6.3.5 实例，Playwright CLI 执行开页、快照、填写、Enter、页面校验和截图。操作者修正夹具后复跑，正式 Playwright Test 观察到修前 1 失败、修后 1 通过；服务记录包含实际进程、就绪和关闭。见 `dynamic/`。该记录不作为外部模型自主返工或用户项目签收。 |
| 非浏览器候选 | Python CLI 清单去重复用现有 unittest。公开仓库夹具的反例退出 1、正例退出 0。以 `operator-proposed` 记录，未启用或作为学习来源，待独立真实任务证明可复用。见 `nonbrowser/`。 |
| 可控优化 | 公开 Playwright Cart 的真实 Chrome 与确定性 SDK 对照覆盖候选发现、正反例评测、人工批准、实际复查、失效和回滚，收益保留 `unknown`。见 `optimization-final/`。 |
| Herdr | 针对官方 0.9.5 资产复核 SHA-256，真实两个 Workspace / Pane，记录以 SDK 状态为准的 Worker 生命周期及断线降级。见 `herdr/`。 |
| 安装、恢复与回退 | 在隔离 Pi 配置实测 1.8.0 安装、故障注入恢复、1.9.0 更新、回退、卸载及认证夹具字节一致。见 `logs/deploy.log`。 |

## 发布剩余事项

- Q05 缺可信用户项目的业务 E2E 独立签收。动态服务复用、Agent Browser 自动降级和动态行为候选仍待实现或验证。
- E03 缺真实外部模型、数据范围及费用授权后的有效对照。E04 缺用户实际使用、返工与净收益证据。
- E05 标为 M。本地候选已观察到批准后的生效、复查和回滚，用户项目长期效果待验证。尚无经批准复用的非浏览器候选，模型、调度和知识策略也缺真实效果样本。
- 第 15 节原文未在仓库历史或升级附件中找到。保留 44 项编号以及已知 M/S 级别，其余待原文确认。 [2.0 需求追踪](ACCEPTANCE-2.0.md)

此前文档中的 1.8.0 数据仍可在仓库历史核对。交付包含单独的安装包、原始验收证据包和 SHA-256 清单。
