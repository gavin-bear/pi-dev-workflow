# 1.9.1 第三方依赖、版本锁与完整 Skill 清单

## 1.9.1 本轮说明

未新增npm依赖。官方单文件的隔离脚本评测使用真实Node>=22.19（PATH或PI_DEV_WORKFLOW_NODE），普通原生工作流不经过该选择器。单文件版本1.8.0/Bun1.4.4已实际验证。Python PTY验收脚本为可选测试工具。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

运行时与评测主流程为 Node 22.19.0+、Git 和 Pi 的原生 Model Registry / SDK，无新增必装 JavaScript 依赖。1.9.0 验收环境见 [验收记录](VALIDATION.md)。Playwright 与 Herdr 分别按下表选装。受管动态开发服务另需系统 `lsof` 和 `ps` 证明本机监听归属。项目浏览器复跑使用 [Playwright Cart](https://github.com/radekBednarik/playwright-cart/tree/256d7799cd7be04d6ec7aefd0f608c9bc692e855) 的固定 MIT 提交及原有测试，项目源码与浏览器本体均不随插件分发。

| 工具 | 来源及固定版本 | 完整性 | 安装与验证 |
| --- | --- | --- | --- |
| Pi Coding Agent | [Pi CLI / SDK](https://docs.pi.dev/latest/extensions) 1.8.0，MIT | 本机 Homebrew 可执行版本；未重分发 | 已装工具。真实 RPC、SDK、原生包管理通过。 |
| Playwright CLI | [Microsoft Playwright CLI](https://github.com/microsoft/playwright-cli/tree/c872a33cec77fa03c28fa7c6d1ad99d15d04ce42) 0.1.25，Apache-2.0 | npm 完整性与依赖见 evaluation/browser/package-lock.json；含 CLI 上游预发布 playwright 1.66.0-alpha-2026-11-18 | Node 20+，隔离目录 npm ci。官方 Skill 和许可证按上游固定。受限工具核对 npm 锁和三个执行模块的实际目录内容。 |
| Playwright Test | [Microsoft Playwright](https://github.com/microsoft/playwright/tree/be480cb5adbb37990e8c7042025ae2dedfdc330a) 1.65.2，Apache-2.0 | npm 依赖完整性见锁文件 | 稳定 Core 负责正式页面行为断言。 |
| Chrome for Testing | [Playwright 浏览器](https://playwright.dev/docs/browsers) 159.0.8154.6，Chromium v1255 | 与 Playwright Test 1.65.2 的浏览器清单对应 | 独立缓存安装；双 CLI 使用同一版本。Chromium 及其第三方组件许可随上游发行。 |
| Agent Browser | [Vercel](https://github.com/vercel-labs/agent-browser/tree/0d418bb0eb2a9b581670bd6ac69f1d0d5e237554) 0.45.0，Apache-2.0 | Agent Browser Skill 文件哈希见目录下表；CLI 包完整性见历史研究及原锁 | 保留人工探索入口，运行时的 SDK 工具使用 Playwright CLI。 |
| Herdr | [Herdr v0.9.5](https://github.com/herdrdev/herdr/releases/tag/v0.9.5)，commit 2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01，Apache-2.0 | 官方 macOS arm64 资产 SHA-256 fb77c2232a05a8035421382c894392f4174e4e38a18e48af3dd0290157c3a7e2 | 官方独立资产或自有包管理器。protocol 22、上游 Pi 集成 v9 和隔离多项目验证。 |
| RTK / Graphify | config/skill-catalog.json | 锁定 Git 位置，按 CLI、engine 和仓库组件核对不同许可 | 可选，本次无新运行验收。 |

## Skill 固定目录

下表包含安装清单和注册项。所有标为固定导入或随包的内容对照 config/skill-catalog.json 中的哈希；未登记完整许可及文件锁的项不会自动导入。用户显式批准后只导入锁定的 Git 文件清单，不执行 Skill 的安装脚本。

| ID / 名称 | 官方或分发来源 | Commit / 许可证 | 登记状态及依赖 |
| --- | --- | --- | --- |
| superpowers-debug / systematic-debugging | [obra/superpowers](https://github.com/obra/superpowers) | `22f0b463e7a5e579904dd6211a520321035526f7` / MIT | 固定导入 / 无 CLI 依赖 |
| superpowers-tdd / test-driven-development | [obra/superpowers](https://github.com/obra/superpowers) | `22f0b463e7a5e579904dd6211a520321035526f7` / MIT | 固定导入 / 无 CLI 依赖 |
| matt-grill / grill-with-docs | [mattpocock/skills](https://github.com/mattpocock/skills) | `f72828b1963140a33111a18bb3c4c64ebac305bc` / MIT | 固定导入 / 无 CLI 依赖 |
| matt-design / codebase-design | [mattpocock/skills](https://github.com/mattpocock/skills) | `f72828b1963140a33111a18bb3c4c64ebac305bc` / MIT | 固定导入 / 无 CLI 依赖 |
| pstack-blast-radius / blast-radius | [cursor/plugins](https://github.com/cursor/plugins) | `a19705b938adff9da71d626b13e8c7901370f8ef` / MIT | 固定导入 / 无 CLI 依赖 |
| pstack-work-evidence / show-me-your-work | [cursor/plugins](https://github.com/cursor/plugins) | `a19705b938adff9da71d626b13e8c7901370f8ef` / MIT | 固定导入 / 无 CLI 依赖 |
| karpathy-guidelines / karpathy-guidelines | [multica-ai/andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) | `2c606141936f1eeef17fa3043a72095b4765b9c2` / MIT declared in README | 仅登记 / 无 CLI 依赖 |
| ponytail / ponytail | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` / MIT | 随包 / 无 CLI 依赖 |
| addy-context / context-engineering | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) | `57d90c8b288b6d87787e6451f24af6e095ef4488` / MIT | 固定导入 / 无 CLI 依赖 |
| addy-tdd / test-driven-development | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) | `57d90c8b288b6d87787e6451f24af6e095ef4488` / MIT | 固定导入 / 无 CLI 依赖 |
| modern-web / modern-web-guidance | [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | `9eb7c2884b645e85d6da1731fcaa96f5146f01a6` / Apache-2.0 | 固定导入 / node, npm |
| ui-ux / ui-ux-pro-max | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | `d13dcbe5d2ebc8c31b9bc140614fe3ca55e2634f` / MIT | 固定导入 / python3 |
| impeccable / impeccable | [pbakaus/impeccable](https://github.com/pbakaus/impeccable) | `fd00b34ef636a3b69b82e500b18370664dc9274e` / Apache-2.0 | 固定导入 / node |
| agent-browser / agent-browser | [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) | `0d418bb0eb2a9b581670bd6ac69f1d0d5e237554` / Apache-2.0 | 固定导入 / agent-browser |
| graphify / graphify | [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify) | `32836e2b92d7e5e65f709f6d920e4c13af5e59f6` / Apache-2.0 / MIT – check component | 仅登记 / graphify |
| ponytail-review / ponytail-review | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` / MIT | 随包 / 无 CLI 依赖 |
| ponytail-audit / ponytail-audit | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` / MIT | 随包 / 无 CLI 依赖 |
| ponytail-debt / ponytail-debt | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` / MIT | 随包 / 无 CLI 依赖 |
| ponytail-gain / ponytail-gain | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` / MIT | 随包 / 无 CLI 依赖 |
| ponytail-help / ponytail-help | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` / MIT | 随包 / 无 CLI 依赖 |
| obsidian-markdown / obsidian-markdown | [obsidianmd/obsidian-skills](https://github.com/obsidianmd/obsidian-skills) | `9c9560a870fd490b0e1a847f2c8401a50e2d931d` / MIT | 固定导入 / 无 CLI 依赖 |
| playwright-cli / playwright-cli | [microsoft/playwright-cli](https://github.com/microsoft/playwright-cli) | `c872a33cec77fa03c28fa7c6d1ad99d15d04ce42` / Apache-2.0 | 上游原版供审阅 / SDK 路由使用受控改写与实际工具 |

核心自带 dev-feature、dev-debug、dev-ui、dev-review、dev-verify。调度按任务、阶段、角色及互斥组校验。安装、加载、注入、应用和效果分别取证。浏览器并不获得额外工具权限。

pstack 当前固定到 cursor/plugins 的明确分发文件，其同第一方仓库的关系仍未核实。Karpathy 目录的 MIT 来自上游声明；Graphify 必须核对所用组件。1.2.0 研究、旧锁和项目试验背景见 [历史研究](UPSTREAM-RESEARCH.md)。

Playwright CLI 官方 Skill 中包含获取会话 Cookie 的示例，现有敏感文本规则会拦截其全文；将官方内容锁定在 sourceLock 供人工核对，运行时只向明确授权的 SDK 角色注入包内受控指引，实际 CLI 操作与 Skill 注入分别记录。

### 浏览器执行依赖复核

可选浏览器依赖在包内 `evaluation/browser` 用 `npm ci --ignore-scripts --no-audit --no-fund` 清洁安装。锁文件使用 npm 官方仓库，版本和 tarball integrity 保持不变。独立评测记录锁文件、稳定 Playwright Core 实际目录内容 SHA-256、执行器内容哈希及 Chrome 启动器 SHA-256。标准 macOS Chrome 布局还记录主 Framework 的真实路径、inode、大小与纳秒时间戳。系统浏览器和插件安装目录仍依赖可信来源。本功能不穷举 Chrome Helper、系统库或操作系统动态依赖。升级依赖后重启 Pi，重新评测和批准候选。
