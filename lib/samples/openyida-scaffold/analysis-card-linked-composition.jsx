// Assembled with canvas-analysis-card by `sample canvas-analysis-linked`.
// datasets: [{ key, title, query: { version: 2, cubeCode, dimensions, metrics,
// filters: [] }, regionField, drillDimensions: [{ field, as }] }]
// Bind each dataset independently from query metadata, including select _value fields.
function LinkedCapability({ api, attempt, onReady, onError }) {
  React.useEffect(() => {
    let active = true;
    onReady(false);
    onError('');
    Promise.resolve().then(() => api.capabilities()).then(result => {
      const data = result?.data || result;
      if (!data?.supportedVersions?.some(version => Number(version) === 2)) throw new Error('请更新分析服务后重试。');
      if (active) { onError(''); onReady(true); }
    }).catch(() => { if (active) { onReady(false); onError('无法确认分析服务能力，请重新检查。'); } });
    return () => { active = false; };
  }, [api, attempt, onReady, onError]);
  return null;
}
function LinkedPanel({ Host, dataset, region }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const query = React.useMemo(() => ({ ...dataset.query,
    // This composition shows one result batch; every filter starts at its first group.
    offset: 0,
    filters: [...(dataset.query.filters || []), ...(region ? [{ field: dataset.regionField, op: 'eq', values: [region] }] : [])],
  }), [dataset, region]);
  return <Host title={dataset.title} query={ready ? query : undefined} drillDimensions={dataset.drillDimensions}
    renderContent={analysis => <>
      <LinkedCapability api={analysis?.api} attempt={attempt} onReady={setReady} onError={setError} />
      {error ? <><p role="alert">{error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>重新检查</button></>
        : ready ? <AnalysisContent analysis={analysis} /> : <p role="status">正在确认分析服务…</p>}
    </>} />;
}
export default function YidaComp({ datasets = [], regions = [] }) {
  const [region, setRegion] = useState('');
  const Host = window.__VcDeepYidaUtils__?.YidaAnalysisCard;
  if (!Host) return <p role="alert">当前页面尚未加载可编程数据卡片，请更新平台组件后刷新。</p>;
  if (datasets.length !== 2 || datasets.some(dataset => !dataset.key || !dataset.query || !dataset.regionField)) {
    return <p role="alert">请先绑定两个数据集及各自的区域字段。</p>;
  }
  return <main>
    <label>区域 <select aria-label="共享区域筛选" value={region} onChange={event => setRegion(event.target.value)}>
      <option value="">全部区域</option>{regions.map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
    <button type="button" onClick={() => setRegion('')} disabled={!region}>清空筛选</button>
    <p>图表、统计和导出范围：本次查询返回的分组。</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,320px),1fr))', gap: 16 }}>
      {datasets.map(dataset => <LinkedPanel key={dataset.key} Host={Host} dataset={dataset} region={region} />)}
    </div>
  </main>;
}
