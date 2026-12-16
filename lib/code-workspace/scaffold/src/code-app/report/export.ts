import type { ReportConfig, ReportResult } from '../../report-contract';
/** Current-page export is explicitly scoped, preserves zero/null and escapes spreadsheet formulas. */
export function currentResultCsv(result: ReportResult, config: ReportConfig): { fileName: string; mimeType: string; content: string; rowCount: number; scope: 'current-page' } {
  const aliases = [...config.dimensions.map(d => d.as), ...config.metrics.map(m => m.as)];
  const cell = (v: unknown) => {
    let text = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (typeof v === 'string' && /^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return { fileName: 'analysis-current-page.csv', mimeType: 'text/csv;charset=utf-8',
    content: '\uFEFF' + [aliases.map(cell).join(','), ...result.rows.map(row => aliases.map(k => cell(row[k])).join(','))].join('\r\n'),
    rowCount: result.rows.length, scope: 'current-page' };
}
/** Download only an explicitly returned CSV document; object URLs are released after the click. */
export function downloadReport(file: { content: string; fileName: string; mimeType: string }, doc: Document = document) {
  if (typeof file.content !== 'string' || !file.mimeType.startsWith('text/csv')) throw new Error('导出文件格式无效');
  const win = doc.defaultView!;
  const url = win.URL.createObjectURL(new Blob([file.content], { type: file.mimeType }));
  const link = doc.createElement('a'); link.href = url; link.download = file.fileName.split(/[\/\\]/).pop() || 'analysis.csv';
  try { doc.body.appendChild(link); link.click(); } finally { link.remove(); win.setTimeout(() => win.URL.revokeObjectURL(url), 0); }
}
