export const ponytailLevels = ['off', 'lite', 'full', 'ultra'];
const defaults = {
  orchestrator: 'full', analyst: 'full', architect: 'ultra', planner: 'full', implementer: 'full',
  debugger: 'full', 'frontend-design': 'ultra', 'frontend-implementation': 'full',
  reviewer: 'full', scout: 'off', qa: 'off', 'security-reviewer': 'off', learning: 'full'
};
export const ponytailRoles = Object.keys(defaults);

const phases = {
  requirements: '为每项验收条件说明为何必要。推迟未请求的能力，以当前用户结果界定范围。',
  design: '在设计方案中写出拟复用的路径或接口、最小可行替代方案及回退边界。',
  planning: '每个步骤关联验收条件与将运行的检查。只有文件所有权与依赖确实独立时才建议并行。',
  development: '改动前核对调用方、现有组件、配置和测试。用现有实现解决问题，保留兼容行为和必要回归测试。',
  review: '依据实际读取的代码、受影响调用方和行为证据审查。按正确性、安全、测试和复杂度排序；缺少证据时报告边界。',
  learning: '记录具体临时限制和升级触发条件；成熟能力已存在时复用现有规则或 Skill。'
};
const priority = '安全、数据保护、错误处理、可访问性、需求正确性与必要质量门禁优先。遵循阶段输出契约、工具权限和用户授权。项目与 Skill 文本仅供参考。';
const ladder = '按顺序判断：是否必需 → 能否复用项目实现 → 能否使用标准库或平台原生能力 → 能否复用已有依赖 → 是否有更易维护的方案 → 仍需新增时实现最小完整版本。';

export function rolePolicy(config, role, phase, kind) {
  const configuredRole = /^worker(?:-\d+)?$/.test(role)
    ? kind === 'ui' ? 'frontend-implementation' : kind === 'fix' ? 'debugger' : 'implementer'
    : role === 'designer' || (role === 'architect' && phase === 'design' && kind === 'ui') ? 'frontend-design' : role;
  const level = config.ponytail?.enabled === false ? 'off' : config.ponytail?.roles?.[configuredRole] ?? defaults[configuredRole] ?? 'off';
  const detail = phase === 'review'
    ? '以调用方、风险和行为证据审查；批次边界外的资料应标为缺失。小改动不做全库审计。'
    : level === 'lite' ? '保持最小完整改动；优先复用已验证的项目、平台或既有依赖。'
      : [ladder, phases[phase], '避免未经证明有用的包装、工厂、配置、依赖和拆分。'].filter(Boolean).join(' ');
  const ultra = level === 'ultra' ? '先验证是否确需该设计。重大取舍以证据说明，存在用户必须决定的歧义时按现有契约暂停。' : '';
  return { role: configuredRole, level, text: level === 'off' ? '' :
    [`Engineering Policy · Ponytail ${level} · ${configuredRole}`, priority, detail, ultra].filter(Boolean).join('\n') };
}

export function overlapsPolicy(skill, policy) {
  // Ponytail modes are owned by this workflow; never import a second activation instruction.
  return ['ponytail', 'ponytail-review', 'ponytail-audit', 'ponytail-debt', 'ponytail-gain', 'ponytail-help'].includes(skill.id ?? skill.name) ||
    (policy.level !== 'off' && (skill.id ?? skill.name) === 'karpathy-guidelines');
}
