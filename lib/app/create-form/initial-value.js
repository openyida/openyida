'use strict';

const { isDeepStrictEqual } = require('node:util');
const { CliError } = require('../../core/cli-error');
const { t } = require('../../core/i18n');
const { buildYidaI18n } = require('../../core/yida-i18n');

const variables = new Map([
  ['EmployeeField', ['currentUser', 'user', 'USER()']],
  ['DepartmentSelectField', ['currentDepartment', 'deptBuilder', 'DeptBuilder()']],
  ['DateField', ['today', 'today', 'TIMESTAMP(TODAY())']],
]);

function hasInitialValue(input) {
  if (Array.isArray(input)) { return input.some(hasInitialValue); }
  if (!input || typeof input !== 'object') { return false; }
  return Object.hasOwn(input, 'initialValue') || hasInitialValue(input.children);
}

function applyOptionDefault(props, field, type) {
  const explicit = field.value ?? field.defaultValue ?? field.props?.value ?? field.props?.complexValue?.value;
  const checked = props.dataSource.filter(item => item.defaultChecked).map(item => item.value);
  const multi = type === 'CheckboxField' || type === 'MultiSelectField';
  props.value = explicit !== undefined ? explicit : (multi && checked.length ? checked : (checked[0] ?? ''));
  props.complexValue.value = props.value;
}

function hasExistingSource(input) {
  return input && (['value', 'defaultValue', 'complexValue', 'formula', 'variable', 'valueType'].some(key =>
    Object.hasOwn(input, key)) || [input.options, input.dataSource, input.defaultDataSource?.options]
    .some(list => Array.isArray(list) && list.some(item => item?.defaultChecked)));
}

// Called with raw fields during preflight and with native props during compilation and updates.
function applyInitialValue(props, input, type) {
  if (!Object.hasOwn(input, 'initialValue')) { return; }
  const config = input.initialValue;
  function invalid(expected) {
    const field = props.fieldId || input.label?.zh_CN || input.label || type;
    throw new CliError(t('initial_value.invalid', field, expected), {
      code: 'CREATE_FORM_INVALID_INITIAL_VALUE', details: { field, expected },
    });
  }
  const keys = config && typeof config === 'object' && !Array.isArray(config) ? Object.keys(config) : [];
  const intents = keys.filter(key => key !== 'replaceFormula');
  if (intents.length !== 1 || !['value', 'variable', 'clear'].includes(intents[0]) ||
      (intents[0] === 'clear' && config.clear !== true) ||
      (keys.includes('replaceFormula') && typeof config.replaceFormula !== 'boolean')) {
    invalid('{value} | {variable} | {clear:true}');
  }
  if (hasExistingSource(input) || hasExistingSource(input.props) || Object.hasOwn(input, 'fillRule')) {
    invalid('initialValue only');
  }
  if ((props.valueType === 'formula' || props.formula ||
      (props.valueType !== 'variable' && props.complexValue?.formula)) && config.replaceFormula !== true) {
    invalid('replaceFormula:true');
  }

  const clear = intents[0] === 'clear';
  const dynamic = intents[0] === 'variable';
  const [name, source, expression] = variables.get(type) || [];
  if (dynamic && (!name || config.variable !== name)) { invalid(name || 'value'); }
  let value = clear || dynamic ? '' : config.value;
  if (type === 'TextField' || type === 'TextareaField') {
    if (typeof value !== 'string') { invalid('string'); }
    value = buildYidaI18n(value);
  } else if (type === 'NumberField') {
    if (!clear && !Number.isFinite(value)) { invalid('number'); }
  } else if (type === 'DateField') {
    if (!clear && !dynamic && (!Number.isSafeInteger(value) || !Number.isFinite(new Date(value).getTime()))) {
      invalid('timestamp (ms)');
    }
  } else if (type === 'EmployeeField' || type === 'DepartmentSelectField') {
    if (clear || dynamic) { value = []; }
    const multiple = input.multiple ?? props.multiple;
    if (!Array.isArray(value) || (!multiple && value.length > 1)) { invalid(multiple ? 'array' : 'array[0..1]'); }
    value = value.map(item => {
      const id = item?.value;
      if (typeof id !== 'string' || !id.trim() || id !== id.trim() ||
          typeof item.text !== 'string' || !item.text.trim() || item.text === id) {
        invalid('[{value:ID,text:name}]');
      }
      return type === 'EmployeeField'
        ? { value: id, name: item.text, displayName: item.text }
        : { value: id, text: item.text };
    });
    if (new Set(value.map(item => item.value)).size !== value.length) { invalid('unique IDs'); }
    if (type === 'DepartmentSelectField') {
      if (dynamic) { props.fillRule = 'main'; }
      else { delete props.fillRule; }
    }
  } else if (['SelectField', 'RadioField', 'MultiSelectField', 'CheckboxField'].includes(type)) {
    const multi = type === 'MultiSelectField' || type === 'CheckboxField';
    if (clear && multi) { value = []; }
    if (multi !== Array.isArray(value)) { invalid(multi ? 'array' : 'option.value'); }
    const selected = multi ? value : (value === '' ? [] : [value]);
    const remote = [input.dataSourceType, props.dataSourceType, props.defaultDataSource?.complexType]
      .some(source => source && source !== 'custom');
    if (selected.length && (remote || input.remoteDataSource ||
        input.searchDataSource || input.dataSourceConfig || input.dataSourceUrl || input.searchConfig)) {
      invalid('dataSourceType=custom');
    }
    const options = props.dataSource || input.dataSource || input.options;
    if (new Set(selected).size !== selected.length || selected.some(item =>
      !['string', 'number'].includes(typeof item) || !Array.isArray(options) ||
      options.filter(option => (typeof option === 'string' ? option : option?.value) === item).length !== 1 ||
      options.some(option => option?.value === item && (option.disable || option.disabled)))) {
      invalid('unique dataSource[].value');
    }
    for (const list of [props.dataSource, props.defaultDataSource?.options]) {
      if (!Array.isArray(list)) { continue; }
      for (const option of list) {
        if (option && typeof option === 'object') { option.defaultChecked = selected.includes(option.value); }
      }
    }
  } else {
    invalid(t('initial_value.unsupported', type));
  }

  props.value = value;
  props.valueType = dynamic ? 'variable' : 'custom';
  props.variable = dynamic ? { type: source } : '';
  props.formula = '';
  props.complexValue = { complexType: dynamic ? 'formula' : 'custom', formula: dynamic ? expression : '', value };
}

// Never fall back to the first directory hit. The identity must be visible to this
// session and match both the supplied ID and the name displayed by the form.
async function verifyInitialIdentity(authRef, type, values, field) {
  if (!['EmployeeField', 'DepartmentSelectField'].includes(type) || !Array.isArray(values) || !values.length) { return; }
  const { searchUsers, normalizeText } = require('../../corp-manager/api');
  const { createYidaClient } = require('../../core/yida-client');
  for (const identity of values) {
    const name = identity.text || identity.name;
    let match;
    if (type === 'EmployeeField') {
      const result = await searchUsers({ keyword: name }, authRef);
      match = result.users.some(user => String(user.userId) === identity.value && user.userName === name);
    } else {
      const result = await createYidaClient({ authRef }).get('/query/deptService/searchDepts.json', { key: name, size: 50 });
      match = result?.success && result.content?.values?.some(dept =>
        String(dept.emplId) === identity.value && normalizeText(dept.name) === name);
    }
    if (!match) {
      throw new CliError(t('initial_value.identity', field), {
        code: 'CREATE_FORM_INITIAL_IDENTITY_UNVERIFIED', details: { field, remoteWrites: 0 },
      });
    }
  }
}

// Use parent IDs and the wire representation. Labels can repeat in different tables.
function fieldSnapshot(schema) {
  const fields = new Map();
  function visit(nodes, parents) {
    for (const node of nodes || []) {
      const id = node.props?.fieldId;
      const path = id ? [...parents, id] : parents;
      if (id) {
        const key = JSON.stringify(path);
        fields.set(key, JSON.parse(JSON.stringify([node.componentName, node.props])));
      }
      if (Array.isArray(node.children)) { visit(node.children, path); }
    }
  }
  for (const page of schema.pages) { visit(page.componentsTree, []); }
  return fields;
}

function changedFields(expected, actual) {
  const paths = new Set([...expected.keys(), ...actual.keys()]);
  return [...paths].filter(path => !isDeepStrictEqual(expected.get(path), actual.get(path)));
}

module.exports = { verifyInitialIdentity, applyInitialValue, applyOptionDefault, hasInitialValue, fieldSnapshot, changedFields };
