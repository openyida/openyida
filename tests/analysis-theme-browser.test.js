'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const readThemeChecks = require('./helpers/theme-browser');
const { compileCanvasLocal } = require('../lib/app/canvas-compile');

// Exercise real CSS resolution without adding a browser dependency to the CLI.
// CI may supply OPENYIDA_BROWSER_BIN; absence is reported as skipped.
const browser = process.env.OPENYIDA_BROWSER_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
].find(file => fs.existsSync(file));
const browserTest = browser ? test : test.skip;
const definitions = [
  { name: 'metric', file: 'yida-custom-chart-comp/analysis-metric.canvas.jsx', selector: '.oy-metric', accent: '--mc-accent' },
  { name: 'chart', file: 'yida-custom-chart-comp/analysis-chart.canvas.jsx', selector: '.oy-chart', accent: '--ch-accent' },
  { name: 'explorer', file: 'openyida-scaffold/analysis-card-explorer.canvas.jsx', selector: '.oy-explorer', accent: '--accent' },
];

function fixture(definition, props) {
  // Use the compiled template's root, styles and inline overrides. Query/chart
  // hooks are stubbed: this test verifies CSS, not React lifecycle or platform APIs.
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useMemo: fn => fn(), useEffect() {}, useRef: () => ({ current: null }),
  };
  const source = fs.readFileSync(path.join(__dirname, '../lib/samples', definition.file), 'utf8');
  const { runtimeCode } = compileCanvasLocal(source);
  const Component = new Function('window', runtimeCode + ';return YidaComp;')({
    React, antd: {}, Recharts: new Proxy({}, { get: () => () => null }),
  });
  let root = Component({ value: 12, embedded: false, ...props });
  while (typeof root.type === 'function') { root = root.type(root.props); }
  const styles = node => Array.isArray(node) ? node.flatMap(styles)
    : !node || typeof node !== 'object' ? []
      : node.type === 'style' ? node.children : styles(node.children);
  return { ...definition, className: root.props.className, style: root.props.style || {}, css: styles(root).join('\n') };
}

/* global document, getComputedStyle */
function inspectThemes(fixtures) {
  const theme = {
    '--pod-card-bg-color': '#382539', '--pod-page-bg-color': '#211823',
    '--color-brand1-6': '#edb154', '--color-text1-4': '#f4e9f6',
    '--color-text1-3': '#ccb8ce', '--pod-card-border-radius': '17px',
  };
  const results = [];
  const check = (name, fn) => {
    try { fn(); results.push({ name }); }
    catch (error) { results.push({ name, error: error.message }); }
  };
  const equal = (actual, expected) => {
    if (actual !== expected) { throw new Error(`${actual} != ${expected}`); }
  };
  const mount = (fixture, overrides = {}) => {
    document.documentElement.removeAttribute('style');
    Object.entries(theme).forEach(([key, value]) => document.documentElement.style.setProperty(key, value));
    const container = document.querySelector('main');
    container.innerHTML = '';
    container.removeAttribute('style');
    Object.entries(overrides).forEach(([key, value]) => container.style.setProperty(key, value));
    const style = document.createElement('style');
    style.textContent = fixture.css;
    const root = document.createElement('article');
    root.className = fixture.className;
    Object.assign(root.style, fixture.style);
    container.append(style, root);
    return root;
  };
  const read = (root, fixture) => {
    const css = getComputedStyle(root);
    const probe = document.createElement('i');
    probe.style.color = `var(${fixture.accent})`;
    root.appendChild(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { background: css.backgroundColor, color: css.color, radius: css.borderTopLeftRadius, gradient: css.backgroundImage, accent };
  };
  fixtures.basic.forEach(fixture => {
    check(`${fixture.name} ${fixture.className} inherits theme`, () => {
      const root = mount(fixture), css = read(root, fixture);
      equal(css.background, fixture.name === 'explorer' ? 'rgb(33, 24, 35)' : 'rgb(56, 37, 57)');
      equal(css.color, 'rgb(244, 233, 246)'); equal(css.accent, 'rgb(237, 177, 84)'); equal(css.radius, '17px');
    });
    check(`${fixture.name} local override and restore`, () => {
      const root = mount(fixture, {
        '--analysis-surface': '#174352', '--analysis-canvas': '#174352',
        '--analysis-accent': '#a34fbd', '--analysis-ink': '#fbfbfb', '--analysis-radius': '0px',
      });
      const css = read(root, fixture);
      equal(css.background, 'rgb(23, 67, 82)'); equal(css.color, 'rgb(251, 251, 251)');
      equal(css.accent, 'rgb(163, 79, 189)'); equal(css.radius, '0px');
      root.parentElement.removeAttribute('style');
      equal(read(root, fixture).radius, '17px'); equal(read(root, fixture).accent, 'rgb(237, 177, 84)');
    });
    check(`${fixture.name} live theme change`, () => {
      const root = mount(fixture);
      Object.entries({ '--color-brand1-6': '#854ca8', '--pod-card-bg-color': '#f5e9dc',
        '--pod-page-bg-color': '#f5e9dc', '--color-text1-4': '#242424' })
        .forEach(([key, value]) => document.documentElement.style.setProperty(key, value));
      const css = read(root, fixture);
      equal(css.background, 'rgb(245, 233, 220)'); equal(css.color, 'rgb(36, 36, 36)'); equal(css.accent, 'rgb(133, 76, 168)');
    });
  });
  check('featured metric uses theme surface and text', () => {
    const f = fixtures.featured, root = mount(f), before = read(root, f);
    equal(before.color, 'rgb(244, 233, 246)');
    document.documentElement.style.setProperty('--pod-card-bg-color', '#e8d5c0');
    if (read(root, f).gradient === before.gradient) { throw new Error('gradient ignored theme surface'); }
  });
  check('featured metric preserves custom gradient and text', () => {
    const f = fixtures.featured, root = mount(f, {
      '--analysis-hero-start': '#112233', '--analysis-hero-end': '#445566', '--analysis-ink': '#fedcba',
    });
    const css = read(root, f);
    equal(css.color, 'rgb(254, 220, 186)');
    if (!css.gradient.includes('rgb(17, 34, 51)') || !css.gradient.includes('rgb(68, 85, 102)')) {
      throw new Error('custom gradient ignored');
    }
  });
  check('caller style overrides host appearance', () => {
    const f = fixtures.host, css = read(mount(f), f);
    equal(css.background, 'rgb(102, 51, 153)'); equal(css.radius, '0px'); equal(css.color, 'rgb(255, 255, 255)');
  });
  fixtures.surfaces.forEach(fixture => {
    check(`${fixture.name} has one surface at wide and narrow widths`, () => {
      const root = mount(fixture);
      const css = getComputedStyle(root);
      equal(css.backgroundColor, fixture.embedded ? 'rgba(0, 0, 0, 0)' : 'rgb(56, 37, 57)');
      equal(css.borderTopLeftRadius, fixture.embedded ? '0px' : '17px');
      if (fixture.embedded) { equal(css.borderTopWidth, '0px'); }
      for (const width of [1440, 390]) {
        root.parentElement.style.width = width + 'px';
        if (root.getBoundingClientRect().width > width) { throw new Error('content root overflows its container'); }
      }
    });
  });
  document.querySelector('output').textContent = btoa(JSON.stringify(results));
}

browserTest('analysis templates resolve application themes and explicit overrides in Chrome', async () => {
  const fixtures = {
    basic: definitions.flatMap(d => ['light', 'dark'].map(appearance => fixture(d, { appearance }))),
    featured: fixture(definitions[0], { emphasis: true }),
    host: fixture(definitions[0], { emphasis: true,
      cardAppearance: { cardStyle: { background: '#123456', color: '#ffffff', borderRadius: '9px' } },
      style: { background: '#663399', borderRadius: 0 } }),
    surfaces: [
      ...[
        { rows: [{ category: 'Retail', sales: 120 }], columns: [{ key: 'category' }, { key: 'sales', numeric: true }] },
        { loading: true }, { error: 'Failed' }, { rows: [], columns: [{ key: 'sales', numeric: true }] },
      ].map((analysis, index) => ({
        ...fixture({ name: `canvas hosted state ${index}`, file: 'openyida-scaffold/canvas-analysis-card.canvas.jsx' }, { analysis }), embedded: true,
      })),
      { ...fixture({ name: 'canvas standalone', file: 'openyida-scaffold/canvas-analysis-card.canvas.jsx' }, {}), embedded: false },
      { ...fixture(definitions[2], { embedded: true }), embedded: true },
    ],
  };
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-analysis-theme-'));
  let checkError;
  try {
    const file = path.join(directory, 'index.html');
    const data = JSON.stringify(fixtures).replace(/</g, '\\u003c');
    fs.writeFileSync(file, `<main></main><output></output><script>(${inspectThemes})(${data})</script>`);
    const args = ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
      '--disable-component-update', '--no-default-browser-check', '--no-first-run'];
    if (process.platform === 'darwin') { args.push('--use-mock-keychain'); }
    args.push(`--user-data-dir=${path.join(directory, 'profile')}`, '--dump-dom', pathToFileURL(file).href);
    const checks = await readThemeChecks(browser, args, { timeoutMs: 30000 });
    expect(checks).toHaveLength(27);
    expect(checks.filter(check => check.error)).toEqual([]);
  } catch (error) {
    checkError = error;
  }
  try {
    // Chrome descendants may still be flushing profile files after parent exit.
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    if (!checkError) { checkError = error; }
    else { checkError.message += `\nChrome profile cleanup failed: ${error.message}`; }
  }
  if (checkError) { throw checkError; }
}, 60000);
