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
 return {body: (async function* () {for (let i=0;i<encoded.length;i+=3) yield encoded.subarray(i,i+3); if(truncate) throw Error('disconnect');})()};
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
test('disconnected question is never replayed', async () => {
 jest.spyOn(process.stderr,'write').mockReturnValue(true);
 global.fetch=jest.fn().mockResolvedValue({ok:true,headers:{get:()=> 'text/event-stream'},...stream([{session_id:'s',run_id:'r'}],true)});
 await expect(run(['question','q','--app','APP_a'])).rejects.toMatchObject({code:'ASK_RESULT_UNKNOWN',details:{session_id:'s',run_id:'r',retryable:false}});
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
