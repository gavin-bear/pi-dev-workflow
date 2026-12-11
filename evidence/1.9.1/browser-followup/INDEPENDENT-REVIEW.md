# 浏览器增量独立审查（最终源码复核）

日期：2026-12-11（Asia/Shanghai）。本记录由主执行代理之外的独立审查代理依据 `skills/rw-maintenance/SKILL.md` 完成。审查代理只修改本文件，未改动实现、测试或合同。外部模型请求为 0，未访问用户认证文件。本地独立审查不是 GitHub 批准、分支保护、外部模型评测或用户业务验收。

## 审查结论与边界

在下列源码快照及已查看原始证据范围内，未发现仍需阻止本次浏览器增量交付的实现问题。早期发现及证据错误已经逐项闭环。安装包重建、最终解压包复验和后续交付元数据由主执行代理另行完成；本审查不预先宣称这些步骤通过，也不宣称 2.0 验收。

真实宿主证据是固定 Pi Web 加离线确定性 Provider；Worker 集成证据是实际 runtime → Swarm → Git Worktree → 受控 Playwright CLI → Chrome 加离线确定性 Agent。没有真实外部模型数据发送或计费，也未验证真实模型取消质量或用户业务收益。

## 发现与闭环

1. **并发审批覆盖。** 首轮 Worker 工厂直接并发调用单一 awaitingApproval。最终 createAutopilotIO 对确认排队；新增自动化检查 maxActive=1、拒绝/取消后队列不展示过期请求；integration-final 两个 Worker 的实际审批记录同样 maxActive=1。
2. **Worker 超时无法结束宿主审批。** 最终 approvalSignal 从工厂经确认回调传到 index.ts 和 cards.approve / ui.confirm，Worker 超时终止原 pending。实际 approval-timeout 仅有两条 development 调用记录，均 settled=true、requests=0，未调用 Agent，未写 authorized。
3. **虚假提前授权及 Skill 注入。** 最终 Worker 工厂实际批准后才记录 authorized，拒绝记录 denied；runWorker 仅在有真实浏览器实例时注入 Skill。实际 deny-second 中两个实现工作项均运行，只有批准项得到浏览器工具和 Skill，并仅启动一个浏览器服务。
4. **单次工具取消未传播服务。** setup 现在合并工具执行信号与生命周期信号；close 主动终止生命周期。真实 Web 导航等待中 Stop 后记录 open cancelled，任务暂停、服务 PID 不存在、端口不可达，没有 review 请求或 acceptance，等待后账本不再增加。
5. **工厂失败前的零请求预留未结算。** 最终在工厂前记录明确的 requests=0 / transmitted=false / knownCost=0；真正启动 runWorker 前移除零请求占位并设置 childStarted。新增 Swarm 超时黑盒和实际 runtime 超时证据均确认未发送请求按零结算，不把可能已发送请求的子 Agent 误计为零。
6. **负例提前失败。** 最终跨工作树负例使用有效第二 Git 项目和同名启动输入，并断言 another worktree；真实替换监听 PID 后 check 拒绝。Worker 隔离测试实际启动主服务，停止一项后验证兄弟和主服务继续回应。
7. **中间脚本误称拒绝集成门禁。** 早期拒绝了错误的 gate-execution kind，实际进入不受夹具支持的 reviewer 路径。最终脚本明确拒绝 integration-gates，assert.rejects 检查 environment code，并断言全部模型调用只在 development 且已结算。旧日志和 raw 快照保留；最终有效证据为 integration-final/ 与 logs/integration-final.log，不能把旧脚本意外错误称作独立模型审查或集成验收通过。

## 合同、映射与保护机制

独立解析固定基线 config/rw-baseline.json.document 与当前 REAL-WORLD-REGRESSIONS.md：原 28 项前 8 个字段逐项完全一致，包括来源、问题、改进、保护行为、范围和测试说明；不是仅依赖检查脚本判断行为等效。当前 31 项，RW-30/31 分别来自负责人本次明确提出的 Worker 隔离、已有服务复用需求，顺序编号稳定。

新映射对应现存 browser-isolation / browser-server / swarm 测试；原映射保留。tests/swarm.test.mjs 只追加工厂前取消的黑盒测试，没有删除或减弱历史断言；新增 browser-isolation 不改写原 browser-server 测试。检查器与固定基线在本轮浏览器增量未修改，其历史引入审查仍见已有 followup/INDEPENDENT-REVIEW.md，不由新增测试自行批准。源码审查保留默认拒绝占用端口、显式复用同工作树与 127.0.0.1、绑定 PID/启动身份和输入、逐次复核、Worker 禁止复用及独立端口的保护。

独立计算原 44 项 2.0 级别仍是 39 M / 5 S / 0 O；S 项准确为 A06、M05、S04、Q06、O02。GitHub 仓库管理员仍需配置分支保护和 CODEOWNER 要求；本机记录不能证明已经强制执行。

## 已查看证据与验证限制

- logs/final-test.log：npm test 总计 364，通过 364，失败/取消/跳过均 0。
- logs/check-rw.log：31 项、固定基线 28 项、errors=[]；脚本明确 behaviorEquivalence 仍需黑盒及独立审查。
- web/receipt.json、web/browser-stopped.json、logs/web.log：固定 Pi Web baseline 2ca2638e95d3381ae7f4a6404a63b09f031be2f3 的 12 场景，含真实导航期间停止。另审查 test-pi-web.mjs 的 PID、端口、无 review/acceptance 及延迟后无新调用断言。本审查代理没有亲自操作浏览器。
- integration-final/reuse-existing.json：实际 CLI 打开及快照后取消，reused → released，主服务继续回应；源码绑定进程身份和 cwd，未杀死已有服务。
- integration-final/approve-both.json：两个 Worker、独立实际工作树和端口，各完成一个 development 请求并结算，浏览器服务均清理。
- integration-final/deny-second.json：两个 development 请求均结算，只有一个浏览器工作项；拒绝项无浏览器服务/Skill。
- integration-final/approval-timeout.json：两个预留均 settled=true / requests=0，Agent 执行数 0，run.status=timed-out。
- logs/integration-final.log：reuse-existing、approve-both、deny-second、approval-timeout 四组均通过。故意拒绝集成门禁，因此只证明实现/隔离/取消机制，不能宣称正式业务门禁、独立审查模型或合并验收通过。

本审查代理初次运行 node --test tests/browser-server.test.mjs，在受限环境第一项通过、第二项触发 Node v26.13.1 execution_async_id 原生 assertion 并退出 1。主执行代理在允许本机监听环境复跑并留存成功原始记录；没有将受限失败覆盖或描述为本代理亲自复跑通过。

## 最终审查源码 SHA-256

下列哈希覆盖本次复核的实现、测试、映射与打包逻辑。报告、合同状态/证据路径及包内验证日志可能随后补充；若这些实现或测试再变更，应重新审查对应差异。

| 文件 | SHA-256 |
|---|---|
| `extensions/browser-server.mjs` | `d4335a1a8f77a7e153f53a55961f4b5fa849834d3552b77a1537e1c535e685b2` |
| `extensions/browser-exploration.mjs` | `67617c20f598fab660ba355ebaa9fd488713e2a7d52cb0d4fe119bf755f78170` |
| `extensions/autopilot-runtime.mjs` | `430659278aeb2e20f3d018b7b535cb901bb2129601a31d8e8e1491a2f10ce3f1` |
| `extensions/swarm.mjs` | `9b7202a88faecf32c392342051953698768fe8a005c122799bbc80e7bf581aeb` |
| `extensions/core.mjs` | `f9a4aeeecf8c7cf4d82e6321a3dacb4c6a22d4c7d426100e4e0feddb7486e9ce` |
| `extensions/index.ts` | `59fb7336bf8664e581b4baa54c4d0a2890c24b03d40b75027125045041b48b35` |
| `tests/browser-isolation.test.mjs` | `a6c212b008c04a315d0bc7581d3e5df16542a287e9b16d4400ee3d87a2710f16` |
| `tests/browser-server.test.mjs` | `6eed01560969c025d644d1da4031a3d8ac5bc833e632c63762914d0868f5504a` |
| `tests/swarm.test.mjs` | `29a2de95a6c389c626d0b3b49e60c38074148db008b901c0c901a79563c273e6` |
| `scripts/test-browser-workers.mjs` | `e473e182b80e987ece99e50466fa8e0682236d9b13e3b7f0b0b141f7134e3445` |
| `scripts/test-pi-web.mjs` | `2de6f076b0ec180cdc9d4c7765b2d366ecc39d13570dc047a01bcee52f950882` |
| `scripts/fixtures/provider.ts` | `adc8ca0b3d225893ddbe51e3cbc31766ac83462fc85848373841b5a1609b7dba` |
| `scripts/package-release.py` | `85e850d9b1a8c11a15adf4e40ea5eeacb6df923d65ed8916b8a3b2d513250bea` |
| `config/rw-tests.json` | `5cf8d4fc117cee210b654f404464c0510354443d106add2304372d804ff454b6` |
| `scripts/check-rw.mjs` | `8281dc99a01a05b24f0121d96fa505da348e7431508eaf13cbda28df73fb199a` |
| `config/rw-baseline.json` | `b442cb1963f2b6817487fb6ac2eb2a27a724ed8a0e037286525edb580e371a5a` |
