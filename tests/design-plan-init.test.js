'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { initialize } = require('../lib/design-plan/init');
const { materialize, normalizePlan } = require('../lib/design-plan/materialize');
const { collectIssues } = require('../lib/design-plan/validate');
const { buildEntryNavigation } = require('../lib/design-plan/entry-navigation');

const fixture = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/design-plan.json'), 'utf8'));
let dir;
let briefPath;
let brief;
const save = () => fs.writeFileSync(briefPath, JSON.stringify(brief));
const init = () => initialize(briefPath, { themeId: 'soft-outline-rhythm', outputDir: path.join(dir, 'prd') });
const colorExample = result => JSON.parse(fs.readFileSync(result.context, 'utf8')
  .split('## 输入格式示例')[1].match(/```json\n([\s\S]*?)\n```/)[1]).colorStrategy;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-plan-init-'));
  briefPath = path.join(dir, 'brief.json');
  brief = {
    projectName: 'procurement', appName: '采购协作', industry: '采购', businessGoals: ['跟进采购'],
    intake: { firstBuild: true, sourceDetail: 'detailed', designMode: 'plan', confirmed: true }, openQuestions: [],
    navigation: { type: 'custom', variant: 'top', source: 'user_selected' },
    visualSelection: {
      visualDirection: { label: '暖棕流程', description: '突出采购待办和业务状态' },
      colorStrategy: { primaryColor: '#6F4E37', primaryColorName: '暖棕色' },
      navigationStyle: { structure: 'top', tone: 'light' },
      tokens: { '--pod-card-border-radius': '16px' },
      pageApplications: [{ ...fixture().visualStyle.forUser.pageApplications[0], pageId: 'dashboard' }],
    },
    resourceContext: { app: { appType: 'APP_EXISTING' } },
    businessObjects: [{ name: '采购订单', fields: [{ name: '订单号', type: '文本', required: true }] }],
    pageScenes: [{ key: 'dashboard', name: '采购工作台', kind: 'custom-page', purpose: '跟进采购' }, { key: 'orders', name: '订单', kind: 'form' }],
    explicitScope: { modules: ['订单', '采购工作台'] },
  };
  save();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test.each(fs.readdirSync(path.join(__dirname, '../yida-skills/skills/yida-design/templates/design-themes'))
  .filter(id => id.startsWith('app-') && !['app-pop', 'app-platinum', 'app-sage', 'app-teal', 'app-terminal'].includes(id)))('unlisted %s cannot initialize or export even though its files remain', themeId => {
  const { exportApplicationStyle } = require('../lib/app/application-style');
  const before = fs.readdirSync(dir);
  brief.visualSelection.themeId = themeId;
  save();
  expect(() => initialize(briefPath, { outputDir: path.join(dir, 'prd') }))
    .toThrow(expect.objectContaining({ code: 'DESIGN_PLAN_THEME_UNKNOWN' }));
  expect(() => initialize(briefPath, { themeId, outputDir: path.join(dir, 'prd') }))
    .toThrow(expect.objectContaining({ code: 'DESIGN_PLAN_THEME_UNKNOWN' }));
  expect(() => exportApplicationStyle(themeId, path.join(dir, 'style')))
    .toThrow(expect.objectContaining({ code: 'APPLICATION_STYLE_UNKNOWN' }));
  expect(fs.readdirSync(dir)).toEqual(before);
});

test('restoring a retained bundle to the index restores catalog, initialization and export', () => {
  const { DESIGN_SKILL_ROOT, loadThemeIndex } = require('../lib/design-plan/themes');
  const { catalog } = require('../lib/design-plan/init');
  const { exportApplicationStyle } = require('../lib/app/application-style');
  const indexFile = path.join(DESIGN_SKILL_ROOT, 'templates/design-themes/index.json');
  const index = loadThemeIndex();
  index.themes.push({ themeId: 'app-amber', label: '琥珀工单', mode: 'template', contentTone: 'light', navTheme: 'light',
    templatePath: 'templates/design-themes/app-amber/design.md', cssTemplatePath: 'templates/design-themes/app-amber/app_theme.css',
    formLayoutPath: 'templates/design-themes/app-amber/form-layout.json', styleSummary: '浅色导航，浅色内容界面。紧凑工单。' });
  const originalRead = fs.readFileSync;
  const spy = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) =>
    file === indexFile ? JSON.stringify(index) : originalRead(file, ...args));
  try {
    expect(catalog().themes.some(theme => theme.themeId === 'app-amber')).toBe(true);
    expect(initialize(briefPath, { themeId: 'app-amber', outputDir: path.join(dir, 'prd') }).success).toBe(true);
    const exported = exportApplicationStyle('app-amber', path.join(dir, 'style'));
    expect(exported.outputs.every(file => fs.existsSync(file))).toBe(true);
  } finally {spy.mockRestore();}
});

test.each([
  ['workbench', '采购工作台', '处理待确认订单与待收货队列', 'workbench'],
  ['dashboard', '采购成本分析', '比较已确认的采购成本趋势与交付率', 'dashboard-overview'],
])('preserves the planned %s task through initialization and materialization', (scene, name, primaryTask, pageStructure) => {
  const source = fixture();
  const page = source.pages.customPageDetails[0];
  Object.assign(page, { name, primaryTask, scene, sceneKey: 'procurement-entry' });
  brief.appName = '暗黑供应链管理系统';
  brief.pageScenes = [{ ...page, key: page.sceneKey, kind: 'custom-page' }];
  brief.visualSelection.pageApplications[0].pageId = page.pageId;
  save();
  const result = init();
  const business = JSON.parse(fs.readFileSync(result.preparedInputs.business, 'utf8'));
  const initializedPages = business.facts.pages.customPageDetails;
  expect(initializedPages).toHaveLength(1);
  expect(initializedPages[0]).toMatchObject({ name, primaryTask, scene, sceneKey: page.sceneKey });
  business.ready = true;
  business.facts = { ...business.facts, overview: source.overview, dataModels: source.dataModels, businessFlows: source.businessFlows };
  fs.writeFileSync(result.preparedInputs.business, JSON.stringify(business));
  const built = materialize(result.output, { businessFile: result.preparedInputs.business, visualFile: result.preparedInputs.visual });
  const prd = fs.readFileSync(built.outputs.prd, 'utf8');
  const execution = JSON.parse(prd.match(/```json\n([\s\S]*?)\n```/)[1]);
  expect(execution.pages).toHaveLength(1);
  expect(execution.pages[0]).toMatchObject({ name, pageSpecHandoff: { scene, pageStructure, primaryAction: primaryTask } });
  expect(JSON.parse(fs.readFileSync(result.output, 'utf8')).pages.customPageDetails[0].blocks).toEqual(page.blocks);
});

test('does not add a custom homepage for an entry that uses only native business resources', () => {
  brief.navigation = { type: 'platform-side', source: 'ai_default', reason: '维护订单使用平台管理列表' };
  brief.pageScenes = [{ key: 'orders', name: '订单', kind: 'form', purpose: '查询维护订单' }];
  brief.entryRecommendation = { mode: 'unified', source: 'ai_inferred', reason: '主要任务为维护订单',
    entries: [{ key: 'operations', role: 'workspace', name: '订单管理', taskRefs: ['manage-orders'], defaultMenuKey: 'orders',
      menu: [{ key: 'orders', label: '订单管理', resource: '采购订单', targetType: 'page',
        access: [{ resource: '采购订单', operation: 'OPERATE_VIEW', dataScope: '已授权管理范围' }] }] }] };
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.pages.customPageDetails).toEqual([]);
  expect(plan.execution.entryRecommendation).toEqual(brief.entryRecommendation);
});

test.each([
  [false, 'customers', /必须关联已规划的自定义业务工作台/],
  [true, 'customers', /默认菜单必须指向业务工作台/],
  [true, 'workspace', null],
])('checks the CRM workbench and default menu (page: %s, default: %s)', (hasWorkbench, defaultMenuKey, error) => {
  const formNames = ['客户', '跟进', '商机', '合同'];
  const workbench = { name: '客户工作台', sceneKey: 'crm', pageSpecHandoff: { scene: 'workbench', entryMode: 'platform-shell' } };
  const menuItem = (key, name) => ({ key, label: name, resource: name, targetType: 'page',
    access: [{ resource: name, operation: 'OPERATE_VIEW', dataScope: '本人负责' }] });
  brief.intake.sourceDetail = 'brief';
  brief.explicitScope = { forms: formNames, allowInferredResources: true };
  brief.pageScenes = hasWorkbench ? [{ key: workbench.sceneKey, name: workbench.name, kind: 'custom-page', scene: 'workbench' }] : [];
  brief.entryRecommendation = { mode: 'unified', entries: [{
    key: 'sales', name: '销售', role: 'workspace', presentationHint: 'workbench',
    ...(hasWorkbench ? { sceneKey: workbench.sceneKey } : {}),
    defaultMenuKey,
    menu: [menuItem('customers', formNames[0]), ...(hasWorkbench ? [menuItem('workspace', workbench.name)] : [])],
  }] };
  save();
  const plan = JSON.parse(fs.readFileSync(init().output, 'utf8'));
  expect(plan.execution.explicitScope.allowInferredResources).toBe(true);
  const resources = formNames.map(name => ({ name, type: 'normal-form' }));
  const pages = plan.pages.customPageDetails.map(page => ({
    name: page.name, sceneKey: page.sceneKey, pageSpecHandoff: { scene: page.scene, entryMode: 'platform-shell' },
  }));
  if (hasWorkbench) {resources.push({ name: workbench.name, type: 'display-page' });}
  const makeNavigation = () => buildEntryNavigation(plan, resources, pages);
  if (error) {
    expect(makeNavigation).toThrow(error);
  } else {
    expect(makeNavigation().platformOrder[0]).toBe(workbench.name);
  }
});

test.each(['visualDirection', 'navigationStyle'])('rejects string %s before creating draft files', field => {
  brief.visualSelection[field] = '顶部导航';
  save();
  expect(() => init()).toThrow(expect.objectContaining({
    code: 'DESIGN_PLAN_VISUAL_FIELD_TYPE_INVALID',
    details: expect.objectContaining({ path: `visualSelection.${field}`, sourcePath: briefPath }),
  }));
  expect(fs.existsSync(path.join(dir, 'prd', 'build-plan.json'))).toBe(false);
});

test.each(['#6F4E37', '#1677FF', '#7C3AED', '#C2410C'])('color examples preserve the project choice %s instead of proposing a preset', primaryColor => {
  brief.visualSelection.colorStrategy = { primaryColor, primaryColorName: '项目主色', usage: '来自用户提供的品牌规范' };
  save();
  const result = init();
  expect(colorExample(result)).toEqual(brief.visualSelection.colorStrategy);
  expect(result.authoring.visualDecision).toEqual(require('../lib/design-plan/visual-policy').getVisualDecisionPolicy({ themeId: 'soft-outline-rhythm', source: 'ai_default' }));
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.visualStyle.forUser.colorStrategy.primaryColor).toBe(primaryColor);
});

test('missing color uses the existing visual-design task and leaves the example unfilled', () => {
  delete brief.visualSelection.colorStrategy;
  save();
  const result = init();
  expect(colorExample(result)).toEqual({ primaryColor: '', primaryColorName: '', usage: '' });
  expect(result.authoring.pendingFields).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'facts.visualStyle.forUser.colorStrategy.primaryColor' }),
  ]));
  expect(result.parallelTasks.map(task => task.id)).toEqual(['business', 'visual-design']);
  expect(result.authoring.visualDecision).toMatchObject({
    comparison: { enabled: false, candidateCount: 0, baseline: null, alternatives: 0 },
    execution: 'refine_selected_style_without_comparison_or_question',
    presentation: 'continue_design_without_style_question',
    themeSelection: { allowStyleQuestion: false },
  });
});

test('initialization derives navigation tone from the selected theme and replaces stale input', () => {
  brief.visualSelection.navigationStyle.tone = 'dark';
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.visualStyle.forUser.navigationStyle).toMatchObject({
    structure: 'top',
    tone: 'light',
    toneSource: 'theme_derived',
  });
  expect(fs.readFileSync(result.context, 'utf8')).toContain('tone=light 由已选主题模板派生，不要修改');
});

test.each([undefined, 'ai_default', 'user_selected', 'user_explicit', 'material_extracted'])('visual selection preserves its actual source: %s', source => {
  brief.visualSelection.visualDirection.source = source;
  save();
  const result = init();
  const visual = JSON.parse(fs.readFileSync(result.output, 'utf8')).visualStyle;
  expect(visual.forUser.visualDirection.source).toBe(source || 'ai_default');
  expect(visual.internal.selectedTheme.source).toBe(source || 'ai_default');
});

test('initializes stable references, preserves explicit facts and returns a bounded theme context', () => {
  const original = fs.readFileSync(briefPath, 'utf8');
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.meta).toMatchObject({ projectName: 'procurement', appName: '采购协作', status: 'draft' });
  expect(plan.pages.customPageDetails).toHaveLength(1);
  expect(plan.pages.customPageDetails[0]).toMatchObject({ pageId: 'dashboard', sceneKey: 'dashboard', name: '采购工作台' });
  expect(plan.dataModels[0].fields).toMatchObject(brief.businessObjects[0].fields);
  expect(plan.dataModels[0].fields[0]).toMatchObject({ defaultOrOptions: '', relation: '', group: '', description: '' });
  expect(plan.execution.appConfig.appType).toBe('APP_EXISTING');
  expect(plan.execution.explicitScope.navigation.variant).toBe('top');
  expect(result.parallelTasks.map(task => [task.id, task.dependsOn])).toEqual([['business', []]]);
  expect(result.taskExecution).toMatchObject({ capabilitySource: 'agent-capabilities.task_execution',
    dependencyField: 'parallelTasks[].dependsOn', exclusiveOutputs: expect.any(Array) });
  expect(result.taskExecution.orchestration).toContain('host subagents');
  expect(result.preparedInputs.visual).toBe(result.parallelTasks[0].output.replace('business.json', 'visual.json'));
  expect(result.materialize).toMatchObject({ mode: 'complete_files_once', maxSuccessfulCalls: 1,
    repairPolicy: { unchangedRetryAllowed: false, maxAttemptsWithoutProgress: 2 } });
  expect(result.materialize.command).toContain('--business-file');
  expect(result.materialize.command).toContain('--visual-file');
  expect(result.preview).toBeUndefined();
  expect(result.optionalTasks.map(task => [task.id, task.dependsOn])).toEqual([['visual-refinement', ['business']]]);
  const businessPart = JSON.parse(fs.readFileSync(result.parallelTasks[0].output, 'utf8'));
  const visualPart = JSON.parse(fs.readFileSync(result.preparedInputs.visual, 'utf8'));
  expect(businessPart.base).toEqual(require('../lib/design-plan/parallel').planBase(plan));
  expect(Object.keys(businessPart.facts)).toEqual(['overview', 'dataModels', 'businessFlows', 'pages', 'execution']);
  expect(businessPart.facts.overview.summary).toBe('跟进采购');
  expect(visualPart.base).toEqual(businessPart.base);
  expect(visualPart.ready).toBe(true);
  expect(visualPart.facts.visualStyle).toEqual(plan.visualStyle);
  expect(visualPart.facts.visualStyle.tokens).toEqual({ '--color-brand1-6': '#6F4E37', ...brief.visualSelection.tokens });
  expect(visualPart.facts.visualStyle.forUser.colorStrategy).toEqual({ source: '', usage: '', ...brief.visualSelection.colorStrategy });
  const context = fs.readFileSync(result.context, 'utf8');
  expect(context).toContain('## 1. 风格摘要');
  expect(context).toContain('compact-workbench');
  expect(context).toContain('全局概况、业务管理、分析判断、异常处理和常用快捷入口');
  expect(context).toContain('8-10 个有独立价值的区块');
  expect(context).toContain('不套固定列表组合');
  expect(context).not.toContain('工作台按需求组织待办、操作队列、业务列表和常用入口');
  expect(context).not.toContain('"--color-brand1-1"');
  expect(fs.readFileSync(briefPath, 'utf8')).toBe(original);
  expect(() => materialize(result.output)).toThrow();
  expect(fs.existsSync(path.join(dir, 'prd/prd.md'))).toBe(false);
});

test('normalizes a single business goal string without crashing', () => {
  brief.businessGoals = '只完成回访记录表单';
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.overview.summary).toBe('只完成回访记录表单');
});

test('keeps page-specific design decisions pending while preserving selected theme and icon facts', () => {
  delete brief.visualSelection.pageApplications;
  brief.visualSelection.iconSystem = { library: '@ant-design/icons', mappings: { approve: 'CheckOutlined' } };
  save();
  const result = init();
  const visual = JSON.parse(fs.readFileSync(result.preparedInputs.visual, 'utf8'));
  expect(result.preparedInputs.visualReady).toBe(false);
  expect(visual.ready).toBe(false);
  expect(result.parallelTasks.find(task => task.id === 'visual-design').dependsOn).toEqual(['business']);
  expect(visual.facts.visualStyle.forUser.iconSystem).toEqual(brief.visualSelection.iconSystem);
  expect(visual.facts.visualStyle.forUser.pageApplications[0]).toMatchObject({ firstScreenFocus: '', layout: '', responsive: '', acceptanceChecks: [] });
  for (const key of ['firstScreenFocus', 'layout', 'primaryAction', 'responsive', 'acceptanceChecks']) {
    expect(result.authoring.pendingFields.some(item => item.path.endsWith(`.${key}`))).toBe(true);
  }
  expect(fs.readFileSync(result.context, 'utf8')).toContain('不能仅写继承主题');
});

test('rejects a generic inherit-theme answer for a page design decision', () => {
  brief.visualSelection.pageApplications[0].layout = '继承主题';
  save();
  const result = init();
  expect(result.preparedInputs.visualReady).toBe(false);
  expect(result.authoring.pendingFields).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'facts.visualStyle.forUser.pageApplications[0].layout' }),
  ]));
});

test('the compact skill example supplies all required page design fields for materialization', () => {
  const contract = fs.readFileSync(path.resolve(__dirname,
    '../yida-skills/skills/yida-design/sub_skill/yida-design-plan/references/build-plan-compact-schema.md'), 'utf8');
  const examples = [...contract.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  const example = examples.find(value => value.forUser?.pageApplications);
  const plan = fixture();
  plan.schemaVersion = '2.0';
  plan.visualStyle.forUser.pageApplications = [{ ...example.forUser.pageApplications[0], pageId: plan.pages.customPageDetails[0].pageId }];
  const input = path.join(dir, 'documented-plan.json');
  fs.writeFileSync(input, JSON.stringify(plan));
  expect(materialize(input, { outputDir: path.join(dir, 'documented-output') }).success).toBe(true);
});

test('prefills resource-only execution with deterministic sample-data skips and root resource context', () => {
  brief.appName = undefined;
  brief.projectDisplayName = '采购协作显示名';
  brief.resourceContext = { appType: 'APP_ROOT_CONTEXT' };
  brief.explicitScope = { forms: ['采购订单'], allowInferredResources: false };
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  const business = JSON.parse(fs.readFileSync(result.preparedInputs.business, 'utf8'));
  expect(plan.meta.appName).toBe('采购协作显示名');
  expect(plan.execution.appConfig.appType).toBe('APP_ROOT_CONTEXT');
  expect(business.facts.execution.sampleDataPlan).toEqual([
    { form: '采购订单', skipReason: '本轮显式窄范围不包含示例数据' },
  ]);
  expect(result.preparedInputs.businessReady).toBe(true);
  expect(result.parallelTasks).toEqual([]);
});

test('infers a complete form-only scope and drops an unconfirmed custom page invention', () => {
  brief.intake.confirmed = false;
  brief.pageScenes = [{ key: 'visit-form', name: '回访记录表', kind: 'form', purpose: '登记回访' }];
  brief.explicitScope = {
    forms: [{ name: '回访记录表', fields: [{ name: '客户名称', type: 'text', required: true }] }],
    pages: [{ key: 'invented-workbench', name: '臆造工作台', kind: 'custom-page' }],
    delivery: ['回访记录表单'],
  };
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.execution.explicitScope).toMatchObject({ allowInferredResources: false, pages: [] });
  expect(plan.pages.customPageDetails).toEqual([]);
  expect(plan.dataModels).toHaveLength(1);
  expect(plan.dataModels[0].name).toBe('回访记录表');
  expect(result.preparedInputs.businessReady).toBe(true);
  expect(result.parallelTasks).toEqual([]);
  expect(materialize(result.output, {
    businessFile: result.preparedInputs.business,
    visualFile: result.preparedInputs.visual,
  }).success).toBe(true);
});

test.each([
  { type: 'platform-side', source: 'ai_default', reason: '以原生审批和台账为主，采用平台侧栏' },
  { type: 'custom', variant: 'top', source: 'ai_default', reason: '需要保留品牌菜单与内容状态，采用自定义顶部导航' },
  { type: 'custom', variant: 'side', source: 'user_selected', reason: '用户明确要求自定义侧栏' },
])('initializes Plan and preserves resolved navigation facts: %j', navigation => {
  brief.navigation = navigation;
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.execution.appConfig.navigationType).toBe(navigation.type);
  expect(plan.execution.explicitScope.navigation).toEqual(navigation);
  expect(plan.meta.status).toBe('draft');
  expect(JSON.parse(fs.readFileSync(briefPath, 'utf8')).navigation).toEqual(navigation);
});

test('normalizes equivalent role, sample-record and navigation authoring shapes before validation', () => {
  const plan = fixture();
  plan.schemaVersion = '2.0';
  plan.overview.rolePermissionSummary = [{ role: '采购专员', permissions: '维护采购申请' }];
  plan.dataModels[0].formType = '宜搭表单';
  plan.dataModels[0].fields[0].key = 'amount';
  plan.dataModels[0].fields[0].fieldType = plan.dataModels[0].fields[0].type;
  delete plan.dataModels[0].fields[0].type;
  plan.dataModels[0].sampleRecords = [{ purpose: '验收记录', fields: { amount: 100 } }];
  plan.visualStyle.forUser.navigationStyle.structure = 'platform-side';
  const normalized = normalizePlan(plan);
  expect(normalized.overview.rolePermissionSummary).toEqual(['采购专员：维护采购申请']);
  expect(normalized.dataModels[0].sampleRecords).toEqual([{ 申请金额: 100 }]);
  expect(normalized.dataModels[0].fields[0]).toMatchObject({ type: expect.any(String) });
  expect(normalized.dataModels[0].fields[0]).not.toHaveProperty('fieldType');
  expect(normalized.visualStyle.forUser.navigationStyle.structure).toBe('side');
  expect(collectIssues(normalized)).toEqual([]);
});

test('normalizes skipped samples and object data sources without materialize probing', () => {
  const plan = fixture();
  plan.schemaVersion = '2.0';
  plan.dataModels[0].formType = '宜搭表单';
  plan.dataModels[0].sampleRecords = { skipReason: '本轮不创建示例数据' };
  plan.pages.customPageDetails[0].dataBinding = '回访记录表单数据';
  plan.pages.customPageDetails[0].dataSources = [{ source: `${plan.dataModels[0].name}表单`, type: 'form' }];

  const normalized = normalizePlan(plan);

  expect(normalized.dataModels[0]).not.toHaveProperty('sampleRecords');
  expect(normalized.dataModels[0].skipSampleReason).toBe('本轮不创建示例数据');
  expect(normalized.pages.customPageDetails[0]).toMatchObject({
    dataBinding: 'form',
    dataSources: [plan.dataModels[0].name],
  });
  expect(collectIssues(normalized)).toEqual([]);
});

test('drops actor edges from the table-only business graph', () => {
  const plan = fixture();
  plan.schemaVersion = '2.0';
  plan.overview.businessGraph.relations = [
    { from: '采购专员', label: '创建', to: plan.dataModels[0].name },
    { from: plan.dataModels[0].name, label: '自关联', to: plan.dataModels[0].name },
  ];
  const normalized = normalizePlan(plan);
  expect(normalized.overview.businessGraph.relations).toEqual([
    { from: plan.dataModels[0].name, label: '自关联', to: plan.dataModels[0].name },
  ]);
});

test('resource-only execution excludes theme, seed and navigation work', () => {
  const plan = fixture();
  plan.schemaVersion = '2.0';
  plan.execution = { explicitScope: { forms: [plan.dataModels[0].name], allowInferredResources: false } };
  const input = path.join(dir, 'resource-only-plan.json');
  fs.writeFileSync(input, JSON.stringify(plan));
  const result = materialize(input);
  const prd = fs.readFileSync(result.outputs.prd, 'utf8');
  expect(prd).not.toContain('- 应用与主题配置');
  expect(prd).not.toContain('- 初始示例数据');
  expect(prd).not.toContain('- 发布与导航排序');
  expect(prd).not.toContain('- 应用主题按 design.md 配置');
  expect(prd).toContain('本轮显式窄范围不执行导航排序');
});

test('materializes an explicitly requested native portal without treating it as a Canvas page', () => {
  const plan = fixture();
  const portal = { name: '采购门户', type: 'native-portal', purpose: '查看采购事项' };
  plan.execution = {
    resourceBlueprint: [
      ...plan.dataModels.map(model => ({ name: model.name, type: model.formType.includes('流程') ? 'process-form' : 'normal-form' })),
      ...plan.pages.customPageDetails.map(page => ({ name: page.name, type: 'display-page' })),
      portal,
    ],
    entryRecommendation: { mode: 'frontend-only', entries: [{
      key: 'supplier', role: 'service', name: '门户入口', defaultMenuKey: 'portal',
      menu: [{ key: 'portal', label: portal.name, resource: portal.name, targetType: 'page',
        access: [{ resource: portal.name, operation: 'OPERATE_VIEW', dataScope: '已授权访客' }] }],
    }] },
  };
  const input = path.join(dir, 'native-portal-plan.json');
  fs.writeFileSync(input, JSON.stringify(plan));
  const result = materialize(input);
  const prd = fs.readFileSync(result.outputs.prd, 'utf8');
  expect(prd).toContain('| 采购门户 | native-portal | 查看采购事项 |');
  expect(prd).toMatch(/^\s*- 采购门户$/m);
  expect(prd).not.toMatch(/"type": "native-portal",\s*"isRenderNav"/);
});

test('normalizes omitted sample data to an explicit skip for resource-only plans', () => {
  const plan = fixture();
  plan.schemaVersion = '2.0';
  plan.dataModels[0].formType = '宜搭表单';
  plan.execution = {};
  plan.execution.explicitScope = { forms: ['采购申请'], allowInferredResources: false };
  const normalized = normalizePlan(plan);
  expect(normalized.execution.sampleDataPlan).toEqual(
    plan.dataModels.map(model => ({ form: model.name, skipReason: '本轮显式窄范围不包含示例数据' })),
  );
});

test.each(['海洋蓝，搭配沙滩暖色', '海洋🌊风格', ''])('keeps a color description as text instead of character properties: %s', description => {
  brief.visualSelection.colorStrategy = description;
  save();
  const original = fs.readFileSync(briefPath, 'utf8');
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  const visual = JSON.parse(fs.readFileSync(result.preparedInputs.visual, 'utf8'));
  const strategy = visual.facts.visualStyle.forUser.colorStrategy;
  expect(strategy).toEqual({ primaryColor: '', primaryColorName: '', source: '', usage: description });
  expect(plan.visualStyle.forUser.colorStrategy).toEqual(strategy);
  expect(visual.ready).toBe(false);
  expect(result.authoring.pendingFields).toContainEqual(expect.objectContaining({ path: 'facts.visualStyle.forUser.colorStrategy.primaryColor' }));
  expect(fs.readFileSync(briefPath, 'utf8')).toBe(original);
});

test.each([undefined, null])('keeps absent color strategies as incomplete objects: %s', value => {
  brief.visualSelection.colorStrategy = value;
  save();
  const result = init();
  const visual = JSON.parse(fs.readFileSync(result.preparedInputs.visual, 'utf8'));
  expect(visual.facts.visualStyle.forUser.colorStrategy.usage).toBe('');
  expect(visual.ready).toBe(false);
});

test.each([[], ['海洋蓝'], 123, true])('rejects invalid color strategy types before creating files: %j', value => {
  brief.visualSelection.colorStrategy = value;
  save();
  expect(init).toThrow(expect.objectContaining({ code: 'DESIGN_PLAN_INVALID_COLOR_STRATEGY' }));
  expect(fs.existsSync(path.join(dir, 'prd'))).toBe(false);
});

test('preserves an explicit neutral reference palette at intake', () => {
  brief.visualSelection.tokens = { '--pod-page-bg-color': '#F7F7F7', '--pod-card-bg-color': '#FFFFFF' };
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.visualStyle.tokens).toEqual({ '--color-brand1-6': '#6F4E37', ...brief.visualSelection.tokens });
});

test.each(['#6F4E37', '#7C3AED', '#C2410C'])('selected theme and explicit brand %s survive intake and CSS materialization', primaryColor => {
  brief.visualSelection.themeId = 'app-sage';
  brief.visualSelection.source = 'user_explicit';
  brief.visualSelection.colorStrategy.primaryColor = primaryColor;
  brief.visualSelection.tokens = { '--color-brand1-6': primaryColor, '--pod-card-border-radius': '19px' };
  save();
  const initialized = initialize(briefPath, { outputDir: path.join(dir, 'prd') });
  const draft = JSON.parse(fs.readFileSync(initialized.output, 'utf8'));
  const plan = fixture();
  plan.schemaVersion = draft.schemaVersion;
  // Supply the completed business/page facts; keep the selected theme, color and
  // explicit token delta produced by intake rather than reconstructing them.
  Object.assign(plan.visualStyle.forUser, {
    colorStrategy: draft.visualStyle.forUser.colorStrategy,
    navigationStyle: draft.visualStyle.forUser.navigationStyle,
  });
  delete plan.visualStyle.forUser.selectedTheme;
  plan.visualStyle.internal = draft.visualStyle.internal;
  plan.visualStyle.tokens = draft.visualStyle.tokens;
  fs.writeFileSync(initialized.output, JSON.stringify(plan));
  const built = materialize(initialized.output);
  const design = fs.readFileSync(built.outputs.design, 'utf8');
  const css = fs.readFileSync(built.outputs.theme, 'utf8');
  const tokens = require('../lib/app/theme-from-design').readDesignTokens(design);
  const profile = require('js-yaml').load(design.match(/^---\n([\s\S]*?)\n---/)[1]).themeProfile;
  expect(profile.sourceThemeId).toBe('app-sage');
  expect(tokens).toMatchObject(brief.visualSelection.tokens);
  const rules = require('../lib/app/theme-scope').topLevelRules(css);
  const shared = rules.find(rule => rule.selector.split(',').some(selector => selector.trim() === ':root')
    && /--color-brand1-6\s*:/.test(rule.body));
  expect(shared.body).toContain(`--color-brand1-6: ${primaryColor};`);
  expect(shared.body).toContain('--pod-card-border-radius: 19px;');
  for (const mode of ['.pod-premium.is-light', '.pod-premium.is-dark',
    '.pod-premium.nav-light', '.pod-premium.nav-dark', '.pod-premium.nav-white', '.pod-premium.nav-gray']) {
    expect(shared.selector).toContain(mode);
  }
  expect(rules.filter(rule => /--color-brand1-6\s*:/.test(rule.body))).toHaveLength(1);
});

test('keeps incomplete visual choices unready and schedules only the missing selection work', () => {
  delete brief.visualSelection.colorStrategy;
  save();
  const result = init();
  expect(result.preparedInputs.visualReady).toBe(false);
  expect(result.parallelTasks.map(task => [task.id, task.dependsOn])).toEqual([['business', []], ['visual-design', ['business']]]);
  const visual = JSON.parse(fs.readFileSync(result.preparedInputs.visual, 'utf8'));
  expect(visual.ready).toBe(false);
  expect(result.authoring.pendingFields).toEqual(expect.arrayContaining([
    expect.objectContaining({ file: result.preparedInputs.visual, path: 'facts.visualStyle.forUser.colorStrategy.primaryColor' }),
    expect.objectContaining({ file: result.preparedInputs.visual, path: 'ready' }),
  ]));
});

test('init reports only missing authoring fields and keeps type examples outside business facts', () => {
  brief.targetUsers = ['采购员'];
  brief.pageScenes[0].permissionSummary = '采购员仅查看自己的订单';
  save();
  const result = init();
  const business = JSON.parse(fs.readFileSync(result.preparedInputs.business, 'utf8'));
  const pending = result.authoring.pendingFields;
  expect(pending).toEqual(expect.arrayContaining([
    expect.objectContaining({ file: result.preparedInputs.business, path: 'facts.pages.customPageDetails[0].primaryTask' }),
    expect.objectContaining({ file: result.preparedInputs.business, path: 'facts.dataModels[0].sampleRecords' }),
    expect.objectContaining({ file: result.preparedInputs.business, path: 'ready' }),
  ]));
  expect(pending.some(item => item.file === result.preparedInputs.visual)).toBe(false);
  expect(pending.some(item => item.path.endsWith('.permissionSummary') || item.path === 'facts.overview.summary')).toBe(false);
  expect(business.facts.dataModels[0].fields).toMatchObject(brief.businessObjects[0].fields);
  expect(business.facts.execution.interactionStates).toBeUndefined();
  expect(business.ready).toBe(false);
  expect(fs.readFileSync(result.context, 'utf8')).toContain('"interactionStates": {');
  expect(business.facts.pages.customPageDetails[0]).not.toHaveProperty('contentPriority');
  expect(business.facts.pages.customPageDetails[0].contentRichness).toEqual({ requirement: 'rich-but-relevant' });
  expect(pending.some(item => /contentPriority|contentLayers/.test(item.path))).toBe(false);
  expect(fs.readFileSync(result.context, 'utf8')).toContain('"purpose":');
});

test('catalog is read-only and its theme IDs initialize through the public CLI without login', () => {
  const { execFileSync } = require('child_process');
  const bin = path.join(__dirname, '../bin/yida.js');
  const options = { cwd: dir, encoding: 'utf8', env: { ...process.env, OPENYIDA_SKIP_UPDATE_CHECK: '1' } };
  const before = fs.readdirSync(dir);
  const result = JSON.parse(execFileSync(process.execPath, [bin, 'design-plan', 'catalog', '--json'], options));
  expect(fs.readdirSync(dir)).toEqual(before);
  const themeIndex = require('../yida-skills/skills/yida-design/templates/design-themes/index.json');
  const patterns = require('../yida-skills/skills/yida-design/sub_skill/yida-design-plan/templates/page-patterns/index.json');
  expect(result.themes.map(theme => theme.themeId)).toEqual(themeIndex.themes.filter(theme => theme.mode !== 'creative').map(theme => theme.themeId));
  expect(result.creativeOption).toMatchObject({ themeId: 'free-creative', mode: 'creative' });
  const restricted = {
    'soft-inset-surfaces': ['side'], 'hairline-soft-blocks': ['side'],
    'dark-rail-fine-lines': ['side'], 'ink-glow-soft-panels': ['top'],
  };
  for (const [themeId, layouts] of Object.entries(restricted)) {
    expect(result.themes.find(theme => theme.themeId === themeId).supportedNavigationLayouts).toEqual(layouts);
  }
  for (const theme of result.themes) {
    expect(theme.styleSummary).toMatch(/(?:深色|浅色)导航/);
    expect(theme.styleSummary).toMatch(/(?:深色|浅色)内容界面/);
    expect(theme.styleSummary).not.toMatch(/navTheme\s*=|contentTheme\s*=/);
  }
  const previews = require('../yida-skills/skills/yida-design/references/theme-preview-images.json');
  expect(Object.keys(previews)).toHaveLength(17);
  expect(result.themes.filter(theme => theme.previewImage)).toHaveLength(16);
  for (const theme of result.themes) {
    if (previews[theme.themeId]) {
      expect(theme.previewImage).toEqual({ url: previews[theme.themeId], alt: `${theme.label} · 效果参考图` });
    } else {
      expect(theme).not.toHaveProperty('previewImage');
    }
  }
  expect(result.themes.find(theme => theme.themeId === 'soft-inset-surfaces').previewImage.url)
    .toBe('https://img.alicdn.com/imgextra/i3/O1CN01UEEmuLlMF3I5pHky_!!6000000006290-2-tps-2870-1798.png');
  expect(result.creativeOption).not.toHaveProperty('previewImage');
  expect(result.themes.filter(theme => theme.themeId.startsWith('app-')).map(theme => theme.themeId).sort()).toEqual(['app-platinum', 'app-pop', 'app-sage', 'app-teal', 'app-terminal']);
  expect(result.pagePatterns).toEqual(patterns.patterns.map(({ id, label, mustKeep }) => ({ id, label, mustKeep })));
  const initialized = JSON.parse(execFileSync(process.execPath, [bin, 'design-plan', 'init', briefPath,
    '--theme-id', result.themes[0].themeId, '--output-dir', path.join(dir, 'catalog-plan'), '--json'], options));
  expect(initialized.success).toBe(true);
  const { buildCommandManifest } = require('../lib/core/command-manifest');
  const command = buildCommandManifest().commands.find(item => item.id === 'design-plan.catalog');
  expect(command).toMatchObject({ requires_login: false, output: 'json', permission: { mode: 'allow' }, side_effect: { kind: 'local_read', mutates_local: false, mutates_yida: false } });
});

test('collects interaction state format errors alongside other missing facts', () => {
  const plan = fixture();
  plan.execution = { interactionStates: ['empty', 'error'], sampleDataPlan: [] };
  plan.pages.customPageDetails[0].permissionSummary = '';
  const issues = collectIssues(plan);
  expect(issues).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'execution.interactionStates' }),
    expect.objectContaining({ path: 'execution.sampleDataPlan' }),
    expect.objectContaining({ path: 'pages.customPageDetails[0].permissionSummary' }),
  ]));
  expect(issues.some(issue => issue.path.includes('[-1]'))).toBe(false);
  plan.execution.interactionStates = { empty: '暂无记录', error: '显示错误' };
  expect(collectIssues(plan).some(issue => issue.path.startsWith('execution.interactionStates'))).toBe(false);
});

test('returned materialize command handles spaces, quotes and shell expressions in paths', () => {
  const { spawnSync } = require('child_process');
  const result = initialize(briefPath, { themeId: 'soft-outline-rhythm', outputDir: path.join(dir, "plan ' $(touch unwanted)") });
  const source = fixture();
  source.pages.customPageDetails[0].pageId = 'dashboard';
  source.pages.customPageDetails[0].sceneKey = 'dashboard';
  delete source.pages.customPageDetails[0].pageSpecHandoff;
  const business = JSON.parse(fs.readFileSync(result.preparedInputs.business, 'utf8'));
  business.ready = true;
  business.facts = { overview: source.overview, dataModels: source.dataModels, businessFlows: source.businessFlows, pages: source.pages };
  fs.writeFileSync(result.preparedInputs.business, JSON.stringify(business));
  const windows = process.platform === 'win32';
  expect(result.materialize.shell).toBe(windows ? 'powershell' : 'posix');
  const executable = windows ? 'powershell.exe' : '/bin/sh';
  const args = windows
    ? ['-NoProfile', '-NonInteractive', '-Command', 'function openyida { & $env:NODE_EXEC $env:YIDA_BIN @args }\n' + result.materialize.command]
    : ['-c', 'openyida() { "$NODE_EXEC" "$YIDA_BIN" "$@"; }\n' + result.materialize.command];
  const execution = spawnSync(executable, args, {
    cwd: dir, encoding: 'utf8', env: { ...process.env, OPENYIDA_SKIP_UPDATE_CHECK: '1', NODE_EXEC: process.execPath, YIDA_BIN: path.resolve(__dirname, '../bin/yida.js') },
  });
  // Keep child-process Error objects out of Jest worker IPC (ENOENT can be circular).
  if (execution.error || execution.status !== 0) {
    throw new Error(`${executable}: ${execution.error?.message || execution.stderr || execution.stdout} (exit ${execution.status})`);
  }
  const output = JSON.parse(execution.stdout);
  expect(output.success).toBe(true);
  expect(fs.existsSync(output.outputs.html)).toBe(true);
  expect(fs.existsSync(path.join(dir, 'unwanted'))).toBe(false);
});

test.each(require('../yida-skills/skills/yida-design/templates/design-themes/index.json').themes)(
  'initializes and materializes shared theme $themeId with its current summary and token contract', theme => {
    delete brief.visualSelection.visualDirection;
    const authored = require('../lib/design/document').parseDesignDocument(fs.readFileSync(
      require('../lib/design-plan/themes').themeTemplatePath(theme), 'utf8')).metadata.tokens['application-global'].colors['--color-brand1-6'];
    if (/^#[0-9a-f]{6}$/i.test(authored)) {brief.visualSelection.colorStrategy.primaryColor = authored;}
    if (theme.mode === 'creative') {
      const { CREATIVE_TOKENS } = require('../lib/app/application-style');
      const { resolveThemeColors, themeTemplatePath } = require('../lib/design-plan/themes');
      const tokens = require('../lib/app/theme-from-design').readDesignTokens(resolveThemeColors(
        fs.readFileSync(themeTemplatePath(theme), 'utf8').replace(/\{\{PRIMARY_COLOR\}\}/g, '#6F4E37')));
      brief.visualSelection.tokens = Object.fromEntries(CREATIVE_TOKENS.map(key => [key, tokens[key]]));
      brief.visualSelection.creativeDirection = {
        businessRationale: '采购人员需要连续核对记录，以对齐和清楚分组提高效率。',
        composition: '顶部待办摘要、左侧记录清单、右侧采购上下文。',
        typography: '正文使用平台字体，金额采用等宽数字，标题分级。',
        material: '暖灰工作面与白色记录面，以铜色细线强调当前任务。',
        formLayout: '短字段双列，附件整行，字段间距24px，窄屏单列。',
      };
    }
    save();
    const result = initialize(briefPath, { themeId: theme.themeId, outputDir: path.join(dir, 'prd') });
    const initialized = JSON.parse(fs.readFileSync(result.output, 'utf8'));
    expect(initialized.visualStyle.forUser.visualDirection.description).toBe(theme.styleSummary);
    expect(result.preparedInputs.visualReady).toBe(true);
    expect(fs.readFileSync(result.context, 'utf8')).toContain('## 1. 风格摘要');
    const source = fixture();
    source.pages.customPageDetails[0].pageId = 'dashboard';
    source.pages.customPageDetails[0].sceneKey = 'dashboard';
    delete source.pages.customPageDetails[0].pageSpecHandoff;
    const businessFile = result.parallelTasks[0].output;
    const business = JSON.parse(fs.readFileSync(businessFile, 'utf8'));
    business.ready = true;
    business.facts = { overview: source.overview, dataModels: source.dataModels, businessFlows: source.businessFlows, pages: source.pages };
    fs.writeFileSync(businessFile, JSON.stringify(business));
    if (['outlined-texture-duotone', 'soft-inset-surfaces', 'soft-rail-bold-band', 'warm-canvas-contrast-panels'].includes(theme.themeId)) {
      expect(() => materialize(result.output, { businessFile, visualFile: result.preparedInputs.visual }))
        .toThrow(expect.objectContaining({ code: 'DESIGN_THEME_CONTRAST_LOW' }));
      expect(fs.existsSync(path.join(path.dirname(result.output), 'app-theme.css'))).toBe(false);
      return;
    }
    const output = materialize(result.output, { businessFile, visualFile: result.preparedInputs.visual });
    expect(output.success).toBe(true);
    expect(output).toMatchObject({ previousRevision: '1', revision: '1' });
    const design = fs.readFileSync(output.outputs.design, 'utf8');
    expect(design).toContain('dashboard');
    if (theme.themeId === 'app-terminal') {
      expect(design).not.toMatch(/DEV\.LOG|首页 Hero|作品集|关于我|dev\.local/);
      expect(require('../lib/design/document').parseDesignDocument(design).metadata.name).toBe(brief.appName);
    }
    expect(design).toContain(brief.visualSelection.colorStrategy.primaryColor);
    expect(design).not.toMatch(/<生成实际色值|\{\{[A-Z_]+\}\}/);
    expect(require('../lib/app/theme-from-design').readDesignTokens(design)['--color-brand1-6']).toBe(brief.visualSelection.colorStrategy.primaryColor);
    expect(fs.readFileSync(output.outputs.prd, 'utf8')).toContain('采购');
  });

test('free creative initialization remains pending until independent decisions are authored', () => {
  save();
  const result = initialize(briefPath, { themeId: 'free-creative', outputDir: path.join(dir, 'creative') });
  expect(result.preparedInputs.visualReady).toBe(false);
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(collectIssues(plan).some(issue => issue.path.startsWith('visualStyle.creativeDirection.'))).toBe(true);
});

test.each([
  b => {b.intake.confirmed = false;},
  b => {b.openQuestions = ['哪些角色可以审批？'];},
  b => {delete b.navigation.variant;},
  b => {b.projectName = '../escape';},
])('rejects unconfirmed or invalid intake without writing files', change => {
  change(brief); save();
  expect(init).toThrow();
  expect(fs.existsSync(path.join(dir, 'prd'))).toBe(false);
});

test('diagnoses a projectName misplaced under meta without writing files', () => {
  brief.meta = { projectName: brief.projectName };
  delete brief.projectName;
  save();

  try {
    init();
    throw new Error('initialization should fail');
  } catch (error) {
    expect(error).toMatchObject({
      code: 'DESIGN_PLAN_PROJECT_NAME_MISPLACED',
      details: {
        expectedPath: 'projectName',
        actualPath: 'meta.projectName',
        nextAction: 'move_project_name_to_root',
        retryable: true,
        retrySafe: true,
      },
    });
    expect(error.message).toContain('不要更换项目名');
  }
  expect(fs.existsSync(path.join(dir, 'prd'))).toBe(false);
});

test('never overwrites an existing draft', () => {
  const result = init();
  fs.writeFileSync(result.output, 'user edits');
  expect(init).toThrow('已存在');
  expect(fs.readFileSync(result.output, 'utf8')).toBe('user edits');
});

test('reports misplaced sceneKey, wrong design path and missing scene reference together', () => {
  const plan = fixture();
  const page = plan.pages.customPageDetails[0];
  page.pageSpecHandoff = { sceneKey: 'operations', designFile: 'prd/wrong/design.md', designRefs: ['sceneRecipes.operations'] };
  const input = path.join(dir, 'build-plan.json');
  fs.writeFileSync(input, JSON.stringify(plan));
  expect(collectIssues(plan).map(issue => issue.path)).toEqual(expect.arrayContaining([
    'pages.customPageDetails[0].pageSpecHandoff.sceneKey',
    'pages.customPageDetails[0].pageSpecHandoff.designFile',
    'pages.customPageDetails[0].pageSpecHandoff.designRefs[0]',
  ]));
  try {materialize(input); throw new Error('validation should fail');} catch (error) {
    expect(error.details.issues.length).toBeGreaterThanOrEqual(3);
  }
  expect(fs.existsSync(path.join(dir, 'prd.md'))).toBe(false);
});

test('completed source renders all files with display name, stable design references and execution timings', () => {
  const result = init();
  const draft = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  const plan = fixture();
  plan.meta.projectName = draft.meta.projectName;
  plan.meta.appName = draft.meta.appName;
  fs.writeFileSync(result.output, JSON.stringify(plan));
  const output = materialize(result.output);
  expect(fs.readFileSync(output.outputs.prd, 'utf8')).toContain('# 采购协作 PRD');
  expect(fs.readFileSync(output.outputs.prd, 'utf8')).toContain('prd/procurement/design.md');
  expect(fs.readFileSync(output.outputs.design, 'utf8')).toContain('# 采购协作 design.md');
  expect(fs.readFileSync(output.outputs.html, 'utf8')).toContain('采购协作');
  for (const stage of ['readMs', 'validationAndNormalizationMs', 'businessValidationMs', 'prdMs', 'designMs', 'themeValidationMs', 'htmlMs', 'writeMs', 'totalMs']) {
    expect(output.timings[stage]).toBeGreaterThanOrEqual(0);
  }
  expect(output.timings.totalMs).toBeGreaterThan(output.timings.htmlMs);
});

test('CLI init is permitted locally, documents every argument and runs through the public router', () => {
  const { buildCommandManifest } = require('../lib/core/command-manifest');
  const command = buildCommandManifest().commands.find(item => item.id === 'design-plan.init');
  expect(command.requires_login).toBe(false);
  expect(command.side_effect).toMatchObject({ kind: 'local_write', mutates_yida: false });
  expect(command.permission.mode).toBe('allow');
  expect(command.args.map(arg => arg.builder_options[0])).toEqual(['--requirement-brief', '--theme-id', '--output-dir', '--json']);
  expect(command.notes.join(' ')).toContain('There is no navigation-tone argument');
  expect(command.notes.join(' ')).toContain('toneSource=theme_derived');
  const { execFileSync } = require('child_process');
  const result = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '../bin/yida.js'), 'design-plan', 'init', briefPath,
    '--theme-id', 'soft-outline-rhythm', '--output-dir', path.join(dir, 'cli-prd'), '--json'], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, OPENYIDA_SKIP_UPDATE_CHECK: '1' },
  }));
  expect(result.success).toBe(true);
  expect(fs.existsSync(result.output)).toBe(true);
});

test('CLI init rejects undeclared navigation tone overrides', async () => {
  const { run } = require('../lib/design-plan/design-plan');
  await expect(run(['init', briefPath, '--theme-id', 'soft-outline-rhythm', '--nav-theme', 'dark', '--json']))
    .rejects.toMatchObject({ code: 'DESIGN_PLAN_INVALID_ARGUMENT' });
});


test('preserves a frontend page menu independently of the application navigation', () => {
  brief.navigation = { type: 'platform-side', source: 'ai_default', reason: '后台用平台菜单' };
  brief.pageScenes[0].pageSpecHandoff = {
    entryMode: 'standalone', navigation: { type: 'custom', variant: 'dock', reason: '个人事项入口' },
  };
  save();
  const result = init();
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  const business = JSON.parse(fs.readFileSync(result.preparedInputs.business, 'utf8'));
  expect(plan.execution.appConfig.navigationType).toBe('platform-side');
  expect(plan.execution.appConfig.hideAppNav).toBeUndefined();
  expect(business.facts.pages.customPageDetails[0].pageSpecHandoff).toEqual(brief.pageScenes[0].pageSpecHandoff);
});

test('init reports all malformed visual objects in one diagnostic without creating files', () => {
  brief.visualSelection.visualDirection = '专业简洁';
  brief.visualSelection.navigationStyle = '顶部';
  save();
  try { init(); throw new Error('expected validation failure'); } catch (error) {
    expect(error.code).toBe('DESIGN_PLAN_VISUAL_FIELD_TYPE_INVALID');
    expect(error.details.issues.map(issue => issue.path)).toEqual(['visualSelection.visualDirection', 'visualSelection.navigationStyle']);
  }
  expect(fs.existsSync(path.join(dir, 'prd', 'build-plan.json'))).toBe(false);
});
test('authoring context places execution examples at their actual fragment paths', () => {
  const result = init();
  const context = fs.readFileSync(result.context, 'utf8');
  const examples = JSON.parse(context.match(/## 输入格式示例[\s\S]*?```json\n([\s\S]*?)\n```/)[1]);
  expect(examples.businessFragment.facts.execution.sampleDataPlan).toHaveLength(1);
  expect(examples.businessFragment.facts.execution.interactionStates.error).toBeTruthy();
  expect(examples.businessFragment.facts).not.toHaveProperty('sampleDataPlan');
  expect(examples.businessFragment.facts.businessFlows[0]).toEqual(expect.objectContaining({ trigger: expect.any(String), nodes: expect.any(Array), rules: expect.any(Array) }));
});


test.each(['dark', undefined])('free creative preserves authored tone without inventing a template default: %s', tone => {
  brief.visualSelection.navigationStyle.tone = tone;
  save();
  const result = initialize(briefPath, { themeId: 'free-creative', outputDir: path.join(dir, 'creative') });
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.visualStyle.forUser.navigationStyle).toMatchObject({ tone: tone || '', toneSource: 'project_defined' });
  expect(result.authoring.pendingFields.some(field => field.path === 'facts.visualStyle.forUser.navigationStyle.tone')).toBe(!tone);
  expect(fs.readFileSync(result.context, 'utf8')).toContain('自由创意需明确填写');
});

test.each([
  ['soft-outline-rhythm', 'user_selected'],
  ['soft-outline-rhythm', 'user_explicit'],
  ['free-creative', 'user_selected'],
  ['free-creative', 'user_explicit'],
  ['free-creative', 'material_extracted'],
])('reuses %s (%s) while design details are still incomplete', (themeId, source) => {
  brief.visualSelection = {
    themeId,
    visualDirection: { label: '用户已选方向', source },
    navigationStyle: { structure: 'top', tone: 'light' },
  };
  save();
  const result = initialize(briefPath, { outputDir: path.join(dir, 'reuse') });
  const plan = JSON.parse(fs.readFileSync(result.output, 'utf8'));
  expect(plan.visualStyle.internal.selectedTheme).toMatchObject({ themeId, source });
  expect(result.authoring.visualDecision.themeSelection.currentSelection).toEqual({
    themeId, source, action: 'reuse', askStyleAgain: false, compareFirstInstinct: false,
  });
  const visual = JSON.parse(fs.readFileSync(result.parallelTasks.find(task => task.id === 'visual-design').output, 'utf8'));
  expect(visual.facts.visualStyle.internal.selectedTheme).toMatchObject({ themeId, source });
  expect(result.authoring.pendingFields.length).toBeGreaterThan(0);
  expect(result.authoring.visualDecision.comparison).toEqual({ enabled: false, candidateCount: 0, baseline: null, alternatives: 0 });
  expect(result.authoring.visualDecision.themeSelection.allowStyleQuestion).toBe(false);
  expect(result.authoring.visualDecision.presentation).toBe('continue_design_without_style_question');
  expect(fs.readFileSync(result.context, 'utf8')).toContain('PRD 编写前后均不再比较候选');
});


test('initialization rejects a conflicting theme flag without writing or resetting the recorded selection', () => {
  brief.visualSelection.themeId = 'soft-outline-rhythm';
  brief.visualSelection.visualDirection.source = 'user_selected';
  save();
  const before = fs.readFileSync(briefPath, 'utf8');
  expect(() => initialize(briefPath, { themeId: 'free-creative', outputDir: path.join(dir, 'conflict') }))
    .toThrow(expect.objectContaining({ code: 'DESIGN_PLAN_THEME_SELECTION_CONFLICT' }));
  expect(fs.existsSync(path.join(dir, 'conflict'))).toBe(false);
  expect(fs.readFileSync(briefPath, 'utf8')).toBe(before);
  expect(initialize(briefPath, { themeId: 'soft-outline-rhythm', outputDir: path.join(dir, 'same') }).authoring.visualDecision.themeSelection.allowStyleQuestion).toBe(false);
});

test('unselected catalog still describes initial comparison without reopening a selected plan', () => {
  const { getVisualDecisionPolicy } = require('../lib/design-plan/visual-policy');
  expect(getVisualDecisionPolicy().comparison).toMatchObject({ enabled: true, candidateCount: 3, baseline: 'first_instinct' });
  expect(getVisualDecisionPolicy().themeSelection.allowStyleQuestion).toBe(true);
});

test.each([
  ['user_explicit', '清爽浅色商务风格，指标与图表有主次，异常标签醒目，明细表紧凑易读。'],
  ['material_extracted', '参考 https://reference.example.test/workspace 的视觉记录：浅色画布、细线分区、紧凑表格；圆角取 6px 为项目推导值。'],
  ['material_extracted', '参考用户喜欢的网站设计图「工作台参考.png」：浅色画布、细线分区、紧凑表格；圆角取 6px，未展示的悬停和窄屏布局按业务推导。'],
])('materialization retains %s intent and generates its CSS without reopening selection', (source, description) => {
  // References represent already-observed fixture evidence; this test performs no web or image extraction.
  brief.visualSelection.themeId = 'soft-outline-rhythm';
  brief.visualSelection.visualDirection = { label: '清爽浅色商务', description, source };
  brief.visualSelection.colorStrategy.source = 'ai_default';
  brief.visualSelection.tokens['--pod-card-border-radius'] = '6px';
  save();
  const initialized = init();
  const businessFile = initialized.preparedInputs.business;
  const business = JSON.parse(fs.readFileSync(businessFile, 'utf8'));
  const facts = fixture();
  facts.pages.customPageDetails[0].pageId = 'dashboard';
  facts.pages.customPageDetails[0].sceneKey = 'dashboard';
  delete facts.pages.customPageDetails[0].pageSpecHandoff;
  business.ready = true;
  business.facts = { overview: facts.overview, dataModels: facts.dataModels, businessFlows: facts.businessFlows, pages: facts.pages };
  fs.writeFileSync(businessFile, JSON.stringify(business));

  const result = materialize(initialized.output, { businessFile, visualFile: initialized.preparedInputs.visual });
  const plan = JSON.parse(fs.readFileSync(initialized.output, 'utf8'));
  expect(plan.visualStyle.forUser.visualDirection).toMatchObject({ description, source });
  expect(plan.visualStyle.forUser.colorStrategy.source).toBe('ai_default');
  expect(plan.visualStyle.internal.selectedTheme).toMatchObject({ themeId: 'soft-outline-rhythm', source });
  expect(initialized.authoring.visualDecision.themeSelection.allowStyleQuestion).toBe(false);
  expect(initialized.authoring.visualDecision.comparison.enabled).toBe(false);
  const design = fs.readFileSync(result.outputs.design, 'utf8');
  expect(design).toContain(description);
  expect(require('../lib/app/theme-from-design').readDesignTokens(design)['--pod-card-border-radius']).toBe('6px');
  expect(fs.readFileSync(result.outputs.theme, 'utf8')).toContain('--pod-card-border-radius: 6px;');
});
