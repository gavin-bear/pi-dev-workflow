# 1.9.1 真实使用回归合同（S-1）

当前31项：原1.9.0的28项保护字段保持不变，本轮新增单文件运行时RW-29，以及动态Worker隔离RW-30、已有开发服务复用RW-31。历史基线说明和原始证据继续保留，当前结果见末尾补验记录。

本表补充 [2.0 的 44 项合同](ACCEPTANCE-2.0.md)，不取代它。保护单位是最新 1.8.0 的行为，不是单个提交、旧实现或已被后续提交取消的交互。下表状态仅指**基线**；1.9.0 终验必须在最终交付提交重新取证。

1.9.0 升级提交的变更、复验结果和待补场景见 [1.9.0 交付复验](#190-交付复验)。

## 固定基线

- GitHub `origin`：`https://github.com/gavin-bear/pi-dev-workflow.git`。检查时默认分支 `master`，远端 `refs/heads/master` 和本地 `master` 均为 `e07c9e16b4072b410d68255b1583dfd94a5925a4`，分歧 `0 / 0`。仓库非浅克隆，检查时无工作区修改。另有 `origin/main` 初始提交，不是发布分支。
- 初始 1.8.0：`ca1e5392e3b5479050c2b627177c39ba2d64820a`。未见独立 1.8.0 标签，唯一标签为 `1.7.1`；用该发布提交的 `package.json` 版本变化、发布说明和 Git 祖先关系定位，不使用历史安装包。
- 实际优化范围为 `ca1e539..e07c9e1`，共 14 个提交。2026-12-10 复核时，本地和 GitHub `dev/1.9.0` 均为 `01d1cac4bcae9b569d8c0f115a52314b1663c6c9`，工作区干净。该提交相对 `master` 只新增本合同，基线源码一致。

## 逐提交审查（从旧到新）

下表记录实际差异的去向；完整文件列表和补丁可用 `git show --stat <SHA>`、`git show <SHA>` 重现。原始问题只写源码差异或回归能确认的症状，不推断反馈者或未记录动机。

| 完整 SHA | 提交说明 | 差异、影响及追踪 |
|---|---|---|
| `d4afe29f77bbd6516d97bf8b5104ad8e14dc19fb` | 修复大型仓库的文件授权预检并整理项目文档 | runtime/core/index 增加范围预检、可恢复诊断；测试覆盖 80/81 边界和无副作用；安装说明集中到 `INSTALL.md`，移除过时手册和设计草稿。RW-01、02 |
| `291e4c978c8c0532e1c95bacd699476a034285aa` | 支持引导与自动模式识别文档并分段授权 | runtime/index/orchestrator 将文档发现和规划写入范围分开，增加读范围扩展和开发前准备；独立授权弹窗由后续低摩擦规则替代，路径隔离保留。RW-03、04 |
| `dfacd915cbcf9e07d2f8905fd5e1af33222fe8cf` | 优化自动工作流的只读文件发现 | runtime 将发现扩到不限后缀的文件和目录，用实际安全文件而非仅 Git 跟踪 Markdown，更新文档及测试。RW-03 |
| `c049b4ec64bd3ab70e62851f69a95f3a8c727a46` | 支持 Pi Web 工作流实时进度和会话保留 | progress/web-progress、index 与 runtime/reviewer/observer/orchestrator 串接阶段增量、首条会话锚点和只读状态；初版面板后来迁到对话，观察能力不可丢。RW-05、06、07 |
| `fc9d1542569831f82a566c6acc3f0cc24f0a3c97` | 简化开发工作流对话入口并支持整任务暂停 | index/progress 增加聊天入口和 Web 停止；取消贯穿编排、审查、浏览器探索、门禁和受管子进程，增加 Linux 进程清理测试。RW-05、08、09、11 |
| `d8a5628cbd6b85884ac477cd82ee4592a3895da5` | 优化工作流续跑预算与开工确认 | runtime/reviewer/orchestrator/core 移除固定调用计数阻塞，按请求预留和结算费用，识别无进展；index 增加脏工作区开工确认；同步示例配置和评测/RPC 夹具。RW-07、10、11、12、13 |
| `a0bd61c5bfef3197b039b84e5cdc774e894a5a48` | 减少开发工作流确认并优化 Pi Web 聊天展示 | index/runtime/orchestrator 默认 Auto，业务问题及具体答复持久化；progress 和 Pi Web 补丁调整确认和折叠，未打补丁宿主保留原生通道。RW-05、07、14、15、16 |
| `49b7ea0ef99d3b62e7745fb47ae9c056a3eb9c96` | 将工作流确认和执行进度迁入网页对话卡片 | conversation/index 与宿主补丁落盘对话卡片，observer 暴露暂停原因，审查/运行统计保留；取消累计时限，迁移旧时间暂停而非重置费用预算。RW-07、08、13、16、17 |
| `c4f8b27766966eaeb0a1605d4ba2662ecaba9267` | 修复阶段产物额外字段导致的暂停诊断 | runtime 提示需求的允许字段，orchestrator 报出多余字段而不放宽校验。RW-18 |
| `5eb31f1ebf13e0ef73431ede640e1a4db0315c42` | 修复计划步骤对象导致的阶段产物校验暂停 | runtime 只兼容单字段 `step` 对象，保留严格负例。RW-19 |
| `79efdfaa4dd7d6fb8c4456a222be283dd109c0c6` | 优化项目内读取授权和网页模型调用展示 | runtime/index 取消初始项目内文档读取的单独确认；reviewer 和宿主增加经过筛查的模型请求/响应折叠记录。RW-03、20 |
| `24d1c73363915aeb47d7a46249634f8e8a14a103` | fix: 区分计划阶段超时与手动取消 | runtime 计划阶段 120 秒超时单独分类，测试覆盖边界、不推进及手动取消。RW-21 |
| `4b8ccd1da4f774e9913c58fb133162ba97fb8220` | 为受管会话和自动编排增加只读线索检索 | clue-search、index 和 runtime 接到受管主会话和阶段 Agent，不替代正式读写证据；下一提交将历史查询改为须授权。RW-22、23 |
| `e07c9e16b4072b410d68255b1583dfd94a5925a4` | 项目内操作免授权并将确认按钮移到右下角 | core/runtime/index/orchestrator 按真实范围减少文件及命令确认，保留风险、门禁及 Provider 边界；禁止纯聊天隐式恢复；clue-search 保留历史授权；补丁移动按钮。RW-02、03、04、08、14、17、23–28 |

## 行为矩阵

测试文件简写：`AR` = `tests/autopilot-runtime.test.mjs`；`WF` = `tests/workflow.test.mjs`；`OR` = `tests/orchestrator.test.mjs`；`PP` = `tests/project-permissions.test.mjs`；`CV` = `tests/conversation.test.mjs`；`PG` = `tests/progress.test.mjs`；`TP` = `tests/task-process.test.mjs`。模块名相对 `extensions/`。短 SHA 对应上表唯一完整 SHA。

| ID | 来源 Commit | Original Problem | Improvement | Protected Behavior | Scope | Existing Tests | Regression Test | 基线状态 | Evidence |
|---|---|---|---|---|---|---|---|---|---|
| RW-01 | `d4afe29` | 大仓范围预检失败 | 明确回退和可配置精确范围 | 默认 Git 安全文件；现有与新建合计最多 80，81 不截断；拒绝越界、受保护路径、通配符；Manual 不走此预检 | core/runtime/index、INSTALL | AR 80/81、显式范围；WF 预检 | 复用阈值正反例，断言失败不创建任务 | 保留 | B1 |
| RW-02 | `d4afe29` → `e07c9e1` | 范围修复可能迫使重建任务 | 先预检，修复后可原地恢复 | 初建失败无任务；已有任务使用 `/dev-resume` 保留 ID/阶段；纯项目内文件不再重复授权 | runtime/index | WF 预检与恢复 | 复用配置修复及任务 ID 比较 | 等效替代 | B1 |
| RW-03 | `291e4c9`、`dfacd91`、`79efdfa`、`e07c9e1` | 大仓按任务找文件受默认范围及反复确认限制 | 安全的精确文件和目录发现 | 支持带引号路径、无扩展名、目录递归、未跟踪/被忽略的普通文件；不跟随链接或纳入保护路径；目录新增不自动扩张；追加读取仅安全精确路径，无文件读取弹窗 | runtime/index、INSTALL | AR 文档发现、读取限制；WF Guided/Auto 无读取确认 | 复用目录与安全负例，覆盖首次运行授权内容 | 等效替代 | B1 |
| RW-04 | `291e4c9` → `e07c9e1` | 读取参考材料与写入目标需隔离 | 规划产出精确写入/新建清单 | 文档及补充源码的只读权限不转为写权限；写/新建合计≤80；文档流单 Agent；路径校验后项目内写计划免技术授权 | runtime/orchestrator | AR 文档写保护、超额规划 | 复用越权写、可写目标和 81 项负例 | 等效替代 | B1 |
| RW-05 | `c049b4e`、`fc9d154`、`a0bd61c` | 首条命令没有普通模型消息时 Web 会话记录不稳 | 在工作流启动时保存锚点 | `dev 任务`、`dev --fast` 和 `/dev` 可开工；锚点记录实际输入，不发额外模型回合；状态、暂停原因、验收、明细及放弃短语保留 | index/progress、Pi Web | PG 锚点；WF 自然语言开工/只读查询 | 浏览器首条命令、刷新/重开历史、无额外回合 | 实测（首条任务、刷新、宿主重启） | evidence/1.9.1/followup/web-final/receipt.json |
| RW-06 | `c049b4e` | 执行或待确认时状态查询会触碰活锁 | 只读活动快照 | `/dev-state`/审计可显示运行、待原会话确认或暂停，不获取或删除活动锁，不绕过推进锁 | index/observer | WF 活动快照测试 | 复用并发读状态与拒绝恢复 | 保留 | B1 |
| RW-07 | `c049b4e`、`d8a5628`、`a0bd61c`、`49b7ea0` | Web 缺阶段进度、细节过多或不安全 | 增量摘要迁入对话 | 阶段、工具、模型和门禁可追踪，结束后可展开，保留有界且筛查的详情，不持久化原始终端输出 | progress/runtime/reviewer/conversation、Pi Web | PG 体积；AR 安全摘要；补丁 E2E | 浏览器执行中/结束后展开、刷新及无关会话隔离 | 待核验（真实 Web） | B1 与 B3 局部；B4 待补 |
| RW-08 | `fc9d154`、`49b7ea0`、`e07c9e1` | Web 停止需要暂停整任务，不只是当前模型回合 | 统一取消传播并保存现场 | 停止取消等待中的 UI 与后续步骤，保留当前任务；停止未确认时禁止替换/推进；自然结束不触发停止 | index/progress/task-process、browser-exploration/runtime | PG 停止；OR 开发取消 | Web 正在等待确认、执行门禁及启动探索时停止；验证不启动后续步骤 | 实测（审批、模型、开发、审查、门禁；探索另行验收） | evidence/1.9.1/followup/web-final/receipt.json |
| RW-09 | `fc9d154` | 停止时子进程可能残留、失败可能误记取消 | 清理本次运行所有者进程 | Linux 隔离进程组和继承输出的后台进程被清理，不影响邻居；保留门禁输出及非零退出 | task-process、runtime/index | TP 真实进程和退出码 | 复用实际子进程黑盒 | 保留（Linux）；macOS 基线缺陷已修复 | B1、B5 |
| RW-10 | `d8a5628` | 旧固定调用次数中断仍有进展的任务 | 调用次数改为可观测指标 | 旧计数暂停可续跑而不丢记录或授权；互异工作可超旧次数，不取消费用及单次超时 | runtime/core/orchestrator/reviewer | AR 旧任务及持续推进；OR 旧步数 | 复用跨旧上限及保留记录断言 | 保留 | B1 |
| RW-11 | `fc9d154`、`d8a5628` | 新任务可能覆盖暂停现场或混入未提交改动 | 脏工作区显式开工、暂停任务归档 | 拒绝不改变任务或文件；允许不暂存/提交/丢弃改动；不替换运行中或停止未确认任务 | index、状态存储 | WF 脏工作区、任务归档 | 真实 Pi 比较开工前后 Git 状态和任务 ID | 保留（离线 RPC） | B1、B6 验证脏工作区开工与任务替换 |
| RW-12 | `d8a5628` | 重复无效调用持续消耗资源 | 重复 Guard | 相同读取和重复生成失败可停止；不同分页和有效工作继续；恢复不能清除无进展证据 | runtime/reviewer | AR 重复读取、跨恢复重复失败 | 复用相同输入与变更输入对照 | 保留 | B1 |
| RW-13 | `d8a5628`、`49b7ea0` | 固定时限/额度影响长任务或错误重置费用 | 请求级费用会计及旧时限迁移 | 请求前预留、结算、并发共享及中断记账；旧累计时限不再阻断但真实费用限制仍有效；不取消单次时限 | runtime/reviewer/orchestrator/conversation | AR 费用与旧时限；OR/CV 旧时间暂停 | 复用迁移、真实门禁续跑、并发和未结算负例 | 保留 | B1（确定性请求，非外部计费） |
| RW-14 | `a0bd61c`、`e07c9e1` | 默认 Guided 对常规任务重复确认 | 默认 Auto，显式模式覆盖 | `/dev` 默认 Auto；`--guided` 保留需求与计划确认；Manual、显式 `defaultRunMode`、持久任务模式兼容；Auto 的业务问题与权限例外仍保留 | index/orchestrator/core、配置 | WF 默认 Auto；OR Guided；RPC mode 场景 | RPC 分别运行默认 Auto、配置 Guided、`--guided` 和 Manual；拒绝 Guided 后不能推进 | 待核验（完整宿主模式矩阵） | B1 验证默认 Auto；B6 验证配置 Guided 拒绝和重启恢复、显式 Auto 与 Manual |
| RW-15 | `a0bd61c`、`49b7ea0` | 「继续」不能替代待决业务问题 | 保存问题及具体回复 | 恢复先展示待决问题；泛化批准不算具体回复；具体回复进入模型输入，不扩大权限 | index/orchestrator/runtime/conversation | WF/OR 待答状态；AR 业务答复模型接线 | 复用拒绝泛化回复与保留具体回复，另做宿主纯文本场景 | 待核验（真实 Web） | B1；B3 仅回复解析 |
| RW-16 | `a0bd61c`、`49b7ea0` | Web 弹窗脱离上下文 | 当前会话原生响应通道 + 对话卡片 | 授权显示具体内容，仅当前会话按钮响应；业务文本与授权布尔分离；旧回复/其他会话不能批准；TUI、未打补丁宿主走原生 fallback | conversation/index、Pi Web | CV 与补丁解析/E2E | 浏览器批准、拒绝、重复旧回复、刷新；终端原生确认 | 待核验（真实 Web） | B1、B3；B4 待补 |
| RW-17 | `49b7ea0`、`e07c9e1` | 恢复入口混淆且卡片可能过期 | 精确任务身份与恢复命令 | 普通「继续」不恢复；`/dev-resume` 默认当前任务，历史任务用唯一前缀；历史恢复保持干净工作区前提；卡片带完整 ID、过期或不可恢复时拒绝，恢复不等于批准 | index/conversation/observer、Pi Web | WF 历史 ID/脏工作区/旧卡拒绝；补丁任务命令测试 | 跨会话 RPC 恢复当前任务、浏览器过期卡片 | 实测（重启恢复、过期审批和恢复卡片） | evidence/1.9.1/followup/web-final/receipt.json |
| RW-18 | `c4f8b27` | 多余字段使阶段暂停但缺少诊断 | 列出不合规字段 | `invalid-evidence` 明确多余字段名称，不接受未定义字段、不推进 | runtime/orchestrator | OR 多余需求字段诊断 | 复用实际阶段停留和字段名断言 | 保留 | B1 |
| RW-19 | `5eb31f1` | 计划返回单字段对象导致不合规暂停 | 有界结构兼容 | 合法的 `{step: "…"}` 归一成字符串；多字段/错误类型仍拒绝 | runtime | AR 计划结构校验 | 复用归一结果及错误形状负例 | 保留 | B1 |
| RW-20 | `79efdfa` | 网页不能分辨模型返回及阶段状态 | 模型输入/输出默认折叠 | 先敏感检查、限 8000 字，未采集显式表示，不展示模型思考；不改变实际进度 | runtime/reviewer/conversation、Pi Web | AR 模型回调；CV 敏感与截断；补丁结构测试 | 浏览器验证默认折叠、展开及刷新，查看脱敏和缺项 | 待核验（真实 Web） | B1、B3；B4 待补 |
| RW-21 | `24d1c73` | 计划超时被当作手动取消 | 计划单轮允许 120 秒并独立归因 | 119.999 秒完成、120 秒超时暂停且不推进；手动取消保留独立语义，其他阶段时限不随之改变 | runtime/reviewer | AR 时钟、原因及不推进断言 | 复用边界，真实 Pi 停止另见 RW-08 | 保留（确定性时间） | B1 |
| RW-22 | `4b8ccd1` | 受管 Agent 缺少低摩擦项目线索 | 共享 `dev_find_clues` list/search | 主会话及阶段 Agent 可非交互查询跟踪/未忽略文件和字面量片段，有界分页、项目/审计范围限制；不是正式证据，不授予写入或任意命令能力 | clue-search/index/runtime | WF 审计范围、列表分页及保护路径；AR 搜索分页和线索不能代替写前读取 | 复用列表及搜索分页、保护路径负例 | 保留（自动测试范围） | B1、B5 |
| RW-23 | `4b8ccd1` → `e07c9e1` | unknown | 本地单文件历史保留，后续加 Git 审批 | 仅安全现有文件，返回提交 SHA/时间；拒绝则无历史，越界不请求授权；不访问远程，授权后复核 | clue-search/index/runtime | AR 阶段历史；WF 主会话历史 | 验证拒绝无历史、同意返回真实 SHA、保护路径无需确认、工作流结束后拒绝返回 | 保留（自动测试范围） | B1、B5 |
| RW-24 | `e07c9e1` | 项目内安全操作反复确认 | 项目内安全读写免授权 | 可信项目内操作免逐次确认；真实路径、读前置、精确写入和审查只读不放宽；主会话项目外访问仍确认 | core/index/runtime | WF 链接及项目内读写；AR 文档隔离 | 复用链接、实际目标变更和越权写入负例 | 保留 | B1 |
| RW-25 | `e07c9e1` | 项目直接命令/门禁反复确认 | 按命令及路径分类 | 已识别项目直接命令免询；Git、项目外及不透明命令须确认；拒绝不执行；门禁输入变化重绑证据；隔离集成仍确认；分类不是 OS 沙箱 | core/index/runtime/orchestrator | PP 分类；WF Bash；AR 门禁同意/拒绝和指纹 | 复用，不用任意 shell 取代受控入口 | 保留（自动测试范围） | B1、B6 验证受管 shell 拒绝、包装门禁无副作用及输入指纹变化 |
| RW-26 | `e07c9e1` | 批准曾与风险门禁被重复询问 | 取消例行写入确认，不取消风险治理 | 风险只能上升；记录真实路径/最终内容；无安全门禁拦高风险写入；审查及证据仍生效 | index/runtime/orchestrator | AR 安全门禁正反；WF 高风险写入/编辑 | 复用副作用与安全门禁证据，修正旧 RPC 的高风险交互假设 | 保留（离线 RPC） | B1、B6 验证缺少安全门禁时禁止写入，以及配置门禁后通过独立安全审查 |
| RW-27 | `e07c9e1` | 文件低摩擦与模型、资源授权曾绑定 | 单独审批 Provider/资源上限 | 当前会话 Provider 可用；新 Provider 或资源上调仍须授权；拒绝不发请求；旧授权记录可读取 | runtime/core | AR 预算上调与 Provider 切换；WF Provider 策略 | 拒绝新 Provider 时不发请求，同意后复用授权 | 保留（确定性 Provider） | B1、B5 |
| RW-28 | `e07c9e1` | unknown | 确认区域固定为卡片右下角 | 左拒绝、右确认；不依赖 Tailwind 对齐类的隐式构建结果；非工作流 UI 不变 | Pi Web 补丁 | 补丁 `e2e/extension-dialog.mjs` 与布局实现 | 独立构建后浏览器验证实际位置、顺序、窄屏和截图 | 待核验（真实 Web） | B3 只验证补丁/解析；B4 待补 |

| RW-29 | 负责人本轮继续修复要求；官方 Pi 1.8.0 实测 | 单文件版 process.execPath 指向 Pi，评测脚本重复启动 Pi 导致 RPC 超时 | 区分原生 Node 与 Bun 编译 Pi，选择并验证脚本运行时 | 原生 Node 保持原执行路径；单文件隔离脚本使用真实 Node>=22.19；缺失或无效运行时明确拒绝；探测复用受管进程并有界清理；不扩大 Provider 或文件权限 | task-process/index、确定性评测 | tests/script-runtime.test.mjs | 真 Node、无 Node、伪装 Pi、旧版本、拒绝 TERM 候选正反例；官方单文件完整离线 RPC | 保留（单文件实测） | evidence/1.9.1/followup/logs/singlefile-rpc-final.log |


| RW-30 | 负责人2026-12-11明确要求动态Worker隔离 | 动态探索此前直接排除Worker，不能探索自己的实现 | 在实际Worker工作树建立计划、分配独立端口并串行审批 | 计划绑定实际工作树、启动输入及独立端口；拒绝不启动服务且不注入浏览器Skill；Worker超时取消待审批，未发请求按零结算；停止一个Worker不影响兄弟及主服务；固定端口argv须迁移为{port}或PORT | runtime/swarm/browser-server/index | tests/browser-isolation.test.mjs、tests/swarm.test.mjs | 真实runtime→Swarm→CLI双Worker、拒绝第二项、审批超时；真实端口及工作树内容对照 | 实测（确定性Agent、本机Chrome） | evidence/1.9.1/browser-followup/integration-final/approve-both.json |
| RW-31 | 负责人2026-12-11明确要求已有开发服务复用 | 已有端口一律拒绝，无法复用用户服务 | 显式reuseExisting，绑定并复核现有监听身份 | 默认占用端口仍拒绝；仅显式复用同工作树127.0.0.1监听；审批绑定PID、进程启动身份、工作目录、启动输入和路由；变更拒绝；停止/关闭不终止已有服务；Worker禁用复用 | browser-server/core | tests/browser-isolation.test.mjs、tests/browser-server.test.mjs | 真实现有服务、取消后继续响应、其他有效项目负例、配置及监听身份变更 | 保留（真实本机进程） | evidence/1.9.1/browser-followup/logs/final-test.log |

## S0 基线证据与门禁

| 证据 | 重现命令与状态 |
|---|---|
| B1 基线自动化 | Linux aarch64，Node `v24.23.0`、npm `11.21.3`、Git `2.39.5`；在干净 `e07c9e1` 执行 `npm test`，退出 `0`：**343 通过，0 失败/取消/跳过**。原始本机会话输出 `/tmp/tmp.FRdbIPJl5l`。 |
| B2 真实 Pi RPC | `PI_DEV_TEST_RPC_LOG=<绝对路径> node scripts/test-pi-rpc.mjs "$(command -v pi)"`；Pi `1.8.0`，离线、确定性 Provider。退出 **1**，首个失败在 `scripts/test-pi-rpc.mjs:213`：夹具按 `record.title.includes('requirements')` 拒绝，但真实 RPC 发出「确认需求」及「确认实施计划」，客户端实际返回同意，工作流到 `accepted`，断言原本期待 `已暂停 · requirements`。因此不能据此认定 Guided 不确认，也不能把 RPC 标为通过；首次失败之后的场景未运行。另见该脚本的历史 scope / high-risk 交互假设，复验前应逐项对照最新行为。原始本机会话输出 `/tmp/pi-dev-s1-rpc.67Ak7P`，RPC 帧在同次生成的 `/tmp/pi-dev-s1-transcript.Q9ODs4`。 |
| B3 Pi Web 补丁逻辑 | 在独立检出 Pi Web `2ca2638e95d3381ae7f4a6404a63b09f031be2f3` 上 `git apply --check`、`git apply` 成功；`node --test lib/workflow-chat-reply.test.mjs` 退出 `0`，**5/5**。仅验证应用与回复/任务身份逻辑，不证明真实页面。 |
| B4 实际宿主界面 | **未运行**：Pi Web 完整构建/交互、窄屏位置及截图，真实 TUI 手工验收。已有宿主构建不等于对当前补丁验收。 |
| B5 S0 macOS 复跑（RW-09） | Darwin arm64、Node `v26.13.1`、npm `11.20.0`。基线执行 `npm test` 为 **342 通过、1 失败**；沙箱外单独复现后，定位到 `SIGTERM` 发送成功、复查进程组时 `kill(-pgid, 0)` 返回 `EPERM`。修复后通过 `ps` 继续核验进程组，仅在没有存活成员时确认停止，实际发信号的错误仍会阻止确认。沙箱外 `npm test` 为 **343 通过、0 失败/取消/跳过**，沿用原测试断言。补齐 RW-22、RW-23、RW-27 后再次执行，**345 通过、0 失败/取消/跳过**。 |
| B6 S0 离线 Pi RPC | 使用临时安装的 `@earendil-works/pi-coding-agent@1.8.0` Node CLI 运行 `PI_DEV_TEST_RPC_LOG=<绝对路径> node scripts/test-pi-rpc.mjs <Pi Node CLI 绝对路径>`，退出 `0`。覆盖 Guided 拒绝与重启恢复、脏工作区、包装门禁拒绝与指纹变化、高风险缺门禁拦截和补门禁后恢复、隔离任务及独立审查。官方 macOS 单文件版在 `/eval run pair-single` 等待 RPC 响应超时，该发行形态待复验。本次使用确定性 Provider，外部模型和真实界面验收待补。 |

S0 结束时，真实 Pi Web、窄屏布局、实际 TUI、完整宿主模式矩阵、升级与回退，以及 1.9.0 新功能尚待取证。以下交付记录补充后续复验结果。

## 1.9.0 交付复验

2026-12-10 从 `e3c8518` 增量升级至 `c6533425a4cd30eb9e2f2bc0ccb964b82158483e`。该提交保留了原 28 项回归合同和基线的 345 项测试。工作区和解压后的 1.9.0 安装包均通过 **351 项测试，0 项失败、取消或跳过**。本节所列原始记录收录于 `pi-dev-workflow-1.9.0-evidence.zip`，其中 `source-sha256.txt` 对应原交付包文件。安装包的文件哈希校验、1.8.0 → 1.9.0 更新、故障恢复与回退均通过。见 `logs/package-sources.log`、`logs/package-npm-test.log` 和 `logs/deploy-package.log`。

| 合同 | 本次变化 | 实证与边界 |
|---|---|---|
| RW-07、RW-16、RW-20、RW-28 | 修复模型卡插入后当前阶段明细提前折叠、完成时覆盖手动展开，以及错误提示将确认按钮挤离右下角。 | 固定版本 Pi Web 生产构建后，在真实 Chrome 的 1280px 和 390px 下验证实时明细、完成后展开、模型输入输出默认折叠、批准与拒绝及确认卡刷新回看。两种宽度均核对错误提示出现后左拒绝、右确认。脱敏与长度上限由现有自动化覆盖。见 `web/e2e.log` 和 `web/screenshots/`。 |
| RW-05、RW-14～RW-17 | 复验确认、业务回复、恢复入口与原生终端回退。 | 浏览器扩展夹具验证具体业务回复、刷新后的历史批准状态，以及恢复命令携带完整任务 ID。Pi 1.8.0 Node CLI 的离线 RPC 覆盖 Auto、Guided、Manual 与重启恢复。真实 Pi TUI 中按 Escape 拒绝后仍停在需求阶段，工作树干净。见 `web/e2e.log`、`logs/pi-rpc-final.log` 和 `tui/result.json`。 |
| RW-08、RW-09 | 新增受管动态浏览器服务。启动前绑定配置与版本，确认监听归属和实际就绪，退出时只清理本次任务启动的服务。 | 本地进程测试验证取消清理、配置变更拒绝和保留占用端口的其他服务。真实 React 页面分别用 Playwright CLI 探索和 Playwright Test 验收，人工修正后从 1 项失败变为 1 项通过。见 `logs/npm-test.log` 和 `dynamic/`。 |
| RW-25、RW-26 | 普通输入变化继续重绑证据指纹。门禁定义、执行器或识别出的启动配置变化时重新确认。 | 测试保留项目内常规 `npm test` 的免询行为，并验证修改 `package.json` 更换脚本后拒绝授权时不会执行新脚本。离线 RPC 复验包装命令拒绝、高风险写入门禁与独立审查。见 `logs/npm-test.log` 和 `logs/pi-rpc-final.jsonl`。 |
| RW-13、RW-27 | `/eval real-model` 锁定模型、Thinking、数据范围和两组预算。评测组共用行为门禁，真实评测记录和确定性回放独立留证。 | 自动化验证拒绝授权或批准后门禁输入变化时请求数为零，并验证共用门禁和未知费用。本轮没有调用外部模型。见 `logs/npm-test.log`。 |
| RW-06 | `/dev-observe --notices` 增加只读状态提示。 | 自动化验证过期审批不会显示为当前待处理。Herdr 0.9.5 实测两个 Workspace 和 Pane 的匹配，以及断线后回退。见 `logs/npm-test.log` 和 `herdr/`。 |

优化预览新增浏览器候选的实际复查统计。公开项目已验证候选评测、人工批准、复查、失效和回滚，收益仍为 `unknown`。Python 非浏览器候选有本地正反例，状态为 `operator-proposed`，尚未获准复用。见 `optimization-final/receipt.json` 和 `nonbrowser/candidate.json`。

仍待补齐的宿主场景包括真实 Pi Web 首条 `/dev` 的会话留存完整链路、等待确认或运行门禁时从 Web 停止整任务、浏览器过期恢复卡片，以及官方 macOS 单文件版的 RPC 复验。Web 本轮使用上游扩展夹具。仓库自动化覆盖取消传播和过期卡片拒绝，离线 RPC 覆盖重启恢复。真实外部模型和用户项目仍需单独验收。完整环境、安装与优化证据见 [验收记录](VALIDATION.md)。发布边界见 [2.0 需求追踪](ACCEPTANCE-2.0.md)。

## 1.9.1 增量保护与本轮证据

实际开发基线为 b0bd00c1522b8694811c486124fee074a63c8b1a，继承db645c3交付复验及随后菜单优化。上方原28行保护语义不变，没有新真实反馈时不机械创建编号。RW-05补充保护最新菜单：默认浏览保留常用入口，输入具体前缀仍可找到并执行低频命令；由本轮真实宿主脚本验证。

`npm run check:rw` 检查合同与测试映射，PR以真实base对照；初次引入时对照b0bd00c。无Git安装包读取固定哈希基线。检查器、合同、映射及测试同时变化时必须独立审查，CI运行受信基线检查器（基线已有时），并依赖仓库管理员启用CODEOWNER分支保护。本机独立审查不冒充GitHub已批准。

本轮原始记录见 evidence/1.9.1/REPORT.md、logs/final-test.log、web-final-pass/receipt.json、logs/pi-rpc.jsonl、logs/deploy-190-to-191.log。357项自动化全通过；实际Pi Web首条/dev和刷新、菜单、窄屏待审批停止通过；其余宿主缺口和单文件RPC失败如实保留。真实外部模型请求为0，模型及动态React的确定性/操作者证据不算业务验收。

## 本轮继续补验

沿用全部原28项；依据负责人本轮明确反馈及已复现的官方单文件超时新增RW-29，未编造新反馈。RW-05/08/17仅更新实测状态和原始证据路径，保护行为不变。单文件修复根因及最终证据见 evidence/1.9.1/followup/REPORT.md；本轮仍零外部模型请求。

## 浏览器剩余事项补验（2026-12-11）

本轮沿用全部最新源码及未提交改动。RW-08/09补齐真实Pi Web导航期间停止，原保护字段不变；RW-13补齐浏览器工厂启动前失败/超时的零请求结算。负责人明确提出的独立需求顺序新增RW-30/31。原44项2.0合同级别不变。完整范围、复现命令及实证边界见 evidence/1.9.1/browser-followup/REPORT.md；外部模型请求0。
