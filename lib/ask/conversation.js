'use strict';

const fs = require('fs');
const { invoke, trustedOrigin } = require('./client');
const { getAccessToken } = require('../auth/token-auth');
const { createAuthRef } = require('../core/yida-client');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { conversationCommands: commands, conversationInvocations } = require('./contract');
function fail(code, details) { return new CliError(t('ask.request_failed'), { code, details }); }
function parse(args) {
  const [command, ...rest] = args;
  if (!commands.includes(command)) {throw fail('INVALID_ARGUMENTS');}
  const options = conversationInvocations.find(item => item.path[0] === command).args.filter(arg => arg.source === 'option');
  const flags = {}; const words = [];
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i];
    if (!key.startsWith('-')) { words.push(key); continue; }
    const option = options.find(arg => arg.builder_options.includes(key));
    if (!option || Object.hasOwn(flags, key)) {throw fail('INVALID_ARGUMENTS');}
    if (option.type === 'boolean') {flags[key] = true;}
    else { const value = rest[++i]; if (!value || value.startsWith('--')) {throw fail('INVALID_ARGUMENTS');} flags[key] = value; }
  }
  if (words.length > (command === 'question' ? 1 : 0) || (flags['--data'] && flags['--input'])
      || (flags['--approve'] && flags['--reject'])) {throw fail('INVALID_ARGUMENTS');}
  let body = {};
  try { if (flags['--data'] || flags['--input']) {body = JSON.parse(flags['--data'] || fs.readFileSync(flags['--input'], 'utf8'));} }
  catch { throw fail('INVALID_ARGUMENTS'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {throw fail('INVALID_ARGUMENTS');}
  const mapping = {'--app': 'app_id', '--session': 'session_id', '--run': 'run_id', '--interrupt': 'interrupt_id', '--answer': 'answer', '--resource': 'resource_id'};
  for (const [flag, key] of Object.entries(mapping)) {
    if (flags[flag] !== undefined) { if (Object.hasOwn(body, key)) {throw fail('INVALID_ARGUMENTS');} body[key] = flags[flag]; }
  }
  if (words.length) { if (Object.hasOwn(body, 'question')) {throw fail('INVALID_ARGUMENTS');} body.question = words[0]; }
  if (flags['--approve'] || flags['--reject']) {
    if (Object.hasOwn(body, 'confirmed')) {throw fail('INVALID_ARGUMENTS');}
    body.confirmed = Boolean(flags['--approve']);
  }
  if (flags['--file']) {
    if (command !== 'upload' || body.filename || body.content_base64) {throw fail('INVALID_ARGUMENTS');}
    if (fs.statSync(flags['--file']).size > 12 * 1024 * 1024) {throw fail('REQUEST_TOO_LARGE');}
    body.filename = require('path').basename(flags['--file']);
    body.content_base64 = fs.readFileSync(flags['--file']).toString('base64');
  }
  const allowed = command === 'upload' ? ['filename', 'content_base64', 'session_id']
    : command === 'report-link' ? ['resource_id'] : command === 'question' ? ['question', 'app_id', 'session_id', 'resources']
      : command === 'reply' ? ['session_id', 'interrupt_id', 'answer', 'confirmed', 'answers', 'revision'] : ['session_id', 'run_id'];
  if (Object.keys(body).some(key => !allowed.includes(key))) {throw fail('INVALID_ARGUMENTS');}
  const required = command === 'upload' ? ['filename', 'content_base64'] : command === 'report-link' ? ['resource_id'] : command === 'question' ? ['question'] : command === 'reply' ? ['session_id', 'interrupt_id'] : ['session_id', 'run_id'];
  if (required.some(key => typeof body[key] !== 'string' || !body[key].trim())) {throw fail('INVALID_ARGUMENTS');}
  if (command === 'question' && !body.app_id && !body.session_id) {throw fail('APP_REQUIRED');}
  if (command === 'reply' && body.confirmed === undefined && !body.answer && !body.answers) {throw fail('INVALID_ARGUMENTS');}
  if (flags['--progress'] && !['question', 'reply'].includes(command)) {throw fail('INVALID_ARGUMENTS');}
  return { command, body, ...(flags['--progress'] ? {progress: true} : {}) };
}

/** Prefer populated public snapshots; empty defaults still fall back to public event data. */
function consume(output, packet) {
  for (const key of ['session_id', 'run_id', 'status', 'interaction', 'error', 'handoff', 'proposal']) {
    if (packet[key] !== undefined) {output[key] = packet[key];}
  }
  const hasAnswer = typeof packet.answer === 'string' && packet.answer.length > 0;
  const hasArtifacts = Array.isArray(packet.artifacts) && packet.artifacts.length > 0;
  if (hasAnswer) {output.answer = packet.answer;}
  if (hasArtifacts) {output.artifacts = [...packet.artifacts];}
  for (const event of packet.events || []) {
    if (event.type === 'TEXT_MESSAGE_CONTENT' && !hasAnswer) {output.answer += event.delta || '';}
    if (event.type === 'SESSION_HANDOFF' && !packet.handoff) {output.handoff = event;}
    if (event.type === 'ACTION_PROPOSAL' && !packet.proposal) {output.proposal = event;}
    if (event.type === 'RUN_ERROR' && !packet.error) {output.error = { code: event.code, message: event.message };}
    if (event.type === 'ACTIVITY_SNAPSHOT' && !hasArtifacts) {output.artifacts.push(event.content);}
  }
}
async function readStream(response, output, showProgress = false) {
  const decoder = new TextDecoder(); let pending = ''; let lastProgress = '';
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true });
    pending = pending.replace(/\r\n/g, '\n');
    if (pending.length > 8 * 1024 * 1024) {throw fail('ASK_INVALID_RESPONSE');}
    let boundary;
    while ((boundary = pending.indexOf('\n\n')) !== -1) {
      const frame = pending.slice(0, boundary); pending = pending.slice(boundary + 2);
      const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') {continue;}
      const packet = JSON.parse(data); consume(output, packet);
      // Surface recovery identifiers even if the connection later disappears.
      const progress = JSON.stringify({session_id: output.session_id, run_id: output.run_id, status: packet.status || 'running'});
      if ((packet.run_id || packet.status) && progress !== lastProgress) { process.stderr.write((showProgress ? '\n' : '') + progress + '\n'); lastProgress = progress; }
      if (showProgress) {
        for (const event of packet.events || []) {
          if (event.type === 'TEXT_MESSAGE_CONTENT' && typeof event.delta === 'string') {process.stderr.write(event.delta);}
        }
      }
    }
  }
  if (pending.trim() || !output.status) {throw fail('ASK_RESULT_UNKNOWN', {session_id: output.session_id, run_id: output.run_id, retryable: false});}
}
async function run(args) {
  const {command, body, progress} = parse(args);
  const catalog = await invoke('capabilities', {});
  if (catalog.conversation?.version !== '1' || !catalog.conversation.commands?.includes(command)) {throw fail('ASK_CAPABILITY_UNAVAILABLE');}
  const token = await getAccessToken();
  const origin = trustedOrigin(createAuthRef().baseUrl);
  const output = {version: '1', ...('session_id' in body ? {session_id: body.session_id} : {}), ...('run_id' in body ? {run_id: body.run_id} : {}), answer: '', artifacts: []};
  const read = ['status', 'result'].includes(command);
  let cursor;
  try {
    do {
      const query = new URLSearchParams({...body, ...(cursor ? {cursor} : {})});
      const response = await fetch(origin + '/openapi/cli/v1/ask/conversation/' + command + (read ? '?' + query : ''), {
        method: read ? 'GET' : 'POST', redirect: 'error',
        headers: {Authorization: 'Bearer ' + token, Accept: 'text/event-stream, application/json', ...(!read ? {'Content-Type': 'application/json'} : {})},
        ...(!read ? {body: JSON.stringify(body)} : {}),
        signal: AbortSignal.timeout(300000),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw fail(error.detail?.code || error.error?.code || 'ASK_REQUEST_FAILED', {httpStatus: response.status, retryable: false, app_id: body.app_id});
      }
      if ((response.headers.get('content-type') || '').startsWith('text/event-stream')) {
        await readStream(response, output, progress); cursor = null;
      } else {
        const result = await response.json(); consume(output, result);
        if (['cancel', 'upload', 'report-link'].includes(command)) {Object.assign(output, result);}
        const next = result.has_more ? result.cursor : null;
        if (next && next === cursor) {throw fail('ASK_INVALID_RESPONSE');}
        cursor = next;
      }
    } while (cursor);
  } catch (error) {
    if (error instanceof CliError) {throw error;}
    throw fail('ASK_RESULT_UNKNOWN', {session_id: output.session_id, run_id: output.run_id, retryable: false});
  } finally {
    if (progress) {process.stderr.write('\n');}
  }
  console.log(JSON.stringify(output, null, 2));
  return Boolean(output.error) || ['failed', 'cancelled', 'unknown'].includes(output.status);
}
module.exports = {commands, parse, consume, readStream, run};
