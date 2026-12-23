/**
 * sample.js - 输出代码示例/模板文件到工作目录
 *
 * 用法：
 *   openyida sample --list                          列出所有可用 sample
 *   openyida sample <skill> <name>                  输出到 .cache/samples/<name>.js
 *   openyida sample <skill> <name> --output <路径>  输出到指定路径
 *   openyida sample <skill> <name> --var KEY=VALUE  替换模板变量 {{KEY}}
 *   openyida sample yida-design app-theme --design-file <design.md>  按设计 token 生成应用主题
 *
 * 示例：
 *   openyida sample yida-chart line-trend
 *   openyida sample yida-chart line-trend --output pages/src/chart.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { CliError } = require('./cli-error');
const { t } = require('./i18n');

// ── Sample 索引表 ─────────────────────────────────────────────────────

const SAMPLES = {
  'yida-code-workspace': {
    'native-pages': 'native-pages.jsx',
    'single-page': 'single-page.jsx',
    'analysis-card': 'analysis-card.jsx',
    'analysis-content': 'analysis-content.jsx',
    'analysis-style': 'analysis-card.css',
  },
  'yida-code-app': {
    portal: 'portal.tsx',
    business: 'business.tsx',
    resources: 'resources.ts',
    'local-preview': 'local-preview.cjs',
  },
  'yida-app': { 'fast-spec': 'fast-app.json', 'fast-theme-input': 'theme-input.json' },
  'yida-print-template': Object.fromEntries(require('../print-template/scenes').names.map(name => [name, `${name}.json`])),
  'yida-chart': {
    'line-trend':        'line-trend.js',
    'multi-bar-compare': 'multi-bar-compare.js',
    'radar-chart':       'radar-chart.js',
    'stacked-area':      'stacked-area.js',
    'china-map':         'china-map.js',
    'dashboard-bindform':'dashboard-bindform.js',
    'scatter-bindform':  'scatter-bindform.js',
  },
  'yida-cool-card': {
    'project-brief': 'project-brief.json',
  },
  'yida-rechart': {
    'trend-combo': 'trend-combo.canvas.jsx',
  },
  'yida-custom-chart-comp': {
    'analysis-metric': 'analysis-metric.canvas.jsx',
    'analysis-chart': 'analysis-chart.canvas.jsx',
    'analysis-echarts': 'analysis-echarts.canvas.jsx',
  },
  'yida-create-app': {
    'ipd-app-template': 'ipd-app-template.js',
  },
  'yida-data-management': {
    'form-field-template': 'form-field-template.js',
    'empty-query': 'empty-query.js',
  },
  'yida-density': {
    'density-switch-page': 'density-switch-page.js',
  },
  'yida-canvas-table-form': {
    'table-form-batch-submit': 'table-form-batch-submit.canvas.jsx',
  },
  'openyida-page-template': {
    'form-fields': 'form-fields.json',
    'canvas-form-drawer': 'canvas-form-drawer.canvas.jsx',
    'form-open-container': 'canvas-form-drawer.canvas.jsx',
    'canvas-dialog': 'canvas-dialog.canvas.jsx',
    'canvas-theme': 'canvas-theme-provider.template.jsx',
    'canvas-navigation': 'canvas-navigation.jsx',
    'canvas-view-state': 'canvas-view-state.jsx',
    'canvas-i18n': 'canvas-i18n.jsx',
    'canvas-data-source': 'canvas-data-source.jsx',
    'analysis-card-config': 'analysis-card-config.json',
    'canvas-analysis-card': 'canvas-analysis-card.canvas.jsx',
    'canvas-analysis-linked': 'canvas-analysis-linked.canvas.jsx',
    'analysis-card-content': 'analysis-card-content.canvas.jsx',
    'analysis-card-explorer': 'analysis-card-explorer.canvas.jsx',
    'analysis-card-report-content': 'analysis-card-report-content.canvas.jsx',
    'analysis-card-report-linked-bar': 'analysis-card-report-linked-bar.canvas.jsx',
    'analysis-card-report-explorer': 'analysis-card-report-explorer.canvas.jsx',
    'dashboard-overview': 'dashboard-overview.canvas.jsx',
    'canvas-responsive-layout': 'canvas-responsive-layout.jsx',
    'canvas-admin-entry': 'canvas-admin-entry.jsx',
    'file-upload-client': 'file-upload-client.jsx',
    'canvas-file-upload': 'canvas-file-upload.jsx',
    'canvas-nav-side': 'canvas-nav/side.jsx',
    'canvas-nav-top': 'canvas-nav/top.jsx',
    'canvas-nav-mixed': 'canvas-nav/mixed.jsx',
    'canvas-nav-dock': 'canvas-nav/dock.jsx',
    'canvas-nav-tabs': 'canvas-nav/tabs.jsx',
    'canvas-nav-data': 'canvas-nav/data.jsx',
    'canvas-nav-content': 'canvas-nav/content.jsx',
  },
  'yida-design': {
    'fast-spec': 'fast-design.json',
    'app-theme': 'app-custom-theme-template.css',
    'theme-selector': 'theme-selector.html',
    'theme-preview': 'theme-selector.html',
  },
  'yida-table-form': {
    'table-form-batch-submit': 'table-form-batch-submit.js',
  },
};

// Assemble native report content explicitly, without inferring the host from a callback.
function nativeReportAnalysisSource(name, clickFilter = false) {
  const source = fs.readFileSync(path.join(__dirname, '../samples/openyida-scaffold', `${name}.canvas.jsx`), 'utf8');
  const marker = 'const NATIVE_REPORT_LINKS = false;';
  if (source.split(marker).length !== 2) {
    throw new Error(`Native report sample marker missing or duplicated: ${name}`);
  }
  const native = source.replace(marker, 'const NATIVE_REPORT_LINKS = true;');
  if (!clickFilter) {return native;}
  const clickMarker = 'const CLICK_FILTER = false;';
  if (native.split(clickMarker).length !== 2) {
    throw new Error('Missing or ambiguous report click filter marker');
  }
  return native.replace(clickMarker, 'const CLICK_FILTER = true;');
}

const GENERATED_SAMPLE_CONTENT = {
  // The launcher belongs in .cache and binds to this exact installed CLI/toolchain, not a global package guess.
  'yida-code-app/local-preview': "'use strict';\nrequire(" + JSON.stringify(path.join(__dirname, '../code-workspace/local-preview.js')) +
    ').run(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });\n',
  'yida-app/fast-theme-input': JSON.stringify(require('../app/application-style').themeInputExample(), null, 2) + '\n',
  'openyida-page-template/canvas-analysis-linked': fs.readFileSync(path.join(__dirname, '../samples/openyida-scaffold/canvas-analysis-card.canvas.jsx'), 'utf8')
    .replace('export default function YidaComp', 'function StandaloneAnalysisCard') + '\n' +
    fs.readFileSync(path.join(__dirname, '../samples/openyida-scaffold/analysis-card-linked-composition.jsx'), 'utf8'),
  'openyida-page-template/analysis-card-report-content': nativeReportAnalysisSource('analysis-card-content'),
  'openyida-page-template/analysis-card-report-linked-bar': nativeReportAnalysisSource('analysis-card-content', true),
  'openyida-page-template/analysis-card-report-explorer': nativeReportAnalysisSource('analysis-card-explorer'),
  'openyida-page-template/analysis-card-config': JSON.stringify({
    charts: [{
      type: 'analysis',
      title: '销售额分析',
      w: 6,
      cubeCode: 'FORM_REPLACE',
      xField: { fieldCode: 'selectField_region', aliasName: '区域', dataType: 'STRING' },
      yField: [{ fieldCode: 'numberField_sales', aliasName: '销售额', dataType: 'DOUBLE', aggregateType: 'SUM' }],
      renderCard: { source: nativeReportAnalysisSource('analysis-card-content') },
    }],
  }, null, 2) + '\n',
};

const SAMPLE_SOURCE_DIRECTORIES = {
  'openyida-page-template': 'openyida-scaffold',
};

const SAMPLE_SOURCE_FILES = {
  'openyida-page-template/canvas-theme': path.join(__dirname, '../../yida-skills/skills/yida-canvas-custom-page/scripts/canvas-theme-provider.template.jsx'),
  'yida-design/app-theme': path.join(
    __dirname,
    '..',
    '..',
    'yida-skills',
    'skills',
    'yida-design',
    'references',
    'theme',
    'app-custom-theme-template.css'
  ),
};

const SAMPLE_OUTPUT_FILENAMES = {
  'openyida-page-template/canvas-nav-side': 'canvas-nav-side.jsx',
  'openyida-page-template/canvas-nav-top': 'canvas-nav-top.jsx',
  'openyida-page-template/canvas-nav-mixed': 'canvas-nav-mixed.jsx',
  'openyida-page-template/canvas-nav-dock': 'canvas-nav-dock.jsx',
  'openyida-page-template/canvas-nav-tabs': 'canvas-nav-tabs.jsx',
  'openyida-page-template/canvas-nav-data': 'canvas-nav-data.jsx',
  'openyida-page-template/canvas-nav-content': 'canvas-nav-content.jsx',
  'openyida-page-template/form-open-container': 'form-open-container.jsx',
  'openyida-page-template/canvas-dialog': 'canvas-dialog.jsx',
  'openyida-page-template/canvas-theme': 'canvas-theme.jsx',
  'openyida-page-template/canvas-responsive-layout': 'canvas-responsive-layout.jsx',
  'yida-design/app-theme': 'app-theme.css',
};

const SAMPLE_HINTS = {
  'openyida-page-template/canvas-analysis-linked': '双数据集共享筛选；传入 datasets（稳定 key、title、query、regionField、drillDimensions）与 regions。查询和字段取自真实元数据；每次查询从 offset=0 开始，展示单批结果，图表、统计和 CSV 使用当前返回分组。两张卡保留各自下钻、返回、刷新和表图切换。',
  'openyida-page-template/analysis-card-content': '独立卡片内容，不生成原始记录明细入口；原生报表内容请使用 analysis-card-report-content。已有卡片源码先备份，不自动覆盖。',
  'openyida-page-template/analysis-card-explorer': '独立卡片探索内容，保留聚合筛选、分组下钻和当前结果导出；原生报表内容请使用 analysis-card-report-explorer。',
  'openyida-page-template/analysis-card-report-linked-bar': '用于原生报表分析卡片的 renderCard.source，设置 clickLinkTo 后点击柱形即可筛选指定图表。',
  'openyida-page-template/analysis-card-report-content': '仅用于原生报表 renderCard.source，保留宿主已配置的数据链接；独立查询请使用 analysis-card-content。',
  'openyida-page-template/analysis-card-report-explorer': '仅用于原生报表 renderCard.source，保留宿主已配置的数据链接；独立查询请使用 analysis-card-explorer。',
  'openyida-page-template/analysis-card-config': '原生报表配置，已装配原生专用内容；替换真实表单和字段后使用 create-report，已有报表追加卡片使用 append-chart，并回读验证。',
  'openyida-page-template/canvas-analysis-card': '自定义页通过 CLI 创建或复用页面，再发布此源码；填写真实 query 或 nativeCardCode，不依赖设计器手动拖入。',
  'openyida-page-template/canvas-admin-entry': '已包含统一跳转 helper；在 CanvasThemeProvider 内渲染 CanvasAdminWorkbenchButton，填写当前 appType 与真实 workbenchFormUuid。身份读取当前应用 loginUser.isAppAdmin，未知时隐藏；默认不跳开发后台或猜测管理首页。',
  'openyida-page-template/canvas-navigation': '先从资源回读填写 appType、目标类型与页面 ID；本页 Tab 用 selectView，独立前台用 custom，管理入口用 page，表单入口接 openForm；按钮和链接共用 buildCanvasPageUrl。',
  'openyida-page-template/canvas-theme': '以 CanvasThemeProvider 包住业务组件；Tabs 用于内容切换，Segmented/Radio 用于筛选，Button 用于动作。默认轻底选中态与可读文字，controls 可供自绘控件复用；避免内层固定色覆盖。保留内置加载遮罩防闪边样式；旧页面需更新 Provider 并重新发布。',
  'openyida-page-template/canvas-responsive-layout': '合并 useContainerLayout 与 ResponsiveLayout；按实际内容容器重排筛选栏和主辅面板，宽表仅局部滚动，图表按 data-chart-width resize。业务状态放在布局壳之上，断点切换不得修改 key 或重挂载。',
  'openyida-page-template/canvas-nav-top': '顶部默认贴顶通栏；长页先合并 canvas-nav-content，CanvasNav 传 headerOnly，有首屏背景时传 overlay；悬浮外观仅显式 floating=true。',
  'openyida-page-template/canvas-nav-content': '合并 CanvasNavigationContent；长页用 layout=document，CanvasNav 传 headerOnly/overlay；默认 sticky，受宿主限制时用 navigationPosition=fixed。工作区用 workspace，宿主已分配高度时传 height。',
  'openyida-page-template/canvas-nav-data': '页内展示用 mode=local（key/viewKey/targetType=local），不请求平台菜单；platform 需真实资源 ID；independent 或声明 access 时必须接入真实 resolveAccess。保留 PRD 顺序与分组。',
  'openyida-page-template/form-open-container': '将 import、CanvasDrawer、FormOpenContainer、useYidaFormOpen 和辅助函数合并到现有 Canvas 页面；表单按钮调用 openForm(request)，页面必须渲染返回的 formOpenContainer；保留 iframe、标题栏操作、调宽和关闭刷新。普通业务内容使用 CanvasDrawer；抽屉背景使用 --pod-page-bg-color，文字使用 --color-text1-4，background 可按设计覆盖。',
  'yida-design/app-theme': '已复制应用主题模板；请由 yida-design 按 design.md 定点修改需要变化的 token。',
};

// ── 工具函数 ──────────────────────────────────────────────────────────

/**
 * 解析 sample 文件在 npm 包中的绝对路径
 * @param {string} skill
 * @param {string} name
 * @param {string} filename
 * @returns {string}
 */
function resolveSampleSourcePath(skill, name, filename) {
  const sourceFile = SAMPLE_SOURCE_FILES[`${skill}/${name}`];
  if (sourceFile) {
    return sourceFile;
  }
  const sourceDirectory = SAMPLE_SOURCE_DIRECTORIES[skill] || skill;
  return path.join(__dirname, '..', 'samples', sourceDirectory, filename);
}

/**
 * 打印所有可用代码模板列表
 */
function printSampleList() {
  const { c, banner } = require('./chalk');

  banner('Code Templates', { subtitle: '可用的代码模板', stderr: false });
  for (const [skill, samples] of Object.entries(SAMPLES)) {
    console.log(`\n  ${c.bold}${c.cyan}${skill}${c.reset}`);
    for (const [name] of Object.entries(samples)) {
      console.log(`    ${c.green}openyida sample ${skill} ${name}${c.reset}`);
    }
  }
  console.log('');
  console.log('  应用主题：openyida sample yida-design app-theme --output <app-theme.css> --design-file <design.md>');
  console.log('  Application style: openyida sample yida-design application-style --style-id <themeId|free-creative> --output <directory>');
  console.log('  openyida sample yida-app fast-theme --style-id <themeId> [--primary-color <color>] --output <app_theme.css> [--json]');
  console.log('  openyida sample yida-app fast-theme-input [--output <theme-input.json>] [--json]');
  console.log('  openyida sample yida-app fast-build --spec-file <fast-app.json> --output <directory> [--check] [--json]');
  console.log('  openyida sample yida-design document --spec-file <fast-design.json> --output <design.md> [--json]');
  console.log(`  ${t('sample_options.theme_help')}`);
  console.log(`  ${t('sample_options.style_help')}`);
}

/**
 * 确保目标目录存在
 * @param {string} filePath
 */
function ensureDirectoryExists(filePath) {
  const directory = path.dirname(filePath);
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true });
  }
}

/**
 * 解析 sample 输出路径、设计文件、主题 ID 与模板变量；拒绝未声明参数。
 * @param {string[]} rest
 * @param {string} defaultOutputPath
 * @returns {{ outputPath: string, variables: Object, designFile?: string, styleId?: string, json: boolean }}
 */
function parseOptions(rest, defaultOutputPath) {
  let outputPath = defaultOutputPath;
  let designFile;
  let styleId;
  const variables = {};
  let json = false;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const invalid = () => {throw new CliError(t('cli_argument.invalid', arg), { code: 'SAMPLE_ARGUMENT_INVALID' });};
    if (arg === '--json' && !json) {json = true; continue;}
    if (!['--output', '--var', '--design-file', '--style-id'].includes(arg)) {invalid();}
    if (!rest[i + 1] || rest[i + 1].startsWith('--')) {invalid();}

    if (arg === '--style-id') {
      styleId = rest[++i];
      continue;
    }

    if (arg === '--design-file') {
      designFile = rest[++i];
      continue;
    }

    if (arg === '--output' && rest[i + 1]) {
      outputPath = rest[i + 1];
      i++;
      continue;
    }

    if (arg === '--var' && rest[i + 1]) {
      const pair = rest[i + 1];
      const eqIndex = pair.indexOf('=');
      if (eqIndex <= 0 || !pair.slice(0, eqIndex).trim()) {invalid();}
      const key = pair.slice(0, eqIndex).trim();
      variables[key] = pair.slice(eqIndex + 1);
      i++;
      continue;
    }
  }

  return { outputPath, variables, designFile, styleId, json };
}

/**
 * 替换模板变量 {{KEY}}。
 * @param {string} content
 * @param {Object} variables
 * @returns {string}
 */
function applyTemplateVariables(content, variables) {
  return Object.keys(variables).reduce((result, key) => {
    const token = new RegExp(`\\{\\{${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g');
    return result.replace(token, variables[key]);
  }, content);
}

// ── 主逻辑 ────────────────────────────────────────────────────────────

/**
 * sample 命令主入口
 * @param {string[]} args
 */
async function run(args) {
  const fastAction = args[0] === 'yida-app' && ['fast-theme', 'fast-build'].includes(args[1]);
  if (fastAction && (args.includes('--help') || args.includes('-h'))) {
    console.log(JSON.stringify(args[1] === 'fast-theme' ? {
      usage: 'sample yida-app fast-theme --style-id <themeId> [--primary-color <color>] [--output <app_theme.css>] [--tokens-file <theme.json>] [--nav-theme light|dark] [--pop-art-context explicit-request|showcase] [--check] [--json]',
      required: ['--style-id'], output: 'app_theme.css only',
      primaryColor: 'Uses the fixed template primary when omitted. Parameterized/creative themes require a project primary via --primary-color or tokens.--color-brand1-6. Explicit --primary-color wins. Other roles follow authored var() references or explicit token overrides; no whole-palette recoloring.',
      tokensFileSchema: require('../app/application-style').themeInputSchema(),
      freeCreativeInputSchema: require('../app/application-style').themeInputSchema(true),
      inputTemplate: ['sample', 'yida-app', 'fast-theme-input', '--json'],
      scope: 'Theme generation only; no app, business JSON or Plan required. Create/reuse the application independently.',
    } : {
      usage: 'sample yida-app fast-build --spec-file <fast-app.json> [--output <directory>] [--check] [--json]',
      scope: 'Optional legacy context generator; never required before application creation.',
      resourceTypes: ['normal-form', 'process-form', 'report', 'integration'],
      resources: 'Use [] for a display-only website. Display pages belong in pages.',
    }, null, 2));
    return;
  }
  const designHelp = {
    'application-style': { usage: 'sample yida-design application-style --style-id <themeId|free-creative> [--output <directory>] [--json]', required: ['--style-id'] },
    document: { usage: 'sample yida-design document --spec-file <spec.json> [--output <design.md>] [--json]', required: ['--spec-file'] },
    'theme-preview': { usage: 'sample yida-design theme-preview --theme-ids <id,...> [--output <preview.html>] [--pop-art-context explicit-request|showcase] [--json]', required: ['--theme-ids'] },
    'theme-selector': { usage: 'sample yida-design theme-selector [--json]', output: 'Resolved from active QwenWork host skills roots.' },
  };
  if (args[0] === 'yida-design' && designHelp[args[1]] && (args.includes('--help') || args.includes('-h'))) {
    console.log(JSON.stringify(designHelp[args[1]], null, 2));
    return;
  }
  const helpSkill = args[0] === 'openyida-page-template' && Object.hasOwn(SAMPLES['yida-custom-chart-comp'], args[1])
    ? 'yida-custom-chart-comp' : args[0];
  if ((args.includes('--help') || args.includes('-h')) && SAMPLES[helpSkill]?.[args[1]]) {
    console.log(JSON.stringify({ usage: `sample ${args[0]} ${args[1]} [--output <file>] [--var KEY=VALUE ...]${helpSkill === 'yida-design' && args[1] === 'app-theme' ? ' [--design-file <design.md>]' : ''} [--json]`,
      sample: `${helpSkill}/${args[1]}`, defaultOutput: `.cache/samples/${SAMPLE_OUTPUT_FILENAMES[`${helpSkill}/${args[1]}`] || SAMPLES[helpSkill][args[1]]}`,
      ...(args[1] === 'analysis-card-config' ? { requiresBinding: ['cubeCode', 'fieldCode'], layoutColumns: require('../report/layout').GRID_COLUMNS,
        sourceValidation: 'report config and compiled native analysis source; runtime query requires real bindings' } : {}),
      ...(helpSkill === 'yida-app' && args[1] === 'fast-theme-input' ? { requiresAuthoring: true,
        inputSchema: require('../app/application-style').themeInputSchema(true) } : {}) }, null, 2));
    return;
  }
  // --list 模式
  if (args.includes('--list') || args.includes('--help') || args.includes('-h') || args.length === 0) {
    if (args.includes('--json')) {
      console.log(JSON.stringify({ success: true, samples: [...Object.entries(SAMPLES).flatMap(([skill, samples]) =>
        Object.keys(samples).map(name => ({ skill, name }))),
      ...['fast-theme', 'fast-build'].map(name => ({ skill: 'yida-app', name })),
      ...['application-style', 'document'].map(name => ({ skill: 'yida-design', name }))] }, null, 2));
      return;
    }
    printSampleList();
    return;
  }

  const [requestedSkill, name, ...rest] = args;
  // Preserve earlier commands while listing component templates under their own group.
  const skill = requestedSkill === 'openyida-page-template' && Object.hasOwn(SAMPLES['yida-custom-chart-comp'], name)
    ? 'yida-custom-chart-comp' : requestedSkill;
  if (skill === 'yida-app' && name === 'fast-theme') {
    const options = {}, flags = { '--style-id': 'styleId', '--primary-color': 'primaryColor',
      '--output': 'output', '--tokens-file': 'tokensFile', '--nav-theme': 'navTheme', '--pop-art-context': 'popArtContext' };
    const seen = new Set();
    for (let index = 0; index < rest.length; index++) {
      const key = rest[index];
      if (seen.has(key)) {throw new CliError(t('cli_argument.invalid', key), { code: 'SAMPLE_ARGUMENT_INVALID' });}
      seen.add(key);
      if (key === '--json') {continue;}
      if (key === '--check') {options.check = true; continue;}
      if (!flags[key] || !rest[index + 1] || rest[index + 1].startsWith('--')) {
        throw new CliError(t('cli_argument.invalid', key), { code: 'SAMPLE_ARGUMENT_INVALID' });
      }
      options[flags[key]] = rest[++index];
    }
    const result = require('../app/fast-theme').prepareFastTheme(options);
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (skill === 'yida-app' && name === 'fast-build') {
    const options = {};
    for (let index = 0; index < rest.length; index++) {
      const key = rest[index];
      if (key === '--json' && !options[key]) {options[key] = true; continue;}
      if (key === '--check' && !options[key]) {options[key] = true; continue;}
      if (!['--spec-file', '--output'].includes(key) || options[key] || !rest[index + 1] || rest[index + 1].startsWith('--')) {
        throw new CliError(t('cli_argument.invalid', key), { code: 'SAMPLE_ARGUMENT_INVALID' });
      }
      options[key] = rest[++index];
    }
    if (!options['--spec-file']) {throw new CliError(t('cli_argument.invalid', '--spec-file'), { code: 'SAMPLE_ARGUMENT_INVALID' });}
    const result = require('../app/fast-build').prepareFastBuild(options['--spec-file'],
      options['--output'] || path.join(process.cwd(), '.cache/openyida/fast-app'), { check: options['--check'] });
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (skill === 'yida-design' && name === 'document') {
    const options = {};
    const documentArgs = rest.filter(arg => arg !== '--json');
    for (let index = 0; index < documentArgs.length; index += 2) {
      const key = documentArgs[index], value = documentArgs[index + 1];
      if (!['--spec-file', '--output'].includes(key) || !value || value.startsWith('--') || options[key]) {
        throw new CliError(t('cli_argument.invalid', key), { code: 'SAMPLE_ARGUMENT_INVALID' });
      }
      options[key] = value;
    }
    if (!options['--spec-file']) {throw new CliError(t('cli_argument.invalid', '--spec-file'), { code: 'SAMPLE_ARGUMENT_INVALID' });}
    const result = require('../design/fast-document').generateFastDocument(options['--spec-file'],
      options['--output'] || path.join(process.cwd(), '.cache/samples/design.md'));
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (skill === 'yida-design' && name === 'theme-preview') {
    const result = require('./theme-widget').createThemePreview(rest);
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (skill === 'yida-design' && name === 'theme-selector') {
    const invalid = rest.find(arg => arg !== '--json');
    if (invalid) {throw new CliError(t('cli_argument.invalid', invalid), { code: 'SAMPLE_ARGUMENT_INVALID' });}
    const result = require('./theme-widget').prepareThemeSelector();
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (skill === 'yida-design' && name === 'application-style') {
    const options = parseOptions(rest, path.join(process.cwd(), '.cache/samples/application-style'));
    if (options.designFile || Object.keys(options.variables).length) {
      throw new CliError(t('design_document.invalid', 'application-style', 'APPLICATION_STYLE_SAMPLE_INVALID'), { code: 'APPLICATION_STYLE_SAMPLE_INVALID' });
    }
    if (!options.styleId) {
      throw new CliError(t('cli_argument.invalid', '--style-id'), { code: 'APPLICATION_STYLE_REQUIRED' });
    }
    const result = require('../app/application-style').exportApplicationStyle(options.styleId, options.outputPath);
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (rest.includes('--style-id')) {throw new CliError(t('design_document.invalid', '--style-id', 'APPLICATION_STYLE_SAMPLE_INVALID'), { code: 'APPLICATION_STYLE_SAMPLE_INVALID' });}

  const { c, error: chalkError, success: chalkSuccess, hint: chalkHint } = require('./chalk');

  // 校验 skill
  if (!SAMPLES[skill]) {
    chalkError(`未知技能：${skill}`, { hint: `可用技能：${Object.keys(SAMPLES).join(', ')}\n  使用 openyida sample --list 查看所有可用 sample` });
  }

  // 校验 name
  if (!name) {
    chalkError('请指定 sample 名称', { hint: `${skill} 可用的 sample：${Object.keys(SAMPLES[skill]).join(', ')}` });
  }

  const filename = SAMPLES[skill][name];
  if (!filename) {
    chalkError(`未知 sample：${name}`, { hint: `${skill} 可用的 sample：${Object.keys(SAMPLES[skill]).join(', ')}` });
  }

  // 解析源文件路径
  const sampleKey = `${skill}/${name}`;
  const generatedContent = GENERATED_SAMPLE_CONTENT[sampleKey];
  const sourcePath = generatedContent === undefined ? resolveSampleSourcePath(skill, name, filename) : undefined;
  if (sourcePath && !fs.existsSync(sourcePath)) {
    chalkError(`sample 文件不存在：${sourcePath}`, { hint: '请确认 openyida 已正确安装（npm install -g openyida@latest）' });
  }

  // 解析输出路径与模板变量
  const outputFilename = SAMPLE_OUTPUT_FILENAMES[sampleKey] || filename;
  const defaultOutputPath = path.join(process.cwd(), '.cache', 'samples', outputFilename);
  const { outputPath, variables, designFile, json } = parseOptions(rest, defaultOutputPath);
  const isNavSample = skill === 'openyida-page-template' && name.startsWith('canvas-nav-');
  const prefixPath = sampleKey === 'openyida-page-template/canvas-admin-entry' ? path.join(path.dirname(sourcePath), 'canvas-navigation.jsx')
    : isNavSample && !['canvas-nav-tabs', 'canvas-nav-data', 'canvas-nav-content'].includes(name) ? path.join(path.dirname(sourcePath), 'shared.jsx') : null;
  const sidebarPath = isNavSample && ['canvas-nav-side', 'canvas-nav-mixed'].includes(name) ? path.join(path.dirname(sourcePath), 'sidebar.jsx') : null;
  if ([sourcePath, prefixPath, sidebarPath, designFile].filter(Boolean).some(file => path.resolve(outputPath) === path.resolve(file))) {
    throw new CliError('输出路径不能覆盖模板或 design.md', { code: 'SAMPLE_OUTPUT_CONFLICT' });
  }
  let themeFiles;
  if (designFile && sampleKey !== 'yida-design/app-theme') {
    throw new CliError('--design-file 仅用于 yida-design app-theme', { code: 'DESIGN_THEME_SAMPLE_INVALID' });
  }
  if (sampleKey === 'yida-design/app-theme') {
    const templateRoot = path.resolve(__dirname, '../../yida-skills/skills/yida-design/templates/design-themes') + path.sep;
    if (path.resolve(outputPath).startsWith(templateRoot)) {
      throw new CliError('输出路径不能覆盖模板或 design.md', { code: 'SAMPLE_OUTPUT_CONFLICT' });
    }
    if (Object.keys(variables).length) {
      throw new CliError(t('cli_argument.invalid', '--var (yida-design app-theme: --design-file)'), { code: 'SAMPLE_ARGUMENT_INVALID' });
    }
    const snapshotPath = `${outputPath}.tokens.md`;
    if (designFile && path.resolve(snapshotPath) === path.resolve(designFile)) {
      throw new CliError('输出路径不能覆盖模板或 design.md', { code: 'SAMPLE_OUTPUT_CONFLICT' });
    }
    const template = fs.readFileSync(sourcePath, 'utf8');
    // Template-only exports must pass the same checks as generated/uploaded CSS.
    require('../app/custom-theme').validateThemeCssContent(template);
    if (designFile) {
      const { readDesignTokens } = require('../app/theme-from-design');
      const { generateThemeCss } = require('../app/theme-source');
      const markdown = fs.readFileSync(designFile, 'utf8');
      // Both authoring modes use the same final-document contract. Older token-
      // only files still support incremental theme updates without migration.
      const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1] || '';
      if (/^["']?schemaVersion["']?\s*:/m.test(frontmatter)) {
        require('../design/document').validateDesignDocument(markdown);
      }
      const existing = fs.existsSync(outputPath);
      const previous = existing && fs.existsSync(snapshotPath) ? fs.readFileSync(snapshotPath, 'utf8') : undefined;
      const css = generateThemeCss(markdown, existing ? fs.readFileSync(outputPath, 'utf8') : undefined, previous);
      const snapshot = ['---', 'tokens:', ...Object.entries(readDesignTokens(markdown)).map(([name, value]) =>
        `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`), '---', ''].join('\n');
      themeFiles = [[outputPath, css], [snapshotPath, snapshot]];
    } else {
      themeFiles = [[outputPath, template]];
      if (fs.existsSync(snapshotPath)) { themeFiles.push([snapshotPath, '']); }
    }
  }

  // Validate generated report examples before creating any artifact.
  let validation;
  if (sampleKey === 'openyida-page-template/analysis-card-config') {
    const config = JSON.parse(applyTemplateVariables(generatedContent, variables));
    const checked = require('../report/validation').validateReportConfig(config.charts, config.filters || []);
    if (!checked.ok) {throw new CliError(t('cli_argument.invalid', sampleKey), { code: 'SAMPLE_CONFIG_INVALID', details: checked });}
    validation = { configVerified: true, sourceCompiled: true, runtimeQueryVerified: false };
  }
  // Stage the CSS and its last-applied tokens together; failed writes restore both.
  ensureDirectoryExists(outputPath);
  if (generatedContent !== undefined) {
    fs.writeFileSync(outputPath, applyTemplateVariables(generatedContent, variables), 'utf8');
  } else if (themeFiles) {
    require('../design-plan/files').writeFiles(themeFiles.filter(([file, content]) =>
      !fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content));
  } else if (prefixPath) {
    const content = [prefixPath, sidebarPath, sourcePath].filter(Boolean).map(file => fs.readFileSync(file, 'utf8')).join('\n');
    fs.writeFileSync(outputPath, applyTemplateVariables(content, variables), 'utf8');
  } else if (sampleKey === 'openyida-page-template/canvas-theme') {
    const { buildApplicationProvider } = require('../../yida-skills/skills/yida-canvas-custom-page/scripts/build-canvas-theme');
    fs.writeFileSync(outputPath, buildApplicationProvider(), 'utf8');
  } else if (sampleKey === 'openyida-page-template/form-open-container') {
    const sourceContent = fs.readFileSync(sourcePath, 'utf8');
    const fragment = sourceContent.match(/\/\/ @openyida-form-drawer:start\r?\n([\s\S]*?)\/\/ @openyida-form-drawer:end/);
    if (!fragment) {
      throw new CliError('抽屉模板缺少共享代码片段', { code: 'SAMPLE_FRAGMENT_MISSING' });
    }
    fs.writeFileSync(outputPath, applyTemplateVariables(fragment[1], variables), 'utf8');
  } else {
    const { assembleApplicationTheme } = require('../../yida-skills/skills/yida-canvas-custom-page/scripts/build-canvas-theme');
    const sourceContent = fs.readFileSync(sourcePath, 'utf-8');
    const outputContent = applyTemplateVariables(assembleApplicationTheme(sourceContent), variables);
    fs.writeFileSync(outputPath, outputContent, 'utf-8');
  }

  if (!json) {chalkSuccess(`模板文件已复制到：${c.cyan}${outputPath}${c.reset}`);}
  const navigationHint = isNavSample
    ? '平台导航页默认只实现业务内容，不合并第二套应用菜单；页内 Tab 仅切当前任务的分类或状态。确认独立入口或应用级自绘导航后再使用导航壳片段。'
    : '';
  const defaultHint = isNavSample
    ? '已输出所选导航组件；合并 import 后接入 items、activeKey、onSelect 和现有页面内容，样式直接消费应用 token。'
    : '请读取文件并按当前业务需求修改；发布前移除模板标记、示例数据和占位文案。';
  const sampleHint = SAMPLE_HINTS[sampleKey] || defaultHint;
  const hint = designFile
    ? '已按 design.md 应用 token；使用 --theme-file 在应用级配置主题。'
    : navigationHint + sampleHint;
  const result = { success: true, sample: sampleKey, outputPath: path.resolve(outputPath),
    outputs: (themeFiles ? themeFiles.map(([file]) => file) : [outputPath]).map(file => path.resolve(file)),
    ...(validation ? { validation, requiresBinding: ['cubeCode', 'fieldCode'] } : {}),
    ...(sampleKey === 'yida-app/fast-theme-input' ? { requiresAuthoring: true,
      inputSchema: require('../app/application-style').themeInputSchema(true) } : {}) };
  if (json) {console.log(JSON.stringify(result, null, 2));}
  else {chalkHint(hint);}
  return result;
}

module.exports = { run, applyTemplateVariables, parseOptions };
