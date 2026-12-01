# ECharts 使用示例

## 自定义页面展示分组统计

例如按区域比较销售金额，并支持区域筛选、下钻和刷新：

1. 按[卡片查询 API](../../yida-programmable-card/references/independent-query-api.md)读取目标应用的查询元数据，确认数据源、区域字段和金额字段。
2. 获取页面与图表组件：

```bash
openyida sample openyida-page-template canvas-analysis-card --output pages/src/sales-analysis.canvas.jsx
openyida sample yida-custom-chart-comp analysis-echarts --output pages/src/sales-chart.jsx
```

3. 在页面的 `YidaAnalysisCard.query` 中填写真实查询配置：区域作为维度，金额作为 SUM 指标，页面筛选更新 `filters`。保留目标环境能力检查。
4. 将所需 ECharts 绘图函数和组件合并到页面，接收查询返回的 rows、columns 和交互回调。按[组件数据格式](../../yida-programmable-card/references/presentation.md#图表组件库与数据契约)选择图形，复用应用主题。
5. 核对加载、错误、空态和当前结果范围，再编译发布：

```bash
openyida compile pages/src/sales-analysis.canvas.jsx --json
openyida publish pages/src/sales-analysis.canvas.jsx <appType> <formUuid> --health-check
```

以上路径以 `project` 为当前目录；在工作区根目录执行时加 `project/` 前缀。示例输出的组件源码需要合并到同一页面，不使用未受支持的相对路径导入。

查询结果与同一筛选条件的源数据对账。浏览器中检查筛选、下钻返回、刷新、主题跟随和窄屏布局；发布回读与页面交互分别验收。

## 维护已有 ECharts 页面

先导出当前页面源码和配置，按已保存的运行方式修改。已有 `renderJsx` 页面使用[旧页面代码结构](echarts-code-template.md)，已有原生报表绑定使用[绑定核对](echarts-bindding-guide.md)。

遇到报表权限错误时，检查当前应用、用户权限以及源码中的真实 report/cid/dataSetKey，保留已确认的查询口径。目标或权限无法确认时，记录待核实项并停止依赖写入。

## 配色与图形选择

- 分类图按稳定业务类别分配颜色，已有设计师配色优先。
- 顺序色阶用于热力和强度等有序数值，不作为普通类别色循环。
- 箱型图使用完整五数摘要；桑基图保留节点与链路关系；所有图形保留零值和真实维度回调。
- 通过运行时依赖清单导入 ECharts。已有平台 JSX 页面保留原加载方式，不把旧生命周期套进 React 函数组件。
