'use strict';

// Shared syntax for CLI help, the command manifest and generated README tables.
const DATA_COMMAND_USAGES = Object.freeze([
  "openyida data query form <appType> <formUuid> [--page N] [--size N] [--all] [--max-pages N] [--search-json JSON|--search-file .cache/openyida/search.json] [--dynamic-order '{\"fieldId\":\"+\"}'] [--resolve-aliases] [--inst-id ID] [--no-hydrate-subforms]",
  'openyida data get form <appType> --inst-id <formInstId> [--form-uuid <formUuid>] [--no-hydrate-subforms]',
  'openyida data create form <appType> <formUuid> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type receipt [--dept-id ID] [--resolve-aliases] [--verify-write]',
  'openyida data seed form <appType> <formUuid> --expect-form-name <name> --records-file <JSON-array-file> [--timezone +08:00] [--resolve-aliases] [--check] [--json]',
  'openyida data seed process <appType> <formUuid> --process-code <code> --expect-form-name <name> --records-file <JSON-array-file> [--timezone +08:00] [--resolve-aliases] [--check] [--json]',
  'openyida data update form <appType> --inst-id <formInstId> --form-uuid <formUuid> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type receipt [--use-latest-version y] [--resolve-aliases] [--verify-write]',
  'openyida data delete form <appType> <formUuid> --inst-id <formInstId> --expect-form-name <name> --expect-form-type receipt --confirm [--json]',
  'openyida data query subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId|alias> [--page N] [--size N] [--resolve-aliases]',
  'openyida data query process <appType> <formUuid> [--page N] [--size N] [--search-json JSON|--search-file .cache/openyida/search.json] [--resolve-aliases] [--task-id ID] [--instance-status STATUS] [--approved-result RESULT]',
  'openyida data query process <appType> <formUuid> --current-approver <userId> [--count] [--size 100] [--max-pages 1000] [--search-json JSON|--search-file PATH] [--resolve-aliases]',
  'openyida data get process <appType> --process-inst-id <processInstanceId>',
  'openyida data create process <appType> <formUuid> --process-code <processCode> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type process [--dept-id ID] [--resolve-aliases]',
  'openyida data update process <appType> --process-inst-id <processInstanceId> --form-uuid <formUuid> (--data-json <JSON>|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type process [--resolve-aliases]',
  'openyida data query operation-records <appType> --process-inst-id <processInstanceId>',
  'openyida data query process-tasks <appType> --process-inst-id <processInstanceId> [--json]',
  'openyida data transfer task <appType> --process-inst-id <processInstanceId> --form-uuid <formUuid> --to-user-id <userId> --expect-form-name <name> --expect-form-type process [--remark <text>] [--task-id <taskId>] [--json]',
  'openyida data execute task <appType> --task-id <taskId> --process-inst-id <processInstanceId> --form-uuid <formUuid> --expect-form-name <name> --expect-form-type process --out-result <AGREE|DISAGREE> --remark <text> [--data-json JSON|--data-file .cache/openyida/data.json] [--resolve-aliases] [--no-execute-expressions y]',
  'openyida data query tasks <appType> --type <todo|created|done|submitted|cc> [--transport app-v1|app-query] [--page N] [--size N] [--keyword TEXT] [--normalized] [--process-codes JSON] [--instance-status STATUS]',
  'openyida data query tasks <appType> --type todo --transport app-query [--originators JSON] [--instance-create-from MS] [--instance-create-to MS] [--task-create-from MS] [--task-create-to MS]',
]);

const I18N_COMMAND_USAGES = Object.freeze([
  'openyida i18n overview <appType>',
  'openyida i18n config get <appType>',
  'openyida i18n config set <appType> --default <locale> --languages <locale1,locale2>',
  'openyida i18n languages <appType> [--extend]',
  'openyida i18n list <appType> [--keyword <text>] [--page N] [--size N] [--form-uuid <formUuid>] [--target-type page|flow|views|other|ALL]',
  'openyida i18n get <appType> <i18nKey>',
  'openyida i18n upsert <appType> <i18nKey> --<locale> <text> [--<locale> <text>] [--bind <formUuid>] [--target-type page]',
  'openyida i18n batch-upsert <appType> --file <items.json>',
  'openyida i18n bind <appType> --bind <formUuid> --keys <key1,key2> [--target-type page]',
  'openyida i18n delete <appType> <i18nKey> --confirm',
  'openyida i18n translate <appType> --text <text> --targets <locale1,locale2> [--source <locale>]',
  'openyida i18n translate-all <appType> --targets <locale1,locale2> --confirm',
  'openyida i18n upgrade <appType> --confirm',
]);

module.exports = { DATA_COMMAND_USAGES, I18N_COMMAND_USAGES };
