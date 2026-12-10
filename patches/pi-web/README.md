# Pi Web：工程工作流对话卡片

[`chat-workflow.patch`](chat-workflow.patch) 以 Pi Web `0.21.0` 的提交 `2ca2638e95d3381ae7f4a6404a63b09f031be2f3` 为基线。补丁作用于独立的 Pi Web 源码构建，不覆盖 npm 全局安装。需要同时更新 `pi-dev-workflow` 和 Pi Web 并重启宿主。仅拉取插件不会改变已构建的 Pi Web 按钮位置，须重新应用本补丁并构建 Pi Web。

- 工作流发出的授权在对话里展示具体内容，以卡片右下角的「拒绝 / 确认」按钮回应（确认在最右侧，布局同时使用显式样式，避免旧样式构建缺失对齐工具类）。业务决定在对话中以纯文本回复。回复只走当前会话的原生 UI 响应通道，不开启模型回合；完成后的范围、状态和时间写入会话记录。敏感值仅用于当前交互，不按原样写入会话。
- `/dev` 的模型请求、受管工具和门禁进展按阶段展示；当前执行中的进度可直接查看，结束后可展开。每次模型请求的输入、输出以默认折叠的卡片展示，先经过敏感内容检查并截断至 8000 字；未采集时明确标示。会话不保存原始终端输出或模型内部思考。
- 输入 `/` 或 `/dev` 时，工作流默认展示开工、暂停、恢复、状态、Skill 和优化六个入口。输入 `/dev-` 或更具体的前缀可搜索手动推进、独立审查、历史明细等低频命令，也可直接执行完整命令。
- 暂停结果会根据原因显示下一步。「继续任务」绑定完整任务 ID，不等于批准。旧版仅因累计时间上限暂停的任务可先执行 `/dev-state` 取得继续卡片；旧配置里的 `autopilot.maxDurationMs` 不再限制任务。费用预算、单次操作超时、权限和手动停止不变。
- TUI、未打补丁的 Pi Web、其他扩展和 Pi Web 自身的确认界面保持原样。历史上只有「已批准」的文字不会补写当时未保存的范围。

## 应用与验证

在独立 Pi Web 源码目录构建，原服务先不动。以下 `$WORKFLOW` 是本仓库的绝对路径：

```bash
git clone https://github.com/agegr/pi-web.git pi-web-workflow
cd pi-web-workflow
git switch --detach 2ca2638e95d3381ae7f4a6404a63b09f031be2f3
git apply --check "$WORKFLOW/patches/pi-web/chat-workflow.patch"
git apply "$WORKFLOW/patches/pi-web/chat-workflow.patch"
npm ci
node --test lib/workflow-chat-reply.test.mjs
npx tsc --noEmit
npm run build
```

用现有服务的账号和 Pi 配置从这个构建目录启动 `node bin/pi-web.js`，先在独立端口验证。浏览器自动验收入口为 `npm run test:e2e`（先 `npx playwright install chromium`）。在测试项目中实际运行 `/dev`，检查无弹窗、确认/拒绝、进度与阶段结果、暂停恢复和刷新回看，再切换原服务的启动入口。回退时恢复原入口即可。

1.9.0 复验确认卡片保留实时阶段明细，同时检查出现不合规文本提示后，拒绝和确认按钮仍位于卡片右下角。
