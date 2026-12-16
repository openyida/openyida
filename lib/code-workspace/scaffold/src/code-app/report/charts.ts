/** The selected ECharts interaction surface; option content remains authored application code. */
export interface ChartInstance {
  setOption(option: Record<string, unknown>, options?: { notMerge?: boolean; replaceMerge?: string[] }): void;
  resize(): void; dispose(): void;
  on(event: string, listener: (event: { data?: { raw?: Record<string, unknown> } }) => void): void;
  off(event: string): void;
}
export interface ChartModule {
  version: string;
  init(element: HTMLElement, theme?: undefined, options?: { devicePixelRatio: number }): ChartInstance;
}
const assets = {
  echarts: 'https://g.alicdn.com/code/lib/echarts/5.6.0/echarts.min.js',
  wordcloud: 'https://g.alicdn.com/code/lib/echarts-wordcloud/2.1.0/echarts-wordcloud.min.js',
};
const loads = new WeakMap<Window, Map<string, Promise<void>>>();
/** Adapted from yida-ui CodeRuntime: one cache layer, explicit network errors and removable failed attempts. No React CDN. */
function loadAsset(win: Window, url: string, ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve();
  let cache = loads.get(win); if (!cache) { cache = new Map(); loads.set(win, cache); }
  const existing = cache.get(url); if (existing) return existing;
  const script = win.document.createElement('script');
  script.crossOrigin = 'anonymous'; script.src = url; script.async = false;
  const pending = new Promise<void>((resolve, reject) => {
    const cleanup = () => { win.clearTimeout(timer); script.onload = null; script.onerror = null; };
    const fail = () => { cleanup(); reject(new Error('图表资源加载失败，请重试')); };
    const timer = win.setTimeout(fail, 30000);
    script.onload = () => { cleanup(); ready() ? resolve() : reject(new Error('图表资源未提供预期模块')); };
    script.onerror = fail;
    try { win.document.head.appendChild(script); } catch (error) { cleanup(); reject(error); }
  }).catch(error => { cache!.delete(url); script.remove(); throw error; });
  cache.set(url, pending); return pending;
}
/** Obtain ECharts 5.6.0 from the verified company CDN. Optional resources need their own verified company asset. */
export async function loadAnalysisCharts(wordcloud = false, win: Window = window): Promise<ChartModule> {
  const globals = win as Window & { echarts?: ChartModule; 'echarts-wordcloud'?: unknown };
  if (globals.echarts && globals.echarts.version !== '5.6.0') throw new Error('图表运行库版本不一致，需要 ECharts 5.6.0');
  await loadAsset(win, assets.echarts, () => Boolean(globals.echarts?.init));
  if (globals.echarts?.version !== '5.6.0') throw new Error('图表运行库版本不一致，需要 ECharts 5.6.0');
  if (wordcloud) await loadAsset(win, assets.wordcloud, () => Boolean(globals['echarts-wordcloud']));
  return globals.echarts;
}
