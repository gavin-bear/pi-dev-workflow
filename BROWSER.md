# 1.9.1 按需浏览器探索与正式验收

## 1.9.1 本轮说明

真实固定Pi Web加载实际workflow的最终11场景见evidence/1.9.1/followup/web-final。记录实际gate PID退出、Provider AbortSignal、两次宿主重启、保持预算/调用/阶段产物、不重放开发及过期卡片隔离；最终390px截图关闭侧栏遮罩。旧审批响应HTTP200被忽略，当前pending未改变。

历史说明与证据等级保留如下；本轮事实以 [交付报告](evidence/1.9.1/REPORT.md) 为准。

Playwright CLI 0.1.25 用于开发探索，Playwright Test / Core 用于正式行为门禁。Agent Browser 0.45.0 保留人工探索入口。普通后端与 CLI 任务无须选装浏览器。 [Playwright CLI 固定版本](https://github.com/microsoft/playwright-cli/tree/c872a33cec77fa03c28fa7c6d1ad99d15d04ce42) · [Playwright Test](https://playwright.dev/docs/test-cli) · [Agent Browser](https://github.com/vercel-labs/agent-browser)

从解压目录选装锁定依赖。Chrome 使用可信安装中的真实绝对路径。

```sh
npm --prefix evaluation/browser ci --ignore-scripts --no-audit --no-fund
```

```json
{
  "projects": {
    "/absolute/project": {
      "profile": "fullstack",
      "capabilities": { "browser": "auto", "visual": "auto", "herdr": "auto" },
      "browser": {
        "chrome": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "files": ["web/index.html"]
      }
    }
  }
}
```

Auto 或 Guided 仅在工作项符合权限和预算时请求浏览器授权。静态探索处理明确批准的自包含 HTML，启动临时 127.0.0.1 服务和独立 Chrome 会话。支持打开、快照、点击、填写、按键、内容检查、Console/网络统计和本地截图。单次会话最多 12 次操作。快照是限长的不可信文本。截图保存在项目状态目录的 `browser-artifacts/<task-id>`。实际操作和清理见 `/dev-state --audit`。

项目 E2E 继续通过现有 gate 的 argv 执行。对自定义包装器声明 `"capability": "browser"`。`--require-browser=web-ID` 将已批准的固定回归检查纳入当前任务。两条路径都保留正式门禁、版本与独立审查。候选失效或依赖丢失时，恢复同一合同或在新任务中批准新版合同。

```sh
node scripts/test-browser-reliability.mjs /absolute/Chrome /absolute/new-evidence-dir
node scripts/test-specialties.mjs /absolute/pi /absolute/java /absolute/Chrome /absolute/new-evidence-dir
```

## 动态项目

在 `projects[绝对项目路径].browser` 中保留 `chrome`，将 `files` 配为本任务匹配的准确前端源文件，并增加 `server`。`argv` 首项为绝对可执行文件路径。服务器必须监听 `127.0.0.1` 的指定端口，`ready` 返回实际成功响应，`routes` 列出允许模型直接打开的路由。`inputs` 固定启动脚本、构建配置和依赖锁，须排除在任务写入范围之外。

```json
{
  "chrome": "/absolute/path/to/Chrome",
  "files": ["src/App.jsx"],
  "server": {
    "argv": ["/absolute/path/to/node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "{port}", "--strictPort"],
    "inputs": ["package.json", "package-lock.json", "node_modules/vite/bin/vite.js"],
    "port": 4175,
    "ready": "/",
    "routes": ["/", "/settings"],
    "startupMs": 10000,
    "lifetimeMs": 75000
  }
}
```

动态服务由 Single 或隔离 Worker 工作项按需启动，使用任务独立 CLI 会话。授权展示项目路径、Git 版本、命令、依赖指纹、地址、端口、时限和模型。工作流核实实际监听进程组及就绪响应，结束或取消时回收本任务的浏览器和服务。流程需要 `lsof` 和 `ps`，默认端口已占用时停止。正式 E2E 继续独立配置为项目门禁。页面和同源请求限制在浏览器层执行，开发服务及正式门禁进程使用本机权限。


## Worker 隔离与已有服务

Worker 创建实际工作树后才生成动态计划，每个 Worker 分配单独端口，展示实际路径、版本、输入指纹和地址再逐项确认。审批按顺序显示，拒绝某项仅关闭该 Worker 的浏览器能力；原工作项仍受既有读写与验收规则约束。超时或停止会取消当前待审批，排队项不再显示，模型尚未发送时按零请求结算。

`argv` 的端口参数使用 `{port}`（执行前替换），或由启动脚本读取 `PORT`。Worker 不支持把配置端口写死在参数中；现有 Single 配置继续兼容。工作树必须自身具有启动依赖，缺失时明确失败，不能借用主工作树服务或修改主项目依赖。隔离是应用层工作树、进程和浏览器限制，不是 OS 沙箱。

Single 若需复用已运行服务，在 `server` 中显式增加 `"reuseExisting": true`。批准前核验已有监听只绑定 `127.0.0.1` 且进程工作目录等于当前项目；批准内容包含 PID 和启动身份。每次操作前复核监听身份、配置及启动输入；身份或输入变化后停止探索，重新审批新的计划。开启复用但没有有效现有服务时拒绝，不隐式启动替代服务。结束、取消及超时只释放引用，不向已有服务发停止信号。Worker 始终关闭该选项。

本轮真实Pi Web探索停止、实际runtime/Swarm/CLI三组Worker验收和本机复用服务正反例见 [补验报告](evidence/1.9.1/browser-followup/REPORT.md)。确定性Agent的接线证据不代表真实外部模型质量或用户业务验收。
