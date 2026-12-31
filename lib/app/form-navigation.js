'use strict';

const { createYidaClient } = require('../core/yida-client');
const { getAuthRefreshFailureDetails } = require('../core/utils');
const { CliError } = require('../core/cli-error');
const { parseYidaI18n } = require('../core/yida-i18n');
const { t } = require('../core/i18n');

function resolveLocalizedText(value, fallback = '') {
  return parseYidaI18n(value, fallback, { parseJson: false });
}

function normalizeFormNavigationNode(node, options = {}) {
  if (!node || node.navType === 'SYSTEM' || !node.formUuid) {
    return null;
  }

  return {
    formUuid: node.formUuid,
    formName: resolveLocalizedText(
      node.title || node.i18nTitle || node.formTitle || node.name,
      t('list_forms.unnamed_form')
    ),
    formType: node.formType || '',
    pathName: node.pathName || '',
    ...(options.includeNavigation ? {
      hidden: ['y', true].includes(node.hidden) ? true : ['n', false].includes(node.hidden) ? false : null,
      mobileHidden: ['y', true].includes(node.mobileHidden) ? true : ['n', false].includes(node.mobileHidden) ? false : null,
    } : {}),
  };
}

async function fetchFormPageList(appType, authRef, options = {}) {
  const result = await createYidaClient({ authRef }).get(
    `/dingtalk/web/${appType}/query/formnav/getFormNavigationListByOrder.json`,
    { _api: 'Nav.queryList', _mock: false }
  );

  if (!result || result.success === false || result.__needLogin) {
    const message = t('list_forms.fetch_failed') + ': ' +
      (result ? result.errorMsg || t('common.unknown_error') : t('common.request_failed'));
    const refreshFailure = getAuthRefreshFailureDetails(result);
    if (refreshFailure) {
      throw new CliError(message, { code: result.errorCode, details: { refreshFailure } });
    }
    throw new Error(message);
  }

  // Builds can use a known target from a partial menu. Only inspection needs
  // to reject gaps before treating the returned navigation as complete.
  const items = result.content;
  if (options.requireComplete) {
    if (!Array.isArray(items) || items.some(node => !node || typeof node !== 'object' || Array.isArray(node)
      || (node.navType === 'FORM' && (typeof node.formUuid !== 'string' || !node.formUuid.trim())))) {
      throw new CliError(t('list_forms.fetch_failed'), { code: 'FORM_NAVIGATION_INVALID_RESPONSE' });
    }
    if (result.hasMore === true || Number(result.totalCount) > items.length) {
      throw new CliError(t('list_forms.fetch_failed'), { code: 'FORM_NAVIGATION_INCOMPLETE' });
    }
  }
  return (Array.isArray(items) ? items : [])
    .map(node => normalizeFormNavigationNode(node, options))
    .filter(Boolean);
}

module.exports = {
  fetchFormPageList,
  normalizeFormNavigationNode,
  resolveLocalizedText,
};
