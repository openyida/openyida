---
name: yida-report
description: "只读查询报表数据集和物理字段，创建或配置宜搭原生报表，支持图表、表格、指标、筛选器和可编程数据卡片。用于用户选择原生报表页面的任务；自定义页面的数据分析交给页面或看板技能。零值隐藏默认关闭，仅按用户明确要求隐藏数值、全零分类或图例。"
---

# 宜搭原生报表技能

本技能操作原生报表页面及其中的图表和筛选。需要可编程数据卡片时加载 `yida-programmable-card`，按原生报表或 CodeCanvas 的接入方式处理卡片数据和源码。

配置图表时填写真实查询元数据中的 `cubeCode` 和字段编码；`formUuid` 不替代图表的 `cubeCode`。`sample openyida-page-template analysis-card-config` 输出原生报表配置，替换数据集和字段后使用 `create-report`。

各类图表的 `aliasName` 都是用户可见的字段名称，按真实业务字段和用户语言填写；中文业务使用“商品品类”“库存金额”等名称。替换示例字段时同步替换显示名，保留用户已自定义的名称。字段身份、显示名与查询结果 key 的区别见[字段命名](../../references/report-field-config-guide.md#字段身份与显示名称)。

### 图表高度与主题 CSS

- 一行共 6 列。两图并排写 `"w": 3`，整行写 `"w": 6`。默认省略 `h`，让工具根据图表类型、分组数、标签、标题和列宽估算高度。只有需要固定行数时才写 `h`，例如 `"h": 30` 表示 30 格，不是 30 像素。
- 新建报表的内容区宽度不超过 700px 时，卡片从上到下排成一列。切换筛选条件不会重新计算行数。向旧报表追加图表时，只计算新增图表的高度，保留原页面样式。
- 漏斗图要按业务顺序展示。已有“01 曝光、02 点击、03 支付”这样的阶段字段时，在 `xField` 中写 `"orderType": "ASC"`。只有中文名称时，先确认排序字段，按名称升序可能打乱转化顺序。
- 可编程卡片的图形由 JSX 绘制。用 `layoutHint.kind` 告诉工具按哪种图形估算高度，详见[卡片高度](../yida-programmable-card/references/native-report.md#卡片高度)。
- 用 Token CSS 的 `--pod-card-padding` 调整卡片内边距。内边距改为 24px、标题区高 56px 时，在图表配置中加 `"layoutHint": { "padding": 24, "headerHeight": 56 }`。这两个数只用于估算，不会修改主题。不要给所有卡片或画布统一设置固定高度，也不要用 `overflow: hidden` 隐藏溢出的内容。

### 筛选器设置

- 自动生成筛选器：省略 `filters`。
- 不生成筛选器：传 `filters: []`。
- 自己配置筛选器：传配置对象数组。`null`、字符串或其他类型会在创建前报错，按返回的 `filters` 或 `filters[i]` 路径修正；不会自动改成另一种配置。
- 自动生成的同名筛选器会加上图表标题，仍重名时追加序号；各筛选器只联动原数据源。多数据集建议使用订单区域、回款区域等业务名称，并分别填写 `linkTo`。

## 适用范围

- 原生报表转原生 DataV 大屏、或同时搭建两端用于对照时，通过 `use_skill` 加载 `report-to-native-datav` 编排，本技能负责源报表与查询证据。

- 不得把不支持、冲突或状态不确定的任务改走 `create-report` 写入，不得按标题、组件类型或数组位置 adopt、猜 report/chart/filter ID。
- 只有报表目标明确属于当前普通 OpenYida 资源时，以下示例、stdout/stderr 和返回行为才按本技能契约使用；所有权不明确时零远端写。

应用主题的页面与图表外观按 [主题外观配置](references/schema-builder-details.md#应用主题的页面与图表外观) 操作，核对默认风格、CSS 作用域和旧主题兼容。

## 严格禁止 (NEVER DO)

- 不要在前端直接聚合表单数据；本技能的原生报表使用 `getDataAsync.json` 或 `getCacheData.json` 获取服务端聚合数据
- 不要编造 `reportId`、`datasetId`、`fieldId`，必须从报表 Schema 或 URL 中提取
- 本技能负责原生报表，原生可编程卡片保留宿主的 ECharts 默认源码；自定义页面高级图表默认使用 `yida-rechart`，明确需要 ECharts 时使用 `yida-chart`
- 普通自定义页面的卡片接入由 `yida-programmable-card` 指引；用户要求沿用指定原生报表的数据或接口并重做 UI 时加载 `yida-report-to-custom-page`。页面编写和发布由 `yida-canvas-custom-page` 负责
- 不要用 shell heredoc、`cat`/`echo`/`printf`/`tee` 或重定向生成报表配置 JSON
- 不要把其他应用的 `REPORT_xxx`、`prdId/topicId`、`cid` 复制给当前应用的 ECharts 页面

## 严格要求 (MUST DO)

- **创建/发布前必须确认**：执行报表创建或发布操作前，必须向用户展示报表配置摘要（图表类型、数据源、字段映射），获得用户明确同意后再执行
- 用户选择原生报表页面时使用本技能；页面中的统计区块由页面技能配置查询
- 参考官方示例时先确认 schema 证据：只有 `formType: "report"` 或组件树出现 `Youshu*` 报表组件时才按原生报表处理；`report` 标签但默认页是 `receipt` 或自定义页时，先判断是否只是数据准备页或看板页
- 调用报表数据 API 前必须确认 `reportId`、`cid`、`dataSetKey`、`filterKey` 来自当前应用真实报表 Schema
- 解析报表数据时必须处理 `data.rows` 为空的情况，避免页面崩溃
- 报表配置 JSON 需要落盘时，必须用结构化文件写入工具创建到 `<projectRoot>/.cache/openyida/<项目名或任务名>/`，例如 `<projectRoot>/.cache/openyida/pm/pm-report-team.json`；不要在仓库根目录、系统临时目录或 `.cache/` 顶层生成 `*-report*.json`
- 本技能不读写 memory，报表配置通过 `openyida create-report` 命令写入宜搭平台，不依赖跨会话的 memory 状态
- **零值隐藏默认关闭**。仅当用户显式要求“隐藏为 0 的数据／不显示零值／去掉全零分类或全零指标图例”时，才设置 `hideZeroValues: true` 或 `--hide-zero-values true`。普通创建报表、美化、隐藏空值、截图中存在很多 0，均不构成开启授权；空值与数值 0 必须区分。

## 适用场景

| 用户意图 | 触发条件 |
| --- | --- |
| 原生报表页面 | 用户选择创建或修改宜搭原生报表 |
| 读取报表聚合数据 | 调用 `getDataAsync.json` / `getCacheData.json` |
| 自定义页面的数据分析 | 普通分析默认使用可编程卡片；明确复用指定原报表数据或接口时使用 `yida-report-to-custom-page` |

## 触发条件

**正向触发**：

- “创建原生报表”“配置原生报表”“修改已有报表”
- 在原生报表中添加图表、表格、筛选或可编程数据卡片

统计口径由服务端计算。本技能配置原生报表资源；`yida-report-to-custom-page` 负责在自定义页面中复用指定报表的查询绑定。

## 磁贴布局

当前原生 PC 报表正文使用 **6 列栅格**：`w` 为 1–6 的整数，`x+w` 不超过 6，整行用 `6`，两张同级图并排用 `3+3`，`h` 为正整数。该约束用于外层磁贴，卡片内部分栏按组件契约配置。图表按配置顺序自动排布，省略尺寸时使用图表类型的默认值。多卡报表先按[看板布局](../yida-dashboard/references/structure-and-layout.md#多卡页面排布)确定卡片顺序，再写配置。

[门户快捷入口](../yida-create-portal/references/native-portal.md#快捷入口条目) `CC_PortalQuickEntryView` 可用 `layout.w:6` 表示满宽磁贴、`columnConfig.pcCount:"12"` 表示卡片内部十二分栏；后者不改变外层磁贴列数，也不作为报表图表宽度。

## 读取数据集与字段

新建报表的数据集与物理字段先通过只读 CLI 核实：

```bash
openyida report datasets APP_SOURCE --keyword "业务表单名称" --page 1 --page-size 50 --json
openyida report fields APP_SOURCE CUBE_CODE_FROM_DATASETS --json
```

用数据集回执的 cubeCode 和字段回执的 fieldCode/dataType 组织配置；hasMore=true 时继续下一页，日期按返回的 timeGranularityType 选择。命令不创建或修改报表；已有原生报表仍按下文 inspect/configure 和原有创建/追加流程处理。

## 使用公式

涉及计算表达式时，通过 `use_skill` 加载统一的 `yida-formula`，按其中的公式规则和示例配置。本技能提供当前数据集的真实字段、分组与聚合设置，以及报表配置保存和查询入口；表达式保存细节见 [数据集表达式](../yida-formula/references/expression-formats.md#数据集表达式)。

## 编辑已有原生报表

1. 执行 `openyida report inspect <appType> <reportId> --json`，根据所属页、容器、标题、类型和位置确认唯一图表，记录其 `cid` 与报表 `revision`。遇到同名且不能确定目标时先澄清。
2. 将变更单保存到项目 `.cache/openyida/<任务名>/edits.json`。下例修改第一张图的中文标题并与第二张图交换位置。替换所有标识、版本和坐标。可修改已有语言的标题、`showComponentTitle` 和六列网格的 `x/y/w/h`。每个 cid 只出现一次，保留未指定属性。

```json
{
  "appType": "APP_XXX",
  "reportId": "REPORT_XXX",
  "expectedRevision": 1790000000000,
  "changes": [
    { "cid": "cid_a", "title": { "zh_CN": "区域成交金额" }, "layout": { "x": 3 } },
    { "cid": "cid_b", "layout": { "x": 0 } }
  ]
}
```

3. 先执行 `openyida report edit <appType> <reportId> --file <edits.json> --dry-run --json`，核对变更范围，确认后去掉 `--dry-run` 保存。移动后按最终布局校验边界和重叠。
4. 用户明确要求删除时，用 `{"cid":"cid_b","remove":true}` 替换该图的修改项。删除默认保留空位，需要填补时在同一单中调整留存图位置。预览后核对待删图表，保存时附加 `--confirm-remove cid_b`，多项用逗号分隔，必须与删除集合完全一致。受管任务仅支持预览删除。保留至少一张图，存在未解决的外部引用或孤立筛选器时先处理依赖。
5. 保存后确认 `readbackVerified` 和 `runtimeQueryVerified`，并核对使用页的图表和筛选效果。无变化时 `mutationPerformed=false`。遇到过期版本、未确认的保存、回读或查询失败，重新 inspect 并对照原变更，不重复提交旧文件。

## 按用户明确要求动态隐藏零值

仅支持原生柱状图／条形图 `type: "bar"`（`YoushuGroupedBarChart`）。创建或追加时，在该图表配置上显式设置 `"hideZeroValues": true`；省略或设为 `false` 保持现有显示。其他图表类型不得照搬该配置，不得绕过 CLI 校验手写接口。

**先确认展示范围**：用户只说“隐藏零值／去掉这些 0”而没有说明分类轴和图例时，通过 `ask_human` 分别确认“全零分类是否保留在分类轴上”和“全零指标是否保留图例”，不要擅自把三种行为一起开启。已有明确回答时直接执行，不重复询问。当前宿主有交互工具时使用该工具；受管 Local Agent 使用 `openyida agent ask-human --request-key <稳定业务键> --questions-file <相对路径> --json`，遵守其问题文件契约。缺少交互能力时用普通文字询问并等待答案；不把未回答当作同意。

| 配置 | 开启后的行为 | 默认 |
| --- | --- | --- |
| `hideZeroValues` | 隐藏 0 标签和提示项，保留分类轴与图例 | false |
| `hideZeroCategories` | 额外隐藏所有指标均为零或空的分类 | false |
| `hideZeroLegends` | 额外隐藏当前结果中全零或空的指标图例 | false |

后两个开关需要同时设置 `hideZeroValues: true`。用户明确“保留零售一、二部，只去掉 0”时，使用 `hideZeroValues: true, hideZeroCategories: false`，图例沿用已确认设置，未另行要求时保留。

已有报表先执行 `openyida report inspect <appType> <reportId> --json`，使用返回的真实 `cid`，查看 `hideZeroValues` 状态，再配置：

```bash
openyida report configure <appType> <reportId> <cid> --hide-zero-values true --dry-run --json
openyida report configure <appType> <reportId> <cid> --hide-zero-values true --json
# 明确保留全零分类和指标图例，只隐藏 0 标签／提示
openyida report configure <appType> <reportId> <cid> --hide-zero-values true --hide-zero-categories false --hide-zero-legends false --json
# 用户明确要求同时隐藏全零分类和全零指标图例时
openyida report configure <appType> <reportId> <cid> --hide-zero-values true --hide-zero-categories true --hide-zero-legends true --json
# 用户要求恢复显示时
openyida report configure <appType> <reportId> <cid> --hide-zero-values false --json
```

每次查询返回后，按已确认开关处理。某指标在其他分类有非零值，即使启用隐藏全零图例也仍保留其全局图例。后续查询返回非零值会自动恢复，负数也保留。处理发生在服务端聚合之后，不修改源数据、聚合方式或字段绑定。查询范围、分页和原生缓存会影响本次返回的数据；它不表示全库永远没有非零值。已有图表 configure 时，省略的分类／图例开关保留当前已确认值；更改展示范围应显式传 true／false，关闭主开关会同时复位后两个开关。

若返回 `REPORT_ZERO_VALUES_CUSTOM_HOOK`，表明已有自定义“返回数据处理”代码，CLI 会在写入前停止，不得通过关闭开关、追加图表或重新创建报表覆盖该代码。其他保存或回读失败先 inspect 当前目标，不自动重放写入。详见 [零值隐藏配置与验收](references/zero-values.md)。

## 异常处理

| 异常场景 | 处理方式 |
|---------|----------|
| reportId/datasetId 不存在 | 不得编造，必须从报表 URL 或 Schema 中提取 |
| 报表数据 rows 为空 | 必须处理空数据情况，显示"暂无数据"而非页面崩溃 |
| 前端直接聚合表单数据 | 改用服务端聚合；原生报表走报表接口，独立卡片走 V2 查询 API |
| `REPORT_LAYOUT_INVALID` | 按 `details.issues` 逐项修正宽高，重新读取配置确认修改生效 |
| `REPORT_METADATA_FIELD_NOT_FOUND` | 核对报表数据集真实字段；表单 `get-schema` 中存在的字段仍需报表查询验证 |
| 返回 `partial:true` 或 `residual.reportId` | 按 `nextAction` 检查既有报表，遵守 `retrySafe`，保留已有资源 |
| 配置编辑返回 `old_string not found` | 重新读取实际文件后修改，确认编辑成功再执行命令 |
| 其他命令失败 | 保留完整 `--json` 输出，按错误码定位；登录错误再检查登录态 |

报表命令的 JSON 输出应完整读取，不用 `head`、`tail` 截断错误及恢复信息。

---


## 概述

本技能负责创建、配置宜搭原生报表，包括数据源、图表、筛选、布局和发布回读。

---

## 核心架构

```
宜搭表单（数据源）
    ↓ 数据写入
宜搭原生报表（服务端聚合并展示）
```

原生报表在自己的页面展示聚合结果。自定义页面默认由可编程卡片查询提供数据；明确沿用已有报表数据或接口时，使用 `yida-report-to-custom-page`。两种路径都由页面与图表技能编写展示和交互。

---

## 报表 API 详解

### 接口地址

```
POST /alibaba/web/{appType}/visual/visualizationDataRpc/getDataAsync.json
```

### 关键参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `pageName` | String | 是 | 固定值 `"report"` |
| `prdId` | String | 是 | 报表的 prdId（从报表 URL 中获取） |
| `cid` | String | 是 | 报表组件 ID（如 `YoushuTable_mmx9ha6ar`） |
| `cname` | String | 是 | 组件名称（如 `"按状态统计"`） |
| `className` | String | 是 | 组件类名（如 `"YoushuTable"`、`"YoushuSimpleIndicatorCard"`） |
| `dataSetKey` | String | 是 | 数据集 key（表格用 `"table"`，指标卡用 `"youshuData"`） |

> 📖 请求示例、返回数据结构、数据解析方法、常见风险（8条）、聚合函数、常见问题详见 [references/report-api-guide.md](references/report-api-guide.md)，按需读取。

---

## 原生报表 Schema 构建（vc-yida-report）

### 概述

宜搭原生组件库本身包含更多组件，但 OpenYida CLI 只开放已经接入并纳入确定性契约的类型。未知类型、未探测类型和缺失 `type` 均会在远端写入前失败，绝不静默回退成柱状图。Agent 应通过 `openyida create-report` 传入结构化图表配置，由 CLI 内部构建并发布 Schema，不要尝试读取或手写 `build-yida-report-schema.js`。

<!-- runtime-supported-chart-types: analysis, bar, calendarheatmap, combo, funnel, gauge, indicator, line, map, pie, pivot, table -->

- **组件库地址**：`//g.alicdn.com/code/npm/@ali/vc-yida-report/1.0.101/pc.js`
- **全局挂载**：`window.YidaReport`
- **创建入口**：`openyida create-report <appType> "<报表名称>" <配置JSON文件路径> --json`
- **字段配置参考**：[`report-field-config-guide.md`](../../references/report-field-config-guide.md)

编辑配置时可执行 `openyida create-report <appType> "<报表名称>" <配置文件> --check --json`：校验结构、卡片源码编译、六列布局和真实 cube 字段，不创建或保存报表；元数据检查需要登录。普通创建执行同一预检，未改配置无需重复检查。预检结果 `runtimeQueryVerified=false`，不能替代保存后的逐图查询验收。

`openyida sample openyida-page-template analysis-card-config --output <配置文件> --json` 返回文件路径和结构/源码校验结果；导出时的占位数据集与字段仍需绑定真实元数据，不代表运行查询已验证。

### 组件总览

| 组件名 | 中文名 | 构建函数 | 类型 |
|--------|--------|---------|------|
| `YoushuSimpleIndicatorCard` | 指标卡 | `buildSchema.simpleIndicatorCard()` | KPI 展示 |
| `YoushuLineChart` | 折线图 | `buildSchema.lineChart()` | 图表 |
| `YoushuPieChart` | 饼图 | `buildSchema.pieChart()` | 图表 |
| `YoushuGroupedBarChart` | 分组条形图 | `buildSchema.groupedBarChart()` | 图表 |
| `YoushuFunnelChart` | 漏斗图 | `buildSchema.funnelChart()` | 图表 |
| `YoushuGauge` | 仪表盘 | `buildSchema.gauge()` | 图表 |
| `YoushuComboChart` | 组合图 | `buildSchema.comboChart()` | 图表 |
| `YoushuCalendarHeatmap` | 日历热力图 | `type: calendarHeatmap` | 图表 |
| `YoushuMap` | 地图 | `type: map` | 图表 |
| `YoushuCrossPivotTable` | 交叉透视表 | `buildSchema.crossPivotTable()` | 表格 |
| `YoushuTable` | 基础表格 | `buildSchema.table()` | 表格 |
| `YoushuPageHeader` | 页面标题栏 | `buildSchema.pageHeader()` | 布局 |
| `YoushuTopFilterContainer` | 顶部筛选容器 | `buildSchema.topFilterContainer()` | 筛选 |
| `YoushuSelectFilter` | 下拉筛选器 | `buildSchema.selectFilter()` | 筛选 |

上表中的图表/表格类型与 runtime capability registry 一致；页面标题和 select 筛选器是 CLI 已接入的辅助组件。雷达、普通热力、词云、数字卡等未注册 widget 即使存在于设计器组件库，也不得传给 CLI。

### Schema 构建细节参考

普通报表创建优先使用 `openyida create-report <appType> "<报表名称>" <配置JSON文件路径> --json`，由 CLI 内部构建并发布 Schema。机器调用必须保留 `--json`，以便在远端已经写入但回读不一致时读取安全的恢复信息。需要查看构建函数、组件示例、settings 字段或完整页面组合示例时，再读取 [references/schema-builder-details.md](references/schema-builder-details.md)。

---

## 报表 Schema 构建关键规则（chart-builder.js）

同一报表用指标、趋势、结构和明细回答不同问题。显式显示业务零值，缺失数据另作说明。验证报表主题下的轴标签、图例、表头以及刷新、导出图标的可读性和实际行为。

### 命令调用格式

```bash
openyida create-report <appType> "<报表名称>" <配置JSON文件路径> --json
# 配置文件路径示例：.cache/openyida/<项目名或任务名>/<报表名>-report.json
```

> 配置 JSON 先用 create_file / Write / file edit tool 创建。上方路径默认从 OpenYida project 工作目录执行；从 workspace 根执行命令时传 `project/.cache/openyida/<项目名或任务名>/<报表名>-report.json`。

**⚠️ 第二个参数是报表名称，必须使用业务含义的中文名称**（如"任务管理数据报表"），不要传 formUuid。

对 `REPORT_SCHEMA_READBACK_MISMATCH` 等 post-create failure，同时读取顶层 `sideEffectState`、`residual`、`retrySafe`、`nextStep` 以及兼容字段 `details.nextAction`。若返回 `partial=true`、`residual.owned=true`，立即把 `residual.appType + residual.reportId` 锁定为本 task/run 唯一报表目标。即使更换配置文件、标题、prompt 或进入恢复轮次，也禁止再次执行 `create-report`，禁止按名称猜资源，禁止自动删除、隐藏或创建同名 display 页面掩盖残留。

先且只先执行一次 `openyida report inspect <residual.appType> <residual.reportId> --json`。只有 inspect 证明原报表身份正确、已有组件集合明确，并且能够确定性算出尚未写入的 owned 图表时，才允许用 `append-chart` 修复同一个 `residual.reportId` 并再次 readback；不能证明安全增量或当前 CLI 没有对应 update/repair 能力时，必须停止并交付完整 residual、mismatch 和 nextStep，不能重新创建。

恢复和最终交付只能使用 create/inspect 返回的 `workbenchUrl`（兼容读取 `url`）；禁止自行拼接 `/{appType}/report/{reportId}`。单独交付原生报表时使用 `/{appType}/workbench/{reportId}`，完整应用仍交付应用首页 `/{appType}/workbench`。

<!-- owned-residual-contract:start -->
```json
{
  "when": "partial=true && residual.type=report && residual.owned=true",
  "createReportAllowed": false,
  "inspect": {
    "commandId": "report.inspect",
    "appTypeSource": "residual.appType",
    "reportIdSource": "residual.reportId",
    "maxAttempts": 1
  },
  "allowedRepairCommands": ["append-chart"],
  "repairReportIdSource": "residual.reportId",
  "deleteAllowed": false,
  "unsafeRepairFallback": "stop_and_report_residual"
}
```
<!-- owned-residual-contract:end -->

### cubeCode 格式规则

报表引擎的 `cubeCode` 使用**下划线**分隔，而 `formUuid` 使用**连字符**分隔。代码中 `normalizeCubeCode()` 会自动转换，但配置文件中建议直接使用下划线格式：

```
formUuid:  FORM-AB4ACB9DD12C470D82047E05CDC19166CJSU
cubeCode:  FORM_AB4ACB9DD12C470D82047E05CDC19166CJSU  ← 连字符替换为下划线
```

### 配置文件字段格式

推荐使用**结构化格式**（`xField`/`yField`），而非简化的 `fields` 数组格式：

```json
{
  "reportName": "任务管理数据报表",
  "formUuid": "FORM-xxx",
  "charts": [
    {
      "title": "按优先级分布",
      "type": "pie",
      "cubeCode": "FORM_xxx",
      "xField": {
        "fieldCode": "selectField_xxx",
        "aliasName": "优先级",
        "dataType": "STRING",
        "aggregateType": "NONE"
      },
      "yField": [
        {
          "fieldCode": "pid",
          "aliasName": "数量",
          "dataType": "STRING",
          "aggregateType": "COUNT"
        }
      ]
    }
  ]
}
```

### 各图表类型的字段配置

| 图表类型 | 必填字段 | 说明 |
|---------|---------|------|
| `indicator` | `kpi`（数组） | 每个 kpi 字段需要 `fieldCode`、`aliasName`、`aggregateType` |
| `pie` | `xField`（单个）+ `yField`（数组） | xField 为分类维度，yField 为数值度量 |
| `bar`/`line`/`funnel` | `xField`（单个）+ `yField`（数组） | `bar`/`line` 可选 `groupField` 分组 |
| `calendarHeatmap` | `xField`（日期）+ `yField`（数值） | 日期字段建议显式 `dataType: DATE`、`timeGranularityType: DAY` |
| `map` | `locationFields`（地域层级）+ `valueField`（数值） | 地域字段按省/市/区顺序传入，数值通常使用 `pid + COUNT` |
| `table` | `columnFields`（数组） | 每列一个字段对象 |
| `combo` | `xField` + `leftYFields`/`rightYFields` 至少一组 | 柱线混合图，横轴和至少一个纵轴角色均为硬校验 |
| `gauge` | `valueField`（单个） | 可选 `assitValueField` |
| `pivot` | `columnList`（数组） | 交叉透视表 |

### 只读检查与绑定提取

创建或追加后使用 `openyida report inspect <appType> <REPORT_xxx> --json` 回读 `schemaVersion=V5`、`domainCode=tEXDRG` 的真实 Schema。输出包含 `url`、`workbenchUrl`、revision、组件 `cid`、`dataSetKeys`、`filterKeys`、`cubeCodes`、`fields`、`queryProbe`、RGL `layout`、`prdId`、`pageId` 及顶层 `runtimeQueryVerified`。只有严格 Schema 回读和所有真实图表查询均成功，才能宣称报表完成；字段缺失时保持 `null`/空数组，不得猜测。运行字段（包括 `css`、`lifeCycles`、`utils`）属于严格 readback 内容，不作为“设计器字段”全局忽略。

真实报表 E2E 必须使用独立 `OY_REPORT_` runId 与 marker，先只读证明 corp/app/预置数据和 owned 写入范围，并在首次写入前同步落盘脱敏 registry、acceptance manifest、完整既有 report ID/可用 identity 摘要与 baseline hash。create 响应只能登记为未拥有的 candidate；平台回读必须证明 reportId、title、marker、corp/app 精确匹配、ID 不在 baseline 且候选唯一，之后才允许登记 owned resource 和 cleanup。runtime marker 必须声明窄 `markerPath` 与精确 `markerValue`，只接受指定路径严格相等；platform、runtime、UI 三层机器断言通过后仍必须执行 exact-identity owned cleanup。无法证明安全删除时结果只能是 `cleanup_blocked` 并报告 residual，截图仅作辅助证据。

### fieldCode 运行时解析

`get-schema` 返回 `reportFieldCodeCandidates`，但候选不等于 cube 真实元数据。写配置前执行 `openyida analysis fields <appType> --cube-code <cubeCode> --json`，读取目标应用和数据源的实际字段树，使用节点返回的真实 `fieldCode`。关联表单字段尤其需要核对：表单中的关联组件 ID 不能直接当作报表分组或明细字段；元数据未提供对应字段时，说明数据源或关联建模缺口，保留业务要求，不编造字段或自动删去该维度。

元数据预检后仍需运行时验证。`create-report` 保存后必须逐图表调用运行时数据接口验证。若平台仅对 Select/Radio/Checkbox/Employee 等字段的 raw 与 `_value` 表示存在差异，CLI 只允许在同一个 `reportId` 内做一次候选切换并重新查询；不得新建同名报表，也不得全局忽略 metadata mismatch。

### dataSetModelMap 结构要点

报表引擎要求 `dataSetModelMap` 中每个数据集包含**两层字段定义**：

1. **`dataViewQueryModel.fieldDefinitionList`**：查询模型层，定义字段的 `alias`、`fieldCode`、`aggregateType` 等
2. **外层字段数组**（`xField`/`yField`/`fieldList`/`columnFields` 等）：展示层，每个字段对象包含 20+ 属性（`visible`、`isDimension`、`fieldKey`、`cubeCode`、`title`、`format`、`link`、`drillList`、`orderBy`、`measureType` 等）

两层都必须正确填充，否则报表图表会显示为空。

地域分布、订单日历等需求不得退化成普通柱/饼图：先从真实表单 Schema 取得地址拆分字段或 DateField，再分别使用 `map` / `calendarHeatmap`。既有报表反向分析时，以 `report inspect` 的组件名、cubeCode、字段角色和时间粒度为准，不按图表标题猜配置。

### userConfig 格式

报表引擎期望 `userConfig` 为**数组格式**（带 `ColumnFieldSetter` 配置器定义），而非简单对象格式：

```json
[
  {
    "name": "chartData",
    "title": "配置数据",
    "items": [
      {
        "setterName": "ColumnFieldSetter",
        "name": "xField",
        "title": "横轴",
        "setterProps": { "single": true, "showFormatTab": true }
      },
      {
        "setterName": "ColumnFieldSetter",
        "name": "yField",
        "title": "纵轴",
        "setterProps": { "showFormatTab": true, "showDataLink": true }
      }
    ]
  }
]
```

指标卡（`indicator`）的 `userConfig` 也是数组格式，`name` 为 `youshuData`。

### 可编程数据卡片

使用 `type: "analysis"` 时，加载 `use_skill("yida-programmable-card", "在原生报表中配置可编程数据卡片")`，按[原生报表接入](../yida-programmable-card/references/native-report.md)编写 `renderCard.source`，沿用报表数据配置、筛选和下钻。

本技能负责图表配置确认、`create-report`、`append-chart` 与保存回读；卡片技能负责数据契约、展示源码、交互和卡片验收。更新已有卡片前读取并备份配置和源码。
