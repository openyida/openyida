# 原生报表接入

原生报表使用 `type: "analysis"` 图表，由 `YoushuAnalysisCard` 宿主执行图表数据配置并把结果传给展示源码。报表资源的创建、追加、确认与保存由 `yida-report` 负责。

## 配置数据与源码

1. 查询真实数据源与字段，在图表配置中填写 `cubeCode`、`xField`、`yField`、筛选、排序、日期粒度及公式。字段格式沿用[原生报表](../../yida-report/SKILL.md)的图表配置。
2. 运行 `openyida sample openyida-page-template analysis-card-config --output analysis-card.json` 获取配置。展示源码写入该图表的 `renderCard.source`；使用 `export default` 导出接收 `analysis` prop 的 React 组件。
3. 内容源码可提取 `analysis-card-report-content`，富交互可提取 `analysis-card-report-explorer`。从 `react`、`echarts` 及按需使用的 `antd`、`recharts` 导入依赖。源码设计图形、标题、状态和按钮，保留已核对的数据配置。

`formUuid` 不替代图表配置的 `cubeCode`。当前创建配置使用 `renderCard.source`；已保存的函数字符串格式按原格式维护，函数参数提供 `React`、`antd`、`Recharts` 和卡片数据与操作。

## 卡片高度

单图从 `analysis-card-report-content` 开始。模板默认画柱状图。要画漏斗，先在 `renderCard.source` 中实现漏斗，再在图表配置里加 `"layoutHint": { "kind": "funnel" }`。只改 `kind` 不会改变图形。可选值为 `bar`（默认）、`line`、`pie`、`funnel`、`horizontalBar`。

让标题、下钻路径和按钮先占用需要的空间，剩下的高度留给图表。保留模板中 `.youshu-analysis-card-content` 和 `.oy-card-content` 相关样式，否则外层没有高度时图表可能显示为空白。报表已经给卡片加了内边距，JSX 不要重复加。下面的 CSS 演示各层如何分配高度。

```css
.channel-card { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-height: 0; min-width: 0; }
.channel-card > header { flex: none; overflow-wrap: anywhere; }
.channel-card .body { display: flex; flex-direction: column; flex: 1 1 0; min-height: 0; min-width: 0; }
.channel-card .plot { flex: 1 1 0; min-width: 0; min-height: 0; max-height: 420px; }
```

- 用 `ResizeObserver` 观察绘图区并调用 `chart.resize()`，卸载时断开观察并销毁图实例。不要把整卡高度赋给绘图区，也不要用固定的最小像素高度撑开它。
- 多区块的 `analysis-card-report-explorer` 需要按实际内容设置 `w`、`h` 或拆卡。明细表可在表体内滚动，普通图表不加滚动层。不要用 `overflow:hidden` 裁掉图例或按钮。
- 在窄列、整行和移动端检查长标题、下钻路径、图例与操作区。单图加载完成后检查宿主内容区的 `scrollHeight <= clientHeight + 1`，同时确认图形与文字完整可见。空间不足时调整栅格行数或精简布局。

### 分组和指标的显示名称

`xField`、`yField` 的 `aliasName` 会显示在设计器的分组和聚合指标面板。按[字段命名](../../../references/report-field-config-guide.md#字段身份与显示名称)填写真实业务名称，替换示例字段时一起更新。下面只演示字段配置，字段编码须替换为当前数据源的真实编码：

```json
{
  "xField": {
    "fieldCode": "selectField_category_value",
    "aliasName": "商品品类",
    "dataType": "STRING",
    "aggregateType": "NONE"
  },
  "yField": [
    {
      "fieldCode": "numberField_inventoryAmount",
      "aliasName": "库存金额",
      "dataType": "DOUBLE",
      "aggregateType": "SUM"
    },
    {
      "fieldCode": "numberField_availableStock",
      "aliasName": "可用库存",
      "dataType": "DOUBLE",
      "aggregateType": "SUM"
    }
  ]
}
```

源码通过 `columns[].key` 读取 `rows` 和 `displayRows`，通过 `columns[].title` 显示字段名称；根据 `numeric` 区分维度与指标。业务需要固定指标映射时，先核对宿主返回的列和字段身份，保留显示名可编辑的能力，不要求用户把名称改成 `dimension`、`amount` 或 `secondary` 才能取数。原生报表配置不添加独立 V2 查询的 `as` 字段。

## 使用宿主结果

| 数据或操作 | 使用方式 |
| --- | --- |
| `rows` / `displayRows` | 原始聚合行与格式化显示行；计算和点击选择使用原始值 |
| `columns` | 读取 `key`、`numeric`、`title`，随分组和指标更新图形 |
| `loading` / `error` | 展示实际加载与错误状态 |
| `select(row)` | 传原始行，保留原生筛选联动和下钻 |
| `refresh` / `drillPath` / `back` | 复用宿主刷新、路径和返回行为 |

报表宿主负责图表的数据源、筛选、公式和下钻。源码另外调用 `analysis.api` 时，使用[独立 V2 查询配置](independent-query-api.md)，显式传入所需条件；它不自动继承报表筛选，`analysis.queryModel` 不能直接当 V2 配置提交。

原生报表已配置的数据链接按原生行为使用。导出当前结果时只使用已返回行；服务端“导出筛选结果”需要经过校验的独立 V2 配置，按查询协议核对权限与范围。

## 保存与检查

由 `yida-report` 执行 `openyida create-report <appType> "<报表名称>" <config.json>`，或用 `openyida append-chart <appType> <reportId> <charts.json>` 向目标报表追加图表。`config.json` 为完整报表配置，`charts.json` 为新增图表定义数组。保存后用 `report inspect <appType> <reportId> --json` 核对组件与数据绑定；用 `get-schema <appType> <reportId>` 获取完整 Schema，按目标 `cid` 核对 `props.settings.renderCard.source`。

打开实际报表检查原生筛选、下钻、返回和刷新；核对已选分组、聚合指标与数据集的业务名称一致，保留用户明确设置的别名。更改分组、指标或显示名称后，核对 `columns`、数据值、图例和单位。宿主已有整卡外框，内容只设计卡内区域。样式接入见[展示与交互](presentation.md#源码中的数据与主题样式)。
