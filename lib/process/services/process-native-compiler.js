'use strict';

const { resolveBearerAuthHeaders } = require('../../core/utils');

const NAVIGATION_TIMEOUT = 25000;
const SAVE_TIMEOUT = 15000;

function decodeSave({ postData }, target, logic = false) {
  const body = new URLSearchParams(postData);
  const version = body.get('processVersion');
  if (body.get('formUuid') !== target.formUuid || body.get('processCode') !== target.processCode
    || (logic ? body.get('isLogic') !== 'true'
      : body.get('processId') !== target.processId || version === null || Number(version) !== target.processVersion)) {
    throw new Error('designer_save_identity_mismatch');
  }
  const runtime = JSON.parse(body.get('json'));
  const view = JSON.parse(body.get('viewJson'));
  if (!Array.isArray(runtime?.nodes) || !Array.isArray(view?.schema?.children)
    || (logic ? runtime.props?.processCode !== target.processCode : view.bindingForm !== target.formUuid)) {
    throw new Error('designer_save_definition_missing');
  }
  return { runtime, view };
}

function playwright() {
  try {
    return require(require.resolve('playwright', { paths: [process.cwd(), __dirname] }));
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') {
      throw new Error('playwright_unavailable');
    }
    throw error;
  }
}

function compileNativeApprover(authRef, target, edit, dependencies) {
  return compileNative(authRef, target, edit, false, dependencies);
}

function compileLogicflow(authRef, target, schema, dependencies) {
  return compileNative(authRef, target, { schema }, true, dependencies);
}

async function compileNative(authRef, target, edit, logic, dependencies = {}) {
  const browserLibrary = dependencies.playwright || playwright();
  const { headers } = await (dependencies.authHeaders || resolveBearerAuthHeaders)();
  if (!headers.Authorization) { throw new Error('designer_auth_unavailable'); }
  const origin = new URL(authRef.baseUrl);
  if (origin.protocol !== 'https:' || origin.username || origin.password) { throw new Error('designer_origin_invalid'); }
  const destination = new URL(
    '/dingtalk/web/' + encodeURIComponent(target.appType) + '/design/newDesigner', origin
  );
  destination.searchParams.set('processCode', target.processCode);
  if (logic) { destination.searchParams.set('isLogic', 'true'); }
  else { destination.searchParams.set('processId', target.processId); }
  const savePath = '/alibaba/web/' + target.appType + '/query/simpleProcess/' +
    (logic ? 'saveProcess.json' : 'saveProcessById.json');
  const browser = await browserLibrary.chromium.launch({ headless: true, timeout: NAVIGATION_TIMEOUT });
  let context;
  try {
    context = await browser.newContext({ serviceWorkers: 'block' });
    const saves = [];
    await context.route('**/*', async route => {
      try {
        const request = route.request();
        const url = new URL(request.url());
        const sameOrigin = url.origin === origin.origin;
        if (request.method() !== 'GET' && request.method() !== 'HEAD') {
          if (sameOrigin && url.pathname === savePath && request.method() === 'POST') {
            saves.push({ postData: request.postData() });
          }
          await route.abort();
        } else if (!sameOrigin) {
          await route.continue();
        } else {
          // Follow redirects in the browser, keeping auth on the original origin.
          const response = await route.fetch({ headers: { ...request.headers(), ...headers }, maxRedirects: 0 });
          await route.fulfill({ response });
        }
      } catch {
        await route.abort().catch(() => {});
      }
    });
    const page = await context.newPage();
    const response = await page.goto(destination.href, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT });
    if (!response?.ok() || new URL(page.url()).origin !== origin.origin) {
      throw new Error('designer_load_failed');
    }
    await page.waitForFunction(() => Boolean(globalThis.canvasEngineAPI?.save && globalThis.canvasDocument),
      null, { timeout: NAVIGATION_TIMEOUT });
    const verified = await page.evaluate(({ appType, formUuid, processCode }) => (
      globalThis.pageConfig?.appType === appType && globalThis.pageConfig?.formUuid === formUuid
      && globalThis.pageConfig?.processCode === processCode
    ), target);
    if (!verified) { throw new Error('designer_context_mismatch'); }

    const captureSave = async applyEdit => {
      const index = saves.length;
      const capture = page.waitForEvent('requestfailed', {
        predicate: request => new URL(request.url()).pathname === savePath,
        timeout: SAVE_TIMEOUT,
      });
      const invoke = page.evaluate(replacement => {
        if (replacement?.schema) {
          globalThis.canvasDocument.import(replacement.schema);
        } else if (replacement) {
          const node = globalThis.canvasDocument.getNode(replacement.nodeId);
          const rule = node?.getPropValue('approverRules');
          if (!Array.isArray(rule?.approvals) || rule.approvals[replacement.index]?.id !== replacement.fromUserId) {
            throw new Error('designer_approver_mismatch');
          }
          const approvals = rule.approvals.slice();
          approvals[replacement.index] = replacement.member;
          node.setPropValue('approverRules', { ...rule, approvals });
        }
        globalThis.canvasEngineAPI.save();
      }, applyEdit);
      await Promise.all([capture, invoke]);
      if (saves.length !== index + 1) { throw new Error('designer_save_not_unique'); }
      return decodeSave(saves[index], target, logic);
    };
    const before = await captureSave(null);
    const after = await captureSave(edit);
    return { before, after };
  } finally {
    if (context?.unrouteAll) { await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {}); }
    await browser.close();
  }
}

module.exports = { compileNativeApprover, compileLogicflow, decodeSave };
