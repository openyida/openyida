import { useEffect, useRef, useState } from 'react';
import { useUi } from '../providers/ui-provider';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { loadAnalysisCharts, type ChartInstance, type ChartModule } from '@/code-app/report/charts';

/** Resolve instance tokens for canvas-rendered labels while retaining authored overrides and axis arrays. */
export function applyAnalysisTheme(option: Record<string, unknown>, css: CSSStyleDeclaration) {
  const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
  const color = (name: string) => css.getPropertyValue(name).trim() ? `hsl(${css.getPropertyValue(name).trim()})` : css.color;
  const text = color('--foreground'), muted = color('--muted-foreground'), border = color('--border');
  const axis = (v: unknown): unknown => Array.isArray(v) ? v.map(axis) : (() => {
    const item = object(v), line = object(item.axisLine), split = object(item.splitLine);
    return { ...item, axisLabel: { color: muted, ...object(item.axisLabel) }, nameTextStyle: { color: muted, ...object(item.nameTextStyle) },
      axisLine: { ...line, lineStyle: { color: border, ...object(line.lineStyle) } },
      splitLine: { ...split, lineStyle: { color: border, ...object(split.lineStyle) } } };
  })();
  const legend = (v: unknown): unknown => Array.isArray(v) ? v.map(legend) : ({ ...object(v), textStyle: { color: text, ...object(object(v).textStyle) } });
  return { color: ['--primary', '--success', '--warning', '--destructive', '--muted-foreground'].map(color), backgroundColor: 'transparent', ...option,
    textStyle: { color: text, fontFamily: css.fontFamily, ...object(option.textStyle) },
    ...(option.legend ? { legend: legend(option.legend) } : {}),
    ...(option.xAxis ? { xAxis: axis(option.xAxis) } : {}), ...(option.yAxis ? { yAxis: axis(option.yAxis) } : {}) };
}

/** A real ECharts surface. Pass any authored option; theme defaults and resize belong to this instance only. */
export function AnalysisChart({ option, onSelect, wordcloud = false, label = '分析图表', className = '' }: {
  option: Record<string, unknown>; onSelect?: (row: Record<string, unknown>) => void;
  wordcloud?: boolean; label?: string; className?: string;
}) {
  const ui = useUi(), element = useRef<HTMLDivElement | null>(null), chart = useRef<ChartInstance | null>(null);
  const repaint = useRef<() => void>(() => {});
  const current = useRef({ option, onSelect }); current.current = { option, onSelect };
  const [error, setError] = useState(''), [ready, setReady] = useState(false), [attempt, retry] = useState(0);
  useEffect(() => {
    const node = element.current; if (!node || !ui.container) return;
    const win = node.ownerDocument.defaultView!;
    let active = true, pixelRatio = 0, module: ChartModule | undefined;
    let resize: ResizeObserver | undefined, observer: MutationObserver | undefined;
    setReady(false); setError('');
    const update = () => {
      if (!chart.current) return;
      const css = node.ownerDocument.defaultView!.getComputedStyle(ui.container!);
      try { chart.current.setOption(applyAnalysisTheme(current.current.option, css), { replaceMerge: ['series'] }); }
      catch (e) { if (active) setError(e instanceof Error ? e.message : '图表配置无效'); }
    };
    repaint.current = update;
    const mount = () => {
      if (!module) return;
      chart.current?.off('click'); chart.current?.dispose();
      pixelRatio = win.devicePixelRatio || 1;
      // ECharts caches its default DPR when loaded; always use this window's current display density.
      chart.current = module.init(node, undefined, { devicePixelRatio: pixelRatio });
      chart.current.on('click', event => { try { if (event.data?.raw) current.current.onSelect?.(event.data.raw); } catch (e) { setError(e instanceof Error ? e.message : '图表交互失败'); } });
      update();
    };
    const syncSize = () => {
      if (!active || !module) return;
      // A resize keeps ECharts' old backing-store density; recreate only when the display DPR changes.
      if (pixelRatio !== (win.devicePixelRatio || 1)) mount(); else chart.current?.resize();
    };
    void loadAnalysisCharts(wordcloud, win).then(loaded => {
      if (!active) return;
      module = loaded; mount(); setReady(true);
      resize = new ResizeObserver(syncSize); resize.observe(node);
      win.addEventListener('resize', syncSize);
      observer = new MutationObserver(update); observer.observe(ui.container!, { attributes: true, attributeFilter: ['class', 'style', 'data-code-app-theme'] });
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : '图表加载失败'); });
    return () => { active = false; repaint.current = () => {}; win.removeEventListener('resize', syncSize); resize?.disconnect(); observer?.disconnect(); chart.current?.off('click'); chart.current?.dispose(); chart.current = null; };
  }, [ui.container, wordcloud, attempt]);
  useEffect(() => {
    // Reuse the mounted chart while values change; preserve instance ownership and release it on unmount.
    repaint.current();
  }, [option]);
  return <div className={'ca-analysis-chart ' + className}>
    {error ? <EmptyState type="error" description={error} action={<Button variant="outline" onClick={() => retry(v => v + 1)}>重试图表</Button>} /> : !ready ? <EmptyState type="loading" /> : null}
    <div ref={element} role="img" aria-label={label} className={ready && !error ? 'ca-analysis-canvas' : 'ca-analysis-canvas ca-analysis-waiting'} />
  </div>;
}
