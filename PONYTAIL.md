# Pi Dev Workflow 1.3.0 的 Ponytail 集成

Ponytail 作为受管工作流的工程策略默认启用。策略跟随当前项目使用的工作流配置。主会话开发、Auto/Guided 各阶段 SDK Agent、独立审查及 Swarm Worker 都有明确的接入点。已有工作流状态、工具授权、门禁、审查覆盖和证据版本继续由运行时校验。

## 规则优先级

| 优先级 | 职责 |
| --- | --- |
| 1 | 以安全、隐私、数据保护、正确性、可访问性、用户要求及强制门禁约束最终结果 |
| 2 | 由阶段契约确定产物，权限策略确定文件、工具和 Provider，验证与审查使用实际证据 |
| 3 | Karpathy 侧重理解需求、目标和精准变更。Ponytail 侧重复用及最小完整实现。两者重叠的最小变更规则统一由工程策略提供 |
| 4 | Superpowers 侧重流程和测试驱动，Matt Pocock 侧重需求与设计，Poteto/pstack 侧重调度、影响和证据，Addy Osmani 侧重生产工程规范。可选 Skill 仍按任务、阶段、版本、权限和互斥组筛选 |

先确认需求必要性，依次检查项目现有实现、标准库与平台、现有依赖、更易维护的实现，最后才写最小完整代码。需求记录必要范围，设计核对可复用入口和回退，计划将工作与验收条款对应，开发追踪使用方和必要的回归，审查在允许的上下文中核对行为、调用关系、风险与复杂度。仅在有具体收益时引入包装层、配置、依赖或服务拆分。保留仍有调用者的兼容层及已有业务行为，删除需要代码引用和验证证据。

## 配置级别

在 Pi Dev Workflow 配置文件中设置：

```json
{
  "ponytail": {
    "enabled": true,
    "roles": {
      "architect": "ultra",
      "frontend-implementation": "lite",
      "security-reviewer": "off"
    }
  }
}
```

| 角色键 | 默认级别 | 生效位置 |
| --- | --- | --- |
| `orchestrator` | full | 简单任务不会仅因 quality 就启动文字顾问。保留复杂重构、根因不明、独立模块和比较方案的路由。设为 off 恢复旧启发式 |
| `analyst`、`planner` | full | 需求与规划 SDK 调用 |
| `architect`、`frontend-design` | ultra | 通用设计与前端设计。Manual Arena 的架构审查也使用 architect |
| `implementer`、`debugger`、`frontend-implementation` | full | 按任务类型映射到主开发会话、SDK 或隔离 Worker |
| `reviewer` | full | 受限独立审查使用编排策略与 ponytail-review 核查要点 |
| `scout` | off | 现有显式 Advisor 入口，文字顾问的工具能力不变 |
| `qa`、`security-reviewer` | off | QA 由确定性门禁执行，未单独调度 QA Agent。安全审查仍走既有安全提示、权限与验收 |
| `learning` | full | 本地候选提取。相同工具列表本身不足以再次提名 Skill |

lite 提供简短约束，full 按阶段应用完整顺序，ultra 追加取舍与必要性核查，off 关闭该角色的 Ponytail 策略。将 `ponytail.enabled` 设为 `false` 可关闭整个集成的受管注入与调度策略，已配置的常规工程流程继续运行。后续命令或恢复时读取新配置，已产生的审计记录保留。

Auto/Guided 仍以一个实现 Agent 为默认，轻量任务合并前三阶段的模型调用，复杂任务保留完整阶段。阶段模型和验收所需的独立审查按原规则执行。显式 Advisor、已批准且文件归属互斥的 Swarm 仍可使用。全库审计只能由操作者单独发起。以上是 Pi Dev Workflow 自身的编排行为。

## 固定来源与 Skill 调度

上游版本 **5.3.3**，固定提交 `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10`。随包保留六个原始 `SKILL.md` 和 MIT 许可证，校验 SHA-256。六个文本无额外 npm 运行时依赖。项目不会加载上游 Pi 插件、生命周期 Hook 或基准运行器。 [固定提交](https://github.com/DietrichGebert/ponytail/tree/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10) · [固定版本 MIT 许可证](https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/LICENSE)

| Skill | 调用位置 |
| --- | --- |
| `ponytail` | 该原文与 AGENTS.md 用于审阅工程策略。编译为需求、设计、规划、实现与调试规则，由各角色显式接收 |
| `ponytail-review` | 独立审查应用原文检查段。批次、覆盖、证据和 JSON 由工作流决定 |
| `ponytail-audit` | `/dev-ponytail audit src` 或 `/dev-ponytail audit 全库`，必须确认。范围限制新增文件工具读取。主会话已有上下文仍对其 Provider 可见 |
| `ponytail-debt` | `/dev-debt <JSON>` 登记已验收版本的临时方案，`/dev-ponytail debt` 查当前任务记录。工作流仅保存显式提交的信息 |
| `ponytail-gain` | `/dev-ponytail gain` 指向来源、包内实测及随附上游说明 |
| `ponytail-help` | `/dev-ponytail help` 显示配置与可用命令 |

上游 Pi 扩展登记 `/ponytail*` 命令，并在 `before_agent_start` 写入系统提示段，旧宿主回退为拼接；它还管理宿主会话状态。本包通过独立 SDK 调用直接设置系统提示，Manual 通过已有的受管主会话入口注入。主会话检测到上游原生命令或已加载 Ponytail Skill 时会拒绝启动，避免重复激活。若已安装上游包，请在该工作流的 Pi 会话停用上游扩展及单独载入的 Ponytail Skill。其它 Skill 继续通过普通 Pi 或 Registry 管理。 [上游 Pi 扩展](https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/pi-extension/index.js) · [上游部署说明](https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/INSTALL.md)

## Obsidian 技术债

配置好现有 `obsidian.workspace`、`vault`、`project`，在当前任务到达 `accepted` 后运行：

```text
/dev-debt {"file":"src/button.ts","line":42,"solution":"复用固定标签","limitation":"暂不支持动态词条","reason":"本次仅修改固定标签","upgradeWhen":"项目确认多语言需求时","status":"open"}
```

任务 ID、已验收 Git 版本、diff 哈希、门禁签名、验证轮次与门禁退出码由程序填充。文件必须出现在已验收的变更中，行号必须存在。确认前后均核对版本。Auto/Guided 若以未提交变更验收，请在提交前登记，否则版次将变化。Obsidian Vault 若放在工作区内，须避免笔记进入本项目的 Git 工作区差异。

可用状态为 `open`、`planned`、`resolved`。重复提交相同记录去重，变化的状态生成新的历史记录。笔记写入同一项目的 Vault 文件夹，保留历史，不自动重写业务代码、不扫描全库，也不自动将笔记注入模型。

## 上游研究与项目评测

已阅读固定提交中的 AGENTS.md、六个专业 Skill、INSTALL.md、Pi 入口及其测试，并核对了单次完成与 agentic 两种上游测法。上游 agentic 评测使用同模型、同任务的有无 Skill 配对运行，在预置代码库比较实际产物。正确性与安全用实测门禁，源代码量与测试覆盖分开计量，复杂度另有审查 rubric。本包采用配对理念，独立报告本地 Pi 结果。 [上游短样本评测](https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/benchmarks/README.md) · [上游 agentic 方法](https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/benchmarks/agentic/README.md)

本项目记录与复验方式见 [Ponytail 对照评测](evaluation/ponytail-comparison.md)。
