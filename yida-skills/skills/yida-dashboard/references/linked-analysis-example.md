# 可选示例：双数据集共享筛选

业务需要两组独立统计共享同一筛选条件时，可选用本示例。示例用订单金额和回款金额两张卡片说明联动，各自保留查询、下钻、刷新和当前结果 CSV。它只说明这一种组合；页面结构仍按业务选择内容区、Tab、表格或其他组件。

选用本示例后，运行 `openyida sample openyida-page-template canvas-analysis-linked --output pages/src/linked-analysis.canvas.jsx` 获取代码，再填写各卡片的真实查询字段和内容。该模板固定接收两个数据集；其他结构按业务另行编写。

每张卡片先检查分析服务能力，通过后开始查询。检查失败时显示错误和“重新检查”按钮；点击后重新检查，成功后清除旧错误并显示卡片。重新检查期间暂停该卡片查询，已失效的检查结果不覆盖当前状态，两张卡片分别处理。

传入 `datasets`（两个对象）和 `regions`。每个数据集提供稳定 `key`、业务 `title`、完整 V2 `query`、本数据集的 `regionField`、`drillDimensions`。使用真实查询元数据填写 `cubeCode` 和维度、指标、筛选字段，下拉字段采用元数据实际编码；两个区域字段分别映射，不复用另一张表的字段 ID。

该组合示例展示一次查询返回的首批聚合结果，不提供翻页操作。每张卡的查询始终使用 `offset: 0`；选择区域、切换区域和清空筛选均从首批分组开始，保留源查询已有的筛选、排序和 `limit`。单次 `limit` 最大 1000。图表、统计和 CSV 都只使用本次返回的分组，按“当前结果”描述占比和最高值。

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

验收顺序：两卡初始金额分别按返回范围对账；区域筛选同时生效，选择、切换及清空后均核对查询 `offset=0`；一张卡下钻、返回或刷新时另一张保持状态；表图切换保留零值与空态；CSV 与本卡当前返回的分组逐项一致。使用少于、等于和超过单次 `limit` 的数据检查返回范围，并覆盖零值、空结果和窄视口布局。两个数据集的金额不直接相加为业务总额。

需要翻页和总数时，按[独立查询 API](independent-query-api.md)的 `queryResult(config)` 实现页码、稳定排序和 `totalCount` 展示，再增加跨页验收；更换筛选时回到第一页。“导出筛选结果”使用该文档的服务端 `export(config)`，与本示例“导出当前结果”的范围分开。
