'use strict';

// Read only explicit designer bindings. A literal, a display label or an output
// catalogue is not evidence that a field is used by this automation.
function fieldId(value) {
  return typeof value === 'string' && /^[a-zA-Z_][\w-]*$/.test(value);
}

// AddDataNode may carry both the editor's rule list and assignments.
function sameBindings(rules, assignments) {
  return Array.isArray(assignments) && rules.length === assignments.length && rules.every((rule, i) => {
    const item = assignments[i];
    return rule && item && rule.name === item.name && rule.valueType === item.valueType
      && (rule.valueType !== 'processVar' || rule.value === item.value);
  });
}

function inspectImpact(target, state, map, group) {
  const references = [];
  const gaps = [];
  const { appType, formUuid } = target;
  const nodes = state.viewJson.schema.children;
  const first = nodes[0];
  if (first.componentName !== 'StartNode' || nodes.at(-1).componentName !== 'EndNode') {
    gaps.push({ nodeId: first.id, path: 'schema.children', reason: 'incomplete_definition' });
  }
  const trigger = first.componentName === 'StartNode' && first.props.start?.triggerType === 'FormEvent'
    && first.props.start.formUuid === formUuid ? formUuid : null;

  function inspect(node, forms) {
    const { id: nodeId, props, componentName } = node;
    const gap = (path, reason) => gaps.push({ nodeId, path, reason });
    function field(path, direction, form, id, viaNodeId) {
      if (!form || !fieldId(id)) { return gap(path, 'unresolved_field'); }
      references.push({ nodeId, path, direction, formUuid: form, fieldId: id,
        ...(viaNodeId ? { viaNodeId } : {}) });
    }
    function read(path, value, form = trigger) {
      if (typeof value === 'string' && value.startsWith('${')) {
        const [alias, id] = value.slice(2).split('}.');
        if (id && value === '${' + alias + '}.' + id) {
          return field(path, 'read', forms.get(alias), id, alias);
        }
      }
      field(path, 'read', form, value);
    }
    function input(path, rule) {
      if (rule.valueType === 'processVar') { read(path, rule.value); }
      else if (rule.valueType !== 'literal') { gap(path, 'unresolved_expression'); }
    }
    function conditions(path, filter, form) {
      if (!Array.isArray(filter?.rules)) { return gap(path, 'unresolved_condition'); }
      filter.rules.forEach((rule, i) => {
        const base = path + '.rules[' + i + ']';
        if (!rule?.id) { return gap(base, 'unresolved_condition'); }
        read(base + '.id', rule.id, form);
        input(base + '.value', rule);
      });
    }
    function localForm(data, id) {
      return data?.appType === appType && typeof id === 'string' && /^FORM[-_][\w-]+$/.test(id) ? id : null;
    }
    if (componentName === 'StartNode') {
      if (!trigger || nodeId !== first.id) { return gap('start', 'unresolved_trigger'); }
      forms.set(nodeId, trigger);
      const changed = props.start.formEventField;
      if (typeof changed === 'string' && changed) {
        for (const id of changed.split(',')) { read('start.formEventField', id.trim()); }
      }
      if (props.start.dataFilterType !== 'all') { conditions('start.conditions', group(node), trigger); }
    } else if (componentName === 'ConditionNode') {
      if (!props.isDefault && !props.conditions?.isDefault) {
        conditions('conditions.conditions', group(node), trigger);
      }
    } else if (componentName === 'GetSingleDataNode' || componentName === 'GetBatchDataNode') {
      const data = props.getData;
      const form = localForm(data, data?.sourceId);
      const declared = data?.targetItem?.formItem?.formUuid;
      if (!form || data.subSourceId || data.originalType === 'sub_table' || (declared && declared !== form)
        || (data.targetItem?.appType && data.targetItem.appType !== appType)) {
        return gap('getData', 'unresolved_source');
      }
      forms.set(nodeId, form);
      references.push({ nodeId, path: 'getData.sourceId', direction: 'read', formUuid: form });
      if (data.sort?.column) { read('getData.sort.column', data.sort.column, form); }
      if (data.filterType !== 'all') { conditions('getData.condition', data.condition, form); }
    } else if (componentName === 'SendMessageNode') {
      const message = props.sendMessageRules;
      if (Array.isArray(message?.userFields)) {
        message.userFields.forEach((id, i) => read('sendMessageRules.userFields[' + i + ']', id));
      }
      for (const prop of ['title', 'content']) {
        const path = 'sendMessageRules.messageInfo.' + prop;
        const text = message?.messageInfo?.[prop];
        if (typeof text !== 'string') { gap(path, 'message_template'); continue; }
        const rest = text.replace(/#\{(\w+)-\w+\}#/g, (_, id) => {
          read(path, id);
          return '';
        });
        if (rest.includes('#{') || rest.includes('${')) { gap(path, 'message_template'); }
      }
    } else if (componentName === 'DeleteDataNode') {
      const data = props.deleteData;
      const form = forms.get(data?.sourceId);
      const source = map.get(data?.sourceId)?.node;
      if (data?.type !== 'node' || !form || data.subSourceId
        || !['GetSingleDataNode', 'GetBatchDataNode'].includes(source?.componentName)
        || (data.targetItem?.value && data.targetItem.value !== data.sourceId)) {
        return gap('deleteData', 'unresolved_target');
      }
      references.push({ nodeId, path: 'deleteData.sourceId', direction: 'delete', formUuid: form, viaNodeId: data.sourceId });
    } else if (componentName === 'AddDataNode' || componentName === 'UpdateDataNode' || componentName === 'InitiateApprovalNode') {
      const add = componentName === 'AddDataNode';
      const update = componentName === 'UpdateDataNode';
      const key = add ? 'addDataRules' : update ? 'updateDataRules' : 'initiateApprovalRules';
      const data = props[key];
      const form = update && data?.type === 'node' ? forms.get(data.sourceId) : localForm(data, data?.formUuid);
      if (!form || data.subFormUuid || data.subSourceId || data.insertType === 'sub_table'
        || (update && (data.type !== 'node' || (data.appType && data.appType !== appType)
          || (data.formUuid && data.formUuid !== form)))) {
        return gap(key, 'unresolved_target');
      }
      if (add) { forms.set(nodeId, form); }
      if (update && (data.rulesFilter?.length || data.tableRulesFilter?.length || data.condition?.rules?.length)) {
        gap(key, 'additional_filters');
      }
      const assignments = add ? data.rules?.rules : data.assignments;
      if (!Array.isArray(assignments) || !assignments.length) { return gap(key, 'missing_assignments'); }
      if (add && data.assignments?.length && !sameBindings(assignments, data.assignments)) {
        return gap(key, 'inconsistent_assignments');
      }
      assignments.forEach((rule, i) => {
        const path = key + (add ? '.rules.rules[' : '.assignments[') + i + ']';
        const column = add ? 'name' : 'column';
        if (!rule || rule.rules?.length || rule.assignments?.length) { return gap(path, 'unresolved_assignment'); }
        field(path + '.' + column, 'write', form, rule[column], update ? data.sourceId : undefined);
        input(path + '.value', rule);
      });
    } else if (!['EndNode', 'ConditionContainer', 'ParallelNode'].includes(componentName)) {
      gap('props', 'unsupported_node');
    }
  }
  // A branch inherits preceding nodes but cannot export its sources to siblings.
  function visit(nodes, forms) {
    for (const node of nodes) {
      inspect(node, forms);
      if (node.children?.length) { visit(node.children, new Map(forms)); }
    }
  }
  visit(nodes, new Map());
  return { appType, formUuid, processCode: target.processCode, fingerprint: state.fingerprint, version: state.version.version,
    versionStatus: state.version.status || 'unknown', flowStatus: state.binding.status,
    scope: 'designer', references, gaps };
}

module.exports = { inspectImpact };
