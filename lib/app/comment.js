'use strict';

const crypto = require('crypto');
const attachments = require('./comment-attachments');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createYidaClient, buildCommonParams } = require('../core/yida-client');

function check(ok, code = 'INVALID_ARGUMENTS', details) {
  if (!ok) { throw new CliError('COMMENT_' + code, { code: 'COMMENT_' + code, details }); }
}

function parseArgs([action, appType, formUuid, formInstId, ...args]) {
  check(['list', 'add', 'reply', 'delete', 'download'].includes(action));
  check(/^APP[_-][\w-]+$/.test(appType) && /^FORM[_-][\w-]+$/.test(formUuid)
    && typeof formInstId === 'string' && /^[\w-]+$/.test(formInstId) && !formInstId.startsWith('-'));
  const flags = new Map();
  while (args.length) {
    const key = args.shift();
    check(!flags.has(key) && ['--process', '--json', '--id', '--text', '--confirm', '--to-originator', '--attachment', '--output'].includes(key));
    const value = ['--process', '--json', '--to-originator'].includes(key) ? true : args.shift();
    check(value === true || (value?.trim() && !value.startsWith('--')));
    flags.set(key, value);
  }
  const id = flags.get('--id'), text = flags.get('--text')?.trim(), confirm = flags.get('--confirm');
  check(['reply', 'delete', 'download'].includes(action) ? /^[1-9]\d*$/.test(id) : !id);
  const attachment = flags.get('--attachment'), output = flags.get('--output');
  check(action === 'download' ? /^(file|image)-[1-9]\d*$/.test(attachment) && !!output : !attachment && !output);
  check(['add', 'reply'].includes(action) ? !!text : !text);
  check(!text || text.length <= 1000, 'TEXT_TOO_LONG', { maxLength: 1000 });
  check(!confirm || (['add', 'reply', 'delete'].includes(action) && /^[a-f0-9]{64}$/.test(confirm)));
  const toOriginator = flags.has('--to-originator');
  check(!toOriginator || action === 'reply' || action === 'add');
  return { action, appType, formUuid, formInstId, process: flags.has('--process'), id, text, confirm, toOriginator, attachment, output };
}

function unwrap(response) {
  check(response?.success === true && !response.__needLogin && !response.__csrfExpired
    && (!response.errorCode || response.errorCode === '0') && response.content !== false,
  'REQUEST_FAILED', { platformErrorCode: response?.errorCode });
  return response.content;
}

function decimal(value) {
  check((typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(value), 'INVALID_ID');
  return String(value);
}

function collect(rows, formInstId, index) {
  check(Array.isArray(rows), 'INVALID_LIST');
  for (const row of rows) {
    const id = decimal(row?.id);
    check(!index.has(id) && row.formInstId === formInstId, 'TARGET_MISMATCH');
    const item = { id, replyId: row.replyId === null || row.replyId === undefined ? null : decimal(row.replyId),
      author: row.creatorUser?.userId, name: row.creatorUser?.displayName,
      content: row.content, createdAt: row.gmtCreate, replies: [],
      files: attachments.normalize(row.files, 'file'), images: attachments.normalize(row.images, 'image') };
    index.set(id, item);
    if (row.formRemarkVOList) { collect(row.formRemarkVOList, formInstId, index); }
  }
}

// Native replies can be flattened under the root even when replying to another reply.
function readTree(rows, formInstId, index) {
  collect(rows, formInstId, index);
  const roots = [];
  for (const item of index.values()) {
    const parent = index.get(item.replyId);
    if (parent) { parent.replies.push(item); } else { roots.push(item); }
  }
  const pending = [...roots];
  let visited = 0;
  while (pending.length) {
    const item = pending.pop();
    visited++;
    for (const child of item.replies) { pending.push(child); }
  }
  check(visited === index.size, 'INVALID_LIST');
  return roots;
}

async function execute(args, client = createYidaClient()) {
  const { action, appType, formUuid, formInstId, process, id, text, confirm, toOriginator } = args;
  const target = { appType, formUuid, formInstId, process };
  const params = { formUuid, formInstId };
  const base = '/dingtalk/web/' + appType;
  const endpoint = base + '/query/remark/';
  const identity = () => {
    const { baseUrl, corpId, userId } = client.getAuthRef();
    return JSON.stringify([baseUrl, corpId, userId]);
  };
  const actor = identity();
  const get = async (path, query) => {
    const response = await client.get(path, ref => buildCommonParams(ref, query));
    check(actor === identity(), 'IDENTITY_CHANGED');
    return unwrap(response);
  };
  const record = process
    ? await get(base + '/v1/process/getInstanceById.json', { processInstanceId: formInstId })
    : await get(base + '/v1/form/getFormDataById.json', { formInstId });
  const forms = [record?.formUuid, record?.modelUuid].filter(Boolean);
  check(forms.length && forms.every(value => value === formUuid)
    && (!record.appType || record.appType === appType)
    && (process ? record.processInstanceId : record.formInstId || record.id) === formInstId, 'TARGET_MISMATCH');
  // The detail renderer also resolves grants for workflow participants and mentioned users.
  const detail = await get(base + '/query/formdata/getFormData.json', params);
  const instance = detail?.instanceData;
  check(instance && (!instance.formUuid || instance.formUuid === formUuid)
    && (!instance.formInstId || instance.formInstId === formInstId), 'TARGET_MISMATCH');
  const grants = instance.flowData?.operatePermission;
  check(grants?.OPERATE_COMMENT === 'y' && (grants.OPERATE_VIEW === undefined || grants.OPERATE_VIEW === 'y'),
    'PERMISSION_REQUIRED');
  const deleting = action === 'delete';
  if (deleting) {
    check(grants.OPERATE_DELETE === 'y', 'DELETE_PERMISSION_REQUIRED');
    check(await get('/query/compromiseDing/orgInGray.json', { grayKey: 'remark_delete_and_log' }) === true, 'DELETE_DISABLED');
  }
  const list = async () => {
    const index = new Map();
    const items = readTree(await get(endpoint + 'list.json', params), formInstId, index);
    return { items, index };
  };
  const { items, index } = await list();
  const { userId, corpId } = client.getAuthRef();
  const originator = record.originator?.userId;
  const sameOrg = !record.originatorCorpId || record.originatorCorpId === corpId;
  if (action === 'list') {
    if (originator && sameOrg) {
      for (const item of index.values()) { item.byOriginator = item.author === originator; }
    }
    return { target, items, count: index.size };
  }
  check(userId && corpId, 'IDENTITY_REQUIRED');
  const selected = index.get(id);
  check(!id || selected, 'NOT_FOUND');
  if (action === 'download') {
    const item = [...selected.files, ...selected.images].find(file => file.attachment === args.attachment);
    return attachments.download(item, { ...target, commentId: id }, client.getAuthRef(), args.output);
  }
  if (toOriginator) {
    check(sameOrg && typeof originator === 'string' && originator.trim()
      && (id ? selected.author === originator : process || record.creator === originator), 'ORIGINATOR_UNVERIFIED');
    target.originatorId = originator;
  }
  check(!deleting || selected.author === userId, 'NOT_AUTHOR');
  const body = deleting ? { ...params, id } : {
    ...params, content: text, images: '[]', files: '[]', ...(id ? { replyId: id } : {}),
  };
  const plan = crypto.createHash('sha256').update(JSON.stringify([actor, target, action, body, items])).digest('hex');
  if (!confirm) {
    return { target, action, plan, preview: true, selected, text, mayNotify: !deleting,
      mayTriggerRules: !deleting, ...(toOriginator ? { notification: 'native_policy' } : {}) };
  }
  check(confirm === plan, 'PLAN_CHANGED');
  let accepted = false;
  let commentId = deleting ? id : undefined;
  try {
    const saved = unwrap(await client.postFormOnce(endpoint + (deleting ? 'delete' : 'create') + '.json',
      ref => buildCommonParams(ref, body)));
    accepted = true;
    if (!deleting) {
      commentId = decimal(saved?.id);
      check(!index.has(commentId), 'DUPLICATE_ID');
    }
    const after = await list();
    const item = after.index.get(commentId);
    check(deleting ? !item : item && item.content === text && item.author === userId
      && item.replyId === (id || null), 'READBACK_MISMATCH');
    return { target, action, commentId, readbackVerified: true };
  } catch (error) {
    const code = accepted ? 'COMMENT_READBACK_UNVERIFIED' : 'COMMENT_WRITE_UNVERIFIED';
    throw new CliError(code, { code, details: { target, action, commentId, retrySafe: false,
      sideEffectState: accepted ? 'accepted_unverified' : 'unknown', platformErrorCode: error.details?.platformErrorCode } });
  }
}

async function run(args) {
  if (args.includes('--help')) {
    const { usage } = require('../core/command-manifest').flattenCommandManifest().find(c => c.id === 'comment');
    process.stdout.write(t('help.cmd_comment') + '\nopenyida ' + usage + '\n');
    return;
  }
  const result = await execute(parseArgs(args));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

module.exports = { run, parseArgs, execute };
