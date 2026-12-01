'use strict';

const fs = require('fs');
const { throwUsage } = require('../core/command-errors');
const { t } = require('../core/i18n');
const { MAX_REFERENCE_BYTES, styleError } = require('./reference');
const { prepareStyle } = require('./prepare');

/** Strict argument contract shared by CLI help, manifest and task handoff. */
function parseArgs(args) {
  if (!args.length || args.includes('--help') || args.includes('-h')) {return { help: true };}
  if (args[0] !== 'prepare') {throwUsage(t('style_template.usage'));}
  const parsed = {};
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json' && !parsed.json) {parsed.json = true;}
    else if (['--reference-file', '--output-dir'].includes(arg) && args[i + 1] && !args[i + 1].startsWith('--')) {
      const key = arg === '--reference-file' ? 'reference' : 'output';
      if (parsed[key]) {throwUsage(t('style_template.usage'));}
      parsed[key] = args[++i];
    } else {throwUsage(t('style_template.usage'));}
  }
  if (!parsed.reference || !parsed.output) {throwUsage(t('style_template.usage'));}
  return parsed;
}

/** Consume only an explicitly chosen reference; never select a different template on failure. */
async function run(args) {
  const parsed = parseArgs(args);
  if (parsed.help) { console.log(t('style_template.usage')); return; }
  let source;
  try {
    if (!fs.statSync(parsed.reference).isFile() || fs.statSync(parsed.reference).size > MAX_REFERENCE_BYTES) {throw new Error();}
    source = fs.readFileSync(parsed.reference, 'utf8');
  } catch { throw styleError('STYLE_REFERENCE_INVALID', 'invalid'); }
  console.log(JSON.stringify(await prepareStyle(source, parsed.output), null, 2));
}

module.exports = { run, parseArgs };
