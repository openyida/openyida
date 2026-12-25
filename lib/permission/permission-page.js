'use strict';

const { resolveBearerAuthHeaders } = require('../core/utils');

const timeout = 25000;

function observeValue(value, marker) {
  const text = String(value ?? '').trim();
  if (text === marker || marker.length >= 4 && text.includes(marker)) { return 'plain'; }
  if (text.includes('***') || text.includes('•••')) { return 'masked'; }
  return 'unknown';
}

// Runs inside Chromium. Never inject the expected values, access token or profile.
function readPage() {
  const { document, getComputedStyle } = globalThis;
  const config = globalThis.pageConfig || {};
  const visible = element => element && element.getClientRects().length > 0
    && getComputedStyle(element).visibility === 'visible' && !element.closest('[hidden]');
  const table = document.querySelector('.vc-yida-form-manage .new-data-manage-table');
  const detail = document.querySelector('.yida-formDetail .deep-form');
  const cells = Array.from(detail?.querySelectorAll('[data-fieldid]') || [])
    .map(el => {
      const control = el.querySelector('.next-form-item-control');
      return { fieldId: el.dataset.fieldid, text: visible(control) ? control.innerText : null };
    });
  return {
    appType: config.appType, formUuid: config.formUuid, formInstId: config.formInstId,
    userId: globalThis.loginUser?.userId, corpId: config.corpId,
    designId: config.detailId, designVersion: config.detailVersion,
    detail: !!visible(detail), list: !!visible(table), cells,
    rows: Array.from(table?.querySelectorAll('[data-row-id]') || []).filter(visible)
      .map(el => ({ id: el.dataset.rowId, fieldId: el.dataset.fieldId, text: el.innerText })),
  };
}

function isHidden(nodes, id) {
  return Array.isArray(nodes) && nodes.some(node =>
    (node.props?.fieldId === id && node.props.behavior === 'HIDDEN') || isHidden(node.children, id));
}

function hiddenInDetail(tree, behaviors, id) {
  // Instance permissions can hide a field whose design-time behavior is NORMAL.
  if (behaviors !== undefined && !Array.isArray(behaviors)) { return false; }
  const matches = behaviors?.filter(item => item?.fieldId === id) || [];
  if (!matches.length) { return isHidden(tree, id); }
  return matches.length === 1 && matches[0].fieldBehavior === 'HIDDEN';
}

function fieldResults(markers, cells, data, raw, tree, behaviors) {
  const displayed = {};
  const returned = {};
  for (const [id, marker] of Object.entries(markers)) {
    const elements = cells.filter(c => c.fieldId === id && c.text !== null);
    const entries = data.filter(field => field.fieldId === id);
    const missing = hiddenInDetail(tree, behaviors, id) ? 'hidden' : 'unknown';
    displayed[id] = elements.length === 1 ? observeValue(elements[0].text, marker)
      : elements.length ? 'unknown' : missing;
    // A hidden column can still leak its marker through an instance title.
    if (marker.length >= 4 && raw.includes(marker)) { returned[id] = 'plain'; }
    else if (entries.length === 1) { returned[id] = observeValue(entries[0].fieldData?.value, marker); }
    else { returned[id] = entries.length ? 'unknown' : tree ? missing : 'absent'; }
  }
  return { displayed, returned };
}

function assess(target, dom, signals) {
  const { appType, formUuid, formInstId, fields = {}, authRef } = target;
  const result = { access: 'unknown', fields: {}, responseFields: {} };
  const unknown = reason => ({ ...result, reason });
  if (dom.appType !== appType || dom.formUuid !== formUuid || formInstId && dom.formInstId !== formInstId
    || dom.corpId !== authRef.corpId || dom.userId !== authRef.userId) { return unknown('PAGE_IDENTITY'); }
  if (!formInstId) { result.responseIds = [...signals.responseIds]; }
  if (signals.unsafe) { return unknown('PAGE_WRITE_BLOCKED'); }
  if (signals.denied && !signals.ambiguous && !signals.content && !signals.definition && !dom.detail && !dom.rows.length) {
    return { ...result, access: 'deny', reason: 'PAGE_ACCESS_DENIED' };
  }
  if (!signals.content || signals.denied || signals.ambiguous) { return unknown('PAGE_UNVERIFIED'); }
  const data = signals.content;
  if (formInstId) {
    if (Array.isArray(data.instanceData) && data.instanceData.length !== 1) { return unknown('DETAIL_UNVERIFIED'); }
    const record = Array.isArray(data.instanceData) ? data.instanceData[0] : data.instanceData;
    // getInstanceSchema uses the form UUID as the record.id. Only the
    // companion definition request echoes the actual form instance ID.
    const mismatch = [data, record, signals.definition].some(item =>
      item && (item.formInstId && item.formInstId !== formInstId || item.formInstanceId && item.formInstanceId !== formInstId
        || item.formUuid && item.formUuid !== formUuid || item.appType && item.appType !== appType));
    if (signals.otherDefinition && !signals.layout) { return unknown('DETAIL_UNVERIFIED'); }
    if (signals.layout && (dom.designId !== signals.layout.id || Number(dom.designVersion) !== signals.layout.version)) {
      return unknown('DETAIL_MISMATCH');
    }
    if (signals.definition?.formInstId !== formInstId || mismatch || record?.id !== formUuid
      || data.pages?.length !== 1 || data.pages[0]?.id !== formUuid) {
      return unknown('DETAIL_MISMATCH');
    }
    if (!dom.detail || !Array.isArray(record.formData) || !dom.cells.some(cell => cell.text !== null)) {
      return unknown('DETAIL_UNVERIFIED');
    }
    const values = fieldResults(fields, dom.cells, record.formData,
      JSON.stringify([data, signals.definition, signals.otherDefinition]), data.pages[0].componentsTree || [],
      record.flowData?.behaviors);
    if (Number.isSafeInteger(data.latestSchemaVersion) && data.latestSchemaVersion >= 0) {
      result.templateVersion = data.latestSchemaVersion;
    }
    if (signals.layout) { result.designVersion = signals.layout.version; }
    return { ...result, access: 'allow', reason: 'DETAIL_RENDERED', fields: values.displayed, responseFields: values.returned };
  }
  if (!dom.list || !Array.isArray(data.values) || !Number.isSafeInteger(data.totalCount)
    || data.totalCount < data.values.length || !data.values.every(row => row.appType === appType
      && row.formUuid === formUuid && row.formInstanceId?.startsWith('FINST-'))) { return unknown('LIST_UNVERIFIED'); }
  const ids = new Set(data.values.map(row => row.formInstanceId));
  const visibleIds = [...new Set(dom.rows.map(row => row.id))];
  if (ids.size !== data.values.length || visibleIds.some(id => !ids.has(id))) { return unknown('LIST_MISMATCH'); }
  const listFields = {};
  const listResponseFields = {};
  for (const { formInstId: id, markers } of target.records || []) {
    const row = data.values.find(item => item.formInstanceId === id);
    if (!row) { continue; }
    let values;
    try { values = typeof row.instValue === 'string' ? JSON.parse(row.instValue) : row.instValue; }
    catch { return unknown('LIST_UNVERIFIED'); }
    if (!Array.isArray(values)) { return unknown('LIST_UNVERIFIED'); }
    const observed = fieldResults(markers, dom.rows.filter(item => item.id === id), values, JSON.stringify(row));
    if (visibleIds.includes(id)) {
      for (const field of Object.keys(markers)) {
        if (!dom.rows.some(cell => cell.id === id && cell.fieldId === field)) { observed.displayed[field] = 'absent'; }
      }
    }
    listFields[id] = observed.displayed;
    listResponseFields[id] = observed.returned;
  }
  return { ...result, access: 'allow', reason: 'LIST_RENDERED', listFields, listResponseFields,
    visibleIds: visibleIds.filter(id => signals.responseIds.has(id)),
    listComplete: data.currentPage === 1 && data.totalCount === ids.size && ids.size === visibleIds.length };
}

function intercept(target, destination, authorization, signals) {
  const { appType, formUuid, formInstId } = target;
  const prefix = '/' + appType + '/query/';
  const schema = '/alibaba/web' + prefix + 'formdata/getInstanceSchema.json';
  const rows = prefix + 'dataQuery/queryThroughView.json';
  const definition = prefix + 'instance/getFormDefination.json';
  const primary = formInstId ? schema : rows;
  return async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (url.username || url.password) { return route.abort(); }
    if (url.origin !== destination.origin) {
      // Load only static dependencies. No auth header, no redirect following.
      if (req.method() === 'GET' && url.protocol === 'https:' && ['g', 'at', 'o', 'd'].some(host => url.host === host + '.alicdn.com')
        && ['script', 'stylesheet', 'font'].includes(req.resourceType())) {
        const response = await route.fetch({ headers: { accept: '*/*' }, maxRedirects: 0, timeout });
        return response.ok() ? route.fulfill({ response }) : route.abort();
      }
      if (req.method() !== 'GET' && req.resourceType() !== 'ping') { signals.unsafe = true; }
      return route.abort();
    }
    const exact = (key, value) => url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === value;
    const form = exact('formUuid', formUuid);
    // Published custom detail layouts read their schema via a versioned POST.
    // Keep this exception limited to that single read, never a draft or a generic POST.
    const custom = formInstId && path === '/dingtalk/web' + prefix + 'configdesign/getConfigSchema.json';
    const params = custom && req.method() === 'POST' && new URLSearchParams(req.postData());
    const layoutRead = params && params.get('draft') === 'false' && /^[1-9]\d*$/.test(params.get('version'))
      && /^DETAIL[\w-]+$/.test(params.get('designId') || '') &&
      ['draft', 'version', 'designId'].every(key => params.getAll(key).length === 1 && !url.searchParams.has(key))
      && [...params.keys()].every(key => ['draft', 'version', 'designId', '_csrf_token'].includes(key));
    if (layoutRead) {
      const layout = { id: params.get('designId'), version: Number(params.get('version')) };
      if (signals.layout && (signals.layout.id !== layout.id || signals.layout.version !== layout.version)) {
        signals.ambiguous = true;
        return route.abort();
      }
      signals.layout = layout;
    }
    const allowed = custom && /^DETAIL[\w-]+$/.test(url.searchParams.get('designId') || '')
      && !url.searchParams.has('draft') || req.resourceType() === 'document' && url.href === destination.href
      || (formInstId ? form && exact('formInstId', formInstId) && [schema, definition,
        '/alibaba/web' + prefix + 'formdata/queryOperatePermission.json'].includes(path)
        : [prefix + 'auth/list.json', prefix + 'appStorageEngine/isUpgradedMeta3Active.json'].includes(path)
          || form && [prefix + 'formdesign/getFormInfoWithViews.json', prefix + 'dataview/getDataViewPanel.json', rows].includes(path));
    if (!layoutRead && (req.method() !== 'GET' || !allowed)) {
      // The native list requests draft metadata by POST. Block it as well.
      const draft = req.method() === 'POST' && path === '/dingtalk/web' + prefix + 'formdata/fetchStashedFormData.json';
      if (!draft && (req.method() !== 'GET' || path.includes('/save')
        || path.includes('/delete') || path.includes('/update'))) { signals.unsafe = true; }
      return route.abort();
    }
    const headers = { authorization, accept: req.headers().accept || '*/*' };
    if (layoutRead) { headers['content-type'] = 'application/x-www-form-urlencoded'; }
    if (req.resourceType() !== 'document') {
      headers['x-requested-with'] = 'XMLHttpRequest';
      headers.referer = destination.href;
    }
    const response = await route.fetch({ headers, maxRedirects: 0, timeout });
    if (!response.ok() && path !== primary) { return route.abort(); }
    if (path === definition) {
      const body = await response.json();
      // The custom page and its embedded form both request an identity echo, one with a timezone offset.
      const localized = url.searchParams.has('_locale_time_zone_offset');
      if (body?.success !== true || body.content?.formInstId !== formInstId || signals.otherDefinition ||
        signals.definition && (signals.localized === localized || signals.definition.version !== body.content.version ||
          signals.definition.gmtModified !== body.content.gmtModified)) {
        signals.ambiguous = true;
      } else if (signals.definition) {
        signals.otherDefinition = body.content;
      } else {
        signals.definition = body.content;
        signals.localized = localized;
      }
    }
    if (path === primary) {
      if (signals.observed || !response.ok()) { signals.ambiguous = true; }
      signals.observed = true;
      const body = await response.json();
      if (path === rows && Array.isArray(body?.content?.values)) {
        for (const { formInstId: id } of target.records || []) {
          if (body.content.values.some(row => row?.formInstanceId === id)) { signals.responseIds.add(id); }
        }
      }
      if (!response.ok()) { return route.abort(); }
      signals.denied = body?.success === false && [body.content, body.data].every(value => value === null || value === undefined)
        && ['000006', 'TIANSHU_000006'].includes(body.errorCode);
      if (body?.success === true) { signals.content = body.content; }
    }
    return route.fulfill({ response });
  };
}

async function probePage(target, deps = {}) {
  const { authRef, appType, formUuid, formInstId, fields = {} } = target;
  const unknown = reason => ({ access: 'unknown', reason, fields: {}, responseFields: {} });
  let browser;
  let context;
  try {
    const base = new URL(authRef.baseUrl);
    const safeId = value => typeof value === 'string' && /^[\w-]+$/.test(value);
    if (base.protocol !== 'https:' || base.username || base.password || !authRef.corpId || !authRef.userId
      || !safeId(appType) || !appType.startsWith('APP_') || !safeId(formUuid) || !formUuid.startsWith('FORM-')
      || formInstId !== undefined && (!safeId(formInstId) || !formInstId.startsWith('FINST-'))
      || !Object.entries(fields).every(([k, v]) => safeId(k) && typeof v === 'string' && v.trim())) {
      return unknown('PAGE_INVALID_TARGET');
    }
    const destination = new URL('/' + appType + '/' + (formInstId ? 'formDetail/' : 'workbench/') + formUuid, base);
    if (formInstId) {
      destination.searchParams.set('formInstId', formInstId);
      destination.searchParams.set('isRenderNav', 'false');
    } else { destination.searchParams.set('hideLeftNav', 'true'); }
    const pw = deps.playwright || require(require.resolve('playwright', { paths: [process.cwd(), __dirname] }));
    const { headers } = await (deps.authHeaders || resolveBearerAuthHeaders)();
    if (!headers.Authorization) { return unknown('PAGE_AUTH_UNAVAILABLE'); }
    browser = await pw.chromium.launch({ headless: true, timeout });
    context = await browser.newContext({ serviceWorkers: 'block' });
    const signals = { responseIds: new Set() };
    const handle = intercept(target, destination, headers.Authorization, signals);
    await context.routeWebSocket('**/*', ws => ws.close());
    await context.route('**/*', route => handle(route).catch(() => route.abort().catch(() => {})));
    const page = await context.newPage();
    const response = await page.goto(destination.href, { waitUntil: 'networkidle', timeout });
    const finalUrl = new URL(page.url());
    if (!response?.ok() || finalUrl.origin !== destination.origin || finalUrl.pathname !== destination.pathname
      || formInstId && finalUrl.searchParams.get('formInstId') !== formInstId) { return unknown('PAGE_NAVIGATION'); }
    return assess(target, await page.evaluate(readPage), signals);
  } catch (error) {
    return unknown(error?.code === 'MODULE_NOT_FOUND' || !browser ? 'PAGE_BROWSER_UNAVAILABLE' : 'PAGE_UNVERIFIED');
  } finally {
    if (context) { await context.close().catch(() => {}); }
    if (browser) { await browser.close().catch(() => {}); }
  }
}

module.exports = { probePage };
