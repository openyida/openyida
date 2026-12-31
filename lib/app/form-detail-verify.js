'use strict';

const { resolveBearerAuthHeaders } = require('../core/utils');
const { createYidaClient } = require('../core/yida-client');
const { check, keys } = require('./form-detail-layout');

function assertRows(content, formUuid, expected, limit, page) {
  // The platform represents a genuinely empty query as page zero, null values.
  if (!expected.length && content?.totalCount === 0 && content.currentPage === 0 && content.values === null) { return []; }
  check(content?.totalCount === expected.length && content.currentPage === page && Array.isArray(content.values)
    && content.values.length === Math.min(limit, expected.length - (page - 1) * limit), 'unexpected_page');
  const ids = content.values.map(row => {
    check(row.formUuid === formUuid && expected.includes(row.formInstanceId), 'unexpected_record');
    return row.formInstanceId;
  });
  check(new Set(ids).size === ids.length, 'duplicate_record');
  return ids;
}

async function checkList(page, client, target, instance, expected, limit) {
  keys(expected, ['title', 'formUuid', 'ids']);
  const { title, formUuid, ids } = expected;
  check(typeof title === 'string' && title && formUuid && Array.isArray(ids)
    && new Set(ids).size === ids.length && ids.length <= 500, 'invalid_expectations');
  const { appType } = target;
  const path = '/' + appType + '/query/formProcInstData/';
  const [response] = await Promise.all([
    page.waitForResponse(res => {
      const url = new URL(res.url());
      return url.origin === new URL(page.url()).origin && ['getInstanceDatas', 'getInstanceDatasLight']
        .some(name => url.pathname === path + name + '.json')
        && new URLSearchParams(res.request().postData()).get('formUuid') === formUuid;
    }),
    page.locator('.next-tabs-tab-inner').and(page.getByText(title, { exact: true })).click(),
  ]);
  const params = Object.fromEntries(new URLSearchParams(response.request().postData()));
  check(params.associatedFormUuid === target.formUuid && params.associatedFormInstId === instance
    && params.appType === appType, 'wrong_runtime_relation');
  const payload = await response.json();
  check(payload.success === true, 'relation_not_readable');
  const visible = assertRows(payload.content, formUuid, ids, Number(params.pageSize), 1);
  const endpoint = '/dingtalk/web' + new URL(response.url()).pathname;
  const collected = new Set();
  // Finite traversal of the expected pages; never use an untrusted server total to control requests.
  const pages = Math.max(1, Math.ceil(ids.length / limit));
  for (let number = 1; number <= pages; number++) {
    const result = await client.postFormOnce(endpoint, {
      appType, formUuid, manageUuid: params.manageUuid, associatedFormUuid: target.formUuid,
      associatedFormInstId: instance, limit, pageSize: limit, currentPage: number, page: number,
    }, { silentStatus: true });
    check(result?.success === true, 'page_unavailable');
    for (const id of assertRows(result.content, formUuid, ids, limit, number)) { collected.add(id); }
  }
  check(collected.size === ids.length && visible.every(id => collected.has(id)), 'page_drift');
  return { formUuid, count: collected.size, pages, verified: true };
}

function allowRead(pathname, appType) {
  const prefixes = ['/', '/alibaba/web/', '/dingtalk/web/'];
  const base = prefixes.map(prefix => prefix + appType + '/query/').find(prefix => pathname.startsWith(prefix));
  if (!base) { return false; }
  const route = pathname.slice(base.length);
  if (route === 'auth/list.json' || route === 'formdesign/getConfigByConfigType.json') { return true; }
  if (['simpleProcess/hasApprovalRangeActivity.json', 'instance/getOperationRecords.json', 'process/getProcessConfigList.json', 'formdesign/getFormSchemaInfo.json'].includes(route)) {
    return true;
  }
  if (['appStorageEngine/isUpgradedMeta3Active.json', 'formProcInstData/getUserFormVariables.json'].includes(route)) {
    return true;
  }
  return ['configdesign/getConfigSchema.json', 'formdata/getInstanceSchema.json', 'formdata/queryOperatePermission.json',
    'instance/getFormDefination.json', 'instance/getProcessDefination.json', 'instance/getActivityConfig.json',
    'formdata/getAssociatedForm.json', 'formdesign/formPermission.json', 'formProcInstData/getInstanceDatas.json',
    'formProcInstData/getInstanceDatasLight.json'].includes(route);
}

async function verify(auth, target, instance, config, checkPage) {
  keys(config, ['formType', 'designId', 'version', 'lists', 'pageSize', 'mobile', 'blocks', 'texts']);
  const { designId, version, formType, lists = [], pageSize = 10, mobile = false, blocks = [], texts = [] } = config;
  check(['receipt', 'process'].includes(formType) && typeof mobile === 'boolean'
    && typeof designId === 'string' && designId && Number.isInteger(version) && version > 0
    && Array.isArray(texts) && texts.every(text => typeof text === 'string' && text.trim())
    && (!mobile || (texts.length && !blocks.length)) && Array.isArray(lists) && Array.isArray(blocks) && Number.isInteger(pageSize) && pageSize > 0 && pageSize <= 100, 'invalid_expectations');
  const { appType, formUuid } = target;
  const origin = new URL(auth.baseUrl);
  const processForm = formType === 'process';
  const url = new URL('/' + appType + (processForm ? '/processDetail' : '/formDetail/' + formUuid), origin);
  if (processForm) { url.searchParams.set('formUuid', formUuid); }
  url.searchParams.set(processForm ? 'procInsId' : 'formInstId', instance);
  const external = require('../auth/auth-provider').hasAuthProvider();
  const bearer = external ? null : (await resolveBearerAuthHeaders()).headers;
  check(origin.protocol === 'https:' && !origin.username && !origin.password && (external || bearer.Authorization), 'browser_auth');
  const playwright = require(require.resolve('playwright', { paths: [process.cwd(), __dirname] }));
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const device = mobile ? playwright.devices['iPhone 13'] : { viewport: { width: 1440, height: 1050 } };
    const page = await browser.newPage({ ...device, serviceWorkers: 'block' });
    page.setDefaultTimeout(30000);
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.route('**/*', async route => {
      const request = route.request();
      const link = new URL(request.url());
      try {
        const original = external && request.allHeaders ? await request.allHeaders() : request.headers();
        if (external && Object.keys(original).some(name => ['cookie', 'authorization'].includes(name.toLowerCase()))) {
          return await route.abort();
        }
        if (link.origin !== origin.origin) {
          const asset = link.protocol === 'https:' && ['g.alicdn.com', 'at.alicdn.com'].includes(link.hostname)
            && request.method() === 'GET' && ['script', 'stylesheet', 'font'].includes(request.resourceType());
          if (!asset) { return await route.abort(); }
          return await route.continue({ headers: { ...original, referer: '', origin: '' } });
        }
        const entry = link.href === url.href && request.method() === 'GET';
        if (!entry && (!['GET', 'POST'].includes(request.method()) || !allowRead(link.pathname, appType))) {
          return await route.abort();
        }
        // Only sign an allowed same-origin read, once per request.
        const headers = bearer || (await resolveBearerAuthHeaders({ url: link.href, method: request.method() })).headers;
        check(Object.keys(headers).length, 'browser_auth');
        const result = await route.fetch({ headers: { ...original, ...headers }, maxRedirects: 0 });
        if (external && result.status() >= 300 && result.status() < 400) { return await route.abort(); }
        await route.fulfill({ response: result });
      } catch { await route.abort().catch(() => {}); }
    });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    const identity = await page.evaluate(() => {
      const { appType, formUuid, formInstId, detailId, detailVersion } = globalThis.pageConfig || {};
      return { appType, formUuid, formInstId, detailId, detailVersion,
        corpId: globalThis.pageConfig?.corpId, userId: globalThis.loginUser?.userId };
    });
    check(auth.userId && auth.corpId && identity.userId === auth.userId && identity.corpId === auth.corpId, 'wrong_identity');
    check(identity.appType === appType && identity.formUuid === formUuid && identity.formInstId === instance
      && identity.detailId === designId && Number(identity.detailVersion) === version, 'wrong_runtime_version');
    await page.locator('.yida-detail-form-content').first().waitFor({ state: 'visible' });
    for (const text of texts) { await page.getByText(text, { exact: true }).first().waitFor({ state: 'visible' }); }
    if (!mobile) {
      for (const name of ['DetailFormContent', ...blocks]) {
        check(/^Detail[A-Za-z]+$/.test(name), 'invalid_component');
        await page.locator('.react-grid-item-' + name).first().waitFor({ state: 'visible' });
      }
    }
    if (checkPage) { await checkPage(page); }
    const client = createYidaClient({ authRef: auth });
    const results = [];
    for (const list of lists) { results.push(await checkList(page, client, target, instance, list, pageSize)); }
    return { ...target, formType, mobile, designId, version, lists: results, blocks, textChecks: texts.length, remoteWrites: 0, verified: true };
  } catch (error) {
    if (error.code === 'FORM_DETAIL_FAILED') { throw error; }
    check(false, 'runtime_verification_failed');
  } finally { await browser.close(); }
}

module.exports = { verify, assertRows, allowRead };
