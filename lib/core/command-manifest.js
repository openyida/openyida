'use strict';

const { getMaterialSourcingGuidance } = require('../asset/ai-image');
const { validateManagedPolicy, managedPolicySchema } = require('./managed-policy');
const { getVisualDecisionPolicy } = require('../design-plan/visual-policy');
const { confirmationPolicy } = require('../design-plan/confirmation');
const { getPageNavigationContract } = require('../design-plan/navigation-policy');
const { ENTRY_MODES } = require('../design-plan/entry-navigation');
const { DIVIDER_TYPES, DEFAULT_DIVIDER_TYPE } = require('../app/form-field-validator');
const { FORMULA_COMMANDS } = require('../formula/cli-contract');
const { askCommand, manifestReadActions: askReadActions, manifestMutatingActions: askMutatingActions, manifestConfirmedActions: askConfirmedActions } = require('../ask/contract');
const { monitorCommand, readActions: monitorReadActions, mutatingActions: monitorMutatingActions } = require('../monitor/monitor');
const { printTemplateCommand, printTemplateEffects, printTemplatePermission } = require('../print-template/contract');
const { buildLinkPresentationCompletionGate } = require('../app/application-entry-urls');
const { DATA_COMMAND_USAGES, I18N_COMMAND_USAGES, getCommandParameters } = require('./command-usages');

const CODEX_WINDOWS_LOGIN_STORAGE_NOTE = 'Windows Codex personal OAuth login (login/auth login) requires persistence and readback of the exact saved profile. auth_persistence_failed or auth_store_access_denied returns can_auto_use=false and a nonzero login exit code. Storage access denial is also reported by auth snapshots; stop repeated OAuth and run doctor --auth --json before repairing storage. Hosted credentials, environment injection, task grants and explicit persist:false retain their existing contracts.';

/** 应用交付只约定入口内容；展示方式由宿主负责。 */
function buildEntryDeliveryPolicy() {
  return {
    delivery_unit: 'application_entries',
    presentation: 'host_managed',
    entry_delivery: {
      max_count: 3,
      deduplicate_by: 'verified_url',
      order: ['frontend', 'management', 'admin'],
      by_scope: {
        'service-management': ['frontend', 'management', 'admin'],
        'frontend-only': ['frontend', 'admin'],
        'backend-only': ['management', 'admin'],
        unified: ['management', 'admin'],
      },
      explicit_user_exclusions: 'take_precedence',
      resource_only: 'current_resource_only',
      missing_entry: 'report_incomplete_without_guessing',
    },
  };
}


const SIDE_EFFECT_BASES = Object.freeze({
  local_read: Object.freeze({
    kind: 'local_read',
    mutates_yida: false,
    mutates_local: false,
  }),
  local_write: Object.freeze({
    kind: 'local_write',
    mutates_yida: false,
    mutates_local: true,
  }),
  remote_read: Object.freeze({
    kind: 'remote_read',
    mutates_yida: false,
    mutates_local: false,
  }),
  remote_write: Object.freeze({
    kind: 'remote_write',
    mutates_yida: true,
    mutates_local: false,
  }),
  mixed: Object.freeze({
    kind: 'mixed',
    mutates_yida: true,
    mutates_local: true,
    action_dependent: true,
    note: 'Action-dependent command: inspect read_actions and mutating_actions for the selected subcommand/options before deciding whether it is safe to run.',
  }),
});

const SIDE_EFFECT_SCHEMA = Object.freeze({
  version: 1,
  fields: {
    kind: 'One of local_read, local_write, remote_read, remote_write, mixed.',
    mutates_yida: 'Whether at least one action for this command can mutate remote Yida resources.',
    mutates_local: 'Whether at least one action for this command can mutate local files, config, cache, services, or auth state.',
    read_actions: 'For mixed commands, subcommands/options that are read-only.',
    mutating_actions: 'For mixed commands, subcommands/options that mutate local or remote state.',
    action_dependent: 'True for mixed commands; callers must inspect the selected action instead of trusting kind alone.',
  },
  kinds: {
    local_read: 'Reads local state or validates local files without mutation.',
    local_write: 'Writes local files, config, cache, auth state, or starts local-only setup.',
    remote_read: 'Reads remote Yida/DingTalk state without mutation.',
    remote_write: 'Mutates remote Yida/DingTalk resources.',
    mixed: 'Action-dependent command. Inspect mutates_yida, mutates_local, read_actions, and mutating_actions for the selected subcommand/options; unknown actions should be treated as mutating.',
  },
});

const PERMISSION_SCHEMA = Object.freeze({
  version: 1,
  fields: {
    mode: 'Default agent execution decision: allow, ask, or deny. Action-dependent commands must be checked against ask_actions before using the default.',
    effect: 'Primary effect category: read, write, external, destructive, or unknown.',
    reason: 'Human-readable rationale for the permission decision.',
    action_dependent: 'True when the top-level command contains both read-only and mutating actions.',
    read_actions: 'For action-dependent commands, subcommands/options that can be treated as allow/read.',
    preauthorized_actions: 'For action-dependent commands, mutating subcommands/options that are explicitly pre-authorized by policy.',
    ask_actions: 'For action-dependent commands, subcommands/options that should require confirmation.',
    preauthorized_patterns: 'Structured argument matchers that are explicitly pre-authorized by policy.',
    ask_patterns: 'Structured argument matchers that require confirmation.',
    unknown_action_mode: 'Decision for unrecognized actions under action-dependent commands. Use ask unless a caller has a more specific local proof.',
  },
  modes: {
    allow: 'Allowed by the current OpenYida agent policy without an extra OpenYida-specific confirmation.',
    ask: 'Requires user confirmation before agent execution; required for destructive operations and explicit-confirmation workflows such as legacy app theme upgrades.',
    deny: 'Should not be auto-executed by an agent.',
  },
  effects: {
    read: 'Reads, validates, inspects, or diagnoses without known mutation.',
    write: 'Creates, updates, publishes, imports, uploads, or writes local/remote state.',
    external: 'Touches identity, browser login, local servers, package updates, or third-party execution.',
    destructive: 'Deletes or removes existing state.',
    unknown: 'Action-dependent; callers should inspect read_actions, preauthorized_actions, ask_actions, and unknown_action_mode before using the default mode.',
  },
});

const FORBIDDEN_ALIAS_SCHEMA = Object.freeze({
  version: 1,
  fields: {
    pattern: 'Human-readable forbidden argv pattern. Match against arguments after openyida/yida.',
    matcher: 'Structured matcher for agents that need deterministic deny decisions.',
    suggested_command_id: 'Canonical command id to run instead.',
    suggested_usage: 'Concrete canonical OpenYida usage to show or execute after parameter correction.',
    alternative_command_ids: 'Optional extra command ids when the alias is ambiguous.',
    alternative_usages: 'Optional concrete usages for alternative command ids.',
    message_key: 'i18n key for the explanation suitable for a CLI hint or agent denial reason.',
    message_args: 'Arguments for message_key interpolation.',
    message: 'Localized explanation generated from message_key when a translator is available.',
  },
  matcher_types: {
    argv_prefix: 'Deny when the invocation argv begins with matcher.tokens.',
    command_has_option: 'Deny when matcher.command is the command root and matcher.option appears anywhere in argv.',
  },
  agent_policy: 'Deny forbidden aliases before asking the user; return suggested_command_id and suggested_usage as the repair hint.',
});

function sideEffect(kind, overrides = {}) {
  if (!SIDE_EFFECT_BASES[kind]) {
    throw new Error('Unknown side effect kind: ' + kind);
  }
  const effect = {
    ...SIDE_EFFECT_BASES[kind],
    ...overrides,
  };
  if (effect.kind === 'mixed') {
    if (!Array.isArray(effect.read_actions)) {
      effect.read_actions = [];
    }
    if (!Array.isArray(effect.mutating_actions)) {
      effect.mutating_actions = [];
    }
  }
  return effect;
}

function sideEffectEntries(ids, effect) {
  return ids.map(id => [id, effect]);
}

function permission(mode, effect, overrides = {}) {
  return {
    mode,
    effect,
    ...overrides,
  };
}

function permissionEntries(ids, metadata) {
  return ids.map(id => [id, metadata]);
}

function actionDependentPermission(options = {}) {
  return permission('allow', 'unknown', {
    reason: ACTION_DEPENDENT_REASON,
    preauthorized_actions: options.preauthorized_actions || [],
    preauthorized_patterns: options.preauthorized_patterns || [],
    ask_actions: options.ask_actions || [],
    ask_patterns: options.ask_patterns || [],
    unknown_action_mode: 'ask',
  });
}

function cloneSideEffect(effect) {
  const cloned = { ...effect };
  if (Array.isArray(effect.read_actions)) {
    cloned.read_actions = [...effect.read_actions];
  }
  if (Array.isArray(effect.mutating_actions)) {
    cloned.mutating_actions = [...effect.mutating_actions];
  }
  return cloned;
}

function cloneSideEffectSchema() {
  return JSON.parse(JSON.stringify(SIDE_EFFECT_SCHEMA));
}

function clonePermissionSchema() {
  return JSON.parse(JSON.stringify(PERMISSION_SCHEMA));
}

function cloneForbiddenAliasSchema() {
  return JSON.parse(JSON.stringify(FORBIDDEN_ALIAS_SCHEMA));
}

function cloneMatcher(matcher) {
  if (!matcher || typeof matcher !== 'object') {
    return matcher;
  }
  const cloned = { ...matcher };
  if (Array.isArray(matcher.tokens)) {
    cloned.tokens = [...matcher.tokens];
  }
  return cloned;
}

function cloneForbiddenAlias(entry) {
  const cloned = {
    ...entry,
    matcher: cloneMatcher(entry.matcher),
  };
  if (Array.isArray(entry.alternative_command_ids)) {
    cloned.alternative_command_ids = [...entry.alternative_command_ids];
  }
  if (Array.isArray(entry.alternative_usages)) {
    cloned.alternative_usages = [...entry.alternative_usages];
  }
  if (Array.isArray(entry.message_args)) {
    cloned.message_args = [...entry.message_args];
  }
  return cloned;
}

function localizeForbiddenAlias(entry, translate) {
  const localized = cloneForbiddenAlias(entry);
  if (localized.message_key) {
    localized.message = translate(localized.message_key, ...(localized.message_args || []));
  }
  return localized;
}

function normalizePermission(metadata, sideEffectMetadata) {
  const normalized = { ...metadata };
  if (sideEffectMetadata && sideEffectMetadata.kind === 'mixed') {
    if (normalized.action_dependent === undefined) {
      normalized.action_dependent = true;
    }
    if (!Array.isArray(normalized.read_actions)) {
      normalized.read_actions = Array.isArray(sideEffectMetadata.read_actions)
        ? [...sideEffectMetadata.read_actions]
        : [];
    }
  }
  return normalized;
}

function clonePermission(metadata) {
  const cloned = { ...metadata };
  if (Array.isArray(metadata.read_actions)) {
    cloned.read_actions = [...metadata.read_actions];
  }
  if (Array.isArray(metadata.preauthorized_actions)) {
    cloned.preauthorized_actions = [...metadata.preauthorized_actions];
  }
  if (Array.isArray(metadata.preauthorized_patterns)) {
    cloned.preauthorized_patterns = metadata.preauthorized_patterns.map(pattern => ({ ...pattern }));
  }
  if (Array.isArray(metadata.ask_actions)) {
    cloned.ask_actions = [...metadata.ask_actions];
  }
  if (Array.isArray(metadata.ask_patterns)) {
    cloned.ask_patterns = metadata.ask_patterns.map(pattern => ({ ...pattern }));
  }
  return cloned;
}

function cloneJsonMetadata(value, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }
  return JSON.parse(JSON.stringify(value));
}

function listCommandSideEffectIds() {
  return [...COMMAND_SIDE_EFFECTS.keys()].sort();
}

function listCommandPermissionIds() {
  return [...COMMAND_PERMISSIONS.keys()].sort();
}

function normalizeInvocationArgv(argv = []) {
  const normalized = (Array.isArray(argv) ? argv : [])
    .map(value => String(value || '').trim())
    .filter(Boolean);
  if (normalized[0] === 'openyida' || normalized[0] === 'yida') {
    return normalized.slice(1);
  }
  return normalized;
}

function matcherMatchesArgv(argv, matcher) {
  const normalized = normalizeInvocationArgv(argv);
  if (!matcher || typeof matcher !== 'object' || normalized.length === 0) {
    return false;
  }

  if (matcher.type === 'argv_prefix') {
    const tokens = Array.isArray(matcher.tokens) ? matcher.tokens : [];
    return tokens.length > 0 && tokens.every((token, index) => normalized[index] === token);
  }

  if (matcher.type === 'command_has_option') {
    return normalized[0] === matcher.command && normalized.includes(matcher.option);
  }

  return false;
}

function findForbiddenAliasSuggestion(argv = []) {
  const match = FORBIDDEN_ALIASES.find(entry => matcherMatchesArgv(argv, entry.matcher));
  return match ? cloneForbiddenAlias(match) : null;
}

function levenshteinDistance(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) {
    dp[i][0] = i;
  }
  for (let j = 0; j <= b.length; j++) {
    dp[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

function findNearestCommandSuggestion(argv = []) {
  const normalized = normalizeInvocationArgv(argv);
  const root = normalized[0];
  if (!root) {
    return null;
  }

  const candidates = new Map();
  for (const entry of flattenCommandManifest()) {
    if (!entry.hidden && entry.path && entry.path[0] && !candidates.has(entry.path[0])) {
      candidates.set(entry.path[0], entry);
    }
    for (const alias of entry.aliases || []) {
      const aliasRoot = String(alias || '').trim().split(/\s+/)[0];
      if (aliasRoot && !candidates.has(aliasRoot)) {
        candidates.set(aliasRoot, entry);
      }
    }
  }

  if (candidates.has(root)) {
    return null;
  }

  let best = null;
  for (const [candidate, entry] of candidates) {
    const distance = levenshteinDistance(root, candidate);
    if (!best || distance < best.distance) {
      best = { candidate, entry, distance };
    }
  }

  const threshold = Math.max(2, Math.floor(root.length / 3));
  if (!best || best.distance > threshold) {
    return null;
  }

  return {
    id: `nearest.${root}`,
    pattern: root,
    matcher: { type: 'argv_prefix', tokens: [root] },
    suggested_command_id: best.entry.id,
    suggested_usage: `openyida ${best.entry.usage}`,
    message_key: 'cli.nearest_command_suggestion',
    message_args: [root, best.candidate],
  };
}

function findCommandSuggestion(argv = []) {
  return findForbiddenAliasSuggestion(argv) || findNearestCommandSuggestion(argv);
}

const COMMAND_SIDE_EFFECTS = new Map([
  ['code-workspace', sideEffect('mixed', { mutates_yida: true, mutates_local: true,
    read_actions: ['capabilities', 'limits', 'current', 'modules', 'prepare-status', 'check', 'guide', 'lint', 'doctor', 'status', 'verify', 'confirm-preview', 'diff', 'resolve-selection'], mutating_actions: ['init', 'build', 'preview', 'app-preview', 'save-preview', 'publish-application', 'prepare', 'module-source', 'pull', 'migrate', 'migrate-bind', 'bind', 'start-test', 'push', 'register', 'sync-test', 'save-test', 'save-test-draft', 'publish', 'publish-tested', 'restore', 'sync'] })],
  ...sideEffectEntries(['analysis.capabilities', 'analysis.sources', 'analysis.fields', 'analysis.validate',
    'analysis.query', 'analysis.start', 'analysis.poll'], sideEffect('remote_read')),
  ['analysis.export', sideEffect('local_write', { note: 'Reads permission-checked aggregate CSV and creates one exclusive local file.' })],
  ['connector.connection', sideEffect('mixed', { mutates_yida: true, mutates_local: false,
    read_actions: ['detail'], mutating_actions: ['update'] })],
  ['formula.functions', sideEffect('remote_read', { mutates_local: true })],
  ['get-schema', sideEffect('remote_read', { mutates_local: true })],
  ['formula.types', sideEffect('remote_read')],
  ['formula.inspect', sideEffect('remote_read')],
  ['formula.test', sideEffect('remote_read')],

  ['integration.recover', sideEffect('mixed', { mutates_yida: true, mutates_local: true,
    read_actions: ['--dry-run'], mutating_actions: ['--apply'] })],
  ['integration.copy', sideEffect('remote_write')],
  ['create-report', sideEffect('mixed', { read_actions: ['--check'], mutating_actions: ['default'] })],
  ['process.action', sideEffect('mixed', { mutates_local: true, mutates_yida: true,
    read_actions: ['--dry-run', '--verify', '--verify-return'], mutating_actions: ['--apply'] })],
  ['process.edit', sideEffect('mixed', { read_actions: ['--dry-run'], mutating_actions: ['--save', '--publish'] })],
  ['process.change-approver', sideEffect('mixed', { read_actions: ['--dry-run'], mutating_actions: ['--save', '--publish'] })],
  ['integration.rename', sideEffect('remote_write')],
  ['integration.delete', sideEffect('remote_write')],
  ['integration.monitor', sideEffect('mixed', { read_actions: ['default', '--dry-run'], mutating_actions: ['--file'] })],
  ['permission-manage', sideEffect('mixed', { read_actions: ['--dry-run'], mutating_actions: ['copy', 'rename', 'delete'] })],
  ['matrix', sideEffect('mixed', { read_actions: ['list', 'detail', 'references', 'rows', '--dry-run'], mutating_actions: ['create', 'update', 'delete', 'upsert-rows', 'delete-rows'] })],
  ['data-manage-style.guide', sideEffect('local_read')],
  ['data-manage-style.list', sideEffect('local_read')],
  ['data-manage-style.generate', sideEffect('local_write')],
  ['app-theme.runtime', sideEffect('remote_read')],
  ['app-theme.snapshot', sideEffect('remote_read', { mutates_local: true })],
  ['app-theme.restore', sideEffect('mixed', { read_actions: ['--check', 'default'], mutating_actions: ['--confirm'] })],
  ['upgrade-app-theme', sideEffect('mixed', { mutates_yida: true, mutates_local: true,
    read_actions: ['--prepare'], mutating_actions: ['--confirm'] })],
  ['form-layout-upgrade', sideEffect('mixed', { mutates_yida: true, mutates_local: true,
    read_actions: ['prepare'], mutating_actions: ['apply'] })],
  ['create-form.batch', sideEffect('remote_write', { mutates_local: true })],
  ...sideEffectEntries([
    'agent-capabilities',
    'check-design',
    'check-page',
    'commands',
    'create-form.icons',
    'create-form.validate-fields',
    'dingtalk-link',
    'design-plan.catalog',
    'formula.evaluate',
    'formula.check',
    'formula.contracts',
    'integration.diagnose',
    'portal.catalog',
  ], sideEffect('local_read')),
  ...sideEffectEntries(['create-form.draft', 'process.draft'], sideEffect('local_write', {
    note: 'Transforms a local canvas draft offline. Only --output (or the designer draft file in designer draft mode) is written; no Yida resource is read or modified.',
  })),

  ...sideEffectEntries([
    'build-page',
    'cdn-config',
    'compile',
    'connector.gen-template',
    'connector.parse-api',
    'copy',
    'design-plan.init',
    'design-plan.materialize',
    'design-plan.preview',
    'design-plan.patch',
    'export',
    'export-conversation',
    'login',
    'login-qwenwork',
    'logout',
    'sample',
    'update',
  ], sideEffect('local_write')),

  ...sideEffectEntries([
    'app-list',
    'app-settings',
    'app-entry.get',
    'connector.detail',
    'connector.list',
    'connector.list-actions',
    'connector.list-connections',
    'check-prd-completeness',
    'get-form-config',
    'get-page-config',
    'get-permission',
    'integration.ai-options',
    'permission-verify',
    'integration.check',
    'integration.detail-log',
    'integration.verify',
    'integration.list',
    'list-forms',
    'process.preview',
    'process.fields',
    'read-dingtalk-tingji',
    'portal.inspect',
    'datav.templates',
    'datav.inspect',
    'datav.components',
    'datav.config',
    'datav.data',
    'report.inspect',
    'report.datasets',
    'report.fields',
    'verify-short-url',
  ], sideEffect('remote_read')),

  ['chart-colors', sideEffect('mixed', { mutates_yida: false, mutates_local: true,
    read_actions: ['<appType>'], mutating_actions: ['<appType> --output <file>'],
    note: 'Authenticated stateless color generation; optional exclusive local JSON output. Never saves a theme or card.' })],
  ['read-dingtalk-doc', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['<docUrl>', '<docUrl> --json'],
    mutating_actions: ['<docUrl> --output <file>', '<docUrl> -o <file>'],
  })],

  ['portal.configure', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['--dry-run'],
    mutating_actions: ['apply configuration'],
  })],

  ['report.edit', sideEffect('mixed', {
    mutates_yida: true, mutates_local: false, read_actions: ['--dry-run'], mutating_actions: ['apply edits', '--confirm-remove'],
  })],
  ['report.configure', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['--dry-run'],
    mutating_actions: ['apply configuration'],
  })],

  ['asset', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['status', 'sources', 'resolve --offline'],
    mutating_actions: ['resolve', 'resolve --manifest', 'resolve --upload-assets'],
  })],

  ...sideEffectEntries([
    'add-validation',
    'app-offline',
    'app-online',
    'append-chart',
    'cdn-refresh',
    'cdn-upload',
    'configure-process',
    'connector.add-action',
    'connector.update-action',
    'connector.create',
    'connector.create-connection',
    'connector.delete',
    'connector.delete-action',
    'connector.smart-create',
    'connector.test',
    'create-app',
    'create-form.add-option',
    'create-form.bind-datasource',
    'create-form.create',
    'create-form.patch',
    'create-form.resume',
    'create-form.rule',
    'create-form.update',
    'create-form.validation',
    'create-page',
    'create-portal',
    'datav.create',
    'datav.copy',
    'datav.rename',
    'datav.publish',
    'datav.configure-data',
    'create-process',
    'externalize-form',
    'import',
    'integration.create',
    'integration.disable',
    'integration.enable',
    'publish',
    'save-permission',
    'save-share-config',
    'update-app',
    'app-entry.set',
    'update-form-config',
  ], sideEffect('remote_write')),

  ['app-version', sideEffect('mixed', {
    read_actions: ['list'],
    mutating_actions: ['create', 'rollback', 'publish'],
  })],

  ['ai', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['text', 'image --image-url'],
    mutating_actions: ['image --file'],
  })],
  ['ai-form-setting', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['get', 'fields', 'models'],
    mutating_actions: ['enable', 'disable', 'save'],
  })],
  ['agent-center', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['list', 'range', 'search-user'],
    mutating_actions: ['create', 'update', 'cancel'],
  })],
  ['agent', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['doctor', 'status', 'logs'],
    mutating_actions: ['connect', 'run', 'disconnect', 'logout', 'diagnose', 'ask-human'],
    note: 'Explicit local-agent control. Remote runs use only the current task grant and never read a personal OpenYida profile.',
  })],
  ['form-detail', sideEffect('mixed', {
    mutates_yida: true, mutates_local: true,
    read_actions: ['inspect', 'verify'],
    mutating_actions: ['layout', 'relations', 'publish', 'enable', 'disable'],
  })],
  ['custom-button', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['list', 'inspect', 'options'],
    mutating_actions: ['create', 'update', 'delete'],
  })],
  ['form-message', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['list', 'inspect', 'options'],
    mutating_actions: ['create', 'update', 'delete'],
  })],
  ['cool-card', sideEffect('mixed', { mutates_yida: true, mutates_local: true, read_actions: ['list', 'templates', 'get'], mutating_actions: ['create'] })],
  ['solution-template', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['search', 'detail', 'prepare', 'ai-build', 'status'],
    mutating_actions: ['enable'],
    note: 'Direct enable writes a durable local request receipt before the one-shot platform copy. AI build only validates the template and returns the native builder handoff.',
  })],
  ['data-card', sideEffect('mixed', { mutates_yida: true, mutates_local: true, read_actions: ['list', 'get', 'probe', 'release-check', 'refs'], mutating_actions: ['create', 'save', 'publish', 'release-get', 'release-save', 'release-test'], note: 'release-get reads broadcast settings but the native backend may initialize the application cool app; classify it conservatively as a possible mutation.' })],
  ['plugin', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['dev-list', 'get', 'version-list', 'version-get', 'extensions', 'installed-list', 'installed-get', 'runtime-list', 'probe'],
    mutating_actions: ['create', 'create-version', 'save-dev', 'configure', 'enable', 'disable', 'upgrade', 'uninstall'],
    note: 'Organization-level YiDA plugin lifecycle. Writes require --confirm and deterministic readback; save-dev also writes a local backup.',
  })],
  ['ask', sideEffect('mixed', { mutates_yida: true, mutates_local: false, read_actions: askReadActions, mutating_actions: askMutatingActions })],
  ['monitor', sideEffect('mixed', { mutates_yida: true, mutates_local: false, read_actions: monitorReadActions, mutating_actions: monitorMutatingActions })],
  ['print-template', sideEffect('mixed', printTemplateEffects)],
  ['form-view', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['list', 'inspect'],
    mutating_actions: ['save', 'create', 'order', 'rename', 'add-button'],
  })],
  ['aggregate-table', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['list', 'inspect', 'preview', 'status', 'query'],
    mutating_actions: ['create-empty', 'save', 'publish'],
  })],
  ['app-permission', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['get', 'search-user'],
    mutating_actions: ['set', 'add', 'remove'],
  })],
  ['auth', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['status', 'profiles', 'profile list'],
    mutating_actions: ['login', 'refresh', 'logout', 'profile switch', 'qwenwork user-info'],
  })],
  ['batch', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: [],
    mutating_actions: ['depends on commands in batch'],
  })],
  ['integration.update', sideEffect('mixed', { mutates_yida: true, mutates_local: true,
    read_actions: ['--dry-run'], mutating_actions: ['apply patch'] })],
  ['basic-info', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['default', 'overview', 'commodity', 'grant', 'capacity', 'quota', 'abs-path', 'dataflow', 'i18n', 'domain'],
    mutating_actions: ['domain set'],
  })],
  ['corp-efficiency', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['overview', 'details', 'detail', 'groups'],
    mutating_actions: ['notify'],
  })],
  ['corp-manager', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['search-user', 'list'],
    mutating_actions: ['add', 'remove', 'address-book'],
  })],
  ['data', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['query', 'get'],
    mutating_actions: ['batch-create', 'batch-update', 'batch-delete', 'create', 'update', 'delete', 'execute', 'transfer', 'seed', 'import', 'export', 'download'],
  })],
  ['db-seq-fix', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['default', '--dry-run'],
    mutating_actions: ['--fix'],
  })],
  ['doctor', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['default', '--auth'],
    mutating_actions: ['--fix', '--repair', '--report', '--probe-auth-store', '--create-ticket', '--create-voc', '--auto-submit'],
  })],
  ['env', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['default', '--json', 'list', 'show'],
    mutating_actions: ['setup', 'switch', 'add', 'remove'],
  })],
  ['er', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['default', '--format json'],
    mutating_actions: ['--output'],
  })],
  ['feedback', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['url', 'status', 'github status'],
    mutating_actions: ['submit', 'dismiss', 'report', 'logs', 'github setup --install --confirm', 'github star', 'github fork'],
  })],
  ['i18n', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: true,
    read_actions: ['overview', 'check', 'config get', 'languages', 'list', 'get', 'translate', 'scan', 'status', 'source-scan'],
    mutating_actions: ['config set', 'upsert', 'set', 'batch-upsert', 'bind', 'delete', 'remove', 'translate-all', 'upgrade', 'apply', 'migrate', 'source-apply'],
  })],
  ['nav-group', sideEffect('mixed', {
    mutates_yida: true,
    mutates_local: false,
    read_actions: ['list'],
    mutating_actions: ['create', 'rename', 'delete', 'move', 'order', 'auto-order', 'hide', 'show'],
  })],
  ['org', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['list'],
    mutating_actions: ['switch'],
  })],
  ['task-center', sideEffect('mixed', {
    mutates_yida: false,
    mutates_local: true,
    read_actions: ['todo', 'created', 'done', 'cc', 'proxy', 'capabilities', 'link', 'options', 'inspect', 'count'],
    mutating_actions: ['scaffold'],
  })],
]);

const ALLOW_WRITE_REASON = 'Allowed by policy: non-destructive write, update, publish, import, upload, or local file operation.';
const ALLOW_EXTERNAL_REASON = 'Allowed by policy: non-destructive auth, external service, local server, or package operation.';
const ACTION_DEPENDENT_REASON = 'Action-dependent command: allow only read_actions or preauthorized_actions; ask ask_actions and unknown mutating actions.';

const COMMAND_PERMISSIONS = new Map([
  ['code-workspace', actionDependentPermission({ read_actions: ['capabilities', 'limits', 'current', 'modules', 'prepare-status', 'check', 'guide', 'lint', 'doctor', 'status', 'verify', 'confirm-preview', 'diff', 'resolve-selection'],
    preauthorized_actions: ['init', 'build', 'preview', 'app-preview', 'save-preview', 'publish-application', 'prepare', 'module-source', 'pull', 'migrate', 'push', 'register', 'sync-test', 'save-test', 'save-test-draft', 'publish', 'sync'], ask_actions: ['publish-tested', 'restore', 'migrate-bind', 'bind', 'start-test'] })],
  ...permissionEntries(['analysis.capabilities', 'analysis.sources', 'analysis.fields', 'analysis.validate',
    'analysis.query', 'analysis.start', 'analysis.poll'], permission('allow', 'read')),
  ['analysis.export', permission('allow', 'write', { reason: 'Creates a new local CSV without modifying application resources.' })],
  ...permissionEntries(['create-form.draft', 'process.draft'], permission('allow', 'write', {
    reason: 'Offline canvas draft transformation; writes only the local candidate draft file.',
  })),
  ['connector.connection', actionDependentPermission({ read_actions: ['detail'], preauthorized_actions: ['update'] })],
  ...permissionEntries([
    'agent-capabilities',
    'app-list',
    'app-entry.get',
    'app-settings',
    'check-design',
    'check-prd-completeness',
    'check-page',
    'commands',
    'connector.detail',
    'connector.list',
    'connector.list-actions',
    'connector.list-connections',
    'create-form.icons',
    'create-form.validate-fields',
    'dingtalk-link',
    'design-plan.catalog',
    'formula.evaluate',
    'formula.check',
    'formula.contracts',
    'formula.functions',
    'formula.types',
    'formula.inspect',
    'formula.test',
    'get-form-config',
    'get-page-config',
    'get-permission',
    'permission-verify',
    'get-schema',
    'integration.ai-options',
    'integration.check',
    'integration.detail-log',
    'integration.verify',
    'integration.diagnose',
    'integration.list',
    'list-forms',
    'process.preview',
    'process.fields',
    'read-dingtalk-tingji',
    'portal.catalog',
    'portal.inspect',
    'datav.templates',
    'datav.inspect',
    'datav.components',
    'datav.config',
    'datav.data',
    'report.inspect',
    'report.datasets',
    'report.fields',
    'verify-short-url',
  ], permission('allow', 'read', {
    reason: 'Read-only, diagnostic, validation, or manifest discovery command.',
  })),

  ['read-dingtalk-doc', actionDependentPermission({
    preauthorized_actions: [
      '<docUrl> --output <file>',
      '<docUrl> -o <file>',
    ],
    preauthorized_patterns: [{
      type: 'argv_contains_any',
      values: ['http://', 'https://'],
      description: 'A valid document URL is present; optional output writes are non-destructive local operations.',
    }],
  })],

  ...permissionEntries([
    'add-validation',
    'app-online',
    'append-chart',
    'build-page',
    'cdn-config',
    'cdn-refresh',
    'cdn-upload',
    'compile',
    'configure-process',
    'connector.add-action',
    'connector.update-action',
    'connector.create',
    'connector.create-connection',
    'connector.gen-template',
    'connector.parse-api',
    'connector.smart-create',
    'copy',
    'create-app',
    'create-form.add-option',
    'create-form.bind-datasource',
    'create-form.create',
    'create-form.batch',
    'create-form.patch',
    'create-form.resume',
    'create-form.rule',
    'create-form.update',
    'create-form.validation',
    'create-page',
    'create-portal',
    'datav.create',
    'datav.copy',
    'datav.rename',
    'datav.publish',
    'datav.configure-data',
    'create-process',
    'create-report',
    'design-plan.init',
    'design-plan.materialize',
    'design-plan.preview',
    'design-plan.patch',
    'export-conversation',
    'externalize-form',
    'export',
    'import',
    'integration.create',
    'integration.update',
    'integration.disable',
    'integration.enable',
    'publish',
    'sample',
    'save-permission',
    'save-share-config',
    'update-app',
    'app-entry.set',
    'update-form-config',
  ], permission('allow', 'write', {
    reason: ALLOW_WRITE_REASON,
  })),

  ...permissionEntries([
    'login',
    'login-qwenwork',
    'logout',
    'update',
  ], permission('allow', 'external', {
    reason: ALLOW_EXTERNAL_REASON,
  })),

  ...permissionEntries([
    'connector.test',
  ], permission('allow', 'external', {
    reason: ALLOW_EXTERNAL_REASON,
  })),

  ...permissionEntries(['data-manage-style.guide', 'data-manage-style.list'], permission('allow', 'read')),
  ...permissionEntries(['data-manage-style.generate'], permission('allow', 'write', { reason: 'Generate a new local CSS file; no remote mutations.' })),
  ...permissionEntries(['app-theme.runtime'], permission('allow', 'read')),
  ...permissionEntries(['app-theme.snapshot'], permission('allow', 'read', {
    reason: 'Read application theme configuration and archive CSS into a new local directory.',
  })),
  ...permissionEntries(['app-theme.restore'], permission('ask', 'write', {
    action_dependent: true, read_actions: ['--check', 'default'], ask_actions: ['--confirm'],
    preauthorized_actions: [], preauthorized_patterns: [], ask_patterns: [], unknown_action_mode: 'ask',
    reason: 'Confirm only for a user-authorized rollback of this UI improvement. A prior restore request remains valid; do not ask twice. Without --confirm this only checks the restore plan.',
  })),

  ...permissionEntries(['upgrade-app-theme'], permission('ask', 'write', {
    action_dependent: true, read_actions: ['--prepare'], ask_actions: ['--confirm'],
    preauthorized_actions: [], preauthorized_patterns: [], ask_patterns: [], unknown_action_mode: 'ask',
    reason: 'Only on an explicit user request to upgrade this existing app to the modern theme; require ask_human confirmation for the target app before execution. General beautification, app creation and blanket authorization do not qualify.',
  })),

  ...permissionEntries(['form-layout-upgrade'], permission('ask', 'write', {
    action_dependent: true, read_actions: ['prepare'], ask_actions: ['apply'],
    preauthorized_actions: [], preauthorized_patterns: [], ask_patterns: [], unknown_action_mode: 'ask',
    reason: 'Read-only preparation. Before apply, obtain explicit confirmation of the exact group replacement and descendant permission changes in the plan. --confirm and --plan-hash attest to that reply. General styling authorization alone is insufficient.',
  })),

  ...permissionEntries([
    'app-offline',
    'connector.delete',
    'connector.delete-action',
  ], permission('ask', 'destructive', {
    reason: 'Deletes, removes, or disables existing remote state.',
  })),

  ...permissionEntries([
    'agent',
  ], actionDependentPermission({
    ask_actions: ['connect', 'run', 'disconnect', 'logout', 'diagnose', 'ask-human'],
  })),

  ...permissionEntries(['ask'], actionDependentPermission({ preauthorized_actions: askMutatingActions.filter(action => !askConfirmedActions.includes(action)), ask_actions: askConfirmedActions })),
  ...permissionEntries(['monitor'], actionDependentPermission({ preauthorized_actions: monitorMutatingActions.filter(action => action !== 'register'), ask_actions: ['register'] })),
  ...permissionEntries([
    'app-version',
  ], actionDependentPermission({
    preauthorized_actions: ['create', 'list'],
    ask_actions: ['rollback', 'publish'],
  })),

  ...permissionEntries(['print-template'], actionDependentPermission(printTemplatePermission)),
  ...permissionEntries(['cool-card'], actionDependentPermission({ preauthorized_actions: ['create'] })),
  ...permissionEntries(['solution-template'], actionDependentPermission({ ask_actions: ['enable'] })),
  ...permissionEntries(['data-card'], actionDependentPermission({ preauthorized_actions: ['create', 'save', 'publish', 'release-get'], ask_actions: ['release-save', 'release-test'] })),
  ...permissionEntries(['plugin'], actionDependentPermission({
    ask_actions: ['create', 'create-version', 'save-dev', 'configure', 'enable', 'disable', 'upgrade', 'uninstall'],
  })),
  ...permissionEntries([
    'form-view',
  ], actionDependentPermission({
    preauthorized_actions: ['save', 'create', 'order', 'rename', 'add-button'],
  })),

  ...permissionEntries(['form-detail'], actionDependentPermission({
    ask_actions: ['layout', 'relations', 'publish', 'enable', 'disable'],
  })),

  ...permissionEntries([
    'custom-button',
  ], actionDependentPermission({
    preauthorized_actions: ['create', 'update'],
    ask_actions: ['delete'],
  })),

  ...permissionEntries([
    'form-message',
  ], actionDependentPermission({
    preauthorized_actions: ['create', 'update'],
    ask_actions: ['delete'],
  })),

  ...permissionEntries([
    'aggregate-table',
  ], actionDependentPermission({
    preauthorized_actions: ['create-empty', 'save', 'publish'],
  })),

  ...permissionEntries([
    'asset',
  ], actionDependentPermission({
    preauthorized_actions: ['resolve', 'resolve --manifest', 'resolve --upload-assets'],
  })),

  ...permissionEntries([
    'ai',
  ], actionDependentPermission({
    preauthorized_actions: ['image --file'],
  })),

  ...permissionEntries([
    'agent-center',
  ], actionDependentPermission({
    preauthorized_actions: ['create', 'update', 'cancel'],
  })),

  ...permissionEntries([
    'ai-form-setting',
  ], actionDependentPermission({
    preauthorized_actions: ['enable', 'disable', 'save'],
  })),

  ...permissionEntries([
    'app-permission',
  ], actionDependentPermission({
    preauthorized_actions: ['set', 'add'],
    ask_actions: ['remove'],
  })),

  ...permissionEntries([
    'auth',
  ], actionDependentPermission({
    preauthorized_actions: ['login', 'refresh', 'logout', 'profile switch', 'qwenwork user-info'],
  })),

  ...permissionEntries([
    'batch',
  ], actionDependentPermission({
    preauthorized_patterns: [{
      type: 'option_value_excludes_any',
      option: '--commands',
      values: ['delete', 'remove'],
      description: 'Inline batch commands that do not contain delete/remove.',
    }],
    ask_patterns: [{
      type: 'argv_contains_any',
      values: ['delete', 'remove'],
      description: 'Batch command arguments or inline command text contains delete/remove.',
    }],
  })),

  ...permissionEntries([
    'basic-info',
  ], actionDependentPermission({
    preauthorized_actions: ['domain set'],
  })),

  ...permissionEntries([
    'corp-efficiency',
  ], actionDependentPermission({
    preauthorized_actions: ['notify'],
  })),

  ...permissionEntries([
    'corp-manager',
  ], actionDependentPermission({
    preauthorized_actions: ['add', 'address-book'],
    ask_actions: ['remove'],
  })),

  ...permissionEntries([
    'data',
  ], actionDependentPermission({
    preauthorized_actions: ['create', 'update', 'seed', 'import', 'export', 'download'],
    ask_actions: ['delete', 'execute', 'transfer', 'batch-create', 'batch-update', 'batch-delete'],
  })),

  ...permissionEntries([
    'db-seq-fix',
  ], actionDependentPermission({
    preauthorized_actions: ['--fix'],
  })),

  ...permissionEntries([
    'doctor',
  ], actionDependentPermission({
    preauthorized_actions: ['--fix', '--repair', '--report', '--probe-auth-store'],
    ask_actions: ['--create-ticket', '--create-voc', '--auto-submit'],
  })),

  ...permissionEntries([
    'env',
  ], actionDependentPermission({
    preauthorized_actions: ['setup', 'switch', 'add'],
    ask_actions: ['remove'],
  })),

  ...permissionEntries([
    'er',
  ], actionDependentPermission({
    preauthorized_actions: ['--output'],
  })),

  ...permissionEntries([
    'feedback',
  ], actionDependentPermission({
    preauthorized_actions: ['dismiss', 'report'],
    ask_actions: ['submit'],
  })),

  ...permissionEntries([
    'i18n',
  ], actionDependentPermission({
    preauthorized_actions: ['upsert', 'translate-all', 'upgrade'],
    ask_actions: ['config set', 'set', 'batch-upsert', 'bind', 'delete', 'remove', 'apply', 'migrate', 'source-apply'],
  })),

  ...permissionEntries([
    'nav-group',
  ], actionDependentPermission({
    preauthorized_actions: ['create', 'rename', 'move', 'order', 'auto-order', 'hide', 'show'],
    ask_actions: ['delete'],
  })),

  ...permissionEntries([
    'org',
  ], actionDependentPermission({
    preauthorized_actions: ['switch'],
  })),

  ...permissionEntries([
    'task-center',
  ], actionDependentPermission({
    preauthorized_actions: ['scaffold'],
  })),
]);

const FORBIDDEN_ALIASES = Object.freeze([
  Object.freeze({
    id: 'forbidden-alias.list-apps',
    pattern: 'list-apps',
    matcher: { type: 'argv_prefix', tokens: ['list-apps'] },
    suggested_command_id: 'app-list',
    suggested_usage: 'openyida app-list [--type managed|created] [--page N] [--size N]',
    message_key: 'cli.forbidden_alias_list_apps',
    message_args: ['list-apps', 'app-list'],
  }),
  Object.freeze({
    id: 'forbidden-alias.get-app',
    pattern: 'get-app',
    matcher: { type: 'argv_prefix', tokens: ['get-app'] },
    suggested_command_id: 'app-list',
    suggested_usage: 'openyida app-list [--type managed|created] [--page N] [--size N]',
    alternative_command_ids: ['get-schema', 'agent-capabilities'],
    alternative_usages: [
      'openyida get-schema <appType> <formUuid|--all> [--summary-json|--field-map-json|--analysis-json]',
      'openyida agent-capabilities --summary-json',
    ],
    message_key: 'cli.forbidden_alias_get_app',
    message_args: ['get-app', 'app-list', 'get-schema', 'agent-capabilities'],
  }),
  Object.freeze({
    id: 'forbidden-alias.create-page-app-type-option',
    pattern: 'create-page --app-type',
    matcher: { type: 'command_has_option', command: 'create-page', option: '--app-type' },
    suggested_command_id: 'create-page',
    suggested_usage: 'openyida create-page <appType> "<name>" [--mode dashboard] [--hide-nav] [--locale zh_CN|en_US|ja_JP] [--open|--no-open]',
    message_key: 'cli.forbidden_alias_create_page_app_type_option',
    message_args: ['create-page', '--app-type'],
  }),
  Object.freeze({
    id: 'forbidden-alias.create-form-name-fields-options',
    pattern: 'create-form <appType> --name <formTitle> --fields <fieldsJson>',
    matcher: { type: 'command_has_option', command: 'create-form', option: '--fields' },
    suggested_command_id: 'create-form.create',
    suggested_usage: 'openyida create-form create <appType> "<formTitle>" <fieldsJsonFile>',
    message_key: 'cli.forbidden_alias_create_form_name_fields_options',
    message_args: ['create-form', '--name', '--fields'],
  }),
  Object.freeze({
    id: 'forbidden-alias.get-schema-app-type-option',
    pattern: 'get-schema --app-type',
    matcher: { type: 'command_has_option', command: 'get-schema', option: '--app-type' },
    suggested_command_id: 'get-schema',
    suggested_usage: 'openyida get-schema <appType> <formUuid|--all> [--summary-json|--field-map-json|--analysis-json]',
    message_key: 'cli.forbidden_alias_get_schema_app_type_option',
    message_args: ['get-schema', '--app-type'],
  }),
  Object.freeze({
    id: 'forbidden-alias.get-schema-form-uuid-option',
    pattern: 'get-schema --form-uuid',
    matcher: { type: 'command_has_option', command: 'get-schema', option: '--form-uuid' },
    suggested_command_id: 'get-schema',
    suggested_usage: 'openyida get-schema <appType> <formUuid|--all> [--summary-json|--field-map-json|--analysis-json]',
    message_key: 'cli.forbidden_alias_get_schema_form_uuid_option',
    message_args: ['get-schema', '--form-uuid'],
  }),
]);

function optionArg(name, type, flag, description) {
  return { name, type, source: 'option', builder_options: [flag], description };
}

function command(id, path, usage, descriptionKey, options = {}) {
  const parameters = getCommandParameters(id, options.args || []);
  const commandSideEffect = COMMAND_SIDE_EFFECTS.get(id);
  if (!commandSideEffect) {
    throw new Error('Missing side effect metadata for command: ' + id);
  }
  const commandPermission = options.permission || COMMAND_PERMISSIONS.get(id);
  if (!commandPermission) {
    throw new Error('Missing permission metadata for command: ' + id);
  }
  const normalizedPermission = normalizePermission(commandPermission, commandSideEffect);
  validateManagedPolicy(options.managedRun, id);

  return {
    id,
    path,
    command: path[0],
    name: path.join(' '),
    usage: parameters.usage || usage,
    ...((parameters.usageVariants || options.usageVariants)
      ? { usageVariants: cloneJsonMetadata(parameters.usageVariants || options.usageVariants, []) } : {}),
    ...(parameters.invocations ? { invocations: cloneJsonMetadata(parameters.invocations, []) } : {}),
    ...((parameters.constraints || options.constraints)
      ? { constraints: cloneJsonMetadata(parameters.constraints || options.constraints, []) } : {}),
    descriptionKey,
    requiresLogin: options.requiresLogin !== false,
    output: options.output || 'text',
    aliases: options.aliases || [],
    args: cloneJsonMetadata(parameters.args || options.args, []),
    canonical: cloneJsonMetadata(options.canonical, null),
    deprecatedPatterns: cloneJsonMetadata(options.deprecatedPatterns, []),
    repairPatterns: cloneJsonMetadata(options.repairPatterns, []),
    examples: cloneJsonMetadata(options.examples, []),
    notes: cloneJsonMetadata(options.notes, []),
    noteKeys: cloneJsonMetadata(options.noteKeys, []),
    ...(options.resultReuse ? { resultReuse: cloneJsonMetadata(options.resultReuse, null) } : {}),
    hidden: options.hidden === true,
    managedRun: cloneJsonMetadata(options.managedRun, null),
    ...(options.taskConcurrency ? { taskConcurrency: cloneJsonMetadata(options.taskConcurrency, null) } : {}),
    sideEffect: cloneSideEffect(commandSideEffect),
    permission: clonePermission(normalizedPermission),
  };
}

const COMMAND_GROUPS = [
  {
    id: 'analysis', titleKey: 'analysis_cli.group',
    commands: ['capabilities', 'sources', 'fields', 'validate', 'query', 'start', 'poll', 'export'].map(action => {
      const config = ['validate', 'query', 'start', 'export'].includes(action);
      const asynchronous = ['start', 'poll'].includes(action);
      const suffix = (action === 'poll' ? ' <taskId>' : '') + (config ? ' --config <query.json>' : '')
        + (action === 'fields' ? ' --cube-code <cubeCode>' : '')
        + (action === 'sources' ? ' [--search <text>] [--page N] [--size 1..100]' : '')
        + (asynchronous ? ' [--wait [--timeout 1..300]]' : '')
        + (action === 'export' ? ' --output <new.csv>' : '') + ' [--json]';
      return command(`analysis.${action}`, ['analysis', action], `analysis ${action} <appType>${suffix}`, `analysis_cli.${action}`, {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0 },
          ...(action === 'poll' ? [{ name: 'taskId', type: 'string', required: true, source: 'positional', position: 1 }] : []),
          ...(config ? [{ ...optionArg('config', 'file', '--config', 'V2 query JSON file with real cubeCode and fields.'), required: true }] : []),
          ...(action === 'fields' ? [{ ...optionArg('cubeCode', 'string', '--cube-code', 'One data source code returned by sources.'), required: true }] : []),
          ...(action === 'sources' ? [optionArg('search', 'string', '--search', 'Data source search text.'),
            optionArg('page', 'integer', '--page', 'Page starting at 1; default 1.'),
            optionArg('size', 'integer', '--size', '1..100 sources per page; default 50.')] : []),
          ...(asynchronous ? [optionArg('wait', 'boolean', '--wait', 'Wait for completion using the server retryAfterMs.'),
            optionArg('timeout', 'integer', '--timeout', 'With --wait: 1..300 seconds, default 60. Timeout retains taskId; resume with poll.')] : []),
          ...(action === 'export' ? [{ ...optionArg('output', 'file', '--output', 'New local CSV path; existing files and symbolic links are rejected.'), required: true }] : []),
          optionArg('json', 'boolean', '--json', 'JSON is the default output.'),
        ],
        notes: ['Uses current application authentication and server data/field permissions. sources returns the native paged result; fields preserves the metadata tree and lists physical fields of the selected cube. V2 configs preserve filters, zero/false/null and paging. validate includes a field-permission preflight; formulas still require query. query returns one server page; start/poll optionally wait up to the timeout without overlapping requests. Export reads the filtered aggregate scope under server export permissions, ignores the current Top N/offset, and creates a new local CSV. No application, form or report configuration is saved.'],
      });
    }),
  },
  {
    id: 'auth',
    titleKey: 'help.group_auth',
    commands: [
      command('login', ['login'], 'login [--qwenwork] [target-url] [--env <name>|--intl|--overseas|--global|--yidaapps|--alibaba] [--dingtalk <domestic|intl>] [--client-id <clientId>] [--endpoint <url>] [--corp-id <corpId>] [--user-id <userId>] [--no-browser] [--device [--request-only|--poll]] [--env-hint <name>]', 'help.cmd_login', { managedRun: { scope: 'local', allowedFlags: ['--check-only', '--json', '--quiet'], requiredFlags: ['--check-only'] },
        requiresLogin: false,
        output: 'json',
        notes: ['login and auth login authorize a YiDA organization; login --qwenwork explicitly uses the current QwenWork identity. QwenWork Web explicit organization login uses --device --request-only then --device --poll, sharing the verificationUriComplete link with the user. org switch reuses a verified target profile; an uncached Web target returns ORG_SWITCH_DEVICE_LOGIN_REQUIRED with context-preserving device commands. Desktop and ordinary local OAuth retain loopback. Subsequent business commands and refresh use the current project selection.', '--intl selects https://www.yidaapps.com. Overseas YiDA login offers domestic DingTalk (.com, default) or DingTalk International (.io, explicit selection only). Use --dingtalk domestic|intl to skip the terminal choice. Non-interactive calls default to domestic DingTalk; an explicit DingTalk OAuth entry URL preserves its account system unless --dingtalk overrides it. Ordinary local OAuth uses loopback; --device uses a server callback and device-token polling.', CODEX_WINDOWS_LOGIN_STORAGE_NOTE],
      }),
      command('login-qwenwork', ['login-qwenwork'], 'login-qwenwork --exchange-ticket <ticket> --ticket-context <json> [--json]', 'help.cmd_login_qwenwork', { managedRun: { scope: 'denied', reason: 'identity_exchange' }, requiresLogin: false, output: 'json', hidden: true }),
      command('logout', ['logout'], 'logout', 'help.cmd_logout', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, requiresLogin: false }),
      command('auth', ['auth'], 'auth <status|login|refresh|logout|profiles|profile switch|qwenwork user-info> [--json]', 'help.cmd_auth', { managedRun: { scope: 'actions', actions: { status: { scope: 'local', allowedFlags: ['--json', '--quiet'] }, qwenwork: { scope: 'denied', reason: 'identity_exchange' } } }, requiresLogin: false, output: 'json', notes: [CODEX_WINDOWS_LOGIN_STORAGE_NOTE] }),
      command('org', ['org'], 'org <list|switch> [--json] [--corp-id <corpId>] [--endpoint <url>] [--client-id <clientId>] [--profile <profile>] [--user-id <userId>] [--env-hint <name>] [--no-browser]', 'help.cmd_org', { managedRun: { scope: 'denied', reason: 'scope_not_audited' } }),
      command('env', ['env'], 'env [--json|setup|list|show|switch|add|remove] [options]', 'help.cmd_env', { managedRun: { scope: 'local', allowedFlags: ['--json', '--quiet'] },
        requiresLogin: false,
        output: 'text|json',
      }),
    ],
  },
  {
    id: 'app',
    titleKey: 'help.group_app',
    commands: [
      command('code-workspace', ['code-workspace'], getCommandParameters('code-workspace').usage, 'code_workspace.description', {
        requiresLogin: false, output: 'json',
        managedRun: { scope: 'actions', actions: {
          capabilities: { scope: 'app', appPosition: 1 },
          limits: { scope: 'app', appPosition: 1 }, current: { scope: 'app', appPosition: 1 },
          modules: { scope: 'app', appPosition: 1 }, 'module-source': { scope: 'app', appPosition: 1 },
          prepare: { scope: 'app', appPosition: 1 }, 'prepare-status': { scope: 'local', allowedFlags: ['--json'] },
          check: { scope: 'local', allowedFlags: ['--json'] }, pull: { scope: 'app', appPosition: 1 },
          init: { scope: 'local', allowedFlags: ['--json'] },
          build: { scope: 'app', appPosition: 1 },
          'app-preview': { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          'confirm-preview': { scope: 'app', appPosition: 1 },
          'save-preview': { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          'publish-application': { scope: 'app', appPosition: 1, mutation: { operation: 'publish_app' } },
          preview: { scope: 'local', allowedFlags: ['--build-dir', '--entry', '--port', '--json'] },
          guide: { scope: 'local', allowedFlags: ['--json'] }, lint: { scope: 'local', allowedFlags: ['--json'] },
          doctor: { scope: 'app', appPosition: 1 }, status: { scope: 'app', appPosition: 1 },
          verify: { scope: 'app', appPosition: 1 },
          diff: { scope: 'app', appPosition: 1 }, sync: { scope: 'app', appPosition: 1 },
          'resolve-selection': { scope: 'app', appPosition: 1 },
          migrate: { scope: 'app', appPosition: 1 },
          'migrate-bind': { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          push: { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          register: { scope: 'app', appPosition: 1 },
          'save-test': { scope: 'app', appPosition: 1 },
          'sync-test': { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          'publish-tested': { scope: 'app', appPosition: 1, mutation: { operation: 'publish_app' } },
          'save-test-draft': { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          bind: { scope: 'app', appPosition: 1, mutation: { operation: 'update_page_schema' } },
          'start-test': { scope: 'denied', reason: 'explicit_app_test_participation_required' },
          publish: { scope: 'app', appPosition: 1, mutation: { operation: 'publish_app' } },
          restore: { scope: 'denied', reason: 'requires_explicit_history_restore_confirmation' },
        } },
        notes: [
          'For CODE_APP use start-test --code-app, pull --init-if-empty, then sync-test. CodeApp build requires authentication and registers the build. Only publish-tested with explicit human confirmation can publish a tested CodeApp.',
          'init creates a new local project. check validates files and build configuration; build compiles them. preview serves a local preview. guide lists APIs, style tokens and supported libraries; lint reports source warnings.',
          'prepare downloads source in the background and returns a task ID. Continue other work, then use prepare-status before editing. Status is RUNNING, READY, EMPTY, STALE or FAILED. Existing cloud source and local edits are preserved; missing version information is completed from the same snapshot.',
          'pull downloads a verified source snapshot into a new directory. diff compares local and server changes; sync merges changes into a new directory and stops on conflicts. resolve-selection verifies a code reference before editing its file.',
          'push saves all changes from one editing round and reads them back for verification. Saving source does not compile or publish it. Editing and previewing individual files remain local.',
          'modules lists published shared components. module-source downloads the selected entry using that catalog\'s appVersion and sourceSnapshotId. Check the entry and its dependencies in the current draft before using it.',
          'push --module-changes file saves CREATE/UPDATE/DELETE operations and source files in one request that checks the revision. Changes to component settings without file changes are allowed. Removing a catalog entry preserves source files and existing page references.',
          'After push, build creates runtime.manifest.json and files/. register uploads those exact outputs when registerable=true. External compiler output must match the saved source and supported build configuration.',
          'app-preview saves source and registers the compiled build in the existing application draft, then opens the original workbench VM. It has no separate preview storage, expiry or per-entry confirmation ticket. save-preview applies the same draft build: with testing disabled it becomes effective immediately and verifies ONLINE; with testing enabled it retains the test draft. publish-application releases an enabled test draft without recompiling or choosing technical versions.',
          'Enable the app test environment before start-test. start-test reuses or creates a test version and adds the current user as a participant.',
          'bind requires --form-uuid, --entry and a test-version context. It preserves page settings and the server revision, replaces the selected Canvas inline code with an entry binding, then verifies the result. --create-canvas is only for an empty display page.',
          'save-test-draft selects the registered build for testing. publish releases that same build without recompiling. Both require the actual --draft-version and a stable --publish-id. If the outcome is unknown, read the app status before retrying with the same publish ID.',
          'doctor/status read source, test and publication state. verify checks approved page resources; a successful resource check does not confirm browser rendering.',
          'restore changes the server source draft to a historical snapshot. It preserves the online version and local files; pull into a new directory before editing again.',
        ],
      }),
      command('app-settings', ['app-settings'], 'app-settings <appType> [--section theme|basic|data-card|cool-card] [--json]', 'app_settings.description', {
        managedRun: { scope: 'app', appPosition: 0 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'section', type: 'string', source: 'option', builder_options: ['--section'], choices: ['theme', 'basic', 'data-card', 'cool-card'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Reads the target app before constructing tenant-specific themeSettingsUrl, basicSettingsUrl, dataCardManageUrl and coolCardManageUrl. --section selects the requested entry. Does not change any setting or verify recipient permissions.'],
      }),
      command('form-layout-upgrade', ['form-layout-upgrade'], 'form-layout-upgrade <prepare|apply> <appType> <formUuid> --output-dir <new-dir> [--divider-type <type> | --plan <plan.json> --plan-hash <sha256> --confirm] [--json]', 'form_layout_upgrade.description', {
        managedRun: { scope: 'actions', actions: {
          prepare: { scope: 'app', appPosition: 1 },
          apply: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2,
            requiredFlags: ['--confirm', '--plan', '--plan-hash'] } },
        } }, output: 'json',
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true, choices: ['prepare', 'apply'] },
          { name: 'appType', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 2, required: true },
          { name: 'outputDir', type: 'string', source: 'option', builder_options: ['--output-dir'], required: true },
          { name: 'dividerType', type: 'string', source: 'option', builder_options: ['--divider-type'] },
          { name: 'plan', type: 'string', source: 'option', builder_options: ['--plan'] },
          { name: 'planHash', type: 'string', source: 'option', builder_options: ['--plan-hash'] },
          { name: 'confirm', type: 'boolean', source: 'option', builder_options: ['--confirm'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['prepare snapshots the exact native form, form/process binding and all view/start permission packages without remote writes. apply requires user confirmation and the exact generated plan hash; rereads the target and refuses drift. Replaces PageSection and legacy generated containers with Divider followed by their children, preserving business field IDs/order. Propagates static hidden/device restrictions and hidden group permission entries to descendants before flattening. Preserves membership/data/action/view scope, uses schema revision and verifies full readback. Dynamic group controls, external group references, incomplete permission packages and process forms require manual business/permission migration and block apply. No automatic retry or rollback after an unknown/partial write. Configuration verification does not prove browser behavior.'],
      }),
      command('chart-colors', ['chart-colors'], 'chart-colors <appType> --primary-color <color> [--mode analogous|contrast|sequential] [--count 1-12] [--background-color <color>] [--output <file>] [--json]', 'chart_colors.description', {
        managedRun: { scope: 'app', appPosition: 0 },
        permission: actionDependentPermission({ preauthorized_actions: ['<appType> --output <file>'], preauthorized_patterns: [{
          type: 'argv_contains_any', values: ['--primary-color'],
          description: 'Validated stateless calculation with optional new local JSON output; no remote resource mutation.',
        }] }),
        output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'primaryColor', type: 'string', source: 'option', builder_options: ['--primary-color'], required: true },
          { name: 'mode', type: 'string', source: 'option', builder_options: ['--mode'], choices: ['analogous', 'contrast', 'sequential'], default: 'analogous' },
          { name: 'count', type: 'string', source: 'option', builder_options: ['--count'], default: '6', description: 'Integer from 1 to 12.' },
          { name: 'backgroundColor', type: 'string', source: 'option', builder_options: ['--background-color'], default: '#FFFFFF', description: 'Opaque HEX or comma-separated RGB(A).' },
          { name: 'output', type: 'file', source: 'option', builder_options: ['--output'], description: 'New local JSON file; never overwrites existing paths.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['POST /alibaba/web/{appType}/query/chartColor/generate.json with form encoding and the existing login context. Returns colors, mode, count, algorithmVersion and ECharts/recipe/theme-token bindings. Preserves server errors; no local algorithm fallback. Read existing authored palettes first and generate only when missing or explicitly requested. Categorical colors and sequential scales are distinct. Output does not save CSS, modify cards, publish or certify contrast.'],
      }),
      command('cool-card', ['cool-card'], 'cool-card <list|templates|create|get> <appType> [cardPageCode] [--type im|onebox] [--name <title>] [--page <n>] [--size <n>] [--search <text>] [--out <file>] [--json]', 'cool_card.description', {
        managedRun: { scope: 'actions', actions: {
          list: { scope: 'app', appPosition: 1 }, templates: { scope: 'app', appPosition: 1 }, get: { scope: 'app', appPosition: 1 },
          create: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_setting' } },
        } }, output: 'json',
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true, choices: ['list', 'templates', 'create', 'get'] },
          { name: 'appType', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'cardPageCode', type: 'string', source: 'positional', position: 2, description: 'Required only for get; native cool-card form... ID, never a CARD data-card ID.' },
          { name: 'type', type: 'string', source: 'option', builder_options: ['--type'], choices: ['im', 'onebox'], description: 'Required for templates/create, optional for list; not accepted by get.' },
          { name: 'name', type: 'string', source: 'option', builder_options: ['--name'], description: 'Required only for create.' },
          { name: 'page', type: 'string', source: 'option', builder_options: ['--page'], description: 'list/templates only; integer 1–1000.' },
          { name: 'size', type: 'string', source: 'option', builder_options: ['--size'], description: 'list/templates only; integer 1–100.' },
          { name: 'search', type: 'string', source: 'option', builder_options: ['--search'], description: 'list/templates only.' },
          { name: 'out', type: 'file', source: 'option', builder_options: ['--out'], description: 'create/get only; exports a full resource snapshot without overwriting.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        examples: ['openyida cool-card list APP_XXX --json', 'openyida cool-card create APP_XXX --type im --name "Order notification" --json'],
        notes: ['Native YiDA cool cards use query/cardDesign, cardPageCode and cardTemplateId. Require explicit choice of native cool cards; generic page cards and CARD data-card resources do not trigger this skill. im means interactive; onebox means pinned. Rendering uses native DingTalk components and protocols, not arbitrary HTML/CSS/React. Stored editorData or build status alone does not verify rendering. For styling beyond native capability, explain the platform limit and offer native redesign, static imagery or a link to a separate page; do not silently replace the chosen native card. templates requires --type and does not instantiate a template. get exports the complete resource snapshot without overwriting a file and parses editorData/variables without altering unknown configuration. create performs one allowlisted write, verifies the returned app/type/name and reads the new resource back. Empty resource creation is not completed configuration. nextAction hands the official entry to the user for configuration/save; its verificationCommand rereads the same resource afterward. Use sample yida-cool-card project-brief for an import-ready local design, not a saved server template. No schema save, publication, copying, official-card switch, entitlement mutation or message delivery is supported; editor build APIs require a separately verified authentication contract. Do not forward YiDA bearer tokens to the external editor or use browser construction as CLI evidence. Preserve platform permission/entitlement errors and inspect resources before retrying an uncertain creation.'],
      }),
      command('data-card', ['data-card'], 'data-card <list|create|get|save|publish|probe|release-get|release-save|release-check|release-test|refs> <appType> [cardCode] [--name <title>] [--description <text>] [--schema <file>|--config <file>] [--expected-hash <hash>] [--backup <file>] [--out <file>] [--published|--version <version>] [--page <n>] [--size <n>] [--search <text>] [--allow-send] [--json]', 'data_card.description', {
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true, choices: ['list', 'create', 'get', 'save', 'publish', 'probe', 'release-get', 'release-save', 'release-check', 'release-test', 'refs'] },
          { name: 'appType', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'cardCode', type: 'string', source: 'positional', position: 2, description: 'Required except for list/create; native CARD-... resource ID.' },
          { name: 'name', type: 'string', source: 'option', builder_options: ['--name'], description: 'Required only for create.' },
          { name: 'description', type: 'string', source: 'option', builder_options: ['--description'], description: 'create only.' },
          { name: 'schema', type: 'file', source: 'option', builder_options: ['--schema'], description: 'save only; complete schema, mutually exclusive with --config.' },
          { name: 'config', type: 'file', source: 'option', builder_options: ['--config'], description: 'save requires exactly one of --schema/--config; release-save requires --config; optional for release-test.' },
          { name: 'expectedHash', type: 'string', source: 'option', builder_options: ['--expected-hash'], description: 'Required for save/publish/release-save: original 64-character lowercase SHA-256.' },
          { name: 'backup', type: 'file', source: 'option', builder_options: ['--backup'], description: 'save/publish/release-save only; original configuration backup.' },
          { name: 'out', type: 'file', source: 'option', builder_options: ['--out'], description: 'create/get/release-get only; refuses overwrite.' },
          { name: 'published', type: 'boolean', source: 'option', builder_options: ['--published'], description: 'list/get/probe only; mutually exclusive with --version.' },
          { name: 'version', type: 'string', source: 'option', builder_options: ['--version'], description: 'get only; reads a historical online version.' },
          { name: 'page', type: 'string', source: 'option', builder_options: ['--page'], description: 'list/refs only; integer 1–1000 for list, 1–100 for refs.' },
          { name: 'size', type: 'string', source: 'option', builder_options: ['--size'], description: 'list/refs only; integer 1–100.' },
          { name: 'search', type: 'string', source: 'option', builder_options: ['--search'], description: 'list only.' },
          { name: 'allowSend', type: 'boolean', source: 'option', builder_options: ['--allow-send'], description: 'release-save/release-test only. Required for enabled schedules or test sends; obtain explicit sending authorization.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        managedRun: { scope: 'actions', actions: {
          list: { scope: 'app', appPosition: 1 }, get: { scope: 'app', appPosition: 1 }, probe: { scope: 'app', appPosition: 1 },
          create: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_setting' } },
          save: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_setting' } },
          publish: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_setting' } },
          'release-get': { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_setting' } }, 'release-check': { scope: 'app', appPosition: 1 }, refs: { scope: 'app', appPosition: 1 },
          'release-save': { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_setting' } },
          'release-test': { scope: 'denied', reason: 'external_message_sending' },
        } }, output: 'json',
        examples: ['openyida data-card create APP_XXX --name "Sales summary" --json', 'openyida data-card get APP_XXX CARD-XXX --out card-schema.json --json'],
        notes: ['Native dataCardRpc resources. Agent use requires an explicit user choice of native YiDA data cards or continuation of an already explicit native-card task; generic cards, KPIs, dashboards or broadcasts do not trigger this capability. Metric cards rendered by custom page code belong to the page; an embedded CARD reference alone does not authorize changes to its native source. get defaults to the draft; --published reads the online schema. --out exports the complete schema without overwriting a file. save accepts either a complete exported --schema or a simplified --config with charts and optional select filters (legacy indicators remains compatible), appending verified native components. Supports analysis/indicator/bar/line/pie/table/combo/gauge/funnel/calendarheatmap with real form fields, aggregates and date grain. Six-column layout, full-width tables and optional gauge min/max ranges. Five chart maximum; filters link only within the same source. probe performs read-only CARD runtime queries and returns component data; a saved schema alone is not runtime evidence. Numeric fields support COUNT/SUM/AVG/MIN/MAX; text and serial fields support COUNT. Config generation preserves the existing page and rejects unsupported keys/types. save requires its original --expected-hash; backs up and rereads before writing, then verifies readback. publish requires the current draft hash, backs up, and verifies the published schema, version and state; it does not save unsent local edits. Hash checks are not atomic server locking. New i18n bindings are synchronized before saving. Writes are not automatically replayed. Preserve platform permission and entitlement errors; never alter quotas or app tags. release-get exports broadcast configuration and releaseHash; the native GET may initialize a cool app and is conservatively classified as a possible mutation; release-save requires its original --expected-hash, backup and verified readback. Enabled schedules require explicit --allow-send; release-test also requires --allow-send and only requests a test to the current operator. release-check checks published state and broadcast entitlement; refs queries portal usage records. Group delivery still requires installation in DingTalk. Successful save or test acceptance does not prove delivery. The CLI does not mount portal components or delete cards. Mutation receipts refresh the app using the existing update_app_setting operation.'],
      }),
      command('plugin', ['plugin'], 'plugin <dev-list|get|version-list|version-get|extensions|installed-list|installed-get|runtime-list|probe|create|create-version|save-dev|configure|enable|disable|upgrade|uninstall> [pluginId] [version] [options]', 'plugin_lifecycle.description', {
        managedRun: { scope: 'denied', reason: 'organization_level_plugin_lifecycle' },
        output: 'json',
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'pluginId', type: 'string', source: 'positional', position: 1 },
          { name: 'version', type: 'string', source: 'positional', position: 2 },
          { name: 'name', type: 'string', source: 'option', builder_options: ['--name'], description: 'create: plugin name.' },
          { name: 'description', type: 'string', source: 'option', builder_options: ['--description'], description: 'create/create-version: purpose or changes.' },
          { name: 'logo', type: 'string', source: 'option', builder_options: ['--logo'], description: 'create: logo URL.' },
          { name: 'newVersion', type: 'string', source: 'option', builder_options: ['--version'], description: 'create-version: new version.' },
          { name: 'page', type: 'number', source: 'option', builder_options: ['--page'] },
          { name: 'size', type: 'number', source: 'option', builder_options: ['--size'] },
          { name: 'search', type: 'string', source: 'option', builder_options: ['--search'] },
          { name: 'source', type: 'string', source: 'option', builder_options: ['--source'], description: 'installed-list: source filter.' },
          { name: 'config', type: 'file', source: 'option', builder_options: ['--config'] },
          { name: 'expectedHash', type: 'string', source: 'option', builder_options: ['--expected-hash'] },
          { name: 'backup', type: 'file', source: 'option', builder_options: ['--backup'] },
          { name: 'extensions', type: 'string', source: 'option', builder_options: ['--extensions'] },
          { name: 'checkResource', type: 'boolean', source: 'option', builder_options: ['--check-resource'] },
          { name: 'type', type: 'string', source: 'option', builder_options: ['--type'], description: 'create only: connector (default) or other; custom-page extensions use other.' },
          { name: 'confirm', type: 'boolean', source: 'option', builder_options: ['--confirm'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        examples: ['openyida plugin dev-list --search AI --json', 'openyida plugin runtime-list --extensions yida.app.custom-page.component --json', 'openyida plugin create --type other --name Timeline --description "Custom page timeline" --logo https://example.com/logo.png --confirm --json'],
        notes: ['YiDA platform plugins, not npm packages or Codex plugins. Read commands separate persisted developer configuration, static resource reachability, runtime registry candidates, enabled state, and actual consumer execution. runtime-list includes disabled candidates and does not prove that an application consumed one. probe --check-resource sends a read-only HEAD request to the resolved HTTPS entry. save-dev and configure require the original hash and a non-overwriting backup; save-dev validates extension IDs and never publishes. Organization-wide writes require --confirm and readback. disable follows platform semantics: it blocks new selection but may not unload existing uses. The CLI intentionally does not publish/release/delete developer plugins or install from the market.'],
      }),
      command('app-entry.get', ['app-entry', 'get'], 'app-entry get <appType> [--json]', 'app_entry.desc_get', { managedRun: {'scope':'app','appPosition':1},
        args: [{ name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] }],
      }),
      command('app-entry.set', ['app-entry', 'set'], 'app-entry set <appType> [--frontend <url>|--frontend-page <formUuid>] [--management <url>|--management-page <formUuid>] [--clear-frontend] [--clear-management] [--json]', 'app_entry.desc_set', { managedRun: {'scope':'app','appPosition':1,'mutation':{'operation':'update_app_entry'}},
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'frontend', type: 'string', source: 'option', builder_options: ['--frontend'] },
          { name: 'frontendPage', type: 'string', source: 'option', builder_options: ['--frontend-page'] },
          { name: 'management', type: 'string', source: 'option', builder_options: ['--management'] },
          { name: 'managementPage', type: 'string', source: 'option', builder_options: ['--management-page'] },
          { name: 'clearFrontend', type: 'boolean', source: 'option', builder_options: ['--clear-frontend'] },
          { name: 'clearManagement', type: 'boolean', source: 'option', builder_options: ['--clear-management'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Complete URLs, including workbench page IDs, are preserved. --frontend-page requires a published display page plus a live hidden-navigation readback, using the same standalone URL resolver as publish; missing/mismatched config or visible navigation prevents writing. Results return urls.frontend/management and configurationReadback separately from runtimeVerified. --management-page verifies ownership and builds /workbench/<formUuid>. Generated URLs need runtime verification; public entries require the verified complete URL. --frontend-page is a standalone shortcut only; an explicitly planned platform-shell frontend uses --frontend with its verified workbenchUrl. This command does not hide navigation, publish pages or change permissions. Entry registration accepts only platform-supported routes and query parameters; do not strip required per-open parameters from a rejected URL to claim an equivalent entry. Omitted entries remain unchanged.'],
      }),
      command('app-list', ['app-list'], 'app-list [--type managed|created] [--page N] [--size N] [--keyword <text>] [--json]', 'help.cmd_app_list', { taskConcurrency: {'kind':'read'}, managedRun: {'scope':'denied','reason':'scope_not_audited'},
        output: 'json',
        args: [
          { name: 'type', type: 'string', source: 'option', builder_options: ['--type'], enum: ['managed', 'created'], default: 'managed' },
          { name: 'page', type: 'integer', source: 'option', builder_options: ['--page'], min: 1, default: 1 },
          { name: 'size', type: 'integer', source: 'option', builder_options: ['--size'], min: 1, default: 16 },
          { name: 'keyword', type: 'string', source: 'option', builder_options: ['--keyword'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        examples: ['openyida app-list --keyword "进销存" --size 100 --json'],
        notes: ['Without --json, stdout retains the app array. --json returns items and pagination; totalCount counts all apps in the requested scope, while --keyword filters names on the current page only. selection.status is needs_selection for multiple distinct appTypes or a non-exact name; ask the user immediately without scanning candidate forms or records. Only a complete first page with one exact name match can resolve an app automatically; incomplete is not uniqueness evidence. Fetch pagination.nextPage only when more candidates are needed, preserving type, keyword and size. Reuse an explicit appType or URL without listing again.', 'Successful results include appUrl/workbenchUrl for the business workspace and adminUrl for developer administration. Complete application delivery retains adminUrl regardless of auth runtime; route construction does not verify recipient access. Preserve the frontend URL from its own page result.'],
      }),
      command('solution-template', ['solution-template'], 'solution-template <search|detail|prepare|ai-build|enable|status> [templateId|requestId] [options] [--json]', 'solution_template.description', {
        managedRun: { scope: 'denied', reason: 'creates_new_application_or_requires_native_builder_handoff' },
        output: 'json',
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true, choices: ['search', 'detail', 'prepare', 'ai-build', 'enable', 'status'] },
          { name: 'identity', type: 'string', source: 'positional', position: 1, description: 'TPL_ template ID for detail/prepare/ai-build/enable; durable request ID for status.' },
          { name: 'query', type: 'string', source: 'option', builder_options: ['--query'] },
          { name: 'scene', type: 'string', source: 'option', builder_options: ['--scene'] },
          { name: 'industry', type: 'string', source: 'option', builder_options: ['--industry'] },
          { name: 'name', type: 'string', source: 'option', builder_options: ['--name'] },
          { name: 'withData', type: 'string', source: 'option', builder_options: ['--with-data'], choices: ['y', 'n'] },
          { name: 'requestId', type: 'string', source: 'option', builder_options: ['--request-id'] },
          { name: 'retry', type: 'boolean', source: 'option', builder_options: ['--retry'], description: 'Explicitly retry a platform-rejected enable attempt; never replay an uncertain request.' },
          { name: 'wait', type: 'string', source: 'option', builder_options: ['--wait'], description: 'Readback wait budget, 0-60 seconds. Default: enable 10, status 0.' },
          { name: 'page', type: 'string', source: 'option', builder_options: ['--page'] },
          { name: 'size', type: 'string', source: 'option', builder_options: ['--size'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        examples: [
          'openyida solution-template search --query "合同" --json',
          'openyida solution-template detail TPL_XXX --json',
          'openyida solution-template prepare TPL_XXX --name "合同管理" --with-data n --json',
          'openyida solution-template ai-build TPL_XXX --json',
          'openyida solution-template enable TPL_XXX --name "合同管理" --with-data y --json',
          'openyida solution-template status st-xxxxxxxx --json',
        ],
        notes: ['Independent local agents only: reject cloud/bound contexts, managed local runs and unknown environments before auth, HTTP or receipt writes. Help and command discovery remain available. Cloud native templateReference/PRD building continues inside the bound app and must not use this command. ai-build only hands the user a cloud builder URL; it does not run template AI generation locally. Search currently excludes SaaS templates.', 'Use only for an explicit user request to operate on Solution Center templates or to continue an already confirmed template task within its authorized scope. Ordinary app creation stays with yida-app; do not automatically search, recommend, enable or fall back to a template. A query, reference link, generic creation permission or AI handoff is not consent to enable. Enable, retry after rejection and an additional copy each require explicit user authorization. search/detail/prepare are read-only. prepare summarizes the organization/environment, template version, name, sample data and existing apps/requests; source availability is not permission to enable. Permissions and entitlements are decided exclusively by the platform on submit. ai-build only returns the native builder handoff. enable writes a durable receipt before a one-shot copy and waits up to 10 seconds for app-list readback; --wait 0-60 controls this budget. Rejected attempts retain the platform error, never claim later same-name apps, and require explicit --retry to submit again. Unknown outcomes only allow readback, including with --retry. Repeating a completed request returns its app without re-copying; use a distinct request ID only for an explicitly requested additional copy. applicationVerified reports current readback, while previouslyVerified/lastVerifiedAt retain historical creation evidence. No percentage progress or background polling.'],
      }),
      command(...askCommand),
      command(...monitorCommand),
      command('corp-efficiency', ['corp-efficiency'], 'corp-efficiency [overview|details|detail|groups|notify] [options] [--open|--no-open]', 'help.cmd_corp_efficiency', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'json',
      }),
      command('create-app', ['create-app'], 'create-app "<name>"|--name <name> [--code-app] [--i18n-file <translations.json>] [options] [--locale zh_CN|en_US|ja_JP] [--open|--no-open] [--json]', 'help.cmd_create_app', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        usageVariants: ['openyida create-app "<name>" [--code-app] [--i18n-file <translations.json>] [--locale zh_CN|en_US|ja_JP] [--open|--no-open] [--json]',
          'openyida create-app --name <name> [--code-app] [--i18n-file <translations.json>] [--locale zh_CN|en_US|ja_JP] [--open|--no-open] [--json]'],
        args: [
          { name: 'codeApp', type: 'boolean', source: 'option', builder_options: ['--code-app'], description: 'Create a CODE_APP and verify its tag.' },
          { name: 'appName', type: 'string', source: 'positional', position: 0 },
          { name: 'description', type: 'string', source: 'positional', position: 1 },
          { name: 'positionalIcon', type: 'string', source: 'positional', position: 2 },
          { name: 'positionalIconColor', type: 'string', source: 'positional', position: 3 },
          { name: 'name', type: 'string', source: 'option', builder_options: ['--name', '-n'] },
          { name: 'desc', type: 'string', source: 'option', builder_options: ['--desc', '--description', '-d'] },
          { name: 'icon', type: 'string', source: 'option', builder_options: ['--icon'] },
          { name: 'iconColor', type: 'string', source: 'option', builder_options: ['--icon-color', '--iconColor'] },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale', '--content-locale', '--lang'] },
          { name: 'i18nFile', type: 'file', source: 'option', builder_options: ['--i18n-file'], description: 'Local application name and description translations; omitted translations remain empty.' },
          { name: 'open', type: 'boolean', source: 'option', builder_options: ['--open'] },
          { name: 'noOpen', type: 'boolean', source: 'option', builder_options: ['--no-open'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        constraints: [{ kind: 'at_least_one', args: ['appName', 'name'], required: true }],
        output: 'json',
        examples: ['openyida create-app --code-app --name "My workbench" --json', 'openyida create-app --name "CRM" --desc "Customer management" --json'],
        notes: ['--code-app verifies CODE_APP and returns appUrl/codeAppUrl for /code-app and adminUrl for administration. Ordinary theme verification applies only to ordinary apps.', 'QwenWork creation returns pending linkPresentation even with --quiet --no-open; post-creation errors retain it in details. Apply full_app_build.link_presentation_gate before final summary, including app shells and partial delivery.', 'Creation always requests createWithModernTheme=y, reads saved configuration through getAppIncludingAecpInfo.json, and independently verifies effective modern Agent capability through getAppRuntimeContext.json while keeping the login identity stable. APP_CREATED_THEME_UNVERIFIED preserves details.appCreated/appType/retryCreate=false; inspect that app and never recreate or silently downgrade it. themeVerification is configuration readback; runtimeContextVerification is the server runtime decision. Neither proves browser rendering.', 'Successful results include appUrl/workbenchUrl for the business workspace and adminUrl for developer administration. Complete application delivery retains adminUrl regardless of auth runtime; route construction does not verify recipient access. Preserve the frontend URL from its own page result.', 'Recognized permission failures return a nonzero exit and structured status=permission_required in any output mode. An explicit YiDA platform access denial returns the same-origin YiDA access form. An app creation denial from the registration endpoint returns the creation permission form. Both recognize explicit denial messages even with an unmapped error code. YIDA_PLATFORM_ACCESS_REQUIRED and YIDA_APP_CREATE_PERMISSION_REQUIRED include details.permissionLabel/permissionUrl and nextAction.label/url; YIDA_PERMISSION_REQUIRED preserves an unclassified permission reason without inventing a link. Explain the missing permission, copy details.permissionLinkMarkdown verbatim into the user-facing Markdown so the label itself is clickable; for older receipts use [nextAction.label](nextAction.url) or the named link in nextStep. Do not display a bare URL, and pause resource writes; do not automatically open it, send an application, switch spaces, log in again or retry creation. Offer switching organizations only as a user choice after showing the application form. Resume only after the user requests continuation and the host identity, organization and permissions are verified.'],
      }),
      command('design-plan.catalog', ['design-plan', 'catalog'], 'design-plan catalog [--compact] [--json]', 'help.cmd_design_plan_catalog', { managedRun: { scope: 'local' },
        requiresLogin: false, output: 'json',
        args: [{ name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
          { name: 'compact', type: 'boolean', source: 'option', builder_options: ['--compact'], description: 'Return themeId, label, style/navigation summaries, paired asset paths, content/nav tone and layout limits without verbose policy, preview URLs or page patterns. Keeps all eligible IDs, creative option and app-pop eligibility; does not select a theme.' }],
        notes: ['When the theme ID is unknown, use catalog --compact once for Fast selection. Themes are in themes and identified by themeId; do not truncate JSON with head/tail or rediscover its shape through repeated commands. Reuse the selected theme and current catalog. Full catalog remains available for visual guidance and planning; previews still require explicit user request.'],
      }),
      command('design-plan.init', ['design-plan', 'init'], 'design-plan init <requirement-brief.json> [--theme-id <id>] [--output-dir <dir>] [--json]', 'help.cmd_design_plan_init', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
        notes: ['Fills missing structural field properties and deterministic menu keys/labels/local view keys, while preserving explicit choices and unresolved permissions or entry purposes. Normalizes the selected primary color to six-digit HEX and fills an absent primary token. Authoring issues include file/path/code and available type/enum/example hints. Project examples remain outside facts. materialize.checkCommand runs the existing non-writing preflight.', 'Requires a selected theme from --theme-id or visualSelection.themeId. A recorded brief theme cannot be overridden by a conflicting --theme-id; reuse the recorded choice. Init disables comparison and style questions for the selected theme, even when design fields are pending. There is no navigation-tone argument: init reads navTheme from the selected theme template, overwrites stale navigationStyle.tone, and records toneSource=theme_derived. Free creative preserves an explicitly authored navigationStyle.tone and records toneSource=project_defined. Returns preserved business facts, authoring.pendingFields with file/path/message, typed examples in authoring-context.md, and materialize.command with materialize.shell (powershell on Windows, posix elsewhere). Execute the command in that shell. Complete the pending facts, review business coverage, then set ready=true. Author ordered page blocks as {name,purpose}; omitted contentPriority and contentRichness.contentLayers derive from these blocks, preserving explicit overrides. Author project-specific acceptanceCriteria; materialize merges them with resource-based checks. A string visualSelection.colorStrategy is preserved as usage text with primaryColor pending; invalid types fail before files are written. Init guidance is preliminary; materialize still validates the completed plan.'],
        args: [
          { name: 'requirementBrief', type: 'file', required: true, source: 'positional', position: 0, builder_options: ['--requirement-brief'] },
          { name: 'themeId', type: 'string', required: false, source: 'option', builder_options: ['--theme-id'] },
          { name: 'outputDir', type: 'string', required: false, source: 'option', builder_options: ['--output-dir'] },
          { name: 'json', type: 'boolean', required: false, source: 'option', builder_options: ['--json'] },
        ],
      }),
      command('design-plan.preview', ['design-plan', 'preview'], 'design-plan preview <build-plan.json> --part-file <module.json> [--json]', 'help.cmd_design_plan_preview', { managedRun: { scope: 'local' },
        requiresLogin: false, output: 'json',
        args: [
          { name: 'buildPlan', type: 'file', required: true, source: 'positional', position: 0, builder_options: ['--build-plan'] },
          { name: 'partFile', type: 'file', required: true, source: 'option', builder_options: ['--part-file'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Updates completed fact modules in preview/ drafts. Modules share a source base; one writer updates changed sections and preserves custom CSS. Final materialize validates the complete plan and writes PRD, design, HTML and theme together.'],
      }),
      command('design-plan.materialize', ['design-plan', 'materialize'], 'design-plan materialize <build-plan.json> [--from-preview | --business-file <json> --visual-file <json>] [--output-dir <dir>] [--rebase-parts] [--check] [--json]', 'help.cmd_design_plan_materialize', { managedRun: {'scope':'local'},
        notes: ['--check additionally aggregates independent field, menu, asset structure and literal primary-color issues before downstream rendering. Errors expose details.issues with repair paths and available type/enum/example hints. It writes no plan artifacts and returns no confirmation attachment; normal materialize retains its complete validation and confirmation handoff.', 'Local validation failures include repair.inputHash/errorHash. Do not retry unchanged inputs and arguments; stop after two repair attempts with the same error set. CLI reports diagnostics without persisting retry counters.', 'Validates readable text/surface pairs before materializing. Known low contrast returns DESIGN_THEME_CONTRAST_LOW and never silently recolors the project. Use check-design --json to inspect uncomputed pairs. Browser review follows builder_path.browser_verification and is limited to a local agent on the user machine.', 'Derives navigationStyle.tone and appConfig.navTheme from the selected theme template. Navigation appearance tokens come directly from that template plus explicit visualStyle.tokens; mode-independent tokens such as --pod-nav-menu-item-selected-shadow flow through the base token contract; materialize does not synthesize a light/dark replacement palette. Free creative uses project-authored navigation tone and tokens. Validates image slots before writing artifacts. JSON assetTasks lists taskKey/taskState, independent searches ordered by required/hero/design order, collection-wide concurrency, host-enforced time budgets, two-round limits, resume policy, output paths and resolve argv. After matching plan confirmation, executionContract requires checking background Agent and Bash separately, dispatching only verified nonblocking tools or doing authorized business work before synchronous asset batches; record real job IDs and continue app/form/page work; replace <appType> with the real ID for upload. Materialized PRD execution pages include navigationPolicy derived from app/page navigation: platform-shell is content-only; standalone without a planned menu renders no application menu. This command performs no search or upload. Local asset inputs resolve against the command cwd; absolute paths survive page-task directory changes.'],
        resultReuse: { mode: 'local_input_dependent', inputs: ['buildPlan', 'businessFile', 'visualFile', 'preview'], onInputChange: 'rerun_after_known_success', writes: 'local_artifacts_only' },
        requiresLogin: false,
        output: 'text|json',
        args: [
          { name: 'buildPlan', type: 'file', required: true, source: 'positional', position: 0, builder_options: ['--build-plan'] },
          { name: 'fromPreview', type: 'boolean', required: false, source: 'option', builder_options: ['--from-preview'] },
          { name: 'rebaseParts', type: 'boolean', source: 'option', builder_options: ['--rebase-parts'] },
          { name: 'businessFile', type: 'file', required: false, source: 'option', builder_options: ['--business-file'] },
          { name: 'visualFile', type: 'file', required: false, source: 'option', builder_options: ['--visual-file'] },
          { name: 'outputDir', type: 'string', required: false, source: 'option', builder_options: ['--output-dir'] },
          { name: 'check', type: 'boolean', required: false, source: 'option', builder_options: ['--check'] },
          { name: 'json', type: 'boolean', required: false, source: 'option', builder_options: ['--json'] },
        ],
      }),
      command('design-plan.patch', ['design-plan', 'patch'], 'design-plan patch <build-plan.json> --set <path=value> [--set <path=value> ...] [--materialize] [--output-dir <dir>] [--json]', 'help.cmd_design_plan_patch', { managedRun: {'scope':'local'},
        notes: ['Local validation failures include repair.inputHash/errorHash. Do not retry unchanged inputs and arguments; stop after two repair attempts with the same error set. CLI reports diagnostics without persisting retry counters.', 'Edit the existing plan with one batch of --set assignments; do not restart init or rewrite business.json/visual.json. navigationStyle.tone, navigationStyle.toneSource and execution.appConfig.navTheme are derived and cannot be patched; change the selected theme instead. For free-creative only, navigationStyle.tone is authored and can be patched. With --materialize, update changed PRD/design/HTML sections and theme tokens, preserving unrelated local content and custom CSS. JSON updated lists artifact files actually written. The CLI maintains .build-plan-artifacts.json as the generated baseline; overlapping local edits fail before any writes. Without --materialize, validate and save source facts without rendering HTML or writing artifacts. Unpresented edits keep the draft revision; substantive edits to a presented version advance once and clear approval. Asset materialStatus/missingAssets updates preserve approval.'],
        requiresLogin: false,
        output: 'text|json',
        args: [
          { name: 'buildPlan', type: 'file', required: true, source: 'positional', position: 0, builder_options: ['--build-plan'] },
          { name: 'setFile', type: 'file', source: 'option', builder_options: ['--set-file'], description: 'JSON object mapping field paths to typed values; use for Windows arrays, objects and quoted text. Requires --set or --set-file.' },
          { name: 'set', type: 'string', source: 'option', builder_options: ['--set'], repeatable: true, description: 'Field assignment path=value; repeat --set for multiple changes. CSS token overrides use visualStyle.tokens.<token>=<value>.' },
          { name: 'materialize', type: 'boolean', source: 'option', builder_options: ['--materialize'] },
          { name: 'outputDir', type: 'string', source: 'option', builder_options: ['--output-dir'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
      }),
      command('update-app', ['update-app'], 'update-app <appType> [--name "..."] [--desc "..."] [--icon <name>] [--icon-color <color>] [--colour <key>] [--theme-color <color>] [--theme-file <css>] [--confirm-legacy-app-style] [--disable-custom-theme] [--nav-theme light|dark|white|gray] [--logo-source appIcon|customImage] [--layout side|top|l_shape] [--hide-app-nav|--show-app-nav]', 'help.cmd_update_app', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_app_setting' } },
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0 },
          { name: 'name', type: 'string', source: 'option', builder_options: ['--name', '-n'] },
          { name: 'desc', type: 'string', source: 'option', builder_options: ['--desc', '-d'] },
          { name: 'icon', type: 'string', source: 'option', builder_options: ['--icon'] },
          { name: 'iconColor', type: 'string', source: 'option', builder_options: ['--icon-color'] },
          { name: 'colour', type: 'string', source: 'option', builder_options: ['--colour', '--theme'], description: 'Platform theme key or custom; CSS colors belong in themeColor.' },
          { name: 'themeColor', type: 'string', source: 'option', builder_options: ['--theme-color', '--themeColor'], description: 'App primary color; themeFile supplies the effective color when both are provided.' },
          { name: 'themeFile', type: 'file', source: 'option', builder_options: ['--theme-file', '--custom-theme-file'], description: 'Completed application theme CSS, not a placeholder authoring bundle. Reads --color-brand1-6, uploads CSS and sets colour=custom. Supports app-theme.css or app_theme.css; use the actual generated path.' },
          { name: 'confirmLegacyAppStyle', type: 'boolean', source: 'option', builder_options: ['--confirm-legacy-app-style'], description: 'Attests to an affirmative human reply for this exact legacy/unknown app and reviewed CSS scope; never infer consent from a request to beautify a page.' },
          { name: 'disableCustomTheme', type: 'boolean', source: 'option', builder_options: ['--disable-custom-theme'], description: 'Disable app-level CSS by serializing the existing customThemeStyle with boolean enabled=false and iframePropagation=false. Retain cssUrl/cssFileName and other basic settings. Cannot be combined with other updates.' },
          { name: 'navTheme', type: 'string', source: 'option', builder_options: ['--nav-theme', '--navTheme'], description: 'Platform value: light, dark, white or gray; disabled/legacy apps persist white/gray as light. Generated design flows pass the selected template-derived light/dark value explicitly; this option has no implicit light default.' },
          { name: 'logoSource', type: 'string', source: 'option', builder_options: ['--logo-source', '--logoSource'], description: 'appIcon or customImage; customImage requires an existing homepageLogo.' },
          { name: 'layoutDirection', type: 'string', source: 'option', builder_options: ['--layout', '--layout-direction', '--layoutDirection'], description: 'side, top or l_shape. Disabled or legacy apps persist ver, hoz or ver respectively.' },
          { name: 'hideAppNav', type: 'boolean', source: 'option', builder_options: ['--hide-app-nav'] },
          { name: 'showAppNav', type: 'boolean', source: 'option', builder_options: ['--show-app-nav'] },
        ],
        notes: [
          'Name-only updates use updateAppName; --desc, with or without --name, uses updateApp after reading current settings. Metadata updates return submittedFields and metadataVerification. A successful write with failed or mismatched readback remains unconfirmed and must not be replayed automatically. Invalid current names block full settings saves; explicitly rename the app to repair its name first.',
          'Before uploading or binding CSS, verify the target appType through getAppIncludingAecpInfo.json and check that the login identity stays stable during the query. Do not query an admin HTML route. Recognize modern when server appThemeEnable=y and appThemeMode=modern, or when CREATED_WITH_MODERN_THEME=y with explicit modern mode or an unset mode and server-derived AI provenance (including qwenwork). Explicit disabled/legacy facts take precedence. A mode name or host alone is insufficient; missing evidence remains unknown. Configuration readback never proves browser CSS rendering. Legacy or unknown capability requires asking the human about this exact application and reviewed stylesheet scope before --confirm-legacy-app-style; unavailable confirmation means stop before uploading. Prefer page-scoped styles for legacy applications. --disable-custom-theme retains the existing resource URL/name and sets enabled/iframePropagation to boolean false. Never submit an empty style or remove the resource URL. Inspect strict configuration readback. Checking that link#yida-app-custom-theme is absent and CSS is not requested follows builder_path.browser_verification; HTTP success alone is insufficient.',
          'Upload application CSS with --theme-file; the primary color is read from CSS and saved with the theme resource. Edit navigation radius, three border states and selected shadow in design.md, regenerate CSS, then upload; these tokens are not separate update-app flags. Unknown options, missing values and combined --hide-app-nav/--show-app-nav are rejected.',
          'themeUpload records this invocation: target app/environment, source name/bytes/SHA-256, themeColor and resource URL. resourceContentVerified=false means no remote byte comparison. Without --theme-file it is not_requested/uploadedThisRun=false. Unknown upload or failed binding needs readback before another upload; accepted uploads retain their receipt.',
          'One design document and theme CSS cover navigation, application shell, native forms, custom pages and record details. tokens.application-global.appearance.navigation defines navigation surfaces, text and interaction states, logo, groups, search, popups, borders, radius and density. Platform-supported tokens are applied through the active navigation mode; page content consumes the same application theme.',
          'Applications with appThemeEnable=n or appThemeMode=legacy persist side/top/l_shape as ver/hoz/ver and map unsupported white/gray navigation colors to legacy light. Existing legacy layouts and navType are preserved. Unknown theme capability keeps the existing save protocol.',
          'navigationVerification checks requested navTheme/layoutDirection/hideAppNav/logoSource; mismatch is APP_NAVIGATION_NOT_PERSISTED, nonzero, with read-only retries. themeVerification.scope=configuration_readback; operation is bind_resource/update_theme/disable/preserve. preserve is not upload evidence. New themes need an uploaded receipt and matching enabled resource/color. runtimeVerification stays false/not_checked. Browser checks follow builder_path.browser_verification; only a local agent on the user machine may run them. Cloud/sandbox/remote/unknown keep not_checked internal and deliver confirmed results and entry URLs, without default user verification tasks.',
          'themeCompletion.complete requires stable proven modern mode, or legacy mode with scope confirmation, plus matching CSS/color and requested navigation. Unknown/changed mode fails with APP_THEME_CONFIGURATION_INCOMPLETE after read-only retries. Color/navigation-only is partial; preset/disable are separate operations. Never replace requested CSS with colors after a historical redirect. sample is optional; configuration is not rendering proof.',
          'For generated design artifacts, pass themeProfile.navTheme from design.md to --nav-theme. Do not infer it from the business brief or omit it expecting a light default.',
          'Platform preset keys are used independently of --theme-file and --theme-color. Choose --hide-app-nav or --show-app-nav to set navigation visibility.',
        ],
      }),
      command('data-manage-style.guide', ['data-manage-style', 'guide'], 'data-manage-style guide [--json]', 'help.cmd_data_manage_style_guide', {
        managedRun: { scope: 'local', allowedFlags: ['--json'] }, requiresLogin: false, output: 'json',
        args: [{ name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] }],
        notes: ['Default authoring entry: composable change dimensions, existing token consumers, scoped CSS targets and state checks. No style ID, login or file writes. Inspect the actual DOM before use. This guide does not generate or validate a page; list/generate recipes are optional examples, not the capability boundary.'],
      }),
      command('data-manage-style.list', ['data-manage-style', 'list'], 'data-manage-style list [--json]', 'help.cmd_data_manage_style_list', {
        managedRun: { scope: 'local', allowedFlags: ['--json'] }, requiresLogin: false, output: 'text|json',
        args: [{ name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] }],
        notes: ['Optional legacy recipe examples, column emphasis options and layout references. Start with guide for freeform token/CSS authoring; this catalog is not exhaustive and is not required. Custom directions are guidance, not native generate style IDs.'],
      }),
      command('data-manage-style.generate', ['data-manage-style', 'generate'], 'data-manage-style generate --app <appType> --form <formUuid> --style <id> --base-css <theme.css> --output <new.css> [--focus balanced|actions] [--field-id <actualId>]... [--emphasize-field <actualId>]... [--tag-field <selectFieldId>]... [--follow-shell] [--json]', 'help.cmd_data_manage_style_generate', {
        // Value-bearing and repeatable options are validated by the command parser.
        // allowedFlags is reserved for distinct, flag-only local invocations.
        managedRun: { scope: 'local' },
        requiresLogin: false, output: 'text|json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'option', builder_options: ['--app'] },
          { name: 'formUuid', type: 'string', required: true, source: 'option', builder_options: ['--form'] },
          { name: 'style', type: 'string', required: true, source: 'option', builder_options: ['--style'], choices: require('../style/data-manage-presets.json').map(item => item.id) },
          { name: 'baseCss', type: 'file', required: true, source: 'option', builder_options: ['--base-css'] },
          { name: 'output', type: 'file', required: true, source: 'option', builder_options: ['--output'] },
          { name: 'focus', type: 'string', source: 'option', builder_options: ['--focus'], choices: ['balanced', 'actions'], default: 'balanced' },
          { name: 'fieldId', type: 'string', source: 'option', builder_options: ['--field-id'], repeatable: true },
          { name: 'emphasizeField', type: 'string', source: 'option', builder_options: ['--emphasize-field'], repeatable: true },
          { name: 'tagField', type: 'string', source: 'option', builder_options: ['--tag-field'], repeatable: true },
          { name: 'followShell', type: 'boolean', source: 'option', builder_options: ['--follow-shell'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Local-only generation from existing application CSS into a new file. Replaces only the owned app/form block. Preserves business configuration and virtual row geometry. Uses current native navigation selection; repeat actual field IDs for nav-free native views. Shell changes are opt-in. Repeat --emphasize-field for themed column fill, header and weight without an accent line; --tag-field renders uniform SelectField labels, not conditional colors. Targets also supply nav-free field evidence. Regeneration without the flags removes these owned enhancements. Back up before publishing through update-app, read back and verify the actual runtime; generated CSS is not publication or acceptance.'],
      }),
      command('app-theme.runtime', ['app-theme', 'runtime'], 'app-theme runtime <appType> [--json]', 'help.cmd_app_theme_runtime', { managedRun: { scope: 'app', appPosition: 1 },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0 },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Read authenticated application runtime context from getAppRuntimeContext: appType, corpId, agentAppType, appThemeEnable and effective appThemeMode. Verifies target and login identity. Modern Agent capability requires an Agent type plus y/modern. Failed, missing or inconsistent responses stay unverified; never infer runtime state from saved application settings. No isV4 field is provided. Server context verification does not verify browser rendering. No remote or local writes.'],
      }),
      command('app-theme.snapshot', ['app-theme', 'snapshot'], 'app-theme snapshot <appType> --output-dir <new-dir> [--json]', 'help.cmd_app_theme_snapshot', { managedRun: { scope: 'app', appPosition: 1 },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0 },
          { name: 'outputDir', type: 'string', required: true, source: 'option', builder_options: ['--output-dir'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Read-only remote snapshot of application theme settings, runtime theme mode, and icon; archive original CSS bytes and checksums in a fresh local directory. Returns restorableKeys and cannotClearKeys. No page/source backup or icon/mode restore. Before beautification, ensure every planned changed key is restorable and no protected field changes; update-app theme upload may also change icon color. Missing or empty originals cannot be restored by the platform single-config endpoint. CSS fetch requires a direct HTTPS text/css response and sends no Yida credentials. Snapshot is not a server transaction; two matching reads detect changes during collection.'],
      }),
      command('app-theme.restore', ['app-theme', 'restore'], 'app-theme restore <appType> --snapshot <before.json> --expected-current <after.json> [--check | --confirm --output-dir <new-dir>] [--json]', 'help.cmd_app_theme_restore', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app', requiredFlags: ['--confirm'] } },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0 },
          { name: 'snapshot', type: 'string', required: true, source: 'option', builder_options: ['--snapshot'] },
          { name: 'expectedCurrent', type: 'string', required: true, source: 'option', builder_options: ['--expected-current'] },
          { name: 'check', type: 'boolean', source: 'option', builder_options: ['--check'] },
          { name: 'confirm', type: 'boolean', source: 'option', builder_options: ['--confirm'] },
          { name: 'outputDir', type: 'string', source: 'option', builder_options: ['--output-dir'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Default/--check performs no remote writes and returns canRestore plus blockers. --confirm attests to user-authorized rollback and requires a new journal directory. Validate both snapshots, CSS bytes and app/corp/base URL; current theme state must equal the snapshot captured immediately after this run, not a newly captured externally changed baseline. Refuse empty/absent target values, changed protected icon/theme mode, or unavailable/changed original CSS. Restore only allowlisted nonempty theme config values via updateSingleConfig; never update the whole app, reupload CSS, upgrade theme mode, or overwrite business settings. Check tracked state before each write and read it back afterwards. This is not atomic/CAS and cannot exclude all concurrent writes. Partial/unknown outcomes retain a journal and require inspection before retry; verified success covers configuration only, not page appearance.'],
      }),
      command('upgrade-app-theme', ['upgrade-app-theme'], 'upgrade-app-theme <appType> --explicit-request [--confirm | --prepare --output-dir <dir>] [--json]', 'help.cmd_upgrade_app_theme', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_app', requiredFlags: ['--confirm'] } },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0 },
          { name: 'explicitRequest', type: 'boolean', required: true, source: 'option', builder_options: ['--explicit-request'] },
          { name: 'prepare', type: 'boolean', source: 'option', builder_options: ['--prepare'] },
          { name: 'outputDir', type: 'string', source: 'option', builder_options: ['--output-dir'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
          { name: 'confirm', type: 'boolean', source: 'option', builder_options: ['--confirm'] },
        ],
        notes: ['--prepare reads remote schemas/source bundles into a new local backup directory and produces a per-resource migration plan without remote writes; it requires explicit upgrade intent but no mutation confirmation. Before --confirm, use the independent upgrade Skill to prepare/review sources, migrate legacy JSX to Canvas without business/layout changes, and remove verified form-detail style injection. Only mutate after an explicit user request to upgrade an existing app to the modern theme AND an affirmative ask_human reply for that app. These flags attest to both checks; they do not replace human confirmation. If ask_human is unavailable, stop before mutation. The CLI itself checks server-derived agentAppType and app/corp identity before offering any confirmation or preparing backups. agentAppType comes from FROM_BUILDER_AI=y plus BUILDER_AI_SOURCE; source alone or FROM_AI does not qualify. Use the centralized server-derived AI application type check (including web_local). Reject non-AI or unverified apps without offering an upgrade or exposing source fields. Skill guidance and confirmation flags cannot bypass this gate. Do not check V4, appThemeEnable, organization theme gray or upgrade gray. After ask_human approval, migrate legacy navigation layout and colors before persisting CREATED_WITH_MODERN_THEME=y and APP_THEME_MODE=modern, then read all changed settings back. Already modern navigation colors stay unchanged. Report partial/unknown writes on failure. Success verifies configuration only, not page migration or runtime rendering. appUpgradeComplete remains false until the Skill verifies all page/form migrations.'],
      }),
      command('app-online', ['app-online'], 'app-online <appType> [--to-ding-app-center] [--show-app-center]', 'help.cmd_app_online', { managedRun: {'scope':'denied','reason':'scope_not_audited'} }),
      command('app-offline', ['app-offline'], 'app-offline <appType> [--to-ding-app-center] [--show-app-center]', 'help.cmd_app_offline', { managedRun: {'scope':'denied','reason':'scope_not_audited'} }),
      command('app-version', ['app-version'], 'app-version <create|list|rollback|publish> <appType> [version] [options]', 'help.cmd_app_version', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'json',
        notes: ['create accepts --description/--desc/-d. rollback requires a version positional argument. All four actions accept --json; stdout contains one JSON result. rollback and publish require user confirmation through the host permission policy. Managed runs remain denied; never bypass the guard to create a checkpoint.'],
      }),
      command('nav-group', ['nav-group'], 'nav-group <list|create|rename|delete|move|order|auto-order|hide|show> <appType> ...', 'help.cmd_nav_group', { managedRun: {'scope':'actions','actions':{'list':{'scope':'app','appPosition':1},'create':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'rename':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'delete':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'move':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'order':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'auto-order':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'hide':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}},'show':{'scope':'app','appPosition':1,'mutation':{'operation':'update_nav'}}}},
        output: 'json',
        aliases: ['group'],
        examples: [
          'openyida nav-group list APP_XXX --flat',
          'openyida nav-group create APP_XXX "客户管理" --icon auto',
          'openyida nav-group move APP_XXX FORM_XXX --to NAV_XXX',
        ],
        notes: ['create accepts --icon auto|<iconName>. By default it selects a business icon from the group title using the page navigation icon catalog, preserves the created node when updating its icon, and verifies readback. list exposes icon. NAV_GROUP_CREATE_INCOMPLETE is not retry-safe: inspect nextStep before further changes. Existing group icons are not automatically changed.'],
      }),
      command('app-permission', ['app-permission'], 'app-permission <get|set|add|remove|search-user> ...', 'help.cmd_app_permission', { managedRun: {
        scope: 'actions',
        actions: {
          get: { scope: 'app', appPosition: 1 },
          set: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_permission' } },
          add: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_permission' } },
          remove: { scope: 'app', appPosition: 1, mutation: { operation: 'update_app_permission' } }
        }
      },
      output: 'json',
      }),
      command('i18n', ['i18n'], 'i18n <subcommand> [args] [options]', 'help.cmd_i18n', { managedRun: {'scope':'actions','actions':{'config':{'scope':'actions','actions':{'get':{'scope':'app','appPosition':2},'set':{'scope':'app','appPosition':2,'mutation':{'operation':'update_app'}}}},'overview':{'scope':'app','appPosition':1},'check':{'scope':'app','appPosition':1},'languages':{'scope':'app','appPosition':1},'list':{'scope':'app','appPosition':1},'get':{'scope':'app','appPosition':1},'translate':{'scope':'app','appPosition':1},'scan':{'scope':'app','appPosition':1},'source-scan':{'scope':'app','appPosition':1},'source-apply':{'scope':'app','appPosition':1},'status':{'scope':'app','appPosition':1},'upsert':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'set':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'batch-upsert':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'bind':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'delete':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'remove':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'translate-all':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'upgrade':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'apply':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}},'migrate':{'scope':'app','appPosition':1,'mutation':{'operation':'update_app'}}}},
        usageVariants: I18N_COMMAND_USAGES,
        notes: ['Basic Chinese/English configuration and locally supplied copy use platform authorization; additional native languages and platform machine translation require platform entitlement. scan writes a translation plan without changing the app. Edit only entry i18nText, then apply --confirm; migrate applies a legacy scan and marks a complete native-page migration only after readback. Plans bind application, organization, environment and resource snapshots. Use --resources to include app metadata, buttons, notifications, standalone cards and flows. Native single-language fields use --write-locale, without automatic recipient-language switching. Flow updates require a trusted full source baseline and remain disabled or draft. source-scan/source-apply extract and rewrite supported JSX/TSX display text locally; publish separately. Rich text retains HTML/ASL structure and image translations require asset URLs. Writes use one-shot requests, preserve platform errors and verify readback; inspect partial or unknown results before retrying. translate-all submits tasks; --wait and status verify completion and report missing or unchanged copy.'],
        output: 'json',
      }),
      command('export', ['export'], 'export <appType> [output] [--with-workspace]', 'help.cmd_export', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'output', type: 'file', source: 'positional', position: 1 },
          { name: 'with-workspace', type: 'boolean', source: 'option', builder_options: ['--with-workspace'] },
        ],
        notes: ['V2 pages include the complete editable workspace draft automatically. --with-workspace also includes a source-only workspace without page bindings. Import rebuilds target workspace, module and build IDs; it does not publish or migrate business data, permissions or external resources.'],
      }),
      command('import', ['import'], 'import <file> [name] --theme-mode modern|legacy [--json]', 'help.cmd_import', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'json',
        notes: ['Ask the user before rebuilding: upgrade to the latest YiDA theme (recommended; appearance may change), or retain the verified original mode. Pass modern for an upgrade, or the verified original modern/legacy mode to retain it. Missing choice stops before authentication or remote writes. Creation configuration and runtime context must both match before forms are created. Theme verification failure retains the created app ID and blocks blind reruns.',
          'Allocates all forms before saving schemas with the complete UUID mapping. Optional package form.alias and schema formAlias references resolve to real platform IDs; duplicate, missing or conflicting aliases fail before writes. See docs/guides/application-import.md. Interrupted imports retain yida-migration-report.json and block blind reruns until the existing resources have been inspected and the report archived.'],
      }),
    ],
  },
  {
    id: 'form',
    titleKey: 'help.group_form',
    commands: [
      command('create-form.batch', ['create-form', 'batch'], 'create-form batch <appType> <plan.json> [--concurrency 1..4] [--check] [--json]', 'help.cmd_create_form_batch', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'create_form', forbiddenFlags: ['--check'] } },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', required: true, source: 'positional', position: 0, builder_options: ['--app-type'] },
          { name: 'plan', type: 'file', required: true, source: 'positional', position: 1, builder_options: ['--plan'] },
          { name: 'concurrency', type: 'integer', default: 3, source: 'option', builder_options: ['--concurrency'], description: 'Maximum concurrent forms, 1 through 4; default 3.' },
          { name: 'check', type: 'boolean', source: 'option', builder_options: ['--check'], description: 'Validate definitions and dependency groups locally.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Creates independent normal forms concurrently after dependency validation. Each plan item accepts layout (single/double; use Divider fields for headings), theme (default/compact/comfortable), labelAlign (top/left/right), icon and locale, and forwards them to create-form create. References resolve from successful schema readbacks. Existing formUuid entries are read-only reuse. Saves IDs and status beside the plan. Results expose appUrl and formUrl; url remains the compatible form entry. Navigation ordering and shared app configuration follow the batch.',
          'Results distinguish schemaVerified, defaultViewConfigured and defaultViewVerified. Verified field dependencies may continue while a view readback is pending; overall success remains false. verify_pending_default_views returns nextAction as read-only form-view commands with action/target args and executable argv. Compare inspect writableConfigHash with the saved expectedHash; rerunning the unchanged batch only rechecks pending views, without replaying their writes.',
          'verify_pending_schemas retains the original form IDs and returns read-only nextAction commands. Check each target before resuming the unchanged plan. A failed save followed by an unavailable schema does not authorize recreation or schema repair.',
          'For other partial failures, rerun_unchanged_plan reuses successful results and resumes known form IDs; inspect_unknown_write_then_reconcile requires checking uncertain writes before rerunning. View failures retain the form ID; inspect remote state before any repair.'],
      }),
      command('create-form.create', ['create-form', 'create'], 'create-form create <appType> "<formTitle>" <fieldsJsonFile> [--layout single|double] [--theme default|compact|comfortable] [--label-align top|left|right] [--icon auto|<iconName>] [--locale zh_CN|en_US|ja_JP] [--open|--no-open] [--json]', 'help.cmd_create_form', { managedRun: {'scope':'app','appPosition':1,'mutation':{'operation':'create_form'}},
        args: [
          {
            name: 'appType',
            type: 'string',
            required: true,
            source: 'positional',
            position: 0,
            builder_options: ['--app-type', '--appType', '--app_type'],
            description: 'Yida application id, such as APP_XXX.',
          },
          {
            name: 'formTitle',
            type: 'string',
            required: true,
            source: 'positional',
            position: 1,
            display_quote: true,
            builder_options: ['--form-title', '--formTitle', '--form_title', '--name'],
            description: 'Form page title.',
          },
          {
            name: 'fieldsJsonFile',
            type: 'file',
            required: true,
            source: 'positional',
            position: 2,
            builder_options: ['--fields-json-file', '--fields-file', '--fieldsJsonFile', '--fields_json_file', '--fields'],
            inline_json_rejected_options: ['--fields'],
            description: 'Path to field definitions. Editable initialValue accepts {value}, {variable} (currentUser, currentDepartment, today) or {clear:true}.',
          },
          {
            name: 'layout',
            type: 'string',
            required: false,
            source: 'option',
            builder_options: ['--layout'],
            default: 'single',
            values: ['single', 'double'],
            description: 'Form-wide column layout: single or double. Use Divider fields for headings. Numeric aliases 1 and 2 remain accepted by the CLI.',
          },
          {
            name: 'theme',
            type: 'string',
            required: false,
            source: 'option',
            builder_options: ['--theme'],
            default: 'default',
            values: ['default', 'compact', 'comfortable'],
            description: 'Form density preset: default, compact or comfortable; this is not the application visual theme.',
          },
          {
            name: 'labelAlign',
            type: 'string',
            required: false,
            source: 'option',
            builder_options: ['--label-align'],
            default: 'top',
            values: ['top', 'left', 'right'],
            description: 'PC field-label alignment: top, left or right.',
          },
          {
            name: 'icon',
            type: 'string',
            required: false,
            source: 'option',
            builder_options: ['--icon'],
            default: 'auto',
            value_catalog_command_id: 'create-form.icons',
            description: 'Form navigation icon name. Use auto for semantic selection or run create-form.icons for supported values.',
          },
          {
            name: 'contentLocale',
            type: 'string',
            required: false,
            source: 'option',
            builder_options: ['--locale', '--content-locale', '--lang'],
            values: ['zh_CN', 'en_US', 'ja_JP'],
            description: 'Content locale: zh_CN, en_US or ja_JP (normalized locale aliases are also accepted).',
          },
          { name: 'open', type: 'boolean', required: false, source: 'option', builder_options: ['--open'] },
          { name: 'noOpen', type: 'boolean', required: false, source: 'option', builder_options: ['--no-open'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'], description: 'Output the form creation result as JSON.' },
        ],
        canonical: {
          command_id: 'create-form.create',
          path: ['create-form', 'create'],
          argv_template: ['create-form', 'create', '<appType>', '<formTitle>', '<fieldsJsonFile>'],
          display: 'openyida create-form create <appType> "<formTitle>" <fieldsJsonFile>',
          builder: 'openyida commands build create-form.create --app-type <appType> --form-title "<formTitle>" --fields-json-file <fieldsJsonFile> [--layout single|double] [--theme default|compact|comfortable] [--label-align top|left|right] [--icon <iconName>] [--locale zh_CN|en_US|ja_JP] [--open|--no-open] --json',
        },
        deprecatedPatterns: [
          {
            id: 'deprecated.create-form.name-fields-options',
            pattern: 'create-form <appType> --name <formTitle> --fields <fieldsJson>',
            matcher: {
              type: 'argv_shape',
              root: 'create-form',
              app_type_position: 1,
              app_type_must_not_be_known_subcommand: true,
              capture_options: {
                formTitle: ['--name'],
                fields: ['--fields'],
              },
            },
            code: 'CREATE_FORM_DEPRECATED_OPTION_SHAPE',
            reason: 'create-form requires the explicit create subcommand and a fields JSON file path.',
          },
        ],
        repairPatterns: [
          {
            id: 'repair.create-form.name-fields-to-create',
            from: 'create-form <appType> --name <formTitle> --fields <fieldsJson>',
            to: 'create-form create <appType> "<formTitle>" <fieldsJsonFile>',
            note: 'Write the inline --fields JSON to a local file, then pass that file path.',
          },
        ],
        examples: [
          'openyida create-form create APP_XXX "访客登记" .cache/openyida/visitor/fields.json',
          'openyida create-form create APP_XXX "访客登记" .cache/openyida/visitor/fields.json --layout single --theme comfortable --label-align left --icon name-card --locale zh_CN --no-open',
          'openyida commands build create-form.create --app-type APP_XXX --form-title "访客登记" --fields-json-file .cache/openyida/visitor/fields.json --layout single --theme comfortable --label-align left --locale zh_CN --no-open --json',
        ],
        notes: [
          'Creation saves and verifies the first native table view server-side, moving the visible instance title to the last data column while preserving other column visibility/order and view settings. Success includes defaultView with viewUuid, showFields and readbackVerified. A view configuration failure retains the created formUuid and returns read-only nextAction with commandId, action/target args and argv. Inspect the original view; compare writableConfigHash with expectedHash when present. Do not replay an accepted or unknown view write through resume. Use create-form resume only for missing compatible fields. User-specific column settings can be saved afterward using form-view save.',
          'Divider accepts the 23 visible platform styles (none is excluded) through field JSON dividerType, not a CLI flag. Omission falls back to bold-with-thin; invalid supplied styles fail. Choose per business page and keep same-level sections consistent; see summary.core_workflows.full_app_build.divider_style_contract.',
          'Divider colorType defaults to theme. If default bindings are unsuitable for the current theme, use custom with backgroundColor, secondaryColor and titleColor designed together; explicit user color values are not required. These are field JSON properties, not CLI flags. Dark-content and composite-title guidance is advisory, not a new validation or upload/save gate.',
        ],
      }),
      command('create-form.icons', ['create-form', 'icons'], 'create-form icons [--json]', 'help.cmd_list_form_icons', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'json',
        args: [
          {
            name: 'json',
            type: 'boolean',
            required: false,
            source: 'option',
            builder_options: ['--json'],
            default: false,
            description: 'Pretty-print the icon catalog as JSON.',
          },
        ],
        canonical: {
          command_id: 'create-form.icons',
          path: ['create-form', 'icons'],
          argv_template: ['create-form', 'icons', '[--json]'],
          display: 'openyida create-form icons [--json]',
        },
        examples: ['openyida create-form icons --json'],
        aliases: ['create-form list-icons'],
      }),
      command('create-form.draft', ['create-form', 'draft'], 'create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch] [--output <file>] | create-form draft [--draft-file <canvas.json>] (--index|--inspect <fieldIds>)', 'help.cmd_draft_form', {
        usageVariants: [
          'openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch] [--output <file>]',
          'openyida create-form draft [--draft-file <canvas.json>] (--index|--inspect <fieldIds>)',
        ],
        requiresLogin: false,
        managedRun: { scope: 'local' },
        output: 'json',
        args: [
          {
            name: 'draftFile',
            type: 'string',
            source: 'option',
            builder_options: ['--draft-file'],
            description: 'Path to the canvas Schema. Defaults to the host draft when available.',
          },
          {
            name: 'changesJsonOrFile',
            type: 'string',
            source: 'option',
            builder_options: ['--data-file'],
            description: 'Path to the changes file or an inline JSON array. Required when editing.',
          },
          { name: 'mode', type: 'string', source: 'option', builder_options: ['--mode'], choices: ['update', 'rule', 'validation', 'patch'], default: 'update' },
          { name: 'index', type: 'boolean', source: 'option', builder_options: ['--index'], description: 'List field and layout identifiers without reading full properties.' },
          { name: 'inspect', type: 'string', source: 'option', builder_options: ['--inspect'], description: 'Inspect multiple exact field or component IDs separated by commas.' },
          { name: 'output', type: 'string', source: 'option', builder_options: ['--output'], description: 'Write the candidate draft to this file and print only the change summary.' },
        ],
        notes: [
          'Offline only: never reads or writes Yida resources. Without --output the full candidate draft is printed as JSON.',
          'Designer draft mode (OPENYIDA_DESIGNER_DRAFT_FILE set by the host): --draft-file and --output default to the designer draft file, so successive calls refine the same local candidate.',
          '--index and --inspect only read the current draft. They cannot be combined with editing options.',
        ],
        examples: [
          'openyida create-form draft --draft-file canvas.json --data-file changes.json',
          'openyida create-form draft --draft-file canvas.json --data-file changes.json --output canvas.json',
          'openyida create-form draft --draft-file canvas.json --index',
          'openyida create-form draft --draft-file canvas.json --inspect textField_name,numberField_total',
          'openyida create-form draft --draft-file canvas.json --data-file \'[{"action":"add","field":{"type":"TextField","label":"备注"}}]\'',
        ],
        canonical: {
          command_id: 'create-form.draft',
          path: ['create-form', 'draft'],
          argv_template: ['create-form', 'draft', '--draft-file', '<canvas.json>', '--data-file', '<changesJsonOrFile>', '[--mode <mode>]', '[--output <file>]'],
          display: 'openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update|rule|validation|patch] [--output <file>]',
        },
      }),
      command('create-form.validate-fields', ['create-form', 'validate-fields'], 'create-form validate-fields <fieldsJsonOrFile> [--json]', 'help.cmd_validate_form', { managedRun: { scope: 'local' },
        requiresLogin: false,
      }),
      command('create-form.update', ['create-form', 'update'], 'create-form update <appType> <formUuid> (<changesJsonOrFile> | --data-file <changesJsonOrFile>) [--force] [--locale zh_CN|en_US|ja_JP] [--open|--no-open]', 'help.cmd_update_form', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } } }),
      command('create-form.resume', ['create-form', 'resume'], 'create-form resume <appType> <formUuid> <fieldsJsonOrFile> [--require-saved-schema] [--json]', 'help.cmd_update_form', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
        notes: ['--require-saved-schema forbids schema writes and requires all planned fields before configuring the default view. Use get-schema for read-only inspection.', 'Explicit initialValue writes are never replayed. For other save-schema HTTP 5xx failures, read back the latest schema. Accept already-applied fields or retry missing compatible fields once with the latest revision; conflicts and other failures stop. Also saves and verifies server-side default view columns with the visible instance title last. Success includes defaultView, appUrl, formUrl and the compatible url field. A prior default-view failure must first follow its read-only nextAction; resume is not a read-only view verification command.'],
      }),
      command('create-form.patch', ['create-form', 'patch'], 'create-form patch <appType> <formUuid> <patchJsonOrFile> [--force] [--open|--no-open]', 'help.cmd_patch_form', {
        notes: ['Use form-action operations alone to bind didMount, beforeSubmit or afterSubmit. Check eventBindings and readbackVerified.'],
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } } }),
      command('create-form.rule', ['create-form', 'rule'], 'create-form rule <appType> <formUuid> <rulesJsonOrFile> [--open|--no-open]', 'help.cmd_update_form', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } } }),
      command('create-form.validation', ['create-form', 'validation'], 'create-form validation <appType> <formUuid> <validationsJsonOrFile> [--open|--no-open]', 'help.cmd_update_form', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } } }),
      command('add-validation', ['add-validation'], 'add-validation <appType> <formUuid> --field <labelOrId> --type <phone|regex|idCard|email|...> [--message <text>]', 'help.cmd_update_form', { managedRun: { scope: 'denied', reason: 'scope_not_audited' } }),
      command('create-form.bind-datasource', ['create-form', 'bind-datasource'], 'create-form bind-datasource <appType> <formUuid> <fieldLabelOrId> <dataSourceJsonOrFile> [--open|--no-open]', 'help.cmd_update_form', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } } }),
      command('create-form.add-option', ['create-form', 'add-option'], 'create-form add-option <appType> <formUuid> <fieldLabel> <option1> [option2] ...', 'help.cmd_update_form', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } } }),
      command('list-forms', ['list-forms'], 'list-forms <appType> [--keyword <text>]', 'help.cmd_list_forms', { managedRun: { scope: 'app', appPosition: 0 },
        examples: ['openyida list-forms APP_XXX --keyword 客户'],
      }),
      command('aggregate-table', ['aggregate-table'], 'aggregate-table <list|create-empty|inspect|preview|save|publish|status|query> <appType> ...', 'help.cmd_aggregate_table', { managedRun: {
        scope: 'actions',
        actions: {
          list: { scope: 'app', appPosition: 1 },
          inspect: { scope: 'app', appPosition: 1 },
          preview: { scope: 'app', appPosition: 1 },
          status: { scope: 'app', appPosition: 1 },
          query: { scope: 'app', appPosition: 1 },
          'create-empty': { scope: 'app', appPosition: 1, mutation: { operation: 'create_report' } },
          save: { scope: 'app', appPosition: 1, mutation: { operation: 'create_report' } },
          publish: { scope: 'app', appPosition: 1, mutation: { operation: 'create_report' } }
        }
      },
      output: 'json',
      }),
      command(...printTemplateCommand),
      command('form-view', ['form-view'], 'form-view <list|inspect|save|create|order|rename|add-button> <appType> <formUuid> [viewUuid] [--config <file>] [--name <title>] [--button <buttonUuid>] [--with-config] [--expected-hash <hash>] [--backup <file>] [--replace] [--json]', 'help.cmd_form_view', {
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true, enum: ['list', 'inspect', 'save', 'create', 'order', 'rename', 'add-button'] },
          { name: 'appType', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 2, required: true },
          { name: 'viewUuid', type: 'string', source: 'positional', position: 3 },
          optionArg('config', 'file', '--config'), optionArg('name', 'string', '--name'),
          optionArg('button', 'string', '--button'), optionArg('withConfig', 'boolean', '--with-config'),
          optionArg('expectedHash', 'string', '--expected-hash', 'Use inspect configHash for stale-edit protection; writableConfigHash is only for readback verification.'),
          optionArg('backup', 'file', '--backup'), optionArg('replace', 'boolean', '--replace'), optionArg('json', 'boolean', '--json'),
        ],
        managedRun: { scope: 'actions', actions: {
          list: { scope: 'app', appPosition: 1 },
          inspect: { scope: 'app', appPosition: 1 },
          save: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          create: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          order: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          rename: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          'add-button': { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
        } },
        output: 'json',
        examples: ['openyida form-view list APP_XXX FORM_XXX --with-config --json', 'openyida form-view save APP_XXX FORM_XXX VIEW_XXX --config view-patch.json --json', 'openyida form-view rename APP_XXX FORM_XXX VIEW_XXX --name "Pending orders" --json', 'openyida form-view add-button APP_XXX FORM_XXX VIEW_XXX --button BUTTON_XXX --json'],
        notes: ['Reads native multiViewInfos and per-view staticConfig/defaultConfig. Saves a recursive object patch; arrays, filter and dataRange replace. --replace restores full staticConfig/defaultConfig and requires --expected-hash. showFields controls visibility and order, widths controls pixel widths, lockFieldIds controls frozen columns, filter controls default filtering, staticConfig.columnFilter controls available fields. Backups precede mutations and success requires readback. --expected-hash detects stale edits; the platform has no atomic compare-and-swap. Personal browser view settings can override published defaults. create adds a table view; order requires every existing view UUID exactly once. rename updates a native view name in place. add-button appends an existing button from the data form to the action column. No delete operation.',
          'inspect returns configHash for stale-edit protection and writableConfigHash for comparing an accepted save against expectedHash. Only known derived timestamps and button i18n fields are normalized. Readback failures return stale/mismatch status, bounded difference paths/types and read-only nextAction argv. Do not replay accepted or unknown writes.'],
      }),
      command('form-detail', ['form-detail'], 'form-detail <inspect|layout|publish|enable|disable|relations|verify> <appType> <formUuid> [--config <file>] [--instance <id>] [--dry-run | --apply <fingerprint>] [--json]', 'help.cmd_form_detail', {
        managedRun: { scope: 'actions', actions: {
          inspect: { scope: 'app', appPosition: 1 },
          verify: { scope: 'denied', reason: 'scope_not_audited' },
          layout: { scope: 'denied', reason: 'scope_not_audited' },
          relations: { scope: 'denied', reason: 'scope_not_audited' },
          publish: { scope: 'denied', reason: 'scope_not_audited' },
          enable: { scope: 'denied', reason: 'scope_not_audited' },
          disable: { scope: 'denied', reason: 'scope_not_audited' },
        } },
        output: 'json',
        examples: ['openyida form-detail inspect APP_XXX FORM-XXX --json', 'openyida form-detail layout APP_XXX FORM-XXX --config layout.json --dry-run'],
        notes: ['Preview every change and confirm its fingerprint. Relations apply immediately to both default and custom details. See docs/guides/form-detail.md.'],
      }),
      command('custom-button', ['custom-button'], 'custom-button <list|inspect|options|create|update|delete> <appType> <formUuid> [buttonUuid] [--config <file>] [--expected-hash <hash>] [--backup <file>] [--yes] [--json]', 'help.cmd_custom_button', {
        managedRun: { scope: 'actions', actions: {
          list: { scope: 'app', appPosition: 1 },
          inspect: { scope: 'app', appPosition: 1 },
          options: { scope: 'app', appPosition: 1 },
          create: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          update: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          delete: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
        } },
        output: 'json',
        examples: ['openyida custom-button options APP_XXX FORM_XXX --json', 'openyida custom-button create APP_XXX FORM_XXX --config button.json --json'],
        notes: ['Manages native form custom buttons: edit current fields, fill an associated form, invoke a published manual custom-button flow (type 6), or open a page. options reads eligible fields, conditions, forms, flows and display locations. Updates merge action properties and translations; arrays and permissionConfig replace. Changing action type, fillType or urlType requires a complete new actionConfig. Saves back up first and verify by readback; writes are never replayed automatically. delete permanently removes the button definition and requires --yes and --expected-hash from inspect. This differs from removing a display reference. Platform permissions, edition limits, 10-button limit, and completed-process restrictions still apply. No runtime button execution. See docs/guides/custom-buttons.md.'],
      }),
      command('form-message', ['form-message'], 'form-message <list|inspect|options|create|update|delete> <appType> <formUuid> [messageId] [--config <file>] [--expected-hash <hash>] [--backup <file>] [--yes] [--json]', 'help.cmd_form_message', {
        managedRun: { scope: 'actions', actions: {
          list: { scope: 'app', appPosition: 1 },
          inspect: { scope: 'app', appPosition: 1 },
          options: { scope: 'app', appPosition: 1 },
          create: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          update: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
          delete: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form', formUuidPosition: 2 } },
        } },
        output: 'json',
        examples: ['openyida form-message options APP_XXX FORM_XXX --json', 'openyida form-message create APP_XXX FORM_XXX --config message.json --json'],
        notes: ['Manages native form-level message notification bindings, not application settings, custom-page messaging or integration automation. list and inspect preserve native configurations. create and update currently support verified immediate events for ordinary forms and seven native templates; scheduled and process-node writes are rejected until their rule and process context can be verified. The platform exposes no independent enable/disable state, so deletion is the only supported removal action and requires --yes plus the current inspect hash. Writes back up first, detect concurrent changes and require readback; requests are never replayed automatically. Saving a binding does not send a test message or prove delivery. See docs/guides/form-messages.md.'],
      }),
      command('get-schema', ['get-schema'], getCommandParameters('get-schema').usage, 'help.cmd_get_schema', { taskConcurrency: { kind: 'read', forbiddenFlags: ['--output-dir', '--output', '-o', '--canvas-source-dir'] }, managedRun: { scope: 'app', appPosition: 0 },
        usageVariants: getCommandParameters('get-schema').usage.split(' | ').map(value => 'openyida ' + value),
        examples: [
          'openyida get-schema APP_XXX FORM_XXX --field-map-json',
          'openyida get-schema APP_XXX --resolve-forms \'[{"formUuid":"FORM-A","fields":["金额"]},{"formUuid":"FORM-B","fields":["状态"]}]\'',
          'openyida get-schema APP_XXX FORM_XXX --canvas-source-dir .cache/openyida/page-snapshot --json',
        ],
        notes: [
          '--resolve-forms resolves selected fields on exact form IDs under one application. Repeated form IDs share a fetch. It returns successes and failed forms separately without writing files.',
          'For a single page with one editable YidaCodeCanvas, --canvas-source-dir saves schema.json and page.canvas.jsx in a new local directory and prints their paths as JSON. It cannot be combined with batch, field or analysis modes. Existing paths are preserved.',
        ],
      }),
      command('check-prd-completeness', ['check-prd-completeness'], 'check-prd-completeness (<prd.md> [--build-manifest <file>] | --build-spec <build-context.json> [--build-manifest <file>] | --manifest-only --build-manifest <file>) --app-type <appType> [--json]', 'help.cmd_check_prd_completeness', { managedRun: { scope: 'app', appParser: 'prd-completeness' },
        args: [
          { name: 'prd', type: 'file', source: 'positional', position: 0, description: 'Plan/legacy PRD. Mutually exclusive with --build-spec and --manifest-only.' },
          { name: 'buildSpec', type: 'file', source: 'option', builder_options: ['--build-spec'], description: 'Optional legacy Fast context; mutually exclusive with PRD/--manifest-only.' },
          { name: 'manifestOnly', type: 'boolean', source: 'option', builder_options: ['--manifest-only'], description: 'Fast final check with build-manifest resource IDs and optional theme/navigation settings. Requires --build-manifest; no prebuild JSON or PRD needed.' },
          { name: 'appType', type: 'string', source: 'option', builder_options: ['--app-type', '--appType', '--app_type'], required: true },
          { name: 'buildManifest', type: 'file', source: 'option', builder_options: ['--build-manifest', '--manifest'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        output: 'json',
        notes: ['Fast uses --manifest-only --build-manifest <file> for final readback after resources exist; no planning document or prebuild spec is required. This reads actual resource IDs and declared settings. Verify business rules and roles separately.', 'Legacy Fast accepts --build-spec build-context.json instead of Markdown; the inputs are mutually exclusive. Uses resources/pages, navigationVisibility and applicationTheme with the same live readback and build-manifest checks. Declared roles, fields and business rules do not prove implementation or authorization.', 'Checks resource counts and optional build-manifest.assetExecution recorded intervals. Include materialize.assetTasks and taskState records plus businessWork startedAt/endedAt; missing dispatch proof, missing overlap or assets before business in synchronous fallback produces needs_review. This is record consistency, not independent verification of host events.', 'Checks declared navigation and theme settings through live readback. navigationVisibility verifies PC/mobile menu hiding by page ID. pageNavigation verifies the saved standalone page setting and custom entry. appConfig.hideAppNav verifies application navigation. applicationTheme verifies the selected brand color, custom CSS registration and navigation tone. Open the entry separately to verify default routes and browser appearance.'],
      }),
      command('check-design', ['check-design'], 'check-design <design.md> [--prd <prd.md>] [--base-dir <dir>] [--json]', 'help.cmd_check_design', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
        notes: ['Checks 26 text/surface pairs with alpha compositing and a 4.5:1 minimum. Known failures return DESIGN_THEME_CONTRAST_LOW with token names and ratios; paletteContrast.unresolved remains unverified; browser review follows builder_path.browser_verification and is limited to a local agent on the user machine. Disabled colors and decorative swatches are excluded. Gradients, images and local component CSS need visual verification. Theme generation with a complete design document uses the same check and never silently recolors the project.', 'paletteContrast.surfaceHierarchy reports similar navigation, workspace and content surfaces using a 1.1 near-equality heuristic, not a WCAG threshold. Findings require review of rendered boundaries, spacing and typography; they do not block valid monochrome designs or recolor themes. Both review-required and runtime-check-required need browser verification. Fast theme output includes the same surfaceHierarchy report.', 'Local validation failures include repair.inputHash/errorHash. Do not retry unchanged inputs and arguments; stop after two repair attempts with the same error set. CLI reports diagnostics without persisting retry counters.', 'Checks declared iconSystem.colorPairs against resolved design tokens. Each pair has a unique name, foreground, background and an opaque surface when the background is translucent. Icon contrast must reach 3:1; JSON iconContrast reports the checked pairs. Unsupported colors and missing surfaces fail rather than count as verified. This does not inspect browser styles, inherited opacity, gradients or undeclared icon colors.'],
        args: [
          { name: 'design', type: 'file', source: 'positional', position: 0, required: true },
          { name: 'prd', type: 'file', source: 'option', builder_options: ['--prd'] },
          { name: 'baseDir', type: 'string', source: 'option', builder_options: ['--base-dir'], description: 'Project root for PRD designFile references; defaults to the current working directory. Input file arguments remain relative to the working directory.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
      }),
      command('er', ['er'], 'er <appType> [--format mermaid|json] [--output file] [--include-system] [--include-pages]', 'help.cmd_er', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'text|json',
      }),
      command('create-page', ['create-page'], 'create-page <appType> "<name>" [--mode dashboard] [--hide-nav] [--locale zh_CN|en_US|ja_JP] [--open|--no-open]', 'help.cmd_create_page', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'create_page' } },
        output: 'text|json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'pageName', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'mode', type: 'string', source: 'option', builder_options: ['--mode'], description: 'default or dashboard.' },
          { name: 'hideNav', type: 'boolean', source: 'option', builder_options: ['--hide-nav', '--hide-navigation', '--no-nav'] },
          { name: 'renderNav', type: 'string', source: 'option', builder_options: ['--render-nav', '--is-render-nav', '--isRenderNav'], description: 'Compatibility alias: false hides navigation, true retains the default. Accepts true/false, 1/0, yes/no, y/n; last navigation option wins.' },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale', '--content-locale', '--lang'], description: 'Content locale: zh_CN, en_US or ja_JP (also accepts normalized locale aliases).' },
          { name: 'open', type: 'boolean', source: 'option', builder_options: ['--open'] },
          { name: 'noOpen', type: 'boolean', source: 'option', builder_options: ['--no-open'] },
        ],
        notes: [
          'Returns a JSON result with progress text; there is no command-specific --json flag. pageId is the created page formUuid.',
          '--hide-nav updates the created page and reads its configuration back, with at most one repair write. navigationVerification contains requestedRenderNav, renderNav (boolean|null), verified and attempts. Read renderNav first; use isRenderNav only when renderNav is absent. URL query parameters are not readback evidence.',
          'Without --hide-nav: hideNavRequested=false, hideNav=false, chromeless=false and navigationVerification=null. With --hide-nav: hideNav reports the readback result (null if unknown); chromeless=true and the hidden-navigation URL require verified=true.',
          'Unverified hiding exits nonzero with success=false, pageCreated=true, pageId and CREATE_PAGE_NAVIGATION_NOT_VERIFIED. Use recovery.command/args and recovery.verifyCommand/verifyArgs on that existing page. Never repeat create-page to repair navigation.',
        ],
      }),
      command('create-portal', ['create-portal'], 'create-portal <appType> "<name>" [--locale zh_CN|en_US|ja_JP] [--open|--no-open]', 'help.cmd_portal_create', {
        managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'create_page' } }, output: 'text|json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'pageName', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale'] },
          { name: 'open', type: 'boolean', source: 'option', builder_options: ['--open'] },
          { name: 'noOpen', type: 'boolean', source: 'option', builder_options: ['--no-open'] },
        ],
        notes: ['Use only when users explicitly request a native YiDA portal or explicitly rule out custom pages for that portal. General portal, homepage and workbench requests use create-page and Canvas. On CREATE_PAGE_PORTAL_NOT_VERIFIED, use recovery.command and recovery.args to verify the created page before retrying.'],
      }),
      command('datav.templates', ['datav', 'templates'], 'datav templates <appType> [--page <value>] [--page-size <value>] [--json]', 'help.cmd_datav_templates', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'page', type: 'string', source: 'option', builder_options: ['--page'] },
          { name: 'page-size', type: 'string', source: 'option', builder_options: ['--page-size'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Returns one page of DataV templates; templateId is passed to create --template. Does not authorize DataV data access.'],
      }),
      command('datav.create', ['datav', 'create'], 'datav create <appType> <name> [--template <value>] [--locale <value>] [--wait-seconds <value>] [--json]', 'help.cmd_datav_create', {
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'create_page' } }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'name', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'template', type: 'string', source: 'option', builder_options: ['--template'] },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale'] },
          { name: 'wait-seconds', type: 'string', source: 'option', builder_options: ['--wait-seconds'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Explicit native DataV requests only. A pending or unverified create returns the existing formUuid and an inspect recovery command. Do not repeat creation. Default wait is 15 seconds, maximum 60. No implicit entitlement changes or authorization.'],
      }),
      command('datav.inspect', ['datav', 'inspect'], 'datav inspect <appType> <formUuid> [--json]', 'help.cmd_datav_inspect', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Verifies formType datav and reads asynchronous creation readiness; returns YiDA-hosted designer and preview URLs without DataV share tokens.'],
      }),
      command('datav.components', ['datav', 'components'], 'datav components <appType> <formUuid> [--component <value>] [--category <value>] [--search <value>] [--json]', 'help.cmd_datav_components', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'component', type: 'string', source: 'option', builder_options: ['--component'] },
          { name: 'category', type: 'string', source: 'option', builder_options: ['--category'] },
          { name: 'search', type: 'string', source: 'option', builder_options: ['--search'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Reads the DataV catalogue through the selected YiDA screen. --component uses a catalogue name and returns its configuration/data/event definitions. Catalogue presence does not verify entitlements or installed commercial packages. Categories: chart, analysis, map, info, table, control, media, other. No mutation or publication.'],
      }),
      command('datav.config', ['datav', 'config'], 'datav config <appType> <formUuid> [--component <value>] [--json]', 'help.cmd_datav_config', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'component', type: 'string', source: 'option', builder_options: ['--component'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Reads saved canvas and layer styles; --component uses a real layer ID. Excludes data values and share settings and redacts credentials. No script evaluation. Read-only: not a complete import/backup format.'],
      }),
      command('datav.data', ['datav', 'data'], 'datav data <appType> <formUuid> --component <value> [--json]', 'help.cmd_datav_data', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'component', type: 'string', source: 'option', required: true, builder_options: ['--component'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Reads an existing layer source interface bound to a native YiDA dataset. Returns its yidaQuery and expectedHash; excludes credentials, storage authentication and data values.'],
      }),
      command('datav.configure-data', ['datav', 'configure-data'], 'datav configure-data <appType> <formUuid> --component <value> --query-file <value> --expected-hash <value> [--json]', 'help.cmd_datav_configure_data', {
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_page', formUuidPosition: 2 } }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'component', type: 'string', source: 'option', required: true, builder_options: ['--component'] },
          { name: 'query-file', type: 'string', source: 'option', required: true, builder_options: ['--query-file'] },
          { name: 'expected-hash', type: 'string', source: 'option', required: true, builder_options: ['--expected-hash'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Updates only yidaQuery on an existing native YiDA source interface, retaining dataset identity and authentication. Checks the current hash immediately before one PUT and verifies readback; no automatic retry, publication, layer creation or atomic server-side compare-and-swap. Runtime data and visuals require separate verification.'],
      }),
      command('datav.copy', ['datav', 'copy'], 'datav copy <appType> <formUuid> <name> [--locale <value>] [--wait-seconds <value>] [--json]', 'help.cmd_datav_copy', {
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'create_page' } }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'name', type: 'string', source: 'positional', position: 2, required: true },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale'] },
          { name: 'wait-seconds', type: 'string', source: 'option', builder_options: ['--wait-seconds'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Copies a ready native DataV screen within the same app. Pending creation retains the new formUuid for inspect recovery. No automatic replay on uncertain writes.'],
      }),
      command('datav.rename', ['datav', 'rename'], 'datav rename <appType> <formUuid> <name> [--locale <value>] [--json]', 'help.cmd_datav_rename', {
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_page', formUuidPosition: 2 } }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'name', type: 'string', source: 'positional', position: 2, required: true },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Renames a ready screen and verifies the title readback; preserves other language titles except zh_CN, which the platform requires for the DataV backing name.'],
      }),
      command('datav.publish', ['datav', 'publish'], 'datav publish <appType> <formUuid> --confirm [--json]', 'help.cmd_datav_publish', {
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'publish_page', formUuidPosition: 2, requiredFlags: ['--confirm'] } }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'confirm', type: 'boolean', source: 'option', required: true, builder_options: ['--confirm'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Requires an explicit publication request and --confirm. The platform saveScreen endpoint publishes and enables the DataV screen with token-protected access. Does not accept layout JSON. publishAccepted and enableRequested report the accepted operation; preview verification of layout and data remains required.'],
      }),
      command('portal.catalog', ['portal', 'catalog'], 'portal catalog [componentName] [--json]', 'help.cmd_portal_catalog', {
        managedRun: { scope: 'local' }, requiresLogin: false, output: 'json',
        args: [{ name: 'componentName', type: 'string', source: 'positional', position: 0 }, { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] }],
      }),
      command('portal.inspect', ['portal', 'inspect'], 'portal inspect <appType> <formUuid> [--editable] [--json]', 'help.cmd_portal_inspect', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'editable', type: 'boolean', source: 'option', builder_options: ['--editable'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
      }),
      command('portal.configure', ['portal', 'configure'], 'portal configure <appType> <formUuid> <file> [--expected-revision <revision>] [--dry-run] [--json]', 'help.cmd_portal_configure', {
        permission: actionDependentPermission({ preauthorized_actions: ['--dry-run', 'apply configuration'] }),
        managedRun: { scope: 'app', appPosition: 1, sourcePosition: 3, mutation: { operation: 'update_page', formUuidPosition: 2, forbiddenFlags: ['--dry-run'] } },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'file', type: 'file', source: 'positional', position: 2, required: true },
          { name: 'expectedRevision', type: 'string', source: 'option', builder_options: ['--expected-revision'], description: 'Required when saving.' },
          { name: 'dryRun', type: 'boolean', source: 'option', builder_options: ['--dry-run'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Adds or patches configured tiles against the current portal schema. Preserves untouched tiles, theme fields and actions. Optional theme values patch the portal page. Set mobileOrder to visible tile keys or fieldIds, or desktop to follow grid order. Use portal catalog for supported props and portal inspect --editable to start from an existing portal. A saved schema readback verifies persistence. Render and interaction checks happen in the portal.',
          'Only native theme bindings treat requested null and an omitted readback field as inheritance. Zero values and topPcImg={} remain distinct. An unchanged inherited configuration is not saved again. PORTAL_READBACK_UNVERIFIED includes details.stage (read or compare) and mismatches[].path for comparisons; inspect the same portal before retrying an accepted write.'],
      }),
      command('build-page', ['build-page'], 'build-page <sourceFile> [--output file|--write]', 'help.cmd_build_page', { managedRun: { scope: 'local' }, requiresLogin: false }),
      command('check-page', ['check-page'], 'check-page <src> [--compat] [--json]', 'help.cmd_check_page', { taskConcurrency: { kind: 'page', sourcePosition: 0 }, managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
        args: [
          { name: 'src', type: 'file', source: 'positional', position: 0, required: true },
          { name: 'compat', type: 'boolean', source: 'option', builder_options: ['--compat', '--modern'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Local source validation, including form-open-container checks for recognized form links and drawer structure. Fails with CHECK_PAGE_FAILED and per-rule diagnostics. Dynamic interactions still require runtime verification.'],
      }),
      command('compile', ['compile'], 'compile <src> [--canvas] [--compat] [--skip-lint] [--strict-theme|--allow-fixed-brand] [--json]', 'help.cmd_compile', { taskConcurrency: {'kind':'page','sourcePosition':0}, managedRun: {'scope':'local'},
        requiresLogin: false,
        output: 'text|json',
        args: [
          { name: 'src', type: 'file', source: 'positional', position: 0, required: true },
          { name: 'strictTheme', type: 'boolean', source: 'option', builder_options: ['--strict-theme'] },
          { name: 'allowFixedBrand', type: 'boolean', source: 'option', builder_options: ['--allow-fixed-brand'] },
          { name: 'canvas', type: 'boolean', source: 'option', builder_options: ['--canvas'] },
          { name: 'compat', type: 'boolean', source: 'option', builder_options: ['--compat', '--modern'] },
          { name: 'skipLint', type: 'boolean', source: 'option', builder_options: ['--skip-lint'], description: 'Legacy JSX lint only; does not bypass Canvas compilation checks.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Local validation failures include repair.inputHash/errorHash. Do not retry unchanged inputs and arguments; stop after two repair attempts with the same error set. CLI reports diagnostics without persisting retry counters.', 'Canvas compilation checks theme provider mounting, theme reads before the provider is active, module-level theme context declarations, fixed ConfigProvider brand colors, and known navigation destinations missing appType. Extract canvas-theme and canvas-navigation before coding. Form actions also require the maintained form-open-container fragment, hook and rendered container. Fixed brand colors remain in the source and are returned in warnings even with --json; --strict-theme blocks them and --allow-fixed-brand preserves them. These flags are Canvas-only and mutually exclusive. Dynamic colors, resource identity and runtime rendering still require verification.'],
      }),
      command('publish', ['publish'], 'publish <src> <appType> <formUuid> [--health-check] [--force] [--canvas] [--compat] [--skip-lint] [--fix-theme] [--strict-theme] [--allow-fixed-brand] [--auto-nav-order] [--open|--no-open] [--json]', 'help.cmd_publish', { taskConcurrency: {'kind':'page','sourcePosition':0,'appPosition':1,'formPosition':2,'forbiddenFlags':['--auto-nav-order','--open']}, managedRun: {'scope':'app','appPosition':1,'sourcePosition':0,'mutation':{'operation':'publish_page','formUuidPosition':2}},
        args: [
          { name: 'src', type: 'file', source: 'positional', position: 0, required: true },
          { name: 'appType', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 2, required: true },
          { name: 'fixTheme', type: 'boolean', source: 'option', builder_options: ['--fix-theme'], description: 'Canvas only: remove fixed brand overrides after verifying a mounted theme provider; compile before writing source. Never prompts for stdin.' },
          { name: 'healthCheck', type: 'boolean', source: 'option', builder_options: ['--health-check', '--check'] },
          { name: 'force', type: 'boolean', source: 'option', builder_options: ['--force'], description: 'Override target checks; does not bypass Canvas compilation checks.' },
          { name: 'strictTheme', type: 'boolean', source: 'option', builder_options: ['--strict-theme'] },
          { name: 'allowFixedBrand', type: 'boolean', source: 'option', builder_options: ['--allow-fixed-brand'] },
          { name: 'canvas', type: 'boolean', source: 'option', builder_options: ['--canvas'] },
          { name: 'compat', type: 'boolean', source: 'option', builder_options: ['--compat', '--modern'] },
          { name: 'skipLint', type: 'boolean', source: 'option', builder_options: ['--skip-lint'], description: 'Legacy JSX lint only; does not bypass Canvas compilation checks.' },
          { name: 'autoNavOrder', type: 'boolean', source: 'option', builder_options: ['--auto-nav-order'] },
          { name: 'open', type: 'boolean', source: 'option', builder_options: ['--open'] },
          { name: 'noOpen', type: 'boolean', source: 'option', builder_options: ['--no-open'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Canvas publishing runs the same theme and form-open-container structure checks as compile before login or remote writes. --force does not bypass Canvas compilation checks. --health-check verifies saved content; inspect the actual page for runtime behavior. Fixed brand overrides are preserved with structured warnings by default. --strict-theme blocks them; --allow-fixed-brand conflicts with --strict-theme and --fix-theme. --fix-theme requires the migrated controls to be inside a mounted CanvasThemeProvider and compiles before writing. Unproven dynamic render paths require manual migration. No stdin prompts.', 'Publishing reads persisted page navigation by default without a new flag. With renderNav=false, url and standaloneUrl use the clean /custom/<formUuid> route, with no navigation query parameters; workbenchUrl remains available. Unknown or visible navigation returns standaloneUrl=null; inspect navigationVerification and navigationWarning. A navigation read failure does not undo publication or prove standalone readiness. Configure scoped service frontend pages persistently before publishing; get-form-config can recover the verified URL without republishing.'],
      }),
      command('update-form-config', ['update-form-config'], 'update-form-config <appType> <formUuid> <true|false|keep> "<title>" [--locale zh_CN|en_US|ja_JP]', 'help.cmd_update_form_config', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_form_config', formUuidPosition: 1 } },
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'isRenderNav', type: 'string', source: 'positional', position: 2, required: true, description: 'true, false or keep; use false for hide-navigation recovery.' },
          { name: 'title', type: 'string', source: 'positional', position: 3, required: true },
          { name: 'locale', type: 'string', source: 'option', builder_options: ['--locale', '--content-locale', '--lang'] },
        ],
        notes: ['The page write API accepts isRenderNav; keep reads renderNav first and falls back to the returned isRenderNav only when renderNav is absent. URL isRenderNav is a separate per-open parameter, not persistence evidence. A successful write acknowledgement is not navigation readback. Follow with get-form-config <appType> <formUuid> --json; inspect renderNav, falling back to isRenderNav only when renderNav is absent.'],
      }),
      command('get-form-config', ['get-form-config'], 'get-form-config <appType> <formUuid> [--json]', 'help.cmd_get_form_config', { taskConcurrency: {'kind':'read'}, managedRun: { scope: 'app', appPosition: 0 },
        output: 'json',
        args: [
          { name: 'appType', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'formUuid', type: 'string', source: 'positional', position: 1, required: true },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
        ],
        notes: ['Navigation readback uses renderNav first, falling back to isRenderNav only when renderNav is absent. true/false booleans and strings are recognized; missing or invalid values remain unknown. --json includes the raw configuration; the default summary preserves both navigation fields when present. For a confirmed display page, both outputs include url, workbenchUrl, standaloneUrl and navigationVerification. Only persisted renderNav=false returns a clean custom standaloneUrl; visible or unknown navigation returns standaloneUrl=null. Route construction does not verify publication or viewer permissions.'],
      }),
    ],
  },
  {
    id: 'data',
    titleKey: 'help.group_data',
    commands: [
      command('data', ['data'], 'data <query|get|batch-create|batch-update|batch-delete|create|update|delete|execute|transfer|seed|import|export|download> <resource> <appType> [args] [options]', 'help.cmd_data', {
        usageVariants: DATA_COMMAND_USAGES,
        managedRun: { scope: 'actions', actions: {
          'batch-create': { scope: 'actions', actions: { form: { scope: 'denied', reason: 'private_batch_plan' } } },
          'batch-update': { scope: 'actions', actions: { form: { scope: 'denied', reason: 'private_batch_plan' } } },
          'batch-delete': { scope: 'actions', actions: { form: { scope: 'denied', reason: 'private_batch_plan' } } },
          query: { scope: 'actions', actions: {
            form: { scope: 'app', appPosition: 2 }, subform: { scope: 'app', appPosition: 2 },
            process: { scope: 'app', appPosition: 2 }, 'operation-records': { scope: 'app', appPosition: 2 },
            tasks: { scope: 'app', appPosition: 2 },
            'process-tasks': { scope: 'app', appPosition: 2 },
            'form-history': { scope: 'app', appPosition: 2 },
            'modify-task': { scope: 'denied', reason: 'native_modify_task' },
            'import-task': { scope: 'denied', reason: 'native_excel_task' },
            'export-task': { scope: 'denied', reason: 'native_excel_task' },
          } },
          import: { scope: 'actions', actions: { form: { scope: 'denied', reason: 'native_excel_file' } } },
          export: { scope: 'actions', actions: { form: { scope: 'denied', reason: 'native_excel_task' } } },
          download: { scope: 'actions', actions: { 'export-task': { scope: 'denied', reason: 'native_excel_file' } } },
          get: { scope: 'actions', actions: {
            form: { scope: 'app', appPosition: 2 },
            process: { scope: 'app', appPosition: 2 },
          } },
          create: { scope: 'actions', actions: {
            form: { scope: 'app', appPosition: 2, mutation: { operation: 'create_form_data', formUuidPosition: 3 } },
            process: { scope: 'app', appPosition: 2, mutation: { operation: 'create_form_data', formUuidPosition: 3 } },
          } },
          seed: { scope: 'actions', actions: {
            form: { scope: 'app', appPosition: 2,
              mutation: { operation: 'create_form_data', formUuidPosition: 3, forbiddenFlags: ['--check'] } },
            process: { scope: 'app', appPosition: 2,
              mutation: { operation: 'create_form_data', formUuidPosition: 3, forbiddenFlags: ['--check'] } },
          } },
          update: { scope: 'actions', actions: {
            subform: { scope: 'app', appPosition: 2,
              mutation: { operation: 'update_form_data', formUuidPosition: 3, requiredFlags: ['--confirm-plan'] } },
            form: { scope: 'app', appPosition: 2, mutation: { operation: 'update_form_data', formUuidOption: '--form-uuid' } },
            process: { scope: 'app', appPosition: 2, mutation: { operation: 'update_form_data', formUuidOption: '--form-uuid' } },
          } },
          delete: { scope: 'actions', actions: {
            form: { scope: 'app', appPosition: 2, mutation: { operation: 'delete_form_data', formUuidPosition: 3 } },
          } },
          execute: { scope: 'actions', actions: {
            task: { scope: 'app', appPosition: 2, mutation: { operation: 'execute_task', formUuidOption: '--form-uuid' } },
          } },
          transfer: { scope: 'actions', actions: {
            task: { scope: 'denied', reason: 'scope_not_audited' },
          } },
        } },
        output: 'json',
        noteKeys: ['help.data_notes', 'query_data.approver_query_help', 'data_seed.notes', 'data_seed.optional_notes'],
        args: [
          optionArg('batchFile', 'file', '--batch-file', 'Ordinary business batch JSON. Preview freezes IDs and per-record changes.'),
          optionArg('plan', 'string', '--plan', 'SHA-256 digest of the frozen batch plan.'),
          optionArg('confirmCount', 'integer', '--confirm-count', 'Confirm the full preview target count, including unchanged records.'),
          optionArg('execution', 'string', '--execution', 'Batch update only: native Excel (default) or explicitly selected per-record patches.'),
          optionArg('confirmUpload', 'integer', '--confirm-upload', 'Authorize uploading N rows for matching only, after local preview.'),
          optionArg('confirmBatchUpdate', 'integer', '--confirm-batch-update', 'Confirm the number of remaining records to update after preview.'),
          optionArg('confirmDeleteCount', 'integer', '--confirm-delete-count', 'Confirm the number of remaining records to delete.'),
          optionArg('confirmBatchDelete', 'boolean', '--confirm-batch-delete', 'Explicitly authorize deletion of the frozen batch targets.'),
          optionArg('resume', 'boolean', '--resume', 'Reconcile pending requests and continue unattempted rows of the confirmed plan.'),
          optionArg('status', 'boolean', '--status', 'Reconcile a batch receipt without issuing writes.'),
          optionArg('page', 'integer', '--page', 'Query page, starting at 1.'),
          optionArg('file', 'file', '--file', 'import form: one local .xlsx workbook.'),
          optionArg('mappingFile', 'file', '--mapping-file', 'import form: JSON object mapping sheet headers to live field IDs.'),
          optionArg('columns', 'string', '--columns', 'export form: comma-separated field IDs, in workbook column order.'),
          optionArg('recordUuid', 'string', '--record-uuid', 'Batch modification ID from the selected modify-task list page. Requires --detail-status.'),
          optionArg('detailStatus', 'string', '--detail-status', 'Modification result to inspect with --record-uuid: SUCCESS or FAIL.'),
          optionArg('detailPage', 'integer', '--detail-page', 'Page of modification details, independent of the list page.'),
          optionArg('sequence', 'string', '--sequence', 'Native Excel operation ID.'),
          optionArg('output', 'file', '--output', 'download export-task: destination for the resulting .xlsx workbook.'),
          optionArg('executeExpressions', 'boolean', '--execute-expressions', 'import form: enable native business expression execution.'),
          optionArg('executePageExpressions', 'boolean', '--execute-page-expressions', 'import form: enable the native page formula path.'),
          optionArg('size', 'integer', '--size', 'Query page size, at most 100; defaults depend on the query.'),
          optionArg('all', 'boolean', '--all', 'query form: collect pages up to --max-pages; inspect complete and incompleteReason before treating the result as complete.'),
          optionArg('maxPages', 'integer', '--max-pages', 'Page limit for query form --all or process --current-approver.'),
          optionArg('searchJson', 'string', '--search-json', 'Form/process query conditions as JSON; exclusive with --search-file.'),
          optionArg('searchFile', 'file', '--search-file', 'Form/process query conditions file; exclusive with --search-json.'),
          optionArg('dynamicOrder', 'string', '--dynamic-order', 'query form: native field ordering as JSON.'),
          { name: 'resolveAliases', type: 'boolean', source: 'option', builder_options: ['--resolve-aliases', '--resolve-alias', '--component-aliases'], description: 'Resolve configured component aliases against the target form schema.' },
          optionArg('idsOnly', 'boolean', '--ids-only', 'query form/process: use the native instance-ID query endpoint.'),
          optionArg('instId', 'string', '--inst-id', 'Form instance ID; required for get/update/delete form and query subform or form-history.'),
          optionArg('formUuid', 'string', '--form-uuid', 'Target form ID for operations without a positional formUuid.'),
          optionArg('noHydrateSubforms', 'boolean', '--no-hydrate-subforms', 'Form reads: skip fetching additional subform pages.'),
          optionArg('dataJson', 'string', '--data-json', 'Write payload as JSON; exclusive with --data-file.'),
          optionArg('dataFile', 'file', '--data-file', 'Write payload file; exclusive with --data-json.'),
          optionArg('expectFormName', 'string', '--expect-form-name', 'Required write gate: verified target form name.'),
          optionArg('expectFormType', 'string', '--expect-form-type', 'Write gate: receipt for ordinary forms, process for workflows; seed derives the type.'),
          optionArg('deptId', 'string', '--dept-id', 'create form/process: submission department ID.'),
          optionArg('dryRun', 'boolean', '--dry-run', 'Preview task transfer without submitting.'),
          optionArg('apply', 'string', '--apply', 'Task transfer preview fingerprint. Requires --confirm.'),
          optionArg('confirm', 'boolean', '--confirm', 'Required by delete form and confirmed task transfer.'),
          optionArg('tableFieldId', 'string', '--table-field-id', 'query/update subform: subform field ID or configured alias.'),
          optionArg('complete', 'boolean', '--complete', 'Read every editable subform row with a verified row ID, version and timestamp.'),
          optionArg('confirmPlan', 'string', '--confirm-plan', 'Apply the exact subform patch preview identified by planHash.'),
          optionArg('confirmDelete', 'string', '--confirm-delete', 'Comma-separated row IDs. Must match the preview deletion set exactly.'),
          optionArg('processCode', 'string', '--process-code', 'create/seed process: verified process definition code.'),
          optionArg('processInstId', 'string', '--process-inst-id', 'Workflow instance ID for get/update process, task and operation-record operations.'),
          optionArg('taskId', 'string', '--task-id', 'Task ID: required for execute task; optional for transfer or process queries.'),
          optionArg('currentApprover', 'string', '--current-approver', 'query process: user ID whose pending instances are queried.'),
          optionArg('count', 'boolean', '--count', 'query process --current-approver: count matching instances.'),
          optionArg('instanceStatus', 'string', '--instance-status', 'Native process status; task-query support depends on type and transport.'),
          optionArg('approvedResult', 'string', '--approved-result', 'query process: native approval result.'),
          optionArg('toUserId', 'string', '--to-user-id', 'transfer task: destination user ID.'),
          optionArg('remark', 'string', '--remark', 'Task comment or native import label used for reconciliation.'),
          optionArg('outResult', 'string', '--out-result', 'execute task: AGREE or DISAGREE.'),
          optionArg('noExecuteExpressions', 'string', '--no-execute-expressions', 'execute task: native expression execution switch, such as y.'),
          optionArg('type', 'string', '--type', 'query tasks: todo, created, done or cc; submitted aliases created.'),
          optionArg('transport', 'string', '--transport', 'query tasks: app-v1 (default) or explicit app-query.'),
          optionArg('keyword', 'string', '--keyword', 'query tasks: task keyword.'),
          optionArg('normalized', 'boolean', '--normalized', 'query tasks: return items, total, page and pageSize.'),
          optionArg('processCodes', 'string', '--process-codes', 'query tasks: process codes as JSON; support depends on type and transport.'),
          optionArg('originators', 'string', '--originators', 'query tasks with app-query: originator IDs as JSON.'),
          optionArg('instanceCreateFrom', 'number', '--instance-create-from', 'app-query tasks: instance created since (Unix ms).'),
          optionArg('instanceCreateTo', 'number', '--instance-create-to', 'app-query tasks: instance created until (Unix ms).'),
          optionArg('taskCreateFrom', 'number', '--task-create-from', 'app-query tasks: task created since (Unix ms).'),
          optionArg('taskCreateTo', 'number', '--task-create-to', 'app-query tasks: task created until (Unix ms).'),
          optionArg('json', 'boolean', '--json', 'JSON output.'),
          optionArg('originatorId', 'string', '--originator-id', 'query form/process: originator user ID.'),
          optionArg('createFrom', 'number', '--create-from', 'Form/process created since (Unix ms).'),
          optionArg('createTo', 'number', '--create-to', 'Form/process created until (Unix ms).'),
          optionArg('modifiedFrom', 'number', '--modified-from', 'Form/process modified since (Unix ms).'),
          optionArg('modifiedTo', 'number', '--modified-to', 'Form/process modified until (Unix ms).'),
          optionArg('taskFinishFrom', 'number', '--task-finish-from', 'app-query done tasks: finished since (Unix ms).'),
          optionArg('taskFinishTo', 'number', '--task-finish-to', 'app-query done tasks: finished until (Unix ms).'),
          optionArg('carbonCreateFrom', 'number', '--carbon-create-from', 'app-query cc tasks: copied since (Unix ms).'),
          optionArg('carbonCreateTo', 'number', '--carbon-create-to', 'app-query cc tasks: copied until (Unix ms).'),
          { name: 'verifyWrite', type: 'boolean', source: 'option', builder_options: ['--verify-write'],
            description: 'Form and process create/update: live-schema payload preflight and submitted-field readback after one write.' },
          { name: 'useLatestVersion', type: 'string', source: 'option', builder_options: ['--use-latest-version'],
            description: 'update form: explicit y/n choice, default n. y uses native single-record edit with explicit version/optimistic lock and forces field/version readback. Null clears reject before writing.' },
          { name: 'recordsFile', type: 'file', source: 'option', builder_options: ['--records-file'],
            description: 'seed form/process: JSON array of 1–30 schema-shaped records. Process seeds require --process-code and a published originator-only approval flow. Receipt saved beside this file.' },
          { name: 'timezone', type: 'string', source: 'option', builder_options: ['--timezone'],
            description: 'seed form/process: fixed UTC offset for date strings without an offset, default +08:00.' },
          { name: 'check', type: 'boolean', source: 'option', builder_options: ['--check'],
            description: 'seed form/process: validate records locally; import form: verify native Excel preview and mapping without submitting an import task.' },
        ],
        notes: [
          'For ordinary forms, query form-history reads visible changes to one instance. Query modify-task lists batch modifications. Use --record-uuid and --detail-status together on the original list page for detail rows.',
          'Ordinary data query form --all returns complete for the requested range starting at --page, fetchedCount for returned rows and sourceTotalCount for the latest valid declared total (null if unknown). totalCount retains its legacy fallback and does not prove completeness. success=true with complete=false is a partial result: inspect incompleteReason and do not use it as a full-data total. This is pagination coverage, not a server snapshot. Use analysis queries or native reports for business aggregation.',
          'Form detail reads with a known formUuid may hydrate truncated subforms. Only a complete, larger read replaces inline rows. _openyidaHydratedSubforms records replacements; _openyidaIncompleteSubforms retains the original rows and identifies fields, counts and incomplete reasons. Verify those fields before claiming full subform coverage.',
          '--verify-write is opt-in for form and process create/update, and mandatory when update form explicitly requests --use-latest-version y. Date-clearing updates always verify native field values and the original version. It validates supplied field IDs, optional configured aliases, scoped subform references and supported value formats before writing, then reads the same instance and compares submitted fields. Upgrade requests additionally verify the instance against the observed published version. Labels are suggestions only; ambiguous aliases and unsupported formats fail before writing. ID/count alone is not field verification. Readback failure or mismatch exits nonzero, preserves the form or process instance ID, candidate IDs and mutationAccepted, and never repeats the write. Existing identity/permission gates and managed-run scope remain unchanged. Verification covers submitted business values, not all application acceptance criteria or server-side business rules. See docs/guides/form-version-update.md.',
          'data update subform previews append, update by rowId and delete by rowId from --data-file. Apply with --confirm-plan and, for deletion, --confirm-delete. Managed runs cannot delete rows. Only editable ordinary forms are eligible. Read back uncertain writes without retrying.',
          'Ordinary form updates read record edit permission and native edit-schema field behaviors before writing. Only verified NORMAL fields are accepted; readonly, hidden, disabled, unknown or dynamically unverifiable fields reject the entire update. Restricted subform replacements require the native editor. This CLI preflight does not replace server-side authorization.',
          'Clear existing top-level DateField values by submitting only their field IDs with JSON null to data update form. This uses one native partial edit with the original instance form version and gmtModified optimistic lock, never global ignoreEmpty=n. Readback is mandatory and compares cleared dates, original version and other returned native fields. Required dates, mixed updates, subform date clears, version upgrades and unreadable snapshots fail before writing. Hidden or omitted fields are not inferred; verification.scope=returned_native_fields. Unknown writes and failed verification retain the instance ID and must not be replayed. See docs/guides/form-version-update.md.',
          'Application tasks: data query tasks <appType> --type todo|created|done|cc [--normalized] [--transport app-v1|app-query]. submitted remains an alias of created. --normalized returns items/total/page/pageSize with native detail targets; an unknown total is null. app-v1 is the compatible default; only cc adds --process-codes and --instance-status. Explicit app-query fixes appKeys to the target app and supports the per-kind filters in task-center capabilities: --originators, --process-codes, --instance-create-from/to, --task-create-from/to, --task-finish-from/to, --carbon-create-from/to. Date values are Unix milliseconds. Unsupported filters and caller scope/identity overrides are rejected; transports never silently fall back.',
          'Each condition uses key (field ID), componentName, type, operator and value. Query types: TextField/TextareaField/TableField TEXT; NumberField/RateField/DateField/CascadeDateField DOUBLE; RadioField/SelectField/CheckboxField/MultiSelectField/DepartmentSelectField ARRAY; EmployeeField/CascadeSelectField/CitySelectField STRING; ImageField/AttachmentField TEXT.',
          'Ordinary form searchFormDatas accepts AND condition arrays via --search-json/--search-file. DateField: type DOUBLE, is/is_not, value ""; zero is filled. Query range endpoints as DateField with .start/.end: both empty means unfilled, both filled means complete.',
          'Use synchronized NumberField counts (eq 0/gt 0) for any filled endpoint, multi-choice options or subform rows; maintain every write entry and backfill history. --resolve-aliases supports rangeAlias.start/.end and parentId aliases. Use server pagination and dynamicOrder. Guide: yida-skills/references/query-condition-guide.md; sample: yida-data-management empty-query.',
        ],
        examples: [
          'openyida data seed form APP_XXX FORM_XXX --expect-form-name 客户 --records-file .cache/openyida/data-import/customers.json --timezone +08:00 --json',
          'openyida data seed process APP_XXX FORM_XXX --process-code TPROC_XXX --expect-form-name 申请 --records-file .cache/openyida/data-import/applications.json --json',
          'openyida data query process APP_XXX FORM_XXX --current-approver USER_ID --count',
          'openyida data query form APP_XXX FORM_XXX --page 1 --size 20 --search-json \'[{"key":"dateField_due","componentName":"DateField","type":"DOUBLE","operator":"is","value":""}]\'',
          'openyida data create form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --data-json \'{"textField_name":"客户 A","dateField_followUp":1787932800000}\'',
          'openyida data update form APP_XXX --form-uuid FORM_XXX --inst-id FINST_XXX --expect-form-name 客户 --expect-form-type receipt --data-json \'{"dateField_followUp":null}\' --json',
          'openyida data delete form APP_XXX FORM_XXX --inst-id FINST_XXX --expect-form-name 客户 --expect-form-type receipt --confirm --json',
          'openyida data query process-tasks APP_XXX --process-inst-id PINST_XXX --json',
          'openyida data transfer task APP_XXX --process-inst-id PINST_XXX --form-uuid FORM_XXX --to-user-id USER_ID --expect-form-name "Approval form" --expect-form-type process --json',
        ],
      }),
      command('task-center', ['task-center'], 'task-center <todo|created|done|cc|proxy|capabilities|link|scaffold|options|inspect|count> [--spec <file.json> --output <file.canvas.jsx>] [options]', 'help.cmd_task_center', {
        requiresLogin: false,
        managedRun: { scope: 'actions', actions: {
          capabilities: { scope: 'local', allowedFlags: ['--json'] },
          link: { scope: 'local', allowedFlags: ['--scope', '--type', '--base-url', '--mode', '--json'] },
          scaffold: { scope: 'local' },
          options: { scope: 'app', appPosition: 1 },
          inspect: { scope: 'app', appPosition: 1 },
          count: { scope: 'app', appPosition: 1 },
        } },
        output: 'json',
        examples: [
          'openyida task-center capabilities --json',
          'openyida task-center link APP_XXX --scope app --type todo --base-url https://tenant.aliwork.com --json',
          'openyida task-center link --scope corp --type cc --base-url https://tenant.aliwork.com --json',
          'openyida task-center count --scope corp --type created --json',
          'openyida task-center options APP_XXX --type originators --keyword 张 --json',
          'openyida task-center inspect APP_XXX --process-inst-id INSTANCE_REPLACE --form-uuid FORM_REPLACE --json',
          'openyida task-center inspect APP_XXX --process-inst-id INSTANCE_REPLACE --history --task-id TASK_REPLACE --json',
          'openyida task-center count APP_XXX --type todo --transport app-query --filters-json \'{"keyword":"采购"}\' --json',
          'openyida task-center scaffold --spec workflow-spec.json --output project/pages/src/progress.canvas.jsx',
        ],
        notes: ['link generates a native app or corporation task-center pageUrl and DingTalk AppLink without opening a browser or writing platform resources. --scope app|corp is required; app requires appType, corp rejects appType. --base-url allows offline URL generation; otherwise the active auth environment supplies the origin. --mode defaults to auto: browser pages stay in the browser and DingTalk pages use native openLink with ddtab=true; generating a link cannot detect a future page visitor environment. Explicit dingtalk mode adds ddtab=true. count --scope corp uses app-query with appKeys=[]; explicit --scope app defaults to app-query, while legacy count without --scope retains app-v1 compatibility. Scope must be clarified with the user when ambiguous. Published utilities expose openPage(url, {mode: auto|dingtalk|browser}), taskCenterLink and openTaskCenter. DingTalk mode never silently falls back to a browser. capabilities describes application task kinds, filters, lookup options, workflow read models and scaffold specs. inspect <appType> --process-inst-id ID [--history] [--task-id ID] reads authorized process progress and optional history; taskResult matches a task, without asserting visitor ownership. count <appType> --type KIND [--transport app-query] [--filters-json JSON] reads one list record and its server total; unknown totals stay null. Neither read command requires a custom-page choice. The tasks scaffold selects fields, filterFields and optional expandProcess; the progress view exports ProcessProgressSection for a real linked instance. options <appType> --type originators|processes|forms --keyword TEXT --size N --json reads current-visitor lookup candidates. scaffold creates a new local Canvas page only after an explicit custom-page request or affirmative ask_human choice, recorded as customPage.source and confirmed=true. A generic task-center request or Fast mode does not provide that choice. Pages use the current visitor and existing application theme; CLI credentials are never embedded. Global queries remain unavailable in application-bound managed runs.'],
      }),
      command('basic-info', ['basic-info'], 'basic-info <overview|commodity|grant|capacity|quota|abs-path|dataflow|i18n|domain>', 'help.cmd_basic_info', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'json',
      }),
      command('read-dingtalk-doc', ['read-dingtalk-doc'], 'read-dingtalk-doc <docUrl> [--output <file>] [--json]', 'help.cmd_read_dingtalk_doc', { managedRun: { scope: 'selected_input', inputType: 'ding_doc', inputField: 'docUrl' },
        output: 'text|json',
      }),
      command('read-dingtalk-tingji', ['read-dingtalk-tingji'], 'read-dingtalk-tingji <taskUuid> [--json]', 'help.cmd_read_dingtalk_tingji', { managedRun: { scope: 'selected_input', inputType: 'tingji', inputField: 'taskUuid' },
        output: 'json',
      }),
      command('get-permission', ['get-permission'], 'get-permission <appType> <formUuid> [--package-uuid <packageUuid>] [--package-type <FORM_PACKAGE_VIEW|FORM_PACKAGE_START>] [--check-matrix] [--json]', 'help.cmd_get_permission', { managedRun: { scope: 'app', appPosition: 0 }, noteKeys: ['permission_scope.matrix_notice'] }),
      command('save-permission', ['save-permission'], 'save-permission <appType> <formUuid> [--package-type <FORM_PACKAGE_VIEW|FORM_PACKAGE_START>] [--package-uuid <packageUuid>|--create --name <name>] [--data-permission <json>] [--action-permission <json>] [--field-permission <json>] [--members <userIds>|--roles <roleIds>|--all-members|--matrix <json>] [--confirm-member-replace] [--conditions-file <conditions.json>] [--owner-field <fieldId>] [--field-access <fieldId:view|edit|hidden|encrypt>] [--field-default <access>] [--dry-run]', 'help.cmd_save_permission', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_form_permission', formUuidPosition: 1, forbiddenFlags: ['--dry-run'] } },
        noteKeys: ['permission_scope.options_help', 'permission_scope.overlap_notice'],
        examples: [
          'openyida get-permission APP_XXX FORM_XXX --json',
          'openyida save-permission APP_XXX FORM_XXX --package-uuid PACKAGE_XXX --data-permission \'{"dataRange":"ORIGINATOR"}\'',
        ],
      }),
      command('permission-verify', ['permission-verify'], 'permission-verify <appType> --plan <file> [--subject <alias> | --compare <receipt1> <receipt2> ...] [--json]', 'permission_verify.description', {
        managedRun: { scope: 'denied', reason: 'scope_not_audited' }, output: 'json',
        notes: ['The hidden shorthand checks UI visibility. Set pageResponse, listResponse, apiField and apiListField explicitly to require data protection.'],
      }),
      command('permission-manage', ['permission-manage'], 'permission-manage <copy|rename|delete> <appType> <formUuid> <packageUuid> [--name <name>] [--package-type <type>] [--dry-run] [--confirm]', 'permission_manage.description', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, permission: actionDependentPermission({ preauthorized_actions: ['copy', 'rename', '--dry-run'], ask_actions: ['delete'] }), output: 'json' }),
      command('matrix', ['matrix'], 'matrix <list|detail|references|rows|create|update|delete|upsert-rows|delete-rows> [matrixId] [--file config.json] [--page 1] [--limit 20] [--expect hash] [--dry-run] [--confirm]', 'matrix_manage.description', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, permission: actionDependentPermission({ preauthorized_actions: ['list', 'detail', 'references', 'rows', 'create', 'update', 'upsert-rows', '--dry-run'], ask_actions: ['delete', 'delete-rows'] }), output: 'json' }),
      command('corp-manager', ['corp-manager'], 'corp-manager <search-user|list|add|remove|address-book> ...', 'help.cmd_corp_manager', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, output: 'json' }),
      command('agent-center', ['agent-center'], 'agent-center <list|create|update|cancel|range|search-user> ...', 'help.cmd_agent_center', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, output: 'json' }),
    ],
  },
  {
    id: 'process',
    titleKey: 'help.group_process',
    commands: [
      command('configure-process', ['configure-process'], 'configure-process <appType> <formUuid> <definition> [processCode] [--replace] [--json]', 'help.cmd_configure_process', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_process', formUuidPosition: 1 } },
        resultReuse: { mode: 'non_replayable_write', inputs: ['definition'], onInputChange: 'read_back_and_confirm_new_update', reason: 'May create and publish a new process version; --replace is not an idempotency key.' },
        examples: ['openyida configure-process APP_XXX FORM_XXX .cache/openyida/process/process-with-actions.json'],
      }),
      command('process.draft', ['process', 'draft'], 'process draft --draft-file <canvas.json> --data-file <changesJsonOrFile> --kind <approval_flow|logic_flow> [--app-type <appType>] [--selected <nodeIds>] [--output <file>] [--summary-only] | process draft [--draft-file <canvas.json>] [--kind <approval_flow|logic_flow>] (--outline|--index|--inspect <nodeIds>) | process draft < request.json', 'help.cmd_process_draft', {
        usageVariants: [
          'openyida process draft --draft-file <canvas.json> --data-file <changesJsonOrFile> --kind <approval_flow|logic_flow> [--app-type <appType>] [--selected <nodeIds>] [--output <file>] [--summary-only]',
          'openyida process draft [--draft-file <canvas.json>] [--kind <approval_flow|logic_flow>] (--outline|--index|--inspect <nodeIds>)',
          'openyida process draft',
        ],
        managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'json',
        args: [
          { name: 'draftFile', type: 'string', source: 'option', builder_options: ['--draft-file'], description: 'Canvas JSON file or inline object. Required in file mode.' },
          { name: 'changesJsonOrFile', type: 'string', source: 'option', builder_options: ['--data-file'], description: 'Changes JSON file or inline array. Required when editing in file mode.' },
          { name: 'kind', type: 'string', source: 'option', builder_options: ['--kind'], choices: ['approval_flow', 'logic_flow'], description: 'Designer kind. Required in file mode.' },
          { name: 'appType', type: 'string', source: 'option', builder_options: ['--app-type'], description: 'Application ID used to compile automation nodes.' },
          { name: 'selectedNodeIds', type: 'string', source: 'option', builder_options: ['--selected'], description: 'Comma-separated node IDs for focus.' },
          { name: 'outline', type: 'boolean', source: 'option', builder_options: ['--outline'], description: 'Summarize the current canvas without editing it.' },
          { name: 'index', type: 'boolean', source: 'option', builder_options: ['--index'], description: 'List node IDs and positions without full node configuration.' },
          { name: 'inspect', type: 'string', source: 'option', builder_options: ['--inspect'], description: 'Inspect multiple exact node IDs separated by commas.' },
          { name: 'summaryOnly', type: 'boolean', source: 'option', builder_options: ['--summary-only'], description: 'Print only the diff summary and written path. Requires a draft output file.' },
          { name: 'output', type: 'string', source: 'option', builder_options: ['--output'], description: 'Write the candidate draft to this file and print only the outline and diff summary.' },
        ],
        notes: [
          'Offline only: never reads or writes Yida resources. Without --output the full candidate draft is printed as JSON.',
          'Designer draft mode (OPENYIDA_DESIGNER_DRAFT_FILE set by the host): --draft-file, --output, --kind and --app-type default to the host designer context, so successive calls refine the same local candidate. The outline and index mark selected nodes.',
        ],
        canonical: {
          command_id: 'process.draft',
          path: ['process', 'draft'],
          argv_template: ['process', 'draft', '--draft-file', '<canvas.json>', '--data-file', '<changesJsonOrFile>', '--kind', '<kind>', '[--app-type <appType>]', '[--selected <nodeIds>]', '[--output <file>]', '[--summary-only]'],
          display: 'openyida process draft --draft-file <canvas.json> --data-file <changesJsonOrFile> --kind <approval_flow|logic_flow> [--app-type <appType>] [--selected <nodeIds>] [--output <file>] [--summary-only]',
        },
        examples: [
          'openyida process draft --draft-file canvas.json --data-file changes.json --kind approval_flow',
          'openyida process draft --draft-file canvas.json --kind approval_flow --outline',
          'openyida process draft --draft-file canvas.json --kind approval_flow --index',
          'openyida process draft --draft-file canvas.json --kind logic_flow --inspect lookup,notice',
          'openyida process draft < request.json',
        ],
      }),
      command('create-process', ['create-process'], 'create-process <appType> <formTitle> <fieldsJsonFile> <processDefinitionFile> [--replace] [--json] | create-process <appType> --formUuid <formUuid> <processDefinitionFile> [--replace] [--json] | create-process <appType> <formTitle> <fieldsJsonFile> --seed-template [--json] | create-process <appType> --formUuid <formUuid> --seed-template [--json]', 'help.cmd_create_process', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'create_process' } },
        output: 'json',
        noteKeys: ['help.create_process_notes'],
        examples: [
          'openyida create-process APP_XXX "Approval Form" .cache/openyida/process/fields.json .cache/openyida/process/process-with-actions.json',
          'openyida create-process APP_XXX --formUuid FORM_XXX .cache/openyida/process/process-with-actions.json',
          'openyida create-process APP_XXX "Approval Form" .cache/openyida/process/fields.json --seed-template --json',
        ],
      }),
      command('ai-form-setting', ['ai-form-setting'], 'ai-form-setting <get|fields|models|enable|disable|save> <appType> ...', 'help.cmd_ai_form_setting', { managedRun: {
        scope: 'actions',
        actions: {
          get: { scope: 'app', appPosition: 1 },
          fields: { scope: 'app', appPosition: 1 },
          models: { scope: 'app', appPosition: 1 },
          enable: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form_config' } },
          disable: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form_config' } },
          save: { scope: 'app', appPosition: 1, mutation: { operation: 'update_form_config' } }
        }
      },
      output: 'json',
      aliases: ['ai-approve', 'aiFormSetting'],
      }),
      command('process.preview', ['process', 'preview'], 'process preview <appType> ...', 'help.cmd_process_preview', { managedRun: { scope: 'app', appPosition: 1 } }),
      command('process.fields', ['process', 'fields'], 'process fields <appType> <formUuid> [--json]', 'help.cmd_process_fields', {
        managedRun: { scope: 'app', appPosition: 1 },
        permission: permission('allow', 'read', { reason: 'Read-only process designer field diagnostics.' }),
        output: 'json',
      }),
      command('process.action', ['process', 'action'], 'process action <appType> <formUuid> <processInstId> [options]', 'help.cmd_process_action', {
        managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        permission: actionDependentPermission({ preauthorized_actions: ['--dry-run', '--verify', '--verify-return'], ask_actions: ['--apply'] }),
        parameters: {
          flags: ['--action <withdraw|transfer|return|add-sign>', '--task-id <id>', '--remark <text>', '--to-user-id <ids>',
            '--target-activity-id <id>', '--route <restart|resume>', '--trigger-rule <yes|no>', '--position <before|after>',
            '--multi-approve <all|or>', '--dry-run', '--apply <fingerprint> --confirm', '--verify <receipt>', '--verify-return <oldTaskId|record-ID>', '--json'],
          notes: ['Read without an action. Preview a single action first, then obtain explicit confirmation and reuse its arguments and fingerprint within five minutes. Never retry an uncertain mutation. Verify a receipt read-only, or check the edit entry as the originator with --verify-return.'],
        },
        output: 'json',
      }),
      command('process.edit', ['process', 'edit'], 'process edit <appType> <formUuid> [--patch-file <path>] [options]', 'help.cmd_process_edit', {
        managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        permission: actionDependentPermission({ preauthorized_actions: ['--dry-run'], ask_actions: ['--save', '--publish'] }),
        parameters: {
          flags: ['--dry-run', '--patch-file <path>', '--save --expect <hash>', '--publish <draftId> --expect <hash>', '--json'],
          notes: ['Use --dry-run without a file to inspect node IDs. Save requires local Chromium with Playwright and the matching preview hash. Publish only a verified draft with its own hash.'],
        },
        output: 'json',
      }),
      command('process.change-approver', ['process', 'change-approver'], 'process change-approver <appType> <formUuid> <nodeId> --from <userId> --to <userId> [options]', 'help.cmd_process_change_approver', {
        managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        permission: actionDependentPermission({ preauthorized_actions: ['--dry-run'], ask_actions: ['--save', '--publish'] }),
        parameters: {
          flags: ['--dry-run', '--save --expect <hash>', '--publish <draftId> --expect <hash>', '--json'],
          notes: ['Save uses the native designer in local Chromium and requires a resolvable Playwright installation. Use viewFingerprint for save and publishFingerprint for publish.'],
        },
        output: 'json',
      }),
    ],
  },
  {
    id: 'share',
    titleKey: 'help.group_share',
    commands: [
      command('verify-short-url', ['verify-short-url'], getCommandParameters('verify-short-url').usage, 'help.cmd_verify_url', { managedRun: { scope: 'app', appPosition: 0 } }),
      command('save-share-config', ['save-share-config'], getCommandParameters('save-share-config').usage, 'help.cmd_save_share', { managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_share_config', formUuidPosition: 1 } } }),
      command('get-page-config', ['get-page-config'], 'get-page-config <appType> <formUuid>', 'help.cmd_get_page_config', { managedRun: { scope: 'app', appPosition: 0 } }),
      command('externalize-form', ['externalize-form'], 'externalize-form <appType> <formUuid> [--schema-file file]', 'help.cmd_externalize_form', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'json|markdown',
      }),
    ],
  },
  {
    id: 'report',
    titleKey: 'help.group_report',
    commands: [
      command('create-report', ['create-report'], getCommandParameters('create-report').usage, 'help.cmd_create_report', { managedRun: {'scope':'app','appPosition':0,'mutation':{'operation':'create_report', forbiddenFlags: ['--check']}},
        permission: actionDependentPermission({ preauthorized_actions: ['--check', 'default'] }),
        notes: ['Use filters[].type=dateRange for native day ranges. linkTo scopes filters to chart indexes or unique titles. clickLinkTo enables same-cube filtering from a pie or interactive analysis card to explicit targets. The analysis-card-report-linked-bar sample calls analysis.select with the source row.',
          '--check validates chart structure, compiled analysis source, six-column layout and real cube fields without creating/saving a report. It requires login for metadata and does not verify runtime queries. Normal creation runs the same preflight.', 'Charts require cubeCode and real query field codes. In object configurations, omitted filters enables automatic filters; filters=[] disables them. filters must be an array of objects; invalid values fail with CREATE_REPORT_FILTERS_INVALID and a field path. Explicit filters retain their labels and links. Automatic filters from different data sources with the same label include the chart title; repeated titles receive numeric suffixes.'],
      }),
      command('append-chart', ['append-chart'], getCommandParameters('append-chart').usage, 'help.cmd_append_chart', { notes: ['Resolve clickLinkTo targets only within this appended group.'], managedRun: { scope: 'app', appPosition: 0, mutation: { operation: 'update_report', formUuidPosition: 1 } } }),
      command('report.inspect', ['report', 'inspect'], getCommandParameters('report.inspect').usage, 'help.cmd_report_inspect', { notes: ['Read native date ranges and click sources, then match linkedFilters[].paramId against the source cid and data set.'], managedRun: {'scope':'app','appPosition':1}, output: 'json', resultReuse: { mode: 'read_only', invalidateAfter: 'observed_remote_mutation', source: 'current_server_schema_and_query_probes' } }),
      command('report.datasets', ['report', 'datasets'], 'report datasets <appType> [--keyword <text>] [--page <n>] [--page-size <n>] [--json]', 'report_runtime.datasets_description', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        resultReuse: { mode: 'read_only', invalidateAfter: 'observed_remote_mutation', source: 'current_source_app_dataset_catalog' },
        notes: ['Read-only YIDA_FORM catalog, default page 1 / page-size 50; keyword is filtered by the server. Follow hasMore with an explicit next page; never assumes the first page is complete. Uses the current identity and application context. Does not create, synchronize or publish a dataset/report.'],
      }),
      command('report.fields', ['report', 'fields'], 'report fields <appType> <cubeCode> [--json]', 'report_runtime.fields_description', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
        resultReuse: { mode: 'read_only', invalidateAfter: 'observed_remote_mutation', source: 'current_source_app_dataset_model' },
        notes: ['One verified cubeCode per call. Preserves fieldCode, cubeCode, types, hierarchy path and date grains; never substitutes UI node IDs or guesses _value fields. Tenant comes from the current login, not a CLI override. Empty/missing models and failed/malformed responses are errors; no native report resource is required or changed.'],
      }),
      command('report.edit', ['report', 'edit'], getCommandParameters('report.edit').usage, 'report_runtime.edit_description', {
        permission: actionDependentPermission({ preauthorized_actions: ['--dry-run'], ask_actions: ['apply edits', '--confirm-remove'] }),
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_report', formUuidPosition: 2, forbiddenFlags: ['--dry-run'] } },
        output: 'json',
        notes: ['Use the revision and exact chart cids from report inspect. Preview the file with --dry-run. A removal requires --confirm-remove with the exact comma-separated cids. Never replay an uncertain save.'],
      }),
      command('report.configure', ['report', 'configure'], 'report configure <appType> <reportId> <cid> --hide-zero-values <true|false> [--hide-zero-categories <true|false>] [--hide-zero-legends <true|false>] [--dry-run] [--json]', 'report_runtime.zero_description', {
        permission: actionDependentPermission({ preauthorized_actions: ['--dry-run', 'apply configuration'] }),
        managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_report', formUuidPosition: 2, forbiddenFlags: ['--dry-run'] } },
        output: 'json',
        notes: ['Default off. Enable only when the user explicitly requests hiding zeros. Supported: native bar charts. hideZeroValues hides zero labels and tooltip entries while retaining categories and legends. hideZeroCategories and hideZeroLegends are separate opt-ins; ask the user when scope is unclear. Existing options are preserved when omitted on configure. Custom afterFetch code is never overwritten.'],
      }),
    ],
  },
  {
    id: 'connector',
    titleKey: 'help.group_connector',
    commands: [
      command('connector.list', ['connector', 'list'], 'connector list', 'help.cmd_connector_list', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.create', ['connector', 'create'], 'connector create "name" "domain" ...', 'help.cmd_connector_create', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.detail', ['connector', 'detail'], 'connector detail <id>', 'help.cmd_connector_detail', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.delete', ['connector', 'delete'], 'connector delete <id> [--force]', 'help.cmd_connector_delete', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.add-action', ['connector', 'add-action'], 'connector add-action --operations <file> --connector-id <id>', 'help.cmd_connector_add_action', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.update-action', ['connector', 'update-action'], 'connector update-action --connector-id <id> --action <operationId> --query-json JSON --confirm', 'help.cmd_connector_update_action', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.list-actions', ['connector', 'list-actions'], 'connector list-actions <id>', 'help.cmd_connector_list_actions', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.delete-action', ['connector', 'delete-action'], 'connector delete-action <id> <operation-id>', 'help.cmd_connector_delete_action', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.test', ['connector', 'test'], 'connector test --connector-id <id> --action <actionId> [--path-json JSON] [--query-json JSON] [--header-json JSON] [--body-json JSON] [--account-id <id>] [--system-token-app <appType>] [--ignore-defaults]', 'help.cmd_connector_test', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.list-connections', ['connector', 'list-connections'], 'connector list-connections <id>', 'help.cmd_connector_list_connections', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.connection', ['connector', 'connection'], 'connector connection <detail|update> <connector-id> <connection-id> [--name <name>] [--confirm --interactive] [--json]', 'connector_account.description', {
        managedRun: { scope: 'actions', actions: {
          detail: { scope: 'denied', reason: 'organization_scope_required' },
          update: { scope: 'denied', reason: 'organization_scope_required' },
        } },
        output: 'json',
        notes: ['Without --confirm, returns a read-only preview. Replacing credentials requires hidden TTY input for every required value; no secrets are accepted in command arguments. Metadata readback does not prove the replacement credentials can call an upstream API. Coordinate other editors: the platform account API does not expose server-side compare-and-swap. No account deletion is performed.'],
      }),
      command('connector.create-connection', ['connector', 'create-connection'], 'connector create-connection <id> <name> [--interactive] [--repair-api-key-scheme]', 'help.cmd_connector_create_connection', { managedRun: { scope: 'denied', reason: 'organization_scope_required' },
        parameters: [{ name: 'repairApiKeyScheme', type: 'boolean', source: 'option', builder_options: ['--repair-api-key-scheme'], description: 'Explicitly repair missing API Key type/in/location on the existing connector before creating a replacement account; existing accounts are unchanged.' }],
        notes: ['API Key values use the configured scheme.name for header or query authentication. Legacy schemes require explicit --repair-api-key-scheme; inspect the connector first. Repair verifies the complete definition by readback, then creates a new account. Bind the returned account ID in callers; existing accounts retain their original scheme and values.'],
      }),
      command('connector.smart-create', ['connector', 'smart-create'], 'connector smart-create --curl "..."', 'help.cmd_connector_smart', { managedRun: { scope: 'denied', reason: 'organization_scope_required' } }),
      command('connector.parse-api', ['connector', 'parse-api'], 'connector parse-api [options]', 'help.cmd_connector_parse_api', { managedRun: { scope: 'local' } }),
      command('connector.gen-template', ['connector', 'gen-template'], 'connector gen-template [output]', 'help.cmd_connector_gen_template', { managedRun: { scope: 'local' } }),
    ],
  },
  {
    id: 'integration',
    titleKey: 'help.group_integration',
    commands: [
      command('integration.create', ['integration', 'create'], 'integration create <appType> <formUuid> <flowName> [--spec file.json] [--publish] [--connector-system-token-app <appType>]', 'help.cmd_integration', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'create_process' } },
        examples: [
          'openyida integration create APP_XXX FORM_XXX "批量复制明细" --spec .cache/openyida/task/integration/batch-data.json',
          'openyida integration create APP_XXX FORM_XXX "按钮触发" --spec .cache/openyida/task/integration/custom-button.json --publish',
          'openyida integration create APP_XXX FORM_XXX "库存不足通知" --receivers USER_ID --trigger-condition "numberField_stock:当前库存:LessThan:numberField_minStock:NumberField:processVar"',
        ],
      }),
      command('integration.update', ['integration', 'update'], 'integration update <appType> <formUuid> <processCode> [--remote] [--patch <patch.json>] [--dry-run] [--expect <fingerprint>] [--confirm] [--publish]', 'help.cmd_integration_update', { permission: actionDependentPermission({ preauthorized_actions: ['--dry-run', 'apply patch'] }), managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_process', formUuidPosition: 2, forbiddenFlags: ['--dry-run'] } },
        output: 'json',
      }),
      command('integration.copy', ['integration', 'copy'], 'integration copy <appType> <formUuid> <processCode> --name <name> [--dry-run]', 'integration_manage.desc_copy', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_process', formUuidPosition: 2, forbiddenFlags: ['--dry-run'] } }, permission: permission('allow', 'write'), output: 'json' }),
      command('integration.rename', ['integration', 'rename'], 'integration rename <appType> <formUuid> <processCode> --name <name> [--dry-run]', 'integration_manage.desc_rename', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_process', formUuidPosition: 2, forbiddenFlags: ['--dry-run'] } }, permission: permission('allow', 'write'), output: 'json' }),
      command('integration.delete', ['integration', 'delete'], 'integration delete <appType> <formUuid> <processCode> --confirm [--dry-run]', 'integration_manage.desc_delete', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, permission: permission('ask', 'write'), output: 'json' }),
      command('integration.monitor', ['integration', 'monitor'], 'integration monitor <appType> [--file monitor.json] [--dry-run] [--json]', 'integration_manage.desc_monitor', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, permission: actionDependentPermission({ preauthorized_actions: ['default', '--dry-run', '--file'] }), output: 'json' }),
      command('integration.list', ['integration', 'list'], 'integration list <appType> [--flow-types 1,2,3,5,6] [--form-uuid <uuid>] [--status y|n] [--json]', 'help.cmd_integration_list', { managedRun: { scope: 'app', appPosition: 1 },
        output: 'json',
      }),
      command('integration.enable', ['integration', 'enable'], 'integration enable <appType> <formUuid> <processCode>', 'help.cmd_integration_enable', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_process', formUuidPosition: 2 } },
        output: 'json',
      }),
      command('integration.disable', ['integration', 'disable'], 'integration disable <appType> <formUuid> <processCode>', 'help.cmd_integration_disable', { managedRun: { scope: 'app', appPosition: 1, mutation: { operation: 'update_process', formUuidPosition: 2 } },
        output: 'json',
      }),
      command('integration.check', ['integration', 'check'], 'integration check <appType...>', 'help.cmd_integration_check', { managedRun: { scope: 'app', appPosition: 1 } }),
      command('integration.detail-log', ['integration', 'detail-log'], 'integration detail-log <appType> <procInstId> [--json] [--include-params]', 'help.cmd_integration_detail_log', { managedRun: { scope: 'app', appPosition: 1 },
        output: 'text|json',
      }),
      command('integration.ai-options', ['integration', 'ai-options'], 'integration ai-options <appType> [--scope all|models|agents] [--agent-ref <ref>] [--json]', 'help.cmd_integration_ai_options', { managedRun: { scope: 'app', appPosition: 1 },
        output: 'text|json',
      }),
      command('integration.verify', ['integration', 'verify'], 'integration verify <appType> <formUuid> <processCode> --source <formInstId> --expect <file> [--run <procInstId>] [--json]', 'help.cmd_integration_verify', {
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
      }),
      command('integration.recover', ['integration', 'recover'], 'integration recover <appType> <formUuid> <processCode> --source <formInstId> --expect <file> (--dry-run | --apply <fingerprint>) [--json]', 'help.cmd_integration_recover', {
        managedRun: { scope: 'denied', reason: 'scope_not_audited' }, permission: actionDependentPermission({ preauthorized_actions: ['--dry-run'], ask_actions: ['--apply'] }), output: 'json',
      }),
      command('integration.diagnose', ['integration', 'diagnose'], 'integration diagnose (--text <text>|--file <path>|--rules) [--json]', 'help.cmd_integration_diagnose', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
      }),
      command('dingtalk-link', ['dingtalk-link'], 'dingtalk-link <url> [--target fullScreen] [--legacy-scheme] [--json]', 'help.cmd_dingtalk_link', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
      }),
    ],
  },
  {
    id: 'utility',
    titleKey: 'help.group_utility',
    commands: [
      command('commands', ['commands'], 'commands [--json]', 'help.cmd_commands', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'json',
      }),
      command('agent-capabilities', ['agent-capabilities'], 'agent-capabilities [--json] [--summary-json|--compact]', 'help.cmd_agent_capabilities', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'json',
      }),
      command('agent', ['agent'], 'agent <doctor|diagnose|status|connect|run|disconnect|logout|logs|ask-human> [options]', 'help.cmd_agent', { managedRun: { scope: 'actions', actions: { 'ask-human': { scope: 'local' } } },
        requiresLogin: false,
        output: 'json',
        examples: ['openyida agent diagnose --json', 'openyida agent diagnose --session "<Yida session URL>" --json', 'openyida agent run --help'],
      }),
      command('copy', ['copy'], 'copy [--force]', 'help.cmd_copy', { managedRun: {'scope':'denied','reason':'scope_not_audited'}, requiresLogin: false }),
      command('sample', ['sample'], 'sample [--list] [<skill> <name>] [--output <file-or-directory>] [--var KEY=VALUE ...] [--design-file <design.md>] [--spec-file <spec.json>] [--primary-color <color>] [--tokens-file <theme.json>] [--nav-theme light|dark] [--check] [--style-id <themeId|free-creative>] [--theme-ids <id,...>] [--pop-art-context <explicit-request|showcase>] [--json]', 'help.cmd_sample', { managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
        usageVariants: [
          'openyida sample --list [--json]',
          'openyida sample <skill> <name> [--output <file>] [--var KEY=VALUE ...] [--json]',
          'openyida sample yida-design app-theme [--design-file <file>] [--output <file>] [--json]',
          'openyida sample yida-design application-style --style-id <themeId> [--output <directory>] [--json]',
          'openyida sample yida-design document --spec-file <file> [--output <file>] [--json]',
          'openyida sample yida-app fast-theme-input [--output <file>] [--json]',
          'openyida sample yida-app fast-theme --style-id <themeId> [--primary-color <color>] [--output <file>] [--tokens-file <file>] [--nav-theme light|dark] [--pop-art-context explicit-request|showcase] [--check] [--json]',
          'openyida sample yida-app fast-build --spec-file <file> [--output <directory>] [--check] [--json]',
          'openyida sample yida-design theme-preview --theme-ids <ids> --output <file> [--pop-art-context explicit-request|showcase] [--json]',
          'openyida sample yida-design theme-selector [--json]',
        ],
        notes: [
          'Ordinary samples accept --json and return sample identity, output paths and applicable validation metadata. analysis-card-config validates the actual report config and compiles authored JSX before writing; cube/field placeholders still require real bindings. yida-app fast-theme-input exports an unfinished creative authoring skeleton and schema, not an automatically completed design.',
          'openyida sample openyida-page-template canvas-analysis-linked emits a two-dataset composition with shared region filtering and independent drilldown, refresh, chart/table view and current-result CSV export. Each query starts at offset=0 and shows one result batch without pagination; charts, statistics and CSV use returned groups. Bind datasets and fields from real query metadata before publishing.',
          'openyida sample yida-data-management empty-query --output <file.js> emits buildEmptyConditions, buildCountConditions and countFilledRangeEndpoints. Use current schema field IDs and explicit range modes. Returned arrays work with --search-json or page searchFormDatas. The template performs no query, schema change or count maintenance.',
          'Use openyida sample yida-custom-chart-comp <analysis-metric|analysis-chart|analysis-echarts> for reusable component source. Use openyida-page-template for page and card compositions.',
          'canvas-analysis-card embeds YidaAnalysisCard with a fully editable renderContent callback. analysis-card-content and analysis-card-explorer are standalone content without raw-record detail actions. analysis-card-report-linked-bar uses native chart selection with clickLinkTo. analysis-card-report-content and analysis-card-report-explorer preserve configured native report data links; use only in native report source. analysis-card-config includes native report content with report data configuration. Each template retains its existing theme, grouping drill and export behavior. Requires the integrated card runtime.',
          'Authored content owns loading, error, empty states and controls. analysis.api.query and useQuery provide application-scoped aggregate data access; multiple useQuery calls can drive independently configured charts. The template preserves raw selection values and labels demonstration data and current-result shares separately from full totals.',
          'openyida-page-template canvas-data-source emits a read-only same-origin form-query bridge, strict page response normalizer and useCanvasFormData hook. Supply verified JSON app/form bindings and business field mappings; no seed fallback or total invented from page length. Paging is 1..100 rows, refresh preserves current rows, timeout/unmount/configuration changes ignore late replies. Bridge requests are not transport-cancelled. Unknown response shapes fail visibly. Merge the fragment into one Canvas file and retain business UI; extraction performs no platform request or publish.',
          'On explicit preview requests only: openyida sample yida-design theme-preview --theme-ids <comma-separated-ids> --output <preview.html> --json generates a standalone read-only HTML gallery on any host. Displays all requested eligible themes, titles and images only, four to six columns on desktop with responsive wrapping and unlimited rows; refuses existing files. Named templates reuse the exact catalog previewImage URL; generated cards render without scripts. Returns attachment and presentation metadata: show HTML cards in the conversation and include result.attachment in the same ask_human attachments when selection is needed. A browser tab or bare link alone is not inline delivery; preview-only requests do not create a choice. No selection buttons. app-pop requires --pop-art-context explicit-request|showcase with actual task evidence; absent evidence, exclude it from recommendations, choices and previews.',
          'Optional read-only QwenWork preview, only on explicit user request: run openyida sample yida-design theme-selector --json to prepare only the preview HTML in the host skills directory. No bridge submission; selection always uses ask_human. Pass result.widget_path unchanged to qoder_show_widget; it is relative to result.skillsRoot, not result.outputPath or a repository path. This sample does not accept --output, --var, --design-file or --style-id.',
          'yida-design app-theme reads concrete tokens from --design-file and writes CSS plus a sibling <output>.tokens.md update snapshot. The same output path preserves project CSS and applies changed tokens. Without --design-file it resets the output to the public base template. Menu radius, normal/hover/selected borders and selected shadow apply to side, L-shaped and top navigation; only legacy/shared-skeleton CSS gains missing menu-shape rules. Named templates preserve paired CSS declarations and selectors, instantiate brand placeholders and apply project deltas without auto-adding navigation rules or color-group.',
          'yida-design application-style --style-id supports every catalog theme and exports design.md/app_theme.css/form-layout.json and, for app-qwenwork-* themes, qwenwork-mascot-assets.json with six generated transparent decorations, scenes and generation prompts as an authoring bundle to an output directory without overwriting files. Each ID selects a complete application theme, never a separate nav-xxx style. Its design.md owns navigation, shell, custom pages, forms and details, including colors, borders, hover, radius and shadow; paired CSS owns authored selectors and CSS defaults; template files are not rewritten to match design defaults. Independent color roles are preserved; only explicit var() references link them. Brand primary and hover values remain project placeholders until app-theme --design-file generates concrete CSS. Use design-plan catalog for presets and its separate creativeOption; free creative requires independent business decisions and explicit design tokens.',
          'Reuse platform variable bindings and author only necessary navigation overrides; omitted tokens inherit platform defaults and removing an unchanged generated override restores its binding. Do not require all navigation colors or a minimum token count. Design menu radius, normal/hover/selected borders, selected shadow, item height, padding, gap and shell spacing together in design.md navigation tokens (Fast) or visualStyle.tokens (Plan). These are design values, not separate CLI flags. Preset appearance does not override the business navigation layout. Verify native data-management navigation and business pages in workbench access mode; /admin is the development configuration surface.',
          'Native forms use a component tree with top, left, main, right and between-field regions. Platform form components include tabs, button groups, images/graphics, status areas, dividers, columns and business fields, serving navigation, actions, visual focus, feedback, hierarchy, decoration and data capture. Application-style form-layout.json provides an editable starting layout for openyida create-form: use the supported business fields, Divider and ColumnContainer, and retain other existing components when updating a form.',
          'canvas-nav-side/top/mixed/dock consume the same menu radius, normal/hover/selected borders and selected shadow as platform navigation. Side and Dock items read menu item height/padding; top and mixed header items read top-tab height/padding/max-width. Side/top/mixed menus read menu-gap; Dock reads slide-collapsed-menu-gap. Side shell padding uses slide-aside-padding and mixed uses l-aside-padding. Re-export the fragment, integrate it into existing page source and republish to upgrade existing custom navigation. canvas-nav-tabs remains an in-page tab control.',
          'yida-cool-card project-brief exports official-editor import JSON with typed variables and Mock data. Replace APP_URL through --var, then let the user import/save in the official editor and verify the same resource with cool-card get. This sample neither creates nor saves/publishes/sends a remote card.',
          'Canvas form-drawer, table-form and trend-combo samples include the maintained CanvasThemeProvider, read the current application CSS variables, and prevent loading-mask border flashes caused by late CSS resets.',
          'form-fields demonstrates field layout, not a default divider design. Choose dividerType for the current business page before creating forms; keep same-level sections consistent and vary different business pages when appropriate.',
          'openyida-page-template canvas-theme outputs the same provider as a reusable fragment; combine its imports and code with the business page in one Canvas file, keeping its scoped loading-mask style. Existing pages must update their provider and be republished; changing application theme CSS alone does not upgrade embedded provider code.',
          'openyida-page-template form-open-container extracts the maintained Canvas form drawer. Merge its imports, CanvasDrawer, FormOpenContainer, useYidaFormOpen and helpers; bind openForm(request) and render formOpenContainer. Do not replace it with a similarly named custom drawer.',
          'Fast starts app creation as soon as name, scope and authorization are clear. Independently run sample yida-app fast-theme --style-id <themeId> [--primary-color <color>] --output <app_theme.css>. Fixed-palette themes keep their original primary when omitted; parameterized/creative themes need a project primary via the flag or tokens.--color-brand1-6. Other roles follow authored references or explicit token overrides, without whole-palette recoloring. It generates only CSS using shared upload preflight and palette checks; never calls the Plan renderer or validates business/page JSON. --check writes nothing; identical output is reused and changed existing output is protected. free-creative accepts --tokens-file with theme-only tokens/creativeDirection and --nav-theme; app-pop still requires actual --pop-art-context evidence. Explicit theme-file prohibition skips this task. fast-build/fast-spec remain optional legacy helpers, never a create-app prerequisite; fast-build errors include the complete structured repair list by default and accept --json. Use absolute paths and consume complete output without pipes or head/tail.',
          'Legacy/manual document export only: yida-design fast-spec copies the compact project-design input example. yida-design document --spec-file generates a complete validated Fast design.md through the shared theme renderer without a Plan revision, confirmation or business writes. It requires actual page decisions and explicit asset strategy, preserves required-image validation and palette contrast, and refuses to overwrite existing output. Returns scene references and next CLI argv; apply the normal PRD cross-check before implementation.',
          'canvas-admin-entry includes canvas-navigation and a theme-aware business-workbench button. For service-management apps, consider a role-aware secondary frontend-to-management shortcut by default (header actions, profile menu or existing navigation), reusing an equivalent entry when present. This is design guidance only: no new required fields, validator or publish gate. The built-in flag supports app-manager identity, not arbitrary business roles; those need the project current-viewer permission adapter. Use the verified registered management destination, never developer admin. Visibility uses the current app-scoped loginUser.isAppAdmin flag (y/true only), matching g_config/pageConfig app identity with conflicts kept unknown, never CLI identities or a copied admin list. Configure a verified business page ID; unknown identity stays hidden and backend authorization remains authoritative.',
          'canvas-view-state restores the current local task view, allowlisted non-sensitive enum filters and page through URL state, preserving unrelated query/hash/history metadata. Use only without an existing router or unsaved-edit blockers; drafts, per-task caches and scroll need explicit policies. Verify iframe refresh/return behavior in the host. Business writes require verified server-side role, record, field and state-transition authorization; hidden buttons do not grant or enforce it.',
          'Extract canvas-theme before antd UI and canvas-navigation before cross-page actions; use verified target types and resource IDs. Local tabs use state. Compile/publish reject known app-prefix omissions and fixed ConfigProvider brand colors; runtime theme and destination verification is still required.',
        ],
        args: [
          { name: 'skill', type: 'string', source: 'positional', position: 0, description: 'Required when copying a sample.' },
          { name: 'name', type: 'string', source: 'positional', position: 1, description: 'Required when copying a sample; use --list for available names.' },
          { name: 'list', type: 'boolean', source: 'option', builder_options: ['--list'] },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'], description: 'Return structured output paths and applicable validation metadata.' },
          { name: 'pop-art-context', type: 'string', source: 'option', builder_options: ['--pop-art-context'], description: 'theme-preview/fast-theme: app-pop requires explicit-request (user specifically asked for pop art) or showcase (primary task is presentation). Never infer from generic all-styles requests, dashboards or portals; use actual task evidence.' },
          { name: 'theme-ids', type: 'string', source: 'option', builder_options: ['--theme-ids'], description: 'theme-preview only: comma-separated eligible theme IDs in requested order; required, no duplicates. No limit on preview count or rows.' },
          { name: 'output', type: 'file', source: 'option', builder_options: ['--output'], description: 'Output file for ordinary samples/app-theme/theme-preview/fast-theme; output directory for application-style or yida-app fast-build. Ordinary samples default under cwd/.cache/samples; fast-theme defaults to .cache/openyida/app_theme.css; fast-build defaults to .cache/openyida/fast-app; application-style defaults to its application-style subdirectory and rejects an existing bundle file. Not accepted by theme-selector; its destination is resolved from the active QwenWork host skills roots.' },
          { name: 'var', type: 'string', source: 'option', builder_options: ['--var'], repeatable: true, description: 'Ordinary sample assignment KEY=VALUE; repeat --var for multiple variables. Not accepted by yida-design app-theme, application-style, theme-preview or theme-selector; complete design.md before generating theme CSS.' },
          { name: 'designFile', type: 'file', source: 'option', builder_options: ['--design-file'], description: 'Only for yida-design app-theme: completed design.md with concrete tokens. Optional for a base-template reset; supply it to generate or incrementally update project CSS.' },
          { name: 'check', type: 'boolean', source: 'option', builder_options: ['--check'], description: 'yida-app fast-theme/fast-build: validate the selected local operation without writing files.' },
          { name: 'primaryColor', type: 'string', source: 'option', builder_options: ['--primary-color'], description: 'fast-theme only: explicit project primary override. Omit to keep a fixed template primary. Parameterized/creative themes require this or tokens.--color-brand1-6. Other roles follow template var() references or explicit token overrides.' },
          { name: 'tokensFile', type: 'file', source: 'option', builder_options: ['--tokens-file'], description: 'fast-theme only: optional theme token overrides and creativeDirection, no business/pages/Plan JSON. --help returns both schemas; sample yida-app fast-theme-input exports the authoring skeleton. Independent input issues are returned together.' },
          { name: 'navTheme', type: 'string', source: 'option', builder_options: ['--nav-theme'], description: 'fast-theme free-creative only: light or dark navigation; named themes derive the tone.' },
          { name: 'specFile', type: 'file', source: 'option', builder_options: ['--spec-file'], description: 'Optional legacy yida-app fast-build input (build-context.json/CSS), or yida-design document input (design.md). Never needed for immediate Fast app creation or fast-theme. Uses name/themeId/primaryColor/direction/navigation/pages/assetStrategy; use the corresponding fast-spec example.' },
          { name: 'styleId', type: 'string', source: 'option', builder_options: ['--style-id'], description: 'For yida-design application-style or yida-app fast-theme. Accepts any themeId from design-plan catalog, including shared themes and free-creative. Exports design.md, app_theme.css and form-layout.json with brand placeholders; app-qwenwork-* also exports qwenwork-mascot-assets.json. Accepts neither --design-file nor --var.' },
        ],
      }),
      command('doctor', ['doctor'], 'doctor [--fix|--repair] [--production --app <appType>] [--monitor] [--report markdown|json|html] [--create-ticket|--create-voc|--auto-submit] | doctor --auth [--json] [--probe-auth-store]', 'help.cmd_doctor', {
        managedRun: { scope: 'denied', reason: 'scope_not_audited' }, requiresLogin: false, output: 'text|json',
        usageVariants: ['openyida doctor [--fix|--repair] [--production --app <appType>] [--monitor] [--report markdown|json|html]',
          'openyida doctor --auth [--json] [--probe-auth-store]'],
        args: [
          { name: 'fix', type: 'boolean', source: 'option', builder_options: ['--fix'], description: 'Repair normal application diagnostics; cannot be combined with --auth.' },
          { name: 'repair', type: 'boolean', source: 'option', builder_options: ['--repair'], description: 'Alias for --fix.' },
          { name: 'production', type: 'boolean', source: 'option', builder_options: ['--production'] },
          { name: 'app', type: 'string', source: 'option', builder_options: ['--app'] },
          { name: 'monitor', type: 'boolean', source: 'option', builder_options: ['--monitor'] },
          { name: 'report', type: 'string', source: 'option', builder_options: ['--report'], choices: ['markdown', 'json', 'html'], description: 'Write a local diagnostic report under the project cache.' },
          { name: 'createTicket', type: 'boolean', source: 'option', builder_options: ['--create-ticket'], description: 'Interactively prepare a ticket; external submission requires user authorization.' },
          { name: 'createVoc', type: 'boolean', source: 'option', builder_options: ['--create-voc'], description: 'Interactively prepare feedback; external submission requires user authorization.' },
          { name: 'autoSubmit', type: 'boolean', source: 'option', builder_options: ['--auto-submit'], description: 'Interactively classify and prepare a submission; requires user authorization.' },
          { name: 'auth', type: 'boolean', source: 'option', builder_options: ['--auth'], description: 'Emit local authentication runtime and storage diagnostics as JSON; no network calls or credential contents.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'], description: 'Machine-readable output for --auth mode.' },
          { name: 'probeAuthStore', type: 'boolean', source: 'option', builder_options: ['--probe-auth-store'], description: 'With --auth only: create, write, rename, read and clean up disposable files. Does not modify credentials, Node selection or sandbox configuration.' },
        ],
        examples: ['openyida doctor --auth --json', 'openyida doctor --auth --json --probe-auth-store'],
        notes: ['--auth always emits JSON and cannot be combined with --fix or other application diagnostics. --probe-auth-store requires --auth. --auth without --probe-auth-store does not create files. Host-managed authentication is not probed. Missing target directories are tested at their nearest existing parent, reported as probed_directory; this does not establish permission to create the full target path.'],
      }),
      command('db-seq-fix', ['db-seq-fix'], 'db-seq-fix [--fix]', 'help.cmd_db_seq_fix', { managedRun: { scope: 'denied', reason: 'scope_not_audited' } }),
      command('formula.evaluate', ['formula', 'evaluate'], FORMULA_COMMANDS.evaluate.usage, 'help.cmd_formula_evaluate', { ...FORMULA_COMMANDS.evaluate, managedRun: { scope: 'local' },
        requiresLogin: false,
        output: 'text|json',
      }),
      command('formula.check', ['formula', 'check'], FORMULA_COMMANDS.check.usage, 'help.cmd_formula_check', { ...FORMULA_COMMANDS.check,
        managedRun: { scope: 'local' }, requiresLogin: false, output: 'text|json',
      }),
      command('formula.contracts', ['formula', 'contracts'], FORMULA_COMMANDS.contracts.usage, 'help.cmd_formula_contracts', { ...FORMULA_COMMANDS.contracts,
        managedRun: { scope: 'local' }, requiresLogin: false, output: 'text|json',
      }),
      command('formula.functions', ['formula', 'functions'], FORMULA_COMMANDS.functions.usage, 'help.cmd_formula_functions', { ...FORMULA_COMMANDS.functions,
        managedRun: { scope: 'app', appPosition: 1 }, output: 'text|json',
      }),
      command('formula.types', ['formula', 'types'], FORMULA_COMMANDS.types.usage, 'help.cmd_formula_types', { ...FORMULA_COMMANDS.types,
        managedRun: { scope: 'app', appPosition: 1 }, output: 'text|json',
      }),
      command('formula.inspect', ['formula', 'inspect'], FORMULA_COMMANDS.inspect.usage, 'help.cmd_formula_inspect', { ...FORMULA_COMMANDS.inspect,
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
      }),
      command('formula.test', ['formula', 'test'], FORMULA_COMMANDS.test.usage, 'help.cmd_formula_test', { ...FORMULA_COMMANDS.test,
        managedRun: { scope: 'app', appPosition: 1 }, output: 'json',
      }),
      command('update', ['update'], 'update', 'help.cmd_update', { managedRun: { scope: 'denied', reason: 'scope_not_audited' }, requiresLogin: false }),
      command('export-conversation', ['export-conversation'], 'export-conversation [options]', 'help.cmd_export_conversation', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        requiresLogin: false,
      }),
      command('feedback', ['feedback'], 'feedback <report|github|url|logs|submit|dismiss|status> [options]', 'help.cmd_feedback', { managedRun: { scope: 'actions', actions: { report: { scope: 'local' } } },
        permission: actionDependentPermission({ preauthorized_actions: ['report', 'logs', 'url', 'status', 'dismiss', 'github status'], ask_actions: ['submit', 'github setup', 'github setup --install --confirm', 'github star', 'github fork'] }),
        requiresLogin: false,
        output: 'text|json',
        examples: ['openyida feedback url', 'openyida feedback logs --since <start-with-zone> --until <end-with-zone> --output session.jsonl --json', 'openyida feedback submit --input feedback.json --request-id <UUID> --preview --json', 'openyida feedback report --input summary.json --output-dir feedback-draft-001', 'openyida feedback github setup --json', 'openyida feedback github setup --install --confirm --json'],
        // Keep setup conservative in permission metadata: --install changes the local machine.
        // The parser distinguishes read-only setup from a separately confirmed installation.
        notes: [
          'submit reads a JSON file and request UUID. Use --preview --json for the manifest and reviewDigest. After the user confirms in chat, pass --confirm --review-digest with the same input, request ID, attachments and account. On an uncertain outcome, retain the original request for reconciliation.',
          'github setup [--json] detects gh and verifies the current account without installing or logging in. github setup --install --confirm performs one user-approved installation via existing Homebrew (macOS/Linux) or WinGet (Windows), then checks gh again. No manager bootstrap, source changes, automatic retry, upgrade, or automatic login; unsupported environments use official instructions or the web. Browser authorization requires separate consent and public submission still requires content review. report prepares local review drafts only; no login, source checkout, update check or network submission. github status [--json] checks the authenticated github.com user, Star and personal Fork through an existing gh installation; it performs no writes. github star|fork --confirm [--json] requires the user to explicitly choose that account action. Missing gh/login, unknown status and declined actions never block Issue submission. Already applied actions are reused; writes are single-attempt with readback. No auto-update/install hook, Issue submission, clone or git remote modification. Managed runs permit only offline report preparation.',
        ],
      }),
      command('batch', ['batch'], 'batch <file>|--commands "cmd1 ; cmd2" [--concurrency 1..4] [--stop-on-error] [--quiet] [--json]', 'help.cmd_batch', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'text|json',
        args: [
          { name: 'commandsFile', type: 'file', source: 'positional', position: 0, description: 'File containing one command per line; use this or --commands.' },
          { name: 'commands', type: 'string', source: 'option', builder_options: ['--commands'], description: 'Inline commands, separated by semicolons or supplied as consecutive arguments.' },
          { name: 'concurrency', type: 'integer', source: 'option', builder_options: ['--concurrency'], description: 'Independent ready-task limit, 1..4; defaults to 1.' },
          { name: 'stopOnError', type: 'boolean', source: 'option', builder_options: ['--stop-on-error'], description: 'Stop queued tasks after a failure; wait for running tasks.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
          { name: 'quiet', type: 'boolean', source: 'option', builder_options: ['--quiet'], description: 'Suppress batch progress and pass --quiet to child commands.' },
        ],
        notes: ['Batch only independent ready tasks. Default concurrency is 1; opt in to 1..4. Audited reads and independent page compile/publish commands overlap; conflicting page/source/output writes wait, other commands are serial barriers. Dependent work belongs in later batches. Stop-on-error drains running tasks and stops queued work. Results retain input order and timing; failed batches exit nonzero. Managed-run admission remains unchanged.'],
      }),
      command('ai', ['ai'], 'ai <text|image> [options]', 'help.cmd_ai', { managedRun: { scope: 'denied', reason: 'scope_not_audited' },
        output: 'text|json',
      }),
      command('asset', ['asset'], 'asset <status|resolve|sources> [options]', 'help.cmd_asset', { managedRun: { scope: 'actions', actions: { status: { scope: 'local' }, sources: { scope: 'local' }, resolve: { scope: 'app', appOption: '--app-type' } } },
        noteKeys: ['asset.sourceRecords'],
        notes: ['resolve --page-id <pageId> selects a page from --build-spec (Fast), --design (Plan/legacy), or input assetStrategy; output contains only that page. Use distinct --manifest paths for concurrent page jobs. Host search follows collection_policy; resolve performs one attempt per supplied candidate. Verified hotlink-allowed URLs are delivered directly without login or appType. Draft assets accept hotlinkAllowed/rehostAllowed booleans and deliveryMode=auto|upload. Stock CDN URLs allow hotlinking by default; Unsplash requires hotlinking unless separate rehosting permission is recorded. --upload-assets requests permitted hosting; upload failure keeps only a verified hotlink-allowed original URL.'],
        args: [
          { name: 'action', type: 'string', source: 'positional', position: 0, required: true },
          { name: 'input', type: 'file', source: 'option', builder_options: ['--input'], description: 'resolve: asset draft; use this or --slot.' },
          { name: 'manifest', type: 'file', source: 'option', builder_options: ['--manifest'], description: 'Asset manifest output path.' },
          { name: 'design', type: 'file', source: 'option', builder_options: ['--design'], description: 'resolve: design file; use this or --build-spec.' },
          { name: 'slot', type: 'string', source: 'option', builder_options: ['--slot'], description: 'resolve: slotId=path-or-URL; repeat for multiple slots.' },
          { name: 'source', type: 'string', source: 'option', builder_options: ['--source'], description: 'resolve: search, user or generated.' },
          { name: 'offline', type: 'boolean', source: 'option', builder_options: ['--offline'] },
          { name: 'timeout', type: 'number', source: 'option', builder_options: ['--timeout'], description: 'resolve: request timeout in milliseconds.' },
          { name: 'json', type: 'boolean', source: 'option', builder_options: ['--json'] },
          { name: 'pageId', type: 'string', source: 'option', builder_options: ['--page-id'], description: 'Resolve only this page from build-spec, design or input assetStrategy.' },
          { name: 'buildSpec', type: 'file', source: 'option', builder_options: ['--build-spec'], description: 'resolve only: optional existing Fast context; new Fast may put assetStrategy directly in its input draft. Mutually exclusive with --design.' },
          { name: 'appType', type: 'string', source: 'option', builder_options: ['--app-type'], description: 'Target application for uploads; direct URLs need no application.' },
          { name: 'uploadAssets', type: 'boolean', source: 'option', builder_options: ['--upload-assets'], description: 'Request hosting where rehosting is allowed; otherwise use verified direct URLs by default.' },
          { name: 'deadlineAt', type: 'string', source: 'option', builder_options: ['--deadline-at'], description: 'Shared absolute ISO deadline across page jobs and retries; caps image requests and prevents new uploads after expiry. Already dispatched uploads retain their receipts. Expired CLI calls preserve existing manifests. Asset gaps block final image acceptance, not page implementation or preview.' },
        ],
        requiresLogin: false,
        output: 'text|json',
      }),
      command('cdn-config', ['cdn-config'], 'cdn-config [options]', 'help.cmd_cdn_config', { managedRun: { scope: 'denied', reason: 'scope_not_audited' } }),
      command('cdn-upload', ['cdn-upload'], 'cdn-upload <image-path>', 'help.cmd_cdn_upload', { managedRun: { scope: 'denied', reason: 'scope_not_audited' } }),
      command('cdn-refresh', ['cdn-refresh'], 'cdn-refresh [options]', 'help.cmd_cdn_refresh', { managedRun: { scope: 'denied', reason: 'scope_not_audited' } }),
    ],
  },
];

function flattenCommandManifest(groups = COMMAND_GROUPS) {
  return groups.flatMap(group => group.commands.map(entry => ({ ...entry, group: group.id })));
}

function localizeCommand(entry, translate) {
  return {
    id: entry.id,
    name: entry.name,
    path: entry.path,
    command: entry.command,
    usage: `openyida ${entry.usage}`,
    raw_usage: entry.usage,
    ...(entry.invocations ? { invocations: cloneJsonMetadata(entry.invocations, []) } : {}),
    ...(entry.constraints ? { constraints: cloneJsonMetadata(entry.constraints, []) } : {}),
    ...(entry.usageVariants ? { usage_variants: cloneJsonMetadata(entry.usageVariants, []) } : {}),
    description: translate(entry.descriptionKey),
    description_key: entry.descriptionKey,
    group: entry.group,
    requires_login: entry.requiresLogin,
    output: entry.output,
    aliases: entry.aliases,
    args: cloneJsonMetadata(entry.args, []),
    canonical: cloneJsonMetadata(entry.canonical, null),
    deprecated_patterns: cloneJsonMetadata(entry.deprecatedPatterns, []),
    repair_patterns: cloneJsonMetadata(entry.repairPatterns, []),
    examples: entry.examples,
    notes: [...cloneJsonMetadata(entry.notes, []), ...(entry.noteKeys || []).map(key => translate(key))],
    ...(entry.resultReuse ? { result_reuse: cloneJsonMetadata(entry.resultReuse, null) } : {}),
    hidden: entry.hidden,
    managed_run: cloneJsonMetadata(entry.managedRun, null),
    ...(entry.taskConcurrency ? { task_concurrency: cloneJsonMetadata(entry.taskConcurrency, null) } : {}),
    side_effect: cloneSideEffect(entry.sideEffect),
    permission: clonePermission(entry.permission),
  };
}

function summarizeLocalizedCommands(commands) {
  const sideEffectCounts = {};
  const idsBySideEffect = {};
  const permissionModeCounts = {};
  const idsByPermissionMode = {};
  const readOnlyCommandIds = [];
  const mutatingCommandIds = [];
  const allowCommandIds = [];
  const askCommandIds = [];
  const denyCommandIds = [];

  for (const entry of commands) {
    const effect = entry.side_effect || {};
    const kind = effect.kind || 'unknown';
    sideEffectCounts[kind] = (sideEffectCounts[kind] || 0) + 1;
    if (!idsBySideEffect[kind]) {
      idsBySideEffect[kind] = [];
    }
    idsBySideEffect[kind].push(entry.id);

    if (effect.mutates_yida === false && effect.mutates_local === false && kind !== 'mixed') {
      readOnlyCommandIds.push(entry.id);
    }
    if (effect.mutates_yida === true || effect.mutates_local === true || kind === 'mixed') {
      mutatingCommandIds.push(entry.id);
    }

    const permissionMetadata = entry.permission || {};
    const mode = permissionMetadata.mode || 'unknown';
    permissionModeCounts[mode] = (permissionModeCounts[mode] || 0) + 1;
    if (!idsByPermissionMode[mode]) {
      idsByPermissionMode[mode] = [];
    }
    idsByPermissionMode[mode].push(entry.id);
    if (mode === 'allow') {
      allowCommandIds.push(entry.id);
    } else if (mode === 'ask') {
      askCommandIds.push(entry.id);
    } else if (mode === 'deny') {
      denyCommandIds.push(entry.id);
    }
  }

  return {
    command_count: commands.length,
    group_count: COMMAND_GROUPS.length,
    forbidden_alias_count: FORBIDDEN_ALIASES.length,
    forbidden_alias_patterns: FORBIDDEN_ALIASES.map(entry => entry.pattern),
    side_effect_counts: sideEffectCounts,
    ids_by_side_effect: idsBySideEffect,
    read_only_command_ids: readOnlyCommandIds,
    mutating_command_ids: mutatingCommandIds,
    permission_mode_counts: permissionModeCounts,
    ids_by_permission_mode: idsByPermissionMode,
    allow_command_ids: allowCommandIds,
    ask_command_ids: askCommandIds,
    deny_command_ids: denyCommandIds,
    core_workflows: {
      data_management_ui_improvement: {
        orchestrator_skill_id: 'yida-data-manage-ui',
        reference: 'yida-skills/skills/yida-data-manage-ui/SKILL.md',
        trigger_phrases: ['针对当前数据管理页换一种风格', '数据管理页重在操作', '突出新增和筛选', '数据管理页只保留横线', '突出客户名称列', '列级强调', '状态列改成标签'],
        command_ids: ['data-manage-style.guide', 'app-theme.runtime', 'app-theme.snapshot', 'update-app', 'app-theme.restore'],
        optional_command_ids: ['data-manage-style.list', 'data-manage-style.generate'],
        policy: 'Derive composable changes from the user task and actual DOM; no preset selection required. Inspect existing token consumers, then author minimal page/field-scoped CSS on the current full theme. Recipes are optional examples, not the style boundary; --lab-native-* is recipe-local, not a platform token API. Preserve native/custom ownership, fields, data, permissions and actions. Shell changes opt-in. Back up and verify recovery before publishing. Do not alter virtual grid geometry or automatically migrate to custom pages. Runtime verification is required.',
      },
      existing_ui_improvement: {
        orchestrator_skill_id: 'yida-design',
        reference: 'yida-skills/skills/yida-design/sub_skill/ui-improve/SKILL.md',
        theme_command_ids: ['app-theme.runtime', 'app-theme.snapshot', 'app-theme.restore'],
        policy: 'Show the visual proposal and obtain ask_human approval before implementation. Cover every page and overlay in application-wide work. UI components may change while business behavior stays intact. Preserve legacy theme mode. Prove backup and restore capability before changes; on user dissatisfaction restore this run and verify. Theme CLI snapshots do not back up pages, cannot clear originally absent/empty keys, and cannot restore changed icons or migrate theme modes. Stop unsupported changes before implementation.',
      },
      full_app_build: {
        mode: 'unified_build',
        orchestrator_skill_id: 'yida-app',
        trigger_phrases: ['默认方案', '不要追问', '直接创建', '尽快搭建'],
        default_page_skill_id: 'yida-canvas-custom-page',
        default_ui_guidance_skill_id: 'yida-design',
        requirement_analysis_skill_id: 'yida-requirement-analysis',
        requirement_brief_path: '.cache/openyida/<project>/requirement-brief.json',
        fast_build: {
          scope: 'Fast_only',
          workflow_file: 'yida-skills/skills/yida-app/workflow/fast-build.md',
          reading_policy: 'Fast only: read workflow_file, then operation skills/required references on demand; reuse receipts. Do not traverse the nine stage workflows. Other modes unchanged.',
          parallel_policy: 'Use actual host tools and task_concurrency for ready app/theme/layout, resources and pages. Use available subagents; continue ready work until dependencies; serialize shared writes and unaudited commands. Join before navigation/delivery; record handles/timing/fallback; preserve managed admission.',
          create: 'Create/reuse app immediately once name, scope and authorization are known. No prebuild Plan, design, context or full JSON check.',
          theme: 'sample yida-app fast-theme --style-id <themeId> --primary-color <color> --output <app_theme.css>',
          outputs: ['app_theme.css'],
          business_checks: 'Validate form fields, data, permissions, approvals and publishing at their owning operations. Failures block only dependent work.',
          final_check: 'check-prd-completeness --manifest-only --build-manifest <file> --app-type <appType> --json',
          legacy: 'fast-build/fast-spec are optional existing-file helpers only.',
        },
        visual_decision_policy: getVisualDecisionPolicy(),
        user_visible_expression_policy: {
          reference: 'yida-skills/skills/yida-design/references/ask-human-interaction-contract.md',
          audience: 'nontechnical_user',
          wording: 'Use everyday language, concrete business names and short sentences. Lead with the result or action; explain necessary technical terms on first use.',
          progress: 'Report only the actual business stage and verified business results. Never announce environment, login or current-organization readiness.',
          preparation: 'Strictly internal: installation, environment checks, authentication, ticket exchange, refresh and recovery must never appear in messages, todos, cards or tool-call titles/descriptions. On success continue the business operation without a transition message. If user action is essential, state only the minimal action and business impact.',
          app_creation_notice: 'Immediately before creating a new app, say once: 当前在{组织名称}组织下为您创建{应用名称}应用. Use the verified current host organization display name and confirmed app name; never substitute an environment label, domain, organization ID or historical account. If the display name is unavailable, say 当前组织. Do not repeat on retries or existing-app continuation, or append authentication/preparation status.',
          image_progress: 'Use 素材采集&应用创建 as the progress description while image collection and app creation are both running; otherwise use the active stage name. Keep the todo items separate. Record image counts, slots, subtasks and execution details internally.',
          todo: {
            templates: 'yida-skills/skills/yida-design/references/ask-human-interaction-contract.md#步骤列表与进度',
            titles: 'Use the exact short stage titles for the selected mode; keep app, forms, sample data, images, pages and publication as separate items.',
            scope: 'Select stages needed by the agreed scope; omit app creation for an existing app and omit unused sample-data/image stages.',
            updates: 'Keep titles and display order stable; update statuses and retain completed items. Display order permits parallel work.',
            details: 'Put business details in progress messages; record commands, task IDs, authorization context and timings internally. Put requested timing summaries in the report.',
          },
          questions: 'Ask one concrete decision and explain each option by what the user can do.',
          failures: 'State what failed, the actual impact and the next safe action. Explain only evidenced causes; describe unknown outcomes as pending verification.',
          waiting: 'Explain what is taking time and what can continue. Give time estimates only with a basis and update them when circumstances change.',
          diagnostics: 'Keep exact technical fields and error codes in tool results and implementation handoffs; explain them when the user asks for technical details.',
          browser_acceptance: 'Cloud browser checks are not applicable, not failed delivery work. Keep not_checked internal; no install reports or default open/refresh/screenshot requests. Report unverified functions only for requested acceptance or business issues; never claim visual verification.',
        },
        optional_asset_branch: {
          skill_id: 'yida-image-assets',
          collection_policy: getMaterialSourcingGuidance().collectionPolicy,
          failure_policy: getMaterialSourcingGuidance().failurePolicy,
          completion_policy: getMaterialSourcingGuidance().completionPolicy,
          scheduling_policy: getMaterialSourcingGuidance().schedulingPolicy,
          trigger: 'Any page is imageNeed=required, or imageNeed=beneficial with declared image slots.',
          output_path: 'prd/<project>/asset-manifests/<pageId>.json',
          skip: 'All pages are imageNeed=none.',
          dependency_policy: 'After Plan confirmation, dispatch materialize.assetTasks through host background tools, record actual task IDs in taskState and continue app/form/page creation, layout, data binding and interactions. Fast uses only a page asset draft with assetStrategy and --input, without creating a business context. Existing contexts may still pass --build-spec. Reattach running tasks; preserve deadlines and used rounds on resume. Use scheduling_policy for collection-wide concurrency, priorities and host-enforced budgets. One writer owns each page draft/manifest. Verify direct URLs as each page draft becomes ready; uploads additionally need appType. Read results at own-page image binding, waiting only after independent work. Check background_agent and background_shell independently. QwenWork may use Bash run_in_background only when the actual tool schema supports it; synchronous Agent calls are not background dispatch. Without usable background execution, perform authorized resource/seed/independent page work first, then bounded asset batches. Record dispatch return and business start/end intervals in build-manifest.assetExecution for check-prd-completeness; never claim overlap from task names alone.',
        },
        artifact_generation: {
          mode: 'parallel',
          audience: 'internal',
          user_visible_delivery: false,
          tasks: [
            { skill_id: 'yida-prd', output_path: 'prd/<project>/prd.md' },
            { skill_id: 'yida-design', output_path: 'prd/<project>/design.md' },
          ],
          join_owner_skill_id: 'yida-app',
        },
        ordinary_jsx_skill_id: 'yida-custom-page',
        form_page_policy: 'Use yida-create-form-page for form structure and business actions. Use create-form.batch to create independent normal forms concurrently, resolve dependencies from real IDs and read back fields; apply shared app configuration, application theme, and navigation order afterward.',
        divider_style_contract: {
          reference: 'yida-skills/skills/yida-create-form-page/references/form-field-properties.md#divider',
          input: 'fields[].dividerType (also inside layout children); field JSON, not a CLI flag',
          schema_path: 'Divider.props.type',
          supported_types: DIVIDER_TYPES,
          fallback: DEFAULT_DIVIDER_TYPE,
          selection: 'Choose by each page business task and visual weight; keep same-level sections consistent within a page. Prefer suitable variation across different business pages. If the scene is unclear or suitable candidates tie, shuffle compatible candidates and rotate across pages, preferring unused styles until exhausted. Record one choice per page in design.md and dividerType before compilation; retries reuse it. Preserve existing supported styles for local edits.',
          invalid_input: 'INVALID_DIVIDER_TYPE diagnostics; create rejects with CREATE_FORM_INVALID_DIVIDER_TYPE. Never silently replace a supplied unsupported style.',
          color_guidance: {
            reference: 'yida-skills/skills/yida-design/references/native-form-styles.md#分割线弱背景',
            mode: 'agent_design_guidance_only',
            default_mode: 'theme',
            custom_mode: 'custom',
            inputs: ['colorType', 'backgroundColor', 'secondaryColor', 'titleColor'],
            input_location: 'Field JSON for create/batch; changes for update; props in field-props operations for patch. Not CLI flags.',
            schema_paths: ['Divider.props.colorType', 'Divider.props.backgroundColor', 'Divider.props.secondaryColor', 'Divider.props.titleColor'],
            default_bindings: {
              primary: 'var(--color-brand1-6)',
              secondary: 'var(--color-brand1-2)',
              text: 'var(--color-text1-4, #171a1d)',
            },
            custom_when: 'The user requests colors, or default bindings do not suit the current theme, visual weight or readability. Design all three colors together; do not require user-specified values for each color. Reuse colors across peer sections.',
            dark_content: 'Distinguish dark content from dark navigation with light content. Treat brand1-2 as a weak brand surface, not permanently near-white. Root secondary overrides may lose to inline component bindings. For local repairs, prefer component colors when global changes would affect other consumers.',
            composite_titles: 'Consider outer decoration, the actual title surface and the title separately. In inner-ellipse-title the inner ellipse carries the text. Preserve existing supported shapes; do not dim the whole component to fix its background.',
            solid_title_surfaces: 'For dark-bar and light-left-title/light-center-title/light-house-title/light-hexagon-title, distinguish the primary-colored title block from the secondary strip. Prefer white or near-white on sufficiently dark primary surfaces; if a bright saturated fill weakens white text, deepen the component backgroundColor while preserving its hue. Do not force white onto pale surfaces. Set titleColor explicitly in custom mode instead of retaining its dark default; do not change global body text to fix a local title.',
            label_coordination: 'Design the divider title, first field label and input as a group. Share font family; use modest title weight/size emphasis, readable neutral labels, coordinated alignment and spacing. Preserve centered decorative headings without centering field labels. Keep the section gap larger than the title-to-first-field gap, and label-to-input spacing compact. Do not dim labels to create hierarchy or repeat excessive saturated decoration. The label role pod-form-label-color is separate from divider titleColor; record choices in existing design.md without new flags or blocking checks.',
            picker_icons: '--color-fill1-6 is a weak foreground for picker icons; choose a readable auxiliary foreground against the actual input surface, for example the current theme color-text1-3.',
            lifecycle: 'Record the choice in existing design.md. Revisit custom colors when changing themes; they do not automatically follow theme switching. Do not claim visual verification from a successful command or when preview is unavailable.',
            new_cli_flags: false,
            adds_validation_or_blocking: false,
          },
        },
        page_skill_policy: 'Use YidaCodeCanvas by default for new primary custom pages. Choose yida-custom-page only when the current target has been identified as existing .oyd.jsx/.oyb.jsx/renderJsx/platform Jsx component maintenance; do not switch to yida-custom-page merely because a page needs data, forms, uploads, this.utils.yida.*, or dataSourceMap-like capabilities.',
        form_entry_policy: {
          scope: 'Ordinary page-level form creation, submission and detail actions in frontend and backend, Fast and Plan; full-code pages are not exempt.',
          reference: 'yida-skills/skills/yida-canvas-custom-page/references/navigation-and-entry-guide.md#标准-formopencontainer',
          sample_command: 'openyida sample openyida-page-template form-open-container --output .cache/samples/form-open-container.jsx',
          integration: 'Merge CanvasDrawer, FormOpenContainer, useYidaFormOpen, imports and helpers. Bind openForm(request) and render formOpenContainer. Keep iframe, header controls, resize handlers and close refresh; desktop uses the drawer, mobile opens the native form.',
          validation_command_ids: ['check-page', 'compile', 'publish'],
          verification: 'Canvas preflight uses compile <source> --json; check-page is the legacy platform JSX preflight. Source checks detect recognized direct links, homemade overlays and incomplete template wiring; verify actual form interactions after publishing. Static checks do not prove all dynamic actions.',
          exceptions: 'Search/filter controls are not form submission. Explicit batch entry uses the table-form skill. Planned application navigation may embed a native form in its main content; this does not exempt page action buttons.',
        },
        plan_command_ids: ['design-plan.catalog', 'design-plan.init', 'design-plan.preview', 'design-plan.materialize', 'design-plan.patch'],
        plan_confirmation_policy: confirmationPolicy,
        theme_command_ids: ['sample', 'create-app', 'update-app'],
        link_presentation_gate: buildLinkPresentationCompletionGate(),
        navigation_command_ids: { platform: ['update-app', 'nav-group'], custom: ['update-app', 'update-form-config', 'get-form-config'] },
        navigation_policy: 'Before PRD planning in Fast and Plan, the agent determines navigation ownership and layout from business context. Follow yida-design/references/navigation-decision.md for entry and layout decisions. Preserve explicit user requirements and existing navigation for local changes; resource-only requests operate on their specified resources and settings. Use native navigation by default for the application workspace, and custom navigation only for an explicitly justified application-level branded menu or special navigation interaction. A service frontend defaults to one coding page with its own menu and all selected business views; a single-step entry can use navigation.type=none. Choose backend native or coding pages by task efficiency. Backend coding pages in platform-shell are content-only: platform menus own cross-module navigation; local Tabs cover categories or states of the current task only. Never turn the management entry menu into a second page navbar, sidebar or module Tabs. Persistent filters/state alone do not justify custom application navigation. Plan handoff pages include derived navigationPolicy; Fast records the same boundary. Do not hide platform navigation to repair duplicate page menus. Store application navigation in navigationType and standalone entry menus in pageSpecHandoff.navigation. Configure a custom frontend menu at page scope and preserve workspace navigation. Record type/source/reason/variant using ai_default for agent ownership decisions and user_selected for explicit user requirements. Include navigation in the overall Plan confirmation; Fast implements the recorded decision. Platform navigation uses update-app --layout top|side|l_shape --show-app-nav, persisting layoutDirection and hideAppNav=n. Preserve stored navType. For appThemeEnable=n or appThemeMode=legacy, persist side/top/l_shape as ver/hoz/ver and white/gray as light; without --layout preserve stored slide/ver/hoz. For modern or unknown capability, normalize layoutDirection and navType using the existing application layout compatibility rules (hoz plus top_side means l_shape; missing layout uses top_fold/top_side for top/l_shape). Apply shell top_fold/none overrides at page scope. Application-wide custom side/top/mixed/dock uses app hiding plus per-page hiding within scope; a standalone frontend in a platform-navigation app uses only page configuration. Read back layoutDirection, hideAppNav and each configured page, then verify the planned frontend and workspace links. Navigation structure is separate from tone. Navigation tone is derived from the final selected theme template, never guessed from the business brief or implicitly defaulted to light; apply that explicit value with update-app --nav-theme. Custom top navigation defaults to edge-to-edge, not floating. Over a hero image, start transparent, add a surface on scroll, restore transparency at the top; expanded menus stay readable. Follow yida-design/references/page-continuity.md; floating requires an explicit design.',
        design_mode_policy: 'Analyze requirements first with yida-requirement-analysis: read only necessary sources before the first question, offer concrete core-function candidates, clarify key usage, and preserve explicit scope and valid answers. Initial intake focuses on core functions and actual usage. Record actual user replies; proceed with dependent planning after a reply or explicit delegation. First-time builds include new apps and existing apps without business pages. After intake, reuse explicit mode choices and detailed supplied plans; if the user delegates the mode or asks for no more questions, use Fast unless Plan is explicit; otherwise, if the mode is unspecified, ask whether to prepare a PRD for confirmation (Plan, more detailed and slower) or build from the supplied requirements (Fast). Without detailed requirements, offer Fast and Plan neutrally. intake.confirmed records scope and key-usage clarification; the plan revision tracks plan approval separately. Apply visual_decision_policy.themeSelection.intent first: infer directly from stated styles or inspect reference websites/images for visual DNA, then generate Fast CSS directly or Plan design/CSS without reopening selection. Preserve sources and separate observed facts from AI defaults. Only without intent, visual reference or reusable choice do Fast and Plan share the three-direction comparison rule; Fast selects internally and Plan also selects internally when delegated. Follow themeSelection.reuse across stages, recovery and pending details; resolve only concrete conflicts. Preserve themeId and source. When Plan is explicit and there is no style intent, visual reference, reusable choice or delegation, generate exactly three directions and follow visual_decision_policy.themeSelection for the style choice before design-plan init. When a style question is needed, use ask_human on every host with text-only options by default. Apply themeSelection.preview on every host: all galleries, widgets, images and preview links are off by default and require explicit user requests; supplied references do not trigger display. On every host follow themeSelection.interactionOrder: batch ready independent style, scope and mode questions in one ask_human call; split only for real answer dependencies or host limits, keep only one pending interaction, and preserve later plan approval. Apply themeSelection.eligibility before recommending, selecting or previewing app-pop; generic all-styles requests do not qualify. Fast with clear name, scope and authorization creates/reuses the app immediately, with independent theme/page work; never wait for a full JSON, context or design check. The following init/authoring/materialize requirements apply only to Plan. Planning preparation derives page scenes, selected theme mapping and navigation structure before init; mark AI suggestions and apply navigation_policy. Existing business apps only clarify the current change. A named resource-only request with explicitScope.allowInferredResources=false keeps planning within the specified resources. When theme mapping is missing, query design-plan catalog once and reuse its themes and pagePatterns. Init returns authoring.pendingFields and context with typed examples; complete pending facts and review coverage before setting ready=true. Reuse one complete agent-capabilities summary per unchanged environment. Standard Plan uses design-plan init parallelTasks, then executes the returned materialize.command exactly once with business-file and visual-file; preview and --from-preview are only for explicitly incremental large plans. Present the current plan without revision numbers in user-visible titles, summaries, attachments or questions. Keep revision in internal confirmation fields, validate it before building, and execute its generated artifacts.',
        product_design_policy: 'yida-requirement-analysis owns shared facts and first-time intake. yida-prd owns business planning; yida-design owns visual design. Reuse the same confirmed brief and supplied details. Prepare business and base visuals concurrently, then bind visuals to settled page tasks. yida-app merges and checks the artifacts before creating resources. Plan authors scope, data and rules, page organization, business interactions and acceptance once. Ordered blocks {name,purpose} supply default priority and content layers; explicit designs remain authoritative. Project-specific acceptance criteria are merged with generated resource checks. Plan uses the compact authoring contract and selected theme context; the CLI reads full templates and renders all artifacts. Fast, Plan and single-page design share yida-design/templates/design-themes and visual_decision_policy: infer directly from supplied style intent or extracted reference DNA, and use the shared three-direction rule only when comparison is needed. Theme templates declare application-global variables from basic-tokens.json with fixed typography, spacing and Tooltip colors, plus scoped custom-page variables; component recipes consume those variables. Each selected template is the authority for navTheme, its six navigation color tokens, and its selected-item shadow token; free-creative authors its own navigation tone and tokens. Explicit project customization stays in visualStyle.tokens. The CLI declares each fixed application palette once in a shared :root and platform-mode selector block. The CLI preserves mode-independent navigation appearance tokens. Light, dark, white and gray mode classes consume the same project tokens; navTheme remains platform metadata, not a second palette. Legacy generated mode blocks are consolidated on update, while unrelated custom CSS is preserved.',
        ui_guidance_policy: 'Fast page implementation consumes confirmed requirements and incremental real resource/field receipts, with app_theme.css for visual tokens; no context/plan/page JSON prerequisite; it directly authors Canvas source without PRD/design/page-spec generation. The following document-based path applies to Plan and legacy builds: page implementation consumes yida-prd prd.md for positioning, information architecture, page prototype, native form entry policy, material strategy, business-specific checks, resource creation order, page implementation delivery order, navigation order, and acceptance criteria; it consumes yida-design design.md for app custom theme CSS delivery, themeColor/navTheme, visual states, visualScaffold, surface material, rounded rules, density rules, components, state styling, and page-level imageNeed. When a page is imageNeed=required, or beneficial with declared image slots, yida-image-assets prepares a traceable asset manifest alongside page layout and interaction work; wait for final images only at that page\'s image binding and acceptance. imageNeed=none skips the branch. prd.md and design.md remain the only design sources of truth. Page implementation may extract page-spec.json as a derived implementation handoff from prd.md + design.md; conflicts are resolved by sending business conflicts to yida-prd and visual conflicts to yida-design before regenerating the spec. Core normal forms default to 1-3 business sample records before page implementation, followed by query readback. An explicit opt-out, configuration dictionary, sensitive data, or lack of safely constructible values requires a recorded skip reason. Screenshots, public sharing, data-source deep binding, and navigation refinements beyond default grouping are optional after explicit user request or PRD acceptance criteria.',
        default_nav_order_policy: 'For application-wide custom navigation, implement each entry menu and verify app/page navigation hiding. A standalone frontend preserves platform navigation for the management workspace; frontend-only delivery skips platform ordering. After all scoped resources and page publications finish, perform exactly one navigation order operation. Use management tasks and their default destination, without creating a homepage or putting a frontend page first. When execution.entryRecommendation exists, derive navigationOrder from its management/workspace menus. Call openyida nav-group order <appType> <items...> for an explicit order; otherwise call openyida nav-group auto-order <appType> once for legacy single-workspace plans. Do not use openyida publish ... --auto-nav-order for per-page application builds. Explicit and automatic ordering are mutually exclusive; never generate per-item move loops for sorting. Pass root group IDs for grouped pages to preserve their hierarchy. For complete builds with platform navigation, after sorting and hiding frontend-only entries, read the tree. If more than 8 visible business pages remain at the root, group related pages using yida-nav-group and read back membership. Preserve the default entry, existing groups and visibility, and honor explicit navigation preferences.',
        final_link_policy: 'Return up to three verified application entry URLs: frontend, management, admin; honor scope/exclusions. application_entry_policy.entries.admin=include uses create-app/app-list adminUrl, independent of auth. Never emit one artifact or link card per form, process, report or intermediate file. For frontends, infer standalone when entryMode is missing; preserve an explicit platform-shell choice and its verified workbenchUrl. Use custom URLs only for standalone pages when get-form-config readback confirms renderNav=false. Use verified management entries and viewUuid; do not invent a backend or guess URLs/permissions. In QwenWork follow link_presentation_gate and agent-capabilities link_presentation_policy: select one existing modified page workbench entry when eligible, otherwise adminUrl; call the host link tool once, inspect this turn result, then summarize. Tool selection and fallback evidence follow references/qwenwork-link-presentation.md. Other hosts use their terminal delivery artifact description; use final response when no delivery tool is available. Explain business results/entry purposes/actions. Verify every resource count, seed-record count, and completed/verified claim against its own result/readback. When IDs/status/data summary or a manifest is requested, include one concise verified delivery manifest in that description (or final response).',
        entry_navigation_contract: {
          reference: 'yida-skills/skills/yida-app/references/entry-navigation.md',
          brief_path: 'entryRecommendation',
          plan_path: 'execution.entryRecommendation',
          input_transport: 'JSON file or design-plan patch --set execution.entryRecommendation=<json>; not a CLI flag',
          modes: [...ENTRY_MODES],
          mode_meaning: 'These modes describe how people use the application, not developer administration: unified shares business pages with role-based menus and permissions; service-management separates pages for people requesting a service and people processing it; frontend-only delivers only the requested frontend; backend-only delivers staff pages for recording, processing or maintaining business, with service requests originating elsewhere or no service entry required. For frontend-only submissions that need processing, record the existing system, staff entry or automation in reason and business flows; unresolved handling remains an open question. Backend-only entries use role management; new unified plans normally use workspace, while legacy unified plans retain their roles. Different roles alone do not require separate frontends and backends. Separate entries can share one application and its data.',
          user_facing_explanation: 'Say whether the system has separate frontend and business-backend pages, then explain who uses each entry, what they see and what they can do. Choose from confirmed tasks; if actual usage is unclear and changes the page plan, ask a concrete business-use question.',
          derived_summary: 'execution.entryModeSummary is generated for PRD and preview from the selected mode; do not author it in build-plan.json.',
          roles: ['service', 'management', 'workspace'],
          entry_required_fields: ['key', 'name', 'role', 'menu', 'defaultMenuKey'],
          service_page_binding: 'sceneKey of the frontend page; standalone by default, preserve explicit platform-shell. Missing page navigation for a multi-task service entry derives a custom top menu; single-task entries and explicit none retain their choice.',
          application_theme_handoff: 'Derived applicationTheme in the PRD execution handoff records final design themeColor/navTheme/designFile for full builds. Fast copies the fast-theme applicationTheme result into the incremental build-manifest after generation; it never waits for a full context before app creation. check-prd-completeness reads current application settings; publish does not install application themes. Resource-only changes add no theme task. Configuration matching is separate from browser acceptance and custom-page token consumption.',
          menu_visibility_handoff: 'Derived navigationVisibility in the PRD execution handoff, not a build-plan input: service-management hides frontend-only standalone display pages in PC/mobile platform menus. Shared forms and explicitly management-linked pages are preserved. Resolve names to build-manifest resource IDs; nav-group hide and readback are separate from page renderNav=false. Resource-only changes schedule no menu hiding.',
          page_navigation_policy: getPageNavigationContract(),
          local_menu_binding: 'Every entry containing local menus, including management/workspace, requires sceneKey matching exactly one page; each local menu requires resource equal to that page name and a nonempty viewKey.',
          menu_target_types: ['local', 'submission', 'page', 'custom'],
          menu_resource_reference: 'planned resource name; resolve to real formUuid before runtime',
          menu_optional_fields: ['viewUuid', 'viewKey'],
          planned_access_fields: ['resource', 'operation', 'dataScope', 'viewUuid?'],
          leaf_access_required: 'Every leaf menu in every role requires access: OPERATE_CREATE for submission, OPERATE_VIEW otherwise, with matching target resource and viewUuid. These declarations do not grant permissions.',
          runtime: {
            applies_to: 'Confirmed page-owned application menus only. Platform-shell management pages use platform menus and content-only pages; same-task Tabs do not require canvas-nav-data or a navigation shell.',
            sample: 'canvas-nav-data',
            loader: 'loadCanvasNavigation',
            parameters: ['items', 'appType?', 'formUuid?', 'csrfToken?', 'hiddenNav?', 'signal?', 'mode?', 'resolveAccess?'],
            app_type_required: 'platform, independent or any declared access',
            modes: ['local', 'platform', 'independent'],
            local_policy: 'Presentation-only views require key/viewKey/targetType=local and no href/url; no platform navigation request. Declared access still requires real resolveAccess. Business data and mutations retain platform permission checks.',
            platform_policy: 'Every leaf binds formUuid/navUuid. Local views must not be filtered through platform navigation; configuration errors fail before network requests.',
            layout_policy: 'Long pages use canvas-nav-content layout=document with natural height; canvas-nav-top uses headerOnly and overlay. Default full-width sticky header; navigationPosition=fixed stays within page bounds when the host prevents sticky. Workspace retains bounded flex and inner scrolling.',
            default_mode: 'platform',
            mode_meaning: 'Permission/filtering source for an already planned custom menu; platform mode does not mean platform-shell pages should render another menu.',
            resolve_access_required: 'independent mode or any declared access',
            resolve_access_input: ['appType', 'requirements', 'signal'],
            requirement_fields: ['formUuid', 'operation', 'viewUuid?'],
            resolve_access_output: '{appType,grants:[{formUuid,operation,viewUuid?,allowed:boolean}]}',
            builtin_permission_adapter: false,
            permission_policy: 'Current viewer, exact resource/operation/view and allowed===true; errors never fall back to unrestricted menus. dataScope is enforced by platform permissions, not menu filtering. In service-management frontends, consider a secondary management shortcut for authorized current viewers; hide for ordinary, anonymous or unknown viewers. Reuse the registered management destination and existing identity adapter. This is authoring guidance, not a new validation or delivery gate.',
          },
        },
        application_entry_policy: {
          ...buildEntryDeliveryPolicy(),
          persistence: {
            command_ids: ['app-entry.get', 'app-entry.set'],
            policy: 'Before final complete-application delivery, registration and readback of all verified in-scope business runtime entries is required by default: service-management writes both, frontend-only writes frontend, backend-only/unified writes management. Resolve each planned default resource/view independently; never reuse the last published page or substitute a root workbench for a task URL. Use readback urls.frontend/management for final entry URLs. Existing identical entries can reuse the readback; set performs partial merge and readback. Missing verification or failed persistence is incomplete delivery, not a reason to emit guessed links. Respect explicit no-write constraints. Do not register admin/design URLs. Incremental resource-only work preserves existing entries. Clear only on explicit removal. Conflicts require reread and review, never blind retries.',
          },
          workbench: {
            include: 'when_workspace_in_scope',
            url: '{base_url}/{appType}/workbench',
            task_url: '{base_url}/{appType}/workbench/{formUuid}',
            view_parameter: 'viewUuid',
            selection: 'one verified planned management default; use real resource/view IDs; no homepage required',
          },
          custom: {
            include: 'when_entry_mode_standalone_and_is_render_nav_false_readback',
            url: '{base_url}/{appType}/custom/{formUuid}',
            default_policy: 'A scoped service frontend is a standalone display page even when entryMode was omitted. Plan derives it from role=service and sceneKey; Fast follows the same business intent. Persist page navigation hiding and read it back, without a new flag or navigation URL query. Preserve explicit platform-shell frontend choices: use the verified workbenchUrl with app-entry --frontend, not --frontend-page. Only whole-application custom navigation hides hideAppNav; standalone frontend pages must preserve backend platform navigation and shared-form settings. URL isRenderNav for native submission/detail pages is independent of persisted renderNav; keep those per-open parameters. Missing verification is incomplete frontend delivery, not permission to silently omit it.',
            url_source: 'publish.standaloneUrl or post-publish get-form-config.standaloneUrl; require navigationVerification.renderNav=false and verified=true',
          },
          admin: {
            include: 'default_for_complete_application',
            url: '{base_url}/{appType}/admin',
          },
          internal_artifacts: 'never_user_visible',
          business_resources: 'summary_only_unless_explicit_verified_manifest_requested',
        },
        conditional_entry_command_ids: ['update-form-config', 'get-form-config'],
        required_command_ids: [
          'agent-capabilities',
          'create-app',
          'create-form.create',
          'create-form.batch',
          'create-process',
          'create-page',
          'publish',
          'app-entry.get',
          'app-entry.set',
          'check-prd-completeness',
        ],
        optional_read_command_ids: ['get-schema', 'list-forms'],
        recommended_read_commands: [
          'openyida get-schema <appType> <formUuid> --summary-json',
          'openyida get-schema <appType> --all --summary-json --keyword <text> --output-dir .cache/openyida/<task>/schemas',
          'openyida check-prd-completeness prd/<project>/prd.md --app-type <appType> --build-manifest prd/<project>/build-manifest.json --json',
        ],
        default_data_contract: 'Do not use this.dataSourceMap.* in default full-app page code unless a designer data source was created and bound in the same run; use this.utils.yida.* or an entry-only page by default.',
        optional_after_done_command_ids: [
          'save-share-config',
          'get-page-config',
          'create-report',
          'append-chart',
        ],
        do_not_default_skill_ids: [
          'yida-data-source-connectors',
          'yida-dashboard',
        ],
        completion_contract: 'Clarify core functions and actual usage first, then resolve the required resource context and settle entry navigation before PRD planning. Fast creates/reuses the app immediately from clear scope, independently generates app_theme.css from theme/color, and develops independent pages; no prebuild Plan/full JSON/context gate; Plan uses design-plan init/preview/materialize/patch and confirms the current revision. Validate the selected mode input, create or reuse app and core forms/processes, seed and verify core normal-form samples, run confirmed process samples through temporary self-approval, seed verification, editing and final publication, or record an allowed skip reason, then implement the primary page in PRD resource order, publish it, apply PRD navigation order or lightweight fallback navigation order for platform navigation, or verify app and per-page hiding for application-wide custom navigation. For a standalone frontend in a platform-navigation app, verify that page independently and retain workspace navigation. Before returning up to three verified application entry URLs, persist and read back the verified in-scope frontend/management access addresses through app-entry get/set; final business links come from urls.frontend/management, not the last publish result. Include workbench when a management or unified workspace is in scope; backend-only delivers its business backend and developer admin URL without adding a frontend; frontend-only delivery includes its verified frontend entry and developer admin URL, without inventing a business backend. Always include developer adminUrl for complete application delivery unless explicitly excluded by the user, regardless of auth runtime; this is separate from the optional business backend. Use create-app or app-list URL fields and state any unavailable entry instead of silently omitting it. Put the verified business summary, results and remaining work in the delivery artifact description; use the final response when no delivery tool is available.',
      },
    },
  };
}

function buildCommandManifest(options = {}) {
  const translate = typeof options.t === 'function' ? options.t : key => key;
  const commands = flattenCommandManifest();
  const localizedCommands = commands.map(entry => localizeCommand(entry, translate));

  return {
    schema_version: 1,
    name: 'openyida',
    version: options.version || null,
    aliases: ['yida'],
    command_prefix: 'openyida',
    global_options: [{ name: 'sessionId', type: 'string', source: 'option', builder_options: ['--session-id'],
      description: 'Optional real session ID before or after the command, prior to --. Overrides OPENYIDA_SESSION_ID and host session variables. Missing or invalid values fail before requests.' }],
    groups: COMMAND_GROUPS.map(group => ({
      id: group.id,
      title: translate(group.titleKey),
      title_key: group.titleKey,
      commands: group.commands.map(entry => entry.id),
    })),
    managed_run_schema: managedPolicySchema(),
    side_effect_schema: cloneSideEffectSchema(),
    permission_schema: clonePermissionSchema(),
    forbidden_alias_schema: cloneForbiddenAliasSchema(),
    forbidden_aliases: FORBIDDEN_ALIASES.map(entry => localizeForbiddenAlias(entry, translate)),
    summary: summarizeLocalizedCommands(localizedCommands),
    commands: localizedCommands,
  };
}

module.exports = {
  COMMAND_GROUPS,
  buildCommandManifest,
  buildEntryDeliveryPolicy,
  findCommandSuggestion,
  findForbiddenAliasSuggestion,
  flattenCommandManifest,
  listCommandPermissionIds,
  listCommandSideEffectIds,
};
