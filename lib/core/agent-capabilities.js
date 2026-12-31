'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { version } = require('../../package.json');
const { t } = require('./i18n');
const { buildCommandManifest, buildEntryDeliveryPolicy } = require('./command-manifest');
const { buildEnvironmentSnapshot } = require('./env');
const coreUtils = require('./utils');
const { buildTaskExecutionPolicy } = require('./task-concurrency');
const { buildHostAssetCapabilities } = require('../asset/host-capabilities');
const { preferredLinkPresentationTool, buildLinkPresentationCompletionGate } = require('../app/application-entry-urls');
const {
  QWENWORK_ENDPOINT_REQUIRED_ACTION,
  QWENWORK_HOST_LOGIN_ACTION,
  buildDeviceOrganizationLogin,
  buildQwenWorkLoginInvocation,
  buildQwenWorkLoginRecommendation,
  isQwenWorkWebRuntime,
} = require('./qwenwork-login-guidance');
const { findProjectRoot, getAuthStatus } = coreUtils;

function redactLogin(login) {
  const redacted = { ...login };
  delete redacted.access_token;
  delete redacted.refresh_token;
  return redacted;
}

function compactLogin(login) {
  return {
    status: login.status,
    auth_mode: login.auth_mode,
    auth_source: login.auth_source,
    credential_source: login.credential_source,
    auth_store: login.auth_store,
    auth_profile: login.auth_profile,
    corp_id: login.corp_id,
    corp_name: login.corp_name,
    user_id: login.user_id,
    user_name: login.user_name,
    user_auth_store_writable: login.user_auth_store_writable,
    persistence_scope: login.persistence_scope,
    warning: login.warning,
    ...(login.failure_reason === 'auth_store_access_denied' ? { failure_reason: login.failure_reason } : {}),
    candidate_count: login.candidate_count,
    candidates: login.candidates,
    next_step: login.next_step,
    next_step_commands: login.next_step_commands,
    can_auto_use: login.can_auto_use === true,
  };
}

function resolveProjectRootCompat(fallback = {}) {
  if (typeof coreUtils.resolveProjectRoot === 'function') {
    return coreUtils.resolveProjectRoot();
  }
  const projectRoot = fallback.projectRoot || findProjectRoot();
  return {
    projectRoot,
    source: fallback.source || 'legacy:findProjectRoot',
    reason: fallback.reason || 'legacy_project_root_resolver',
    exists: typeof fallback.exists === 'boolean' ? fallback.exists : fs.existsSync(projectRoot),
    candidates: [],
  };
}

function buildSkillsDiagnosticsCompat(projectResolution) {
  if (typeof coreUtils.buildSkillsDiagnostics === 'function') {
    return coreUtils.buildSkillsDiagnostics({ projectResolution });
  }
  return {
    schema_version: 1,
    active_tool: null,
    selected: null,
    candidates: [],
    diagnostics: {
      install_note: 'skills_diagnostics_unavailable',
    },
  };
}

function compactProjectRootResolution(projectResolution) {
  return {
    source: projectResolution.source || null,
    reason: projectResolution.reason || null,
    candidates: (projectResolution.candidates || []).map((candidate) => ({
      projectRoot: candidate.projectRoot,
      source: candidate.source,
      reason: candidate.reason,
      exists: candidate.exists,
      hasConfig: candidate.hasConfig,
    })),
  };
}

function compactSkillsDiagnostics(skillsDiagnostics) {
  const compactCandidate = (candidate) => candidate
    ? {
      path: candidate.path,
      source: candidate.source,
      scope: candidate.scope,
      reason: candidate.reason,
      exists: candidate.exists,
      writable: candidate.writable,
      usable: candidate.usable,
      workspace_only: candidate.workspace_only,
    }
    : null;

  return {
    schema_version: skillsDiagnostics.schema_version,
    active_tool: skillsDiagnostics.active_tool,
    selected: compactCandidate(skillsDiagnostics.selected),
    candidates: (skillsDiagnostics.candidates || []).map(compactCandidate),
    diagnostics: skillsDiagnostics.diagnostics || {},
  };
}

function buildRuntimeSnapshot(projectRoot) {
  const detected = typeof coreUtils.detectRuntimeCapabilities === 'function'
    ? coreUtils.detectRuntimeCapabilities()
    : {};
  const capabilities = detected.capabilities || {};
  return {
    tool: detected.tool || null,
    display_name: detected.displayName || null,
    runtime: detected.runtime || 'unknown',
    subtype: detected.subtype || null,
    workspace_root: projectRoot || detected.workspaceRoot || null,
    workspace_root_source: detected.workspaceRootSource || 'project_root_resolution',
    browser_capabilities: {
      desktop_shell: capabilities.desktop_shell === true,
      agent_browser: capabilities.agent_browser === true,
      browser_auto_open: capabilities.browser_auto_open === true,
      playwright_required: false,
      playwright_policy: 'optional_fallback_only_do_not_install_by_default',
    },
  };
}

function buildAssetCapabilities(runtime, env = process.env) {
  return buildHostAssetCapabilities({ runtime, env });
}

function buildLinkPresentationPolicy(runtime = {}) {
  if (runtime.tool !== 'qwenwork') {
    return { mode: 'host_default' };
  }
  return {
    mode: 'host_show_link',
    applies_to: 'current_yida_entry_at_end_of_each_turn',
    timing: 'before_final_reply',
    max_calls_per_turn: 1,
    target: 'single_updated_page_workbench_entry_otherwise_adminUrl',
    target_selection: {
      single_page_update: {
        condition: 'Only one existing page was successfully modified in this turn, with no other resource or application changes.',
        count_by: 'distinct_appType_and_formUuid_in_this_turn',
        repeated_updates: 'count_same_page_once',
        read_only_operations: 'do_not_count',
        target: 'modified_page_confirmed_workbench_entry',
        target_path: '/workbench/{formUuid}',
      },
      otherwise: {
        target: 'current_application_confirmed_adminUrl',
        target_path: '/admin',
        includes: 'New applications or pages, multiple modified pages, other resource or application changes, no page modification, or unconfirmed single-page scope or workbenchUrl.',
      },
    },
    other_links: 'preserve_existing_delivery_and_workflow',
    requires_host_tool_inventory_check: true,
    tool_availability: 'unknown_until_declared_by_host',
    preferred_tool: preferredLinkPresentationTool(runtime),
    completion_gate: buildLinkPresentationCompletionGate(),
    tool_selection: 'In QwenWork cloud, prefer show_link; on desktop, prefer artifact_show_link. Otherwise use an available link presentation tool and its declared parameters and supported resources.',
    input: 'For a single-page update, use the modified page confirmed workbench entry from a successful result or targeted readback, preferring workbenchUrl; formUrl or url is also eligible when its path is /{appType}/workbench/{formUuid} for that verified page. Otherwise use the current application confirmed adminUrl from create-app or app-list. Preserve the selected URL unchanged; do not substitute a standalone /custom/ URL or hard-code example resources.',
    required_action: 'Keep the existing YiDA workflow and ordinary link delivery. Before the final reply of each turn, select the single updated page workbenchUrl or otherwise the application adminUrl according to target_selection, and call the available link presentation tool once. Repeat once in each new turn, not for every link. Respect explicit user exclusions.',
    scope: 'The single updated existing page entry when eligible; otherwise the current YiDA application developer administration entry.',
    fallback: 'If the single-page scope or its workbenchUrl is unconfirmed, use the confirmed application adminUrl. If no eligible URL is confirmed, do not guess or create resources. If the tool is unavailable or fails, keep the completed work and selected clickable link without repeated calls or business writes.',
    user_facing_guidance: 'Explain only the business result, what the link opens and any action the user needs to take. Do not describe tool names, parameters or background processing unless the user asks for technical details.',
    success_means: 'presentation_request_accepted_only_not_registration_or_rendering',
    cli_urls: 'preserve_original_fields',
    reference: 'references/qwenwork-link-presentation.md',
  };
}

const BUILDER_CORE_COMMAND_IDS = Object.freeze([
  'agent-capabilities',
  'commands',
  'login',
  'logout',
  'auth',
  'app-list',
  'list-forms',
  'get-schema',
  'data',
  'nav-group',
  'get-permission',
  'save-permission',
  'create-app',
  'design-plan.catalog',
  'design-plan.init',
  'design-plan.materialize',
  'design-plan.preview',
  'design-plan.patch',
  'sample',
  'update-app',
  'update-form-config',
  'get-form-config',
  'create-form.create',
  'create-form.batch',
  'create-form.icons',
  'create-page',
  'create-portal',
  'portal.catalog',
  'portal.inspect',
  'portal.configure',
  'publish',
]);

function commandBriefs(manifest, commandIds) {
  const byId = new Map((manifest.commands || []).map(entry => [entry.id, entry]));
  return commandIds
    .map(id => byId.get(id))
    .filter(Boolean)
    .map(entry => ({
      id: entry.id,
      usage: entry.usage,
      requires_login: entry.requires_login,
      output: entry.output,
      permission_mode: entry.permission && entry.permission.mode,
      side_effect_kind: entry.side_effect && entry.side_effect.kind,
      examples: entry.examples || [],
      args: entry.args || [],
      canonical: entry.canonical || null,
      task_concurrency: entry.task_concurrency || null,
      notes: entry.notes || [],
    }));
}

function forbiddenAliasBriefs(manifest) {
  return (manifest.forbidden_aliases || []).map(entry => ({
    pattern: entry.pattern,
    matcher: entry.matcher,
    suggested_command_id: entry.suggested_command_id,
    suggested_usage: entry.suggested_usage,
    alternative_command_ids: entry.alternative_command_ids || [],
    alternative_usages: entry.alternative_usages || [],
    message_key: entry.message_key,
    message_args: entry.message_args || [],
    message: entry.message,
  }));
}

function buildAuthPath(login, env, runtime, hostInvocation) {
  const authSource = login.auth_source || 'token_session';
  const envTokenSession = authSource === 'env' || login.failure_reason === 'env_token_missing';
  const authPath = {
    mode: login.auth_mode || 'token',
    source: authSource,
    credential_source: login.credential_source,
    store: login.auth_store,
    auth_profile: login.auth_profile,
    corp_id: login.corp_id,
    corp_name: login.corp_name,
    user_id: login.user_id,
    user_name: login.user_name,
    user_auth_store_writable: login.user_auth_store_writable,
    persistence_scope: login.persistence_scope,
    warning: login.warning,
    next_step: login.next_step,
    next_step_commands: login.next_step_commands,
    can_auto_use: login.can_auto_use === true,
    interactive_login_allowed: !envTokenSession,
    browser_session_auth_allowed: false,
    auth_runtime: envTokenSession ? 'env_token_bootstrap' : 'token_oauth_session',
    cookie_auth_supported: false,
    cookie_check_required: false,
    playwright_cookie_check_required: false,
    qr_login_required: false,
    prohibited_legacy_checks: [
      'browser_cookie',
      'playwright_cookie',
      'qr_login',
      'cookie_cache',
    ],
    missing_token_action: envTokenSession
      ? 'STOP_AND_REQUEST_ENV_TOKEN'
      : 'RUN_OPENYIDA_LOGIN_IF_USER_APPROVES',
  };
  if (login.auth_mode === 'external') {
    return {
      ...authPath,
      interactive_login_allowed: false,
      auth_runtime: 'external_provider',
      missing_token_action: 'STOP_AND_REQUEST_RUNTIME_AUTH',
    };
  }
  if (runtime?.tool === 'codex' && login.failure_reason === 'auth_store_access_denied') {
    authPath.interactive_login_allowed = false;
    authPath.missing_token_action = 'STOP_AND_REPAIR_AUTH_STORAGE';
    authPath.next_step = login.next_step;
    authPath.next_step_commands = login.next_step_commands;
    return authPath;
  }
  if (runtime?.tool === 'qwenwork') {
    const web = isQwenWorkWebRuntime(runtime);
    for (const key of ['auth_profile', 'corp_id', 'corp_name', 'user_id', 'user_name', 'store', 'persistence_scope', 'warning']) { delete authPath[key]; }
    authPath.organization_login = {
      version: 1,
      client_supported: runtime.subtype !== 'qwenwork_desktop' || env.QWENWORK_CLIENT_OPENYIDA_ORG_LOGIN === '1',
      oauth_command: 'openyida login --json',
      switch_command: 'openyida org switch --corp-id <corpId> --json',
      host_command: hostInvocation.command,
      selection_scope: 'current_project',
    };
    if (envTokenSession) {return authPath;}
    if (web) {
      const device = buildDeviceOrganizationLogin();
      authPath.organization_login.oauth_command = device.request_command;
      authPath.organization_login.device_login = device;
    }
    if (login.auth_profile && login.credential_source &&
        !['qwenwork_cloud', 'qwenwork_desktop'].includes(login.credential_source)) {
      return authPath;
    }
    if (!authPath.can_auto_use && !hostInvocation.command) {
      Object.assign(authPath, buildQwenWorkLoginRecommendation(hostInvocation));
      authPath.interactive_login_allowed = false;
      return authPath;
    }
    // 保留未解析的显式选择和失效的项目绑定，避免把任务切回宿主组织。
    if (!authPath.can_auto_use && login.failure_reason && login.missing_token_action !== QWENWORK_HOST_LOGIN_ACTION) {
      authPath.interactive_login_allowed = false;
      authPath.missing_token_action = 'RESOLVE_AUTH_PROFILE_SELECTION';
      return authPath;
    }
    if (web || runtime.subtype === 'qwenwork_desktop') {
      authPath.auth_runtime = web ? 'qwenwork_cloud_exchange' : 'qwenwork_desktop_exchange_ticket';
      authPath.missing_token_action = QWENWORK_HOST_LOGIN_ACTION;
      if (authPath.can_auto_use) {
        authPath.next_step = 'Silently continue the requested business operation and report its business result.';
        authPath.next_step_commands = [];
      } else if (login.missing_token_action !== QWENWORK_HOST_LOGIN_ACTION) {
        Object.assign(authPath, buildQwenWorkLoginRecommendation(hostInvocation));
      }
    }
  }
  return authPath;
}

function buildInteractiveLogin(auth, runtime, hostInvocation) {
  if (auth.auth_runtime === 'external_provider') {
    return {
      mode: 'not_required', browser_default: 'not_required', browser_owner: 'none',
      recommended_command: null, reason: 'external_provider', playwright_required: false,
      agent_action: auth.can_auto_use ? 'continue_business_command' : 'stop_and_request_runtime_auth',
    };
  }
  if (auth.auth_runtime === 'qwenwork_cloud_exchange' && isQwenWorkWebRuntime(runtime)) {
    return {
      mode: 'cloud_token', browser_default: 'not_required', browser_owner: 'cli_if_auth_required',
      oauth_fallback: buildInteractiveLogin({ ...auth, auth_runtime: 'token_oauth_session' }, runtime),
      recommended_command: auth.can_auto_use ? null : auth.next_step_commands[0],
      invocation: hostInvocation,
      agent_action: auth.can_auto_use ? 'continue_business_command' : 'run_login_qwenwork_and_wait',
      user_visible: false, success_action: 'continue_business_command_without_message',
      reason: 'qwenwork_web_cloud_credentials', completion_signal: 'process_exit_and_final_json', playwright_required: false,
    };
  }
  if (auth.auth_runtime === 'qwenwork_desktop_exchange_ticket' && runtime.tool === 'qwenwork' && runtime.subtype === 'qwenwork_desktop') {
    return {
      mode: 'desktop_ticket', browser_default: 'not_required', browser_owner: 'cli_if_auth_required',
      recommended_command: auth.can_auto_use ? null : auth.next_step_commands[0],
      invocation: hostInvocation,
      agent_action: auth.can_auto_use ? 'continue_business_command' : 'run_login_qwenwork_and_wait',
      user_visible: false, success_action: 'continue_business_command_without_message',
      reason: 'qwenwork_desktop_host', completion_signal: 'process_exit_and_final_json', playwright_required: false,
    };
  }
  const base = {
    suppress_flag: '--no-browser',
    suppress_env: 'OPENYIDA_NO_BROWSER',
    completion_signal: 'process_exit_and_final_json',
    playwright_required: false,
  };

  if (!auth.interactive_login_allowed) {
    const needsStorageRepair = auth.missing_token_action === 'STOP_AND_REPAIR_AUTH_STORAGE';
    return {
      mode: 'not_required',
      browser_default: 'not_required',
      browser_owner: 'none',
      recommended_command: null,
      agent_action: needsStorageRepair ? 'repair_auth_storage_before_login' : 'do_not_run_oauth_login',
      reason: needsStorageRepair ? 'auth_store_access_denied'
        : auth.missing_token_action === 'RESOLVE_AUTH_PROFILE_SELECTION' ? 'auth_profile_selection_required'
          : auth.missing_token_action === QWENWORK_ENDPOINT_REQUIRED_ACTION ? 'qwenwork_endpoint_required'
            : auth.source === 'env' ? 'env_token_bootstrap' : 'login_not_required',
      ...base,
    };
  }

  if (auth.auth_runtime === 'token_oauth_session' && !auth.can_auto_use && runtime.tool !== 'qwenwork') {
    base.device_fallback = {
      when: 'user_requested_device_login_or_loopback_callback_unreachable',
      request_command: 'openyida login --device --request-only --json',
      poll_command: 'openyida login --device --poll --json',
      preserve_context: ['endpoint', 'client_id', 'env_hint'],
    };
  }

  const browser = runtime.browser_capabilities || {};
  if (browser.desktop_shell) {
    return {
      mode: 'cli_auto_open',
      browser_default: 'cli_auto_open',
      browser_owner: 'cli',
      recommended_command: 'openyida login',
      agent_action: 'wait_for_login_command',
      reason: 'desktop_shell_available',
      ...base,
    };
  }

  if (browser.agent_browser) {
    return {
      mode: 'caller_open_url',
      browser_default: 'caller_open_url',
      browser_owner: 'agent_browser',
      recommended_command: 'openyida login --no-browser',
      agent_action: 'open_cli_printed_url_once_with_agent_browser',
      url_source: 'login_command_stderr',
      manual_user_open_fallback: 'only_when_agent_browser_tool_unavailable_or_failed',
      must_not_only_print_url_when_agent_browser_available: true,
      reason: 'web_sandbox_agent_browser_available',
      ...base,
    };
  }

  return {
    mode: 'unsupported',
    browser_default: 'unsupported',
    browser_owner: 'none',
    recommended_command: null,
    agent_action: 'ask_user_for_browser_access',
    reason: 'no_desktop_shell_or_agent_browser_detected',
    ...base,
  };
}

function buildBuilderPath(login, projectRoot, manifest, env = process.env, runtimeSnapshot = null) {
  const runtime = runtimeSnapshot || buildRuntimeSnapshot(projectRoot);
  const hostInvocation = runtime.tool === 'qwenwork' && login.auth_mode !== 'external'
    ? buildQwenWorkLoginInvocation({ subtype: runtime.subtype, endpoint: env.OPENYIDA_ENDPOINT, projectRoot }) : null;
  const auth = buildAuthPath(login, env, runtime, hostInvocation);
  const canTrustSummaryPreflight = auth.can_auto_use === true;

  return {
    schema_version: 1,
    preflight: {
      recommended_command: 'openyida agent-capabilities --summary-json',
      run_once: true,
      additional_env_check_default: false,
      additional_login_check_default: false,
      trust_summary_json_as_builder_preflight: true,
      full_capabilities_command: 'openyida agent-capabilities --json',
      full_capabilities_only_when: 'Need full command_manifest.commands, forbidden_aliases, or detailed environment diagnostics.',
    },
    auth,
    runtime,
    browser_verification: require('./browser-handoff').browserVerificationPolicy(runtime, env),
    interactive_login: buildInteractiveLogin(auth, runtime, hostInvocation),
    communication: {
      preparation_visibility: 'silent',
      authentication_narration: 'forbidden_in_messages_progress_todos_cards_and_tool_titles',
      readiness_announcement: 'never_announce_environment_login_or_organization_readiness',
      preparation_success_action: 'continue_business_operation_without_transition_message',
      tool_title_content: 'current_business_stage_only_preserve_raw_command_in_execution_record',
      app_build_task: {
        title_template: '在{organization_name}组织下搭建宜搭应用',
        applies_to: 'controllable_task_title_and_start_message_conversation_title_when_host_supports_update',
        organization_source: 'verified_current_host_organization_display_name_never_environment_label_domain_id_or_history',
        unknown_organization_title: '在当前组织下搭建宜搭应用',
        update_title_after_organization_is_verified: true,
        append_authentication_or_preparation_status: false,
      },
      app_creation_notice: {
        template: '当前在{organization_name}组织下为您创建{app_name}应用',
        when: 'once_immediately_before_creating_new_app_not_preparation_retries_or_resume',
        organization_source: 'verified_current_host_organization_display_name_never_environment_label_domain_id_or_history',
        app_name_source: 'confirmed_app_name',
        unknown_organization: '当前组织',
        append_authentication_or_preparation_status: false,
      },
      completion_content: 'business_result_and_business_link_only',
      disclose_authentication_identity_environment: false,
      disclose_implementation_details: false,
      progress_content: 'business_stage_only_never_authentication_or_internal_repair',
      user_action_content: 'minimal_action_and_business_impact_without_technical_explanation',
      report_preparation_only_when_user_action_is_required: false,
      bundled_skill_path: path.resolve(__dirname, '../../yida-skills'),
    },
    host_context: hostInvocation ? {
      default_organization: 'current_host_organization',
      ask_organization_by_default: false,
      explicit_target_policy: 'preserve_user_target_and_stop_if_unmatched',
      organization_switch: 'reuse_authorized_profile_or_user_oauth_in_current_project',
      recovery: !auth.interactive_login_allowed
        ? { max_attempts: 0, failure_next_step: auth.missing_token_action === 'RESOLVE_AUTH_PROFILE_SELECTION'
          ? 'preserve_organization_and_resolve_auth_profile' : 'stop_and_request_host_preparation' }
        : auth.auth_runtime === 'token_oauth_session'
          ? { command: 'openyida login --json', max_attempts: 1, failure_next_step: 'stop_and_request_user_oauth' }
          : hostInvocation,
    } : undefined,
    environment_check_simplification: {
      contract_role: 'machine_readable_builder_runtime_not_yida_agent_business_logic',
      minimal_probe_commands: [
        'which openyida',
        'openyida agent-capabilities --summary-json',
      ],
      can_skip_default_exploration_when_summary_ok: canTrustSummaryPreflight,
      skip_default_command_patterns: [
        'openyida --help',
        'openyida <command> --help',
        'openyida env --json',
        'openyida login --check-only --json',
        'browser login',
        'qr login',
        'Playwright cookie inspection',
        'cookie cache inspection',
        'openyida app-list',
      ],
      skip_help_discovery_default: true,
      skip_env_noise_default: true,
      skip_login_check_only_default: canTrustSummaryPreflight,
      skip_browser_login_default: !auth.interactive_login_allowed,
      skip_cookie_or_playwright_checks_default: true,
      default_app_list_policy: 'skip_when_bound_app_type_unique',
      stop_when_env_token_missing: auth.missing_token_action === 'STOP_AND_REQUEST_ENV_TOKEN' && !auth.can_auto_use,
    },
    command_contract: {
      command_prefix: manifest.command_prefix,
      supported_command_count: manifest.commands.length,
      supported_command_ids: manifest.commands.map(entry => entry.id),
      canonical_builder_commands: commandBriefs(manifest, BUILDER_CORE_COMMAND_IDS),
      forbidden_aliases_available_in: 'openyida commands --json',
      forbidden_alias_count: manifest.forbidden_aliases.length,
      forbidden_aliases: forbiddenAliasBriefs(manifest),
      unknown_command_policy: 'deny_with_manifest_suggestion_before_asking_user',
    },
    bound_context: {
      existing_app_type_policy: 'do_not_call_app_list_by_default',
      skip_app_list_when: [
        'appType is already provided by the user',
        'a bound app context is already available',
      ],
      call_app_list_only_when: [
        'name_search',
        'target_conflict',
        'failure_diagnosis',
      ],
    },
    resource_context_resolution: {
      contract_role: 'structured_runtime_hint_not_skill_stage_rewrite',
      if_bound_app_type_unique: {
        action: 'reuse_bound_app_type',
        command: null,
        skip_command_ids: ['app-list'],
      },
      app_name_search: {
        command_id: 'app-list',
        usage: 'openyida app-list [--type managed|created] [--page N] [--size N]',
      },
      app_forms_or_pages_lookup: {
        command_id: 'list-forms',
        usage: 'openyida list-forms <appType> [--keyword <text>]',
      },
      schema_or_field_lookup: {
        command_id: 'get-schema',
        usages: [
          'openyida get-schema <appType> <formUuid> --summary-json',
          'openyida get-schema <appType> --all --summary-json --keyword <text> --output-dir .cache/openyida/<task>/schemas',
        ],
      },
      preflight_context: {
        command_id: 'agent-capabilities',
        usage: 'openyida agent-capabilities --summary-json',
      },
    },
    paths: {
      workdir: projectRoot,
      page_source_cli_path_policy: 'If builder Bash cwd is the project/ directory, pass page source paths as pages/src/<file>.',
      page_source_examples: [
        'pages/src/home.canvas.jsx',
        'pages/src/dashboard.oyd.jsx',
      ],
    },
  };
}

function compactBuilderPath(builderPath) {
  const environment = builderPath.environment_check_simplification;
  const commandContract = builderPath.command_contract;
  const resourceContext = builderPath.resource_context_resolution;
  const paths = builderPath.paths;
  const auth = {
    mode: builderPath.auth.mode,
    source: builderPath.auth.source,
    store: builderPath.auth.store,
    auth_profile: builderPath.auth.auth_profile,
    corp_id: builderPath.auth.corp_id,
    corp_name: builderPath.auth.corp_name,
    user_id: builderPath.auth.user_id,
    user_name: builderPath.auth.user_name,
    user_auth_store_writable: builderPath.auth.user_auth_store_writable,
    persistence_scope: builderPath.auth.persistence_scope,
    warning: builderPath.auth.warning,
    next_step: builderPath.auth.next_step,
    next_step_commands: builderPath.auth.next_step_commands,
    can_auto_use: builderPath.auth.can_auto_use,
    interactive_login_allowed: builderPath.auth.interactive_login_allowed,
    browser_session_auth_allowed: builderPath.auth.browser_session_auth_allowed,
    auth_runtime: builderPath.auth.auth_runtime,
    credential_source: builderPath.auth.credential_source,
    organization_login: builderPath.auth.organization_login,
    cookie_auth_supported: builderPath.auth.cookie_auth_supported,
    cookie_check_required: builderPath.auth.cookie_check_required,
    playwright_cookie_check_required: builderPath.auth.playwright_cookie_check_required,
    qr_login_required: builderPath.auth.qr_login_required,
    missing_token_action: builderPath.auth.missing_token_action,
  };
  return {
    schema_version: builderPath.schema_version,
    preflight: builderPath.preflight,
    auth,
    runtime: builderPath.runtime,
    browser_verification: builderPath.browser_verification,
    interactive_login: builderPath.interactive_login,
    communication: builderPath.communication,
    host_context: builderPath.host_context,
    environment_check_simplification: {
      minimal_probe_commands: environment.minimal_probe_commands,
      can_skip_default_exploration_when_summary_ok: environment.can_skip_default_exploration_when_summary_ok,
      skip_login_check_only_default: environment.skip_login_check_only_default,
      skip_browser_login_default: environment.skip_browser_login_default,
      skip_cookie_or_playwright_checks_default: environment.skip_cookie_or_playwright_checks_default,
      stop_when_env_token_missing: environment.stop_when_env_token_missing,
      default_app_list_policy: environment.default_app_list_policy,
    },
    command_contract: {
      command_prefix: commandContract.command_prefix,
      supported_command_count: commandContract.supported_command_count,
      canonical_builder_command_ids: commandContract.canonical_builder_commands.map(entry => entry.id),
      forbidden_aliases_available_in: commandContract.forbidden_aliases_available_in,
      forbidden_alias_count: commandContract.forbidden_alias_count,
      unknown_command_policy: commandContract.unknown_command_policy,
    },
    bound_context: {
      existing_app_type_policy: builderPath.bound_context.existing_app_type_policy,
    },
    resource_context_resolution: {
      if_bound_app_type_unique: resourceContext.if_bound_app_type_unique,
      full_contract_in: 'openyida agent-capabilities --json',
    },
    paths: {
      page_source_cli_path_policy: paths.page_source_cli_path_policy,
    },
  };
}

function buildFullAppArtifactRoute(manifest) {
  const workflow = manifest.summary.core_workflows.full_app_build;
  return {
    orchestrator_skill_id: workflow.orchestrator_skill_id,
    requirement_analysis_skill_id: workflow.requirement_analysis_skill_id,
    requirement_brief_path: workflow.requirement_brief_path,
    fast_build: workflow.fast_build,
    visual_decision_policy: workflow.visual_decision_policy,
    user_visible_expression_policy: workflow.user_visible_expression_policy,
    optional_asset_branch: workflow.optional_asset_branch,
    design_mode_policy: workflow.design_mode_policy,
    plan_confirmation_policy: workflow.plan_confirmation_policy,
    navigation_policy: workflow.navigation_policy,
    form_entry_policy: workflow.form_entry_policy,
    divider_style_contract: workflow.divider_style_contract,
    entry_navigation_contract: workflow.entry_navigation_contract,
    application_entry_policy: workflow.application_entry_policy,
    default_nav_order_policy: workflow.default_nav_order_policy,
    final_link_policy: workflow.final_link_policy,
    product_design_policy: workflow.product_design_policy,
    plan_command_ids: workflow.plan_command_ids,
    theme_command_ids: workflow.theme_command_ids,
    navigation_command_ids: workflow.navigation_command_ids,
    artifact_generation: workflow.artifact_generation,
  };
}

function buildApplicationEntryPolicy(builderPath, env = process.env) {
  void env;
  const auth = builderPath.auth || {};
  const injectedAuthUsable = auth.auth_runtime === 'env_token_bootstrap' &&
    auth.can_auto_use === true;

  return {
    schema_version: 1,
    environment: injectedAuthUsable ? 'managed_cloud_agent' : 'non_cloud_agent',
    ...buildEntryDeliveryPolicy(),
    resource_delivery: 'summary_only',
    internal_artifact_delivery: 'never',
    frontend_delivery: 'Infer standalone for a scoped service frontend, persist page navigation hiding and return the verified publish/get-form-config standaloneUrl. No extra flag or navigation URL parameter. Missing verification is incomplete delivery; never silently omit the frontend or replace it with workbench/admin.',
    entries: {
      workbench: 'when_workspace_in_scope',
      custom: 'when_entry_mode_standalone_and_is_render_nav_false_readback',
      admin: 'include',
    },
  };
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.keys(value)
    .sort()
    .reduce((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
}

function buildCommandManifestDigest(manifest) {
  const digestPayload = {
    schema_version: manifest.schema_version,
    command_prefix: manifest.command_prefix,
    global_options: manifest.global_options || [],
    summary: {
      command_count: manifest.summary.command_count,
      group_count: manifest.summary.group_count,
      forbidden_alias_count: manifest.summary.forbidden_alias_count,
      side_effect_counts: manifest.summary.side_effect_counts,
      permission_mode_counts: manifest.summary.permission_mode_counts,
      core_workflows: manifest.summary.core_workflows,
    },
    forbidden_aliases: (manifest.forbidden_aliases || []).map(entry => ({
      pattern: entry.pattern,
      suggested_command_id: entry.suggested_command_id,
      suggested_usage: entry.suggested_usage,
    })),
    commands: manifest.commands.map(entry => ({
      id: entry.id,
      usage: entry.usage,
      requires_login: entry.requires_login,
      output: entry.output,
      side_effect_kind: entry.side_effect && entry.side_effect.kind,
      permission_mode: entry.permission && entry.permission.mode,
      permission_effect: entry.permission && entry.permission.effect,
      args: entry.args || [],
      invocations: entry.invocations || [],
      usage_variants: entry.usage_variants || [],
      canonical: entry.canonical || null,
      task_concurrency: entry.task_concurrency || null,
      notes: entry.notes || [],
    })),
  };

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalize(digestPayload)))
    .digest('hex');
}

function buildIdentity(manifestDigest, env = process.env) {
  const value = (name, fallback) => {
    const text = String(env[name] || '').trim();
    return (text || fallback).slice(0, 200);
  };
  return {
    schema_version: 1,
    package_version: version,
    build_id: value('OPENYIDA_BUILD_ID', version),
    commit_sha: value('OPENYIDA_COMMIT_SHA', 'unknown'),
    bundle_digest: value('OPENYIDA_BUNDLE_DIGEST', 'unknown'),
    command_manifest_digest: manifestDigest,
  };
}

function externalAuthSummary({ auth }) {
  return auth.mode === 'external' ? { auth_mode: auth.mode, auth_runtime: auth.auth_runtime } : {};
}

function buildAgentCapabilitiesSummary() {
  const manifest = buildCommandManifest({ t, version });
  const manifestDigest = buildCommandManifestDigest(manifest);
  const envSnapshot = buildEnvironmentSnapshot();
  const projectResolution = resolveProjectRootCompat({
    projectRoot: envSnapshot.active.projectRoot,
    source: 'environment_snapshot',
    reason: 'environment_active_project_root',
    exists: envSnapshot.active.projectRootExists,
  });
  const projectRoot = projectResolution.projectRoot || envSnapshot.active.projectRoot;
  const skillsDiagnostics = compactSkillsDiagnostics(buildSkillsDiagnosticsCompat(projectResolution));
  const loginStatus = getAuthStatus({ projectRoot, includeSecrets: false });
  const runtime = buildRuntimeSnapshot(projectRoot);
  const assetCapabilities = buildAssetCapabilities(runtime);
  const builderPath = compactBuilderPath(
    buildBuilderPath(loginStatus, projectRoot, manifest, process.env, runtime)
  );
  const applicationEntryPolicy = buildApplicationEntryPolicy(builderPath, process.env);

  return {
    schema_version: 1,
    name: 'openyida-agent-capabilities-summary',
    ...externalAuthSummary(builderPath),
    version,
    login: runtime.tool === 'qwenwork' && loginStatus.auth_mode !== 'external'
      ? { status: loginStatus.status, can_auto_use: loginStatus.can_auto_use === true,
        ...(builderPath.auth.auth_runtime === 'env_token_bootstrap' ? {
          auth_mode: loginStatus.auth_mode, auth_source: loginStatus.auth_source,
          failure_reason: loginStatus.failure_reason,
        } : {}) }
      : compactLogin(loginStatus),
    workdir: projectRoot,
    workdir_exists: !!projectResolution.exists,
    workdir_source: projectResolution.source,
    workdir_reason: projectResolution.reason,
    project_root: compactProjectRootResolution(projectResolution),
    cache_dir: path.join(projectRoot, '.cache'),
    openyida_task_cache_dir: path.join(projectRoot, '.cache', 'openyida'),
    skills: skillsDiagnostics,
    build_identity: buildIdentity(manifestDigest),
    command_manifest_digest: manifestDigest,
    command_manifest_digest_algorithm: 'sha256',
    command_count: manifest.summary.command_count,
    full_capabilities_command: 'openyida agent-capabilities --json',
    full_app_artifact_route: buildFullAppArtifactRoute(manifest),
    application_entry_policy: applicationEntryPolicy,
    link_presentation_policy: buildLinkPresentationPolicy(runtime),
    runtime,
    asset_capabilities: assetCapabilities,
    task_execution: buildTaskExecutionPolicy(),
    builder_path: builderPath,
  };
}

function buildAgentCapabilities() {
  const envSnapshot = buildEnvironmentSnapshot();
  const manifest = buildCommandManifest({ t, version });
  const projectResolution = resolveProjectRootCompat({
    projectRoot: envSnapshot.active.projectRoot,
    source: 'environment_snapshot',
    reason: 'environment_active_project_root',
    exists: envSnapshot.active.projectRootExists,
  });
  const projectRoot = projectResolution.projectRoot || envSnapshot.active.projectRoot;
  const skillsDiagnostics = buildSkillsDiagnosticsCompat(projectResolution);
  const loginStatus = redactLogin(getAuthStatus({ projectRoot, includeSecrets: false }));
  const runtime = buildRuntimeSnapshot(projectRoot);
  const assetCapabilities = buildAssetCapabilities(runtime);
  const builderPath = buildBuilderPath(loginStatus, projectRoot, manifest, process.env, runtime);
  const applicationEntryPolicy = buildApplicationEntryPolicy(builderPath, process.env);
  const manifestDigest = buildCommandManifestDigest(manifest);
  const buildIdentitySnapshot = buildIdentity(manifestDigest);

  return {
    schema_version: 1,
    name: 'openyida-agent-capabilities',
    ...externalAuthSummary(builderPath),
    openyida: {
      version,
      aliases: manifest.aliases,
      command_prefix: manifest.command_prefix,
      build_identity: buildIdentitySnapshot,
    },
    build_identity: buildIdentitySnapshot,
    system: envSnapshot.system,
    active: envSnapshot.active,
    runtime,
    asset_capabilities: assetCapabilities,
    task_execution: buildTaskExecutionPolicy(),
    login: loginStatus,
    application_entry_policy: applicationEntryPolicy,
    link_presentation_policy: buildLinkPresentationPolicy(runtime),
    recommended: {
      preflight_command: 'openyida agent-capabilities --summary-json',
      full_capabilities_command: 'openyida agent-capabilities --json',
      mutation_guard: loginStatus.auth_mode === 'external'
        ? 'Verify the runtime identity and organization before writing. Stop if unavailable or mismatched.'
        : 'Run mutating commands only when login.status is ok or after a successful openyida login.',
      workdir: projectRoot,
      workdir_source: projectResolution.source,
      workdir_reason: projectResolution.reason,
      cache_dir: path.join(projectRoot, '.cache'),
      openyida_task_cache_dir: path.join(projectRoot, '.cache', 'openyida'),
      default_full_app_workflow: manifest.summary.core_workflows.full_app_build,
    },
    builder_path: builderPath,
    skills: {
      index_file: 'skills-index.json',
      entry: 'openyida',
      category_namespace: 'yida-skills/',
      routing_contract: 'Use route_groups[].signals to choose a yida-skills/<area> category, rank only skills in that category by description/tags/signals, then call use_skill when available.',
      note: 'Use host use_skill/search_skills when available; otherwise load only the current-stage SKILL.md selected by the root routing table.',
      installation: skillsDiagnostics,
    },
    commands: {
      count: manifest.summary.command_count,
      group_count: manifest.summary.group_count,
      side_effect_counts: manifest.summary.side_effect_counts,
      permission_mode_counts: manifest.summary.permission_mode_counts,
      read_only_command_ids: manifest.summary.read_only_command_ids,
      mutating_command_ids: manifest.summary.mutating_command_ids,
      allow_command_ids: manifest.summary.allow_command_ids,
      ask_command_ids: manifest.summary.ask_command_ids,
      deny_command_ids: manifest.summary.deny_command_ids,
      core_workflows: manifest.summary.core_workflows,
      forbidden_alias_count: manifest.summary.forbidden_alias_count,
      forbidden_alias_patterns: manifest.summary.forbidden_alias_patterns,
    },
    sideEffects: {
      read_only_preflight: [
        'openyida agent-capabilities --summary-json',
        'openyida env --json',
        'openyida login --check-only --json',
        'openyida commands --json',
      ],
      retry_policy: 'Do not repeat the same failed command without changing login state, organization, parameters, files, or field IDs.',
      completion_contracts: {
        full_app: 'Default full-app build is complete after creating or reusing the app, core forms, primary page, publishing it, and returning up to three verified application entry URLs, with runtime access and developer admin included by default. Summarize business resources in prose; do not deliver one artifact or link card per resource.',
      },
      full_app_data_contract: 'Default full-app page code must not call this.dataSourceMap.* unless the same run created and bound a designer data source; use this.utils.yida.* or an entry-only page by default.',
    },
    command_manifest: {
      schema_version: manifest.schema_version,
      groups: manifest.groups,
      side_effect_schema: manifest.side_effect_schema,
      permission_schema: manifest.permission_schema,
      forbidden_alias_schema: manifest.forbidden_alias_schema,
      forbidden_aliases: manifest.forbidden_aliases,
      summary: manifest.summary,
      commands: manifest.commands,
    },
  };
}

function shouldUseSummary(args = []) {
  return args.includes('--summary-json') || args.includes('--compact');
}

async function run(args = []) {
  const payload = shouldUseSummary(args)
    ? buildAgentCapabilitiesSummary()
    : buildAgentCapabilities();
  console.log(JSON.stringify(payload, null, 2));
}

module.exports = {
  buildAgentCapabilities,
  buildAgentCapabilitiesSummary,
  buildApplicationEntryPolicy,
  buildAssetCapabilities,
  buildLinkPresentationPolicy,
  compactBuilderPath,
  buildCommandManifestDigest,
  buildIdentity,
  run,
};
