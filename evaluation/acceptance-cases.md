# 1.2.0 验收用例

环境：macOS arm64、Node 24.13.0、Apple Git 2.50.1、官方 Pi 1.8.0。包内测试用 fixture Agent 替代外部 LLM，但使用真实临时 Git、文件与子进程。真实 Pi 用例使用确定性本地 fixture Provider。

| # | 强制场景 | 覆盖证据 | 层级 |
| --- | --- | --- | --- |
| 1 | 简单任务端到端 | `autopilot-runtime.test.mjs`「multiple requests per stage complete the real seven-phase happy path」；RPC `--auto --single` 到 accepted | 包内 + 真实 Pi 夹具 |
| 2 | 复杂功能 Swarm | `swarm.test.mjs` 22 项（2–8 Worker、所有权互斥、冲突、取消）；RPC 三 Worker 集成与 cherry-pick | 包内 + 真实 Pi 夹具 |
| 3 | 验证失败返工 | RPC 真实门禁 exit 7→修复→复验，`verificationRound: 2`；`orchestrator.test.mjs` 失败类别暂停 | 真实 Pi 夹具 |
| 4 | 高风险保护 | RPC `--auto --eco --single` 高风险拒绝→恢复→security 门禁 + security-reviewer；runtime 高风险路径拒绝与内容升级用例 | 包内 + 真实 Pi 夹具 |
| 5 | 模型故障转移 | RPC `fixture/fails`→`fixture/reviewer`；`model-routing.test.mjs` | 真实 Pi 夹具（合成故障） |
| 6 | Skill 自动选择 | `skill-source.test.mjs`、`workflow.test.mjs`；runtime 记录 contentHash 与 used | 包内 |
| 7 | 经验沉淀与复用 | `experience.test.mjs`；runtime「approved experience reaches the phase model and is recorded as used」；RPC Vault 保存与检索 | 包内 + 真实 Pi 夹具 |
| 8 | 中断恢复 | RPC 进程退出后 `/dev-resume` 复用产物；runtime 未结算预留计费、ownerPid 防重放 | 包内 + 真实 Pi 夹具 |
| 9 | 权限边界 | runtime 未授权文件在 Provider 请求前拒绝、未知写入不落盘、高风险路径拒绝；Manual Bash 与链接写入拒绝、批准及重启后风险；全批次审查预算、超预算仍保存有效 BLOCK；policies 测试 | 包内 + 真实 Pi 夹具 |
| 10 | 部署与回退 | `test-deploy.mjs` 隔离 HOME：首次/重复安装→更新失败恢复→更新→回退→卸载→doctor，保留设置与认证字节 | 真实 Pi 包管理 |

## 复现命令

```zsh
NODE=/path/to/node   # 24.13.0
$NODE --experimental-strip-types --disable-warning=ExperimentalWarning \
  --test --test-timeout=60000 pi-dev-workflow/tests/*.test.mjs
$NODE pi-dev-workflow/scripts/test-pi-rpc.mjs /absolute/path/to/pi
$NODE pi-dev-workflow/scripts/test-deploy.mjs /absolute/path/to/pi /path/to/1.1.0/pi-dev-workflow
```

场景 1–5、7–9 含真实 Pi 进程测试，模型和 Provider 故障均为本地确定性夹具。场景 6 为包内测试，场景 10 使用真实 Pi 包管理与临时配置。真实外部 Provider 的语义质量、费用与限流不在上述证据范围内。
