'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse, execute } = require('../lib/process/runtime-action');
const { createYidaClient } = require('../lib/core/yida-client');
const { searchUsers } = require('../lib/corp-manager/api');

jest.mock('../lib/core/yida-client', () => ({ createYidaClient: jest.fn() }));
jest.mock('../lib/corp-manager/api', () => ({ searchUsers: jest.fn() }));
jest.mock('../lib/app-permission/app-permission', () => ({
  getAppPermission: async appType => ({ appType, roles: { main: { userIds: [] }, data: { userIds: [] } } }),
}));

const cwd = process.cwd();
const auth = { userId: 'A', corpId: 'corp', baseUrl: 'https://tenant.example' };
const args = ['APP_A', 'FORM-F', 'instance'];
const taskId = '9007199254740993';
const target = { appType: args[0], formUuid: args[1], processInstanceId: args[2] };
const origin = 'sid-restartevent';
const task = { appType: args[0], processCode: 'code', processInstanceId: args[2], taskId, activityId: 'node1', originalActionerId: 'A',
  actualActionerId: 'A', status: 'RUNNING', taskMold: 'NORMAL' };
const reason = ['--task-id', taskId, '--remark', 'checked'];
const transfer = ['transfer', ...reason, '--to-user-id', 'C'];
const append = ['add-sign', ...reason, '--to-user-id', 'C', '--position', 'before'];
const back = ['return', ...reason, '--target-activity-id', origin];
const withdraw = ['withdraw'];
const call = (...flags) => execute(auth, parse([...args, ...flags]));
const preview = flags => call('--action', ...flags, '--dry-run');
const apply = (flags, id) => call('--action', ...flags, '--apply', id, '--confirm');
const verify = id => call('--verify', id);
let dir, client, rows, config;

function history(type) {
  rows.getOperationRecords.push({ type: 'HISTORY', id: '2', processInstanceId: args[2], taskId, activityId: 'node1',
    operator: 'A', operateType: type, operateTime: 1500 });
}
function commit(fn) {
  client.postFormOnce.mockImplementationOnce(async () => { fn(); return { success: true, content: null }; });
}
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oy-action-'));
  process.chdir(dir);
  config = { loginUserId: 'A', processCode: 'code', activityId: 'node1', todoTaskId: taskId,
    allowTaskAppend: true, allowTaskRedirect: true, allowRestartInstance: true, independentAppend: true,
    moldList: ['BEFORE_APPEND', 'AFTER_APPEND'], actions: ['forward', 'return', 'append'].map(action => ({ action, hidden: false })) };
  rows = {
    getInstanceById: { ...target, processCode: 'code', version: 1, originator: { userId: 'A' },
      instanceStatus: 'RUNNING', gmtCreate: 10, gmtModified: 1000 },
    getActivityConfig: config, getRunningTasks: [{ ...task }], getOperationRecords: [], getInstTaskDatas: [],
    queryOperatePermission: { OPERATE_VIEW: 'y', OPERATE_TERMINATE: 'y', OPERATE_EDIT: 'y' },
    getFormEditSchema: { instanceData: { id: args[1] }, pages: [{ componentsTree: [
      { componentName: 'FormContainer', props: { onProcessActionValidate: false } }] }] },
    getReturnActivityNodes: [{ id: origin }, { id: 'node0' }], getBackOriginatorSetting: 'c',
    orgInGray: true, getSimpleCommodityInfo: { corpVersion: 'HYBRID_CLOUD' },
  };
  client = { getAuthRef: () => auth, postFormOnce: jest.fn(),
    get: jest.fn(async url => ({ success: true, content: rows[path.basename(url, '.json')] })) };
  createYidaClient.mockReturnValue(client);
  searchUsers.mockImplementation(async ({ keyword }) => ({ users: [{ userId: keyword, userName: keyword }] }));
});
afterEach(() => {
  process.chdir(cwd);
  fs.rmSync(dir, { recursive: true, force: true });
  jest.restoreAllMocks();
});

test('read reports exact task and candidates, preview and verify never submit', async () => {
  expect(await call()).toMatchObject({ taskId, allowed: { withdraw: true, transfer: true }, remoteWrites: 0 });
  const plan = await preview(withdraw);
  expect(plan).toMatchObject({ requiresConfirmation: true, dryRun: true, remoteWrites: 0 });
  await expect(verify(plan.fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_NO_ATTEMPT' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test.each([
  ['--action', ...transfer, '--confirm'], ['--action', ...transfer, '--apply', 'a'.repeat(64)],
  ['--action', ...withdraw, '--task-id', taskId], ['--verify', '../receipt'],
  ['--action', 'transfer', '--to-user-id', 'C'], ['--action', ...transfer, '--by-manager'],
  ['--action', ...back], ['--action', ...append, '--position', 'after'],
  ['--action', ...append.map(x => x === 'C' ? 'C,C' : x)],
  ['--action', ...append.map(x => x === 'C' ? 'A,B,C,D,E,F,G,H,I,J,K' : x)],
].map(x => [x]))('invalid options stop before auth %j', flags => {
  expect(() => parse([...args, ...flags])).toThrow();
  expect(client.get).not.toHaveBeenCalled();
});

test.each([
  [withdraw, () => { rows.getInstanceById.gmtCreate = Date.now(); }],
  [withdraw, () => { rows.getInstanceById.originator.userId = 'X'; }],
  [withdraw, () => { rows.getInstanceById.instanceStatus = 'COMPLETED'; }],
  [withdraw, () => { rows.queryOperatePermission.OPERATE_TERMINATE = 'n'; }],
  [transfer, () => { config.actions[0].hidden = true; }],
  [transfer, () => { config.actions[0].fileRequired = true; }],
  [transfer, () => { rows.queryOperatePermission.OPERATE_VIEW = 'n'; }],
  [transfer, () => { rows.getRunningTasks[0].appType = 'APP_OTHER'; }],
  [transfer, () => { config.openDigitalSign = true; }],
  [transfer, () => { rows.getRunningTasks[0].originalActionerId = 'B'; }],
  [transfer, () => { rows.getRunningTasks[0].taskId = Number(taskId); }],
  [transfer, () => { rows.getFormEditSchema.pages[0].componentsTree[0].props.onProcessActionValidate = true; }],
  [transfer, () => { searchUsers.mockResolvedValue({ users: [] }); }],
  [append, () => { config.moldList = ['AFTER_APPEND']; }],
  [append.map(x => x === 'C' ? 'A' : x), () => {}],
  [[...back, '--route', 'restart'], () => {}],
  [[...back, '--route', 'resume'], () => { rows.getReturnActivityNodes = []; }],
])('unavailable or unverifiable action fails closed %#', async (flags, setup) => {
  setup();
  await expect(preview(flags)).rejects.toThrow();
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('withdraw requires a new cancellation and no remaining tasks', async () => {
  const plan = await preview(withdraw);
  commit(() => { rows.getInstanceById.instanceStatus = 'TERMINATED'; history('TERMINATE_PROCESS'); });
  await expect(apply(withdraw, plan.fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
  rows.getRunningTasks = [];
  expect(await verify(plan.fingerprint)).toMatchObject({ readbackVerified: true, remoteWrites: 0 });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  expect(client.postFormOnce.mock.calls[0][1]).toEqual({ formUuid: args[1], procInstId: args[2] });
});

test('ordinary transfer never uses manager authority, removes old task, checks a new operator record', async () => {
  const plan = await preview(transfer);
  commit(() => { rows.getRunningTasks[0].actualActionerId = 'C'; history('REDIRECT_TASK'); });
  expect(await apply(transfer, plan.fingerprint)).toMatchObject({ transferred: true, readbackVerified: true });
  const [, body] = client.postFormOnce.mock.calls[0];
  expect(body).toMatchObject({ taskId, nowActionerId: 'C', gmtModified: 1000 });
  expect(body).not.toHaveProperty('byManager');
  expect(client.get.mock.calls.flat().join()).not.toContain('getInstTaskDatas');
});

test('manager role is not inferred from workflow access', async () => {
  await expect(execute(auth, { ...target, input: { action: 'transfer', manager: true, users: ['C'] } }))
    .rejects.toMatchObject({ code: 'PROCESS_ACTION_MANAGER_REQUIRED' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('existing parallel task is insufficient for transfer', async () => {
  rows.getRunningTasks.push({ ...task, actualActionerId: 'C', taskId: '8' });
  const plan = await preview(transfer);
  commit(() => { rows.getRunningTasks.shift(); history('REDIRECT_TASK'); });
  await expect(apply(transfer, plan.fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
});

test.each(['restart', 'resume'])('return to submitter validates editable entry for %s', async route => {
  const flags = [...back, '--route', route, ...(route === 'restart' ? ['--trigger-rule', 'no'] : [])];
  const plan = await preview(flags);
  commit(() => {
    history('REDIRECT_PROCESS');
    rows.getRunningTasks = [];
    if (route === 'resume') {
      Object.assign(rows.getOperationRecords[0], { taskId: 'null', operateType: 'RETREAT_TO_ACTIVITY_TASK', remark: 'checked' });
      config.taskMold = 'BACK';
      rows.getRunningTasks.push({ ...task, activityId: origin, taskMold: 'BACK', taskId: '42' });
    }
    Object.assign(config, { activityId: origin, todoTaskId: '42', actions: [{ action: 'submit', hidden: false }] });
  });
  expect(await apply(flags, plan.fingerprint)).toMatchObject({ readbackVerified: true });
  const [url, body] = client.postFormOnce.mock.calls[0];
  expect(url).toMatch(/restartInstance.json$/);
  expect(body).toMatchObject({ currentActivityId: 'node1', targetActivityId: origin, taskId,
    realBackOriginator: route === 'restart' ? 'y' : 'n' });
  if (route === 'restart') { expect(body.triggerRule).toBe(false); }
  else { expect(body).not.toHaveProperty('triggerRule'); }
});

test('return to prior activity requires fresh task there; stale candidates block re-use', async () => {
  const flags = [...back.slice(0, -1), 'node0'];
  const plan = await preview(flags);
  rows.getReturnActivityNodes.pop();
  await expect(apply(flags, plan.fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_RETURN_TARGET' });
  expect(client.postFormOnce).not.toHaveBeenCalled();
  rows.getReturnActivityNodes.push({ id: 'node0' });
  commit(() => { history('REDIRECT_PROCESS'); rows.getRunningTasks = [{ ...task, taskId: '5', activityId: 'node0' }]; });
  expect(await apply(flags, plan.fingerprint)).toMatchObject({ readbackVerified: true });
});

test('regular append uses native task array; pending evidence is not a successful sign', async () => {
  config.independentAppend = false;
  const plan = await preview(append);
  commit(() => history('APPEND_TASK_BEFORE'));
  await expect(apply(append, plan.fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
  const [url, body] = client.postFormOnce.mock.calls[0];
  expect(url).toMatch(/appendTasks.json$/);
  expect(body.procInsId).toBe(args[2]);
  expect(body).not.toHaveProperty('procInstId');
  expect(JSON.parse(body.tasks)).toEqual([{ taskId, actioners: ['C'], isBefore: true, remark: 'checked', gmtModified: 1000 }]);
  rows.getRunningTasks = [{ ...task, taskId: '99', actualActionerId: 'C', taskMold: 'BEFORE_APPEND' }];
  expect(await verify(plan.fingerprint)).toMatchObject({ readbackVerified: true });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('after-sign waits for the original task, then verifies the actual assignee without resubmitting', async () => {
  const flags = [...append.slice(0, -1), 'after'];
  const { fingerprint } = await preview(flags);
  commit(() => {
    history('APPEND_TASK_AFTER');
    rows.getOperationRecords.at(-1).targetUsers = [{ userId: 'C' }];
  });
  const pending = { code: 'PROCESS_ACTION_UNVERIFIED', details: { reason: 'WAITING_FOR_ORIGINAL_APPROVAL',
    assigned: false, mutationAccepted: true, readbackVerified: false, retrySafe: false, nextStep: '--verify ' + fingerprint } };
  await expect(apply(flags, fingerprint)).rejects.toMatchObject(pending);
  await expect(verify(fingerprint)).rejects.toMatchObject(pending);
  rows.getRunningTasks = [{ ...task, taskId: '99', actualActionerId: 'C', taskMold: 'AFTER_APPEND' }];
  rows.getOperationRecords.at(-1).targetUsers = [{ userId: 'D' }];
  await expect(verify(fingerprint)).rejects.toMatchObject({ details: { reason: 'EVIDENCE_INCOMPLETE' } });
  rows.getOperationRecords.at(-1).targetUsers = [{ userId: 'C' }];
  expect(await verify(fingerprint)).toMatchObject({ remoteWrites: 0, readbackVerified: true });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test.each(['all', 'or'])('independent approval %s requires entitlement and grounds all recipients', async mode => {
  const flags = [...append.slice(0, -3), 'C,D', '--position', 'after', '--multi-approve', mode];
  rows.getSimpleCommodityInfo.corpVersion = 'basic';
  await expect(preview(flags)).rejects.toMatchObject({ code: 'PROCESS_ACTION_SIGN_MODE' });
  rows.getSimpleCommodityInfo.corpVersion = 'HYBRID_CLOUD';
  const plan = await preview(flags);
  commit(() => {
    history('APPEND_TASK_AFTER');
    rows.getRunningTasks = ['C', 'D'].map((user, i) => ({ ...task, taskId: String(i + 2),
      actualActionerId: user, taskMold: 'AFTER_APPEND' }));
  });
  expect(await apply(flags, plan.fingerprint)).toMatchObject({ readbackVerified: true });
  const [url, body] = client.postFormOnce.mock.calls[0];
  expect(url).toMatch(/independentAppendTask.json$/);
  expect(body).toEqual({ procInstId: args[2], taskId, formUuid: args[1], remark: 'checked', actioners: 'C,D',
    multiApprove: mode, isBefore: 'n', gmtModified: 1000 });
});

test('preview expires, and payload, instance, actor and tenant are bound to its fingerprint', async () => {
  const { fingerprint, expiresAt } = await preview(transfer);
  await expect(apply([...transfer.slice(0, -1), 'D'], fingerprint)).rejects.toThrow();
  await expect(execute({ ...auth, corpId: 'other' }, { ...target, verify: fingerprint })).rejects.toThrow();
  await expect(execute({ ...auth, userId: 'B' }, { ...target, verify: fingerprint })).rejects.toThrow();
  await expect(execute(auth, { ...target, processInstanceId: 'other', verify: fingerprint })).rejects.toThrow();
  rows.getInstanceById.gmtModified++;
  await expect(apply(transfer, fingerprint)).rejects.toThrow();
  rows.getInstanceById.gmtModified--;
  jest.spyOn(Date, 'now').mockReturnValue(expiresAt + 1);
  await expect(apply(transfer, fingerprint)).rejects.toThrow();
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('racing confirmations after timeout leave one attempt and recovery is read only', async () => {
  history('REDIRECT_TASK');
  const { fingerprint } = await preview(transfer);
  client.postFormOnce.mockRejectedValue(new Error('timeout'));
  const outcomes = await Promise.allSettled([apply(transfer, fingerprint), apply(transfer, fingerprint)]);
  expect(outcomes.map(x => x.reason.code).sort()).toEqual(['PROCESS_ACTION_ALREADY_ATTEMPTED', 'PROCESS_ACTION_RESULT_UNKNOWN']);
  rows.getRunningTasks[0].actualActionerId = 'C';
  await expect(verify(fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
  rows.getOperationRecords.push({ ...rows.getOperationRecords[0], id: '3' });
  expect(await verify(fingerprint)).toMatchObject({ readbackVerified: true, remoteWrites: 0 });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('cross-user return requires a separate submitter check without sharing the approval receipt', async () => {
  rows.getInstanceById.originator.userId = 'S';
  const flags = [...back, '--route', 'restart', '--trigger-rule', 'no'];
  const { fingerprint } = await preview(flags);
  commit(() => { history('REDIRECT_PROCESS'); rows.getRunningTasks = []; });
  await expect(apply(flags, fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED',
    details: { mutationAccepted: true, reason: 'ORIGINATOR_EDIT_CHECK_REQUIRED', nextStep: '--verify-return ' + taskId } });
  await expect(call('--verify-return', taskId)).rejects.toMatchObject({ code: 'PROCESS_ACTION_RETURN_EDIT_UNVERIFIED' });
  const submitterAuth = { ...auth, userId: 'S' };
  Object.assign(config, { loginUserId: 'S', activityId: origin, todoTaskId: '7', actions: [{ action: 'submit', hidden: false }] });
  const request = parse([...args, '--verify-return', taskId]);
  const proof = await execute(submitterAuth, request);
  expect(proof).toMatchObject({ oldTaskId: taskId, currentTaskId: '7', submitterCanEdit: true, remoteWrites: 0 });
  expect(proof).not.toHaveProperty('mutationAccepted');
  rows.getOperationRecords.push({ ...rows.getOperationRecords[0], id: '3', taskId: '88', operateTime: 2000 });
  await expect(execute(submitterAuth, request)).rejects.toMatchObject({ code: 'PROCESS_ACTION_RETURN_EDIT_UNVERIFIED' });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test('another branch signing the same member does not count, nor does an active original task', async () => {
  const { fingerprint } = await preview(append);
  commit(() => {
    history('APPEND_TASK_BEFORE');
    rows.getRunningTasks = [{ ...task, taskId: '6', activityId: 'parallel', actualActionerId: 'C', taskMold: 'BEFORE_APPEND' }];
  });
  await expect(apply(append, fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
  rows.getRunningTasks[0].activityId = 'node1';
  rows.getRunningTasks.push({ ...task });
  await expect(verify(fingerprint)).rejects.toMatchObject({ code: 'PROCESS_ACTION_UNVERIFIED' });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});
