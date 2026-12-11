# 1.9.1 独立审查（首次）

审查对象：工作分支当前 diff 与新增 RW 检查器、映射、CI、Skill。只读代码审查和隔离临时目录黑盒复现；未调用外部模型、未访问认证文件、未修改实现。此次结论：存在 3 项需要修复的问题，不能将当前新文件评测及 RW 保护标为完整通过。

## P1：忽略的新建文件不进入 Git 证据或版本身份

位置：`extensions/real-evaluation.mjs:204` 和 `:210`；`extensions/revision.mjs` 的 `ls-files --others --exclude-standard`。

`createFiles` 只检查目标不存在及安全路径，没有排除 Git ignore。最小复现：临时 Git 项目 `.gitignore` 包含 `generated/`，合同允许 `generated/new.mjs`，通过 `plainTools` 写入返回成功。随后 `captureRevision` 返回 `files: []` 且 `diffHash` 与创建前完全相同。真实代码变化不能被正式证据识别，门禁前后在该文件上的变化也不能触发版本身份不一致。建议在模型加载前拒绝被 Git ignore 的新建范围，并增加黑盒回归；或者显式将这些文件纳入所有版本捕获，但后者影响范围更大。

## P1：SDK 新建文件不能读取或返工，Workflow 具备此能力

位置：`extensions/real-evaluation.mjs:36`、`:46`、`:59`。

reader 只允许 `contract.files`；writer 对所有 `createFiles` 永久使用 O_EXCL。复现：首次创建 `new.mjs` 成功，随后 reader 返回 permission，writer 修正同文件返回 permission。Workflow 中 creating 是“获准创建且尚不存在”，因此新文件存在后可完整读取并修改。同任务、相同已批准范围却存在额外能力差异，新文件任务对照不公平。建议跟踪该工具自己成功创建的文件，只允许读取和完整读取后的修改，继续拒绝基线存在文件和未授权路径；以同一正反例验证两组。

## P2：删除所有真实回归测试仍能通过 RW 检查

位置：`scripts/check-rw.mjs:40`–`:43`。

检查器只验证每个映射文件存在并包含任意 `test(`。通过注入 read，将所有映射测试替换为 `import test from 'node:test'; test('noop',()=>{});`，其余合同和映射使用真实原文件，`checkRW` 返回 28 项、errors 为空。该规则能发现文件失效，但不能发现既有测试删除，无法完整满足“回归检查阻止历史退化”。建议从可信 base 读取测试定义，至少拒绝原有测试标题静默删除；正文变化仍须独立审查，不能靠标题推断语义等效。

## 已确认的正向行为及边界

- 真实评测仍在明确 confirm 后才加载 Agent 和发请求；拒绝授权路径仍留证。
- 创建范围经过明确合同字段、路径校验、O_EXCL/O_NOFOLLOW 和保护文件规则；已有测试和依赖配置继续受保护。
- `changes/` 子目录将原始修改证据与 evaluationRuns 顶层记录隔离。
- CI 可从 event base 提取独立检查器运行；初次引入时 base 没有检查器，保护仍依赖真实独立审查和管理员启用 CODEOWNER/分支保护。当前配置文件本身不等于已启用远端规则。
- 本次未进行真实 Provider、完整 Pi Web 或用户业务验收，不对这些项目给出通过结论。

## 复核补充

首轮 3 项修复方向均已进入源码，7 项 targeted tests 通过。随后发现两个边界，需要一起关闭：

1. 全局 Git ignore 与 sanitized env 不一致：隔离临时全局配置设置 `core.excludesFile`，该文件包含 `generated/`；使用评测的 sanitized Git env 时 check-ignore 判断未忽略，但宿主 env 的 captureRevision 返回 `files: []`。因此仅检查项目 .gitignore 不够，应断言每个实际存在的获准新文件必定纳入版本。
2. 新证据子目录 symlink：`extensions/real-evaluation.mjs` 原第 285 行的递归 mkdir 接受已有 `output/changes` 符号链接，随后 atomicJson 会沿父路径链接写出完整源码。应在发请求前创建/校验子目录为精确普通目录，保存前再校验，拒绝链接并使请求数保持零。

这些问题已向实施 Agent 通知。本记录目前是发现记录，不代表以上补充项已关闭。

## 第二轮复核：安全发现关闭

已只读重新检查当前实现并实际运行针对性测试。前述五个安全/公平性/RW 检查问题均已修复：

- 新建范围排除项目忽略路径，实际存在的新文件必须进入 revision.files，否则评测失败，不能 accepted。
- SDK reader 覆盖新建清单，created Set 限制只有自身创建成功的新文件才可在完整读取后修正。
- CLI 从可信 Git base 读取测试定义，原测试标题删除会失败；正文语义仍依靠独立审查和黑盒回归。
- 证据 changes 子目录在授权前及原始差异写入前验证 realpath 与普通目录身份，已有符号链接零请求拒绝。
- Workflow 的评测专用写入路径也拒绝链接解析目标不同的路径。

验证：`node --test tests/real-evaluation.test.mjs tests/rw-maintenance.test.mjs` 为 8/8、零失败/取消/跳过；`npm run check:rw` 为 28 项、errors 空；复制 config/tests/scripts/合同至没有 .git 的临时目录后，offline check 为 28 项、errors 空。rw-baseline.json 的 document 与 b0bd00c1522b8694811c486124fee074a63c8b1a 的 Git 原文逐字相同，其 SHA256 为 b442cb1963f2b6817487fb6ac2eb2a27a724ed8a0e037286525edb580e371a5a，匹配检查器固定值。

CI 的 trusted-base checker 复跑没有从工作树加载其实现依赖；首次引入的独立审查由本次记录补足。CODEOWNERS 和工作流仍需要管理员启用远端强制规则；本审查不表示远端规则已经配置。归档离线自校验不能抵抗同时修改检查器与固定哈希的攻击，应通过发布包外部 SHA256、可信来源和独立审查保护。

审查结论：在已审查安全与公平性范围内，没有剩余发布阻断发现。当前 Pi Web 脚本有一项需整改的测试进程退出等待问题（进程已退出时才注册 once exit 可能永久等待），已通知实施 Agent；不将未执行的完整宿主、Provider、用户项目或长期效果列为通过。

本次复核文件摘要：
- `extensions/real-evaluation.mjs`: `e00b1179cdf1ad562571492a9192dd0b7434ff988158c885cba84e173f76d9ab`
- `extensions/autopilot-runtime.mjs`: `65321ce69216222b879027cbb74a75d68fcc889ffdeaa97546c49e8c404f5bd6`
- `evaluation/project.mjs`: `ae1365dd7422d18f970afa570715ead74cc7935afd3c0a49d4a6d7cf4a8a5a53`
- `scripts/check-rw.mjs`: `8281dc99a01a05b24f0121d96fa505da348e7431508eaf13cbda28df73fb199a`
- `config/rw-baseline.json`: `b442cb1963f2b6817487fb6ac2eb2a27a724ed8a0e037286525edb580e371a5a`
- `config/rw-tests.json`: `b439190560ab54609318bae01de8a84caf40fea730326c602abf4bfcc3846266`
- `tests/real-evaluation.test.mjs`: `3198578bf77b77886b6b5025b09760a5c10424cd661ce458a1409f00530d7b19`
- `tests/rw-maintenance.test.mjs`: `19161891b92fb866ac7f63059fb16a019492db7ad41b1032f434f5796a8f1790`
- `.github/workflows/quality.yml`: `18b638f6e411d24089078bb355084b0e4135a30dc0911df1643d559ca20cc2c3`
- `.github/CODEOWNERS`: `d3451f3f5b423530e7eaec9dd3cc18f14a3747c642997b783944ddc9cecfd9a2`

## 最终字节复核与宿主证据

按最终源码再次只读复核。前一轮列出的 10 个核心文件哈希全部保持一致；未发现新增安全阻断。scripts/test-pi-web.mjs 已在 spawn 后立即注册 serverExit Promise，finally 向本次创建的宿主发出 SIGTERM 并在 5 秒后升级 SIGKILL，再等待同一 Promise，关闭了已退出进程丢失 exit 事件导致永久等待的问题。

已读取本轮原始 final-test.log：357 tests、357 pass、0 fail/cancelled/skipped；此项为独立核对实施 Agent 的原始执行日志，没有冒充本人重新运行完整套件。已读取 web-final-pass/receipt.json，确认固定 Pi Web host 2ca2638e95d3381ae7f4a6404a63b09f031be2f3、真实 Workflow 加确定性 Provider、externalRequests 为 0；记录包括最新斜杠菜单、首条 dev 达到 accepted 并刷新留存、Guided 等待审批时从实际 Web 停止整任务。

已视觉检查 narrow.png 和 stopped-approval.png。narrow.png 的侧边栏遮罩处于打开状态，只证明 390px 宿主截图；stopped-approval.png 展示 390px 下实际审批取消、任务暂停和恢复入口，聊天内容未被遮挡。不能以这两张图推断全部按钮位置、所有窄屏场景或 Q06 设计质量完成验收。真实 Provider、用户业务验收及长期效果仍在本审查范围外。

以下是最终复核字节 SHA256：
- `extensions/real-evaluation.mjs`: `e00b1179cdf1ad562571492a9192dd0b7434ff988158c885cba84e173f76d9ab`
- `extensions/autopilot-runtime.mjs`: `65321ce69216222b879027cbb74a75d68fcc889ffdeaa97546c49e8c404f5bd6`
- `evaluation/project.mjs`: `ae1365dd7422d18f970afa570715ead74cc7935afd3c0a49d4a6d7cf4a8a5a53`
- `scripts/check-rw.mjs`: `8281dc99a01a05b24f0121d96fa505da348e7431508eaf13cbda28df73fb199a`
- `config/rw-baseline.json`: `b442cb1963f2b6817487fb6ac2eb2a27a724ed8a0e037286525edb580e371a5a`
- `config/rw-tests.json`: `b439190560ab54609318bae01de8a84caf40fea730326c602abf4bfcc3846266`
- `scripts/test-pi-web.mjs`: `9202822bcdb98874fb25be2bd94d6ea9a9a9ca4cba7843288e91f7796c2e4e11`
- `tests/real-evaluation.test.mjs`: `3198578bf77b77886b6b5025b09760a5c10424cd661ce458a1409f00530d7b19`
- `tests/rw-maintenance.test.mjs`: `19161891b92fb866ac7f63059fb16a019492db7ad41b1032f434f5796a8f1790`
- `.github/CODEOWNERS`: `d3451f3f5b423530e7eaec9dd3cc18f14a3747c642997b783944ddc9cecfd9a2`
- `.github/workflows/quality.yml`: `18b638f6e411d24089078bb355084b0e4135a30dc0911df1643d559ca20cc2c3`
- 证据 `evidence/1.9.1/logs/final-test.log`: `5bebba8cefa7b993cebf9892b10933dd5dc0b2152b5624eea8ea9e2585b82895`
- 证据 `evidence/1.9.1/web-final-pass/receipt.json`: `109a806e8cab33a2120beba52fdf8e1a86ead3f3bace3781d0559da643a4ba00`
- 证据 `evidence/1.9.1/web-final-pass/narrow.png`: `3b24289f3a84058990e1ca8294ca205b419c6ee7edccc4bb9dc2315b9e496c81`
- 证据 `evidence/1.9.1/web-final-pass/stopped-approval.png`: `c5f2467c77b203bca024edab4160c1005f4fe5ad07be2611bf28e265bcf87405`
