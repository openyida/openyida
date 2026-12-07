# 原生报表绑定

用户要求沿用已有原生报表的数据、公式、筛选或接口并重做页面 UI，或维护已经绑定报表的页面时，加载 `yida-report-to-custom-page`。

- [读取并保存绑定](../../yida-report-to-custom-page/references/binding.md)：从实际 Schema 核对报表、组件、数据集、输出字段与筛选映射。
- [查询与异步轮询](../../yida-report-to-custom-page/references/query-api.md)：getDataAsync、getCacheData、分页、权限与错误状态。

数据接入方式与图表库分别选择。`yida-chart` 负责 ECharts 图形；CodeCanvas 按 React 组件编写，已有平台 JSX 页面按原生命周期维护。普通自定义分析页面默认使用 `yida-programmable-card`。
