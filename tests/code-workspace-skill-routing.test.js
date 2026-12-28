'use strict';

const fs = require('fs');
const path = require('path');

const read = file => fs.readFileSync(path.join(__dirname, '..', 'yida-skills', file), 'utf8');
const workflow = 'skills/yida-app/workflow/';

test.each([
  'SKILL.md', 'skills/yida-app/SKILL.md', workflow + 'fast-build.md',
  workflow + 'step-6-main-page.md', workflow + 'step-7-page-code.md',
  'skills/yida-create-page/SKILL.md', 'skills/yida-canvas-custom-page/SKILL.md',
  'skills/yida-publish-page/SKILL.md',
])('%s checks access even for a new single screen before choosing source layout', file => {
  const guide = read(file);
  expect(guide).toMatch(/yida-code-workspace.*code-workspace capabilities APP_ID --json.*一个页面.*enabled: true.*新页面默认使用多文件工作区/);
  expect(guide).toMatch(/CODE_WORKSPACE_DISABLED.*无 V2 绑定.*单文件.*检查失败.*禁止降级/);
  expect(guide).not.toMatch(/选择多文件实现前|新建和默认页面源码开发入口|使用多文件应用代码时，先加载/);
});

test('a new page can preview without creating a live page or publishing a legacy file', () => {
  expect(read(workflow + 'step-6-main-page.md')).toMatch(/--schema-patches.*确认保存.*导航/);
  for (const file of ['SKILL.md', 'skills/yida-publish-page/SKILL.md', workflow + 'step-8-publish-navigation.md']) {
    expect(read(file)).toMatch(/仅预览.*app-preview.*确认后.*save-preview.*不得用发布代替预览/);
  }
  expect(read('skills/yida-code-workspace/SKILL.md')).toMatch(/历史单文件页面按原格式维护.*迁移需用户明确要求/);
});
