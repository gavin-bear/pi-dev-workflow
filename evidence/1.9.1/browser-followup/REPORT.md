# 浏览器停止、动态Worker与已有服务补验

2026-12-11 Asia/Shanghai。继承b0bd00c及全部既有未提交源码，不以历史安装包覆盖。原始证据全部保留；本轮外部模型请求0，没有访问用户认证文件。安装包仍是1.9.1阶段交付，2.0未验收。

## 浏览器探索期间停止

命令：`node scripts/test-pi-web.mjs /tmp/pdw-190-web /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome <本目录>/web`，退出0，原始输出logs/web.log。固定Pi Web 2ca2638生产构建加载实际workflow，隔离确定性Provider，12场景通过。新增场景由真实Chrome点击Stop：开发阶段CLI正在等待/hold导航，实际HTTP请求已被本地服务接收；整任务停止后open记录cancelled，服务PID不存在、端口不可达，任务无review请求/acceptance，等待后调用账本不增加。web/browser-navigation.json、browser-stopped.json、截图、host-events.sse、session.jsonl与trace.zip记录原始现场。

探索close现在主动取消自身生命周期；动态服务同时接收工具、任务和生命周期信号。CLI通过nodeScriptRuntime选择真实Node，兼容官方Pi单文件。没有将确定性Provider的AbortSignal等同于真实外部模型取消质量。

## 动态Worker隔离与已有服务

命令：`node scripts/test-browser-workers.mjs /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome <本目录>/integration-final`，退出0，原始输出logs/integration-final.log，逐组任务和审批快照见integration-final/。这是实际createAutopilotIO→Swarm→Git工作树→受控Playwright CLI→Chrome链路，Agent为离线确定性实现。

- reuse-existing：批准复用主项目已运行服务，真实打开与快照后取消探索，记录reused→released，原服务仍响应且身份复核通过。
- approve-both：两个Worker分别审批自己的实际工作树和不同端口；真实快照显示自身文件；各自读写与文本合同通过；结束后服务PID均不存在。
- deny-second：第二项拒绝后不注入浏览器Skill且没有对应服务启动，仍允许原受管实现工作项继续；批准项正常探索。
- approval-timeout：当前审批收到Worker超时信号，队列后项不显示，无模型请求，无authorized记录，预留全部按零请求结算，运行记timed-out。

所有场景主服务持续回应原始内容，主HEAD未变。本验收故意拒绝集成门禁审批，因此不据此宣称实际业务门禁、独立模型审查或合并验收通过。先前脚本语法与断言字段错误保留于workers*.log及对应raw快照；最终断言遵循既有text-matched语义，未放宽业务门禁。独立审查另发现前轮脚本拒绝了错误的gate kind，实际运行到确定性审查器异常；该轮integration/仅作中间失败证据。最终integration-final明确拒绝integration-gates，并断言全部调用只属于development且已结算，不再泛化吞掉异常。

默认占用端口仍拒绝；新增显式reuseExisting仅适用于同一工作目录、仅127.0.0.1监听，绑定PID/进程启动身份/启动输入/配置。操作前复核，输入变化、PID替换和其他有效项目均拒绝。取消只释放复用引用。Worker必须独立端口，固定端口argv需迁移为{port}或PORT，依赖须在实际工作树可用；不借用主服务或把应用层控制称为OS沙箱。

## 回归、RW与审查

`npm test`退出0，364通过、0失败/取消/跳过，原始输出logs/final-test.log；`npm run check:rw`退出0，31项、原28项固定基线、0错误，见logs/check-rw.log。首轮端口测试在受限环境出现listen EPERM及Node原生断言，随后在允许本机监听环境复跑。成功日志不会覆盖历史失败。

RW-08/09：补探索停止与清理，不更改保护字段；RW-13：模型前失败/超时零请求结算；RW-30/31来自负责人本轮明确提出的独立需求。原28项保护语义、原44项2.0级别均保持。独立审查范围与修复闭环见INDEPENDENT-REVIEW.md。新增映射不删除原映射；未修改检查器、固定基线或原有测试断言。GitHub分支保护仍须管理员配置，不能由本机脚本宣称强制。

## 仍阻断2.0的输入与批准

| 合同 | 仍缺什么 | 需要负责人提供或批准 |
|---|---|---|
| Q05 M | 用户业务项目E2E独立验收 | 可运行项目/分支、启动与门禁方式、可用合成测试数据、明确业务预期和验收负责人；避免真实账号与认证文件 |
| E03 M | 获准真实外部模型对照 | 逐组指定Provider/模型/Thinking、可发送文件与数据、单组预算和费用上限；批准前0请求 |
| E04 M | 用户项目同任务对照与净收益 | 代表性任务/基线、共同门禁、人工介入与时间/费用口径；涉及外部模型的组另行批准 |
| E05 M | 获准优化候选在用户环境的实际复用与长期效果 | 选定候选、复用范围、观察周期、停止/回滚条件和后续业务结果；收益仍unknown |

A06/M05/S04/Q06/O02均为S，无降级。可选Graphify/RTK本版真实收益、完整Judge、视觉设计质量及长期排序数据仍未补齐，不冒充M项阻断已解决。安装包与实际解压包验证见下方最终交付追加记录。


## 最终安装包验证

从实际解压目录 `/tmp/pdw-browser-package-9u1ap3yn/pi-dev-workflow-1.9.1` 运行：

- `npm test` 退出0，364/364，0失败/取消/跳过，logs/package-test.log。
- `npm run check:rw` 退出0，无Gitarchive-offline模式31项、28项固定基线、0错误，logs/package-rw.log。
- `PI_DEV_TEST_RPC_LOG=<本目录>/logs/package-singlefile-rpc.jsonl node scripts/test-pi-rpc.mjs /tmp/pdw-pi-1.8.0.i4BXlg/pi/pi` 退出0，官方Pi1.8.0完整离线RPC通过，包括原pair-single超时场景、Swarm/Chain、预算、权限、重启恢复与独立审查接线。模型为确定性Provider，原始帧和日志完整保留。
- `node scripts/test-deploy.mjs /tmp/pdw-pi-1.8.0.i4BXlg/pi/pi /tmp/pdw-191-previous` 退出0，1.9.0→1.9.1升级、失败恢复、回退、卸载、local安装/移除、doctor及夹具settings/auth字节保护通过，logs/package-deploy.log。首轮误把Pi发行目录当二进制的EACCES/is-directory日志单独保留为*-path-error.log。

最终归档包含最新报告、独立审查和上述原始记录。测试后仅完善交付文档；最终代码、测试、配置与已测试解压包逐字核对，最终source-sha256与ZIP内容校验见logs/archive-verification.json。安装包位于dist/pi-dev-workflow-1.9.1.zip，原始证据位于dist/pi-dev-workflow-1.9.1-evidence.zip，SHA256见dist/SHA256SUMS.txt。未推送、提交或部署到用户环境；Git暂存状态按现状保留。
