'use strict';

const fs = require('fs');
const path = require('path');

const RETIRED_ARCHITECTURE_PATTERN = new RegExp([
  'Direct' + '-plus',
  'direct' + '/standalone',
  'schema' + '-managed',
  ['Schema', 'as', 'Code'].join('-'),
  '\\b' + 'S' + 'AC' + '\\b',
].join('|'));

describe('skill resource boundary copy', () => {
  test('all user-facing todo templates share short, separate stage titles', () => {
    const planTitles = ['需求识别与分析', '设计功能和页面', '确认搭建方案', '创建应用', '搭建表单与审批流',
      '准备示例数据', '准备页面图片', '搭建业务页面', '发布页面与配置导航', '检查功能并交付'];
    const fastTitles = ['需求识别与分析', '创建应用', '设计功能和页面', '搭建表单与审批流',
      '准备示例数据', '准备页面图片', '搭建业务页面', '发布页面与配置导航', '检查功能并交付'];
    for (const file of ['yida-skills/SKILL.md', 'yida-skills/skills/yida-app/SKILL.md',
      'yida-skills/skills/yida-design/references/ask-human-interaction-contract.md']) {
      const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
      for (const mode of ['Plan', 'Fast']) {
        const list = text.split(`**${mode} 模式**`)[1].trimStart().split('\n\n')[0];
        const titles = list.split('\n').map(line => line.replace(/^\d+\. /, ''));
        expect(titles).toEqual(mode === 'Plan' ? planTitles : fastTitles);
      }
      expect(text).toContain('完成后标记完成并保留记录');
      expect(text).toContain('无需示例数据或图片时省略对应步骤');
      expect(text).toContain('列表顺序仅用于展示');
    }
  });

  test.each([
    ['root route', path.join(__dirname, '..', 'yida-skills', 'SKILL.md')],
    ['app route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-app', 'SKILL.md')],
    ['create-app route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-create-app', 'SKILL.md')],
    ['create-form route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-create-form-page', 'SKILL.md')],
    ['create-process route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-create-process', 'SKILL.md')],
    ['process-rule route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-process-rule', 'SKILL.md')],
    ['create-page route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-create-page', 'SKILL.md')],
    ['publish-page route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-publish-page', 'SKILL.md')],
    ['page-config route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-page-config', 'SKILL.md')],
    ['report route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-report', 'SKILL.md')],
    ['integration route', path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-integration', 'SKILL.md')],
  ])('%s does not route through generated bindings', (label, skillPath) => {
    const skill = fs.readFileSync(skillPath, 'utf8');

    expect(label).toBeTruthy();
    expect(skill).not.toMatch(/generated\/bindings\.v1\.json/i);
    expect(skill).not.toMatch(/State\s*\/\s*generated bindings/i);
    expect(skill).not.toMatch(/State\s*,\s*generated bindings/i);
  });

  test('root route delegates full-app workflow without internal architecture terms', () => {
    const root = fs.readFileSync(path.join(__dirname, '..', 'yida-skills', 'SKILL.md'), 'utf8');
    const app = fs.readFileSync(path.join(__dirname, '..', 'yida-skills', 'skills', 'yida-app', 'SKILL.md'), 'utf8');

    expect(root).toMatch(/意图识别只决定入口，不展开执行细节/);
    expect(root).toContain('普通应用继续按 `yida-app` workflow 执行');
    expect(root).toContain('已有应用以已核实的 appTag 为准');
    expect(root).toContain('仅指定 `yida-code-workspace` 不决定载体');
    expect(root).toContain('CODE_APP 没有普通页面不代表需要转入普通应用补齐');
    expect(root).toMatch(/执行 Step 2 时必须读取 \[资源上下文与补齐判定\]/);
    expect(root).toMatch(/Step 2 必读/);
    expect(root).not.toMatch(/默认使用 `create-app \/ create-form \/ create-page \/ publish`/);
    expect(root).not.toMatch(/resolve_resource_context/);
    expect(root).not.toMatch(/resolve forms\/processes → seed records → reserve main page/);
    expect(root).not.toMatch(/字段级命令内置解析/);
    expect(app).toContain('以下 9 步仅用于内部执行，不复制为宿主待办');
    expect(app).toContain('Plan 与其他文档模式每一步开始前读取对应 workflow 文件');
    expect(app).toContain('九阶段文件不作为 Fast 默认必读清单');
    expect(app).toContain('按真实依赖满足下游输入后继续');
    expect(app).toContain('每页只等待自身资源，独立校验并发布');
    expect(root).not.toMatch(RETIRED_ARCHITECTURE_PATTERN);
  });

  test('ordinary business materials do not route their caller to CodeApp', () => {
    const files = [
      'skills/yida-app/SKILL.md', 'skills/yida-canvas-custom-page/SKILL.md',
      'skills/yida-custom-page/SKILL.md', 'skills/yida-report/SKILL.md',
      'skills/yida-canvas-custom-page/references/data-bridge-guide.md', 'references/yida-api.md',
    ];
    for (const file of files) {
      const material = fs.readFileSync(path.join(__dirname, '..', 'yida-skills', file), 'utf8');
      expect(material).not.toMatch(/yida-code-app|CODE_APP|CodeApp/);
    }
  });

  test.each([
    'yida-create-app',
    'yida-create-form-page',
    'yida-create-process',
    'yida-process-rule',
    'yida-create-page',
    'yida-publish-page',
  ])('%s keeps ordinary resource-first boundaries', skillName => {
    const skill = fs.readFileSync(path.join(
      __dirname,
      '..',
      'yida-skills',
      'skills',
      skillName,
      'SKILL.md'
    ), 'utf8');

    expect(skill).toMatch(/目标不明时先只读确认或询问用户/);
    expect(skill).not.toMatch(RETIRED_ARCHITECTURE_PATTERN);
    expect(skill).not.toMatch(/generic JIT conflict/);
    expect(skill).not.toMatch(/classification=stale_replanned/);
  });

  test('create-process skill pins the process node DSL used by agents', () => {
    const skill = fs.readFileSync(path.join(
      __dirname,
      '..',
      'yida-skills',
      'skills',
      'yida-create-process',
      'SKILL.md'
    ), 'utf8');

    expect(skill).toMatch(/流程定义/);
    const example = JSON.parse(skill.match(/```json\n([\s\S]*?)\n```/)[1]);
    expect(example.nodes).toHaveLength(1);
    expect(example.nodes[0]).toMatchObject({ type: 'approval', approver: 'originator',
      formConfig: { behaviorList: [{ fieldId: '@label:采购金额', fieldBehavior: 'READONLY' }] } });
    expect(skill).toContain('`nodes` 只填写业务节点');
    expect(skill).toContain('CLI 自动生成发起和结束节点');
    expect(skill).toContain('审批使用 `approval`');
    expect(skill).toContain('办理 `operator`');
    expect(skill).toContain('条件 `route`');
    expect(skill).toContain('use_skill("yida-process-rule", "流程定义与发布约束")');
    expect(skill).toContain('[生成规范](../yida-process-rule/references/process-ai-rules.md)');
    expect(skill).toContain('覆盖全部字段；未归属字段默认 READONLY');
    expect(skill).toContain('流程嵌套最多 3 层');
  });

});
