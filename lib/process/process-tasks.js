'use strict';

const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');

function fail(code, key, details = {}) {
  throw new CliError(t(`process_tasks.${key}`), {
    code,
    details: { retryable: false, retrySafe: true, sideEffectState: 'none', ...details },
  });
}

function taskId(value) {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) {return null;}
  const id = typeof value === 'number' ? String(value) : value;
  return typeof id === 'string' && /^[1-9][0-9]*$/.test(id) ? id : null;
}

function validateArguments(positionals, options, transfer = false) {
  const required = ['process_inst_id', ...(transfer
    ? ['to_user_id', 'form_uuid', 'expect_form_name', 'expect_form_type'] : [])];
  const allowed = [...required, 'json', ...(transfer ? ['task_id', 'remark', 'dry_run', 'apply', 'confirm'] : [])];
  if (positionals.length !== 1 || !/^APP_[A-Za-z0-9_-]+$/.test(positionals[0])) {
    fail('DATA_INVALID_ARGUMENTS', 'arguments_invalid');
  }
  if (Object.keys(options).some(key => !allowed.includes(key))
    || required.some(key => typeof options[key] !== 'string' || !options[key].trim())
    || (options.remark !== undefined && (typeof options.remark !== 'string' || !options.remark.trim()))
    || !/^[A-Za-z0-9_-]+$/.test(options.process_inst_id)
    || (transfer && !/^FORM[-_][A-Za-z0-9_-]+$/.test(options.form_uuid))
    || ['process_inst_id', 'form_uuid', 'to_user_id'].some(key =>
      typeof options[key] === 'string' && /\s/.test(options[key]))
    || (transfer && (!/^[A-Za-z0-9_-]+$/.test(options.to_user_id)
      || (options.dry_run !== undefined && options.dry_run !== true)
      || (options.apply === undefined ? options.confirm !== undefined
        : options.confirm !== true || options.dry_run || !/^[a-f0-9]{64}$/.test(options.apply))))
    || (options.task_id !== undefined && !taskId(options.task_id))) {
    fail('DATA_INVALID_ARGUMENTS', 'arguments_invalid');
  }
}

function successful(response) {
  return response && response.success === true && !response.__needLogin && !response.__csrfExpired
    && [undefined, null, '', 0, '0'].includes(response.errorCode);
}

async function queryProcessTasks(client, appType, processInstanceId) {
  const response = await client.get(
    `/dingtalk/web/${appType}/query/formProcInstData/getInstTaskDatas.json`,
    {
      _api: 'DataManage.getInstTasks', _mock: 'false', _stamp: String(Date.now()),
      _locale_time_zone_offset: '28800000', procInstId: processInstanceId,
    }
  );
  if (!successful(response)) {
    fail('DATA_PROCESS_TASK_QUERY_FAILED', 'query_failed', {
      causeCode: response && response.errorCode,
    });
  }
  if (!Array.isArray(response.content)) {
    fail('DATA_PROCESS_TASK_RESPONSE_INVALID', 'response_invalid');
  }
  const ids = new Set();
  const tasks = response.content.map(task => {
    const id = task && taskId(task.id);
    if (!id || task.processInstanceId !== processInstanceId || ids.has(id)
      || typeof task.status !== 'string' || !task.status) {
      fail('DATA_PROCESS_TASK_RESPONSE_INVALID', 'response_invalid');
    }
    ids.add(id);
    return { ...task, taskId: id };
  });
  return { ...response, content: tasks };
}

function selectTask(tasks, requestedId) {
  const running = tasks.filter(task => task.status === 'RUNNING');
  if (requestedId !== undefined) {
    const selected = running.find(task => task.taskId === requestedId);
    if (!selected) {fail('DATA_PROCESS_TASK_NOT_RUNNING', 'not_running', { taskId: requestedId });}
    return selected;
  }
  if (!running.length) {fail('DATA_PROCESS_TASK_NOT_RUNNING', 'not_running');}
  if (running.length !== 1) {
    fail('DATA_PROCESS_TASK_AMBIGUOUS', 'ambiguous', {
      tasks: running.map(task => ({ taskId: task.taskId, groupName: task.groupName,
        activityCode: task.activityCode, actualActionerId: task.actualActionerId })),
    });
  }
  return running[0];
}

function verifiedTask(before, selected, after, toUserId) {
  const original = after.find(task => task.taskId === selected.taskId);
  if (original && original.status === 'RUNNING') {
    return original.actualActionerId === toUserId ? original : null;
  }
  // A recipient's existing parallel task is not evidence of this transfer.
  // Require the old task to close and a uniquely new task in the same node/group.
  if (!selected.activityCode || !taskId(selected.taskGroupId)) {return null;}
  const previousIds = new Set(before.map(task => task.taskId));
  const candidates = after.filter(task => task.status === 'RUNNING'
    && !previousIds.has(task.taskId)
    && task.activityCode === selected.activityCode
    && String(task.taskGroupId) === String(selected.taskGroupId));
  return candidates.length === 1 && candidates[0].actualActionerId === toUserId ? candidates[0] : null;
}

module.exports = { validateArguments, queryProcessTasks, selectTask, verifiedTask };
