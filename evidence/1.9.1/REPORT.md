# 1.9.1 当前交付报告

更新日期：2026-12-11（Asia/Shanghai）。本次在初次阶段成果之上完成官方macOS单文件RPC修复和真实Pi Web补验。完整最新记录见 [后续补验报告](followup/REPORT.md)，初次阶段报告保留在 followup/prior-release/REPORT.md，原始失败记录保留。

- 官方Pi 1.8.0单文件完整离线RPC通过；脚本评测需要真实Node>=22.19，支持PI_DEV_WORKFLOW_NODE，缺失或无效时明确拒绝。
- 真实Pi Web最终11场景通过：首条任务/刷新、审批停止、门禁实际进程停止、重启恢复不重做开发、旧审批无效、旧恢复卡片拒绝，以及需求/开发/审查请求的实际AbortSignal传播。
- 官方单文件原生TUI拒绝确认通过，并确认测试进程回收。
- 原351项基线保留；初次357项、最终360项全部通过。当前29项RW，保留原28项保护语义，新增单文件运行时RW-29。2.0级别39 M / 5 S未变。
- 独立审查发现的运行时探测SIGTERM挂起已修复，有真实负例与退出确认；审查和源码哈希见 followup/INDEPENDENT-REVIEW.md。
- 初次动态React、Python候选及升级回退证据继续保留；动态React修复执行器为操作者脚本，候选仍operator-proposed，真实收益unknown。
- 安装包、证据包与工作树按source-sha256.txt、release-manifest.json及dist/SHA256SUMS.txt核对。当前源码为可审查的未提交工作树快照，未推送或部署。

全部模型证据均为离线确定性Provider，外部请求为0。用户项目、真实模型对照、学习产物批准/实际复用与长期优化仍待所需授权和实际数据；Q05/E03/E04/E05仍阻断2.0。

## 最终安装包验证

实际解压包完整自动化360/360通过；无Git RW检查29项、28项历史基线、0错误；包内官方macOS单文件完整离线RPC通过，原pair-single超时未复现；1.9.0→1.9.1升级、失败恢复、回退、卸载及隔离认证字节保护通过。原始记录为followup/logs/package-test.log、package-rw.log、package-singlefile-rpc.log/.jsonl、package-deploy.log、package-sources.log。最后仅更新交付状态元数据，最终代码逐字与已测试包核对，见followup/logs/archive-verification.json。


最新浏览器剩余事项已补齐：真实Web探索中停止、动态Worker隔离、显式已有服务复用，364/364自动化与31项RW检查、解压安装包官方单文件RPC和升级/回退均通过。原始证据及仍阻断2.0的项目/批准清单见 [浏览器补验报告](browser-followup/REPORT.md)。外部模型请求0。
