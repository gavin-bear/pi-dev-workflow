# 1.9.1 后续补验报告

更新日期：2026-12-11（Asia/Shanghai）。沿用 b0bd00c 基线及初次1.9.1全部未提交成果；未改写历史、推送或部署。外部模型请求仍为0。

## 官方 macOS 单文件 RPC

根因已实际定位：官方Pi 1.8.0单文件由Bun编译，process.execPath是Pi自身，不是通用JavaScript运行时。旧 `/eval run pair-single` 用它启动evaluate.mjs，变成再次启动Pi，RPC等待超时。原始失败记录保留在1.9.1/logs/pi-single-binary-run2.log；实际运行时身份见 followup/logs/singlefile-runtime-probe.log。

修复复用 task-process 中的 nodeScriptRuntime：原生Node保持原路径，编译Pi只为脚本评测选择真实Node>=22.19；支持显式绝对路径 PI_DEV_WORKFLOW_NODE，或从PATH寻找node并验证。没有Node、版本过旧、伪装Pi/Bun或无法验证时明确拒绝，不靠加长RPC等待掩盖错误。Node是隔离脚本评测的依赖，不把整个原生工作流切换到Node。

独立审查发现探测候选忽略SIGTERM可能挂起，已改用既有runTaskProcess，复用进程组TERM→KILL及退出确认。真实反例在有界窗口内拒绝，PID确已不存在；停止未确认错误保持原code上抛。没有新增第二套生命周期机制。

官方单文件完整离线RPC通过，覆盖原超时的pair-single、手动/Auto/Guided、恢复、独立审查、Swarm/Chain、新建、预算、风险与权限。原始证据 followup/logs/singlefile-rpc-final.log/.jsonl。官方单文件真实PTY按Escape拒绝需求，通过且源码未变；测试有界回收进程，必要SIGKILL如实记录，见 followup/tui-singlefile/。

## 真实 Pi Web 宿主

固定 Pi Web 0.21.0，Git 2ca2638e95d3381ae7f4a6404a63b09f031be2f3，反向校验当前补丁后使用现成生产构建，加载本轮真实workflow。没有使用替代workflow的宿主扩展界面夹具。模型流为隔离的离线确定性Provider，不能证明真实外部模型的取消质量。

最终11场景见 followup/web-final/receipt.json：

1. 继承最新斜杠菜单优化。
2. 首条/dev完成并刷新留存。
3. 等待审批时整任务停止。
4. 真实宿主进程重启后旧审批回复不能批准新的请求。
5. 持久Guided任务恢复，需求生成次数保持1。
6. 正式项目门禁运行中停止，确认实际PID已不存在。
7. 门禁停止后再次重启宿主，先展示重试批准；批准前预算及调用账本保持不变，批准后重试门禁并accepted，开发次数仍为1。
8. 真实历史恢复按钮拒绝恢复已被替换任务，当前任务ID不变。
9. 需求模型请求期间停止。
10. 开发Worker模型请求期间停止。
11. 独立审查模型请求期间停止。

第9–11项实际AbortSignal到达Provider，started→aborted原始记录、账本settled=true、阶段保留且无acceptance。raw SSE、会话、任务快照、截图及Playwright trace全部保留。

旧审批的传输HTTP状态为200，宿主语义是忽略无匹配pending请求；因此只声明“旧回复不能批准当前请求”，不声称HTTP 4xx。恢复卡片则实际显示原生不可恢复提示。宽屏1280、窄屏390；最终窄屏截图关闭侧栏遮罩。并未据此宣布完整设计质量Q06验收。

## RW、独立审查和回归

新增RW-29来自负责人本次明确继续修复要求及实际复现；原28项保护字段保持原文，RW-05/08/17只更新状态和证据。当前29项，可信基线28项；check:rw没有错误。原2.0合同保持39 M、5 S、0 O。

完整自动化360/360通过，0失败/取消/跳过（followup/logs/final-test.log）；最终归档另行从实际解压目录运行同一完整测试、无Git RW检查、部署及官方单文件RPC，日志均在followup/logs/package-*。本轮最终独立审查见followup/INDEPENDENT-REVIEW.md；初次及中间审查与失败证据均保留。

## 交付边界

已完成此次优先事项的本地修复和真实宿主补验。浏览器探索期间从Web停止、全部动态Worker/用户已有服务复用、可选Graphify/RTK真实收益试验仍不由本报告宣称完成。Q05/E03/E04/E05仍需真实模型授权、用户业务项目或长期优化证据；不宣称2.0验收。

项目内任意文件、任意数量的本地读取按负责人规则无需另行授权，允许使用环境中可用的read、ls、rg/grep、cat、Python、ctx_execute等方式。未访问用户认证，不改变外部模型发送批准、写入范围和必要门禁边界。

## 最终安装包验证

实际解压包完整自动化360/360通过；无Git RW检查29项、28项历史基线、0错误；包内官方macOS单文件完整离线RPC通过，原pair-single超时未复现；1.9.0→1.9.1升级、失败恢复、回退、卸载及隔离认证字节保护通过。原始记录为followup/logs/package-test.log、package-rw.log、package-singlefile-rpc.log/.jsonl、package-deploy.log、package-sources.log。最后仅更新交付状态元数据，最终代码逐字与已测试包核对，见followup/logs/archive-verification.json。


最新浏览器剩余事项已补齐：真实Web探索中停止、动态Worker隔离、显式已有服务复用，364/364自动化与31项RW检查、解压安装包官方单文件RPC和升级/回退均通过。原始证据及仍阻断2.0的项目/批准清单见 [浏览器补验报告](../browser-followup/REPORT.md)。外部模型请求0。
