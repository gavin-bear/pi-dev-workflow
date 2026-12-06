// Fixed, trusted inputs for the offline Pi RPC harness. The project receives
// only baseline files. The deterministic Provider reads its fixture actions here.
export const baselineFiles = {
  'caption.ts': 'export const caption: string = "Submit";\n',
  'cart.ts': 'export const total = (items: number[]) => items.length;\n',
  'slug.ts': 'export const slug = (text: string) => text.toLowerCase();\n',
  'discount.ts': 'export const discount = (total: number) => total;\n',
  'checkout.ts': 'import { discount } from "./discount.ts";\nexport const checkout = (total: number) => discount(total);\n',
  'name.ts': 'export const name = (value: string) => value;\n',
  'tag.ts': 'export const tag = (value: string) => value;\n',
  'permission.ts': 'export const canEdit = (_role: string) => true;\n',
  'form.ts': 'export const submit = (value: string) => value;\n',
  'settings.ts': 'export const maxRetries = 0;\n'
};

export const scenarios = {
  copy: { task:'Update button caption from Submit to Continue', focus:'caption.ts',
    edits:{'caption.ts':'export const caption: string = "Continue";\n'} },
  feature: { task:'Implement cart total from the prices of all items',focus:'cart.ts',
    edits:{'cart.ts':'export const total = (items: number[]) => items.reduce((sum,price) => sum + price,0);\n'} },
  debug: { task:'Fix slug normalization regression on whitespace',focus:'slug.ts',redo:true,
    edits:{'slug.ts':'export const slug = (text: string) => text.trim().toLowerCase().replace(/ +/g,"-");\n'} },
  cross: { task:'Implement checkout discount across discount and checkout modules',focus:'discount.ts',
    edits:{'discount.ts':'export const discount = (total: number) => total >= 100 ? total - 10 : total;\n',
      'checkout.ts':'import { discount } from "./discount.ts";\nexport const checkout = (total: number) => Math.max(0,discount(total));\n'} },
  pair: { task:'Implement independent name and tag normalization modules',focus:'name.ts', independent:true,
    edits:{'name.ts':'export const name = (value: string) => value.trim();\n',
      'tag.ts':'export const tag = (value: string) => value.toLowerCase();\n'} },
  access: { task:'Fix authentication permission checks so only editors can edit',focus:'permission.ts',security:true,
    edits:{'permission.ts':'export const canEdit = (role: string) => role === "editor";\n'} },
  frontend: { task:'Implement frontend form behavior for valid and blank form submissions',focus:'form.ts',
    edits:{'form.ts':'export const submit = (value: string) => value.trim() ? "Saved: " + value.trim() : "Value required";\n'} },
  knowledge: { task:'Fix checkout retry settings using the team retry policy',focus:'settings.ts',knowledge:true,
    edits:{'settings.ts':'export const maxRetries = 3;\n'} }
};

export const knowledgeText = 'The team retry policy permits exactly three retries for checkout.';
export const suites = Object.fromEntries([
  ['matrix',{cases:Object.keys(scenarios),arm:'workflow'}],
  ['pair-single',{cases:['pair'],arm:'single'}],['pair-swarm',{cases:['pair'],arm:'swarm'}],
  ['pair-role-default',{cases:['pair'],arm:'role-default'}],['pair-role-split',{cases:['pair'],arm:'role-split'}],
  ['feature-plain',{cases:['feature'],arm:'plain'}],['feature-workflow',{cases:['feature'],arm:'workflow'}],
  ['debug-ponytail-on',{cases:['debug'],arm:'ponytail-on'}],['debug-ponytail-off',{cases:['debug'],arm:'ponytail-off'}],
  ['debug-skill-on',{cases:['debug'],arm:'skill-on'}],['debug-skill-off',{cases:['debug'],arm:'skill-off'}],
  ['knowledge-on',{cases:['knowledge'],arm:'knowledge-on'}],['knowledge-off',{cases:['knowledge'],arm:'knowledge-off'}],
  ['budget-stop',{cases:['pair'],arm:'budget'}]
]);
