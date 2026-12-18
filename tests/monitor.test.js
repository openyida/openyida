'use strict';

jest.mock('../lib/ask/client', () => ({ invoke: jest.fn() }));
const { invoke } = require('../lib/ask/client');
const { run } = require('../lib/monitor/monitor');
const { operations, confirmedActions } = require('../lib/ask/contract');

describe('monitor command delegates the fixed authenticated contract', () => {
  let output;
  beforeEach(() => {
    output = jest.spyOn(console, 'log').mockImplementation(() => {});
    invoke.mockReset();
    invoke.mockResolvedValue({ status: 'success', data: { monitorTaskId: 'monitor', task: { status: 'ACTIVE', paused: false } } });
  });
  afterEach(() => output.mockRestore());
  test('requires explicit registration confirmation and preserves exact request', async () => {
    const data = { clientRequestId: 'request', draftId: 'draft', expectedDraftVersion: 1, title: 'Orders' };
    await expect(run(['register', '--data', JSON.stringify(data)])).rejects.toMatchObject({ code: 'ASK_CONFIRMATION_REQUIRED' });
    expect(invoke).not.toHaveBeenCalled();
    expect(await run(['register', '--data', JSON.stringify(data), '--confirm', '--json'])).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('register-yida-monitor', data);
    expect(operations['register-yida-monitor']).toEqual(['yida.ask.monitor']);
    expect(confirmedActions).toContain('register-yida-monitor');
  });
  test('native creation omits the external task association and still requires confirmation', async () => {
    const prepare = { clientRequestId: 'native-prepare', appType: 'APP', intent: 'Report customer count' };
    await run(['prepare', '--data', JSON.stringify(prepare), '--json']);
    expect(invoke).toHaveBeenLastCalledWith('prepare-yida-monitor', prepare);
    const register = { clientRequestId: 'native-register', draftId: 'draft', expectedDraftVersion: 1 };
    await expect(run(['register', '--data', JSON.stringify(register)])).rejects.toMatchObject({ code: 'ASK_CONFIRMATION_REQUIRED' });
    expect(invoke).toHaveBeenCalledTimes(1);
    await run(['register', '--data', JSON.stringify(register), '--confirm', '--json']);
    expect(invoke).toHaveBeenLastCalledWith('register-yida-monitor', register);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  test('native draft recovery does not invent an external task ID', async () => {
    await run(['draft', 'get', '--data', '{"clientRequestId":"native-prepare"}']);
    expect(invoke).toHaveBeenCalledWith('get-yida-monitor-draft', { clientRequestId: 'native-prepare' });
  });
  test('query follow-up preserves the conversation and complete scope through preparation and recovery', async () => {
    const prepare = { clientRequestId: 'follow-up', sessionId: 'ask-session', appType: 'APP',
      intent: '监控 2026 年签订且完全没有回款的合同总数，有变化时通知' };
    await run(['prepare', '--data', JSON.stringify(prepare), '--json']);
    expect(invoke).toHaveBeenLastCalledWith('prepare-yida-monitor', prepare);
    const recovery = { clientRequestId: prepare.clientRequestId, sessionId: prepare.sessionId };
    await run(['draft', 'get', '--data', JSON.stringify(recovery), '--json']);
    expect(invoke).toHaveBeenLastCalledWith('get-yida-monitor-draft', recovery);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  test.each(['prepare', 'draft', 'register'])('rejects retired host bindings on %s before dispatch', async action => {
    const args = [action, '--data', JSON.stringify({ externalTaskId: 'legacy' })];
    if (action === 'register') { args.push('--confirm'); }
    await expect(run(args)).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
    expect(invoke).not.toHaveBeenCalled();
  });
  test('rejects user identity override and arbitrary operations', async () => {
    await expect(run(['prepare', '--data', '{"corpId":"foreign"}'])).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
    await expect(run(['http://untrusted'])).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
    expect(invoke).not.toHaveBeenCalled();
  });
  test('business errors remain errors without automatic replay', async () => {
    invoke.mockResolvedValue({ status: 'failed', error: { code: 'DATA_PERMISSION_CHANGED' } });
    expect(await run(['resume', '--data', '{"monitorTaskId":"task"}'])).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  test('enables the registered monitor without another host handshake', async () => {
    const data = { monitorTaskId: 'task', clientRequestId: 'enable', expectedTaskVersion: 1 };
    expect(await run(['resume', '--data', JSON.stringify(data), '--json'])).toBe(false);
    expect(invoke).toHaveBeenCalledWith('resume-yida-monitor', data);
  });
});
