'use strict';

const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

/** Inspect persisted designer nodes only; business props are not page bindings. */
function workspaceBindings(schema) {
  const found = [];
  const visit = node => {
    if (!node || typeof node !== 'object') { return; }
    if (['YidaCodeCanvas', 'CodeComponent'].includes(node.componentName) && node.props?.codeBundle?.version === '2') {
      found.push(node.props.codeBundle);
    }
    if (Array.isArray(node.children)) { node.children.forEach(visit); }
  };
  (schema?.pages || []).forEach(page => (page.componentsTree || []).forEach(visit));
  return found;
}

/** Single-page publication never replaces an application-code binding, including with --force. */
function assertSinglePageWritable(schema) {
  if (workspaceBindings(schema).length) {
    throw new CliError(t('code_workspace.single_page_blocked'), { code: 'CODE_WORKSPACE_MANAGED_PAGE' });
  }
}
module.exports = { workspaceBindings, assertSinglePageWritable };
