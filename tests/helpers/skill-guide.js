'use strict';

const fs = require('fs');
const path = require('path');
const { loadRoutingContext } = require('../../scripts/eval/routing');

// 契约检查读取主入口明确链接的负责文档，避免要求主入口重复所有细节。
function readRootGuide() {
  const entryPath = path.resolve(__dirname, '../../yida-skills/SKILL.md');
  const entry = fs.readFileSync(entryPath, 'utf8');
  const references = ['execution-rules.md', 'setup-and-env.md'];
  return [loadRoutingContext(entryPath), ...references.map(name => {
    const relative = 'references/' + name;
    if (!entry.includes('](' + relative)) {
      throw new Error('Root Skill must link its policy reference: ' + relative);
    }
    return fs.readFileSync(path.resolve(path.dirname(entryPath), relative), 'utf8');
  })].join('\n\n');
}

module.exports = { readRootGuide };
