# 1.5.1 浏览器选型与验收

本版推荐 Playwright CLI 进行探索，Playwright Test 执行可重复行为门禁。Agent Browser 0.45.0 保留兼容。在同一项目，同阶段只加载一个 browser 互斥组 Skill。官方 Playwright CLI Skill 已锁定供人工阅读，包含会话数据示例，当前不自动注入。CLI 成功、标题、截图以及模型声明分别是观察证据。正式验收要求已有门禁在当前 Git 版本实际成功。

## 复现

选装区位于 evaluation/browser，不影响普通 npm test 或 Pi 安装。先用 npm ci --ignore-scripts 安装该目录的锁定依赖，再使用其 playwright install chromium 安装浏览器；可通过 PLAYWRIGHT_BROWSERS_PATH 指定独立缓存。传入 Chrome for Testing 的实际可执行文件。需要比较 Agent Browser 时同时传入 0.45.0 二进制与同版本 skill-data。

~~~sh
npm --prefix evaluation/browser ci --ignore-scripts
evaluation/browser/node_modules/.bin/playwright install chromium
node scripts/test-browser-tools.mjs /绝对/Chrome /绝对/agent-browser /绝对/skill-data /绝对/新证据目录
node scripts/playwright-gate.mjs /绝对/Chrome / /绝对/新证据目录
~~~

两条 CLI 使用同一份 loopback 表单和 Chrome for Testing 159.0.8154.6，分开的 HOME、浏览器上下文和会话。Playwright CLI 首次失败的实际原因是 Unix socket 路径过长；设置短 PWTEST_SOCKETS_DIR 后通过。Agent Browser 和 Playwright CLI 均完成快照、定位、输入、点击、状态断言、Console、Page Error、截图与关闭。Playwright Test 真实断言空表单提示和有效提交。错误按钮、页面异常、HTTP 503 和超时均按预期失败。原始字节量和耗时见 commands.json；本实验未测模型 Token。

## 项目使用

已有 Playwright Test、Cypress 或其他 E2E 时，继续使用原项目的测试入口。通过现有 gates 配置批准 argv。需求阶段可设置 browserGate 为唯一的现有门禁名，结合页面交互和接口影响，不依赖关键词做最终判断。该字段进入验收合同。缺少所需门禁会停止工作流，门禁失败会返工或阻塞；集成和独立审查继续使用原流程。SDK Worker 权限未增加 Bash、浏览器会话或任意网络。没有必要行为门禁的任务无需准备浏览器。

示例中，探索观察到 Name、Save、status 是稳定定位点，以它们写成 evaluation/browser/form.spec.mjs。测试使用合成输入、真实页面状态、Console/Page Error 和正反例，截图和失败 Trace 仅保存在本地。此文件可作为待审阅的 Test 候选，采用、变更或执行前进入现有规划与门禁授权。本版未自动把探索录制转换为脚本，也未自动启用候选。

脚本测试的请求限制为确切 loopback origin，Playwright Test 禁用 Service Worker 并关闭 WebSocket；夹具 CSP 禁止连接。Agent Browser 初始及页面导航只允许 127.0.0.1。浏览器进程和主机依赖不受通用 OS 网络隔离保证。不要将截图或 Trace 默认发送给模型。浏览器安全保护保持启用。 [Playwright CLI](https://github.com/microsoft/playwright-cli/tree/c872a33cec77fa03c28fa7c6d1ad99d15d04ce42) · [Playwright Test](https://playwright.dev/docs/test-cli)
