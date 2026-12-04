'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

describe('agent-capabilities summary', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.dontMock('../lib/core/env');
    jest.dontMock('../lib/core/utils');
  });

  test.each([
    ['ordinary OAuth', { tool: 'codex' }, {}, 'unsupported', true],
    ['usable session', { tool: 'codex' }, { status: 'ok', can_auto_use: true }, 'unsupported', false],
    ['injected token', { tool: 'yida-agent' }, { auth_source: 'env', status: 'ok', can_auto_use: true }, 'not_required', false],
    ['missing injected token', { tool: 'yida-agent' }, { failure_reason: 'env_token_missing' }, 'not_required', false],
    ['Codex storage access denied', { tool: 'codex' }, { failure_reason: 'auth_store_access_denied', status: 'auth_store_access_denied' }, 'not_required', false],
    ['QwenWork cloud', { tool: 'qwenwork', subtype: 'qwenwork_web' }, {}, 'cloud_token', false],
    ['QwenWork desktop', { tool: 'qwenwork', subtype: 'qwenwork_desktop' }, {}, 'desktop_ticket', false],
  ])('device fallback discovery preserves %s authentication', (_name, runtime, login, mode, hasDeviceFallback) => {
    jest.doMock('../lib/core/env', () => ({
      buildEnvironmentSnapshot: () => ({ active: { projectRoot: os.tmpdir(), projectRootExists: true } }),
    }));
    jest.doMock('../lib/core/utils', () => ({
      findProjectRoot: () => os.tmpdir(),
      getAuthStatus: () => ({ auth_mode: 'token', status: 'not_logged_in', can_auto_use: false, ...login }),
      detectRuntimeCapabilities: () => runtime,
    }));
    const { buildAgentCapabilities, buildAgentCapabilitiesSummary } = require('../lib/core/agent-capabilities');
    for (const snapshot of [buildAgentCapabilitiesSummary(), buildAgentCapabilities()]) {
      const interactive = snapshot.builder_path.interactive_login;
      expect(interactive.mode).toBe(mode);
      if (login.failure_reason === 'auth_store_access_denied') {
        expect(snapshot.builder_path.auth.missing_token_action).toBe('STOP_AND_REPAIR_AUTH_STORAGE');
        expect(interactive.agent_action).toBe('repair_auth_storage_before_login');
      }
      if (hasDeviceFallback) {
        expect(interactive.recommended_command).toBeNull();
        expect(interactive.device_fallback).toMatchObject({
          when: 'user_requested_device_login_or_loopback_callback_unreachable',
          request_command: 'openyida login --device --request-only --json',
          poll_command: 'openyida login --device --poll --json',
        });
      } else {
        expect(JSON.stringify(interactive)).not.toContain('device_fallback');
      }
    }
  });

  test.each([
    ['default host login', { credential_source: 'qwenwork_cloud' }, 'cloud_token'],
    ['selected OAuth organization', { auth_profile: 'fixture-profile', credential_source: 'dingtalk_oauth' }, 'caller_open_url'],
  ])('Web exposes explicit device organization login while preserving %s', (_name, login, mode) => {
    jest.doMock('../lib/core/env', () => ({ buildEnvironmentSnapshot: () => ({ active: { projectRoot: os.tmpdir() } }) }));
    jest.doMock('../lib/core/utils', () => ({ findProjectRoot: () => os.tmpdir(),
      getAuthStatus: () => ({ auth_mode: 'token', status: 'ok', can_auto_use: true, ...login }),
      detectRuntimeCapabilities: () => ({ tool: 'qwenwork', subtype: 'qwenwork_web', capabilities: { agent_browser: true } }),
    }));
    const snapshot = require('../lib/core/agent-capabilities').buildAgentCapabilitiesSummary();
    expect(snapshot.builder_path.interactive_login.mode).toBe(mode);
    expect(snapshot.builder_path.interactive_login.recommended_command).toBe(mode === 'cloud_token' ? null : 'openyida login --no-browser');
    expect(snapshot.builder_path.auth.organization_login).toMatchObject({
      oauth_command: 'openyida login --device --request-only --json',
      device_login: { mode: 'device_code', browser_owner: 'user', poll_command: 'openyida login --device --poll --json' },
    });
  });

  test('task policy changes affect the manifest digest and capability output', () => {
    const capabilities = require('../lib/core/agent-capabilities');
    const manifest = require('../lib/core/command-manifest').buildCommandManifest({ version: 'test', t: key => key });
    const before = capabilities.buildCommandManifestDigest(manifest);
    manifest.commands.find(entry => entry.id === 'publish').task_concurrency.sourcePosition = 7;
    expect(capabilities.buildCommandManifestDigest(manifest)).not.toBe(before);
    expect(capabilities.buildAgentCapabilitiesSummary().task_execution).toMatchObject({
      delegation: { optional: true, status: 'host_tool_inventory_required' }, cli_batch: { default_concurrency: 1 },
    });
  });

  test('summary exposes Fast-only reading and dependency policies alongside unchanged Plan contracts', () => {
    const { buildAgentCapabilitiesSummary } = require('../lib/core/agent-capabilities');
    const manifest = require('../lib/core/command-manifest').buildCommandManifest({ version: 'test', t: key => key });
    const workflow = manifest.summary.core_workflows.full_app_build;
    const route = buildAgentCapabilitiesSummary().full_app_artifact_route;
    expect(route.fast_build).toEqual(workflow.fast_build);
    expect(route.fast_build).toMatchObject({
      scope: 'Fast_only',
      workflow_file: 'yida-skills/skills/yida-app/workflow/fast-build.md',
      outputs: ['app_theme.css'],
    });
    expect(route.fast_build.reading_policy).toContain('Do not traverse the nine stage workflows');
    expect(route.fast_build.parallel_policy).toContain('actual host tools and task_concurrency');
    expect(route.fast_build.parallel_policy).toContain('serialize shared writes and unaudited commands');
    expect(route.plan_confirmation_policy).toEqual(workflow.plan_confirmation_policy);
    expect(route.plan_command_ids).toEqual(workflow.plan_command_ids);
    expect(route.plan_command_ids).toContain('design-plan.materialize');
  });

  test('exposes non-cloud search and QwenWork generation runtime defaults', () => {
    const { buildAssetCapabilities } = require('../lib/core/agent-capabilities');
    const local = buildAssetCapabilities({ tool: 'codex', runtime: 'desktop_shell', subtype: 'codex' }, {});
    expect(local).toMatchObject({
      host: { tool: 'codex', class: 'non_cloud' },
      online_search: { status: 'available', available: true },
      image_search: { status: 'available', available: true },
      image_generation: { status: 'unknown', available: null },
      requires_host_tool_inventory_check: true,
    });

    const qwenwork = buildAssetCapabilities(
      { tool: 'qwenwork', runtime: 'desktop_shell', subtype: 'qwenwork_desktop' },
      {}
    );
    expect(qwenwork).toMatchObject({
      host: { tool: 'qwenwork', class: 'non_cloud' },
      online_search: { status: 'available', available: true },
      image_search: { status: 'available', available: true },
      image_generation: { status: 'available', available: true },
      requires_host_tool_inventory_check: true,
    });

    const declared = buildAssetCapabilities(
      { tool: 'qwenwork', runtime: 'web_sandbox', subtype: 'qwenwork_web' },
      {
        OPENYIDA_AGENT_ONLINE_SEARCH: '1',
        OPENYIDA_AGENT_IMAGE_SEARCH: '1',
        OPENYIDA_AGENT_IMAGE_GENERATION: '0',
      }
    );
    expect(declared).toMatchObject({
      online_search: { status: 'available', available: true },
      image_search: { status: 'available', available: true },
      image_generation: { status: 'unavailable', available: false },
      requires_host_tool_inventory_check: true,
    });
  });

  test('application entry policy includes developer admin regardless of injected auth or host signals', () => {
    const { buildApplicationEntryPolicy } = require('../lib/core/agent-capabilities');

    expect(buildApplicationEntryPolicy({
      auth: { auth_runtime: 'env_token_bootstrap', can_auto_use: true },
      runtime: { runtime: 'desktop_shell' },
    }, { CODEX_SHELL: '1', CODEX_CI: '1' })).toMatchObject({
      environment: 'managed_cloud_agent',
      entries: { admin: 'include' },
    });

    expect(buildApplicationEntryPolicy({
      auth: { auth_runtime: 'token_oauth_session', can_auto_use: true },
      runtime: { runtime: 'web_sandbox', tool: 'mulerun' },
    }, { OPENYIDA_MANAGED_RUNTIME: 'cloud' })).toMatchObject({
      environment: 'non_cloud_agent',
      entries: { admin: 'include' },
    });

    expect(buildApplicationEntryPolicy({
      auth: { auth_runtime: 'env_token_bootstrap', can_auto_use: false },
      runtime: { runtime: 'web_sandbox', tool: 'mulerun' },
    }, {})).toMatchObject({
      environment: 'non_cloud_agent',
      entries: { admin: 'include' },
    });

    expect(buildApplicationEntryPolicy({
      runtime: { runtime: 'web_sandbox', tool: 'mulerun' },
    }, { OPENYIDA_MANAGED_RUNTIME: 'cloud' })).toMatchObject({
      environment: 'non_cloud_agent',
      entries: { admin: 'include' },
    });
  });

  test.each([
    ['qwenwork', 'qwenwork_desktop', 'host_show_link', 'artifact_show_link'],
    ['qwenwork', 'qwenwork_web', 'host_show_link', 'show_link'],
    ['qwenwork', null, 'host_show_link', null],
    ['codex', 'codex', 'host_default', null],
    [null, null, 'host_default', null],
  ])('summary and full diagnostics route link presentation for %s/%s', (tool, subtype, mode, preferredTool) => {
    jest.doMock('../lib/core/env', () => ({
      buildEnvironmentSnapshot: () => ({ active: { projectRoot: os.tmpdir(), projectRootExists: true } }),
    }));
    jest.doMock('../lib/core/utils', () => ({
      findProjectRoot: () => os.tmpdir(),
      getAuthStatus: () => ({ status: 'ok', can_auto_use: true }),
      detectRuntimeCapabilities: () => ({ tool, subtype, runtime: subtype === 'qwenwork_web' ? 'web_sandbox' : 'desktop_shell' }),
    }));
    const { buildAgentCapabilities, buildAgentCapabilitiesSummary } = require('../lib/core/agent-capabilities');
    const summary = buildAgentCapabilitiesSummary();
    const full = buildAgentCapabilities();
    expect(summary.link_presentation_policy).toEqual(full.link_presentation_policy);
    expect(summary.link_presentation_policy.mode).toBe(mode);
    // A host marker must not claim the actual tool is installed or a card rendered.
    if (mode === 'host_show_link') {
      expect(summary.link_presentation_policy).toMatchObject({
        applies_to: 'current_yida_entry_at_end_of_each_turn',
        timing: 'before_final_reply',
        max_calls_per_turn: 1,
        target: 'single_updated_page_workbench_entry_otherwise_adminUrl',
        target_selection: {
          single_page_update: {
            count_by: 'distinct_appType_and_formUuid_in_this_turn',
            repeated_updates: 'count_same_page_once',
            read_only_operations: 'do_not_count',
            target: 'modified_page_confirmed_workbench_entry',
            target_path: '/workbench/{formUuid}',
          },
          otherwise: { target: 'current_application_confirmed_adminUrl', target_path: '/admin' },
        },
        other_links: 'preserve_existing_delivery_and_workflow',
        preferred_tool: preferredTool,
        tool_availability: 'unknown_until_declared_by_host',
        requires_host_tool_inventory_check: true,
        success_means: 'presentation_request_accepted_only_not_registration_or_rendering',
        completion_gate: {
          host: 'qwenwork',
          required_when: 'verified_target_and_available_host_link_tool_unless_user_excludes_target',
          evidence: 'actual_host_tool_result_for_selected_url_in_current_turn',
          enforcement_owner: 'host_agent',
        },
      });
      const { buildCommandManifest } = require('../lib/core/command-manifest');
      expect(buildCommandManifest().summary.core_workflows.full_app_build.link_presentation_gate)
        .toEqual(summary.link_presentation_policy.completion_gate);
      expect(summary.application_entry_policy.entries.admin).toBe('include');
      expect(summary.application_entry_policy.entry_delivery.max_count).toBe(3);
    } else {
      expect(summary.link_presentation_policy).toEqual({ mode: 'host_default' });
    }
  });

  test.each([
    ['qwenwork_desktop', 'token_oauth_session'],
    ['codex', 'token_oauth_session'],
    ['mulerun', 'env_token_bootstrap'],
  ])('reports verified runtime and developer entries with host-managed presentation for %s', (tool, authRuntime) => {
    const { buildApplicationEntryPolicy } = require('../lib/core/agent-capabilities');
    const { buildCommandManifest } = require('../lib/core/command-manifest');
    const policy = buildApplicationEntryPolicy({
      auth: { auth_runtime: authRuntime, can_auto_use: true },
      runtime: { tool },
    });
    const manifestPolicy = buildCommandManifest().summary.core_workflows.full_app_build.application_entry_policy;

    expect(policy.delivery_unit).toBe('application_entries');
    expect(policy.entries.admin).toBe('include');
    expect(policy.entry_delivery).toEqual(manifestPolicy.entry_delivery);
    expect(policy.entry_delivery).toEqual({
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
    });
    // 消费方调整本次结果时，不能污染后续能力查询或其他宿主。
    policy.entry_delivery.by_scope['service-management'].pop();
    expect(buildApplicationEntryPolicy({}).entry_delivery.by_scope['service-management'])
      .toEqual(['frontend', 'management', 'admin']);
  });

  test('YIDA_AUTH_ENABLED does not skip environment snapshot or auth status checks', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-agent-cap-fast-'));
    const buildEnvironmentSnapshot = jest.fn(() => ({
      active: {
        projectRoot,
        projectRootExists: true,
      },
    }));
    const getAuthStatus = jest.fn(() => ({
      ok: true,
      auth_mode: 'token',
      auth_source: 'env',
      auth_store: 'env',
      corp_id: 'corpRuntime',
      corp_name: '运行时组织',
      user_id: 'userRuntime',
      user_auth_store_writable: null,
      persistence_scope: 'process',
      status: 'ok',
      can_auto_use: true,
    }));
    const findProjectRoot = jest.fn(() => {
      throw new Error('findProjectRoot should not be needed when env snapshot provides project root');
    });

    jest.doMock('../lib/core/env', () => ({ buildEnvironmentSnapshot }));
    jest.doMock('../lib/core/utils', () => ({ findProjectRoot, getAuthStatus }));

    process.env.YIDA_AUTH_ENABLED = 'true';
    process.env.OPENYIDA_MANAGED_RUNTIME = 'cloud';
    process.env.OPENYIDA_ACCESS_TOKEN = 'runtime-access-token';
    process.env.OPENYIDA_TOKEN_CORP_ID = 'corpRuntime';
    process.env.OPENYIDA_TOKEN_CORP_NAME = '运行时组织';
    process.env.OPENYIDA_TOKEN_USER_ID = 'userRuntime';

    try {
      const { buildAgentCapabilitiesSummary } = require('../lib/core/agent-capabilities');
      const summary = buildAgentCapabilitiesSummary();

      expect(buildEnvironmentSnapshot).toHaveBeenCalledTimes(1);
      expect(getAuthStatus).toHaveBeenCalledWith({ projectRoot, includeSecrets: false });
      expect(findProjectRoot).not.toHaveBeenCalled();
      expect(() => JSON.parse(JSON.stringify(summary))).not.toThrow();
      expect(summary).toMatchObject({
        schema_version: 1,
        name: 'openyida-agent-capabilities-summary',
        login: {
          status: 'ok',
          auth_mode: 'token',
          auth_source: 'env',
          auth_store: 'env',
          corp_id: 'corpRuntime',
          corp_name: '运行时组织',
          user_id: 'userRuntime',
          user_auth_store_writable: null,
          persistence_scope: 'process',
          can_auto_use: true,
        },
        workdir: projectRoot,
        workdir_exists: true,
        builder_path: {
          auth: {
            source: 'env',
            store: 'env',
            corp_id: 'corpRuntime',
            corp_name: '运行时组织',
            user_id: 'userRuntime',
            user_auth_store_writable: null,
            persistence_scope: 'process',
            can_auto_use: true,
            interactive_login_allowed: false,
            browser_session_auth_allowed: false,
          },
          interactive_login: {
            mode: 'not_required',
            browser_owner: 'none',
            recommended_command: null,
            reason: 'env_token_bootstrap',
          },
        },
      });
      expect(summary).not.toHaveProperty('precheck');
      expect(JSON.stringify(summary)).not.toContain('host_injected');
      expect(JSON.stringify(summary)).not.toContain('host_token');
      expect(JSON.stringify(summary)).not.toContain('runtime_auth_provisioned');
      expect(summary.command_manifest_digest).toMatch(/^[a-f0-9]{64}$/);
      expect(summary.build_identity).toEqual({
        schema_version: 1,
        package_version: expect.any(String),
        build_id: expect.any(String),
        commit_sha: 'unknown',
        bundle_digest: 'unknown',
        command_manifest_digest: summary.command_manifest_digest,
      });
      expect(summary.application_entry_policy).toEqual({
        schema_version: 1,
        environment: 'managed_cloud_agent',
        delivery_unit: 'application_entries',
        presentation: 'host_managed',
        entry_delivery: expect.objectContaining({ max_count: 3 }),
        resource_delivery: 'summary_only',
        internal_artifact_delivery: 'never',
        frontend_delivery: expect.stringContaining('verified publish/get-form-config standaloneUrl'),
        entries: {
          workbench: 'when_workspace_in_scope',
          custom: 'when_entry_mode_standalone_and_is_render_nav_false_readback',
          admin: 'include',
        },
      });
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  test('reports immutable CI build identity in summary and full diagnostics', () => {
    process.env.OPENYIDA_BUILD_ID = 'openyida-phase6-build';
    process.env.OPENYIDA_COMMIT_SHA = 'abc123def456';
    process.env.OPENYIDA_BUNDLE_DIGEST = 'sha256:bundle123';

    const capabilities = require('../lib/core/agent-capabilities');
    const summary = capabilities.buildAgentCapabilitiesSummary();
    const full = capabilities.buildAgentCapabilities();

    expect(summary.build_identity).toEqual({
      schema_version: 1,
      package_version: expect.any(String),
      build_id: 'openyida-phase6-build',
      commit_sha: 'abc123def456',
      bundle_digest: 'sha256:bundle123',
      command_manifest_digest: summary.command_manifest_digest,
    });
    expect(full.build_identity).toEqual(summary.build_identity);
    expect(full.openyida.build_identity).toEqual(summary.build_identity);
  });

  test('non-runtime access token path still uses existing summary checks', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-agent-cap-slow-'));
    const buildEnvironmentSnapshot = jest.fn(() => ({
      active: {
        projectRoot,
        projectRootExists: true,
      },
    }));
    const getAuthStatus = jest.fn(() => ({
      ok: false,
      auth_mode: 'token',
      auth_source: 'project_legacy',
      auth_store: 'project_cache',
      corp_id: 'corp-a',
      corp_name: '组织 A',
      user_auth_store_writable: true,
      persistence_scope: 'project',
      status: 'not_logged_in',
      can_auto_use: false,
      candidate_count: 1,
      candidates: [
        {
          auth_profile: 'profile-a',
          corp_id: 'corp-a',
          corp_name: '组织 A',
          user_id: 'user-a',
        },
      ],
      next_step: 'Run openyida auth profiles, then switch to an existing profile.',
      next_step_commands: [
        'openyida auth profiles',
        'openyida auth profile switch <auth_profile>',
      ],
    }));
    const findProjectRoot = jest.fn(() => {
      throw new Error('findProjectRoot is only needed by the runtime fast path');
    });

    jest.doMock('../lib/core/env', () => ({ buildEnvironmentSnapshot }));
    jest.doMock('../lib/core/utils', () => ({ findProjectRoot, getAuthStatus }));

    delete process.env.YIDA_AUTH_ENABLED;
    delete process.env.OPENYIDA_ACCESS_TOKEN;

    try {
      const { buildAgentCapabilitiesSummary } = require('../lib/core/agent-capabilities');
      const summary = buildAgentCapabilitiesSummary();

      expect(buildEnvironmentSnapshot).toHaveBeenCalledTimes(1);
      expect(getAuthStatus).toHaveBeenCalledWith({ projectRoot, includeSecrets: false });
      expect(findProjectRoot).not.toHaveBeenCalled();
      expect(summary).not.toHaveProperty('precheck');
      expect(summary.login).toMatchObject({
        status: 'not_logged_in',
        auth_mode: 'token',
        auth_source: 'project_legacy',
        auth_store: 'project_cache',
        corp_id: 'corp-a',
        corp_name: '组织 A',
        user_auth_store_writable: true,
        persistence_scope: 'project',
        candidate_count: 1,
        candidates: [
          expect.objectContaining({
            auth_profile: 'profile-a',
            corp_name: '组织 A',
          }),
        ],
        next_step: 'Run openyida auth profiles, then switch to an existing profile.',
        next_step_commands: [
          'openyida auth profiles',
          'openyida auth profile switch <auth_profile>',
        ],
        can_auto_use: false,
      });
      expect(summary.builder_path.auth).toMatchObject({
        source: 'project_legacy',
        store: 'project_cache',
        corp_id: 'corp-a',
        corp_name: '组织 A',
        user_auth_store_writable: true,
        persistence_scope: 'project',
        next_step: 'Run openyida auth profiles, then switch to an existing profile.',
        next_step_commands: [
          'openyida auth profiles',
          'openyida auth profile switch <auth_profile>',
        ],
      });
      expect(summary.application_entry_policy).toMatchObject({
        environment: 'non_cloud_agent',
        entries: {
          workbench: 'when_workspace_in_scope',
          custom: 'when_entry_mode_standalone_and_is_render_nav_false_readback',
          admin: 'include',
        },
      });
      expect(summary.builder_path.auth).not.toHaveProperty('runtime_auth_provisioned');
    } finally {
      fs.rmSync(projectRoot, { recursive: true, force: true });
    }
  });
});
