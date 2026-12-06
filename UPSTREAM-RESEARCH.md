# Pi Dev Workflow 1.2.0 上游研究与固定版本核查

研究日期：2026-12-06。性质：只读研究及升级证据，不是已完成的上游集成声明。此次仅新增本文，没有修改代码、目录清单、用户配置或安装依赖。研究时本包 `package.json` 的版本仍为 `1.1.0`。[L8]

## 1. 结论与证据边界

- **GitHub 在线核查未完成。** `command -v gh` 未找到命令；`/opt/homebrew/bin/gh`、`/usr/local/bin/gh` 均不存在。遵守 GitHub 必须使用 gh CLI 的要求，未改用 curl、WebFetch 或其他网络通道，也未安装 gh。
- **指定旧工作区没有六个目标仓库的固定检出。** `/Users/xiong/Documents/Codex/2026-12-05/referenced-chatgpt-conversation-this-is-an-2/work/upstream` 是空目录；对该目录执行 `git rev-parse --show-toplevel` 和 `git rev-parse --verify HEAD` 均返回 `not a git repository`。限定于旧 `work` 的目录检查没有发现 `.git`；未扫描或读取认证文件。
- **找到了锁值来源记录，但不是真实性证明。** 旧工作区保存了 `pi-runtime/catalog-research.py` 和 `catalog-source.json`。脚本按各仓库 `commits/HEAD` 获取 SHA，再读取递归树，只保存仓库名、SHA、`SKILL.md` 路径；没有保存源码正文、commit/tree/blob 对象、完整 API 响应或许可证。[L2][L3] 本次没有执行该历史脚本。
- 只读比对显示：当前目录的 **15 个 Skill、2 个工具、12 个不同仓库**的 SHA 全部与该快照一致；15 个 Skill 路径全部出现在快照中。这只能证明两个本地记录一致，不能证明 GitHub 上存在这些提交、提交属于对应仓库、文件内容真实或许可证正确。[L1][L3]
- **pstack 来源不一致必须保留为阻断项。** 当前目录与采集脚本都使用 `cursor/plugins`，不是用户指定的 `backnotprop/pstack`。本地没有二者的来源声明、同步记录或内容比对，不能称为已核验的第一方 pstack 集成。[L1:70–105][L2:3–8]
- 可读到本机 Matt Pocock Qoder 插件副本中的实际 Skill 文本及辅助文件，但该副本无 Git 仓库，不能验证其对应登记 SHA。其 README、插件元数据自称来源于 `mattpocock/skills`，只足以作为带明确来源缺口的本地文本证据。[M1][M2]

因此，本文区分三类材料：**本包实现事实**、**本地历史记录/插件副本**、**待核验的第一方来源**。下述程序约束是升级建议，未取得第一方正文的项目不伪造原则摘要，也不把建议归为上游原文。

## 2. 六个指定上游：固定值、路径、许可状态

下表 SHA 和许可证均来自现有目录，不表示此次认证通过；远程链接仅为后续 gh 核查目标，未在线访问。[L1]

| 指定上游 | 当前登记提交与 Skill 路径 | 许可记录与实际核查结论 |
|---|---|---|
| [obra/superpowers](https://github.com/obra/superpowers) | `22f0b463e7a5e579904dd6211a520321035526f7`；`skills/systematic-debugging/SKILL.md`、`skills/test-driven-development/SKILL.md` | 目录标 MIT；提交对象、原始 Skill 正文、该提交许可证均未核查。本地快照有这两个路径。[L3:2–21] |
| [mattpocock/skills](https://github.com/mattpocock/skills) | `f72828b1963140a33111a18bb3c4c64ebac305bc`；`skills/engineering/grill-with-docs/SKILL.md`、`skills/engineering/codebase-design/SKILL.md` | 目录标 MIT；未验证固定提交。存在另一个路径布局的已安装副本，其 README 声明 MIT，但不是该提交的 LICENSE 正文。[L3:23–68][M1:5–10] |
| [backnotprop/pstack](https://github.com/backnotprop/pstack) | **此仓库无登记提交。** 现有两项属于 `cursor/plugins@a19705b938adff9da71d626b13e8c7901370f8ef`：`pstack/skills/blast-radius/SKILL.md`、`pstack/skills/show-me-your-work/SKILL.md` | 目录标 MIT；未验证此子目录许可证，也未验证与指定仓库的关系。不能将该 SHA 直接迁移给 `backnotprop/pstack`。[L1:70–105] |
| [multica-ai/andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) | `2c606141936f1eeef17fa3043a72095b4765b9c2`；`skills/karpathy-guidelines/SKILL.md` | 目录写 `MIT declared in README`；本次连该固定版 README 声明也未独立核验。仓库名称不能证明 Andrej Karpathy 的作者身份或授权。[L3:260–266] |
| [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10`；`skills/ponytail/SKILL.md` | 目录标 MIT；提交、正文、许可证未核查。快照同时列出 `.openclaw/skills/ponytail/SKILL.md` 等平台副本，不能据此认定它们内容相同。[L3:267–285] |
| [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) | `57d90c8b288b6d87787e6451f24af6e095ef4488`；`skills/context-engineering/SKILL.md`、`skills/test-driven-development/SKILL.md` | 目录标 MIT；提交、正文、许可证未核查。仅有路径记录。[L3:286–317] |

### 2.1 其余现有锁项：只核对来源，不扩展为上游研究

这些依赖同样只完成目录与历史快照一致性核查，均没有验证当前机器上的实际工具版本、二进制、完整许可证或远程提交。[L1:177–282][L3:318–421]

| 仓库 | 登记 SHA | 登记许可（未核验） |
|---|---|---|
| `GoogleChrome/modern-web-guidance` | `9eb7c2884b645e85d6da1731fcaa96f5146f01a6` | Apache-2.0 |
| `nextlevelbuilder/ui-ux-pro-max-skill` | `d13dcbe5d2ebc8c31b9bc140614fe3ca55e2634f` | MIT |
| `pbakaus/impeccable` | `fd00b34ef636a3b69b82e500b18370664dc9274e` | Apache-2.0 |
| `vercel-labs/agent-browser` | `0d418bb0eb2a9b581670bd6ac69f1d0d5e237554` | Apache-2.0 |
| `Graphify-Labs/graphify`（Skill 与工具） | `32836e2b92d7e5e65f709f6d920e4c13af5e59f6` | `Apache-2.0 / MIT – check component` |
| `rtk-ai/rtk`（工具） | `96c09ae6a5a7aa634de1b239321b738d58c45112` | `Apache-2.0 CLI / BUSL-1.1 engine` |

`commands` 和 `hasExecutable` 检查的是 PATH 上能否找到可执行文件，并不检查二进制版本或它是否由登记 SHA 构建。不能把“工具存在”写成“工具版本已经锁定”。复合许可文字不是可替代组件许可证核查的 SPDX 结论；尤其不得把 RTK 的全部组件统称为 Apache-2.0。[L4:10–20,53–56]

## 3. pstack 专项：已知关系与待补证据

### 已知

1. 原采集脚本将键 `pstack` 直接映射到 `cursor/plugins`，说明此来源差异在原采集阶段已经存在，并非运行时重定向的证据。[L2:3–8]
2. 历史快照对同一 `cursor/plugins` SHA 同时列出了 `pstack/skills/...` 与 `harness/pstack/claude-code/skills/...`。两个布局都有 `blast-radius`、`show-me-your-work` 等名称。**路径并存只证明快照这样登记，不能证明正文相同或任何授权/迁移关系。**[L3:108–167,175–234]
3. `skill-registry.mjs` 验证本地 HEAD、路径、干净状态、互斥分组和命令可用性，但没有检验 `entry.repo` 的来源，也没有持久化第一方/分发方对应信息。[L4:23–61]

### 不能得出的结论

不能称 `cursor/plugins` 是 `backnotprop/pstack` 的官方镜像、fork、重命名或等价版本；也不能反过来断言二者无关。本次证据不足以区分这些情况。

### 1.2.0 建议处理

- 当前两项保留为“`cursor/plugins` 分发来源、第一方关系未核验”，不得仅把 `repo` 改成 `backnotprop/pstack` 而保留旧 SHA/路径。
- 在 gh 可用的受控研究环境，分别核对两个仓库的 `full_name`、`fork/parent/source`、默认分支及固定提交；读取 README、插件清单、子目录 LICENSE/NOTICE 中的来源说明。来源声明与内容比对都需要，名字相同不足以证明关系。
- 分别固定两个仓库各自的 SHA，对选中 Skill、辅助文件、许可文件进行逐文件 blob/hash 比对；若确为搬运且字节不同，保存差异及分发版改动说明。即便文件相同，也不等于两个提交可以互换。
- 清单概念上拆分 `sourceRepo/sourceCommit/sourcePath` 与 `distributionRepo/distributionCommit/distributionPath`，记录 `relationshipEvidence`、内容摘要及许可证据。确认从第一方直接加载后才更新目录；旧版到新版是显式迁移，不是仓库别名替换。

## 4. 能从实际文本支持的原则，以及不能确认的归因

### Matt 插件副本：可读正文，固定版本及第一方一致性未知

这些内容确实存在于本地文件，但不能声称属于 `f72828...`：

- `codebase-design`：小接口封装较多行为；接口包括调用约束、失败方式等，不只是类型；测试与调用者经过同一接口；优先依赖注入、返回结果；不要为假想变化制造 seam。[M3:8–28,60–95]
- `grill-with-docs` 本身只是调用 `/grilling` 和 `/domain-modeling` 的包装，并有 `disable-model-invocation: true`，不是复制一个文件即可独立运行。[M4]
- `grilling`：环境中的事实自行查证，决策交还用户；逐题确认，未达成共同理解前不行动。[M5:6–12] `domain-modeling` 要求术语和代码相互核对，仅在确有难逆、缺少上下文会令人意外、存在真实权衡时提出 ADR。[M6:44–74]
- 本地 `tdd` 强调公共接口上的行为测试、独立期望值、每次一个纵向切片、先 red 再 green；**此副本明确把 refactoring 放到 review 而不是 red→green 循环**，不能机械套用所有 TDD 文本都完全一致的假设。[M7:14–36]

### 其他五个目标：不以名字代替第一方原则

| 项目 | 当前可确认的本地证据 | 后续要查的内容；暂不作上游原文断言 |
|---|---|---|
| Superpowers | 登记了 diagnosis/testing 两类 Skill；本包 `dev-debug` 自己要求先复现、排查根因、回归验证。[L1:4–35][L9] | 固定版诊断阶段、TDD 顺序、完成前证据要求及例外；本包提示语不能证明已集成原 Skill。 |
| pstack | 快照列出 blast-radius、show-me-your-work，以及 `principle-encode-lessons-in-structure`、`principle-prove-it-works` 等路径。[L3:179,200,214,226] | 第一方相应路径、影响范围和证据产物格式、从经验到结构性约束的原文；路径名不能替代正文。 |
| Karpathy 社区项目 | 清单将该 Skill 归入 `minimum-change`，这是本包路由元数据。[L1:106–122] | 实际原则、作者/整理者归属、简化/假设/范围约束的具体文本和许可。 |
| Ponytail | 清单同样归入 `minimum-change`，并与上一项互斥。[L1:124–140] | 原版的适用任务、变更/债务衡量方式及辅助工具；不能从名称或互斥组推导其完整方法论。 |
| Addy agent-skills | 登记 context-engineering、test-driven-development 两个路径。[L1:142–175] | 固定版上下文选择/预算、测试规则、支持文件与工具前提。 |

## 5. 原则如何成为可执行约束：建议、现状与验收

此节是本项目升级建议，不是已验证的上游功能列表。实现位置来自本包源码；未经上游正文核对的关联只用于安排后续研究。

| 工程目标 / 对应研究线索 | 本包已存在的机制 | 1.2.0 应补的程序约束与可验证用例 |
|---|---|---|
| 先厘清需求、显式决策（Matt 本地文本） | 状态机要求 `scope/criteria`、`design/rollback`、`steps`；主要是文本/列表格式校验。[L5:9–15,45–73] | 给验收条件稳定 ID，并将方案、任务、测试结果关联到 ID；关键决策未获确认不得进入 development。测试缺少确认、悬空验收 ID 均拒绝；事实核查不能冒充用户决策。 |
| 深模块、行为测试（Matt 本地文本） | engine/registry/reviewer/swarm 等已有模块分工，但这不等于自动满足“深模块”。[L5][L4][L7] | 约定可测试接口与不变量；用公开接口 contract tests 覆盖行为，替换实现不改期望值。设计审查检查真实变化点与 adapter 必要性，不用代码行数比例自动判定模块深度。 |
| 先诊断后修复（待核对 Superpowers） | `dev-debug` 有提示要求，阶段契约没有 fix 专用根因证据。[L9][L5:9–15] | fix 任务要求复现命令、失败结果、根因假设和反证、回归测试引用；缺证据时保持 blocked 或显式未验证。测试“只填 implementation 就越过诊断”的拒绝路径。 |
| red→green、禁止虚假 TDD（Matt 本地文本；其他 TDD 待核验） | verification 检查门禁退出码、argv、同一提交，不保存 red 阶段关联。[L5:95–106] | 保存同一测试的 red/green 执行证据、时间、测试内容摘要及各自代码修订；red 必须是预期行为断言失败而非依赖缺失/语法错误。测试伪造 red、变更测试含义、缺失 green 的拒绝路径；非代码任务的例外显式记录。 |
| 最小变更、影响范围（待核对 pstack/Karpathy/Ponytail） | 主会话提示最小变更；Swarm 有精确文件白名单、两任务不重叠、提交后范围比对；普通开发未见同等任务级范围门禁。[L6:90–103,246–271][L7:7–16,31–34,70–71] | 在 planning 登记允许修改范围、受影响接口、邻接测试及不做事项；开发后自动比较 diff，越界需重新批准。行数仅作提醒，不作为质量证明；测试重命名、生成文件与越界变更。 |
| 上下文有界、权限不随 Skill 扩张（待核对 Addy） | 主会话有路径/工具保护；外来内容无权扩大权限；子 Agent 工具受限。[L6:93–101,246–271][L7:49–53] | 为每阶段产出最小上下文清单、文件摘要和预算；只开放经验证的辅助文件集合。Skill 要求网络、脚本或扩大目录时走独立授权，不能从提示语自动启用。测试恶意辅助路径、同名 Skill、超预算截断后的显式缺口。 |
| 用实际证据报告完成（待核对 pstack/Superpowers） | 验证前后要求干净 Git 和同一 HEAD；门禁签名变化失效；可要求独立 Agent 审查。[L5:83–105][L6:536–598,651–719] | 增加验收条件→检查→脱敏结果的结构化链接及产物摘要。门禁目前记录状态/耗时而非输出正文；不要让空泛 `evidence` 字符串充当行为证明。测试门禁过期、漏跑、审查版本不一致、超时均不能 accepted。 |
| 把经验固化成结构（待核对 pstack） | learning 按重复门禁失败/纠正/工具集合分类，批准后写笔记；不会自动生成可执行约束。[L10:6–50] | 使用候选→审查→实现→回归验证→版本发布的状态；只有产生并通过对应 lint/test/schema 等反例测试后才能称“已固化”。笔记只称候选，不自动升级 Skill 或改权限。 |
| 并发隔离不等于绕过工程策略 | Swarm 使用隔离 worktree 和集成门禁，但代码显式对 Git 调用关闭 hooks/signing。[L7:57–60,68–89] | 审查 1.2.0 的提交策略：隔离区也不应默默免除用户既有策略。明确授权或保留 hooks/signing；缺条件时阻断并报告，不以“隔离”推定许可。此项为本包代码发现，不归因于任何上游。 |

### 来源约束优先于提示词拼接

建议将目录项区分为 `declared / source-verified / license-reviewed / runtime-loaded / exercised` 等证据状态，避免一个“已集成”布尔值掩盖不同层级。可继续允许工作流在缺少可选 Skill 时运行，但必须明确报告降级；声称该集成已启用时则应 fail closed。

目前 registry 的 HEAD/clean/path 检查有价值，但仍需补足：[L4]

1. 确认 checkout 是预期仓库根目录、commit 对象可读、Skill 是该提交中的受跟踪 blob；拒绝目录冒充文件、被忽略的替代文件及辅助文件逃逸。记录 Skill 及辅助文件内容摘要。
2. 记录通过 gh 核验的来源证据；单独一个可修改的 remote URL 也不构成真实性证明。不读取凭据或将带认证信息的 URL 写入报告。
3. 固定完整 Skill 依赖闭包，包括同目录 references/templates、跨 Skill 引用、工具前提和许可文件，而非只复制 `SKILL.md`。
4. 运行时将阶段选择、互斥结果、实际加载的绝对路径/摘要、调用证据加入任务记录。现有 `exclusive` 是绑定顺序中首个通过者获选；`superpowers-tdd` 与 `addy-tdd`、Karpathy 与 Ponytail 分别互斥，不是四个 Skill 都会执行。[L1][L4:25–59]
5. 尊重 `disable-model-invocation` 和阶段限制。`selectSkills` 会拒绝禁止自动调用的 Skill；主会话自动选择仅在 development 或独立 review，不能把目录里写着 requirements/design/planning 当成这些阶段已执行。[L6:47–65,302–310] Matt 本地 `grill-with-docs` 就是必须显式处理调用权限与跨 Skill 依赖的实际例子。[M4]

## 6. 许可与分发：当前不能签署“已验证”

所有六项许可证都缺少对应固定提交的正文证据。MIT、Apache-2.0 标签必须与实际文件及其适用范围对应；分发时应保留适用的版权/许可文本，存在 NOTICE 时一并检查其要求。README 的许可声明可以作为线索，但不能假装已经归档了明确适用的完整许可证。

- `cursor/plugins` 的仓库级许可不自动解决其 pstack 子目录或 harness 副本的来源/许可问题。
- `multica-ai/andrej-karpathy-skills` 应分别记录仓库维护者、整理来源及许可证；不要写成 Karpathy 官方发布/授权，除非补到第一方证据。
- 本机 Matt 副本 README 自称 MIT，并说明复制了辅助文件、省略了部分上游基础设施；该陈述不建立其与登记 SHA 的一致性。[M1:56–76]
- 在证据补齐前，不建议将这些正文重新打包为“许可证已审查”的 1.2.0 分发资产。目录描述、能力路由、第一方原文件加载、实际工具调用是不同事实。

## 7. 给集成代理的真实本地文件位置

以下文件已实际读取；**可用于审阅和适配研究，不是已核验的固定提交 checkout，也不应直接登记成 `f72828...`**。对插件根目录执行 `git rev-parse --show-toplevel` / `--verify HEAD` 均失败；当前 registry 无法将它证明为固定上游版本。

插件根目录：`/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills`

- `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/codebase-design/SKILL.md`
  - 同目录实际存在 `DEEPENING.md`、`DESIGN-IT-TWICE.md`；不能只复制入口丢掉它们。
- `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/grill-with-docs/SKILL.md`
  - 跨 Skill 依赖：`/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/grilling/SKILL.md` 与 `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/domain-modeling/SKILL.md`；后者引用 `CONTEXT-FORMAT.md`、`ADR-FORMAT.md`，集成前还需核验这些依赖内容。[M6:62–74]
- `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/tdd/SKILL.md`
  - 同目录实际存在 `tests.md`、`mocking.md`。该 Skill 不在当前 Matt 两个登记项中，不能不经评估就增加绑定。

其余指定上游在本次授权定位范围内没有找到可用的已固定源码位置。第 2 节路径是历史仓库路径记录，不是现存本地源码目录。

### 最小端到端集成验收（后续任务，未执行）

1. 使用可用 gh 的环境核查固定 commit、完整树、入口/辅助文件/许可。API 示例：`gh api repos/obra/superpowers/commits/22f0b463e7a5e579904dd6211a520321035526f7`；`gh api 'repos/obra/superpowers/git/trees/22f0b463e7a5e579904dd6211a520321035526f7?recursive=1'`。检查树响应 `truncated`；文件与许可必须按相同 ref 获取，不混用 HEAD。以上命令本次没有运行。
2. 对 pstack 先用 `gh api repos/backnotprop/pstack` 与 `gh api repos/cursor/plugins` 获取身份信息，再按第 3 节补对应证据。不得从“请求 URL 看起来正确”推定已经认证。
3. 在不安装/执行上游脚本的条件下审核固定源码及依赖闭包，取得许可结论；后续取得用户允许后再准备检出。检查 `git rev-parse HEAD`、`git cat-file -t <sha>`、`git ls-tree <sha> -- <path>`、普通文件类型、干净状态及内容摘要；无对象就维持未验证。
4. 在隔离测试环境按本包要求由 Pi 显式加载原文件，登记同一 checkout。验证 kind/phase/互斥、自动调用权限、同名冲突、支持文件访问和实际 Skill 使用证据。[L6:47–65,302–310][L11:125–137]
5. 增加真实固定源契约测试与 Pi 端到端用例。当前 registry 测试写入 `synthetic fixture` 并 mock Git SHA/status，仅证明筛选逻辑，不证明原 Skill 可解析、可加载、可运行。[L12:24–49] 至少覆盖错误 SHA、dirty checkout、来源不明、缺辅助文件、无许可证据、依赖不可用和阶段误配的拒绝/降级路径。
6. 最终验收同时输出：来源版本、许可结论、加载路径/摘要、运行证据、程序约束的正反例。只有“读过理念”或“填了目录”不算集成；模型自述已执行也不替代外部验证。

## 8. 本次验证记录与引用索引

本次完成：目录和历史快照逐项对照、本地目录定位、Git 存在性核查、相关本包实现及实际 Matt 副本文本静态阅读。未运行上游代码、安装器、网络访问或项目测试；未修改锁值、配置或认证数据。原始文件 SHA-256（用于标识本次研究输入，不是远程真实性证明）：

- `skill-catalog.json`：`900d494f8d994eb683e26b5d9f6bc584f3d63b7981d584b3e975745a14d198fd`
- `catalog-source.json`：`b7416b669b93abd244c0b7ce95443f995dded005a6b5d38479b29e76be9311e1`

引用中的 `:行号` 对应研究时本地文件；后续代码更新可能改变行号。

### 本包与历史证据

- **[L1]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/config/skill-catalog.json`
- **[L2]** `/Users/xiong/Documents/Codex/2026-12-05/referenced-chatgpt-conversation-this-is-an-2/work/pi-runtime/catalog-research.py`，3–24 行：仓库映射、历史采集方法、保存格式。
- **[L3]** `/Users/xiong/Documents/Codex/2026-12-05/referenced-chatgpt-conversation-this-is-an-2/work/pi-runtime/catalog-source.json`，仅历史 SHA/路径记录。
- **[L4]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/extensions/skill-registry.mjs`
- **[L5]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/extensions/engine.mjs`
- **[L6]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/extensions/index.ts`，另参见 153–178 行门禁结果采集。
- **[L7]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/extensions/swarm.mjs`
- **[L8]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/package.json`
- **[L9]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/skills/dev-debug/SKILL.md`
- **[L10]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/extensions/learning.mjs`
- **[L11]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/INSTALL.md`，125–137 行：本包自述的来源列表及加载流程；不是上游许可证据。
- **[L12]** `/Users/xiong/Documents/Qoder/2026-12-06/3b66f0e9/pi-dev-workflow/tests/policies.test.mjs`

### 已安装 Matt 插件副本（非固定版本证明）

- **[M1]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/README.md`
- **[M2]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/plugin.json`
- **[M3]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/codebase-design/SKILL.md`
- **[M4]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/grill-with-docs/SKILL.md`
- **[M5]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/grilling/SKILL.md`
- **[M6]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/domain-modeling/SKILL.md`
- **[M7]** `/Users/xiong/.qoder/plugins/cache/mattpocock/mattpocock-skills/skills/tdd/SKILL.md`

## 1.5.0 评测项目依赖

扩展继续复用 Pi Coding Agent 1.8.0 的 Model Registry、RPC 与 SDK。评测运行模块用 Node 标准库与现有 Git/SDK 边界。 [Pi 扩展 API](https://docs.pi.dev/latest/extensions)

- React 示例固定 React 与 React DOM 19.2.3，MIT。它们及传递依赖的完整性值见 evaluation/projects/react/package-lock.json。 [React 服务端渲染](https://react.dev/reference/react-dom/server/renderToStaticMarkup)
- Java 示例固定 Spring Boot 3.2.4 父 POM 和 starter，Apache-2.0。测试使用 JDK 21.0.5 及 Maven 3.9.13，传递依赖由上游 POM 管理。 [Spring Boot 3.2.4](https://docs.spring.io/spring-boot/docs/3.2.4/reference/htmlsingle/)
- Python 示例使用标准库和 Python 3.9.6。Agent Browser 保持既有 0.45.0 固定版本。
