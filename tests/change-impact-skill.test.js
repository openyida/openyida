'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../yida-skills');
const guide = path.join(root, 'references/change-impact.md');
const read = file => fs.readFileSync(file, 'utf8');

test('existing configuration entry points share one packaged impact guide', () => {
  const skills = ['get-schema', 'create-form-page', 'form-view', 'formula', 'form-permission',
    'integration', 'process-rule', 'aggregate-table', 'report'];
  for (const dir of ['.', ...skills.map(name => 'skills/yida-' + name)]) {
    const source = read(path.join(root, dir, 'SKILL.md'));
    const href = path.relative(path.join(root, dir), guide).split(path.sep).join('/');
    expect(source).toContain('](' + href + ')');
  }
});

test('the impact guide demonstrates only remote read-only previews and schema analysis', () => {
  const commands = read(guide).split('`').filter(command => command.startsWith('openyida '));
  expect(commands).toContain('openyida integration update <appType> <formUuid> <processCode> --remote --dry-run --json');
  expect(commands).toContain('openyida get-schema <appType> <formUuid> --analysis-json');
  for (const command of commands) {
    expect(command).not.toMatch(/--publish|--confirm|--apply|--patch|data query|create-app/);
  }
});
