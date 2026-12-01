---
name: yida-dashboard
description: "搭建数据看板（Dashboard）、驾驶舱和数据大屏，设计指标、图表、筛选及下钻交互。默认使用自定义页面和可编程数据卡片，通过服务端查询取得统计结果。普通待办工作台和办事门户交给页面技能；明确要求宜搭原生大屏时使用 yida-datav。"
license: MIT
metadata:
  audience: developers
  workflow: yida-development
  version: 2.0.0
  tags:
    - yida
    - dashboard
    - code-canvas
    - executive-report
    - data-visualization
---

# 宜搭数据看板（Dashboard）与数据大屏

## 核心定位

编写卡片前，用 `use_skill("yida-analysis-query", "核对卡片数据源、字段和聚合查询结果")` 加载查询技能，读取真实数据源和字段，校验并查询统计配置。页面继续通过卡片 API 读取和展示数据。

可编程分析卡片、多图组合、指标设计、导出、时间选区与下钻，先读 [可编程卡片设计与交互](references/programmable-cards.md)。先按[多卡页面排布](references/structure-and-layout.md#多卡页面排布)确定阅读顺序和每卡跨度，再生成源码。多页面设计先写差异矩阵，按该参考文档的“多页面差异与分析闭环”验收，不能仅换颜色与标题。

用户要求雷达、词云、箱型、面积、饼图等丰富卡片时，继续读其中的[图表组件库与数据契约](references/programmable-cards.md#图表组件库与数据契约)。用 `analysis-metric`、`analysis-chart`、`analysis-echarts` 组件模板按分析任务组合；每卡独立数据集与查询，一卡通常 1–3 个相关图形，页面负责布局。高级模板有 19 种图形配方和自定义 option 入口，不是整页模板或平台展示枚举。

本技能决定看板展示哪些指标、如何组织图表、筛选后怎样查询以及如何验收。按业务需要配置后续操作和分享入口：

- 页面容器、状态、筛选、响应式、副作用：`yida-canvas-custom-page`。
- Canvas 真实数据：`yida-canvas-data-binding`。
- 常规图表：`yida-rechart`。
- 只有用户明确要求 ECharts、需要复杂 ECharts `option`/扩展系列，或维护已有图表时，才使用 `yida-chart`。

## 搭建入口

经营总览运行 `openyida sample openyida-page-template dashboard-overview`，将生成组件合并进 Canvas 页面。依次填入筛选、关键指标、主分析、辅助对照和明细插槽，保留每张卡独立数据绑定。主图与对照按 2:1 排列，窄容器按阅读顺序堆叠。数据大屏按目标分辨率和阅读距离设计布局。

先按[主题配色](references/theme-presets.md#从项目主题落实到图表)确定主系列、对照、分类与状态，再为每张卡写一句业务问题，确定标题、数值单位、时间范围、比较对象与操作结果。按[视觉与交互验收](references/programmable-cards.md#视觉与交互验收)检查首屏和实际操作，再交付。

## 何时触发

- 已确认的经营分析、指标比较、趋势判断或实时监控需求。
- 现有数据看板的指标卡截图、分析分享或派单闭环。

按页面主任务判断，不按名称触发：综合工作台由 `yida-canvas-custom-page` 实现，可包含业务分析、洞察与快捷操作；这些区块按 PRD 组织，常规图表使用 `yida-rechart`。含图表、管理者身份或隐藏导航不足以触发整页 Dashboard 流程；经营分析本身为页面主任务时使用本技能。首页选择遵循 [首页按任务选择](../yida-requirement-analysis/references/experience-groups.md#首页按任务选择)。

用户选择原生报表页面时使用 `yida-report`；自定义页面中的统计图表配置卡片查询 API，再按“图表路由边界”选择 `yida-rechart` 或 `yida-chart`。

## 页面承载

- 数字大屏、数据大屏、驾驶舱和实时监控页面默认使用自定义页面，由 `yida-canvas-custom-page` 创建页面源码并发布。`screen` 只表示自定义页面的展示场景。
- 仅在用户明确要求宜搭原生大屏时加载 `yida-datav`，选择原生承载；先核实目标平台的原生大屏能力和操作入口，沿用用户指定的承载方式。
- 报表或聚合表可以作为自定义大屏的数据来源，数据来源不改变页面承载类型。

## 默认交付物

1. 按分析问题选择版式；经营简报、预算对账、时间探索和明细工作台可以采用不同结构。控制塔只用于匹配的监控任务，见 `references/structure-and-layout.md`。
2. 真实数据绑定：聚合指标走报表/聚合结果，明细走分页查询；禁止前端拉全量后聚合。
3. 视觉主题和信息层级，见 `references/theme-presets.md`。先读取应用当前主题与项目设计，已有主题直接沿用；尚无主题时按共享主题选择规则比较候选。平台预置主题使用应用 `--theme`，自定义色盘使用应用级主题 CSS 文件，页面只消费运行时变量。大屏的图表、地图、筛选和浮层一起配套，不因“大屏”自动改为深色科技风。
4. 筛选与图表联动；控件必须受控并真实改变下方数据。
5. 用户需要派单时接入：`saveFormData → 集成自动化 → 待办2.0 ConnectorCall`。
6. 用户需要截图分享时接入真实能力；截图排除操作按钮，不放无实现的分享入口。
7. PC / 平板 / 手机响应式。
8. 隐藏导航时的组织内分享 URL；需要页面内导航壳时调用 `yida-nav-shell`。
9. loading / empty / error / freshness 状态与 1–3 条业务洞察。

## 实现边界

| 信号 | 处理 |
| --- | --- |
| 表单/报表/连接器数据进入 Canvas | `yida-canvas-data-binding`，用同源 HTTP 数据桥 |
| 用户明确要求 ECharts 或提供 ECharts option | `yida-chart` |
| 地图、桑基、graph、custom series 等 Recharts 不覆盖的复杂图 | 明确说明原因后使用 `yida-chart` |
| 单个原生统计报表 | `yida-report` |

维护平台 JSX 组件页面时看到的 `.oyd.jsx`、`renderJsx`、`didMount` 片段属于平台实例桥写法，只能作为对应运行时参考。

## 交付流程

```text
[Step 1] 确定每页分析问题 → 对应指标、数据粒度、角色与下一步动作；不固定维度数量
   ↓
[Step 2] 数据契约 → appType/formUuid/fieldId/report/connector endpoint
   ↓
[Step 3] 需要派单时创建“看板派单触发表”并配置集成自动化
   ↓
[Step 4] 用 yida-design 决定 dashboard/screen、主题、Shell、Archetype
   ↓
[Step 5] 按已确认的设计编写数据看板或数据大屏源码，可复用 dashboard-overview 示例
   ↓
[Step 6] 用 hooks 实现筛选、轮询、截图、hash/导航与 cleanup
   ↓
[Step 7] 常规图表交 yida-rechart；仅命中 ECharts 条件才交 yida-chart
   ↓
[Step 8] compileCanvasLocal 快检；在用户授权范围内发布并回读 Schema
   ↓
[Step 9] 保留应用导航；仅用户明确要求全屏展示或沉浸式页面时隐藏。验收 URL、截图、真实筛选、下钻和所需动作
```

自定义页面入口：

- 页面目标、指标、区块和交互沿用主流程已确认的业务要求，主题、布局和视觉状态沿用应用设计；已有 `prd.md`、`design.md` 时读取对应内容。`page-spec.json` 只作为生成器需要时的派生输入。
- 主题与配色统一由 `yida-design` 确定，沿用已确认的项目设计；不得按业务关键词套固定看板色盘。
- 用户强调“大屏 / 指挥舱 / 实时监控”时使用 `screen` 场景；普通数据看板使用 `dashboard` 场景。
- `.canvas.jsx` 编译与发布细节以 `yida-canvas-custom-page` 为准；不要把 `openyida check-page`、`.oyd.jsx` 或 `renderJsx` 写成默认步骤。

## 数据与派单边界

### 真实数据

- KPI、趋势和占比通过可编程卡片查询 API 或已验证的服务端聚合接口计算。
- 明细查询必须分页；不得拉全量后 `reduce` 冒充生产聚合。
- 使用 `YidaCodeCanvas` 组件实现的页面使用 `dataBinding` + `DataBridge` + 外层 yida JS-API 桥；只有桥不可用时才降级同源 `fetch`，并保留错误态与 cleanup。
- 不得在 `YidaCodeCanvas` 组件内使用 `this.dataSourceMap`；连接器代理转 `yida-canvas-data-binding`。
- demo/seed 只能用于离线预览，并明确标记；真实交付无数据时展示真实空态。

### 派单

需要派单时固定使用：

1. `yida-create-form-page` 创建“看板派单触发表”，至少包含
   `subject` / `executor` / `description` / `dueTime` / `priority` / `priorityNum`。
2. `openyida integration create ... --events create` 配置待办2.0 ConnectorCall。
3. 前端只写触发表；连接器鉴权和调用留在后端集成自动化。

`priority` 连接器入参必须来自 NumberField `priorityNum`（10/20/30/40），不能直接透传 SelectField/RadioField。不得把工作通知包装成真实待办。

## 自定义页面实现纪律

1. 使用 `YidaComp` React 函数组件和 hooks；不使用 `_customState` / `forceUpdate`。
2. `useEffect` 注册的轮询、键盘、resize、hash、截图资源或图表副作用必须 cleanup。
3. 筛选、周期切换、Tabs、刷新按钮均为受控状态，并真实驱动列表/KPI/图表派生数据。
4. 所有数据请求都有 loading / error / retry；静默刷新保留旧数据。
5. 所有可见按钮必须有真实 handler 或显式 disabled。
6. 提供截图按钮时必须可用，并在截图时用 class/属性排除自身。
7. 移动端 KPI 改 2 列或横向滚动，图表纵向堆叠。
8. 隐藏应用导航后需要跨模块切换时，交 `yida-nav-shell`，默认用 React `useState` / hash。

## 图表路由边界

### 默认：`yida-rechart`

以下图表默认调用：

```text
use_skill("yida-rechart", "在自定义页面看板中实现常规业务图表")
```

- 折线、面积、柱、条、饼/环、组合图。
- 常规 tooltip、legend、响应式容器、主题色和数据格式化。
- KPI 趋势、区域营收、渠道贡献、客群分布、排行与同比环比。

### 例外：`yida-chart`

只有出现以下任一信号时调用：

```text
use_skill("yida-chart", "实现明确要求的 ECharts 或维护旧 native 图表")
```

- 用户明确说 ECharts。
- 用户提供或要求维护复杂 ECharts `option`。
- 地图、桑基、graph、custom series、复杂 visualMap 等 Recharts 不覆盖能力。
- 维护已有普通自定义页 / native ECharts 页面。

不要仅因“看板里有图”就调用 `yida-chart`。

## 平台 JSX 组件维护注意事项

`.oyd.jsx` / `.oyb.jsx` / `renderJsx` / 平台 `Jsx` 组件页面，若现有页面依赖 `this.utils.yida.*`、`this.dataSourceMap`、`renderJsx`、`didMount` 等实例桥，维护时注意：

- 页面规范按平台 JSX 组件页面规则执行。
- 旧 ECharts 图表交 `yida-chart`。
- 本地使用 `.oyd.jsx`、`openyida check-page`、`openyida compile`。
- references 中的 `renderJsx` / `didMount` 片段仅供维护平台 JSX 组件页面。

## 严格禁止

1. 禁止生成与目标运行时不匹配的页面源码。
2. 禁止前端拉全量明细聚合 KPI。
3. 禁止 Canvas 使用 `this.dataSourceMap`、`this.utils.yida.*` 或平台 JSX 组件生命周期。
4. 禁止在前端直连钉钉 OpenAPI、硬编码 accessToken/Cookie/密钥。
5. 禁止把工作通知声称为真实待办。
6. 禁止 mock/seed 数据冒充真实交付。
7. 禁止无 handler 的按钮。
8. 禁止常规图表无条件路由 `yida-chart`。

## 参考文档

| 文档 | 何时读 |
| --- | --- |
| `references/structure-and-layout.md` | 设计 Dashboard 层次、Canvas 组件树和响应式 |
| `references/theme-presets.md` | 选择主题、色板和图表视觉强度 |
| `references/interaction-patterns.md` | 派单、搜人、截图、marquee、短链；旧普通页代码仅作维护参考 |
| `references/pitfalls.md` | 发布前检查数据、连接器、截图与平台 JSX 组件页面兼容问题 |

## 验收

- Canvas 本地编译通过，依赖只包含白名单模块。
- 发布后回读到 `YidaCodeCanvas` 与非空 `runtimeCode`。
- 至少一个 KPI/列表/图表来自真实数据契约；否则标记 draft。
- 筛选、刷新、移动端、截图、空/载/错态实际可用。
- 画布、卡片、图表、地图、控件和浮层符合应用主题；分类色、数值渐变与状态色分别核对，同一业务对象跨图同色。主题切换后重新检查，未实测时保留视觉待验收状态。
- 常规图表已使用 `yida-rechart`；使用 `yida-chart` 时交付说明明确命中了哪条 ECharts 例外。
- 需要派单时，真实待办 ConnectorCall 和字段映射验证通过。
- 隐藏导航时，最终组织内 URL 保留 `isRenderNav=false`。
