import React from 'react';

/** React-only content works with the current workspace compiler and keeps query/permission work in the host. */
export default function AnalysisContent({ analysis }) {
  const { title, rows = [], displayRows = rows, columns = [], loading, error, refresh,
    select, canDrill, back, drillPath = [], configured } = analysis;
  const format = value => value == null ? '—' : typeof value === 'number' ? value.toLocaleString('zh-CN') : String(value);
  const dimension = columns.find(column => !column.numeric);
  return <section className="workspace-analysis-content" aria-busy={!!loading}>
    <header>
      <h2>{title || '数据分析'}</h2>
      <div className="workspace-analysis-actions">
        {drillPath.length > 0 && typeof back === 'function' && <button type="button" onClick={() => back(Math.max(0, drillPath.length - 1))} disabled={loading}>返回上层</button>}
        {typeof refresh === 'function' && <button type="button" onClick={refresh} disabled={loading}>刷新</button>}
      </div>
    </header>
    {configured === false ? <p role="alert">请先配置当前卡片的数据源和指标。</p>
      : error ? <p role="alert">{String(error)}</p>
      : loading ? <p role="status">正在读取数据…</p>
        : !rows.length ? <p role="status">当前筛选下暂无数据</p>
          : <div className="workspace-analysis-table"><table>
            <caption className="workspace-analysis-caption">当前查询返回的聚合结果</caption>
            <thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.title || column.key}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => <tr key={index}>
              {columns.map(column => <td key={column.key}>
                {column === dimension && canDrill && typeof select === 'function'
                  ? <button type="button" aria-label={`下钻：${format(displayRows[index]?.[column.key] ?? row[column.key])}`}
                    onClick={() => select(row)}>{format(displayRows[index]?.[column.key] ?? row[column.key])}</button>
                  : format(displayRows[index]?.[column.key] ?? row[column.key])}
              </td>)}
            </tr>)}</tbody>
          </table></div>}
  </section>;
}
