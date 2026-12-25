'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createAuthRef, createYidaClient } = require('../core/yida-client');
const { queryProcessTasks, selectTask, verifiedTask } = require('./process-tasks');

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId = value => typeof value === 'string' && /^[\w-]+$/.test(value);
const decimal = value => (typeof value === 'string' || Number.isSafeInteger(value))
  && /^[1-9][0-9]*$/.test(String(value)) ? String(value) : '';
const submitter = 'sid-restartevent';
const controls = { transfer: 'forward', 'add-sign': 'append', return: 'return' };

function check(ok, reason, details = {}) {
  if (!ok) {
    throw new CliError(t('help.process_action_error', reason), {
      code: 'PROCESS_ACTION_' + reason, details: { retrySafe: false, ...details },
    });
  }
}

function parse(args) {
  const [appType, formUuid, processInstanceId, ...rest] = args;
  check([appType, formUuid, processInstanceId].every(validId) && appType.startsWith('APP_')
    && formUuid.startsWith('FORM') && !processInstanceId.startsWith('--'), 'ARGUMENT');
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    check(flag.startsWith('--') && !Object.hasOwn(flags, flag), 'ARGUMENT');
    if (['--confirm', '--dry-run', '--json'].includes(flag)) { flags[flag] = true; }
    else {
      const value = rest[++i];
      check(value?.trim() && !value.startsWith('--'), 'ARGUMENT');
      flags[flag] = value;
    }
  }
  const action = flags['--action'];
  const target = { appType, formUuid, processInstanceId };
  const verify = flags['--verify'];
  const apply = flags['--apply'];
  const allowed = ['--json', '--dry-run'];
  const verifyReturn = flags['--verify-return'];
  if (verifyReturn) {
    check((decimal(verifyReturn) || /^record-[1-9][0-9]*$/.test(verifyReturn)) && Object.keys(flags).every(k => k === '--json' || k === '--verify-return'), 'ARGUMENT');
    return { ...target, verifyReturn };
  }
  if (verify || !action) {
    check(Object.keys(flags).every(k => allowed.includes(k) || k === '--verify')
      && (!verify || /^[a-f0-9]{64}$/.test(verify)), 'ARGUMENT');
    return { ...target, verify };
  }
  check((Object.hasOwn(controls, action) || action === 'withdraw') && !!apply === !!flags['--confirm']
    && (!apply || !flags['--dry-run'] && /^[a-f0-9]{64}$/.test(apply)), 'ARGUMENT');
  allowed.push('--action', '--confirm', '--apply');
  const input = { action };
  if (action !== 'withdraw') {
    allowed.push('--task-id', '--remark');
    input.taskId = decimal(flags['--task-id']);
    input.remark = flags['--remark'];
    check(input.taskId && input.remark && input.remark.length <= 500, 'TASK_AND_REASON_REQUIRED');
  }
  if (action === 'return') {
    allowed.push('--target-activity-id', '--route', '--trigger-rule');
    input.target = flags['--target-activity-id'];
    input.route = flags['--route'];
    input.trigger = flags['--trigger-rule'];
    check(validId(input.target) && (input.target === submitter
      ? ['restart', 'resume'].includes(input.route) : !input.route)
      && (!input.trigger || input.route === 'restart' && ['yes', 'no'].includes(input.trigger)), 'RETURN_TARGET');
  }
  if (action === 'transfer' || action === 'add-sign') {
    allowed.push('--to-user-id');
    input.users = (flags['--to-user-id'] || '').split(',');
    check(input.users.every(validId) && new Set(input.users).size === input.users.length
      && input.users.length <= (action === 'transfer' ? 1 : 10), 'MEMBERS');
  }
  if (action === 'add-sign') {
    allowed.push('--position', '--multi-approve');
    input.position = flags['--position'];
    input.mode = flags['--multi-approve'];
    check(['before', 'after'].includes(input.position)
      && (!input.mode || ['all', 'or'].includes(input.mode)), 'SIGN_MODE');
  }
  check(Object.keys(flags).every(k => allowed.includes(k)), 'ARGUMENT');
  return { ...target, input, apply };
}

async function read(client, url, params) {
  const r = await client.get(url, params, { silentStatus: true });
  check(r?.success === true && !r.__needLogin && !r.__csrfExpired && !r.__nonJsonResponse
    && [null, undefined, '', 0, '0'].includes(r.errorCode) && Object.hasOwn(r, 'content'),
  'READ_UNVERIFIED', { endpoint: url.split('/').pop() });
  return r.content;
}

function taskList(tasks, id, appType, processCode) {
  check(Array.isArray(tasks) && tasks.every(x => x?.processInstanceId === id && decimal(x.taskId)
    && x.appType === appType && x.processCode === processCode && x.status === 'RUNNING'
    && x.actualActionerId && x.activityId)
    && new Set(tasks.map(x => String(x.taskId))).size === tasks.length, 'TASKS_UNVERIFIED');
  return tasks.map(x => ({ taskId: String(x.taskId), activityCode: x.activityId, taskGroupId: x.taskGroupId,
    status: x.status, actualActionerId: x.actualActionerId, originalActionerId: x.originalActionerId, taskMold: x.taskMold }));
}

function records(list, id) {
  check(Array.isArray(list), 'HISTORY_UNVERIFIED');
  const entries = [];
  function visit(row) {
    if (row?.type === 'HISTORY') {
      check(row.processInstanceId === id && decimal(row.id), 'HISTORY_UNVERIFIED');
      entries.push({ id: String(row.id), at: row.operateTime, operator: row.operator, type: row.operateType,
        activity: row.activityId, task: decimal(row.taskId), remark: row.remark,
        recipients: Array.isArray(row.targetUsers) ? row.targetUsers.map(u => u?.userId) : undefined });
    }
    if (Array.isArray(row?.domains)) { row.domains.forEach(visit); }
  }
  list.forEach(visit);
  return entries;
}

async function snapshot(client, target, manager) {
  const { appType, formUuid, processInstanceId: procInstId } = target;
  const base = '/dingtalk/web/' + appType;
  const get = (key, params) => read(client, base + '/query/instance/' + key + '.json', params);
  const instance = await read(client, base + '/v1/process/getInstanceById.json', { processInstanceId: procInstId });
  check(instance?.formUuid === formUuid && instance.processInstanceId === procInstId && instance.processCode
    && instance.instanceStatus && Number.isSafeInteger(instance.gmtModified) && instance.originator?.userId, 'INSTANCE_UNVERIFIED');
  const [history, tasks] = await Promise.all([
    get('getOperationRecords', { formUuid, procInstId }),
    manager ? queryProcessTasks(client, appType, procInstId).then(r => r.content)
      : get('getRunningTasks', { procInstId }).then(r => taskList(r, procInstId, appType, instance.processCode)),
  ]);
  return { instance, tasks, history: records(history, procInstId), base, get, client };
}

function requireNativeChecks(schema, formUuid) {
  check(schema?.instanceData?.id === formUuid && Array.isArray(schema.pages), 'FORM_UNVERIFIED');
  let found = 0;
  function visit(node) {
    if (node?.componentName === 'FormContainer') {
      found++;
      check(node.props?.onProcessActionValidate === false, 'NATIVE_VALIDATION_REQUIRED');
    }
    if (Array.isArray(node?.children)) { node.children.forEach(visit); }
  }
  schema.pages.forEach(page => page.componentsTree?.forEach(visit));
  check(found === 1, 'FORM_UNVERIFIED');
}

async function recipients(auth, users) {
  const members = [];
  for (const userId of users || []) {
    const result = await require('../corp-manager/api').searchUsers({ keyword: userId }, auth);
    const matches = result.users.filter(u => u.userId === userId);
    check(matches.length === 1, 'MEMBER_UNVERIFIED');
    members.push({ userId, name: matches[0].userName });
  }
  return members;
}

async function plan(client, target, input) {
  const { appType, formUuid, processInstanceId: procInstId } = target;
  const auth = client.getAuthRef();
  const { action, manager, taskId, remark, users } = input || {};
  const { instance, tasks, history, get, base } = await snapshot(client, target, manager);
  check(instance.instanceStatus === 'RUNNING', 'NOT_RUNNING');
  const { gmtModified, processCode, version, originator } = instance;
  const common = { formUuid, procInstId };
  const state = { ...target, processCode, version, gmtModified, actor: auth.userId, originator: originator.userId,
    title: instance.title, manager: !!manager };
  let task, active, route, candidates, allowed;
  if (manager) {
    const permission = await require('../app-permission/app-permission').getAppPermission(appType, auth);
    check(permission.appType === appType && ['main', 'data'].some(role =>
      permission.roles[role].userIds.includes(auth.userId)), 'MANAGER_REQUIRED');
    task = selectTask(tasks, taskId);
    check(typeof task.actualActionerId === 'string' && task.actualActionerId.trim(), 'TASKS_UNVERIFIED');
  } else {
    active = await get('getActivityConfig', { ...common, taskId });
    check(active?.processCode === processCode && active.loginUserId === auth.userId, 'IDENTITY_UNVERIFIED');
    const activityId = active.activityId || 'sid_instDetail';
    const params = { formUuid, formInstId: procInstId, activityId };
    const form = base + '/query/formdata/';
    const permission = await read(client, form + 'queryOperatePermission.json', params);
    check(permission?.OPERATE_VIEW === 'y', 'INSTANCE_UNVERIFIED');
    const schema = await read(client, form + 'getFormEditSchema.json', params);
    requireNativeChecks(schema, formUuid);
    const buttons = {};
    for (const name of Object.keys(controls)) {
      const matches = (active.actions || []).filter(x => x.action === controls[name]);
      buttons[name] = matches.length === 1 && matches[0].hidden === false ? matches[0] : null;
    }
    const own = tasks.find(x => x.taskId === decimal(active.todoTaskId)
      && x.actualActionerId === auth.userId && x.activityCode === active.activityId);
    allowed = {
      withdraw: originator.userId === auth.userId && permission?.OPERATE_TERMINATE === 'y'
        && Number.isSafeInteger(instance.gmtCreate) && Date.now() - instance.gmtCreate >= 15000,
      transfer: !!own && !!buttons.transfer && active.allowTaskRedirect === true,
      return: !!own && !!buttons.return && active.allowRestartInstance === true,
      'add-sign': !!own && !!buttons['add-sign'] && active.allowTaskAppend === true && !!active.moldList?.length,
    };
    if (action && action !== 'withdraw') {
      check(own && taskId === own.taskId && !active.openDigitalSign
        && own.originalActionerId === auth.userId, 'NOT_CURRENT_TASK');
      task = own;
      const button = buttons[action];
      check(button && !button.fileRequired && !button.attachmentRequired && !button.remark?.fileRequired,
        'NATIVE_VALIDATION_REQUIRED');
    }
    if (action === 'withdraw' && Number.isSafeInteger(instance.gmtCreate)) {
      check(Date.now() >= instance.gmtCreate + 15000, 'WITHDRAW_PROTECTED', { availableAfter: instance.gmtCreate + 15000 });
    }
    if (action) { check(allowed[action], 'ACTION_UNAVAILABLE'); }
    if (allowed.return && (!action || action === 'return')) {
      const args = { instId: procInstId, activityId };
      candidates = await get('getReturnActivityNodes', args);
      route = await get('getBackOriginatorSetting', args);
      check(Array.isArray(candidates) && candidates.every(x => validId(x.id)), 'RETURN_TARGET');
    }
    Object.assign(state, { activityId, allowed, candidates, route, positions: active.moldList,
      taskId: own?.taskId, processId: active.processId });
  }
  if (!action) { return { state }; }
  const body = { ...common };
  let endpoint;
  if (action === 'withdraw') {
    endpoint = 'terminateInst';
    check(tasks.length && tasks.every(x => x.status === 'RUNNING'), 'TASKS_UNVERIFIED');
  } else {
    check(task.actualActionerId && task.activityCode, 'TASKS_UNVERIFIED');
    Object.assign(state, { taskId: task.taskId, currentActioner: task.actualActionerId, activityId: task.activityCode });
    Object.assign(body, { taskId: task.taskId, remark });
  }
  if (action === 'transfer') {
    if (users[0] === task.actualActionerId) { return { state, noChange: true }; }
    endpoint = 'redirectTask';
    body.nowActionerId = users[0];
    if (manager) {
      delete body.formUuid;
      Object.assign(body, { byManager: 'true', _locale_time_zone_offset: '28800000' });
    }
    else { body.gmtModified = gmtModified; }
  }
  if (action === 'return') {
    check(candidates.filter(c => c.id === input.target).length === 1 && input.target !== active.activityId, 'RETURN_TARGET');
    endpoint = 'restartInstance';
    Object.assign(body, { currentActivityId: active.activityId, targetActivityId: input.target });
    if (input.target === submitter) {
      if (route === 'c') {
        body.realBackOriginator = input.route === 'restart' ? 'y' : 'n';
        if (input.route === 'restart') {
          check(input.trigger, 'RULE_DECISION_REQUIRED');
          body.triggerRule = input.trigger === 'yes';
        } else { check(!input.trigger, 'RETURN_ROUTE'); }
      } else {
        check(!input.trigger && (route === 'n' ? input.route === 'resume'
          : [null, '', 'y'].includes(route) && input.route === 'restart'), 'RETURN_ROUTE');
      }
    }
  }
  if (action === 'add-sign') {
    check(!users.includes(auth.userId), 'MEMBERS');
    const before = input.position === 'before';
    check(Array.isArray(active.moldList) && active.moldList.includes(before ? 'BEFORE_APPEND' : 'AFTER_APPEND'), 'SIGN_MODE');
    const gray = key => read(client, '/query/compromiseDing/orgInGray.json', { grayKey: key });
    const independent = active.independentAppend && await gray('simple_process_independent_append');
    check(typeof independent === 'boolean', 'SIGN_MODE');
    if (users.length > 1) {
      const info = await read(client, '/query/commodity/getSimpleCommodityInfo.json', {});
      check(info?.corpVersion?.toLowerCase() === 'hybrid_cloud'
        && (active.independentAppend ? independent : await gray('process_signing_supports_multiple_people') === true),
      'SIGN_MODE');
    }
    if (independent) {
      check(users.length === 1 || input.mode, 'SIGN_MODE');
      endpoint = 'independentAppendTask';
      Object.assign(body, { actioners: users.join(','), isBefore: before ? 'y' : 'n',
        multiApprove: input.mode || 'all', gmtModified });
    } else {
      check(!input.mode, 'SIGN_MODE');
      endpoint = 'appendTasks';
      delete body.procInstId;
      delete body.taskId;
      delete body.remark;
      Object.assign(body, { procInsId: procInstId, informOriginator: false, gmtModified,
        tasks: JSON.stringify([{ taskId, actioners: users, isBefore: before, remark, gmtModified }]) });
    }
  }
  const members = await recipients(auth, users);
  const before = { history: history.map(x => x.id), tasks: tasks.map(x => ({ taskId: x.taskId, activityCode: x.activityCode,
    status: x.status, actualActionerId: x.actualActionerId, taskGroupId: x.taskGroupId })) };
  const url = base + '/query/instance/' + endpoint + '.json';
  return { state, before, members, url, body, endpoint, actionVersion: digest(active?.actions || []) };
}

function newRecords({ before, state }, input, history) {
  return history.filter(h => !before.history.includes(h.id) && h.operator === state.actor && h.at >= state.gmtModified
    && (input.action === 'withdraw' || h.activity === state.activityId && (h.task === state.taskId
      || input.action === 'return' && input.route === 'resume' && h.type === 'RETREAT_TO_ACTIVITY_TASK'
      && !h.task && h.remark === input.remark)));
}

function sameRecipients(record, users) {
  const ids = record.recipients;
  return ids?.length === users.length && users.every(user => ids.includes(user));
}

// Native after-sign records the recipients immediately but leaves the original task active.
function awaitingApproval(plan, input, after) {
  if (input.action !== 'add-sign' || input.position !== 'after' || !after) { return false; }
  const { state } = plan;
  return after.instance.instanceStatus === 'RUNNING' && after.instance.processCode === state.processCode
    && after.instance.originator.userId === state.originator && after.instance.gmtModified >= state.gmtModified
    && after.tasks.some(t => t.taskId === state.taskId && t.activityCode === state.activityId
      && t.actualActionerId === state.actor && t.status === 'RUNNING')
    && newRecords(plan, input, after.history).some(h => h.type === 'APPEND_TASK_AFTER' && sameRecipients(h, input.users));
}

function verified(plan, input, after) {
  const { state, before } = plan;
  const { tasks, history, instance } = after;
  if (instance.processCode !== state.processCode || instance.originator.userId !== state.originator
    || instance.gmtModified < state.gmtModified) { return false; }
  const added = newRecords(plan, input, history);
  const fresh = tasks.filter(t => !before.tasks.some(old => old.taskId === t.taskId) && t.status === 'RUNNING');
  if (input.action === 'withdraw') {
    return ['TERMINATED', 'CANCELED'].includes(instance.instanceStatus) && !tasks.some(x => x.status === 'RUNNING')
      && added.some(h => h.type === 'TERMINATE_PROCESS');
  }
  if (instance.instanceStatus !== 'RUNNING') { return false; }
  if (input.action === 'transfer') {
    const task = before.tasks.find(x => x.taskId === state.taskId);
    const same = verifiedTask(before.tasks, task, tasks, input.users[0]);
    const replacement = !task.taskGroupId && !input.manager && !tasks.some(t => t.taskId === state.taskId)
      && fresh.filter(t => t.activityCode === state.activityId).length === 1
      && fresh.some(t => t.activityCode === state.activityId && t.actualActionerId === input.users[0]);
    return !!(same || replacement) && added.some(h => h.type === 'REDIRECT_TASK');
  }
  if (input.action === 'return') {
    if (input.target === submitter) {
      const kind = input.route === 'resume' ? 'RETREAT_TO_ACTIVITY_TASK' : 'REDIRECT_PROCESS';
      return added.some(h => h.type === kind && h.id === after.proof?.returnRecordId);
    }
    return added.some(h => ['RETREAT_TO_ACTIVITY_TASK', 'REDIRECT_PROCESS'].includes(h.type)) && fresh.some(t => t.activityCode === input.target);
  }
  const kind = input.position === 'before' ? 'BEFORE' : 'AFTER';
  const assigned = fresh.filter(t => t.activityCode === state.activityId && t.taskMold === kind + '_APPEND');
  return added.some(h => h.type === 'APPEND_TASK_' + kind && (!h.recipients?.length || sameRecipients(h, input.users)))
    && !tasks.some(t => t.taskId === state.taskId && t.status === 'RUNNING')
    && assigned.length === input.users.length && input.users.every(u => assigned.some(t => t.actualActionerId === u));
}

// A restart may temporarily have no running task. Resume creates a BACK
// task but omits the old task ID in history. Only the originator can
// confirm the edit and resubmit controls in either case.
async function returnProof(data, target, userId, oldTaskId) {
  if (data.instance.originator.userId !== userId || data.instance.instanceStatus !== 'RUNNING') { return null; }
  const resume = oldTaskId.startsWith('record-');
  const matching = data.history.filter(h => resume
    ? h.type === 'RETREAT_TO_ACTIVITY_TASK' && 'record-' + h.id === oldTaskId
    : h.type === 'REDIRECT_PROCESS' && h.task === oldTaskId);
  if (matching.length !== 1 || !matching[0].at || data.history.some(h => h.at > matching[0].at)) { return null; }
  const { formUuid, processInstanceId: procInstId } = target;
  const config = await data.get('getActivityConfig', { formUuid, procInstId });
  const access = await read(data.client, data.base + '/query/formdata/queryOperatePermission.json',
    { formUuid, formInstId: procInstId, activityId: submitter });
  const currentTaskId = decimal(config.todoTaskId);
  if (config.loginUserId !== userId || config.activityId !== submitter || config.processCode !== data.instance.processCode
    || !currentTaskId || currentTaskId === oldTaskId || access?.OPERATE_EDIT !== 'y'
    || !config.actions?.some(a => a.action === 'submit' && (a.hidden === false || resume && a.hidden === undefined))) { return null; }
  if (resume && (config.taskMold !== 'BACK' || !data.tasks.some(t => t.taskId === currentTaskId
    && t.taskMold === 'BACK' && t.activityCode === submitter && t.actualActionerId === userId))) { return null; }
  return { oldTaskId: resume ? undefined : oldTaskId, currentTaskId, activityId: submitter, returnRecordId: matching[0].id };
}

function identity(auth) {
  check(auth.userId && auth.corpId && auth.baseUrl, 'IDENTITY_UNVERIFIED');
  return digest([auth.userId, auth.corpId, auth.baseUrl, auth.authProfile]);
}

async function execute(auth, request) {
  const { input, apply, verify, verifyReturn, ...target } = request;
  check(!(apply && verify) && (!apply && !verify || /^[a-f0-9]{64}$/.test(apply || verify)), 'ARGUMENT');
  const client = createYidaClient({ authRef: auth });
  const scope = identity(auth);
  if (verifyReturn) {
    const data = await snapshot(client, target, false);
    const proof = await returnProof(data, target, auth.userId, verifyReturn);
    check(proof && identity(auth) === scope, 'RETURN_EDIT_UNVERIFIED');
    return { success: true, remoteWrites: 0, ...target, ...proof, submitterCanEdit: true };
  }
  const dir = path.resolve('project/.cache/openyida/process-actions');
  const lock = (item, task) => path.join(dir, digest([scope, target, item.action, task]) + '.lock');
  const file = id => path.join(dir, id + '.json');
  if (!input && !verify) {
    const { state } = await plan(client, target);
    return { success: true, ...state, remoteWrites: 0 };
  }
  let saved;
  if (apply || verify) {
    const key = apply || verify;
    try { saved = JSON.parse(fs.readFileSync(file(key), 'utf8')); }
    catch { check(false, 'PREVIEW_MISSING'); }
    check(digest(saved) === key && saved.scope === scope && digest(saved.target) === digest(target), 'STALE_PREVIEW');
  }
  if (!verify) {
    const preview = await plan(client, target, input);
    check(identity(auth) === scope, 'IDENTITY_UNVERIFIED');
    if (preview.noChange) {
      return { success: true, ...preview.state, status: 'ALREADY_ASSIGNED', mutationPerformed: false, mutationAccepted: false, transferred: false, readbackVerified: true, remoteWrites: 0 };
    }
    const guard = lock(input, preview.state.taskId);
    check(!fs.existsSync(guard), 'ALREADY_ATTEMPTED');
    if (!apply) {
      const item = { scope, target, input, preview, expiresAt: Date.now() + 300000 };
      const fingerprint = digest(item);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file(fingerprint), JSON.stringify(item), { mode: 0o600, flag: 'wx' });
      return { success: true, ...preview.state, input, members: preview.members, protocol: preview.endpoint,
        impact: t('help.process_action_' + input.action.replace('-', '_')), expiresAt: item.expiresAt,
        dryRun: true, remoteWrites: 0, fingerprint, requiresConfirmation: true };
    }
    check(saved.expiresAt > Date.now() && digest(saved.input) === digest(input)
      && digest(saved.preview) === digest(preview), 'STALE_PREVIEW');
    try { fs.writeFileSync(guard, apply, { flag: 'wx', mode: 0o600 }); } catch { check(false, 'ALREADY_ATTEMPTED'); }
    const options = input.manager ? { referer: auth.baseUrl + '/' + target.appType + '/admin/' + target.formUuid + '/dataManage' } : {};
    const unknown = { receipt: apply, mutationAccepted: null, sideEffectState: 'unknown', nextStep: '--verify ' + apply };
    let response;
    try { response = await client.postFormOnce(input.manager
      ? preview.url + '?_api=DataManage.redirectTask&_mock=false&_stamp=' + Date.now()
      : preview.url, preview.body, options); }
    catch { check(false, 'RESULT_UNKNOWN', unknown); }
    if (response?.success === false && response.errorCode && !response.__csrfExpired && !response.__needLogin
      && !response.__nonJsonResponse) {
      check(false, 'REJECTED', { causeCode: response.errorCode, receipt: apply, mutationAccepted: false, sideEffectState: 'none' });
    }
    check(response?.success === true && !response.errorCode && !response.__needLogin && !response.__csrfExpired
      && !response.__nonJsonResponse && Object.hasOwn(response, 'content'),
    'RESULT_UNKNOWN', unknown);
  } else {
    const guard = lock(saved.input, saved.preview.state.taskId);
    check(fs.existsSync(guard) && fs.readFileSync(guard, 'utf8') === verify, 'NO_ATTEMPT');
  }
  const receipt = apply || verify;
  const { state } = saved.preview;
  const returned = saved.input.target === submitter && saved.input.action === 'return';
  const needsSubmitter = returned && state.actor !== state.originator;
  let nextStep = '--verify ' + receipt;
  let ok = false, after;
  try {
    after = await snapshot(client, target, saved.input.manager);
    if (returned) {
      const resume = saved.input.route === 'resume';
      const matches = newRecords(saved.preview, saved.input, after.history)
        .filter(h => h.type === (resume ? 'RETREAT_TO_ACTIVITY_TASK' : 'REDIRECT_PROCESS'));
      if (matches.length === 1) {
        const key = resume ? 'record-' + matches[0].id : state.taskId;
        if (needsSubmitter) { nextStep = '--verify-return ' + key; }
        else { after.proof = await returnProof(after, target, auth.userId, key); }
      }
    }
    ok = identity(auth) === scope && verified(saved.preview, saved.input, after);
  } catch { /* Read-only verification can be repeated using the original receipt. */ }
  if (!ok && identity(auth) === scope && awaitingApproval(saved.preview, saved.input, after)) {
    check(false, 'UNVERIFIED', { receipt, mutationAccepted: true, readbackVerified: false, nextStep,
      reason: 'WAITING_FOR_ORIGINAL_APPROVAL', sideEffectState: 'committed', assigned: false });
  }
  check(ok, 'UNVERIFIED', { receipt, mutationAccepted: apply ? true : undefined, readbackVerified: false,
    sideEffectState: 'unknown', nextStep, reason: nextStep.startsWith('--verify-return ') ? 'ORIGINATOR_EDIT_CHECK_REQUIRED' : 'EVIDENCE_INCOMPLETE' });
  const transfer = {};
  if (saved.input.action === 'transfer') {
    const { state, before } = saved.preview;
    const actualActionerId = saved.input.users[0];
    const current = verifiedTask(before.tasks, before.tasks.find(t => t.taskId === state.taskId), after.tasks, actualActionerId)
      || after.tasks.find(t => t.activityCode === state.activityId && !before.tasks.some(b => b.taskId === t.taskId));
    Object.assign(transfer, { transferred: true, status: 'TRANSFERRED', taskId: state.taskId, currentTaskId: current.taskId,
      actualActionerId, previousActionerId: state.currentActioner });
  }
  return { success: true, ...target, ...transfer, action: saved.input.action, receipt, remoteWrites: apply ? 1 : 0,
    readbackVerified: true, mutationAccepted: true, sideEffectState: 'committed' };
}

async function run(args) {
  if (args.includes('--help')) {
    console.log(t('help.cmd_process_action') + '\nopenyida process action <appType> <formUuid> <processInstId> [options]\n'
      + '  --action withdraw|transfer|return|add-sign [--task-id <id> --remark <text>]\n'
      + '  [--to-user-id <id,...>] [--position before|after] [--multi-approve all|or]\n'
      + '  [--target-activity-id <id>] [--route restart|resume] [--trigger-rule yes|no]\n'
      + '  [--dry-run | --apply <fingerprint> --confirm | --verify <receipt> | --verify-return <oldTaskId|record-ID>] [--json]');
    return;
  }
  const request = parse(args);
  const result = await execute(createAuthRef(), request);
  console.log(JSON.stringify(result));
  return result;
}

module.exports = { run, execute, parse, verified };
