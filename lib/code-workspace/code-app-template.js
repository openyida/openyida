'use strict';

const fs = require('fs');
const path = require('path');
const { fail, readRecipe, safePath, sha256 } = require('./files');
const { requireCodeAppRecipe } = require('./code-app');

const VERSION = 'yida-code-app-v1';
// Generated with the embedded template by scripts/build-code-app-template.js.
const DIGEST = '9a79faa01faa749f7c00e0348c3d058342c350b3730cd1ecc4b2136b3049f3ef';
const PATHS = [ 'README.md', 'project.json', 'workspace.lock.json', 'package.json', 'tsconfig.json', 'src/host-contract.ts', 'src/styles/app.css', 'src/main.tsx', 'src/App.tsx', 'src/code-app/connector.ts', 'src/code-app/feedback.css', 'src/code-app/feedback.tsx', 'src/code-app/index.ts', 'src/code-app/lifecycle.ts', 'src/code-app/provider.tsx', 'src/code-app/types.ts', 'src/code-app/utils.ts', 'src/code-app/yida.ts', 'src/components/providers/ui-provider.tsx', 'src/components/ui/alert.tsx', 'src/components/ui/badge.tsx', 'src/components/ui/breadcrumb.tsx', 'src/components/ui/button.tsx', 'src/components/ui/card.tsx', 'src/components/ui/dashboard-card.tsx', 'src/components/ui/data-table.tsx', 'src/components/ui/dialog.tsx', 'src/components/ui/empty-state.tsx', 'src/components/ui/empty.tsx', 'src/components/ui/error-boundary.tsx', 'src/components/ui/input.tsx', 'src/components/ui/l-shaped-shell.tsx', 'src/components/ui/label.tsx', 'src/components/ui/pagination.tsx', 'src/components/ui/separator.tsx', 'src/components/ui/shell-internals.tsx', 'src/components/ui/sidebar-shell.tsx', 'src/components/ui/skeleton.tsx', 'src/components/ui/sonner.tsx', 'src/components/ui/spinner.tsx', 'src/components/ui/table.tsx', 'src/components/ui/tabs.tsx', 'src/components/ui/textarea.tsx', 'src/components/ui/top-nav-shell.tsx', 'src/hooks/use-container-layout.ts', 'src/lib/theme.ts', 'src/lib/utils.ts', 'src/styles/theme.css', 'SCAFFOLD.md', 'src/code-app/report/charts.ts', 'src/code-app/report/client.ts', 'src/code-app/report/data.ts', 'src/code-app/report/export.ts', 'src/code-app/report/index.ts', 'src/code-app/report/use-analysis-query.ts', 'src/components/analysis/analysis-card.tsx', 'src/components/analysis/analysis-chart.tsx', 'src/components/analysis/index.ts', 'src/report-contract.ts', 'src/components/analysis/analysis-metric.tsx', 'src/code-app/report/errors.ts', 'src/navigation/index.tsx', 'package-lock.json' ];

function readCodeAppTemplate() {
  const raw = fs.readFileSync(path.join(__dirname, 'templates', VERSION + '.json'));
  if (sha256(raw) !== DIGEST) {
    fail('CodeApp starter integrity check failed', 'CODE_WORKSPACE_TEMPLATE_INTEGRITY_ERROR');
  }
  const { version, files: source } = JSON.parse(raw.toString('utf8'));
  if (version !== VERSION || !source || Object.keys(source).length !== PATHS.length ||
      PATHS.some(name => typeof source[name] !== 'string')) {
    fail('CodeApp starter is invalid', 'CODE_WORKSPACE_TEMPLATE_INTEGRITY_ERROR');
  }
  const files = Object.fromEntries(PATHS.map(name => [safePath(name), Buffer.from(source[name], 'utf8')]));
  requireCodeAppRecipe(readRecipe('', files), files);
  return { version, files };
}

module.exports = { readCodeAppTemplate };
