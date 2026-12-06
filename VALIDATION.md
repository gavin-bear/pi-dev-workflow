# Pi Dev Workflow 1.8.0 验收

测试环境为 macOS arm64、Pi 1.8.0、Node 24.13.0、Java 25.0.3、Chrome 157.0.8103.79、Playwright CLI 0.1.25 与 Herdr 0.9.5。

| 验收项 | 本轮结果及原始证据 |
| --- | --- |
| 自动化回归 | `logs/npm-test.log` 含 314 项通过、0 失败、0 跳过。包含项目能力、门禁绑定和候选身份、执行器来源的回归。 |
| Pi RPC | `logs/pi-rpc.jsonl` 含真实 Pi、确定性本地 Provider、Manual/Guided/Auto、真实 Git Worktree、取消恢复、预算、权限和正式门禁结果。 |
| 按需调度 | `specialties/` 包含 Java 后端、静态前端、Java + 前端全栈三个任务。后端环境未装 Playwright CLI 和 Herdr，零浏览器操作，照常执行 Java 门禁。前端和全栈通过实际浏览器观察缺陷、修复并复测。全栈只有页面 Worker 操作 Chrome，Java 和 UI 正式门禁均通过。三项完成独立夹具 SDK 审查并进入 accepted。 |
| 浏览器行为 | `chrome/` 记录正常 Enter、缺失 Enter、填入即新增、延迟输入新增、重复新增、延迟重复、已有条目、脚本异常。原始收据区分实际页面失败和运行环境失败，保留截图与 Trace。 |
| 公开项目评测 | `regression/` 包含 7 次原始运行及合同。Plain Pi 行为通过 2/2，Workflow 通过 3/3，基线和负例实际退出 1。经评测批准的候选与项目门禁共同运行。独立审查后正例进入 accepted，回归负例返回 development 并保留原必要门禁。 |
| Herdr | `herdr/` 记录两个真实项目和 Pi Pane，实际 Worker 运行状态、SDK 结果、原生会话匹配及 socket 关闭后的降级。 |
| 安装与回退 | `logs/deploy.log` 记录真实 1.7.1 到 1.8.0 的安装、故意失败更新恢复、成功更新、回退、卸载及隔离认证字节对照。 |
| Chrome 完整性 | `chrome/chrome-snapshot.json` 绑定同一次运行前后的启动器、主框架、Playwright 安装哈希和实际运行版本。主框架签名通过。整个 App 的严格签名检查报告 Finder 元数据异常。浏览器安全保护保持启用。 |

证据属于确定性回放、真实本地工具或真实 Git 集成。真实外部模型、用户业务 E2E 和收益仍待明确授权及试用。CLI 探索当前覆盖受控的自包含页面。 [需求追踪](ACCEPTANCE-2.0.md) · [已知限制](LIMITATIONS.md)
