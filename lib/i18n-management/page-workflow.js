'use strict';

const fs = require('fs');
const path = require('path');
const { requireSchemaServerRevision } = require('../core/server-revision');
const { BASIC_LANGUAGES, hash, normalizeLanguageTag, problem, readAll, verifyWrite } = require('./contract');
const { collectKeys, entry, expectedValue, getAt, matchesReference, parseObject, scanSchema, scopeHash, setAt, textsOf, validatePlan } = require('./page-plan');

const PAGE_TYPES = new Set(['receipt', 'process', 'display', 'report', 'portal']);
const VIEW_TYPES = new Set(['receipt', 'process']);

function writeNew(file, value) {
  const absolute = path.resolve(file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return absolute;
}

async function navigation(appType, api, authRef) {
  const result = api.unwrapContent(await api.appGet(appType, '/query/formnav/getFormNavigationListByOrderAndType.json', {}, authRef), 'navigation');
  if (!Array.isArray(result)) { throw problem('I18N_NAVIGATION_INVALID'); }
  const pages = [];
  const visit = nodes => nodes.forEach(node => {
    if (node && (node.formUuid || node.navUuid) && node.formType) {
      pages.push({ ...node, formUuid: node.formUuid || node.navUuid });
    }
    if (Array.isArray(node?.children)) { visit(node.children); }
  });
  visit(result);
  if (new Set(pages.map(page => page.formUuid)).size !== pages.length) { throw problem('I18N_NAVIGATION_INVALID'); }
  return pages;
}

async function readSchema(appType, formUuid, api, authRef) {
  const result = await api.appGet(appType, `/alibaba/web/${appType}/_view/query/formdesign/getFormSchema.json`,
    { formUuid, schemaVersion: 'V5', domainCode: 'tEXDRG' }, authRef);
  const schema = parseObject(api.unwrapContent(result, 'getFormSchema'));
  if (!schema || !Array.isArray(schema.pages)) { throw problem('I18N_SCHEMA_INVALID'); }
  requireSchemaServerRevision(schema);
  return schema;
}

async function readViews(appType, formUuid, api, authRef) {
  const value = api.unwrapContent(await api.appGet(appType, `/dingtalk/web/${appType}/query/dataview/listDataViewInForm.json`,
    { appType, formUuid }, authRef), 'listDataViewInForm');
  if (!Array.isArray(value)) { throw problem('I18N_VIEWS_INVALID'); }
  return value.map(view => ({ ...view, name: parseObject(view.name), status: parseObject(view.status) }));
}

async function oldItems(appType, api, authRef) {
  return new Map((await readAll(async page => {
    const result = api.unwrapContent(await api.appGet(appType, '/_view/query/formi18n/list.json',
      { currentPage: page, pageSize: 100, _api: 'i18n.load' }, authRef), 'legacy-i18n');
    return result;
  })).map(item => [item.i18nKey, item]));
}

async function scan(appType, options, api, authRef) {
  const [overview, pages] = await Promise.all([api.getOverview(appType, authRef), navigation(appType, api, authRef)]);
  const mode = options.legacy ? 'legacy' : 'extract';
  const legacy = await oldItems(appType, api, authRef);
  const selected = options.form_uuid ? pages.filter(page => page.formUuid === options.form_uuid) : pages;
  if (!selected.length && !options.resources) { throw problem('I18N_PAGE_NOT_FOUND'); }
  const includePages = !options.resources || String(options.resources).split(',').some(item => ['all', 'pages'].includes(item));
  const plan = { version: 1, appType, baseUrl: authRef.baseUrl, corpId: authRef.corpId || '', mode,
    allPages: !options.form_uuid && includePages, pages: [], skipped: [] };
  for (const page of includePages ? selected : []) {
    if (!PAGE_TYPES.has(page.formType)) { plan.skipped.push({ formUuid: page.formUuid, formType: page.formType }); continue; }
    const schema = await readSchema(appType, page.formUuid, api, authRef);
    const settings = { mode, defaultLanguage: overview.config.defaultLanguage, oldItems: legacy,
      loose: page.formType === 'report' };
    const scanned = scanSchema(appType, page.formUuid, schema, settings);
    const title = page.i18nTitle || page.title;
    const titleEntry = entry(appType, page.formUuid, 'title', [], title,
      textsOf(title, settings.defaultLanguage), mode, legacy);
    if (titleEntry) { scanned.entries.push(titleEntry); }
    if (VIEW_TYPES.has(page.formType)) {
      for (const view of await readViews(appType, page.formUuid, api, authRef)) {
        if (!view.viewUuid || view.formUuid !== page.formUuid) { throw problem('I18N_VIEW_TARGET_MISMATCH'); }
        const item = entry(appType, page.formUuid, 'view', [view.viewUuid], view.name,
          textsOf(view.name, settings.defaultLanguage), mode, legacy);
        if (item) { scanned.entries.push(item); }
      }
    }
    // Preserve existing inline values. Draft only languages the current platform permits.
    if (!overview.ability.enabled && mode !== 'legacy') {
      scanned.entries.forEach(item => { item.i18nText = Object.fromEntries(Object.entries(item.i18nText)
        .filter(([tag]) => BASIC_LANGUAGES.includes(tag))); });
    }
    scanned.translationReview = scanned.entries.map(item => ({ i18nKey: item.i18nKey,
      sameAsSource: Object.entries(item.i18nText).filter(([tag, text]) => tag !== settings.defaultLanguage
        && text && text === item.i18nText[settings.defaultLanguage]).map(([tag]) => tag) }))
      .filter(item => item.sameAsSource.length);
    plan.pages.push({ formUuid: page.formUuid, formType: page.formType, revision: schema.gmtModified,
      schemaHash: hash(schema), ...scanned });
  }
  if (options.resources) {
    plan.resourceSelection = options.resources;
    plan.writeLocale = normalizeLanguageTag(options.write_locale || overview.config.defaultLanguage);
    if (!overview.config.languageList.some(item => item.languageTag === plan.writeLocale && item.enabled)) {
      throw problem('I18N_RESOURCE_LOCALE_INVALID');
    }
    plan.resources = await require('./resource-workflow').scan(appType, selected, options, api, authRef, {
      mode, defaultLanguage: overview.config.defaultLanguage, oldItems: legacy, advanced: overview.ability.enabled });
  }
  plan.scopeHash = scopeHash(plan);
  const file = options.out ? writeNew(options.out, plan) : undefined;
  return { success: true, appType, plan, ...(file ? { file } : {}),
    translationSource: 'local-agent', guidance: overview.translationGuidance };
}

function readAction(appType, formUuid) {
  return { command: 'openyida', argv: ['i18n', 'scan', appType, '--form-uuid', formUuid] };
}

async function preparePage(appType, page, api, authRef) {
  const schema = await readSchema(appType, page.formUuid, api, authRef);
  const schemaEntries = page.entries.filter(item => item.kind === 'schema');
  const alreadySaved = schemaEntries.every(item => matchesReference(getAt(schema, item.path), item));
  if (hash(schema) !== page.schemaHash && !(schemaEntries.length && alreadySaved)) {
    throw problem('I18N_SCHEMA_CHANGED', { formUuid: page.formUuid, nextAction: readAction(appType, page.formUuid) }, 'changed');
  }
  const nav = (await navigation(appType, api, authRef)).find(item => item.formUuid === page.formUuid);
  if (!nav || nav.formType !== page.formType) { throw problem('I18N_PAGE_NOT_FOUND'); }
  const views = page.entries.some(item => item.kind === 'view') ? await readViews(appType, page.formUuid, api, authRef) : [];
  for (const item of page.entries) {
    const current = item.kind === 'schema' ? getAt(schema, item.path) : item.kind === 'title'
      ? nav.i18nTitle || nav.title : views.find(view => view.viewUuid === item.path[0])?.name;
    if (hash(parseObject(current)) !== hash(parseObject(item.original)) && !matchesReference(current, item)) {
      throw problem('I18N_RESOURCE_CHANGED', { formUuid: page.formUuid, kind: item.kind,
        nextAction: readAction(appType, page.formUuid) }, 'changed');
    }
  }
  return { schema, nav, views, alreadySaved };
}

async function savePage(appType, page, plan, api, authRef, backupDir) {
  let prepared = await preparePage(appType, page, api, authRef);
  const backupPath = writeNew(path.join(backupDir, `${page.formUuid}-${Date.now()}.json`), prepared);
  for (const item of page.entries) {
    const existing = await api.getI18nItem(appType, item.i18nKey, authRef);
    if (existing && Object.entries(existing.i18nText || {}).some(([tag, text]) => item.i18nText[tag] !== text)) {
      throw problem('I18N_KEY_CHANGED', { i18nKey: item.i18nKey }, 'changed');
    }
    if (!existing || hash(existing.i18nText) !== hash(item.i18nText)) {
      await api.upsertI18nItem(appType, item, authRef);
    }
  }
  prepared = await preparePage(appType, page, api, authRef);
  const schemaEntries = page.entries.filter(item => item.kind === 'schema');
  if (schemaEntries.length) {
    for (const item of schemaEntries) { setAt(prepared.schema, item.path, expectedValue(item)); }
    const config = parseObject(prepared.schema.config) || {};
    const keys = collectKeys(prepared.schema);
    prepared.schema.config = { ...config, i18nKeyList: keys };
    delete prepared.schema.i18nData;
    // Append binding preserves references outside this extraction's scope.
    await api.bindI18nKeys(appType, { formUuid: page.formUuid, i18nKeys: keys, targetType: 'page' }, authRef);
    if (!prepared.alreadySaved) {
      const result = await api.appPost(appType, `/alibaba/web/${appType}/_view/query/formdesign/saveFormSchema.json`, {
        formUuid: page.formUuid, content: JSON.stringify(prepared.schema), gmtModified: prepared.schema.gmtModified,
        schemaVersion: 'V5', domainCode: 'tEXDRG',
      }, authRef);
      api.assertSuccess(result, 'saveFormSchema');
    }
    await verifyWrite(appType, page.formUuid, () => readSchema(appType, page.formUuid, api, authRef), value =>
      schemaEntries.every(item => matchesReference(getAt(value, item.path), item))
      && keys.every(key => (parseObject(value.config)?.i18nKeyList || []).includes(key)),
    ['scan', appType, '--form-uuid', page.formUuid]);
  }
  for (const item of page.entries.filter(value => value.kind !== 'schema')) {
    const expected = expectedValue(item);
    const current = item.kind === 'title' ? parseObject(prepared.nav.i18nTitle || prepared.nav.title)
      : prepared.views.find(view => view.viewUuid === item.path[0])?.name;
    if (matchesReference(current, item)) { continue; }
    await api.bindI18nKeys(appType, { formUuid: page.formUuid, i18nKeys: [item.i18nKey],
      targetType: item.kind === 'view' ? 'views' : 'page' }, authRef);
    if (item.kind === 'title') {
      api.assertSuccess(await api.appPost(appType, `/dingtalk/web/${appType}/query/formdesign/updateFormTitle.json`,
        { formUuid: page.formUuid, title: JSON.stringify(expected) }, authRef), 'updateFormTitle');
      await verifyWrite(appType, 'title', () => navigation(appType, api, authRef), value => {
        const actual = value.find(node => node.formUuid === page.formUuid);
        return matchesReference(actual?.i18nTitle || actual?.title, item);
      }, ['scan', appType, '--form-uuid', page.formUuid]);
    } else {
      const view = prepared.views.find(value => value.viewUuid === item.path[0]);
      if (!view.status || typeof view.status !== 'object') { throw problem('I18N_VIEW_STATUS_INVALID'); }
      api.assertSuccess(await api.appPost(appType, `/dingtalk/web/${appType}/query/dataview/updateBaseInfo.json`, {
        formUuid: page.formUuid, viewUuid: item.path[0], name: JSON.stringify(expected), status: JSON.stringify(view.status),
        ...(view.description !== undefined && view.description !== null ? { description: typeof view.description === 'string'
          ? view.description : JSON.stringify(view.description) } : {}),
      }, authRef), 'updateBaseInfo');
      await verifyWrite(appType, 'view', () => readViews(appType, page.formUuid, api, authRef), value =>
        matchesReference(value.find(view => view.viewUuid === item.path[0])?.name, item),
      ['scan', appType, '--form-uuid', page.formUuid]);
    }
  }
  return { formUuid: page.formUuid, entries: page.entries.length, readbackVerified: true, backupPath,
    manualSources: page.manualSources, planHash: plan.scopeHash };
}

async function apply(appType, options, api, authRef, migration) {
  if (options.confirm !== true || !options.file) { throw problem('I18N_PLAN_CONFIRM_REQUIRED'); }
  const plan = validatePlan(JSON.parse(fs.readFileSync(options.file, 'utf8')), appType, authRef);
  if (migration && plan.mode !== 'legacy') { throw problem('I18N_MIGRATION_PLAN_REQUIRED'); }
  const tags = [...plan.pages, ...(plan.resources || [])].flatMap(page => page.entries.flatMap(item => Object.keys(item.i18nText)));
  await api.ensureI18nAvailable(appType, authRef, tags);
  // Check every selected page before the first mutation. A retry still checks current resources.
  for (const page of plan.pages) { await preparePage(appType, page, api, authRef); }
  for (const resource of plan.resources || []) {
    await require('./resource-workflow').prepare(appType, resource, plan.writeLocale, api, authRef);
  }
  const backupRoot = path.join(process.cwd(), '.cache', 'openyida', 'i18n', hash(appType).slice(0, 12));
  fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
  const backupDir = fs.mkdtempSync(path.join(backupRoot, `${Date.now()}-`));
  const results = [];
  const resourceResults = [];
  try {
    for (const page of plan.pages) { results.push(await savePage(appType, page, plan, api, authRef, backupDir)); }
    for (const resource of plan.resources || []) {
      resourceResults.push(await require('./resource-workflow').apply(appType, resource, plan.writeLocale, api, authRef, backupDir));
    }
    let marker = null;
    if (migration && plan.allPages && !plan.skipped.length) {
      // Re-scan current navigation and old references before marking an application upgraded.
      const remaining = await scan(appType, { legacy: true, ...(plan.resources ? { resources: plan.resourceSelection || 'all', write_locale: plan.writeLocale } : {}) }, api, authRef);
      if ([...remaining.plan.pages, ...(remaining.plan.resources || [])].some(page => page.entries.length) || remaining.plan.skipped.length) { throw problem('I18N_MIGRATION_INCOMPLETE'); }
      marker = await api.upgradeAppI18n(appType, authRef);
    }
    return { success: true, appType, results, resourceResults, readbackVerified: true, marker,
      nativeContentMigrated: migration && plan.allPages && !plan.skipped.length,
      skipped: plan.skipped, manualSources: plan.pages.flatMap(page => page.manualSources) };
  } catch (error) {
    error.details = { ...error.details, partial: true, retrySafe: false, residual: { completedPages: results, completedResources: resourceResults, backupDir },
      nextAction: { command: 'openyida', argv: ['i18n', 'scan', appType, ...(migration ? ['--legacy'] : [])] } };
    throw error;
  }
}

async function run(action, appType, options, api) {
  const authRef = api.getAuthRef();
  if (action === 'scan') { return scan(appType, options, api, authRef); }
  return apply(appType, options, api, authRef, action === 'migrate');
}

module.exports = { apply, navigation, readSchema, readViews, run, scan };
