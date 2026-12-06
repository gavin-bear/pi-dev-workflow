# 1.5.1 可选 Herdr 观察

Herdr 0.9.5 管理终端与工作空间。官方 Pi 集成给真实 Pi 会话上报原生生命周期。Pi Dev Workflow 自己管理 Agent、预算、审批、Git Worktree、门禁、审查与正式 accepted 状态。SDK Worker 在宿主 Pi 进程内运行，不能在 Herdr 中当作独立终端 Agent 计数。

本包不附带或自动安装 Herdr。已安装的机器可先在隔离 HOME 中运行 herdr integration install pi，或在明确选择要启用的个人环境中按上游步骤安装。也可继续仅用 Pi。插件仅凭 PATH 不判定连接成功。/workflow-doctor 探测本版本与本地 socket。/dev-observe 从当前可信项目的持久化状态读取任务、真实 SDK 调用、Worktree、失败原因和统一账本。Herdr 使用官方 api snapshot 的 protocol 22，本包只返回连接状态、工作空间数量及 pane 匹配结果；完整终端输出不会显示在插件观察摘要中。

- not-installed、no-local-session、socket-unavailable、unsupported-version、pane-mismatch 表示观察层降级。切回 Pi 原生状态和开发命令即可。
- 后台或暂停的真实任务用 /dev-state --audit 核对。人工恢复采用 /dev-resume，终止采用 /dev-abandon。审批、结果和保护分支仍由现有流程处理。
- 不创建伪 Worker pane，不自动确认、发送终端按键、重启或合并。Herdr 重连和终端恢复只恢复显示；工程任务恢复仍取决于当前 Git、任务状态、预算及未结束调用。

可从解压目录运行实际隔离验证。

~~~sh
node scripts/test-herdr.mjs /绝对/herdr /绝对/pi /绝对/新证据目录
~~~

测试脚本创建临时 Herdr server、两个工作空间和两个真实 Pi 进程。只在该临时 HOME 安装上游集成，使用本地确定性 Provider。Socket 缺失、pane 不匹配、关闭降级和执行观察分别记录。本版没有跨项目通知转发、远程控制、任意终端进程无损恢复或 SDK Worker 独立 pane。 [Herdr Agents](https://herdr.dev/tui/docs/agents/) · [Socket API](https://herdr.dev/tui/docs/socket-api/) · [官方集成](https://herdr.dev/tui/docs/integrations/) · [终端自动化](https://herdr.dev/tui/docs/agent-automation/)
