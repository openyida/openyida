# CodeCanvas 接入

在自定义页面源码中配置服务端聚合查询，并把结果交给 React 组件展示。页面与 Tab 由 `yida-canvas-custom-page` 组织。

## 数据与组件

1. 加载 `yida-analysis-query`，依次检查 `analysis capabilities`、`sources`、`fields`，使用真实 `cubeCode` 和字段编码构造 V2 查询。执行 `validate` 和实际 `query`，核对统计口径。
2. 提取 `openyida sample openyida-page-template canvas-analysis-card --output pages/src/card.canvas.jsx`。已有页面沿用原 formUuid，将所需组件合并到现有源码。
3. 查询配置传给 `YidaAnalysisCard.query`，分组下钻传给 `drillDimensions`，内容通过 `renderContent(analysis)` 渲染。模板通过 `window.__VcDeepYidaUtils__.YidaAnalysisCard` 获取运行态组件，缺失时显示能力缺口。

以下是接入结构；`verifiedQuery` 是已经核对的 V2 配置，`CardContent` 是本地编写或提取的内容组件：

```jsx
const Card = window.__VcDeepYidaUtils__?.YidaAnalysisCard;
return Card ? <Card
  query={verifiedQuery}
  drillDimensions={drillDimensions}
  renderContent={analysis => <CardContent analysis={analysis} />}
/> : <div role="alert">当前环境未提供可编程数据卡片组件</div>;
```

`analysis` 提供 `rows`、`displayRows`、`columns`、`loading`、`error`、`select`、`refresh`、`drillPath` 和 `back`。内容源码可提取 `analysis-card-content` 或 `analysis-card-explorer`；图形、表格和操作按业务编写。

复用已发布原生数据卡片时，页面模板接收 `nativeCardCode` 并传给组件的 `cardCode`，沿用该资源的数据配置；自己编写 V2 查询时使用 `query` 路径。

已有聚合结果时，可用模板的 `aggregatedRows` 与 `fields.dimension/metric` 指定字段，`onSelect` 接收原始维度值。示例数据只用于明确标注的演示，真实查询的空结果保持空态。

## 查询与交互

需要源码控制额外查询时，在函数组件顶层使用 `analysis.api.useQuery(config, drillDimensions)`；命令式分页使用 `analysis.api.queryResult(config)`。方法、限制与 V2 字段格式见[查询协议](independent-query-api.md)。

页面筛选通过 state 更新查询配置，按每个数据源的真实字段映射条件；更换筛选时重置 offset。每个卡片分别维护加载、错误、刷新与下钻状态。共享筛选和 Tab 切换按业务选择保留或重置状态，旧响应不能覆盖当前查询。

独立查询使用聚合结果与分组下钻，不生成原始记录明细入口，不配置 `detailSource`、`analysis.details` 或 `analysis.api.queryDetails`。占比、排名和导出注明结果范围，截断结果不能充当全量统计。

## 保存与检查

由 `yida-canvas-custom-page` 编译和发布页面，使用 `--canvas --health-check` 回读保存内容。然后在实际访问页验证查询、已配置的交互及响应式布局；回读成功不代表浏览器渲染通过。
