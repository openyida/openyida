'use strict';

const fs = require('fs');
const path = require('path');
const { CliError } = require('../core/cli-error');
const { t } = require('../core/i18n');
const { createYidaClient, createAuthRef, buildCommonParams } = require('../core/yida-client');

const MODES = ['analogous', 'contrast', 'sequential'];
function fail(key, detail, code, details) {
  throw new CliError(t(`chart_colors.${key}`, detail), { code, details });
}

// Match the published API: HEX and comma-separated RGB(A), with literal channels.
function colorAlpha(value) {
  if (typeof value !== 'string') {return null;}
  const text = value.trim();
  const hex = /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.exec(text);
  if (hex) {
    const digits = hex[1];
    return digits.length === 4 ? parseInt(digits[3] + digits[3], 16) / 255
      : digits.length === 8 ? parseInt(digits.slice(6), 16) / 255 : 1;
  }
  const rgb = /^(rgb|rgba)\(\s*([^()]+)\s*\)$/i.exec(text);
  if (!rgb) {return null;}
  const channels = rgb[2].split(',').map(part => part.trim());
  if (channels.length !== (rgb[1].toLowerCase() === 'rgba' ? 4 : 3)
    || channels.some(part => !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(part))) {return null;}
  const numbers = channels.map(Number);
  if (numbers.some((value, index) => !Number.isFinite(value) || value < 0 || value > (index === 3 ? 1 : 255))) {return null;}
  return numbers[3] ?? 1;
}

function parseArgs(args = []) {
  if (args.includes('--help') || args.includes('-h')) {return { help: true };}
  const flags = {}, positional = [];
  const valued = ['--primary-color', '--background-color', '--mode', '--count', '--output'];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json' || valued.includes(arg)) {
      if (Object.hasOwn(flags, arg)) {fail('invalid', arg, 'CHART_COLORS_ARGUMENT_INVALID');}
      if (arg === '--json') {flags[arg] = true;}
      else {
        if (!args[i + 1] || args[i + 1].startsWith('--')) {fail('invalid', arg, 'CHART_COLORS_ARGUMENT_INVALID');}
        flags[arg] = args[++i];
      }
    } else if (arg.startsWith('-')) {fail('invalid', arg, 'CHART_COLORS_ARGUMENT_INVALID');}
    else {positional.push(arg);}
  }
  const [appType] = positional;
  const primaryColor = flags['--primary-color']?.trim();
  const backgroundColor = (flags['--background-color'] || '#FFFFFF').trim();
  const mode = flags['--mode'] || 'analogous';
  const rawCount = flags['--count'] ?? '6';
  if (positional.length !== 1 || !/^APP_[A-Za-z0-9_-]+$/.test(appType || '')) {fail('invalid', 'appType', 'CHART_COLORS_ARGUMENT_INVALID');}
  if (colorAlpha(primaryColor) === null) {fail('invalid', '--primary-color', 'CHART_COLORS_ARGUMENT_INVALID');}
  if (colorAlpha(backgroundColor) !== 1) {fail('invalid', '--background-color', 'CHART_COLORS_ARGUMENT_INVALID');}
  if (!MODES.includes(mode)) {fail('invalid', '--mode', 'CHART_COLORS_ARGUMENT_INVALID');}
  if (!/^\d+$/.test(rawCount) || Number(rawCount) < 1 || Number(rawCount) > 12) {fail('invalid', '--count', 'CHART_COLORS_ARGUMENT_INVALID');}
  return { appType, request: { primaryColor, backgroundColor, mode, count: Number(rawCount) },
    output: flags['--output'] && path.resolve(flags['--output']) };
}

function validatePalette(content, request) {
  if (!content || content.mode !== request.mode || content.count !== request.count
    || !Array.isArray(content.colors) || content.colors.length !== request.count
    || content.colors.some(color => typeof color !== 'string' || !/^#[\dA-F]{6}$/.test(color))
    || typeof content.algorithmVersion !== 'string' || !/^[\w.-]{1,64}$/.test(content.algorithmVersion)) {
    fail('invalid_response', '', 'CHART_COLORS_RESPONSE_INVALID');
  }
  return { colors: [...content.colors], mode: content.mode, count: content.count, algorithmVersion: content.algorithmVersion };
}

async function execute({ appType, request, output }, client) {
  // Reject existing files (including symbolic links) before authentication.
  if (output) {
    try {fs.lstatSync(output); fail('output_exists', output, 'CHART_COLORS_OUTPUT_EXISTS');}
    catch (error) {if (error.code !== 'ENOENT') {throw error;}}
  }
  client ||= createYidaClient({ authRef: createAuthRef() });
  const response = await client.postForm(`/alibaba/web/${appType}/query/chartColor/generate.json`,
    auth => buildCommonParams(auth, request));
  if (!response || response.success !== true || response.__needLogin || response.__csrfExpired) {
    fail('failed', response?.errorMsg || response?.message || appType, 'CHART_COLORS_API_ERROR', {
      platformErrorCode: response?.errorCode, remoteMutationPerformed: false,
    });
  }
  const palette = validatePalette(response.content, request);
  const sequential = palette.mode === 'sequential';
  const result = {
    success: true, appType, request, ...palette, paletteKind: sequential ? 'sequential' : 'categorical',
    echarts: sequential ? { visualMap: { inRange: { color: palette.colors } } } : { color: palette.colors },
    recipe: sequential ? { sequentialColors: palette.colors } : { colors: palette.colors },
    themeTokens: { [sequential ? '--pod-chart-sequential-colors' : '--pod-chart-colors']: palette.colors.join(', ') },
    remoteMutationPerformed: false,
  };
  if (output) {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    try {fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });}
    catch (error) {
      if (error.code === 'EEXIST') {fail('output_exists', output, 'CHART_COLORS_OUTPUT_EXISTS');}
      throw error;
    }
    result.output = output;
  }
  return result;
}

async function run(args = []) {
  const parsed = parseArgs(args);
  if (parsed.help) {console.log(t('chart_colors.usage')); return;}
  console.log(JSON.stringify(await execute(parsed), null, 2));
}

module.exports = { run, parseArgs, execute, colorAlpha, validatePalette };
