'use strict';

const { execute, parseArgs } = require('../lib/app/comment');
const target = ['APP_X', 'FORM-X', 'FINST-1'];
const call = (action, ...args) => execute(parseArgs([action, ...target, ...args]), client);
const ok = content => ({ success: true, content });
const row = (id, more) => ({ id, formInstId: target[2], creatorUser: { userId: 'me' }, content: 'old', ...more });
let client, grants, rows, actor, gray, form;

beforeEach(() => {
  grants = { OPERATE_VIEW: 'y', OPERATE_COMMENT: 'y', OPERATE_DELETE: 'y' };
  rows = [row(1, { formRemarkVOList: [row(2, { replyId: 1 })] })];
  actor = { userId: 'me', corpId: 'corp', baseUrl: 'https://fixture.invalid' };
  gray = true;
  form = { modelUuid: target[1], formInstId: target[2] };
  client = {
    getAuthRef: () => actor,
    get: jest.fn(async (url, query) => {
      const params = query(actor);
      switch (url) {
        case '/dingtalk/web/APP_X/v1/form/getFormDataById.json': return ok(form);
        case '/dingtalk/web/APP_X/v1/process/getInstanceById.json':
          return ok({ processInstanceId: params.processInstanceId, formUuid: target[1], instanceStatus: 'COMPLETED' });
        case '/dingtalk/web/APP_X/query/formdata/getFormData.json':
          return ok({ instanceData: { id: params.formUuid, flowData: { operatePermission: grants } } });
        case '/query/compromiseDing/orgInGray.json': return ok(params.grayKey === 'remark_delete_and_log' && gray);
        case '/dingtalk/web/APP_X/query/remark/list.json': return ok(rows);
        default: throw Error(url);
      }
    }),
    postFormOnce: jest.fn(async (url, data) => {
      const body = data(actor);
      expect(body).toMatchObject({ formUuid: target[1], formInstId: target[2] });
      if (url.endsWith('/remark/delete.json')) {
        rows = rows.filter(item => String(item.id) !== body.id);
        return ok(null);
      }
      expect(url).toBe('/dingtalk/web/APP_X/query/remark/create.json');
      const item = row('9007199254740993', { content: body.content, replyId: body.replyId });
      if (body.replyId) { rows[0].formRemarkVOList.push(item); } else { rows.push(item); }
      return ok(item);
    }),
  };
});

test('bounds plain text using the native reply length after trimming', () => {
  const text = '测'.repeat(1000);
  expect(parseArgs(['reply', ...target, '--id', '1', '--text', ' ' + text + ' ']).text).toBe(text);
  expect(() => parseArgs(['add', ...target, '--text', text + 'x'])).toThrow('TEXT_TOO_LONG');
});

test('reads nested replies and empty lists without writing', async () => {
  expect(await call('list', '--process')).toMatchObject({ count: 2, items: [{ replies: [{ id: '2', replyId: '1' }] }] });
  rows = [];
  expect(await call('list')).toMatchObject({ count: 0, items: [] });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('preserves attachment metadata on both root and nested process comments', async () => {
  rows[0].files = JSON.stringify([{ fileName: 'synthetic.txt', downloadUrl: '/fileHandle?appType=APP_X' }]);
  rows[0].formRemarkVOList[0].images = [{ fileName: 'synthetic.png', width: 16, height: 8, imageUrl: '/fileHandle?appType=APP_X' }];
  const result = await call('list', '--process');
  expect(result.items[0].files[0]).toMatchObject({ attachment: 'file-1', fileName: 'synthetic.txt' });
  expect(result.items[0].replies[0].images[0]).toMatchObject({ attachment: 'image-1', width: 16, height: 8 });
  expect(JSON.stringify(result)).not.toContain('fileHandle');
});

test('download rejects absent comments and attachments after permission checks', async () => {
  await expect(call('download', '--id', '55', '--attachment', 'file-1', '--output', 'synthetic.txt')).rejects.toThrow('NOT_FOUND');
  await expect(call('download', '--id', '1', '--attachment', 'file-1', '--output', 'synthetic.txt')).rejects.toThrow('ATTACHMENT_NOT_FOUND');
  grants.OPERATE_VIEW = 'n';
  await expect(call('download', '--id', '1', '--attachment', 'file-1', '--output', 'synthetic.txt')).rejects.toThrow('PERMISSION_REQUIRED');
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test.each([
  ['add', '--text', '你好'],
  ['reply', '--process', '--id', '2', '--text', 'ok'],
  ['delete', '--id', '1'],
])('previews and verifies %s once', async (action, ...args) => {
  const { plan } = await call(action, ...args);
  expect(client.postFormOnce).not.toHaveBeenCalled();
  expect(await call(action, ...args, '--confirm', plan)).toMatchObject({ readbackVerified: true });
  await expect(call(action, ...args, '--confirm', plan)).rejects.toThrow();
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test.each([
  ['no view', () => { grants.OPERATE_VIEW = 'n'; }],
  ['no comments', () => { delete grants.OPERATE_COMMENT; }],
  ['no delete', () => { grants.OPERATE_DELETE = 'n'; }],
  ['gray off', () => { gray = false; }],
  ['not author', () => { rows[0].creatorUser.userId = 'other'; }],
  ['foreign form', () => { form.modelUuid = 'FORM-B'; }],
  ['foreign instance', () => { rows[0].formInstId = 'other'; }],
  ['invalid list', () => { rows = {}; }],
  ['unsafe number', () => { rows[0].id = Number.MAX_SAFE_INTEGER + 1; }],
  ['org changed', () => { actor.corpId = 'another'; }],
])('rejects changed or unverified scope: %s', async (_, change) => {
  const { plan } = await call('delete', '--id', '1');
  change();
  await expect(call('delete', '--id', '1', '--confirm', plan)).rejects.toThrow();
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('reconstructs flattened replies by parent ID and marks the submitter', async () => {
  form.originator = { userId: 'me' };
  rows[0].formRemarkVOList.unshift(row(3, { replyId: 2, creatorUser: { userId: 'other' } }));
  const { items, count } = await call('list');
  expect(count).toBe(3);
  expect(items[0].replies[0].replies[0]).toMatchObject({ id: '3', replyId: '2', byOriginator: false });
  const args = ['--to-originator', '--text', 'reply'];
  await expect(call('reply', '--id', '3', ...args)).rejects.toThrow('ORIGINATOR_UNVERIFIED');
  await expect(call('reply', '--id', '2', ...args)).resolves.toMatchObject({ target: { originatorId: 'me' } });
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('never guesses a submitter or redirects a confirmed reply', async () => {
  const args = ['--to-originator', '--text', 'x'];
  await expect(call('add', ...args)).rejects.toThrow('ORIGINATOR_UNVERIFIED');
  form.creator = 'me';
  form.originator = { userId: 'me' };
  const { plan } = await call('add', ...args);
  form.creator = 'other';
  form.originator.userId = 'other';
  await expect(call('add', ...args, '--confirm', plan)).rejects.toThrow('PLAN_CHANGED');
  form.originatorCorpId = 'otherCorp';
  await expect(call('add', ...args)).rejects.toThrow('ORIGINATOR_UNVERIFIED');
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('rejects a cycle rather than hiding a thread', async () => {
  rows[0].replyId = 2;
  await expect(call('list')).rejects.toThrow('INVALID_LIST');
});

test('participant visibility still depends on the list endpoint', async () => {
  delete grants.OPERATE_VIEW;
  const read = client.get.getMockImplementation();
  client.get.mockImplementation((url, query) => url.endsWith('/remark/list.json')
    ? { success: false, errorCode: 'DENIED' } : read(url, query));
  await expect(call('list', '--process')).rejects.toThrow('REQUEST_FAILED');
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test('requires visible reply target and rejects changed text', async () => {
  await expect(call('reply', '--id', '9', '--text', 'x')).rejects.toThrow('NOT_FOUND');
  const { plan } = await call('add', '--text', 'a');
  await expect(call('add', '--text', 'b', '--confirm', plan)).rejects.toThrow('PLAN_CHANGED');
  expect(client.postFormOnce).not.toHaveBeenCalled();
});

test.each(['timeout', 'denied', 'missing'])('never repeats an unverified post: %s', async mode => {
  const { plan } = await call('add', '--text', 'x');
  client.postFormOnce.mockImplementationOnce(async () => {
    if (mode === 'timeout') { throw Error('timeout'); }
    return mode === 'denied' ? { success: false, errorCode: 'quota' } : ok({ id: 23 });
  });
  await expect(call('add', '--text', 'x', '--confirm', plan)).rejects.toMatchObject({ details: { retrySafe: false } });
  expect(client.postFormOnce).toHaveBeenCalledTimes(1);
});

test.each([['list', '--id', '1'], ['add', '--text', ' '], ['reply', '--text', 'x'],
  ['delete', '--id', '1', '--id', '2'], ['add', '--text', 'x', '--force']])('invalid flags for %s', (...argv) => {
  expect(() => parseArgs([argv[0], ...target, ...argv.slice(1)])).toThrow();
});
