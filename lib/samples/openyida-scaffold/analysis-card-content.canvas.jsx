import React, { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';

// The CLI enables this only in the native-report sample; standalone queries keep it off.
const NATIVE_REPORT_LINKS = false;
const CLICK_FILTER = false;

// Lucide icons (ISC). Text labels remain available to keyboard and screen-reader users.
function AnalysisIcon({ kind }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d={kind === 'refresh' ? 'M4 4v6h6M20 20v-6h-6M20 10A8 8 0 0 0 6.34 6.34M4 14a8 8 0 0 0 13.66 3.66'
      : kind === 'drill' ? 'M12 2v8M2 10l10-4 10 4-10 4zM12 16v6m-3-3 3 3 3-3'
      : kind === 'details' ? 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h5'
      : 'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4'} />
  </svg>;
}

// Only the already-returned, authorized rows; no additional request or query conversion.
function exportCurrentResult(columns, rows, doc) {
  const view = doc.defaultView;
  const cell = value => {
    const text = String(value ?? '');
    const safe = typeof value !== 'number' && (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const lines = [columns.map(c => cell(c.title || c.key)).join(','),
    ...rows.map(row => columns.map(c => cell(row[c.key])).join(','))];
  const url = view.URL.createObjectURL(new view.Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = doc.createElement('a');
  link.href = url; link.download = 'analysis-current.csv';
  doc.body.appendChild(link);
  try { link.click(); } finally { link.remove(); view.setTimeout(() => view.URL.revokeObjectURL(url), 1000); }
}

function chartColors(tokens) {
  const palette = tokens.getPropertyValue('--pod-chart-colors').trim()
    || tokens.getPropertyValue('--color-group').trim();
  const colors = [];
  let depth = 0, start = 0;
  // Color functions can contain commas; only split the top-level palette list.
  for (let index = 0; index <= palette.length; index++) {
    if (palette[index] === '(') depth++;
    if (palette[index] === ')') depth--;
    if (index === palette.length || palette[index] === ',' && depth === 0) {
      const color = palette.slice(start, index).trim();
      if (color) colors.push(color);
      start = index + 1;
    }
  }
  return colors.length ? colors : [tokens.getPropertyValue('--color-brand1-6').trim() || '#1677ff',
    '#3471ea', '#a55bf5', '#da66c3', '#fc7d29', '#ffbc20'];
}

/** Editable ECharts content; the host supplies the query, theme and navigation. */
function AnalysisChart({ analysis }) {
  const element = useRef(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const { rows, columns, displayRows = rows, appearance, select, canDrill } = analysis;
  const details = NATIVE_REPORT_LINKS && typeof analysis.details === 'function' ? analysis.details : undefined;
  useEffect(() => {
    const chart = echarts.init(element.current);
    const dimension = columns.find(column => !column.numeric);
    const metrics = columns.filter(column => column.numeric);
    const view = element.current.ownerDocument.defaultView;
    const tokens = view.getComputedStyle(element.current);
    setSelectedRow(null);
    chart.setOption({
      color: chartColors(tokens),
      textStyle: { color: tokens.getPropertyValue('--pod-chart-label-color').trim() || '#181c1f' },
      tooltip: { trigger: 'axis', renderMode: 'richText' },
      legend: { type: 'scroll', ...appearance?.echartsLegend },
      grid: { left: 12, right: 12, top: 48, bottom: 12, containLabel: true },
      xAxis: { type: 'category', axisLabel: { hideOverlap: true, overflow: 'truncate', width: 100 }, data: rows.map((row, index) => dimension
        ? String(displayRows[index]?.[dimension.key] ?? '—') : '汇总') },
      yAxis: { type: 'value' },
      media: [
        { query: { maxWidth: 440 }, option: { xAxis: { axisLabel: { rotate: 30, width: 68 } } } },
        { option: { xAxis: { axisLabel: { rotate: 0, width: 100 } } } },
      ],
      series: metrics.map(metric => ({ name: metric.title || metric.key, type: 'bar',
        data: rows.map(row => {
          const value = row[metric.key];
          return (typeof value === 'number' || typeof value === 'string' && value.trim())
            && Number.isFinite(Number(value)) ? Number(value) : null;
        }) })),
    });
    chart.on('click', event => {
      if (event.componentType !== 'series') return;
      const row = rows[event.dataIndex];
      setSelectedRow(row || null);
      if (CLICK_FILTER && row) select(row);
    });
    const resize = () => chart.resize();
    const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(resize) : null;
    if (observer) observer.observe(element.current);
    else view.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      view.removeEventListener('resize', resize);
      chart.dispose();
    };
  }, [rows, columns, displayRows, appearance]);
  return <>
    <div ref={element} style={NATIVE_REPORT_LINKS
      ? { width: '100%', minWidth: 0, flex: '1 1 0', minHeight: 0, maxHeight: 420 }
      : { width: '100%', height: 'clamp(200px, 36vh, 420px)' }} aria-label="当前查询结果柱图" />
    {(canDrill || details) && <div>
      {canDrill && <button type="button" className="oy-card-action" aria-label="下钻所选分组" title="下钻所选分组" disabled={!selectedRow} onClick={() => select(selectedRow)}><AnalysisIcon kind="drill" /></button>}
      {details && <button type="button" className="oy-card-action" aria-label="查看明细" title="查看明细" disabled={!selectedRow} onClick={() => details(selectedRow)}><AnalysisIcon kind="details" /></button>}
    </div>}
  </>;
}

/** This source is installed explicitly; an unauthored card shows the host placeholder. */
export default function YidaComp({ analysis }) {
  const { rows = [], columns = [], title = '数据分析', loading, error, refresh, drillPath = [], back } = analysis || {};
  if (error) return <div role="alert">{String(error)}<button type="button" onClick={refresh}>重试</button></div>;
  if (loading) return <div role="status">正在加载数据…</div>;
  if (!rows.length) return <div role="status">暂无数据</div>;
  if (!columns.some(column => column.numeric)) return <div role="status">请配置数值指标</div>;
  return <section className="oy-card-content" style={NATIVE_REPORT_LINKS ? {
    display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0, boxSizing: 'border-box',
  } : undefined}>
    <style>{`
      /* Some native hosts insert a block between the padded viewport and the authored root. */
      .youshu-analysis-card-content > div:has(> .oy-card-content){height:100%;min-height:0;box-sizing:border-box}
      .oy-card-content .oy-card-action{color:inherit;background:transparent;border:0;border-radius:var(--corner-1,4px);padding:8px;cursor:pointer}.oy-card-content .oy-card-action:hover{background:var(--color-fill1-2,#f6f7f9)}.oy-card-content .oy-card-action:focus-visible{outline:2px solid var(--color-brand1-6,#1677ff)}.oy-card-content .oy-card-action:disabled{opacity:.4;cursor:default}.oy-card-content header{display:flex;align-items:center;justify-content:space-between}`}</style>
    <header style={{ flexShrink: 0 }}><strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{title}</strong><div style={{ flexShrink: 0 }}>
      {refresh && <button type="button" className="oy-card-action" aria-label="刷新数据" title="刷新数据" onClick={refresh}><AnalysisIcon kind="refresh" /></button>}
      <button type="button" className="oy-card-action" aria-label="导出当前结果 CSV" title="导出当前结果 CSV" onClick={event => exportCurrentResult(columns, rows, event.currentTarget.ownerDocument)}><AnalysisIcon kind="download" /></button>
    </div></header>
    {!!drillPath.length && <nav aria-label="下钻路径">
      <button type="button" onClick={() => back(0)}>全部</button>
      {drillPath.map(({ label, value }, index) =>
        <button type="button" key={index} onClick={() => back(index + 1)}>{String(label ?? value ?? '—')}</button>)}
    </nav>}
    <AnalysisChart analysis={{ ...analysis, rows, columns }} />
  </section>;
}
