# 双数据集分析页

提取 `openyida sample openyida-page-template canvas-analysis-linked --output pages/src/linked-analysis.canvas.jsx`。该源码复用单卡片的图表、表格、下钻返回、独立刷新和当前结果 CSV 导出，外层区域筛选同时更新两张卡的查询。

传入 `datasets`（两个对象）和 `regions`。每个数据集提供稳定 `key`、业务 `title`、完整 V2 `query`、本数据集的 `regionField`、`drillDimensions`。使用真实查询元数据填写 `cubeCode` 和维度、指标、筛选字段，下拉字段采用元数据实际编码；两个区域字段分别映射，不复用另一张表的字段 ID。

```jsx
const datasets = [{
  key: 'orders', title: '订单金额', regionField: 'selectField_region_value',
  query: { version: 2, cubeCode: 'FORM_REPLACE',
    dimensions: [{ field: 'selectField_region_value', as: 'region' }],
    metrics: [{ field: 'numberField_amount', aggregation: 'SUM', as: 'amount' }],
    filters: [], offset: 0, limit: 1000 },
  drillDimensions: [{ field: 'textField_customer', as: 'customer' }],
}];
```

示例对象仅说明结构；补齐第二个数据集并替换真实编码后绑定页面。保留能力查询，通过后再传入查询配置；发布使用 `--canvas --health-check`，发布回读通过后再检查浏览器。

验收顺序：两卡初始金额分别对账；区域筛选同时生效；一张卡下钻、返回或刷新时另一张保持状态；清空筛选恢复口径；表图切换保留零值与空态；CSV 只包含本卡当前聚合结果。使用不满一页、跨页、零值和空结果数据，并检查窄视口布局。两个数据集的金额不直接相加为业务总额。
