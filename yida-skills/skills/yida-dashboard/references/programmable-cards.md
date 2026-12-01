# 可编程分析卡片：设计、运行与验收

可编程数据卡片用 React 源码组合指标、图表、表格和交互。自定义页面使用 `YidaAnalysisCard` 配置查询，原生报表使用 `YoushuAnalysisCard` 接收平台提供的数据与事件。统计和权限由平台处理，页面源码控制展示。

## 分层

- 平台层：应用上下文、服务端聚合、分页、权限、取消过期请求、原生报表筛选与下钻。
- 运行层：复用 CodeCanvas 的固定版本依赖资源；React 实例必须与渲染器一致。只加载实际导入的库，缓存并发加载，失败可重试。不能给每张卡插入一套 CDN script。
- 设计层：OpenYida 输出可读 JSX 模板；模板随页面保存，不能把大型业务模板作为转义字符串堆进 yida-ui，也不能把未固定版本的远程模板当运行依赖。
- 宿主层：报表、独立组件、AI 画布只适配数据与事件，不分别维护一套业务 UI。原生报表配置和独立 query 两条链路分别验收。

## 独立查询接口

自定义页面的筛选、分页、受限公式、日期粒度、缓存、异步轮询与服务端 CSV 导出，按[卡片查询 API](independent-query-api.md)编写。先核对目标环境 capabilities 与宿主 API，确认目标环境已提供 V2。

配置分组前，按该 API 的“读取真实查询字段”递归读取元数据，识别日期、下拉分组下的实际字段。协议 `dimensions` 不等于 Odin 元数据 `isDimension=true`；使用当前数据源的物理字段，不放开关联维度。交付前分别验证文本、日期、下拉与公式的真实查询。

## 先选叙事，再选图形

| 页面 | 主卡片 | 配套卡片 | 主要交互 |
| --- | --- | --- | --- |
| 经营总览 | 大数字与预算结构 | 分组排行、构成环图、精确表格 | 选择分组联动、刷新、CSV、下钻 |
| 趋势探索 | 面积/柱线图和时间选区 | 最新周期值、最高周期、选区数据表 | Brush、图表 Tab、时间范围回写服务端过滤 |
| 结构比较 | 水平对比条与选中项数据 | 份额、分布、指标切换 | 图表双向选择、清除选择、聚合分页表 |
| 经营报告 | 结论先行的组合图 | 关键指标、解释与数据表 | 图表/表格切换、下载图形、原生下钻 |

不为“丰富”塞入无意义图表。每张卡回答一个问题，卡内图表可组合，跨卡联动必须有明确共享筛选状态。

## 视觉与交互验收

- 首屏标题说清业务问题。主指标同屏显示数值、单位、时间范围，图例和轴解释颜色及数值；一张主图回答主要问题，辅助卡补充对照。先在普通访问页核对阅读顺序，再在手机宽度检查截断、留白、图例与触控区域。
- 用中性底色衬主系列；同一类别在同页使用相同颜色。对照、异常、选中态分别用文字、标记或形状辅助辨认。控件和卡片表面复用应用主题，图表色盘按设计统一配置。
- 配置了刷新或导出时，在卡片右上角使用标准图标并实际点击验证。配置了时间选区时，核对范围内的数值、表格及恢复全期；配置了下钻时，验证选中、查询下一层、路径和返回；使用筛选时，检查相关卡片更新和清空恢复。

## 页面、卡片与数据集的边界

- 页面拥有布局、页内 Tab 和共享筛选状态。是否使用卡片、卡片数量和图表组合由业务内容决定；使用多个卡片时，各实例独立管理查询和展示。
- 使用可编程卡片时，每张卡围绕一个业务问题组织图表。报表中每张卡是独立 `YoushuAnalysisCard` 节点，拥有唯一 cid/fieldId、自己的 dataSetModelMap 和 renderCard；Canvas 中每个独立卡片挂载自己的 Host/query/source。
- 不同卡片可以绑定不同源表/数据集与指标口径；不得把第一张卡的 rows/columns 默认传给所有卡。源码使用本卡片的字段别名、单位和格式；不要靠数组第一列猜业务含义。
- 跨卡关联显式声明源维度→目标字段映射；目标数据集没有该字段时显示不适用，禁止拼入无效条件或把两个不同口径总量相加。单卡刷新、错误、下钻和返回独立；页面全局筛选只作用明确登记的卡片。
- 图形由源码控制，不提供表格/排行/环形的“展示形式”选择器。已有 Schema 中的旧 view 只作为历史数据保留；当前宿主无源码时显示占位提示，创建配置不传 view 预设。
- 卡片服从宿主宽高，根节点 `width/max-width:100%; min-width:0; box-sizing:border-box`，内部使用容器响应式布局；不要用 100vw/100vh、页面固定宽度或整页 padding。长表在卡片内部滚动，整页由页面负责滚动。原生网格缩放时按实际卡宽重新排版，不只监听浏览器宽度。
- 按实际页面结构验收。存在多卡时验证各卡刷新、数据切换和设置互不影响；使用 Tab 时验证切换前后的数据与状态；按实际宽度检查内容和图形。设计器数据面板、源码、实际查询和渲染标题/单位必须一一对应。

业务需要两个独立数据集共享筛选时，可参考[双数据集共享筛选示例](linked-analysis-example.md)。该示例的两张卡片和区域筛选仅用于演示这一种组合。

## 多页面差异与分析闭环

丰富度取决于可解释的信息与分析路径，不以图表、卡片或颜色数量计分。生成前逐页写清：用户问题、数据粒度、主结论、比较基准、下一步动作；没有证据的目标、同比、异常和项目状态不得补造。业务线×月份汇总源记录不能标成项目明细。

用户要求多种风格的实验室时，先写差异矩阵再编码。以下是可编辑组合方向，不是固定整页模板：

| 分析任务 | 构图与组件 | 视觉方向 | 可发现的交互 |
| --- | --- | --- | --- |
| 经营简报 | 非对称开放数字、执行带、结论旁注 | 暖纸、葡萄色、黄铜；报刊字级、轻边界 | 每条业务显式“分析业务线”，展开月份与源记录 |
| 预算对账 | 预算/实际对比点图、差额贡献、对账表 | 白灰、墨色、陶橙；刻度、方角、紧凑密度 | 排序、月度下钻、导出当前结果 |
| 时间探索 | 主导双系列趋势、Brush、月份索引 | 深紫、薰衣草、青柠；大图与时间节奏 | 可见拖拽条、范围提示、业务筛选、月份汇总表 |
| 数据工作台 | 筛选侧栏、精确金额、聚合分页表 | 冷白、灰蓝；小圆角、紧凑控件 | 条件标签、清空、分页、图表联动 |

允许实验页显式使用不同局部主题；作用域限制在页面根节点，不覆盖全局品牌。普通同一业务应用仍保持设计一致。不同页面至少在主图形、构图、信息密度或操作方式上形成可观察差异；仅改背景、图标、标题而重复“指标行＋柱图＋环图”不通过。页面图标按任务选择并读回导航配置，不能默认全部用页面图标。

每个可点击图元必须有等效的键盘入口和可访问名称。下钻显示当前位置、下一层与返回；点击后不能只高亮，必须改变层级或更新关联聚合表。跨卡分析由父级持有共享筛选，所有受影响的查询都消费它：

```jsx
const filters = business ? [{ field: businessField, op: 'eq', values: [business] }] : [];
// 下游 Host query.filters = filters；关联聚合查询再叠加被选月份。
// 更换业务线时清空月份、分页、时间选区和旧记录。
```

区别三种动作：选中高亮、裁剪当前结果、服务端重查；界面说明真实范围。局部 Brush 不能宣称查询全库。合计仅汇总可加总指标；各月项目统计之和不能称为去重项目数。预算减支出叫预算差额，缺少业务依据时不称节省、超期或风险。

多页面交付分别核对首屏、主问题、数据口径与图标；至少真实走通一次“业务线 → 月份 → 源记录 → 返回”，一次跨卡筛选，一次清空恢复，一次分页或导出。截图必须呈现可比较的不同构图，并单独保存交互状态证据。组件模板继续以指标、图形、筛选与动作插槽为复用单位；业务页面只做组合示例。

## 指标与视觉

### 组件优先，页面只是组合示例

独立图表组件模板放在 `lib/samples/yida-custom-chart-comp`，整页和组合示例使用 `openyida-page-template`。用 `openyida sample yida-custom-chart-comp analysis-metric` 提取单个指标卡，用 `openyida sample yida-custom-chart-comp analysis-chart` 提取单个图表组件。复制进组合源码时将默认 `YidaComp` 分别重命名为 `MetricCard`、`AnalysisChart`，合并 import，最终只保留一个页面或卡片入口。模板由 CLI 提取源码后在编辑阶段组合。

| 组件 | 数据与展示参数 | 交互参数 |
| --- | --- | --- |
| 指标卡 | `title, value, unit, note`；可选 `prefix, baseline, baselineLabel, deltaLabel, higherIsBetter, series, seriesLabel, target, icon`；也可传已算好的 `delta`（小数比率） | `actions` 插槽、`onRetry`；loading/error；没有指标时显示 — |
| 趋势图 | `kind="trend"`；`rows, labelKey, valueKey`；时间升序、同一粒度 | 带缩略图的 Brush；受控 `range`/`onRangeChange(window, visibleRows)`；`null` 表示全区间 |
| 排行图 | `kind="ranking"`；服务端已排序分组结果 | `selectedKey`/`onSelect(rawRow)`；父级决定联动、下钻或聚合表切换 |
| 环形图 | `kind="donut"`；仅非负、非全零、可比较的份额 | 与排行共享 `selectedKey` 和原始行回调；不会自行拉数据 |

上述指标与轻量图表组件都有 `appearance="light|dark"`、`style`、loading/error；图表有 `height`、`onRefresh` 和 `actions`。类型只是起始源码，生成后可以替换图形、增加系列、SVG、Tab 和布局，不受枚举限制。下载/全量导出由动作插槽接入已验证能力，不预置无实现按钮。

```jsx
<MetricCard title="今日实收" value={dailyRevenue} prefix="¥" emphasis
  baseline={priorDayRevenue} baselineLabel="昨日" deltaLabel="较昨日" higherIsBetter
  series={dailyRevenueSeries} seriesLabel="最近七日实收走势" />
<AnalysisChart kind="trend" rows={monthlyRows} labelKey="month" valueKey="budget"
  range={range} onRangeChange={(next, visible) => { setRange(next); setVisibleRows(visible); }} />
<AnalysisChart kind="ranking" rows={businessRows} labelKey="business" valueKey="budget"
  selectedKey={selection?.business} onSelect={setSelection} />
```

父级在数据源/指标/时间粒度变化时重置受控 range 和 selection；联动跨不同粒度需要转换，不可共享索引硬套。组件只展示已授权聚合结果；服务端筛选、鉴权和下钻仍由 `analysis.api`/宿主提供。

### 指标卡的配色和对比

- 一组指标共用应用主题色。把 `emphasis` 留给一个主指标，配低对比装饰轮廓；次指标用默认白底或 `surface="tint"` 的主题浅底。用 `decoration="none"` 关闭强调卡的装饰。宿主已有外框时，指标内部沿用留白和圆角。
- 变化率使用同口径的前一个完整周期。传入 `baseline` 与真实周期名称，组件显示变化率和基准值。基准缺失时省略比较，基准为零或负数时只显示基准值与原因。
- 箭头表示数值变化方向，色彩表示业务好坏。实收、合格率用 `higherIsBetter={true}`，缺货、异常量用 `false`，中性指标省略此参数。小到四舍五入显示 0.0% 的变化标为持平。
- `series` 传入按时间升序的同口径实数序列，`seriesLabel` 写明时间范围。目标达成用真实 `target`。指标和单位紧邻，辅助图形放在数值之后，窄卡优先保留数值、单位和对比口径。

### 卡片操作层级

- 刷新等通用操作用右上角弱化图标，图标约 16px、点击区域至少 30–32px；触屏按需扩大至 44px。图标有可访问名称、悬停/键盘焦点提示、禁用与加载态。
- 图表/数据表使用紧凑分段切换，保持选中态；卡片没有第二种视图时不放切换。低频导出/下载放入更多菜单，只提供已接通的动作。
- 下钻支持图形点击和菱形层级向下箭头，当前层级与返回路径用文字标明。错误重试和关键业务操作保留文字。
- 图标优先使用宿主已有图标库。报表卡片可内联带来源与许可证的标准图标 SVG。普通工具栏与标题、图例和主要数据保持视觉层级。

### 图表组件库与数据契约

`openyida sample yida-custom-chart-comp analysis-echarts` 提取可编辑的高级图表组件。重命名默认组件为 `AdvancedChart`；`analysisChartOption(kind, data, config)` 只生成 option，不查询数据、不规定平台展示枚举。可以完全绕过配方传入自定义 option。指标卡继续用 `analysis-metric`，常规轻量图用 `analysis-chart`。

| 配方 | 必需数据 | 适合表达 |
| --- | --- | --- |
| line / area / bar | name + 指标；config.measures 定义多系列 | 趋势、量级、比较 |
| stacked-area / stacked-bar | 同单位且可相加的系列 | 构成变化；预算与支出不可直接叠加 |
| pie / donut / rose | name/value，非负、同口径 | 部分占整体；全零用空态 |
| radar | indicators(name/max) + series(name/values) | 多维轮廓；统一量程或明确归一化依据 |
| scatter / bubble | name/x/y；气泡另有非负 size | 关系、聚类；不暗示因果 |
| heatmap | x/y 分类 + cells[x索引,y索引,值] | 时间×类别的密度分布 |
| boxplot | name/values[下须,Q1,中位数,Q3,上须]，可配 outliers | 分布；声明样本范围、分位算法与须规则 |
| wordcloud | name/value，明确是词频还是业务权重 | 关键词概览；不拿词云替代精确排行 |
| treemap / sunburst | name/value/children 层级树 | 层级构成；不得虚构父子关系 |
| funnel | 同一转化链路按阶段排列的非递增人数 | 转化；分类排行不是漏斗 |
| sankey | nodes(name) + links(source/target/value) | 有依据的流向，核对流量守恒 |
| gauge | value 为0–100、name | 有明确分母的百分比进度 |

每张卡分别通过查询组件或原生 analysis 获得数据；图表库负责绘图，平台负责权限和聚合查询。换图形时保留已确认的查询口径。数据格式不满足所选图形时说明缺失项；演示数据单独标记，不掺入业务合计。箱型图使用服务端五数摘要或明确授权的完整样本，不用分页片段或几个汇总值猜分位数。

AI 可编程卡片宿主默认加载 ECharts 5.6.0，同一窗口共享资源。卡片源码使用 `import * as echarts from 'echarts'`，CLI 默认 `analysis-card-config` 模板也使用 ECharts。无源码的卡片显示“暂无数据分析编码”，不自动生成表格、柱图或指标卡。Recharts 和 antd 按源码导入加载，已有显式 Recharts 示例可继续使用。

普通 CodeCanvas 仍按导入加载资源。词云另加 `import 'echarts-wordcloud'`；完整高级组件示例包含该扩展。资源加载错误由宿主展示，源码负责查询的加载、错误、空数据和图表展示。

组件支持 ResizeObserver、卸载 dispose、点击回传原始行、dataZoom 回调、loading/error/empty 和动作插槽。点击回调由父级接入关联/下钻，图表库不会自动查询。option 用 useMemo 保持稳定；父级主题变更时提供实际颜色值，Canvas 图表不能直接消费 CSS var。正式交付逐图核对标题、单位、图例、原始数据及交互，不以“图形出现”代替数据验收。

组合时保留模板中的 ECharts import 和 `analysisChartOption`，合并 React import，默认导出改名后再写本卡业务适配层。例如已核实查询别名为 `business/budget`：

```jsx
function BudgetCard({ analysis }) {
  const option = useMemo(() => analysisChartOption('pie', analysis.rows.map(row => ({
    name: row.business, value: row.budget, raw: row,
  }))), [analysis.rows]);
  return <AdvancedChart title="业务线预算构成" note="当前查询范围 · 元"
    option={option} loading={analysis.loading} error={analysis.error}
    empty={!analysis.rows.length} onRefresh={analysis.refresh}
    onSelect={analysis.canDrill ? row => analysis.select(row) : undefined} />;
}
// 每个区块独立 Host；外包一个 min-width:0 的布局节点，防止 renderContent
// 返回 Fragment 时多个子元素直接进入父级 Grid、错占相邻卡片的格位。
<div style={{ minWidth: 0 }}>
  <Host query={budgetQuery} renderContent={a => <BudgetCard analysis={a} />} />
</div>
```

图元回调有等效键盘入口，且仅在支持下钻时调用 `select`；仅做关联时接页面共享筛选。时间必须按实际日期值或服务端时间字段排序，不能对 ISO 日期字符串直接 `Number()` 后排序。缺数值不填零，预算与支出不能堆叠成总额。复杂图形模板是组件起点，不是把所有配方同时塞进一张业务卡。

参考：[ECharts 数据变换](https://echarts.apache.org/handbook/en/concepts/data-transform/)、[ECharts 词云扩展](https://github.com/ecomfe/echarts-wordcloud)。

### 颜色与圆角基线

需要生成缺失套色或用户明确要求重新搭配时，使用 [图表配色 Skill](../../yida-chart-colors/SKILL.md) 的 `openyida chart-colors` 服务端接口。生成一次后将返回的真实色组作为卡片源码常量；`palette.recipe` 可直接传入 `analysisChartOption`。保留已有设计师套色及显式业务配色，不在渲染/取数时反复调用，也不自动重写应用主题。分类套色与热力等连续色阶分别使用对应模式。

- 分析页沿用应用主题的画布、卡片表面、品牌主系列、对照系列和状态色，见[主题配色](theme-presets.md#从项目主题落实到图表)。深色页面也从已确认主题读取配色，检查文字、坐标轴和图例的对比度。渐变与几何装饰按项目设计使用，不复制参考站点图片。
- 层级用背景和留白形成：卡片 12px、组合区 16px、控件 6–8px、柱端 4px；卡间 16px、内边距 22–24px。避免整页大白框内再嵌多层边框；圆角不随卡片尺寸无限放大。
- 每个组件可通过 `--analysis-accent/surface/ink/muted/line/radius` 覆盖，主指标还可设 `--analysis-hero-start/end`。默认浅色继承平台 token，深色是显式选择；不得覆盖应用全局变量。系列按原始分组保持颜色，图、图例、选中态一致。
- 深色必须一起调整 tooltip、轴文字、网格、Brush 背景、原生 select 和焦点态；不能只改容器背景。装饰不表达虚构数据。

### ECharts 与 Recharts 的时间选区

有时间序列时使用 Brush 缩略图、双端手柄和受控范围，坐标轴、选区和图例各留空间。选区同步摘要、表格和当前结果导出。点击分组后突出选择，只有实际配置下一层时才启用下钻，并显示可返回的路径。ECharts 对应 `dataZoom` 的 `slider`（可见拖拽条）和 `inside`（图内缩放）；已有 ECharts 宿主可将以下配置合入 option：

```js
dataZoom: [
  { id: 'window', type: 'slider', xAxisIndex: 0, height: 32, bottom: 12,
    showDataShadow: true, start: 0, end: 100, brushSelect: false },
  { type: 'inside', xAxisIndex: 0, start: 0, end: 100 }
],
grid: { left: 56, right: 24, top: 36, bottom: 88 }
```

从 `datazoom` 事件或 `getOption().dataZoom` 读取边界，再映射真实时间值；只在需要跨范围查询时防抖回写服务端 filters。销毁时解除监听与 dispose；普通更新不重建实例。ECharts Canvas 渲染器不识别 CSS `var()`，先用 `getComputedStyle` 解析颜色。复用已核实的宿主 CDN 加载器并固定版本，不逐卡插 script。`@wuba/react-native-echarts` 是原生移动端适配，宜搭 Web 不安装 Skia/react-native-svg，也不把它称作 Recharts。

参考：[Recharts Brush](https://recharts.github.io/en-US/api/Brush/)、[React Native ECharts](https://github.com/wuba/react-native-echarts)。上述 ECharts option 是复用配方，当前富交互预发样例使用 Recharts；不能把配方写入当作 ECharts 运行验收通过。

- 指标有大数字、单位、口径、时间范围和状态；有真实目标时提供进度，有真实历史时提供 sparkline/同比。没有历史或目标不得伪造增幅、目标达成率或趋势。
- 同一指标行统一尺寸与字级，主指标可用跨列强调；页面通过分组、开放留白、轻边界和主次比例形成层次，不用四个空白大盒子代替设计。
- 金额/数量紧凑显示，tooltip 与表格保留精确值；数值右对齐、tabular-nums。均值、比率和去重计数不能跨分组直接求和；模板的合计/份额仅适用于可加总指标。百分比明确分母，Top N/当前选区之和不能称为全量总额。
- 控件继承应用 token。显式配置的图表系列优先，默认系列用 `--analysis-series-*` 覆盖；图形、文字、边界和控件分角色。装饰 SVG 使用 currentColor/主题变量、低透明度、aria-hidden、pointer-events:none；不得遮挡内容或伪装成数据。
- 容器宽度决定重排，窄卡隐藏次要说明但保留指标、筛选、状态和主操作。装饰与动效服从 prefers-reduced-motion。

## 动作契约

下表的“下钻”指聚合分组层级，不限制原生报表已配置的数据链接。独立模板即使收到 details 回调也不开放原始明细；只有 CLI 的原生报表专用模板消费宿主已配置的原生链接，不能据回调存在与否猜测宿主。

| 操作 | 实现与范围 | 必验 |
| --- | --- | --- |
| 刷新 | `analysis.refresh()`，刷新过程中标注旧数据，禁止重复提交 | 请求失败可重试，更新时间只在成功后变化 |
| Tab | 受控状态切换同一份数据的图形/表格；切指标时更新轴与单位 | 切回保留筛选和选择 |
| 联动 | 主组件拥有 selection；所有关联图、表、摘要消费同一派生结果 | 任一图选择、另一图响应；清除恢复 |
| 下钻 | 仅在存在下一层钻取维度时显示入口，`analysis.select(rawRow)`，`analysis.back(depth)`；传原始行 | 真实路径、回退、权限与过滤条件正确 |
| 时间拖拽 | 时间字段升序、明确粒度；Brush 可先裁剪已返回区间 | 图表 data 引用保持稳定，避免每次拖动因重新构造数组而重置选区。局部缩放注明当前结果；跨时间查询需把边界写回服务端 filters，不能宣称局部裁剪查询了全库 |
| 原生数据链接 | 仅原生报表专用模板调用已配置的 `analysis.details(rawRow)`；不调用独立原始明细接口 | 无下钻维度时仍可跳转；未配置链接则隐藏，保留原始行 |
| CSV 导出 | 仅导出用户当前有权看到的结果；按钮命名“导出当前结果” | UTF-8 BOM、引号/换行转义、公式注入防护、真实下载文件 |
| 图形下载 | 导出实际渲染 SVG；需完整卡片 PNG 时使用已验证截图能力 | 保留主题样式，排除操作按钮；不以 SVG 冒充 PNG |
| 全量导出 | 平台有已验证服务接口时才开放 | 后端权限、分页/上限与异步任务状态；未接入时不放假按钮 |

`analysis.api.useQuery` 必须在函数组件顶层调用。独立查询不会自动继承报表过滤；共享筛选需要显式转换。多个数据源不同口径时，不把局部过滤当跨源服务端联动。

## 生成与验收

刷新、CSV 导出、图形下载和下钻用纯图标，放标题右侧。下钻用菱形层级加向下箭头，有下一层才提供入口，需先选择分组时禁用并说明；表格行保留分组名和同款图标。用 `title`、`aria-label`、键盘焦点和触控热区说明操作。业务筛选、图表视图切换和下钻面包屑保留文字。基础模板也提供当前结果 CSV，富交互模板按选中分组和缩放范围导出。实际下载文件并核对行数、零值和筛选范围；全量结果按服务端导出契约接入。

先按[多卡页面排布](structure-and-layout.md#多卡页面排布)安排指标、趋势、结构、异常和聚合数据表，再分配原生与可编程组件。报表宿主已有整卡外框，内层只设计内容。零值保留类别和数值标签，缺失数据独立呈现。

通过 CLI 创建和配置卡片，不以设计器手动拖入为入口。独立卡片基础内容用 `openyida sample openyida-page-template analysis-card-content`，富交互用 `analysis-card-explorer`；Canvas 页面使用 `canvas-analysis-card` 并按页面技能发布。原生报表配置用 `analysis-card-config`，仅需内容源码时分别使用 `analysis-card-report-content`、`analysis-card-report-explorer`，写入 `renderCard.source`。原生专用模板只消费宿主已配置的数据链接，保留无下钻维度时的原生跳转；独立模板即使收到 details 回调也不生成原始明细入口。不要将原生专用源码用于独立查询。均保留源码自由，已有资源先备份和回读，不自动覆盖用户代码。

交付至少检查正常、加载、空、错误、负值、零值、长名称；操作用真实事件验证。外部浏览器宽屏检查完整内容，再检查窄屏。发布读回、浏览器渲染、交互成功是三项独立证据。示例数据必须显著标注，不能展示为实际经营数据。

设计依据：吸收 dingtalk-ai-app 的 web-app-dashboard-ui-design / frontend-design 中 DashboardCard 动作槽、MetricTrendCard、Brush、四态与组合联动，以及 ai-app-skills 的 dashboard-layout/warm-dashboard 的层级与材质经验；这里只迁移设计原则，不能引用那些项目私有组件或未经 OpenYida 验证的 Hook/Props。


### 源码中的数据与主题样式

每张卡片在配置文件中分别保存查询和展示源码。自定义页面用 `analysis sources`、`analysis fields` 查询真实数据源与字段，将查询配置和卡片源码写入页面后按页面技能发布。原生报表在图表配置中填写 `cubeCode`、`xField`、`yField`、筛选和 `renderCard.source`，通过 `create-report` 创建或 `append-chart` 追加。用 `report inspect <appType> <reportId> --json` 核对组件与数据绑定；需检查保存的源码时，用 `get-schema <appType> <reportId>` 获取完整 Schema，检查目标组件的 `props.settings.renderCard.source`。修改源码时保留已核对的数据集、字段和筛选，完整步骤见[原生报表卡片配置](../../yida-report/SKILL.md#可编程数据卡片)。

宿主提供 `analysis.appearance` 时，可传给复用组件的 `cardAppearance`。独立渲染整卡时传完整外观；报表宿主已为外层应用 `cardStyle`，内层只传图例外观：

```jsx
<AdvancedChart embedded option={option} cardAppearance={{ echartsLegend: analysis.appearance?.echartsLegend }} />
```

`cardAppearance` 与组件原有 `appearance="light|dark"` 风格参数分开。自写 HTML 图例使用 `legendMarkerStyle` 和 `legendTextStyle`；ECharts 图例使用 `echartsLegend`，保留原来的位置、选择状态及联动事件。独立整卡的 `style` 可显式覆盖当前卡片样式。

源码通过宿主提供的 `analysis.appearance` 读取卡片和图例样式，并传给对应组件。背景和圆角作用于卡片，图例配置作用于实际图例；图表内的数据标记由图表源码配置。

宿主提供 `analysis.appearance` 时复用上述样式参数，并核对实际渲染结果；已有卡片保持原有样式配置。验收主题切换、卡片覆盖与恢复，以及实际配置的图例和下钻；存在多卡时检查设置互不影响，更换数据集后核对分组和指标。
