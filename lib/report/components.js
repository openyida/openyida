'use strict';

const { REPORT_CHART_CAPABILITIES } = require('./capability-registry');

const capabilities = new Map(Object.values(REPORT_CHART_CAPABILITIES).map(item => [item.componentName, item]));

// Component IDs and layout IDs belong to different namespaces.
function reportComponents(schema) {
  const entries = [];
  for (const page of schema.pages || []) {
    const visit = (node, parent) => {
      if (!node || typeof node !== 'object') {return;}
      const props = node.props || {};
      entries.push({
        page, parent, node,
        cid: props.cid || node.cid || node.id,
        fieldId: props.fieldId || node.fieldId,
        capability: capabilities.get(node.componentName),
      });
      if (Array.isArray(node.children)) {node.children.forEach(child => visit(child, node));}
    };
    for (const tree of page.componentsTree || []) {visit(tree, null);}
  }
  return entries;
}

module.exports = { reportComponents };
