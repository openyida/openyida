---
name: yida-programmable-card
description: 编写和配置可编程数据卡片，用 React 源码展示聚合数据及交互。按承载方式分别接入原生报表的数据配置，或自定义页面 CodeCanvas 的 V2 查询；统一处理字段、筛选、下钻、状态与主题。
---

# 可编程数据卡片

先确定卡片放在哪里，再读取对应接入方式。页面布局、Tab 和组件数量由业务决定，本技能负责卡片的数据与展示。

| 放置位置 | 数据入口 | 操作指引 |
| --- | --- | --- |
| 原生报表 | 图表配置中的 `cubeCode`、`xField`、`yField`、筛选和公式；宿主把结果传给 `analysis` | [原生报表接入](references/native-report.md) |
| 自定义页面 CodeCanvas | `YidaAnalysisCard.query` 接收 V2 配置；`renderContent(analysis)` 展示结果 | [CodeCanvas 接入](references/code-canvas.md) |

用户明确要求沿用已有原生报表的数据、公式、筛选或接口并重做页面 UI 时，加载 `yida-report-to-custom-page` 处理报表绑定和查询。只参考报表外观或指标、重新编写查询时继续使用本技能。

应用拆分或迁移时，按 `yida-app` 已确认的归属与真实映射核对每张卡的数据范围、共享筛选和权限。沿用源报表时说明保留的跨应用依赖；重绑目标数据后对照原统计口径核验，不因更换卡片或主题自动改变查询语义。

在原生报表里画单张图时，先给标题和按钮留出空间，再让图表填满剩余高度。不要给绘图区写死像素高度。按[卡片高度](references/native-report.md#卡片高度)检查窄列和整行，确保图例完整、卡片内没有多余滚动条。

## 使用步骤

1. 明确业务问题、统计口径和交互；通过 `yida-analysis-query` 查询真实数据源与字段。报表按原生图表格式配置，CodeCanvas 按 V2 格式配置。
2. 按上表选择接入指引，保留宿主提供的数据与操作。报表的 `xField/yField` 和独立查询的 `dimensions/metrics` 使用各自格式，不能直接互传。
3. 按[展示与交互](references/presentation.md)编写组件，按返回的 `columns` 读取 `rows`。先确定整卡外壳由 Host 还是页面承担，遵守[外壳与内容边界](references/code-canvas.md#卡片外壳与内容边界)，避免两层整卡背景和圆角。源码负责标题、单位、加载、错误、空态及实际需要的交互。
4. 返回原生报表或自定义页面技能完成保存、发布和内容回读，再在实际页面核对数据与交互。

修改已有卡片前读取并备份其配置和源码，保留未涉及的字段、筛选和业务逻辑。单张、多张、跨 Tab 均按实际需求组织；存在多卡时分别维护查询和状态，共享筛选显式映射各数据源字段。

## 按需读取

- [查询协议与权限](references/independent-query-api.md)：V2 筛选、分页、日期粒度、公式、异步查询及聚合 CSV。也适用于报表源码明确发起的独立查询；这种查询按显式配置取数。
- [双数据集共享筛选示例](references/linked-analysis-example.md)：仅在业务需要该组合时使用。
- 查询 CLI：加载 `use_skill("yida-analysis-query", "校验卡片数据配置、执行聚合查询及导出文件")`。

原生数据卡片资源的创建、hash、备份及投放操作由 `yida-data-card` 负责；完整原生报表由 `yida-report` 负责，自定义页面由 `yida-canvas-custom-page` 负责。

## 验收

核对实际数据源、分组、指标、筛选和显示结果；保存回读与浏览器显示分别验证。检查零值、空值、加载及权限错误；筛选后重置分页；按已配置功能验证下钻、返回、刷新、Tab 切换和导出范围。原生报表同时核对原生筛选联动，CodeCanvas 核对 V2 配置与请求结果一致。
