'use strict';

const { planMigration, digest } = require('../lib/app/form-layout-migration');
const { dividerFields } = require('../lib/app/services/form-dividers');
const { buildFormSchema, compileFormDefinition } = require('../lib/app/services/form-compiler');
const legacy = require('../lib/app/create-form')._private;
const { unwrapPermitPackagePage } = require('../lib/permission/permit-package-service');
const field = (id, props = {}) => ({ componentName: 'TextField', id: `node-${id}`, props: { fieldId: id, label: id, ...props } });
const group = (id, children, props = {}) => ({ componentName: 'PageSection', id: `node-${id}`, condition: true,
  props: { fieldId: id, title: id, ...props }, children });
const snapshot = (nodes, packages = []) => ({ formMode: 'form', schema: { pages: [{ id: 'FORM_1', componentsTree: nodes }],
  actions: { source: 'business code' } }, packages });
const rule = (id, value = 'FORM_FIELD_HIDDEN', componentName = 'PageSection') => ({ label: id, fieldName: id, componentName, value });
const pkg = fieldStatus => ({ packageUuid: 'P1', fieldPermit: JSON.stringify({ fieldRange: 'CUSTOM', fieldStatus }),
  roleData: { include: [{ roleType: 'PERSONS', roleValue: 'test' }] }, dataPermit: { dataRange: 'FORMULA' },
  operatePermit: { operations: { OPERATE_VIEW: true } }, customButtonPermit: [], viewData: { all: 'n', viewUuids: ['V1'] } });

test('replaces nested native groups, preserves all business field identities and order without mutating input', () => {
  const before = snapshot([group('g', [field('a'), group('inner', [field('b')]), field('c')]), field('d')]);
  const hash = digest(before);
  const plan = planMigration(before, 'light-left-bar');
  expect(plan.canApply).toBe(true);
  expect(plan.schema.pages[0].componentsTree.map(n => n.props.fieldId)).toEqual(['g', 'a', 'inner', 'b', 'c', 'd']);
  expect(plan.schema.pages[0].componentsTree[0]).toMatchObject({ componentName: 'Divider', id: 'node-g', props: { type: 'light-left-bar' } });
  expect(plan.schema.actions).toEqual(before.schema.actions);
  expect(plan.schema.pages[0].componentsMap).toContainEqual({ package: '@ali/vc-deep-yida', componentName: 'Divider' });
  expect(digest(before)).toBe(hash);
});

test('propagates hidden and device limits without widening an existing child restriction', () => {
  const plan = planMigration(snapshot([group('g', [field('a', { visibility: ['MOBILE'] })], { behavior: 'HIDDEN', visibility: ['PC'] })]));
  expect(plan.schema.pages[0].componentsTree[1].props).toMatchObject({ behavior: 'HIDDEN', visibility: [] });
});

test('a role-specific hidden parent restricts every descendant and preserves all unrelated permission dimensions', () => {
  const original = pkg([rule('g'), rule('a', 'FORM_FILED_EDIT', 'TextField'), rule('inner', 'FORM_FIELD_VIEW')]);
  const before = snapshot([group('g', [field('a'), group('inner', [field('b')])])], [original]);
  const plan = planMigration(before);
  expect(plan.canApply).toBe(true);
  const after = plan.packages[0];
  expect({ ...after, fieldPermit: null }).toEqual({ ...original, fieldPermit: null });
  const rules = JSON.parse(after.fieldPermit).fieldStatus;
  expect(rules).toContainEqual(rule('g', 'FORM_FIELD_HIDDEN', 'Divider'));
  expect(rules).toContainEqual(rule('inner', 'FORM_FIELD_HIDDEN', 'Divider'));
  expect(rules).toContainEqual(rule('a', 'FORM_FIELD_HIDDEN', 'TextField'));
  expect(rules).toContainEqual(rule('b', 'FORM_FIELD_HIDDEN', 'TextField'));
  expect(JSON.parse(original.fieldPermit).fieldStatus).toHaveLength(3);
});

test.each([
  ['condition', node => { node.condition = { type: 'JSExpression', value: 'state.show' }; }],
  ['event', node => { node.props.onChange = 'business'; }],
  ['visibility', node => { node.props.visibility = 'PC'; }],
  ['missing ID', node => { delete node.props.fieldId; }],
  ['malformed children', node => { node.children = {}; }],
])('blocks unsafe %s instead of silently dropping control semantics', (_, change) => {
  const node = group('g', [field('a')]); change(node);
  expect(planMigration(snapshot([node])).canApply).toBe(false);
});

test('blocks source references and process node permission migration', () => {
  const before = snapshot([group('g', [field('a')])]);
  before.schema.actions.source = "this.$('g').hide()";
  expect(planMigration(before).blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'GROUP_REFERENCE_REQUIRES_REVIEW' })]));
  before.schema.actions.source = 'business'; before.formMode = 'process';
  expect(planMigration(before).blockers).toContainEqual({ code: 'PROCESS_PERMISSIONS_REQUIRE_REVIEW' });
});

test('blocks aliases and declarative field references as well as raw IDs', () => {
  const before = snapshot([group('g', [field('a')])]);
  before.schema.pages[0].componentAlias = { items: [{ fieldId: 'g', alias: 'businessGroup' }] };
  before.schema.actions.source = "this.$('businessGroup').hide()";
  expect(planMigration(before).canApply).toBe(false);
  before.schema.actions.source = 'business';
  before.schema.rules = [{ source: { fieldId: 'g' } }];
  expect(planMigration(before).blockers).toEqual(expect.arrayContaining([
    expect.objectContaining({ pointer: '/rules/0/source/fieldId', code: 'GROUP_REFERENCE_REQUIRES_REVIEW' }),
  ]));
});

test('no group is a no-op; incomplete or unknown permission contracts cannot be guessed', () => {
  const before = snapshot([field('a')]);
  expect(planMigration(before)).toMatchObject({ groups: [], canApply: true, schema: before.schema });
  expect(planMigration(snapshot([group('g', [field('a')])], [{ fieldPermit: '{' }])).canApply).toBe(false);
});

test('migration permission inventory distinguishes explicit empty results from missing data', () => {
  expect(unwrapPermitPackagePage({ success: true, content: { formPermit: [] } }, { requireCompleteShape: true })).toEqual([]);
  expect(() => unwrapPermitPackagePage({ success: true, content: {} }, { requireCompleteShape: true })).toThrow();
  expect(() => unwrapPermitPackagePage({ content: { formPermit: [] } }, { requireCompleteShape: true })).toThrow();
});

test('group annotations and repeated titles retain exact input order and existing Dividers', () => {
  const fields = [{ type: 'TextField', label: '甲', group: 'A' }, { type: 'TextField', label: '乙', group: 'B' },
    { type: 'TextField', label: '丙', group: 'A' }];
  expect(dividerFields(fields).map(f => f.title || f.label)).toEqual(['A', '甲', 'B', '乙', 'A', '丙']);
});

test.each([['create', legacy.buildFormSchema], ['process compiler', buildFormSchema]])('%s legacy layout aliases generate Dividers without containers', (_, build) => {
  const schema = build('Test', [{ type: 'TextField', label: 'Name', group: 'Basic' }], 'FORM_1', 'corp', 'APP_1', 'section');
  expect(JSON.stringify(schema)).toContain('Divider');
  expect(schema.pages[0].componentsMap).toContainEqual({ package: '@ali/vc-deep-yida', componentName: 'Divider' });
  expect(JSON.stringify(schema)).not.toMatch(/SectionContainer|CardContainer|PageSection/);
});

test.each(['PageSection', 'SectionContainer', 'CardContainer'])('new form compiler refuses %s before a remote call', type => {
  expect(() => compileFormDefinition({ formTitle: 'Test', fields: [{ type, label: 'x' }] })).toThrow();
  expect(() => legacy.validateFormFieldDefinitions([{ type, label: 'x' }])).toThrow();
});
