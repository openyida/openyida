'use strict';

const { buildSemanticAnalysis } = require('../lib/app/schema-semantic-analysis');

const field = (fieldId, props = {}, children = []) => ({
  componentName: children.length ? 'TableField' : 'NumberField', props: { fieldId, ...props }, children,
});
function inspect(children, actions = {}, formProps = {}) {
  const root = { componentName: 'FormContainer', props: formProps, children };
  const content = { actions, pages: [{ componentsTree: [root] }] };
  const snapshot = JSON.stringify(content);
  const output = buildSemanticAnalysis('APP_1', 'FORM_A', { content });
  expect(JSON.stringify(content)).toBe(snapshot);
  return output.semantics;
}

test('formula tokens use field IDs and table ancestry, not quoted literals, labels, or comments', () => {
  const formula = 'SUM(#{amount}) + 1 /* #{notAField} */ + IF(EQ("#{secret}", "x"), 1, 0)';
  const { fieldReferences } = inspect([
    field('items', {}, [field('amount', { label: '金额' }), field('tax', { formula: '#{amount} * 0.1' })]),
    field('mainAmount', { label: '金额' }),
    field('total', { formula, complexValue: { formula } }),
  ]);
  expect(fieldReferences.gaps).toEqual([]);
  expect(fieldReferences.evidence).toMatchObject([
    { kind: 'formula', access: 'read', fieldId: 'amount', tablePath: ['items'], ownerFieldId: 'tax', ownerTablePath: ['items'] },
    { kind: 'formula', fieldId: 'amount', ownerFieldId: 'total', ownerTablePath: [], appType: 'APP_1', formUuid: 'FORM_A' },
  ]);
  expect(JSON.stringify(fieldReferences)).not.toContain('secret');
});

test('unknown, ambiguous, dotted and external-scoped formulas never silently bind to a local name', () => {
  const { fieldReferences } = inspect([
    field('amount'), field('items', {}, [field('amount')]), field('n'),
    field('total', { formula: '#{amount}+#{notThere}+#{someTable.n}+${foreign}.n' }),
  ]);
  expect(fieldReferences.evidence).toEqual([]);
  expect(fieldReferences.gaps.map(g => g.reason)).toEqual(expect.arrayContaining([
    'duplicate_field_id', 'ambiguous_field', 'unknown_field', 'unresolved_formula_scope',
  ]));
});

test('duplicate table IDs prevent resolving either side of an otherwise unique child reference', () => {
  const { fieldReferences } = inspect([
    field('items', {}, [field('amount')]),
    field('items', {}, [field('tax', { formula: '#{total}' })]),
    field('total', { formula: 'SUM(#{amount})' }),
  ]);
  expect(fieldReferences.evidence).toEqual([]);
  expect(fieldReferences.gaps.map(g => g.reason)).toEqual(expect.arrayContaining([
    'duplicate_field_id', 'ambiguous_owner', 'ambiguous_field',
  ]));
});

test('association filters, display fields and fill rules distinguish source and destination forms', () => {
  const { fieldReferences } = inspect([
    field('amount'), field('items', {}, [field('item')]),
    field('source', {
      associationForm: { appType: 'APP_B', formUuid: 'FORM_B', mainFieldId: 'amount' },
      dataFilterRules: { rules: [
        { id: 'a', extValue: 'value', ruleValue: 'secret' },
        { id: 'b', extValue: 'field', ruleValue: 'amount' },
      ] },
      dataFillingRules: { mainRules: [{ source: 'price', target: 'amount' }],
        tableRules: [{ tableId: 'sourceItems', rules: [{ sourceFieldId: 'name', targetFieldId: 'item' }] }] },
    }),
  ]);
  expect(fieldReferences.gaps).toEqual([]);
  expect(fieldReferences.evidence[0]).toMatchObject({ kind: 'association', appType: 'APP_B', formUuid: 'FORM_B', tablePath: null });
  expect(fieldReferences.evidence.map(r => [r.formUuid, r.fieldId, r.access])).toEqual([
    ['FORM_B', 'amount', 'read'], ['FORM_B', 'a', 'read'], ['FORM_B', 'b', 'read'], ['FORM_A', 'amount', 'read'],
    ['FORM_B', 'price', 'read'], ['FORM_A', 'amount', 'write'], ['FORM_B', 'sourceItems', 'read'],
    ['FORM_B', 'name', 'read'], ['FORM_A', 'item', 'write'],
  ]);
  expect(fieldReferences.evidence.at(-2).tablePath).toEqual(['sourceItems']);
  expect(fieldReferences.evidence.at(-1).tablePath).toEqual(['items']);
  expect(JSON.stringify(fieldReferences)).not.toContain('secret');
});

test('serial number rules identify bound fields without interpreting fixed text', () => {
  const { fieldReferences } = inspect([field('x'), field('serial', { serialNumberRule: [
    { ruleType: 'form', formField: 'x' }, { ruleType: 'character', content: 'x' },
  ] })]);
  expect(fieldReferences.evidence).toMatchObject([{ kind: 'formula', fieldId: 'x', ownerFieldId: 'serial' }]);
});

test('linkage binds remote aggregate, matching dimension and local field with evidence paths', () => {
  const linkage = { data: { appType: 'APP_1', formId: 'FORM_VIEW', otherLinkageFieldId: 'stock',
    conditions: { rules: [{ otherFieldId: 'code', innerFieldId: 'sku' }] } } };
  const { fieldReferences } = inspect([field('sku'), field('lookup', {
    linkage, complexValue: { complexType: 'linkage', formula: linkage },
  })]);
  expect(fieldReferences.gaps).toEqual([]);
  expect(fieldReferences.evidence).toMatchObject([
    { formUuid: 'FORM_VIEW', fieldId: 'stock', ownerFieldId: 'lookup', kind: 'linkage' },
    { formUuid: 'FORM_VIEW', fieldId: 'code' },
    { formUuid: 'FORM_A', fieldId: 'sku', path: expect.stringContaining('conditions.rules[0].innerFieldId') },
  ]);
});

test('inspects actions statically and preserves real mutations without comments or string examples', () => {
  const source = `
    throw new Error('never execute this');
    export function change() {
      // this.$('x').setValue(0)
      const example = "this.$('x').hide()";
      this.$('x').setValue(this.$('y').getValue());
      this.$('x').setBehavior('READONLY');
      this.$('secret' + i).getValue();
      this.$(key).setValue('secret');
    }`;
  const result = inspect([field('x'), field('y')], { module: { source } });
  expect(result.actions.fieldMutations).toEqual([{ fieldId: 'x', operation: 'setValue' }, { fieldId: 'x', operation: 'setBehavior' }]);
  expect(result.fieldReferences.evidence.map(r => [r.fieldId, r.access])).toEqual([['x', 'write'], ['y', 'read'], ['x', 'control']]);
  expect(result.fieldReferences.gaps).toContainEqual({ path: 'actions.module.source', reason: 'dynamic_field' });
  expect(JSON.stringify(result)).not.toMatch(/secret|never execute/);
});

test('reads JS validation callback and form submit validation, without touching compiled source', () => {
  const param = { type: 'js', source: "function validateRule(value) {return value < getFieldValue('limit');}", compiled: 'secret' };
  const { fieldReferences } = inspect([field('limit'), field('amount', { validation: [{ type: 'customValidate', param }] })],
    {}, { validators: [{ source: 'LT(#{amount},0)', message: 'secret' }] });
  expect(fieldReferences.gaps).toEqual([]);
  expect(fieldReferences.evidence).toMatchObject([
    { kind: 'validation', fieldId: 'amount', ownerFieldId: null },
    { kind: 'validation', fieldId: 'limit', ownerFieldId: 'amount' },
  ]);
  expect(JSON.stringify(fieldReferences)).not.toContain('secret');
});

test('reads generated compare, conditional and custom validation bindings statically', () => {
  const source = `function validateRule(value) {
    var TARGET_FIELD_ID = "limit";
    var CONDITION = {"fieldId":"threshold"};
    var EXPRESSION = "getFieldValue('extra') + getFieldValue(key)";
    if (CONDITION) { getFieldValue(CONDITION.fieldId); }
    return value < getFieldValue(TARGET_FIELD_ID);
  }`;
  const { fieldReferences } = inspect([field('limit'), field('threshold'), field('extra'),
    field('amount', { validation: [{ type: 'customValidate', param: { type: 'js', source } }] })]);
  expect(fieldReferences.evidence.map(e => e.fieldId).sort()).toEqual(['extra', 'limit', 'threshold']);
  expect(fieldReferences.gaps).toEqual([expect.objectContaining({ reason: 'dynamic_field' })]);
});

test('resolves the generated rule in a real compiled form without scanning its literal field map as code', () => {
  const schema = require('../lib/app/services/form-compiler').compileFormDefinition({
    formTitle: '联动测试',
    fields: [
      { key: 'qty', type: 'NumberField', label: '数量' },
      { key: 'amount', type: 'NumberField', label: '金额' },
    ],
  }, { appType: 'APP_1', formUuid: 'FORM_A' }).schema;
  require('../lib/app/create-form')._private.applyFormRules(schema, [
    { type: 'set-value', on: '数量', target: '金额', value: 100 },
  ]);
  const { fieldReferences } = buildSemanticAnalysis('APP_1', 'FORM_A', { content: schema }).semantics;
  expect(fieldReferences.gaps).toEqual([]);
  expect(fieldReferences.evidence).toMatchObject([
    { kind: 'linkage', access: 'read', path: 'actions.module.source.OPENYIDA_RULES[0]' },
    { kind: 'linkage', access: 'write', path: 'actions.module.source.OPENYIDA_RULES[0]' },
  ]);
  expect(fieldReferences.evidence[0].fieldId).not.toBe(fieldReferences.evidence[1].fieldId);
});

test('inline JS events identify owner and source separately', () => {
  const { fieldReferences } = inspect([field('x'), field('y', {
    onChange: { type: 'JSExpression', value: "this.$('x').getValue()" },
  })]);
  expect(fieldReferences.evidence).toMatchObject([
    { ownerFieldId: 'y', fieldId: 'x', kind: 'script', access: 'read', path: expect.stringContaining('.onChange.value') },
  ]);
});

test.each([
  [{ module: { source: "this.$('secret').setValue(0)" } }, 'unknown_field'],
  [{ module: { compiled: 'secret' } }, 'missing_source'],
  [{ module: { source: "this.$('secret').setValue(" } }, 'unparsed_script'],
  [{ module: { source: "const a = this.$('x');" } }, 'unresolved_field_operation'],
])('reports incomplete script evidence without running a fallback %j', (actions, reason) => {
  const result = inspect([field('x')], actions);
  expect(result.fieldReferences.gaps).toContainEqual(expect.objectContaining({ reason }));
  expect(JSON.stringify(result)).not.toContain('secret');
});
