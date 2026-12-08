# Pi Web：聊天内确认与默认折叠

[`chat-workflow.patch`](chat-workflow.patch) 以 Pi Web `0.21.0` 的提交 `2ca2638e95d3381ae7f4a6404a63b09f031be2f3` 为基线。补丁只改 Pi Web 源码，不直接覆盖 npm 全局安装，也不改 Pi 的确认、停止、文件与门禁授权协议。

- `/dev` 的待确认事项在聊天末尾显示为普通文本。业务问题直接回复选项或规则；权限审批需输入当次提示里的「批准 编号」或「拒绝 编号」。回复只发送给当前确认请求，不作为新模型回合。其他扩展的弹窗不变。
- 所有 Pi Web 会话的执行过程默认折叠，可手动展开；最终回答与待确认事项不折叠。`/dev` 子 Agent 的执行明细可说「展开进度」查看。
- 需要同时更新 `pi-dev-workflow` 和 Pi Web。标准 TUI、RPC 或未打补丁的 Pi Web 仍使用各自的原生确认方式。

## 应用与验证

在独立的 Pi Web 源码目录构建，原服务先不动。以下 `$WORKFLOW` 是本仓库的绝对路径：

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

用现有服务的账号和 Pi 配置从这个构建目录启动 `node bin/pi-web.js`，先在独立端口验证：常规 `/dev` 跳过需求和计划确认、授权界面不弹窗、输入「继续」不会批准、停止不会执行未授权步骤。确认后再切换原服务的启动入口；回退时恢复原入口即可。浏览器自动验收入口是 `npm run test:e2e`（先 `npx playwright install chromium`）。
