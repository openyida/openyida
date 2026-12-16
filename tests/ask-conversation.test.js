'use strict';
jest.mock('../lib/ask/client', () => ({invoke: jest.fn(), trustedOrigin: value => value}));
jest.mock('../lib/core/yida-client', () => ({createAuthRef: () => ({baseUrl: 'https://example.test'})}));
jest.mock('../lib/auth/token-auth', () => ({getAccessToken: async () => 'test-token'}));
const {invoke} = require('../lib/ask/client');
const {commands, parse, readStream, run} = require('../lib/ask/conversation');
const originalFetch = global.fetch;
beforeEach(() => { jest.clearAllMocks(); invoke.mockResolvedValue({conversation: {version: '1', commands}}); });
afterEach(() => {jest.restoreAllMocks(); global.fetch = originalFetch;});
test('simple questions do not require files', () => {
  expect(parse(['question', '哪些商品积压？', '--app', 'APP_a', '--json'])).toEqual({command: 'question', body: {question: '哪些商品积压？', app_id: 'APP_a'}});
});
test.each([
  ['question', 'query'], ['reply', '--session', 's', '--interrupt', 'i'],
  ['reply', '--session', 's', '--interrupt', 'i', '--approve', '--reject'],
  ['question', '--data', '{"question":"q","app_id":"APP_a","corp_id":"forged"}'],
  ['status', '--session', 's'], ['question', 'q', '--app', 'APP_a', '--approve'],
])('rejects malformed or privileged arguments %j', (...args) => expect(() => parse(args)).toThrow());
test('explicit rejection and revision preserved', () => {
  expect(parse(['reply', '--data', '{"session_id":"s","interrupt_id":"i","confirmed":false,"revision":"v1"}']).body.confirmed).toBe(false);
});
function stream(packets, truncate = false) {
  const encoded = Buffer.from(packets.map(p => 'data: '+JSON.stringify(p)+'\r\n\r\n').join(''));
  return {body: (async function* () {for (let i=0;i<encoded.length;i+=3) {yield encoded.subarray(i,i+3);} if(truncate) {throw Error('disconnect');}})()};
}
test('fragmented unicode stream preserves answer and interruption', async () => {
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const output = {answer:'',artifacts:[]};
  await readStream(stream([{session_id:'s',run_id:'r',events:[{type:'TEXT_MESSAGE_CONTENT',delta:'中文回答'}]}, {status:'interrupted',interaction:{interruptId:'i'}}]),output);
  expect(output).toMatchObject({answer:'中文回答',status:'interrupted',interaction:{interruptId:'i'}});
});
test('RUN_FINISHED alone cannot establish success', async () => {
  const output = {answer:'',artifacts:[]};
  await expect(readStream(stream([{events:[{type:'RUN_FINISHED'}]}]),output)).rejects.toMatchObject({code:'ASK_RESULT_UNKNOWN'});
});
test('older server is rejected before a business call', async () => {
  invoke.mockResolvedValue({}); global.fetch=jest.fn();
  await expect(run(['question','q','--app','APP_a'])).rejects.toMatchObject({code:'ASK_CAPABILITY_UNAVAILABLE'});
  expect(global.fetch).not.toHaveBeenCalled();
});
test.each([false,true])('disconnected question is never replayed with progress=%s', async progress => {
  jest.spyOn(process.stderr,'write').mockReturnValue(true);
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:{get:()=> 'text/event-stream'},...stream([{session_id:'s',run_id:'r'}],true)});
  await expect(run(['question','q','--app','APP_a',...(progress?['--progress']:[])])).rejects.toMatchObject({code:'ASK_RESULT_UNKNOWN',details:{session_id:'s',run_id:'r',retryable:false}});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
test('result reads all pages without submitting an agent task', async () => {
  const output=jest.spyOn(console,'log').mockImplementation(()=>{});
  global.fetch=jest.fn().mockResolvedValueOnce({ok:true,headers:{get:()=> 'application/json'},json:async()=>({status:'completed',events:[{type:'TEXT_MESSAGE_CONTENT',delta:'A'}],has_more:true,cursor:'c1'})})
    .mockResolvedValueOnce({ok:true,headers:{get:()=> 'application/json'},json:async()=>({status:'completed',events:[{type:'TEXT_MESSAGE_CONTENT',delta:'B'}],has_more:false})});
  await run(['result','--session','s','--run','r']);
  expect(JSON.parse(output.mock.calls[0][0]).answer).toBe('AB');
  expect(global.fetch.mock.calls[1][0]).toContain('cursor=c1');
  expect(global.fetch.mock.calls.every(call=>call[1].method==='GET')).toBe(true);
});

test.each(['json', 'stream'])('public %s snapshots preserve results without duplicating events', async transport => {
  const stdout = jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const artifact = { resourceId: 'report-1', title: '业务报告' };
  const packet = { session_id: 's', run_id: 'r', status: 'completed', answer: '完整答案',
    artifacts: [artifact], handoff: { targetSessionId: 'next-session' }, proposal: { proposal_id: 'proposal-1' },
    error: null, privateTrace: 'private reasoning', events: [
      { type: 'TEXT_MESSAGE_CONTENT', delta: '完整答案' },
      { type: 'ACTIVITY_SNAPSHOT', content: artifact },
      { type: 'THINKING_TEXT_MESSAGE_CONTENT', delta: 'private reasoning' },
    ] };
  global.fetch = jest.fn().mockResolvedValue(transport === 'stream'
    ? { ok: true, headers: { get: () => 'text/event-stream' }, ...stream([packet]) }
    : { ok: true, headers: { get: () => 'application/json' }, json: async () => packet });
  expect(await run(['result', '--session', 's', '--run', 'r', '--json'])).toBe(false);
  expect(stdout).toHaveBeenCalledTimes(1);
  const output = JSON.parse(stdout.mock.calls[0][0]);
  expect(output).toMatchObject({ status: 'completed', answer: '完整答案', artifacts: [artifact],
    handoff: packet.handoff, proposal: packet.proposal, error: null });
  expect(JSON.stringify(output)).not.toContain('private reasoning');
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('empty snapshot defaults retain the existing public event result and error', async () => {
  const output = { answer: '', artifacts: [] };
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const artifact = { resourceId: 'report-1' };
  await readStream(stream([{ status: 'failed', answer: '', artifacts: [], error: null, handoff: null, proposal: null,
    events: [{ type: 'TEXT_MESSAGE_CONTENT', delta: '公开文字' }, { type: 'ACTIVITY_SNAPSHOT', content: artifact },
      { type: 'RUN_ERROR', code: 'BUSINESS_QUERY_FAILED', message: '查询未完成' },
      { type: 'SESSION_HANDOFF', targetSessionId: 'next' }, { type: 'ACTION_PROPOSAL', proposal_id: 'p' }] }]), output);
  expect(output).toMatchObject({ answer: '公开文字', artifacts: [artifact],
    error: { code: 'BUSINESS_QUERY_FAILED' }, handoff: { targetSessionId: 'next' }, proposal: { proposal_id: 'p' } });
});

test.each(['failed', 'completed'])('HTTP 200 public errors remain in the JSON result and signal failure (status=%s)', async status => {
  const stdout = jest.spyOn(console, 'log').mockImplementation(() => {});
  const error = { code: 'BUSINESS_QUERY_FAILED', message: '查询未完成' };
  global.fetch = jest.fn().mockResolvedValue({ ok: true, headers: { get: () => 'application/json' },
    json: async () => ({ session_id: 's', run_id: 'r', status, error }) });
  expect(await run(['status', '--session', 's', '--run', 'r', '--json'])).toBe(true);
  expect(JSON.parse(stdout.mock.calls[0][0])).toMatchObject({ status, error });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});


test('question text reaches HTTP unchanged with a five-minute deadline', async () => {
  const question = '我们采购的钱主要花在哪儿了？哪家供应商、哪种商品最多？\n保留 "A&B" 和 $符号。';
  const timeout = jest.spyOn(AbortSignal, 'timeout');
  jest.spyOn(console, 'log').mockImplementation(() => {});
  global.fetch = jest.fn().mockResolvedValue({ok:true, headers:{get:()=> 'application/json'}, json:async()=>({status:'completed',answer:'ok'})});
  await run(['question', question, '--app', 'APP_a', '--json']);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).question).toBe(question);
  expect(timeout).toHaveBeenCalledWith(300000);
});

test('timeout retains recovery IDs and does not resubmit the question', async () => {
  jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  const deadline = new AbortController();
  jest.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  global.fetch = jest.fn().mockImplementation(async (_url, options) => ({ok:true, headers:{get:()=> 'text/event-stream'}, body:(async function* () {
    yield Buffer.from('data: '+JSON.stringify({session_id:'s',run_id:'r'})+'\n\n');
    deadline.abort(new DOMException('Timed out', 'TimeoutError'));
    options.signal.throwIfAborted();
  })()}));
  await expect(run(['question','原话','--app','APP_a'])).rejects.toMatchObject({code:'ASK_RESULT_UNKNOWN',details:{session_id:'s',run_id:'r',retryable:false}});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('progress is an explicit local option for question/reply only', () => {
  expect(parse(['question','q','--app','APP_a','--progress'])).toEqual({command:'question',body:{question:'q',app_id:'APP_a'},progress:true});
  expect(parse(['reply','--session','s','--interrupt','i','--answer','a','--progress']).body).toEqual({session_id:'s',interrupt_id:'i',answer:'a'});
  expect(() => parse(['status','--session','s','--run','r','--progress'])).toThrow();
});

test('public text reaches stderr before completion without exposing private events', async () => {
  const stderr = jest.spyOn(process.stderr,'write').mockReturnValue(true);
  const response = {body:(async function* () {
    yield Buffer.from('data: '+JSON.stringify({session_id:'s',run_id:'r',events:[{type:'TEXT_MESSAGE_CONTENT',delta:'正在去重🙂'},{type:'TOOL_CALL_ARGS',delta:'private arguments'},{type:'THINKING_TEXT_MESSAGE_CONTENT',delta:'private reasoning'}]})+'\n\n');
    expect(stderr.mock.calls.map(([value])=>value).join('')).toContain('正在去重🙂');
    yield Buffer.from('data: '+JSON.stringify({status:'completed',events:[{type:'TEXT_MESSAGE_CONTENT',delta:'共有4位客户'}]})+'\n\n');
  })()};
  const output={answer:'',artifacts:[]};
  await readStream(response,output,true);
  const display=stderr.mock.calls.map(([value])=>value).join('');
  expect(display).toContain('共有4位客户');
  expect(display).not.toContain('private');
  expect(output.answer).toBe('正在去重🙂共有4位客户');
});

test.each([false,true])('one final JSON is preserved with progress=%s', async progress => {
  const stdout=jest.spyOn(console,'log').mockImplementation(()=>{});
  const stderr=jest.spyOn(process.stderr,'write').mockReturnValue(true);
  global.fetch=jest.fn().mockResolvedValue({ok:true,headers:{get:()=> 'text/event-stream'},...stream([
    {session_id:'s',run_id:'r',events:[{type:'TEXT_MESSAGE_CONTENT',delta:'正在统计'}]},
    {status:'interrupted',interaction:{interruptId:'i'},events:[{type:'TEXT_MESSAGE_CONTENT',delta:'请选择应用'}]}
  ])});
  await run(['question','原话','--app','APP_a',...(progress?['--progress']:[])]);
  expect(stdout).toHaveBeenCalledTimes(1);
  expect(JSON.parse(stdout.mock.calls[0][0])).toMatchObject({answer:'正在统计请选择应用',status:'interrupted',interaction:{interruptId:'i'}});
  const display=stderr.mock.calls.map(([value])=>value).join('');
  expect(display.includes('正在统计')).toBe(progress);
  expect(display.includes('请选择应用')).toBe(progress);
  const states=display.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line));
  expect(states.at(-1)).toMatchObject({session_id:'s',run_id:'r',status:'interrupted'});
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({question:'原话',app_id:'APP_a'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
