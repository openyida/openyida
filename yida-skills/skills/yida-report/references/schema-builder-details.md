# 报表 Schema 构建细节

用 `create-report` 或 `append-chart` 生成原生 Schema。[图表配置和联动示例](../SKILL.md#日期与图表联动)覆盖日期、下拉、图表点击与对照组。以下字段供检查已保存的配置使用。

### 数据集配置（dataSetModelMap）

1. 在 `report inspect` 结果中定位组件 cid 与数据集，核对 cubeCode。`dataViewQueryModel.fieldDefinitionList` 中的 alias、fieldCode、维度、聚合和日期粒度应与外层展示字段一致。折线、柱形和饼图核对 xField 和 yField，表格核对 columnFields，指标卡核对 youshuData。明细表用 NONE，销售金额汇总用 SUM。筛选、排序、行数限制会改变返回行。
2. 核对筛选容器内的下拉 `YoushuSelectFilter` 和日期 `YoushuTimeFilter`。下拉分别检查值与标签字段，日期检查 filterData 中的 DATE 字段、日粒度与 Between 区间。选择范围后核实两个端点，重置后检查条件已移除。
3. 点击来源和目标用当前报表的实际组件标识配对。检查来源启用筛选、目标的 linkedFilters 及无关图表。打开报表对照联动前后的服务端查询和实际数值，避免把控件渲染当成联动成功。
4. `userConfig` 是配置数组。图表使用 chartData 下的 ColumnFieldSetter 定义横纵轴，指标卡使用 youshuData。检查展示值为空时，先排查查询字段和展示层别名，再查筛选条件与数据权限。

### 通用 settings 配置参考

| 字段 | 类型 | 说明 |
|------|------|------|
| `titleConfig.label` | `string` | 组件标题 |
| `container.height` | `number` | 原生图表容器的备用高度，单位为像素。卡片占几行由布局中的 `h` 决定 |
| `colorType` | `string` | 颜色类型，`default` 或 `CUSTOM_COLOR` |
| `customColor` | `string` | 自定义颜色，逗号分隔 |
| `drillDown` | `boolean` | 是否开启下钻（默认 false） |
| `limit` | `number` | 数据条数限制（默认 1000） |

### 各图表组件特有配置

| 组件 | 特有配置 | 说明 |
|------|---------|------|
| **折线图** | `smooth`, `isStack`, `isPercent` | 平滑曲线、堆叠、百分比堆叠 |
| **饼图** | `innerRadius` | 内半径（>0 为环形图） |
| **条形图** | `isStack`, `isPercent` | 堆叠、百分比堆叠 |
| **仪表盘** | `min`, `max`, `range` | 最小值、最大值、区间配置 |
| **基础表格** | `fixedHeader`, `theme`, `pagination` | 固定表头、风格、分页 |


## 应用主题的页面与图表外观

先用 `openyida app-theme runtime <appType> --json` 核对实际生效的应用主题，再读取报表已有的外观模式和 CSS。未单独定制的外观沿用应用主题；已有自定义样式和历史值保持原样。主题生成与上传见[应用风格模板与自由创意](../../yida-design/references/application-style-library.md)。

### CLI 配置

- 将主题颜色、图表配色、卡片间距和圆角写入项目主题 CSS，通过 `openyida update-app <appType> --theme-file <CSS文件>` 上传并绑定。
- 可编程卡片的展示代码写入图表配置的 `renderCard.source`，使用 `create-report` 创建或 `append-chart` 追加；数据集、分组、指标和筛选写入同一图表的数据配置。步骤见[可编程数据卡片](../SKILL.md#可编程数据卡片)。
- 用 `openyida report inspect <appType> <reportId> --json` 核对组件和数据绑定；需核对源码时，执行 `openyida get-schema <appType> <reportId>`，按目标 `cid` 检查 `props.settings.renderCard.source`。配置保存结果和实际页面样式分别验收。

局部 CSS 使用对应页面或图表的原生 CSS 编辑入口保存。`report configure` 配置零值显示；应用主题上传和完整 Schema 回读分别使用上述 CLI 命令。

### 图表高度与 Token CSS

创建或追加单图时省略 `h`，工具会按内容估算行数。漏斗图的 `dynamicHeight` 只调整漏斗各段的比例。检查保存结果时，用同一个 `fieldId` 找到布局里的 `h`（格数）和图表的 `settings.container.height`（像素）。后者只接受数值，不能写 `auto` 或 `clamp(...)`。

如果标题或图例遮住图形，先检查 `--pod-card-padding`、标题换行和下钻路径占了多少空间。按[图表高度与主题 CSS](../SKILL.md#图表高度与主题-css)填写估算参数，避免用固定画布高度覆盖布局。

### 已有样式的字段与保留规则

通过 `get-schema` 返回的完整 Schema 核对以下字段；`report inspect` 的组件摘要不包含完整样式。

| 对象 | 模式字段 | CSS 字段 |
| --- | --- | --- |
| 报表页面 `Page` | `props.themeAppearanceMode`：`theme` / `custom` | `props.containerStyle` |
| 图表卡片 | `props.settings.customChartStyle`：`theme` / `custom` | 根级 `props.__style__` |

- 卡片 CSS 保留字符串或历史 `{ "source": "…" }` 表示，不改写为 `settings.__style__`，不放入 `renderCard.source` 或返回数据处理代码。
- 缺省模式、历史 `customChartStyle: true`、已有颜色、字号、圆角及显式 `0` 按原值保留。调整数据、筛选或零值显示时，不附带重置外观。
- 主题模式下隐藏的外观设置仍可能有保存值。切换模式不删除这些值，读取旧报表时不批量补写模式，也不用当前主题值覆盖历史定制。

### 清空 CSS 与恢复跟随主题

- 清空局部 CSS 时，在原 CSS 编辑入口保存空内容，再读取同一页面或同一 `cid` 的完整 Schema，核对原 CSS 已清除；历史对象表示还要核对其中的 `source`。当前图表卡片和筛选区的主题样式渲染会处理空内容；页面 CSS 与历史宿主仍需保存后重新打开，核对实际效果。
- 需要用有效 CSS 显式替换旧规则时，可保存 `:root {}`，再确认目标作用域的旧 CSS 不再生效；页面或卡片已有的结构化自定义值仍需单独核对。
- “恢复跟随主题”和“清空 CSS”分别验证。按用户要求的范围调整模式与定制值；清空后仍有原来的外观时，继续检查结构化配置、继承变量和其他样式来源。
- 保存后重新打开并刷新实际报表，检查旧背景、边框、间距或文字规则是否还在作用，同时确认其他卡片、数据绑定和交互保持原有结果。Schema 回读和页面效果分别记录。

### CSS 作用范围与旧主题兼容

- `:root` 指代当前页面或当前图表卡片。卡片 CSS 作用于其 DOM 外框与内容；图表 Canvas 画布中的图元、曲线和数据标记由图表配置或源码控制。
- `rgb()`、渐变和 `var()` 保持完整表达，不按逗号拆分。纯色字段使用其支持的颜色类型，已有变量引用和合法 CSS 保留；遇到非法颜色、非有限数字或保存错误时保留原值并核对。
- 主题能力未生效的报表沿用已有配置和编辑方式，不自动迁移。分别检查设计画布与实际访问页；已有自定义 CSS、旧配色和模式缺省值不因一次主题上传被批量改写。

### 门户消费数据卡片

启用应用主题时，门户 DataCard 外层负责卡片外框；内嵌报表卡片默认不再叠加同一套背景、边框、圆角和内边距。保留数据卡片自身明确配置的 CSS，验收桌面和移动端时核对单层边框及标题、内容间距。不要为了修复门户双框而删除独立数据卡片的样式。
