#!/usr/bin/env node

'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Bound the compressed package containing runtime code, templates and built-in Skills.
// Node 20 gzip measures 3,209,236 bytes after workspace, draft and ask integration.
const MAX_TARBALL_BYTES = 3136 * 1024;
// Bound installed package bytes independently of compression.
// Workspace/designer drafts, organization login and native process creation:
// Node 20 measures 11,430,078 unpacked bytes / 934 files; next 16 KiB boundary.
const MAX_UNPACKED_BYTES = 11168 * 1024;
// Keep packaged file growth explicit; runtime resources must also pass required-entry checks.
const MAX_ENTRY_COUNT = 934;
// Prevent oversized individual runtime or Skill resources.
const MAX_SINGLE_FILE_BYTES = 512 * 1024;

const REQUIRED_PACKAGE_FILES = [
  'lib/app/form-draft.js',
  'lib/process/approval-flow-draft.js',
  'lib/process/flow-draft.js',
  'lib/integration/logic-flow-draft.js',
  'lib/integration/logic-flow-draft-graph.js',
  'lib/integration/integration-data-delete.js',
  'lib/app/workspace-page-guard.js',
  ...['build.js', 'local.js', 'inspect.js', 'authoring.js', 'compare.js', 'selection.js', 'portable.js', 'page-bridge.js', 'cli-contract.js', 'runtime-contract.json', 'authoring-contract.json']
    .map(name => `lib/code-workspace/${name}`),
  'yida-skills/skills/yida-code-workspace/references/tools.md',
  'lib/ask/ask.js',
  'lib/ask/client.js',
  'lib/ask/contract.js',
  'lib/ask/conversation.js',
  'lib/ask/operations.json',
  'lib/monitor/monitor.js',
  'yida-skills/skills/yida-ask/SKILL.md',
  'yida-skills/skills/yida-ask/references/atomic-entry.md',
  'yida-skills/skills/yida-ask/references/conversation.md',
  'yida-skills/skills/yida-ask/references/operations.md',
  'yida-skills/skills/yida-ask/references/query-analysis.md',
  'yida-skills/skills/yida-ask/references/result-contract.md',
  'yida-skills/skills/yida-ask/references/subjects-relations.md',
  'yida-skills/skills/yida-monitor/SKILL.md',
  'lib/auth/codex-windows.js',
  'lib/auth/diagnose.js',
  'yida-skills/skills/yida-login/references/codex-windows.md',
  ...['analysis-metric', 'analysis-chart', 'analysis-echarts']
    .map(name => `lib/samples/yida-custom-chart-comp/${name}.canvas.jsx`),

  'yida-skills/skills/yida-digital-employee-approval/SKILL.md',
  ...['access', 'data-and-privacy', 'operations', 'workbench']
    .map(name => `yida-skills/skills/yida-digital-employee-approval/references/${name}.md`),
  'lib/core/form-date-clear.js',
  'yida-skills/skills/report-to-native-datav/SKILL.md',
  'lib/app/datav.js',
  'lib/app/datav-designer.js',
  'yida-skills/skills/yida-datav/references/components-and-configuration.md',
  'yida-skills/skills/yida-datav/SKILL.md',
  'lib/core/babel.js',
  'yida-skills/references/user-facing-summary.md',
  'lib/navigation/page-navigation.js',
  'lib/task-center/navigation.js',
  'lib/solution-template/solution-template.js',
  'yida-skills/skills/yida-solution-template/SKILL.md',
  'lib/feedback/github.js',
  'lib/feedback/github-setup.js',
  'lib/print-template/builder.js',
  'lib/print-template/codes.js',
  'lib/print-template/contract.js',
  'lib/print-template/detail.js',
  'lib/print-template/model.js',
  'lib/print-template/print-template.js',
  'lib/print-template/scenes.js',
  'lib/samples/yida-print-template/approval.json',
  'lib/samples/yida-print-template/codes.json',
  'lib/samples/yida-print-template/delivery.json',
  'lib/samples/yida-print-template/order.json',
  'lib/samples/yida-print-template/quotation.json',
  'lib/samples/yida-print-template/receipt.json',
  'yida-skills/skills/yida-print-template/SKILL.md',
  'yida-skills/skills/yida-print-template/references/detail.md',
  'yida-skills/skills/yida-print-template/references/guide.md',
  'yida-skills/skills/yida-print-template/references/scenarios.md',
  'lib/app/custom-button.js',
  'yida-skills/skills/yida-custom-button/SKILL.md',
  'lib/app/form-message.js',
  'yida-skills/skills/yida-form-message/SKILL.md',
  'yida-skills/skills/yida-form-message/references/guide.md',
  'lib/task-center/workflow.js',
  'lib/task-center/workflow-loader.js',
  'lib/samples/yida-task-center/progress.canvas.jsx',
  'lib/samples/yida-task-center/filters.jsx',
  'yida-skills/skills/yida-canvas-data-binding/references/workflow-capabilities.md',
  'lib/task-center/contract.js',
  'lib/task-center/loader.js',
  'lib/task-center/lookups.js',
  'lib/task-center/scaffold.js',
  'lib/samples/yida-task-center/center.canvas.jsx',
  'yida-skills/skills/yida-task-center/SKILL.md',
  'yida-skills/skills/yida-task-center/references/task-filters.md',
  'lib/app/app-settings.js',
  'lib/app/data-card.js',
  'lib/app/data-card-builder.js',
  'lib/app/data-card-release.js',
  'lib/app/cool-card.js',
  'lib/samples/yida-cool-card/project-brief.json',
  'yida-skills/skills/yida-data-card/SKILL.md',
  'yida-skills/skills/yida-data-card/references/chart-config.md',
  'yida-skills/skills/yida-data-card/references/release.md',
  'yida-skills/skills/yida-cool-card/SKILL.md',
  'yida-skills/skills/yida-cool-card/references/configuration.md',
  'yida-skills/skills/yida-cool-card/references/design.md',
  'lib/feedback/report.js',
  'lib/feedback/command-log.js',
  'yida-skills/skills/yida-feedback/references/user-interaction.md',
  'yida-skills/skills/yida-feedback/SKILL.md',
  'yida-skills/skills/yida-feedback/references/report-input.md',
  'yida-skills/skills/yida-feedback/references/github-contribution.md',
  'yida-skills/skills/yida-feedback/references/github-setup.md',
  'lib/permission/permission-scope.js',
  'lib/permission/matrix-availability.js',
  'yida-skills/skills/yida-form-permission/references/row-field-access.md',
  'lib/integration/integration-message-roles.js',
  'lib/process/services/process-actor-config.js',
  'yida-skills/skills/yida-flow-node-config/SKILL.md',
  'yida-skills/skills/yida-flow-node-config/references/actors.md',
  ...['actions', 'fields', 'start', 'human', 'control', 'data', 'notifications', 'extensions', 'conditions-variables']
    .map(name => `yida-skills/skills/yida-flow-node-config/references/${name}.md`),
  'yida-skills/skills/yida-integration/references/cli-options.md',
  'yida-skills/skills/yida-integration/references/spec-authoring.md',
  'lib/style/data-manage-style.js',
  'lib/style/native-data-manage.js',
  'lib/style/data-manage-presets.json',
  'yida-skills/skills/yida-data-manage-ui/SKILL.md',
  'yida-skills/skills/yida-data-manage-ui/references/style-decisions.md',
  'yida-skills/skills/yida-data-manage-ui/references/token-and-css.md',
  'yida-skills/skills/yida-data-manage-ui/references/custom-layouts.md',
  'yida-skills/skills/yida-data-manage-ui/references/column-emphasis.md',
  'lib/app/app-theme.js',
  'lib/app/analysis.js',
  'yida-skills/skills/yida-analysis-query/SKILL.md',
  'lib/app/theme-source.js',
  'lib/app/mobile-brand-tokens.js',
  'lib/app/report-theme-tokens.js',
  'lib/report/analysis-presentation.js',
  'lib/samples/yida-code-workspace/analysis-card.jsx',
  'lib/samples/yida-code-workspace/analysis-content.jsx',
  'lib/samples/yida-code-workspace/analysis-card.css',
  'yida-skills/skills/yida-code-workspace/references/analysis-cards.md',
  ...['analysis-card-content', 'analysis-card-explorer', 'canvas-analysis-card']
    .map(name => `lib/samples/openyida-scaffold/${name}.canvas.jsx`),
  ...['analysis-metric', 'analysis-chart', 'analysis-echarts']
    .map(name => `lib/samples/yida-custom-chart-comp/${name}.canvas.jsx`),
  'yida-skills/skills/yida-programmable-card/references/independent-query-api.md',
  'yida-skills/skills/yida-programmable-card/references/presentation.md',
  'yida-skills/skills/yida-programmable-card/SKILL.md',
  'yida-skills/skills/yida-report-to-custom-page/SKILL.md',
  'yida-skills/skills/yida-report-to-custom-page/references/binding.md',
  'yida-skills/skills/yida-report-to-custom-page/references/query-api.md',
  'yida-skills/skills/yida-programmable-card/references/code-canvas.md',
  'yida-skills/skills/yida-programmable-card/references/native-report.md',
  'lib/core/theme-widget.js',
  'lib/app/nav-group-create.js',
  'yida-skills/skills/yida-design/references/responsive-layout.md',
  'yida-skills/skills/yida-design/sub_skill/ui-improve/SKILL.md',
  ...['application-coverage', 'backup-and-restore', 'component-replacement', 'confirmation']
    .map(name => `yida-skills/skills/yida-design/sub_skill/ui-improve/references/${name}.md`),
  'lib/app/upgrade-app-theme.js',
  'lib/app/agent-app-type.js',
  'lib/app/prepare-app-theme-upgrade.js',
  'lib/app/form-layout-upgrade.js',
  'lib/app/form-layout-migration.js',
  'lib/app/services/form-dividers.js',
  'yida-skills/skills/yida-form-layout-upgrade/SKILL.md',
  'yida-skills/skills/yida-upgrade-app-theme/SKILL.md',
  'yida-skills/skills/yida-upgrade-app-theme/references/page-migration.md',
  'bin/yida.js',
  'lib/core/managed-policy.js',
  'lib/auth/qwenwork-client.js',
  'lib/auth/qwenwork.js',
  'lib/app/create-form/batch.js',
  'lib/app/application-entry-urls.js',
  'lib/app/app-entry.js',
  'lib/app/inline-css-guard.js',
  'lib/app/canvas-icon-guard.js',
  'lib/app/canvas-navigation-guard.js',
  'lib/app/canvas-path-guard.js',
  'lib/samples/openyida-scaffold/canvas-navigation.jsx',
  'lib/samples/openyida-scaffold/canvas-admin-entry.jsx',
  'lib/samples/openyida-scaffold/canvas-view-state.jsx',
  'lib/samples/openyida-scaffold/file-upload-client.jsx',
  'lib/samples/openyida-scaffold/canvas-file-upload.jsx',
  'yida-skills/skills/yida-canvas-custom-page/references/file-upload.md',
  'yida-skills/skills/yida-canvas-custom-page/references/view-state-recovery.md',
  'yida-skills/skills/yida-canvas-data-binding/references/business-action-permissions.md',
  'lib/asset/asset-execution.js',
  'lib/app/canvas-icon-exports.json',
  'lib/design-plan/preview.js',
  'lib/design-plan/confirmation.js',
  'lib/design-plan/rebase.js',
  'lib/design-plan/entry-navigation.js',
  'lib/design-plan/navigation-policy.js',
  'yida-skills/skills/yida-app/references/entry-navigation.md',
  'yida-skills/skills/yida-app/workflow/incremental-preview.md',
  'yida-skills/skills/yida-create-form-page/references/batch-forms.md',
  'lib/core/utils.js',
  'lib/core/process-approver-query.js',
  'lib/core/source-repair.js',
  'lib/app/theme-scope.js',
  'lib/core/theme-brand-scale.js',
  'lib/design/palette-contrast.js',
  'yida-skills/references/source-repair.md',
  'lib/asset/asset-plan.js',
  'lib/asset/attachment-upload.js',
  'lib/process/services/process-actions.js',
  'lib/process/process-tasks.js',
  'yida-skills/skills/yida-data-management/references/process-task-transfer.md',
  'lib/process/services/process-field-permissions.js',
  'lib/process/services/process-form-fields.js',
  'lib/process/process-fields.js',
  'lib/permission/package-type.js',
  'lib/integration/integration-batch-data.js',
  'lib/integration/integration-data-retrieve.js',
  'yida-skills/skills/yida-integration/references/batch-data.md',
  'project/config.json',
  'scripts/postinstall.js',
  'yida-skills/SKILL.md',
  'yida-skills/skills-index.json',
  'yida-skills/skills/yida-requirement-analysis/references/experience-groups.md',
  'yida-skills/skills/yida-requirement-analysis/references/handoff.md',
  'yida-skills/skills/yida-design/references/navigation-decision.md',
  'yida-skills/skills/yida-design/references/theme-preview-images.json',
  'yida-skills/skills/yida-design/templates/theme-selector.html',
  'yida-skills/skills/yida-design/templates/design-themes/index.json',
  'yida-skills/skills/yida-design/templates/design-themes/basic-tokens.json',
  'lib/app/application-style.js',
  'yida-skills/skills/yida-design/references/application-style-library.md',
  'yida-skills/skills/yida-design/references/theme/application-style-recipes.css',
  ...require('../yida-skills/skills/yida-design/templates/design-themes/index.json').themes
    .flatMap(theme => [theme.templatePath, theme.cssTemplatePath, theme.formLayoutPath]
      .map(file => `yida-skills/skills/yida-design/${file}`)),
  'yida-skills/skills/yida-design/scripts/validate_design_themes.py',
  'lib/samples/openyida-scaffold/canvas-dialog.canvas.jsx',
  ...['shared', 'sidebar', 'side', 'top', 'mixed', 'dock', 'tabs', 'data', 'content'].map(name => `lib/samples/openyida-scaffold/canvas-nav/${name}.jsx`),
  'yida-skills/skills/yida-canvas-custom-page/references/dialog-guide.md',
];

const FORBIDDEN_PACKAGE_PREFIXES = [
  'agent/',
  'docs/',
  'scripts/e2e-real/',
  'scripts/eval/',
  'tests/',
  'yida-skills/skills/yida-design/references/style-designs/',
  'yida-skills/skills/yida-design/sub_skill/yida-design-plan/templates/design-themes/',
];

const ALLOWED_PACKAGE_SCRIPTS = new Set([
  'scripts/postinstall.js',
]);

const STATIC_RELATIVE_REQUIRE = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

function sizeLimitMessage(label, actual, limit) {
  return `${label} is ${formatBytes(actual)} (${actual} bytes), above ${formatBytes(limit)} (${limit} bytes) by ${actual - limit} bytes`;
}

function getPackageBudgetErrors(pack) {
  const errors = [];
  if (pack.size > MAX_TARBALL_BYTES) {
    errors.push(sizeLimitMessage('tarball', pack.size, MAX_TARBALL_BYTES));
  }
  if (pack.unpackedSize > MAX_UNPACKED_BYTES) {
    errors.push(sizeLimitMessage('unpacked package', pack.unpackedSize, MAX_UNPACKED_BYTES));
  }
  if (pack.entryCount > MAX_ENTRY_COUNT) {
    errors.push(`package has ${pack.entryCount} files, above ${MAX_ENTRY_COUNT}`);
  }
  return errors;
}

function fail(message) {
  console.error('npm package validation failed:');
  console.error('  error ' + message);
  process.exit(1);
}

function resolveNpmBin() {
  if (process.env.OPENYIDA_NPM_BIN) {
    return process.env.OPENYIDA_NPM_BIN;
  }
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function runNpmPackDryRun() {
  const shouldCreateCache = !process.env.OPENYIDA_NPM_CACHE;
  const npmCache = shouldCreateCache
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-npm-cache-'))
    : process.env.OPENYIDA_NPM_CACHE;
  const npmBin = resolveNpmBin();
  const result = spawnSync(npmBin, ['pack', '--dry-run', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, npm_config_cache: npmCache, NPM_CONFIG_CACHE: npmCache },
    stdio: 'pipe',
  });
  if (shouldCreateCache) {
    fs.rmSync(npmCache, { recursive: true, force: true });
  }

  if (result.error) {
    fail(`failed to run ${npmBin}: ${result.error.message}. Set OPENYIDA_NPM_BIN to a valid npm executable if npm is not on PATH.`);
  }

  if (result.status === null) {
    fail(`${npmBin} pack --dry-run exited without a status${result.signal ? ` (signal: ${result.signal})` : ''}`);
  }

  if (result.status !== 0) {
    const output = result.stderr || result.stdout || `${npmBin} pack --dry-run failed with status ${result.status}\n`;
    process.stderr.write(output);
    process.exit(result.status);
  }

  try {
    const parsed = JSON.parse(result.stdout);
    return parsed[0];
  } catch (_error) {
    process.stderr.write(result.stdout);
    fail('npm pack --dry-run --json did not return valid JSON');
  }
}

function validateLargestFiles(files) {
  const sorted = [...files].sort((a, b) => b.size - a.size);
  const oversized = sorted.find(file => file.size > MAX_SINGLE_FILE_BYTES);
  if (oversized) {
    fail(sizeLimitMessage(oversized.path, oversized.size, MAX_SINGLE_FILE_BYTES));
  }

  return sorted.slice(0, 5).map(file => `${file.path} (${formatBytes(file.size)})`);
}

function validatePackageContents(files) {
  const packagePaths = new Set(files.map(file => file.path));

  for (const requiredPath of REQUIRED_PACKAGE_FILES) {
    if (!packagePaths.has(requiredPath)) {
      fail(`required runtime file is missing: ${requiredPath}`);
    }
  }

  const themeRoot = 'yida-skills/skills/yida-design/';
  const themeIndex = JSON.parse(fs.readFileSync(path.join(__dirname, '..', themeRoot, 'templates/design-themes/index.json'), 'utf8'));
  for (const theme of themeIndex.themes) {
    if (!packagePaths.has(themeRoot + theme.templatePath)) {
      fail(`shared theme template is missing: ${themeRoot + theme.templatePath}`);
    }
  }

  for (const filePath of packagePaths) {
    const forbiddenPrefix = FORBIDDEN_PACKAGE_PREFIXES.find(prefix => filePath.startsWith(prefix));
    if (forbiddenPrefix) {
      fail(`local-only path was included: ${filePath}`);
    }

    if (filePath.startsWith('scripts/') && !ALLOWED_PACKAGE_SCRIPTS.has(filePath)) {
      fail(`development script was included: ${filePath}`);
    }
  }

  validatePublishedScriptRequires(packagePaths);
}

// Publishing only a narrow scripts/ allowlist is safe only when packaged runtime
// modules do not still point at excluded development scripts.
function validatePublishedScriptRequires(packagePaths) {
  for (const packagePath of packagePaths) {
    if (!/\.(?:cjs|js|mjs)$/.test(packagePath)) {
      continue;
    }

    const sourcePath = path.join(__dirname, '..', packagePath);
    const source = fs.readFileSync(sourcePath, 'utf8');
    let match;
    while ((match = STATIC_RELATIVE_REQUIRE.exec(source)) !== null) {
      const resolvedBase = path.posix.normalize(path.posix.join(path.posix.dirname(packagePath), match[1]));
      if (!resolvedBase.startsWith('scripts/')) {
        continue;
      }
      const candidates = [resolvedBase, `${resolvedBase}.js`, `${resolvedBase}.json`, `${resolvedBase}/index.js`];
      if (!candidates.some(candidate => packagePaths.has(candidate))) {
        fail(`${packagePath} requires unpublished script: ${match[1]}`);
      }
    }
    STATIC_RELATIVE_REQUIRE.lastIndex = 0;
  }
}

function run() {
  const pack = runNpmPackDryRun();
  console.log(`Package measurements (Node ${process.version}): ${pack.size} tarball bytes, ${pack.unpackedSize} unpacked bytes, ${pack.entryCount} files`);
  const files = pack.files || [];
  validatePackageContents(files);
  const largestFiles = validateLargestFiles(files);

  const budgetErrors = getPackageBudgetErrors(pack);
  if (budgetErrors.length) {fail(budgetErrors.join('\n  error '));}

  console.log(
    `Package size OK: ${formatBytes(pack.size)} tarball, ${formatBytes(pack.unpackedSize)} unpacked, ${pack.entryCount} files`
  );
  console.log('Largest files: ' + largestFiles.join(', '));
}

if (require.main === module) {run();}

module.exports = { getPackageBudgetErrors, MAX_TARBALL_BYTES, MAX_UNPACKED_BYTES, MAX_ENTRY_COUNT };
