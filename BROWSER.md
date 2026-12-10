# 1.9.0 按需浏览器探索与正式验收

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
    "argv": ["/absolute/path/to/node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "4175", "--strictPort"],
    "inputs": ["package.json", "package-lock.json", "node_modules/vite/bin/vite.js"],
    "port": 4175,
    "ready": "/",
    "routes": ["/", "/settings"],
    "startupMs": 10000,
    "lifetimeMs": 75000
  }
}
```

动态服务由 Single 工作项按需启动，使用任务独立 CLI 会话。授权展示项目路径、Git 版本、命令、依赖指纹、地址、端口、时限和模型。工作流核实实际监听进程组及就绪响应，结束或取消时回收本任务的浏览器和服务。流程需要 `lsof` 和 `ps`，端口已占用时停止。正式 E2E 继续独立配置为项目门禁。页面和同源请求限制在浏览器层执行，开发服务及正式门禁进程使用本机权限。
