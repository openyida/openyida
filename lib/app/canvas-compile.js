'use strict';

/**
 * canvas-compile.js - Code Canvas 页面本地编译器
 *
 * 把原始 React/JSX/TSX 源码在本地（Node）编译成 Code Canvas 运行态代码
 * （runtimeCode）+ 依赖清单（importedModules），无需调用任何线上编译服务，
 * 因此不依赖登录态、不经过风控 WAF。
 *
 * ── YidaCodeCanvas 运行方式 ──
 * 画布物料在浏览器里这样消费 runtimeCode：
 *
 *   const wrapped = `
 *     return function(iframeWindow, parentWindow){
 *       const window = iframeWindow;
 *       ${runtimeCode}
 *       return YidaComp;
 *     }`;
 *   new Function(wrapped)()(window, window);   // 取 Comp.YidaComp || Comp.default
 *
 * 由此推出 runtimeCode 必须满足：
 *   1) 是 `new Function` 能解析的纯 JS —— 不能含 JSX，也不能含 ESM import/export 语法；
 *   2) 执行结束时在作用域内留下一个 `YidaComp` 绑定；
 *   3) 第三方依赖以 `window.<别名>` 形式引用（antd→window.antd、react→window.React …），
 *      这些 UMD 依赖由画布运行时依据 importedModules 白名单按需注入。
 *
 * 因此本地编译 = Babel 把 JSX/TS 转成 JS → 把 import 改写成 window 别名引用、
 * 把 export default 改写成画布入口 `YidaComp` → UglifyJS 压缩 → 正则抽出依赖包名。
 */

const Babel = require('../core/babel');
const globals = require('globals');
const UglifyJS = require('uglify-js');
const {
  assertNoEmojiInArtifactName,
  assertNoEmojiInText,
} = require('../core/no-emoji-guard');
const { CliError, isCliError } = require('../core/cli-error');
const {
  findBareCjkJsxTextIdentifiers,
  formatBareCjkJsxTextMessage,
} = require('./jsx-text-guard');
const {
  findDirectFormOpenIssues,
  formatDirectFormOpenMessage,
} = require('./form-open-guard');
const {
  findFormDetailLinkIssues,
  formatFormDetailLinkMessage,
} = require('./form-detail-link-guard');
const { t } = require('../core/i18n');
const { assertFormDataResponse } = require('./form-data-response-guard');
const { assertInlineCssStructure } = require('./inline-css-guard');
const { assertCanvasThemeStructure } = require('./canvas-theme-guard');
const { assertCanvasIconExports } = require('./canvas-icon-guard');
const { assertCanvasNavigationStructure } = require('./canvas-navigation-guard');
const { assertCanvasNavigationPaths } = require('./canvas-path-guard');
const { findResponsiveLayoutIssues, findAnalysisSurfaceIssues } = require('./responsive-layout-guard');

/**
 * 依赖 → window 别名白名单，用于把 import 改写到运行时全局对象。
 * 只保留运行时真正用到的 windowAlias（资源 URL 由画布运行时按别名注入，
 * 本地编译不关心 CDN 地址）。默认拒绝未收录依赖；如果运行时资源表已经
 * 先于 CLI 升级，可临时设置 OPENYIDA_CANVAS_ALLOW_UNSUPPORTED_IMPORTS=1
 * 退回旧的 window["pkg"] 映射，避免白名单漂移阻断发布。
 * @type {Record<string, string>}
 */
const MODULE_ALIAS_MAP = {
  react: 'React',
  'react-dom': 'ReactDOM',
  antd: 'antd',
  ahooks: 'ahooks',
  d3: 'd3',
  '@ant-design/icons': 'icons',
  dayjs: 'dayjs',
  recharts: 'Recharts',
  echarts: 'echarts',
  'echarts-wordcloud': 'echarts-wordcloud',
  'yida-plugin-markdown': 'YidaMarkdown',
  '@radix-ui/themes': 'Radix',
  'lucide-react': 'DynamicIcon',
  'framer-motion': 'FramerMotion',
};

const MANUAL_DEPENDENCY_GLOBALS = Object.freeze({
  React: 'react',
  ReactDOM: 'react-dom',
  antd: 'antd',
  icons: '@ant-design/icons',
  ahooks: 'ahooks',
  d3: 'd3',
  dayjs: 'dayjs',
  Recharts: 'recharts',
  Radix: '@radix-ui/themes',
  DynamicIcon: 'lucide-react',
  LucideReact: 'lucide-react',
  FramerMotion: 'framer-motion',
  YidaMarkdown: 'yida-plugin-markdown',
});

const DEPENDENCY_RUNTIME_ALIASES = Object.freeze(Object.assign(
  {},
  // Previously saved ECharts sources may manage these two globals themselves.
  Object.fromEntries(Object.entries(MODULE_ALIAS_MAP)
    .filter(([packageName]) => packageName !== 'echarts' && packageName !== 'echarts-wordcloud')
    .map(([packageName, alias]) => [alias, packageName])),
  { LucideReact: 'lucide-react' }
));

const BARE_DEPENDENCY_GLOBALS = Object.freeze({
  antd: {
    packageName: 'antd',
    importExample: "import { Button, Drawer, ConfigProvider } from 'antd';",
  },
  icons: {
    packageName: '@ant-design/icons',
    importExample: "import { SearchOutlined, PlusOutlined } from '@ant-design/icons';",
  },
  lucideReact: {
    packageName: 'lucide-react',
    importExample: "import { Search, Plus, RefreshCw } from 'lucide-react';",
  },
  LucideReact: {
    packageName: 'lucide-react',
    importExample: "import { Search, Plus, RefreshCw } from 'lucide-react';",
  },
  DynamicIcon: {
    packageName: 'lucide-react',
    importExample: "import { DynamicIcon, Search } from 'lucide-react';",
  },
  ahooks: {
    packageName: 'ahooks',
    importExample: "import { useMemoizedFn } from 'ahooks';",
  },
  dayjs: {
    packageName: 'dayjs',
    importExample: "import dayjs from 'dayjs';",
  },
  Recharts: {
    packageName: 'recharts',
    importExample: "import { LineChart, Line } from 'recharts';",
  },
  FramerMotion: {
    packageName: 'framer-motion',
    importExample: "import { motion } from 'framer-motion';",
  },
  Radix: {
    packageName: '@radix-ui/themes',
    importExample: "import { Button } from '@radix-ui/themes';",
  },
  YidaMarkdown: {
    packageName: 'yida-plugin-markdown',
    importExample: "import Markdown from 'yida-plugin-markdown';",
  },
});

// 以标准 ECMAScript + Browser 环境定义为完整白名单；Canvas 装配器额外
// 注入 iframeWindow / parentWindow。Node 专属全局不属于页面运行时，不能放行。
const CANVAS_RUNTIME_GLOBAL_IDENTIFIERS = new Set([
  ...Object.keys(globals.builtin),
  ...Object.keys(globals.browser),
  // globals follows its package release cadence; keep modern standards that
  // are already available in supported browsers explicit until that list catches up.
  'URLPattern',
  'navigation',
  'cookieStore',
  'scheduler',
  'Temporal',
  'iframeWindow',
  'parentWindow',
]);

const LUCIDE_REACT_PACKAGE = 'lucide-react';
const LUCIDE_DYNAMIC_ICON_ALIAS = 'DynamicIcon';
const LUCIDE_MODULE_ALIAS = 'LucideReact';

const IMPORT_PATTERN = /import\s+(?:[\w*\s{},]+\s+from\s+)?['"]([^'"]+)['"]/g;
const IMPORT_SIDE_EFFECT_PATTERN = /import\s+['"]([^'"]+)['"]/g;
const REQUIRE_PATTERN = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
const DYNAMIC_IMPORT_PATTERN = /import\(\s*['"]([^'"]+)['"]\s*\)/g;

function isTruthy(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').trim().toLowerCase());
}

function shouldAllowUnsupportedBareImports(options = {}, env = process.env) {
  return options.allowUnsupportedBareImports === true ||
    isTruthy(env.OPENYIDA_CANVAS_ALLOW_UNSUPPORTED_IMPORTS);
}

function packageTempName(pkg) {
  return String(pkg || 'module').replace(/[^A-Za-z0-9_$]+/g, '_') || 'module';
}

function packageBaseName(pkg) {
  const segments = String(pkg || '').split('/');
  return pkg.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
}

function stripJsComments(code) {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function assertNoManualDependencyGlobals(source, options = {}) {
  const stripped = stripJsComments(source);
  const globals = Object.keys(MANUAL_DEPENDENCY_GLOBALS);
  const pattern = new RegExp(`\\bwindow\\.(${globals.join('|')})\\b`);
  const match = pattern.exec(stripped);
  if (!match) {
    return;
  }
  const globalName = match[1];
  const pkg = MANUAL_DEPENDENCY_GLOBALS[globalName];
  throw new CliError(
    `Code Canvas 源码不能直接读取 window.${globalName}。请使用标准 import 从 "${pkg}" 引入，`
    + '让编译器把依赖写入 importedModules；否则运行时不会加载该资源，页面会出现 window 依赖 undefined。',
    {
      code: 'OPENYIDA_CANVAS_MANUAL_DEPENDENCY_GLOBAL',
      details: {
        stage: 'canvas_compile',
        sourcePath: options.sourcePath,
        globalName,
        packageName: pkg,
      },
    }
  );
}

function findSelfReferentialDependencyBindingIssues(source) {
  const issues = [];
  const dependencyNames = new Set(Object.keys(MANUAL_DEPENDENCY_GLOBALS));

  const guardPlugin = () => ({
    name: 'yida-self-referential-dependency-binding-guard',
    visitor: {
      VariableDeclarator(path) {
        if (!path.get('id').isIdentifier() || !path.node.init) {
          return;
        }
        const name = path.node.id.name;
        if (!dependencyNames.has(name)) {
          return;
        }
        const binding = path.scope.getBinding(name);
        let selfReference = null;
        const initPath = path.get('init');
        if (
          initPath.isIdentifier({ name })
          && initPath.scope.getBinding(name) === binding
        ) {
          selfReference = initPath.node;
        }
        initPath.traverse({
          ReferencedIdentifier(referencePath) {
            if (
              !selfReference
              && referencePath.node.name === name
              && referencePath.scope.getBinding(name) === binding
            ) {
              selfReference = referencePath.node;
            }
          },
        });
        if (selfReference) {
          issues.push({
            name,
            packageName: MANUAL_DEPENDENCY_GLOBALS[name],
            line: selfReference.loc && selfReference.loc.start ? selfReference.loc.start.line : 0,
            column: selfReference.loc && selfReference.loc.start ? selfReference.loc.start.column : 0,
          });
        }
      },
    },
  });

  Babel.transform(source, {
    filename: 'canvas.tsx',
    presets: [
      [Babel.presets.typescript, { allExtensions: true, isTSX: true, allowDeclareFields: true }],
      [Babel.presets.react, { runtime: 'classic' }],
    ],
    plugins: [guardPlugin],
    sourceType: 'module',
    compact: false,
    babelrc: false,
    configFile: false,
  });
  return issues;
}

function assertNoSelfReferentialDependencyBindings(source, options = {}) {
  const issues = findSelfReferentialDependencyBindingIssues(source);
  if (issues.length === 0) {
    return;
  }
  const firstIssue = issues[0];
  throw new CliError(
    `Code Canvas 依赖绑定 ${firstIssue.name} 不能引用自身。请从 "${firstIssue.packageName}" 使用标准 import 引入。`,
    {
      code: 'OPENYIDA_CANVAS_SELF_REFERENTIAL_DEPENDENCY_BINDING',
      details: {
        stage: 'canvas_compile',
        sourcePath: options.sourcePath || '',
        line: firstIssue.line,
        column: firstIssue.column,
        globalName: firstIssue.name,
        packageName: firstIssue.packageName,
      },
    }
  );
}

function findDependencyManifestIssues(runtimeCode, importedModules) {
  const importedBaseNames = new Set((importedModules || []).map(packageBaseName));
  const observedAliases = new Set();
  const guardPlugin = ({ types: types }) => ({
    name: 'yida-runtime-dependency-manifest-guard',
    visitor: {
      MemberExpression(path) {
        const node = path.node;
        if (!types.isIdentifier(node.object, { name: 'window' })) {
          return;
        }
        const alias = node.computed && types.isStringLiteral(node.property)
          ? node.property.value
          : (!node.computed && types.isIdentifier(node.property) ? node.property.name : '');
        if (DEPENDENCY_RUNTIME_ALIASES[alias]) {
          observedAliases.add(alias);
        }
      },
    },
  });
  Babel.transform(runtimeCode, {
    filename: 'canvas-runtime.js',
    plugins: [guardPlugin],
    sourceType: 'script',
    compact: false,
    babelrc: false,
    configFile: false,
  });
  return Array.from(observedAliases)
    .filter(alias => !importedBaseNames.has(packageBaseName(DEPENDENCY_RUNTIME_ALIASES[alias])))
    .map(alias => ({ alias, packageName: DEPENDENCY_RUNTIME_ALIASES[alias] }));
}

function assertDependencyManifestConsistent(runtimeCode, importedModules, options = {}) {
  const issues = findDependencyManifestIssues(runtimeCode, importedModules);
  if (issues.length === 0) {
    return;
  }
  throw new CliError(
    `Code Canvas 运行时代码依赖 ${issues[0].alias}，但 importedModules 缺少 "${issues[0].packageName}"。`,
    {
      code: 'OPENYIDA_CANVAS_DEPENDENCY_MANIFEST_MISMATCH',
      details: {
        stage: 'canvas_compile',
        sourcePath: options.sourcePath || '',
        issues,
      },
    }
  );
}

function findBareDependencyGlobalIssues(source) {
  const issues = [];
  const names = new Set(Object.keys(BARE_DEPENDENCY_GLOBALS));

  const guardPlugin = ({ types: t }) => ({
    name: 'yida-bare-dependency-global-guard',
    visitor: {
      ReferencedIdentifier(path) {
        const name = path.node.name;
        if (!names.has(name)) {
          return;
        }
        if (path.scope.hasBinding(name)) {
          return;
        }
        if (
          path.parentPath &&
          path.parentPath.isMemberExpression() &&
          path.parent.object === path.node &&
          t.isIdentifier(path.parent.property, { name: 'then' })
        ) {
          return;
        }
        const config = BARE_DEPENDENCY_GLOBALS[name];
        issues.push({
          name,
          packageName: config.packageName,
          importExample: config.importExample,
          line: path.node.loc && path.node.loc.start ? path.node.loc.start.line : 0,
          column: path.node.loc && path.node.loc.start ? path.node.loc.start.column : 0,
        });
      },
    },
  });

  Babel.transform(source, {
    filename: 'canvas.tsx',
    presets: [
      [Babel.presets.typescript, { allExtensions: true, isTSX: true, allowDeclareFields: true }],
      [Babel.presets.react, { runtime: 'classic' }],
    ],
    plugins: [guardPlugin],
    sourceType: 'module',
    compact: false,
    babelrc: false,
    configFile: false,
  });

  return issues;
}

function formatBareDependencyGlobalMessage(issue) {
  return `Code Canvas 源码不能直接使用未声明的依赖全局变量 ${issue.name}。`
    + `请改用标准 import 从 "${issue.packageName}" 引入，例如：${issue.importExample} `
    + '编译器会自动写入 importedModules 并映射到正确运行时资源；否则线上会出现 '
    + `${issue.name} is not defined。`;
}

function assertNoBareDependencyGlobals(source, options = {}) {
  const issues = findBareDependencyGlobalIssues(source);
  if (issues.length === 0) {
    return;
  }
  const firstIssue = issues[0];
  throw new CliError(formatBareDependencyGlobalMessage(firstIssue), {
    code: 'OPENYIDA_CANVAS_BARE_DEPENDENCY_GLOBAL',
    details: {
      stage: 'canvas_compile',
      sourcePath: options.sourcePath || '',
      line: firstIssue.line,
      column: firstIssue.column,
      globalName: firstIssue.name,
      packageName: firstIssue.packageName,
    },
  });
}

function findUnboundIdentifierIssues(source, options = {}) {
  const issuesByName = new Map();
  const allowedIdentifiers = new Set(CANVAS_RUNTIME_GLOBAL_IDENTIFIERS);
  (options.implicitIdentifiers || []).forEach((name) => allowedIdentifiers.add(name));

  const guardPlugin = () => ({
    name: 'yida-canvas-unbound-identifier-guard',
    visitor: {
      ReferencedIdentifier(path) {
        const name = path.node.name;
        if (allowedIdentifiers.has(name) || path.scope.hasBinding(name) || issuesByName.has(name)) {
          return;
        }
        issuesByName.set(name, {
          name,
          line: path.node.loc && path.node.loc.start ? path.node.loc.start.line : 0,
          column: path.node.loc && path.node.loc.start ? path.node.loc.start.column : 0,
        });
      },
    },
  });

  Babel.transform(source, {
    filename: 'canvas.tsx',
    presets: [
      [Babel.presets.typescript, { allExtensions: true, isTSX: true, allowDeclareFields: true }],
      [Babel.presets.react, { runtime: 'classic' }],
    ],
    plugins: [guardPlugin],
    sourceType: 'module',
    compact: false,
    babelrc: false,
    configFile: false,
  });

  return Array.from(issuesByName.values());
}

function formatUnboundIdentifierMessage(issues) {
  const summary = issues
    .map(issue => `${issue.name} (${issue.line}:${issue.column + 1})`)
    .join(', ');
  return t('publish.canvas_unbound_identifiers', summary);
}

function assertNoUnboundIdentifiers(source, options = {}) {
  const issues = findUnboundIdentifierIssues(source, options);
  if (issues.length === 0) {
    return;
  }
  throw new CliError(formatUnboundIdentifierMessage(issues), {
    code: 'OPENYIDA_CANVAS_UNBOUND_IDENTIFIER',
    details: {
      stage: 'canvas_compile',
      sourcePath: options.sourcePath || '',
      issues,
    },
  });
}

function findUnavailableCanvasInstanceApiIssues(source) {
  const issues = [];
  const seen = new Set();

  function addIssue(path, api) {
    if (seen.has(api)) {
      return;
    }
    seen.add(api);
    issues.push({
      api,
      line: path.node.loc && path.node.loc.start ? path.node.loc.start.line : 0,
      column: path.node.loc && path.node.loc.start ? path.node.loc.start.column : 0,
    });
  }

  const guardPlugin = ({ types: types }) => ({
    name: 'yida-canvas-instance-api-guard',
    visitor: {
      'MemberExpression|OptionalMemberExpression'(path) {
        const object = path.node.object;
        const property = path.node.property;
        const propertyName = path.node.computed && types.isStringLiteral(property)
          ? property.value
          : (!path.node.computed && types.isIdentifier(property) ? property.name : '');

        if (types.isMemberExpression(object) || types.isOptionalMemberExpression(object)) {
          const owner = object.object;
          const ownerProperty = object.property;
          const ownerPropertyName = object.computed && types.isStringLiteral(ownerProperty)
            ? ownerProperty.value
            : (!object.computed && types.isIdentifier(ownerProperty) ? ownerProperty.name : '');
          if (
            types.isIdentifier(owner, { name: 'props' }) &&
            ownerPropertyName === 'utils' &&
            propertyName === 'getDataList'
          ) {
            addIssue(path, 'props.utils.getDataList');
            return;
          }
          if (
            types.isThisExpression(owner) &&
            ownerPropertyName === 'utils' &&
            propertyName === 'yida'
          ) {
            addIssue(path, 'this.utils.yida');
            return;
          }
        }
        if (!types.isThisExpression(object)) {
          return;
        }
        if (propertyName === 'dataSourceMap') {
          addIssue(path, 'this.dataSourceMap');
        } else if (propertyName === '$') {
          addIssue(path, 'this.$');
        }
      },
    },
  });

  Babel.transform(source, {
    filename: 'canvas.tsx',
    presets: [
      [Babel.presets.typescript, { allExtensions: true, isTSX: true, allowDeclareFields: true }],
      [Babel.presets.react, { runtime: 'classic' }],
    ],
    plugins: [guardPlugin],
    sourceType: 'module',
    compact: false,
    babelrc: false,
    configFile: false,
  });

  return issues;
}

function assertNoUnavailableCanvasInstanceApis(source, options = {}) {
  const issues = findUnavailableCanvasInstanceApiIssues(source);
  if (issues.length === 0) {
    return;
  }
  const summary = issues.map(issue => issue.api).join(', ');
  throw new CliError(t('publish.canvas_instance_api_unavailable', summary), {
    code: 'OPENYIDA_CANVAS_INSTANCE_API_UNAVAILABLE',
    details: {
      stage: 'canvas_compile',
      sourcePath: options.sourcePath || '',
      issues,
    },
  });
}

/**
 * 从源码里正则抽取裸包名（过滤相对/绝对路径），去重排序。
 * 对齐画布运行时的依赖抽取行为。
 * @param {string} code
 * @returns {string[]}
 */
function extractImportedModules(code) {
  const modules = new Set();
  const source = stripJsComments(code);
  const patterns = [IMPORT_PATTERN, IMPORT_SIDE_EFFECT_PATTERN, REQUIRE_PATTERN, DYNAMIC_IMPORT_PATTERN];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const name = match[1];
      if (name && !name.startsWith('.') && !name.startsWith('/')) {
        modules.add(name);
      }
    }
  }
  return Array.from(modules).sort();
}

/**
 * 把包名（可能是子路径，如 `antd/es/button` 或 `@scope/pkg/sub`）解析到根包，
 * 再查白名单拿 windowAlias。命中返回别名，未命中返回 null。
 * @param {string} pkg
 * @returns {string|null}
 */
function resolveWindowAlias(pkg) {
  if (MODULE_ALIAS_MAP[pkg]) {
    return MODULE_ALIAS_MAP[pkg];
  }
  const base = packageBaseName(pkg);
  return MODULE_ALIAS_MAP[base] || null;
}

function isLucideReactPackage(pkg) {
  return packageBaseName(pkg) === LUCIDE_REACT_PACKAGE;
}

/**
 * Babel 插件：把 ESM import/export 改写成画布运行时约定。
 *   import X from 'react'            → var _r = window.React; var X = _r && _r.__esModule ? _r.default : _r;
 *   import { Button } from 'antd'    → var _a = window.antd; var { Button } = _a;
 *   import * as d3 from 'd3'         → var d3 = window.d3;
 *   import 'some.css'                → （删除；副作用依赖由运行时按 importedModules 注入）
 *   export default App              → var YidaComp = App;
 *   export const x = ...            → const x = ...（去掉 export 关键字）
 * @param {{ types: import('@babel/types') }} babel
 */
function esmToWindowPlugin({ types: t }, options = {}) {
  const allowUnsupportedBareImports = options.allowUnsupportedBareImports === true;

  function moduleExpr(pkg, alias) {
    if (alias) {
      return t.memberExpression(t.identifier('window'), t.identifier(alias));
    }
    return t.memberExpression(t.identifier('window'), t.stringLiteral(pkg), true);
  }

  function buildLucideImportDeclarations(path, specifiers) {
    const decls = [];
    let dynamicIconTmp = null;
    let lucideReactTmp = null;

    function ensureDynamicIconTmp() {
      if (!dynamicIconTmp) {
        dynamicIconTmp = path.scope.generateUidIdentifier(LUCIDE_DYNAMIC_ICON_ALIAS);
        decls.push(t.variableDeclarator(
          t.cloneNode(dynamicIconTmp),
          moduleExpr(LUCIDE_REACT_PACKAGE, LUCIDE_DYNAMIC_ICON_ALIAS)
        ));
      }
      return dynamicIconTmp;
    }

    function ensureLucideReactTmp() {
      if (!lucideReactTmp) {
        lucideReactTmp = path.scope.generateUidIdentifier(LUCIDE_MODULE_ALIAS);
        decls.push(t.variableDeclarator(
          t.cloneNode(lucideReactTmp),
          moduleExpr(LUCIDE_REACT_PACKAGE, LUCIDE_MODULE_ALIAS)
        ));
      }
      return lucideReactTmp;
    }

    const namedIconProps = [];
    for (const spec of specifiers) {
      if (t.isImportDefaultSpecifier(spec)) {
        decls.push(t.variableDeclarator(
          t.identifier(spec.local.name),
          t.cloneNode(ensureDynamicIconTmp())
        ));
      } else if (t.isImportNamespaceSpecifier(spec)) {
        decls.push(t.variableDeclarator(
          t.identifier(spec.local.name),
          t.cloneNode(ensureLucideReactTmp())
        ));
      } else if (t.isImportSpecifier(spec)) {
        const importedName = t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value;
        const localName = spec.local.name;
        if (importedName === LUCIDE_DYNAMIC_ICON_ALIAS) {
          decls.push(t.variableDeclarator(
            t.identifier(localName),
            t.cloneNode(ensureDynamicIconTmp())
          ));
        } else {
          namedIconProps.push(
            t.objectProperty(
              t.identifier(importedName),
              t.identifier(localName),
              false,
              importedName === localName
            )
          );
        }
      }
    }

    if (namedIconProps.length) {
      decls.push(t.variableDeclarator(
        t.objectPattern(namedIconProps),
        t.cloneNode(ensureLucideReactTmp())
      ));
    }

    return t.variableDeclaration('var', decls);
  }

  function buildUnsupportedBareImportError(path, pkg) {
    return path.buildCodeFrameError(
      `Code Canvas 不支持从裸包 "${pkg}" 导入绑定。`
      + '只允许 MODULE_ALIAS_MAP 白名单依赖；'
      + '宜搭平台运行态全局对象请显式使用 window.* 访问'
      + '（例如 window.Deep、window.DeepYida、window.YidaNativeComponents），不要从包中 import。'
      + '若已确认宜搭物料运行态已注入该包且 CLI 白名单滞后，可临时设置 '
      + 'OPENYIDA_CANVAS_ALLOW_UNSUPPORTED_IMPORTS=1 退回 legacy window["pkg"] 映射。'
    );
  }

  function hasProgramBinding(path, name) {
    const program = path.findParent((parentPath) => parentPath.isProgram());
    return Boolean(program && program.scope.hasBinding(name));
  }

  function isExistingYidaCompDefault(path, decl) {
    return t.isIdentifier(decl, { name: 'YidaComp' }) && hasProgramBinding(path, 'YidaComp');
  }

  return {
    name: 'yida-esm-to-window',
    visitor: {
      ImportDeclaration(path) {
        const pkg = path.node.source.value;
        const specifiers = path.node.specifiers || [];

        // 相对/绝对路径导入：画布沙箱内无法解析，直接丢弃。
        if (pkg.startsWith('.') || pkg.startsWith('/')) {
          path.remove();
          return;
        }
        // 纯副作用导入（无 specifier）：依赖由运行时注入，删除语句本身。
        if (specifiers.length === 0) {
          path.remove();
          return;
        }
        const alias = resolveWindowAlias(pkg);
        if (!alias && !allowUnsupportedBareImports) {
          throw buildUnsupportedBareImportError(path, pkg);
        }

        if (isLucideReactPackage(pkg)) {
          path.replaceWith(buildLucideImportDeclarations(path, specifiers));
          return;
        }

        const decls = [];
        const tmp = path.scope.generateUidIdentifier(alias || packageTempName(pkg));
        decls.push(t.variableDeclarator(t.cloneNode(tmp), moduleExpr(pkg, alias)));

        const namedProps = [];
        for (const spec of specifiers) {
          if (t.isImportDefaultSpecifier(spec)) {
            // interop：有 __esModule 取 .default，否则取模块本身。
            const init = t.conditionalExpression(
              t.logicalExpression(
                '&&',
                t.cloneNode(tmp),
                t.memberExpression(t.cloneNode(tmp), t.identifier('__esModule'))
              ),
              t.memberExpression(t.cloneNode(tmp), t.identifier('default')),
              t.cloneNode(tmp)
            );
            decls.push(t.variableDeclarator(t.identifier(spec.local.name), init));
          } else if (t.isImportNamespaceSpecifier(spec)) {
            decls.push(t.variableDeclarator(t.identifier(spec.local.name), t.cloneNode(tmp)));
          } else if (t.isImportSpecifier(spec)) {
            const importedName = t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value;
            const localName = spec.local.name;
            namedProps.push(
              t.objectProperty(
                t.identifier(importedName),
                t.identifier(localName),
                false,
                importedName === localName
              )
            );
          }
        }
        if (namedProps.length) {
          decls.push(t.variableDeclarator(t.objectPattern(namedProps), t.cloneNode(tmp)));
        }
        path.replaceWith(t.variableDeclaration('var', decls));
      },

      ExportDefaultDeclaration(path) {
        const decl = path.node.declaration;
        if (t.isFunctionDeclaration(decl) || t.isClassDeclaration(decl)) {
          if (decl.id) {
            if (decl.id.name === 'YidaComp') {
              path.replaceWith(decl);
              return;
            }
            // 具名声明：保留声明本体，再补 `var YidaComp = <name>;`
            const idName = decl.id.name;
            path.replaceWithMultiple([
              decl,
              t.variableDeclaration('var', [
                t.variableDeclarator(t.identifier('YidaComp'), t.identifier(idName)),
              ]),
            ]);
            return;
          }
          const expr = t.isFunctionDeclaration(decl)
            ? t.functionExpression(null, decl.params, decl.body, decl.generator, decl.async)
            : t.classExpression(null, decl.superClass, decl.body, decl.decorators || []);
          path.replaceWith(
            t.variableDeclaration('var', [t.variableDeclarator(t.identifier('YidaComp'), expr)])
          );
          return;
        }
        if (isExistingYidaCompDefault(path, decl)) {
          path.remove();
          return;
        }
        // export default <表达式>
        path.replaceWith(
          t.variableDeclaration('var', [t.variableDeclarator(t.identifier('YidaComp'), decl)])
        );
      },

      ExportNamedDeclaration(path) {
        if (path.node.declaration) {
          // export const/function/class ... → 去掉 export 关键字保留声明。
          path.replaceWith(path.node.declaration);
        } else {
          // export { a, b } / re-export：画布不需要，删除。
          path.remove();
        }
      },

      ExportAllDeclaration(path) {
        path.remove();
      },
    },
  };
}

function buildCanvasRuntimeWrapper(runtimeCode) {
  return (
    'return function(iframeWindow, parentWindow){ const window = iframeWindow; '
    + runtimeCode
    + ' return YidaComp; }'
  );
}

function assertCanvasRuntimeParseable(runtimeCode, options = {}) {
  try {
    // 只编译 wrapper，不执行 factory 或用户组件，避免触发源码里的运行期副作用。
    // eslint-disable-next-line no-new-func
    new Function(buildCanvasRuntimeWrapper(runtimeCode));
  } catch (error) {
    const detail = error && error.message ? error.message : String(error);
    const sourceLabel = options.sourcePath ? ` (${options.sourcePath})` : '';
    const compileError = new Error(
      `Code Canvas runtimeCode 无法通过画布运行时装配校验${sourceLabel}: ${detail}`
      + '。请检查默认导出、YidaComp 入口或 window 等运行时保留变量是否重复声明。'
    );
    compileError.code = 'OPENYIDA_CANVAS_RUNTIME_PARSE_FAILED';
    compileError.cause = error;
    throw compileError;
  }
}

/**
 * 压缩画布运行态代码，并显式保留装配器读取的 YidaComp 入口名。
 */
function minifyCanvasRuntime(runtimeCode, options = {}) {
  let result;
  try {
    result = UglifyJS.minify(runtimeCode, {
      compress: true,
      mangle: {
        reserved: ['YidaComp'],
      },
    });
  } catch (error) {
    result = { error };
  }
  if (!result || result.error || typeof result.code !== 'string' || !result.code) {
    const detail = result && result.error && result.error.message
      ? result.error.message
      : '压缩结果为空';
    throw new CliError(`Code Canvas runtimeCode 压缩失败: ${detail}`, {
      code: 'OPENYIDA_CANVAS_MINIFY_FAILED',
      details: {
        stage: 'canvas_minify',
        sourcePath: options.sourcePath || '',
      },
    });
  }
  return result.code;
}

/**
 * 本地编译 Code Canvas 源码。
 * @param {string} source 原始 React/JSX/TSX 源码
 * @returns {{ runtimeCode: string, importedModules: string }}
 */
function compileCanvasLocal(source, options = {}) {
  if (options.sourcePath) {
    assertNoEmojiInArtifactName(options.sourcePath, {
      code: 'OPENYIDA_PAGE_FILENAME_EMOJI_FORBIDDEN',
    });
  }
  assertNoEmojiInText(source, {
    artifact: options.sourcePath || 'Code Canvas source',
    code: 'OPENYIDA_CANVAS_SOURCE_EMOJI_FORBIDDEN',
  });
  const jsxTextIssues = findBareCjkJsxTextIdentifiers(source);
  if (jsxTextIssues.length > 0) {
    const firstIssue = jsxTextIssues[0];
    throw new CliError(formatBareCjkJsxTextMessage(firstIssue.name), {
      code: 'OPENYIDA_CANVAS_JSX_TEXT_IDENTIFIER',
      details: {
        stage: 'canvas_compile',
        sourcePath: options.sourcePath || '',
        line: firstIssue.line,
        identifier: firstIssue.name,
      },
    });
  }
  const formDetailLinkIssues = findFormDetailLinkIssues(source);
  if (formDetailLinkIssues.length > 0) {
    const firstIssue = formDetailLinkIssues[0];
    throw new CliError(formatFormDetailLinkMessage(firstIssue), {
      code: 'OPENYIDA_CANVAS_FORM_DETAIL_LINK_INVALID',
      details: {
        stage: 'canvas_compile',
        sourcePath: options.sourcePath || '',
        line: firstIssue.line,
        issueType: firstIssue.type,
      },
    });
  }
  const directFormOpenIssues = findDirectFormOpenIssues(source);
  if (directFormOpenIssues.length > 0) {
    const firstIssue = directFormOpenIssues[0];
    throw new CliError(formatDirectFormOpenMessage(), {
      code: 'OPENYIDA_CANVAS_FORM_OPEN_CONTAINER_REQUIRED',
      details: {
        stage: 'canvas_compile',
        sourcePath: options.sourcePath || '',
        line: firstIssue.line,
        callee: firstIssue.callee,
      },
    });
  }
  assertFormDataResponse(source, options);
  assertNoUnavailableCanvasInstanceApis(source, options);
  assertNoSelfReferentialDependencyBindings(source, options);
  assertNoBareDependencyGlobals(source, options);
  assertNoManualDependencyGlobals(source, options);
  assertCanvasIconExports(source, options);
  assertCanvasNavigationStructure(source, options);
  assertCanvasNavigationPaths(source, options);
  assertInlineCssStructure(source, options);
  const warnings = [];
  [...findResponsiveLayoutIssues(source), ...findAnalysisSurfaceIssues(source)].forEach((issue) => {
    warnings.push({
      line: issue.line,
      rule: issue.rule,
      message: t(issue.messageKey, ...(issue.params || [])),
    });
  });
  assertCanvasThemeStructure(source, { ...options, onThemeWarning(message, details) {
    warnings.push({ ...details, message });
    if (options.onThemeWarning) { options.onThemeWarning(message, details); }
    else { require('../core/chalk').warn(message); }
  } });

  const importedModules = extractImportedModules(source);

  // 第一步：剥类型 + 转 JSX（classic runtime，产出 React.createElement，
  // 引用外部标识符 React；不注入 jsx-runtime import，避免再引入 ESM）。
  const stage1 = Babel.transform(source, {
    filename: 'canvas.tsx',
    presets: [
      [Babel.presets.typescript, { allExtensions: true, isTSX: true, allowDeclareFields: true }],
      [Babel.presets.react, { runtime: 'classic' }],
    ],
    sourceType: 'module',
    ast: options.reportAnalysis === true,
    compact: false,
    babelrc: false,
    configFile: false,
  });

  if (options.reportAnalysis && !stage1.ast.program.body.some(({ type, specifiers = [] }) => (
    type === 'ExportDefaultDeclaration'
    || (type === 'ExportNamedDeclaration'
      && specifiers.some(({ exported }) => exported?.name === 'default' || exported?.value === 'default'))
  ))) {
    throw new CliError('报表卡片需要使用 export default 导出 React 组件', { code: 'REPORT_ANALYSIS_CONFIG_INVALID' });
  }

  let intermediate = stage1.code || '';

  // classic JSX 需要作用域内存在 React；若源码没显式 import react，补一行
  // `import React from 'react'`，交给下一步统一改写为 window.React，并确保
  // 'react' 进入依赖清单（运行时据此注入 React UMD）。
  const usesJsxRuntime = /\bReact\.createElement\b|\bReact\.Fragment\b/.test(intermediate);
  const hasReactBinding = /\b(var|let|const)\s+React\b/.test(intermediate) || /\bimport\s+React\b/.test(intermediate);
  assertNoUnboundIdentifiers(source, {
    sourcePath: options.sourcePath,
    implicitIdentifiers: usesJsxRuntime ? ['React'] : [],
  });
  if (usesJsxRuntime && !hasReactBinding) {
    intermediate = "import React from 'react';\n" + intermediate;
    if (!importedModules.includes('react')) {
      importedModules.push('react');
      importedModules.sort();
    }
  }

  // 报表提供包名映射，其余 Canvas 宿主沿用 window 别名。
  const stage2 = Babel.transform(intermediate, {
    filename: 'canvas.js',
    plugins: options.reportAnalysis
      ? [require('@babel/plugin-transform-modules-commonjs').default]
      : [[esmToWindowPlugin, { allowUnsupportedBareImports: shouldAllowUnsupportedBareImports(options) }]],
    sourceType: 'module',
    compact: false,
    babelrc: false,
    configFile: false,
  });

  const unminifiedRuntimeCode = stage2.code || '';
  assertNoEmojiInText(unminifiedRuntimeCode, {
    artifact: options.sourcePath ? options.sourcePath + ' runtime' : 'Code Canvas runtime',
    code: 'OPENYIDA_CANVAS_SOURCE_EMOJI_FORBIDDEN',
  });
  const runtimeCode = minifyCanvasRuntime(unminifiedRuntimeCode, options);
  assertCanvasRuntimeParseable(runtimeCode, options);
  assertDependencyManifestConsistent(runtimeCode, importedModules, options);
  return {
    runtimeCode,
    importedModules: JSON.stringify(importedModules),
    warnings,
  };
}

/**
 * 兼容既有调用方传入 options 的异步入口。
 * 本地编译不需要 endpoint，options 保留但忽略。
 * @param {string} source
 * @param {object} [options] 兼容占位，未使用
 * @returns {Promise<{ runtimeCode: string, importedModules: string }>}
 */
function compileCanvas(source, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof source !== 'string' || source.trim() === '') {
      reject(new CliError('canvas 编译源码为空', {
        code: 'OPENYIDA_CANVAS_COMPILE_EMPTY_SOURCE',
        details: {
          stage: 'canvas_compile',
          sourcePath: options.sourcePath,
        },
      }));
      return;
    }
    try {
      resolve(compileCanvasLocal(source, options));
    } catch (compileError) {
      reject(normalizeCanvasCompileError(compileError, options));
    }
  });
}

function normalizeCanvasCompileError(compileError, options = {}) {
  if (isCliError(compileError)) {
    return compileError;
  }
  const detail = compileError && compileError.message ? compileError.message : String(compileError);
  if (
    compileError &&
    /^OPENYIDA_/.test(String(compileError.code || '')) &&
    compileError.details !== undefined
  ) {
    return new CliError(`Code Canvas 本地编译失败: ${detail}`, {
      code: compileError.code,
      details: compileError.details,
    });
  }
  return new CliError(`Code Canvas 本地编译失败: ${detail}`, {
    code: 'OPENYIDA_CANVAS_COMPILE_FAILED',
    details: {
      stage: 'canvas_compile',
      sourcePath: options.sourcePath,
      causeCode: compileError && compileError.code,
      causeName: compileError && compileError.name,
      loc: compileError && compileError.loc,
    },
  });
}

module.exports = {
  compileCanvas,
  compileCanvasLocal,
  normalizeCanvasCompileError,
  extractImportedModules,
  resolveWindowAlias,
  shouldAllowUnsupportedBareImports,
  assertCanvasRuntimeParseable,
  minifyCanvasRuntime,
  findBareDependencyGlobalIssues,
  findSelfReferentialDependencyBindingIssues,
  findDependencyManifestIssues,
  assertDependencyManifestConsistent,
  MODULE_ALIAS_MAP,
};
