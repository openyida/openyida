---
name: yida-chart
description: 用户明确要求 ECharts、维护已有 ECharts 页面，或需要 Recharts 缺少的图形时使用。用 ECharts 展示可编程卡片或指定原生报表接口返回的统计结果；本技能负责绘图与交互。
---

# ECharts 图表

需要可编程数据卡片时，加载 `yida-programmable-card`，按页面承载选择原生报表或 CodeCanvas 接入；本技能负责图形与交互实现。

用于 ECharts 图形和交互实现。经营看板的指标与页面组织由 `yida-dashboard` 负责，页面开发由 `yida-canvas-custom-page` 负责。

## 场景选择

| 用户需求 | 处理方式 |
| --- | --- |
| 明确使用 ECharts，或需要地图、graph、custom series 等图形 | 使用本技能 |
| 自定义页面的高级图表，未指定图表库 | 使用 `yida-rechart` |
| 多张图表组成经营看板、驾驶舱或投屏大屏 | 由 `yida-dashboard` 组织，再选择图表组件 |
| 修改已有 ECharts 页面 | 先读取源码、查询配置和绑定，保留未涉及的业务逻辑 |
| 创建或配置原生报表页面 | 使用 `yida-report` |

## 数据查询与图表展示

用户要求沿用已有报表的数据、公式、筛选或原生接口时，加载 `use_skill("yida-report-to-custom-page", "复用已有原生报表的数据，重新设计 ECharts 页面")`。由该技能核对绑定并连接原生查询，本技能绘图。

普通自定义分析页面默认通过可编程数据卡片查询 API 取得服务端聚合结果。先读[查询配置与权限](../yida-programmable-card/references/independent-query-api.md)，核对目标环境能力和真实查询字段，再配置数据源、分组维度、指标、筛选、排序和返回数量。

- 用 `YidaAnalysisCard` 的 `query` 或 `analysis.api.useQuery(config, drillDimensions)` 管理查询、加载、错误、刷新和分组下钻。
- 每张卡片分别维护查询配置；共享筛选由页面映射到各卡片的真实字段。
- 图表只展示已聚合数据，禁止在浏览器中拉取全量明细再汇总。占比、排名及最高值应注明实际查询范围。
- 数据失败、权限不足和空结果分别展示明确状态；原始记录明细入口沿用[卡片能力边界](../yida-programmable-card/references/independent-query-api.md#先核对环境)。
- 当前结果 CSV 使用已返回的行；导出筛选范围使用查询 API 的 `export(config)`，两者分别标注范围。

原生报表中的可编程卡片使用平台传入的 `analysis`，保留原生筛选、下钻及已有数据链接，内容模板选 `analysis-card-report-content` 或 `analysis-card-report-explorer`。

## 编写与发布

1. 先读取[图表组件与数据格式](../yida-programmable-card/references/presentation.md#图表组件库与数据契约)。用 `analysis-echarts` 提取绘图函数和所需图形；可编程卡片路径按卡片技能组合宿主与内容，原生报表路径将已核对的查询结果映射给绘图组件。
2. 使用 React 函数组件和 hooks。从运行时资源清单导入 `echarts`、`react` 及实际使用的依赖。图表读取所属页面的应用主题，保留已有显式配色；按需使用 `yida-chart-colors` 生成配色。
3. 接收已选查询路径返回的数据，连接加载、错误、空态、筛选和刷新。原始维度值用于下钻，格式化文本只用于显示。
4. 创建或复用目标自定义页面，保留已确认的应用与页面 ID。本地编译后发布修改过的源码。

```bash
openyida compile project/pages/src/analysis.canvas.jsx --json
openyida publish project/pages/src/analysis.canvas.jsx <appType> <formUuid> --health-check
```

命令以工作区根目录为视角；在 `project` 目录执行时使用 `pages/src/...`。发布回读核对保存内容，页面显示和交互按浏览器验收规则另验。

## 维护已有平台 JSX 页面

已有 `.oyd.jsx` / `renderJsx` 页面保持原运行方式。读取源码后，再按[旧页面代码结构](references/echarts-code-template.md)处理生命周期、DOM 初始化和资源清理。

若源码已有原生报表绑定，加载 `yida-report-to-custom-page`，按[报表绑定核对](../yida-report-to-custom-page/references/binding.md)检查源报表、组件、字段和访问权限，保留原有筛选口径。绑定缺失、跨应用或权限未知时先核实目标，不能替换为其他应用的标识。

修改后检查图表数据、主题、筛选、空态、错误态及卸载清理；没有运行态证据时，只报告已完成的编译、发布回读或查询核验。

## 参考

- [使用示例](references/examples.md)：自定义页面的图表查询和已有页面维护。
- [图表组件与数据格式](../yida-programmable-card/references/presentation.md#图表组件库与数据契约)：图形配方、字段契约及主题。
