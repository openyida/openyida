'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { hash, writePrivate } = require('../integration/integration-baseline');
const { parse } = require('../integration/integration-manage');
const { check, patch, describe, flowButtons, mergeRelations } = require('./form-detail-layout');

const writes = ['layout', 'relations', 'publish', 'enable', 'disable'];
const relationCode = 'DETAIL';
const statuses = ['PUBLISH', 'UNPUBLISH'];

function service(auth, appType, formUuid) {
  const client = createYidaClient({ authRef: auth });
  async function request(endpoint, params, method = 'get') {
    const response = await client[method](`/dingtalk/web/${appType}/query/${endpoint}.json`, params, { silentStatus: true });
    check(response?.success === true, endpoint, { errorCode: response?.errorCode });
    return response.content;
  }

  async function form(id) {
    const result = await request('formdesign/getFormAndAppInfo', { appType, formUuid: id });
    const found = result?.formDatas?.values?.filter(entry => entry.formUuid === id);
    check(result?.appType === appType && result.supportMeta3 === 'y' && found?.length === 1
      && ['receipt', 'process'].includes(found[0].formType), 'unsupported_form', { formUuid: id });
    return found[0];
  }

  async function relations() {
    const rows = await request('formdata/getAssociatedForm', { formUuid });
    check(Array.isArray(rows) && new Set(rows.map(row => row.formUuid)).size === rows.length, 'invalid_candidates');
    const result = [];
    for (const row of rows) {
      const id = row.formUuid;
      check(id && row.appType === appType && ['y', 'n'].includes(row.showTerm), 'invalid_relation', { formUuid: id });
      const source = await form(id);
      const fields = source.fields?.filter(field => {
        const target = field.props?.associationForm;
        return field.componentName === 'AssociationFormField' && !field.parentFieldId
          && target?.appType === appType && target.formUuid === formUuid;
      }).map(field => ({ fieldId: field.fieldId, name: field.name }));
      check(source.formType === row.formType && fields?.length && fields.every(field => field.fieldId), 'unverified_relation', { formUuid: id });
      result.push({ formUuid: id, title: source.title, showTerm: row.showTerm, match: 'OR', fields });
    }
    return result;
  }

  async function template() {
    const records = await request('configdesign/listConfigDesignInfo', { formUuid, relationCode });
    const buttons = await request('customButtonManage/list', { formUuid });
    check(Array.isArray(records) && records.length <= 1 && Array.isArray(buttons), 'ambiguous_detail');
    const info = records[0];
    if (!info) { return { buttons, version: 0, draft: null, published: null, enabled: false }; }
    const { designId, version, status } = info;
    const owns = item => item?.appType === appType && item.formUuid === formUuid
      && item.designId === designId && item.relationCode === relationCode;
    check(designId && owns(info) && info.type === 'custom' && Number.isInteger(version) && version >= 0
      && statuses.includes(status) && (version || status === 'UNPUBLISH'), 'invalid_detail');
    async function load(draft) {
      const record = await request('configdesign/getConfigDesign', { designId, draft });
      check(owns(record) && record.version === (draft ? 0 : version) && record.content
        && record.status === (draft ? 'UNPUBLISH' : 'PUBLISH'), 'version_mismatch');
      return record.content;
    }
    return { designId, version, enabled: status === 'PUBLISH', modified: info.gmtModified,
      buttons, draft: await load(true), published: version ? await load(false) : null };
  }

  async function verifyVersion({ designId, version, published }) {
    const runtime = await request('configdesign/getConfigSchema', { designId, version }, 'postFormOnce');
    check(runtime?.pages?.[0]?.id === formUuid && hash(describe(runtime)) === hash(describe(published)), 'runtime_layout_mismatch');
    // The layout check fixes block identity and order. Missing buttons must not be treated as [].
    const buttons = flowButtons(runtime);
    check(buttons.every(Array.isArray) && hash(buttons) === hash(flowButtons(published)), 'runtime_buttons_mismatch');
  }

  async function write(action, state, value) {
    if (action === 'relations') {
      // Native save is a mutating GET. Never replay it on network errors.
      const config = JSON.stringify(value.map(row => ({ formUuid: row.formUuid, showTerm: row.showTerm })));
      check(encodeURIComponent(config).length < 7500, 'relation_url_too_long');
      return request('formdata/saveAssociatedForm', { formUuid, config }, 'getOnce');
    }
    const { designId } = state;
    const post = (name, args) => request('configdesign/' + name, args, 'postFormOnce');
    if (action === 'disable' || action === 'enable') {
      return post('switchConfigDesignStatus', { designId, status: value ? 'PUBLISH' : 'UNPUBLISH' });
    }
    const content = JSON.stringify(value);
    if (!designId) {
      return post('createConfigDesign', {
        formUuid, relationCode, type: 'custom', content,
        name: JSON.stringify({ type: 'i18n', zh_CN: '自定义详情页', en_US: 'Custom Detail Page' }),
        description: JSON.stringify({ type: 'i18n', zh_CN: '', en_US: '' }),
      });
    }
    return post(action === 'layout' ? 'updateConfigDesign' : 'publishAndSaveConfigDesign', { designId, content });
  }
  return { form, template, relations, write, verifyVersion };
}

function summary(state) {
  const { draft, published, version, designId, enabled, buttons } = state;
  return { designId, version, enabled, buttonCount: buttons.length, unpublishedChanges: hash(draft) !== hash(published),
    blocks: describe(draft), publishedBlocks: describe(published) };
}

function matches(action, before, after, expected, receipt) {
  if (action === 'relations') { return hash(after) === hash(expected); }
  if (!after.designId || after.designId !== (before.designId || receipt) || hash(before.buttons) !== hash(after.buttons)) { return false; }
  if (action === 'publish') {
    return after.enabled && after.version > before.version && hash(after.published) === hash(expected) && hash(after.draft) === hash(expected);
  }
  return after.version === before.version && hash(after.published) === hash(before.published)
    && hash(after.draft) === hash(action === 'layout' ? expected : before.draft)
    && after.enabled === (action === 'layout' ? before.enabled : expected);
}

async function execute(args, auth = createAuthRef()) {
  const { positional, flags } = parse(args, ['config', 'instance', 'apply']);
  const [action, appType, formUuid] = positional;
  const mutate = writes.includes(action);
  check(positional.length === 3 && (mutate || ['inspect', 'verify'].includes(action))
    && /^APP_[A-Za-z0-9_-]+$/.test(appType) && /^FORM-[A-Za-z0-9_-]+$/.test(formUuid)
    && !flags.confirm && Boolean(flags.instance) === (action === 'verify')
    && Boolean(flags.config) === ['verify', 'layout', 'relations'].includes(action)
    && Number(Boolean(flags.apply)) + Number(Boolean(flags['dry-run'])) === Number(mutate), 'arguments');
  const config = flags.config ? JSON.parse(fs.readFileSync(flags.config, 'utf8')) : null;
  const api = service(auth, appType, formUuid);
  const target = { appType, formUuid };
  if (action === 'verify') { return require('./form-detail-verify').verify(auth, target, flags.instance, config); }
  const { formType } = await api.form(formUuid);
  if (action === 'inspect') {
    return { ...target, formType, ...summary(await api.template()), relations: await api.relations(), remoteWrites: 0 };
  }
  check(auth.userId && auth.corpId, 'identity_required');
  const relation = action === 'relations';
  const read = relation ? api.relations : api.template;
  const before = await read();
  const output = { ...target, formType, action, before: relation ? before : summary(before), remoteWrites: 0 };
  let value, changed;
  if (relation) {
    value = mergeRelations(before, config);
    changed = hash(value) !== hash(before);
    output.after = value;
    output.scope = 'default_and_published_detail';
  } else if (action === 'layout') {
    value = patch(before.draft, formType === 'process', config, formUuid);
    changed = hash(value) !== hash(before.draft);
    output.after = describe(value);
    output.scope = 'draft';
  } else {
    check(before.designId && (action === 'publish' || before.version > 0), 'no_version');
    if (action === 'publish') {
      value = patch(before.draft, formType === 'process', {}, formUuid);
      changed = output.before.unpublishedChanges || !before.enabled || hash(value) !== hash(before.published);
    } else {
      value = action === 'enable';
      changed = before.enabled !== value;
    }
    output.after = { enabled: action !== 'disable', publishDraft: action === 'publish' };
    output.scope = 'live';
  }
  const identity = { baseUrl: auth.baseUrl, corpId: auth.corpId, userId: auth.userId };
  // Before the first save the native endpoint assembles hidden candidates in parallel.
  // Ignore their order only when explicitly positioning every single one.
  const reordered = relation && before.every(row => row.showTerm === 'n')
    && config.changes.length === before.length && config.changes.every(change => change.after !== undefined);
  const baseline = reordered ? [...before].sort((a, b) => a.formUuid.localeCompare(b.formUuid)) : before;
  const fingerprint = hash({ identity, target, formType, before: baseline, action, value });
  if (!flags.apply) { return { ...output, changed, fingerprint }; }
  check(flags.apply === fingerprint, 'stale_preview', { remoteWrites: 0 });
  if (!changed) { return { ...output, changed }; }
  const backup = path.resolve('project/.cache/openyida/form-detail', randomUUID() + '.json');
  writePrivate(backup, { target, before, fingerprint }, true);
  let receipt, problem;
  try { receipt = await api.write(action, before, value); } catch (error) { problem = error.details?.reason || 'write_unknown'; }
  let current;
  let ok = false;
  try {
    current = await read();
    if (['publish', 'enable'].includes(action) && current.enabled && current.version > 0) {
      await api.verifyVersion(current);
    }
    ok = matches(action, before, current, value, receipt);
  } catch (error) { problem ||= error.details?.reason || 'readback_failed'; }
  check(ok, 'inspect_before_retry', { action, backup, problem, mutationAttempted: true, retrySafe: false,
    designId: current?.designId || before.designId, version: current?.version, enabled: current?.enabled });
  return { ...output, changed, remoteWrites: 1, backup, readbackVerified: true,
    recoveredByReadback: Boolean(problem), current: relation ? current : summary(current) };
}

async function run(args) {
  const result = await execute(args);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

module.exports = { run, execute, matches };
