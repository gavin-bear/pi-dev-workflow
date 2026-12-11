---
name: rw-maintenance
description: 处理 Pi Dev Workflow 真实使用反馈或修改受保护行为时，维护 RW 合同、测试映射及验收证据。普通重构仅检查相关合同，不机械新增编号。
---

读取仓库根目录 REAL-WORLD-REGRESSIONS.md 和 config/rw-tests.json，识别当前问题对应编号及来源。保护最新实际行为，旧交互已被替代时不能恢复旧版本。

同一问题更新原编号；新的真实需求追加下一个稳定编号并记录来源、原问题、改进、保护行为、范围、测试、状态和证据。未知来源写 unknown，不创造反馈。添加覆盖可观察结果的正反例，维护 config/rw-tests.json。宿主夹具不能当成真实 Web，确定性 Provider 不能当成外部模型。

运行 npm run check:rw；PR 用 npm run check:rw -- --base <实际基线SHA>。合同语义变更或保护机制本身变化需要独立审查，检查器不能批准自己。记录命令、退出码及原始证据；输出 RW 影响和剩余实测缺口。只有已获得负责人批准且有替代行为和迁移说明时才能调整保护语义。
