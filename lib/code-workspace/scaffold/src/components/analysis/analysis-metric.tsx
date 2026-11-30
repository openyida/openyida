import type { CSSProperties, ReactNode } from 'react';
import { useUi } from '../providers/ui-provider';

/** A composable metric presentation adapted from the shipped analysis-metric source. Data and periods are caller-owned. */
export interface AnalysisMetricProps { title?: ReactNode; value?: number | null; unit?: string; prefix?: string; note?: ReactNode;
  delta?: number; deltaLabel?: string; baseline?: number; baselineLabel?: string; higherIsBetter?: boolean; target?: number;
  series?: number[]; seriesLabel?: string; decoration?: 'contour'; icon?: ReactNode; loading?: boolean; error?: ReactNode; onRetry?: () => void;
  emphasis?: boolean; surface?: 'plain' | 'tint'; actions?: ReactNode; cardAppearance?: { cardStyle?: CSSProperties }; style?: CSSProperties; }


// Copy as MetricCard when composing. Data and comparison periods belong to the caller.
function metricNumber(value: unknown): value is number {
  return Number.isFinite(value);
}

function metricSparkline(series?: number[]) {
  if (!Array.isArray(series) || series.length < 2 || !series.every(metricNumber)) return null;
  const min = Math.min(...series);
  const max = Math.max(...series);
  return series.map((value, index) => [
    2 + index * 156 / (series.length - 1),
    max === min ? 16 : 28 - (value - min) * 24 / (max - min),
  ].join(',')).join(' ');
}

export function AnalysisMetric({ title = '指标', value, unit = '', prefix = '', note,
  delta, deltaLabel = '较上期', baseline, baselineLabel = '上期', higherIsBetter, target,
  series, seriesLabel = '区间走势', decoration, icon, loading, error, onRetry,
  emphasis = false, surface = 'plain', actions, cardAppearance, style }: AnalysisMetricProps) {
  const { theme: appearance } = useUi();
  const valid = metricNumber(value);
  const hasBaseline = metricNumber(baseline);
  const change = hasBaseline
    ? valid && baseline > 0 ? (value - baseline) / baseline : null
    : delta;
  const hasChange = valid && metricNumber(change);
  const roundedChange = hasChange ? Math.round(Math.abs(change) * 1000) / 10 : 0;
  const direction = roundedChange === 0 ? 0 : Math.sign(change ?? 0);
  const tone = direction && typeof higherIsBetter === 'boolean'
    ? (direction > 0) === higherIsBetter ? 'positive' : 'negative'
    : 'neutral';
  const progress = valid && metricNumber(target) && target > 0 && value >= 0
    ? value / target * 100 : null;
  const sparkline = valid ? metricSparkline(series) : null;
  const format = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const variant = emphasis ? 'featured' : surface === 'tint' ? 'tint' : 'plain';

  return <article className={'oy-metric ' + appearance + ' ' + variant}
    style={{ ...cardAppearance?.cardStyle, ...style }} aria-busy={!!loading}>

    <header><h3>{title}</h3>{(icon || actions) && <span className="mc-line" style={{margin:0}}>
      {icon && <span className="mc-icon" aria-hidden="true">{icon}</span>}{actions}
    </span>}</header>
    {error ? <p role="alert">{String(error)} {onRetry && <button type="button" className="mc-retry" onClick={onRetry}>重试</button>}</p>
      : loading ? <p role="status">正在更新…</p>
      : <><div className="mc-line">
        <div className="mc-value">{valid ? prefix + format(value) : '—'} {valid && unit && <small className="mc-unit">{unit}</small>}</div>
        {hasChange && <span className={'mc-badge ' + tone} aria-label={deltaLabel + (direction > 0 ? '上升 ' : direction < 0 ? '下降 ' : '持平 ') + roundedChange.toFixed(1) + '%'}>
          <span aria-hidden="true">{direction > 0 ? '↑' : direction < 0 ? '↓' : '–'}</span>{roundedChange.toFixed(1)}%
        </span>}
      </div>
      {(hasChange || hasBaseline) && <p>{hasChange ? deltaLabel + (hasBaseline ? ' · ' : '') : ''}{hasBaseline ? baselineLabel + ' ' + prefix + format(baseline) + (unit ? ' ' + unit : '') : ''}
        {!hasChange && hasBaseline && baseline <= 0 && ' · 基准非正，无法计算变化率'}</p>}
      {sparkline && <svg className="mc-spark" viewBox="0 0 160 32" preserveAspectRatio="none" role="img" aria-label={seriesLabel}>
        <polygon points={'2,31 ' + sparkline + ' 158,31'} fill="currentColor" opacity=".12"/>
        <polyline points={sparkline} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
      </svg>}
      {progress !== null && <><progress value={Math.min(100, progress)} max={100} aria-label="目标完成进度"/>
        <p>目标 {prefix}{format(target as number)}{unit} · 实际完成 {progress.toFixed(1)}%</p></>}
      {note && <div className="mc-end"><small>{note}</small></div>}</>}
    {(decoration === 'contour' || (decoration === undefined && emphasis)) && <svg className="mc-decoration" viewBox="0 0 144 112" aria-hidden="true">
      <path d="M52 -26A75 75 0 0 0 168 70M64 -26A66 66 0 0 0 168 58M76 -26A57 57 0 0 0 168 46M88 -26A48 48 0 0 0 168 34M100 -26A39 39 0 0 0 168 22"
        fill="none" stroke="currentColor" strokeWidth="2"/>
    </svg>}
  </article>;
}
