'use strict';

// Shared syntax for CLI help, the command manifest and generated README tables.
const DATA_COMMAND_USAGES = Object.freeze([
  'openyida data batch-create form <appType> <formUuid> --expect-form-name <name> --expect-form-type receipt --batch-file <batch.json> [--resolve-aliases] [--plan <sha256> (--status|--confirm-count N [--resume])] [--json]',
  'openyida data batch-update form <appType> <formUuid> --expect-form-name <name> --expect-form-type receipt --batch-file <batch.json> [--resolve-aliases] [--execution native|per-record] [--plan <sha256> (--status|--confirm-upload N|--confirm-count N --confirm-batch-update N [--resume])] [--json]',
  'openyida data batch-delete form <appType> <formUuid> --expect-form-name <name> --expect-form-type receipt --batch-file <batch.json> [--resolve-aliases] [--plan <sha256> (--status|--confirm-count N --confirm-batch-delete --confirm-delete-count N [--resume])] [--json]',
  "openyida data query form <appType> <formUuid> [--page N] [--size N] [--all] [--max-pages N] [--search-json JSON|--search-file .cache/openyida/search.json] [--dynamic-order '{\"fieldId\":\"+\"}'] [--resolve-aliases] [--inst-id ID] [--no-hydrate-subforms]",
  'openyida data get form <appType> --inst-id <formInstId> [--form-uuid <formUuid>] [--no-hydrate-subforms]',
  'openyida data import form <appType> <formUuid> --file <file.xlsx> --mapping-file <mapping.json> --expect-form-name <name> [--check] [--remark <text>] [--execute-expressions] [--execute-page-expressions] [--json]',
  'openyida data export form <appType> <formUuid> --columns <fieldId,fieldId> [--search-json JSON|--search-file <conditions.json>] [--resolve-aliases] [--json]',
  'openyida data query form-history <appType> <formUuid> --inst-id <formInstId> [--page N] [--size N] [--json]',
  'openyida data query modify-task <appType> <formUuid> [--page N] [--size N] [--record-uuid <uuid> --detail-status SUCCESS|FAIL [--detail-page N]] [--json]',
  'openyida data query import-task <appType> <formUuid> [--sequence <sequence>|--remark <text>] [--page N] [--size N] [--json]',
  'openyida data query export-task <appType> <formUuid> [--sequence <sequence>] [--page N] [--size N] [--json]',
  'openyida data download export-task <appType> <formUuid> --sequence <sequence> --output <file.xlsx> [--page N] [--size N] [--json]',
  'openyida data create form <appType> <formUuid> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type receipt [--dept-id ID] [--resolve-aliases] [--verify-write]',
  'openyida data seed form <appType> <formUuid> --expect-form-name <name> --records-file <JSON-array-file> [--timezone +08:00] [--resolve-aliases] [--check] [--json]',
  'openyida data seed process <appType> <formUuid> --process-code <code> --expect-form-name <name> --records-file <JSON-array-file> [--timezone +08:00] [--resolve-aliases] [--check] [--json]',
  'openyida data update form <appType> --inst-id <formInstId> --form-uuid <formUuid> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type receipt [--use-latest-version y] [--resolve-aliases] [--verify-write]',
  'openyida data delete form <appType> <formUuid> --inst-id <formInstId> --expect-form-name <name> --expect-form-type receipt --confirm [--json]',
  'openyida data query subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId|alias> [--page N] [--size N] [--resolve-aliases]',
  'openyida data query subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId|alias> --complete [--resolve-aliases]',
  'openyida data update subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId|alias> --expect-form-name <name> --expect-form-type receipt --data-file .cache/openyida/patch.json [--resolve-aliases] [--confirm-plan <hash>] [--confirm-delete <rowIds>]',
  'openyida data query process <appType> <formUuid> [--page N] [--size N] [--search-json JSON|--search-file .cache/openyida/search.json] [--resolve-aliases] [--task-id ID] [--instance-status STATUS] [--approved-result RESULT]',
  'openyida data query process <appType> <formUuid> --current-approver <userId> [--count] [--size 100] [--max-pages 1000] [--search-json JSON|--search-file PATH] [--resolve-aliases]',
  'openyida data get process <appType> --process-inst-id <processInstanceId>',
  'openyida data create process <appType> <formUuid> --process-code <processCode> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type process [--dept-id ID] [--resolve-aliases] [--verify-write]',
  'openyida data update process <appType> --process-inst-id <processInstanceId> --form-uuid <formUuid> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type process [--resolve-aliases] [--verify-write]',
  'openyida data query operation-records <appType> --process-inst-id <processInstanceId>',
  'openyida data query process-tasks <appType> --process-inst-id <processInstanceId> [--json]',
  'openyida data transfer task <appType> --process-inst-id <processInstanceId> --form-uuid <formUuid> --to-user-id <userId> --expect-form-name <name> --expect-form-type process [--remark <text>] [--task-id <taskId>] [--dry-run | --apply <fingerprint> --confirm] [--json]',
  'openyida data execute task <appType> --task-id <taskId> --process-inst-id <processInstanceId> --form-uuid <formUuid> --expect-form-name <name> --expect-form-type process --out-result <AGREE|DISAGREE> --remark <text> [--data-json JSON|--data-file .cache/openyida/data.json] [--resolve-aliases] [--no-execute-expressions y]',
  'openyida data query tasks <appType> --type <todo|created|done|submitted|cc> [--transport app-v1|app-query] [--page N] [--size N] [--keyword TEXT] [--normalized] [--process-codes JSON] [--instance-status STATUS]',
  'openyida data query tasks <appType> --type todo --transport app-query [--originators JSON] [--instance-create-from MS] [--instance-create-to MS] [--task-create-from MS] [--task-create-to MS]',
]);

const I18N_COMMAND_USAGES = Object.freeze([
  'openyida i18n overview <appType>',
  'openyida i18n config get <appType>',
  'openyida i18n config set <appType> [--default <locale>] [--languages <locale1,locale2>] [--enable <locales>] [--disable <locales>]',
  'openyida i18n languages <appType> [--extend]',
  'openyida i18n list <appType> [--keyword <text>] [--page N] [--size N] [--form-uuid <formUuid>] [--target-type page|flow|views|other|ALL] [--language-tag <locale>] [--text-format <format>] [--catalog2 <id>] [--catalog3 <id>]',
  'openyida i18n get <appType> <i18nKey>',
  'openyida i18n upsert <appType> <i18nKey> --<locale> <text> [--<locale> <text>] [--bind <formUuid>] [--target-type page]',
  'openyida i18n batch-upsert <appType> --file <items.json>',
  'openyida i18n bind <appType> --bind <formUuid> --keys <key1,key2> [--target-type page]',
  'openyida i18n delete <appType> <i18nKey> --confirm',
  'openyida i18n translate <appType> --text <text> --targets <locale1,locale2> [--source <locale>]',
  'openyida i18n translate-all <appType> --targets <locale1,locale2> --confirm [--wait] [--timeout <seconds>] [--interval <seconds>]',
  'openyida i18n status <appType> [--targets <locales>] [--wait] [--timeout <seconds>] [--interval <seconds>]',
  'openyida i18n scan <appType> [--form-uuid <formUuid>] [--resources pages|app,buttons,messages,cards,flows|all] [--write-locale <locale>] [--legacy] [--out <plan.json>]',
  'openyida i18n source-scan <appType> --source <page.jsx|page.tsx> --out <plan.json>',
  'openyida i18n source-apply <appType> --file <plan.json> --confirm [--out <page.jsx|page.tsx>]',
  'openyida i18n apply <appType> --file <plan.json> --confirm',
  'openyida i18n migrate <appType> --file <plan.json> --confirm',
  'openyida i18n upgrade <appType> --confirm',
]);

const positional = (name, position, extra = {}) => ({ name, type: 'string', source: 'positional', position, required: true, ...extra });
const option = (name, type, flags, extra = {}) => ({ name, type, source: 'option', builder_options: [].concat(flags), ...extra });
const json = option('json', 'boolean', '--json');
const app = positional('appType', 0);
const form = positional('formUuid', 1);
const APP_VERSION_COMMAND_USAGES = Object.freeze([
  'openyida app-version create <appType> [--description <desc>] [--json]',
  'openyida app-version list <appType> [--json]',
  'openyida app-version rollback <appType> <version> [--json]',
  'openyida app-version publish <appType> [--json]',
]);

/** 草稿版本命令的参数契约，供 manifest 与本地帮助共同消费。 */
function appVersionParameters() {
  const description = option('description', 'string', ['--description', '--desc', '-d'], { description: 'create only: checkpoint description.' });
  return {
    args: [positional('action', 0, { enum: ['create', 'list', 'rollback', 'publish'] }),
      { ...app, position: 1 }, positional('version', 2, { required: false }), description, json],
    usageVariants: APP_VERSION_COMMAND_USAGES,
    invocations: ['create', 'list', 'rollback', 'publish'].map(action => ({
      path: [action],
      args: [app, ...(action === 'rollback' ? [positional('version', 1)] : []),
        ...(action === 'create' ? [description] : []), json],
    })),
  };
}
const report = positional('reportId', 1);
const payload = { kind: 'exactly_one', args: ['dataJson', 'dataFile'], required: true };

// Paths are relative to `data`; argument positions are relative to each path.
const DATA_INVOCATIONS = [
  ['batch-create form', ['appType', 'formUuid'], ['expectFormName', 'expectFormType', 'batchFile']],
  ['batch-update form', ['appType', 'formUuid'], ['expectFormName', 'expectFormType', 'batchFile']],
  ['batch-delete form', ['appType', 'formUuid'], ['expectFormName', 'expectFormType', 'batchFile']],
  ['query form', ['appType', 'formUuid'], []],
  ['get form', ['appType'], ['instId']],
  ['import form', ['appType', 'formUuid'], ['file', 'mappingFile', 'expectFormName']],
  ['export form', ['appType', 'formUuid'], ['columns']],
  ['query form-history', ['appType', 'formUuid'], ['instId']],
  ['query modify-task', ['appType', 'formUuid'], []],
  ['query import-task', ['appType', 'formUuid'], []],
  ['query export-task', ['appType', 'formUuid'], []],
  ['download export-task', ['appType', 'formUuid'], ['sequence', 'output']],
  ['create form', ['appType', 'formUuid'], ['expectFormName', 'expectFormType'], [payload]],
  ['seed form', ['appType', 'formUuid'], ['expectFormName', 'recordsFile']],
  ['seed process', ['appType', 'formUuid'], ['expectFormName', 'recordsFile', 'processCode']],
  ['update form', ['appType'], ['instId', 'formUuid', 'expectFormName', 'expectFormType'], [payload]],
  ['delete form', ['appType', 'formUuid'], ['instId', 'expectFormName', 'expectFormType', 'confirm']],
  ['query subform', ['appType', 'formUuid'], ['instId', 'tableFieldId']],
  ['update subform', ['appType', 'formUuid'], ['instId', 'tableFieldId', 'expectFormName', 'expectFormType', 'dataFile']],
  ['query process', ['appType', 'formUuid'], []],
  ['get process', ['appType'], ['processInstId']],
  ['create process', ['appType', 'formUuid'], ['processCode', 'expectFormName', 'expectFormType'], [payload]],
  ['update process', ['appType'], ['processInstId', 'formUuid', 'expectFormName', 'expectFormType'], [payload]],
  ['query operation-records', ['appType'], ['processInstId']],
  ['query process-tasks', ['appType'], ['processInstId']],
  ['transfer task', ['appType'], ['processInstId', 'formUuid', 'toUserId', 'expectFormName', 'expectFormType']],
  ['execute task', ['appType'], ['taskId', 'processInstId', 'formUuid', 'expectFormName', 'expectFormType', 'outResult', 'remark']],
  ['query tasks', ['appType'], ['type']],
];

const DATA_COMMAND_PATHS = Object.freeze(DATA_INVOCATIONS.map(([path]) => path));

function dataParameters(args) {
  const invocations = DATA_INVOCATIONS.map(([name, names, required, constraints = []]) => {
    const usages = DATA_COMMAND_USAGES.filter(usage => usage.startsWith(`openyida data ${name} `));
    const flags = new Set(usages.flatMap(usage => usage.match(/--[a-z][a-z0-9-]*/g) || []));
    const extras = name === 'query tasks'
      ? ['json', 'taskFinishFrom', 'taskFinishTo', 'carbonCreateFrom', 'carbonCreateTo']
      : ['query form', 'query process'].includes(name)
        ? ['json', 'originatorId', 'createFrom', 'createTo', 'modifiedFrom', 'modifiedTo', 'idsOnly'] : ['json'];
    const options = args.filter(arg => arg.source === 'option' && !names.includes(arg.name)
      && (required.includes(arg.name) || extras.includes(arg.name) || arg.builder_options.some(flag => flags.has(flag))))
      .map(arg => ({ ...arg, required: required.includes(arg.name),
        ...(arg.name === 'expectFormType' && required.includes(arg.name)
          ? { enum: [name.endsWith(' form') || name === 'update subform' ? 'receipt' : 'process'] } : {}) }));
    return { path: name.split(' '), args: [...names.map((key, i) => positional(key, i)), ...options], constraints };
  });
  return {
    args: [positional('action', 0, { enum: [...new Set(DATA_COMMAND_PATHS.map(path => path.split(' ')[0]))] }),
      positional('resource', 1, { enum: [...new Set(DATA_COMMAND_PATHS.map(path => path.split(' ')[1]))] }),
      positional('appType', 2), ...args],
    invocations,
  };
}

const I18N_OPTIONS = [
  option('default', 'string', ['--default', '--default-language']),
  option('languages', 'string', ['--languages', '--language-list']),
  option('enable', 'string', '--enable'), option('disable', 'string', '--disable'),
  option('extend', 'boolean', '--extend'), option('keyword', 'string', '--keyword'),
  option('page', 'integer', '--page', { default: 1 }), option('size', 'integer', '--size', { default: 20 }),
  option('formUuid', 'string', ['--form-uuid', '--formUuid']),
  option('targetType', 'string', ['--target-type', '--targetType']),
  option('bind', 'string', '--bind'), option('keys', 'string', ['--keys', '--i18n-keys', '--i18nKeyList']),
  option('catalog2', 'string', '--catalog2'), option('file', 'file', '--file'),
  option('catalog3', 'string', '--catalog3'), option('languageTag', 'string', '--language-tag'),
  option('out', 'file', '--out'), option('legacy', 'boolean', '--legacy'), option('wait', 'boolean', '--wait'),
  option('resources', 'string', '--resources'), option('writeLocale', 'string', '--write-locale'),
  option('timeout', 'number', '--timeout'), option('interval', 'number', '--interval'),
  option('confirm', 'boolean', '--confirm'), option('text', 'string', '--text'),
  option('source', 'string', ['--source', '--source-language'], { default: 'zh_CN' }),
  option('targets', 'string', ['--targets', '--target-language-list']),
  option('textFormat', 'string', ['--text-format', '--textFormat', '--format']),
  { name: 'localeText', type: 'string', source: 'option', repeatable: true,
    builder_options: ['--zh-CN', '--en-US', '--ja-JP', '--zh-HK', '--ko-KR', '--fr-FR', '--de-DE', '--es-ES', '--pt-BR', '--ar-SA', '--hi-IN', '--vi-VN', '--zh', '--cn', '--en', '--ja', '--jp'],
    builder_option_pattern: '^--(?:[a-z]{2,3}(?:[-_][a-z0-9]{2,3})?|ext[-_][a-z0-9]+)$' },
  json,
];

function i18nParameters() {
  const rows = [
    ['overview', [], [], [], ['check']],
    ['config get', [], [], []],
    ['config set', [], [], ['default', 'languages', 'enable', 'disable']],
    ['languages', [], [], ['extend']],
    ['list', [], [], ['keyword', 'page', 'size', 'formUuid', 'targetType', 'languageTag', 'textFormat', 'catalog2', 'catalog3']],
    ['get', ['i18nKey'], [], []],
    ['upsert', ['i18nKey'], [], ['localeText', 'bind', 'formUuid', 'targetType', 'catalog2', 'textFormat'], ['set']],
    ['batch-upsert', [], ['file'], []],
    ['bind', [], ['keys'], ['bind', 'formUuid', 'targetType', 'catalog2']],
    ['delete', ['i18nKey'], ['confirm'], [], ['remove']],
    ['translate', [], ['text', 'targets'], ['source', 'textFormat']],
    ['translate-all', [], ['targets', 'confirm'], ['wait', 'timeout', 'interval']],
    ['status', [], [], ['targets', 'wait', 'timeout', 'interval']],
    ['scan', [], [], ['formUuid', 'legacy', 'out', 'resources', 'writeLocale']],
    ['source-scan', [], ['source', 'out'], []],
    ['source-apply', [], ['file', 'confirm'], ['out']],
    ['apply', [], ['file', 'confirm'], []],
    ['migrate', [], ['file', 'confirm'], []],
    ['upgrade', [], ['confirm'], []],
  ];
  const invocations = rows.map(([path, names, required, optional, aliases]) => ({
    path: path.split(' '), ...(aliases ? { aliases: aliases.map(alias => alias.split(' ')) } : {}),
    args: [app, ...names.map((name, i) => positional(name, i + 1)),
      ...I18N_OPTIONS.filter(arg => [...required, ...optional, 'json'].includes(arg.name))
        .map(arg => ({ ...arg, required: required.includes(arg.name) }))],
    constraints: path === 'upsert' ? [{ kind: 'at_least_one', args: ['localeText'], required: true }]
      : path === 'bind' ? [{ kind: 'at_least_one', args: ['bind', 'formUuid', 'targetForm'], required: true }] : [],
  }));
  // Existing aliases: `config APP` reads config, and bind accepts a positional target.
  invocations.push({ path: ['config'], args: [{ ...app, pattern: '^APP_' }, json], alias_of: ['config', 'get'] });
  invocations.find(item => item.path[0] === 'bind').args.splice(1, 0, positional('targetForm', 1, { required: false }));
  return { args: [positional('subcommand', 0), ...I18N_OPTIONS], invocations, usageVariants: I18N_COMMAND_USAGES };
}

const OPEN_OPTIONS = [json, option('open', 'boolean', '--open'), option('noOpen', 'boolean', '--no-open')];
const SIMPLE_PARAMETERS = {
  import: { usage: 'import <file> [name] --theme-mode modern|legacy [--json]',
    args: [positional('file', 0, { type: 'file' }), positional('name', 1, { required: false }),
      option('theme-mode', 'string', '--theme-mode', { required: true, choices: ['modern', 'legacy'],
        description: 'Explicit user choice: use modern for an upgrade, or retain the verified source mode. No default.' }), json] },
  'create-report': { usage: 'create-report <appType> "<name>" <configJsonOrFile> [--check] [--json] [--open|--no-open]',
    args: [app, positional('name', 1), positional('configJsonOrFile', 2), option('check', 'boolean', '--check'), ...OPEN_OPTIONS] },
  'append-chart': { usage: 'append-chart <appType> <reportId> <chartsJsonOrFile> [--json] [--open|--no-open]',
    args: [app, report, positional('chartsJsonOrFile', 2), ...OPEN_OPTIONS] },
  'report.inspect': { usage: 'report inspect <appType> <reportId> [--json]', args: [app, report, json] },
  'report.edit': { usage: 'report edit <appType> <reportId> --file <changes.json> [--dry-run] [--confirm-remove <cid,cid>] [--json]',
    args: [app, report, option('file', 'file', '--file', { required: true }),
      option('dryRun', 'boolean', '--dry-run'), option('confirmRemove', 'string', '--confirm-remove'), json] },
  'report.configure': { args: [app, report, positional('cid', 2),
    option('hideZeroValues', 'string', '--hide-zero-values', { required: true, enum: ['true', 'false'] }),
    option('hideZeroCategories', 'string', '--hide-zero-categories', { enum: ['true', 'false'] }),
    option('hideZeroLegends', 'string', '--hide-zero-legends', { enum: ['true', 'false'] }),
    option('dryRun', 'boolean', '--dry-run'), json] },
  'verify-short-url': { usage: 'verify-short-url <appType> <formUuid> </o/path|/s/path>', args: [app, form, positional('url', 2)] },
  'save-share-config': { usage: 'save-share-config <appType> <formUuid> </o/path|/s/path> <y|n> [openAuth]',
    args: [app, form, positional('url', 2), positional('isOpen', 3, { enum: ['y', 'n'] }),
      positional('openAuth', 4, { required: false, enum: ['y', 'n'] })] },
  'get-page-config': { args: [app, form] },
  'get-schema': { usage: 'get-schema <appType> (<formUuid>|--all) [--compact] [--resolve-fields <labelsOrIds>] [--summary-json|--field-map-json|--analysis-json] [--canvas-source-dir <dir>] [--output-dir <dir>] [--keyword <text>] [--concurrency N] [--retries N] [--json] | get-schema <appType> --resolve-forms <requestsJson> [--concurrency N] [--retries N]',
    args: [app, { ...form, required: false }, option('all', 'boolean', '--all'),
      option('compact', 'boolean', '--compact'), option('resolveFields', 'string', '--resolve-fields'),
      option('resolveForms', 'string', '--resolve-forms'),
      option('field', 'string', '--field'), option('summaryJson', 'boolean', ['--summary-json', '--field-map-json']),
      option('analysisJson', 'boolean', '--analysis-json'), option('canvasSourceDir', 'file', '--canvas-source-dir'),
      option('outputDir', 'file', '--output-dir'), option('keyword', 'string', '--keyword'),
      option('concurrency', 'integer', ['--concurrency', '--parallel'], { default: 3, min: 1, max: 10 }),
      option('retries', 'integer', ['--retries', '--retry'], { default: 1, min: 0, max: 5 }), json],
    constraints: [{ kind: 'at_least_one', args: ['formUuid', 'all', 'resolveForms'], required: true }] },
};

function getCommandParameters(id, args) {
  if (id === 'code-workspace') {return require('../code-workspace/cli-contract').getWorkspaceParameters();}
  if (id === 'app-version') {return appVersionParameters();}
  if (id === 'data') {return dataParameters(args);}
  if (id === 'i18n') {return i18nParameters();}
  if (id === 'ask') {return require('../ask/contract').parameters;}
  if (id === 'monitor') {return require('../monitor/monitor').parameters;}
  return SIMPLE_PARAMETERS[id] || {};
}

const PARAMETER_CONTRACT_IDS = Object.freeze(['app-version', 'data', 'i18n', 'code-workspace', 'ask', 'monitor', ...Object.keys(SIMPLE_PARAMETERS)]);

module.exports = { APP_VERSION_COMMAND_USAGES, appVersionParameters, DATA_COMMAND_USAGES, I18N_COMMAND_USAGES, getCommandParameters, DATA_COMMAND_PATHS, PARAMETER_CONTRACT_IDS };
