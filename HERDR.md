# 1.9.1 可选 Herdr 观察

## 1.9.1 本轮说明

本轮未重跑真实Herdr上游或核实新增通知接口；只保留现有自动化退化/项目隔离/生命周期测试。不新增虚构接口、不自动审批、不把持久旧状态当实时进程。Herdr缺失不阻断普通研发。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

Herdr 0.9.5 的官方 Pi 集成报告实际 Pane。工作流使用官方只读 `api snapshot` 和协议 22，按规范项目路径与 Pi Agent 的前台工作目录匹配。SDK Worker 在宿主 Pi 内运行，真实 Worker 状态显示在观察结果中。 [Herdr Agents](https://herdr.dev/tui/docs/agents/) · [Socket API](https://herdr.dev/tui/docs/socket-api/) · [官方集成](https://herdr.dev/tui/docs/integrations/)

- `/dev-observe` 读取当前可信项目。`/dev-observe --projects` 另外读取 `observeProjects` 明确列出的项目。结果区分实时、持久化及过期，提供实际匹配的 Workspace、Pane、角色和预算信息。
- 附加 `--notices` 可以在 Pi 中查看等待审批、预算暂停、执行失败、已验收和候选待审批的短提示。同一宿主会话按项目、任务和事件去重。只有来自实际运行的等待审批状态会显示为当前待处理。
- `herdr=off`、未安装、版本不符、socket 中断或 Pane 不匹配时使用 Pi 原生状态。
- 通过返回的 Workspace 或 Pane ID 人工定位。暂停、恢复、放弃与审批使用 Pi 原有命令。观察层无权更改验收结果。

按需在隔离 HOME 或明确选择的环境中运行官方 `herdr integration install pi`。插件安装无需 Herdr。

```sh
node scripts/test-herdr.mjs /absolute/herdr /absolute/pi /absolute/new-evidence-dir
```
