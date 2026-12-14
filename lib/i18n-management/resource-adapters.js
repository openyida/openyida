'use strict';

const { hash, problem } = require('./contract');
const { parseObject } = require('./page-plan');
const button = require('../app/custom-button');
const messages = require('../app/form-message');
const flowBaseline = require('../integration/integration-baseline');

async function read(appType, resource, api, auth) {
  const get = async (endpoint, params = {}) => parseObject(api.unwrapContent(await api.appGet(appType, endpoint, params, auth), endpoint));
  const { type, id, formUuid } = resource;
  if (type === 'app') {
    const value = await get('/query/app/getAppIncludingAecpInfo.json', { appKey: appType });
    if (value?.appType !== appType) { throw problem('I18N_RESOURCE_TARGET_MISMATCH'); }
    return { ...value, appName: parseObject(value.appName), description: parseObject(value.description) };
  }
  if (type === 'button') {
    const values = await get(`/dingtalk/web/${appType}/query/customButtonManage/list.json`, { formUuid });
    if (!Array.isArray(values)) { throw problem('I18N_RESOURCE_INVALID'); }
    const value = values.map(button.normalize).find(item => item.buttonUuid === id);
    if (!value || value.formUuid && value.formUuid !== formUuid) { throw problem('I18N_RESOURCE_TARGET_MISMATCH'); }
    return value;
  }
  if (type === 'message') {
    const values = await get('/query/formMsgTpl/listFormMessageBind.json', { formUuid });
    if (!Array.isArray(values)) { throw problem('I18N_RESOURCE_INVALID'); }
    const value = values.map(messages.normalize).find(item => item.id === id);
    if (!value || value.formUuid && value.formUuid !== formUuid) { throw problem('I18N_RESOURCE_TARGET_MISMATCH'); }
    return value;
  }
  if (type === 'card') {
    const value = await get('/visual/dataCardRpc/getCardSchema.json', { cardCode: id, draft: true });
    if (value?.cardCode !== id || value.appType && value.appType !== appType) { throw problem('I18N_RESOURCE_TARGET_MISMATCH'); }
    return { ...value, cardName: parseObject(value.cardName), description: parseObject(value.description),
      schemaBody: require('../app/data-card').validateSchema(parseObject(value.schemaBody)) };
  }
  if (type === 'flow') {
    const target = { appType, formUuid, processCode: id };
    const state = await flowBaseline.readState(auth, target);
    const baseline = flowBaseline.loadBaseline(auth, target);
    if (hash(baseline.viewJson) !== hash(state.viewJson)
      || baseline.state?.fingerprint && baseline.state.fingerprint !== state.fingerprint) { throw problem('I18N_FLOW_BASELINE_CHANGED'); }
    return { ...baseline, currentState: state };
  }
  if (type === 'process') {
    return require('./process-baseline').read(auth, { appType, formUuid, processCode: id });
  }
  throw problem('I18N_RESOURCE_TYPE_INVALID');
}

function snapshot(resource, value) {
  if (resource.type === 'message') {
    // The native DTO initializes audit dates on each list call. They are not
    // concurrency tokens; all writable configuration remains in the snapshot.
    const { gmtModified: _modified, gmtCreate: _created, creator: _creator, modifier: _modifier, ...native } = value.native;
    return hash({ ...value, native });
  }
  if (resource.type === 'app') {
    // Ignore visitor-derived fields while retaining app settings and metadata.
    const { lastEdit: _last, lastEditor: _editor, lastEditorName: _name, collected: _collected,
      gmtLastVisit: _visit, ...rest } = value;
    return hash(rest);
  }
  if (['flow', 'process'].includes(resource.type)) { return hash({ processJson: value.processJson, viewJson: value.viewJson, state: value.currentState }); }
  return hash(value);
}

async function save(appType, resource, expected, api, auth, before) {
  const post = async (endpoint, params) => api.assertSuccess(await api.appPost(appType, endpoint, params, auth), endpoint);
  const { type, id, formUuid } = resource;
  if (type === 'app') {
    const payload = require('../app/update-app').buildUpdateAppPostData({ appType, desc: expected.description || {} }, expected, auth);
    payload.appName = JSON.stringify(expected.appName);
    payload.description = JSON.stringify(expected.description);
    await post('/query/app/updateApp.json', payload);
  } else if (type === 'button') {
    await post(`/dingtalk/web/${appType}/query/customButtonManage/saveButtonConfig.json`, button.serialize(expected, formUuid, id));
  } else if (type === 'message') {
    const card = { ...parseObject(expected.native.cardConfig), cardTitle: expected.template.title, mainContent: expected.template.content };
    if (card.buttons?.[0] && expected.template.button) { card.buttons[0] = { ...card.buttons[0], ...expected.template.button }; }
    await post('/query/formMsgTpl/saveOrUpdateMessageBind.json', { ...expected.native, id, formUuid, cardConfig: JSON.stringify(card) });
  } else if (type === 'card') {
    if (hash(before?.cardName) !== hash(expected.cardName)) {
      await post('/visual/dataCardRpc/updateCardTitle.json', { cardCode: id, cardName: JSON.stringify(expected.cardName) });
    }
    if (hash(before?.schemaBody) !== hash(expected.schemaBody)) {
      await post('/visual/dataCardRpc/updateCard.json', { cardCode: id, schemaBody: JSON.stringify(expected.schemaBody) });
    }
  } else if (type === 'flow') {
    if (expected.currentState.binding.status !== 'n') { throw problem('I18N_FLOW_MUST_BE_DISABLED'); }
    const target = { appType, formUuid, processCode: id };
    await require('../process/services/process-service').assertAutomationCycle(auth, { ...target,
      processJson: expected.processJson, viewJson: expected.viewJson });
    const result = await require('../integration/integration-api').saveProcess(auth, { ...target,
      processJson: expected.processJson, viewJson: expected.viewJson, isOnline: false, oneShot: true });
    api.assertSuccess(result, 'saveProcess');
    await flowBaseline.recordBaseline(auth, target, expected.processJson, expected.viewJson, expected.nodeIdMap);
  } else if (type === 'process') {
    await require('./process-baseline').save(auth, { appType, formUuid, processCode: id }, expected);
  } else { throw problem('I18N_RESOURCE_TYPE_INVALID'); }
}

module.exports = { read, save, snapshot };
