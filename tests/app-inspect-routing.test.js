'use strict';

const path = require('path');
const fs = require('fs');
const index = require('../yida-skills/skills-index.json');
const cases = require('../scripts/eval/scenarios/routing-app-inspect.json');
const { validateSkillCoverage } = require('../scripts/e2e-real/skill-coverage');

const read = file => fs.readFileSync(path.join(__dirname, '..', 'yida-skills', file), 'utf8');

test('app inspection routes to an installed skill and separates lookup, creation and editing', () => {
  const name = 'yida-app-inspect';
  const entry = index.skills.find(skill => skill.name === name);
  expect(read('SKILL.md')).toContain(name);
  expect(read(entry.path)).toContain('name: ' + name);
  expect(validateSkillCoverage().coverage[name].level).toBe('offline-unit');
  const ids = new Set();
  for (const scenario of cases) {
    expect(ids.has(scenario.id)).toBe(false);
    ids.add(scenario.id);
    expect(index.skills.some(item => item.name === scenario.expectedSkill)).toBe(true);
    expect(scenario.forbiddenDefaultSkills).not.toContain(scenario.expectedSkill);
    expect(scenario.forbiddenDefaultSkills).toContain('yida-create-app');
    if (scenario.expectedSkill !== name) {
      expect(scenario.forbiddenDefaultSkills).toContain(name);
    }
  }
});

test('inspection examples never enable runtime probes or submit changes', () => {
  const skill = read('skills/yida-app-inspect/SKILL.md');
  const commands = [...skill.matchAll(/\x60openyida ([^\x60]+)\x60/g)].map(match => match[1]);
  expect(commands.find(command => command.startsWith('list-forms '))).toContain('--require-complete');
  expect(commands.find(command => command.startsWith('report inspect '))).toContain('--config-only');
  expect(commands.find(command => command.startsWith('integration update '))).toContain('--remote --dry-run');
  for (const command of commands) {
    expect(command).not.toMatch(/--publish|--confirm|--apply|--patch|data query|create-app/);
  }
});
