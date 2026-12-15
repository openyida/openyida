# 报表 Schema 构建细节

> 从 yida-report 主技能迁出。只有需要理解底层 schema 结构、组件示例或 settings 字段时读取；普通创建报表优先使用 `openyida create-report` 的结构化配置。

> CLI runtime registry 当前只开放 `bar`、`combo`、`funnel`、`gauge`、`indicator`、`line`、`pie`、`pivot`、`table`。本文中的底层组件库示例不等于 CLI 能力声明；未列入 registry 的组件必须先完成 platform/runtime probe，当前一律 fail-closed。

### 核心工具函数

Schema 构建脚本提供以下核心函数，使用前需先引入：

```javascript
const {
  buildSchema,           // 各组件 Schema 构建器
  buildDataSetEntry,     // 构建数据集配置
  buildFieldDefinition,  // 构建字段定义
  buildFilterItem,       // 构建过滤条件
  buildOrderByItem,      // 构建排序项
  generateComponentId,   // 生成唯一组件 ID
} = require('./build-yida-report-schema');
```

### 数据集配置（dataSetModelMap）

所有报表组件通过 `dataSetModelMap` 配置数据源，每个数据集由 `buildDataSetEntry` 构建：

```javascript
buildDataSetEntry({
  cubeCode: 'your_cube_code',        // 数据集 cubeCode（必填）
  fieldDefinitionList: [              // 字段定义列表
    buildFieldDefinition({
      alias: 'date',                  // 字段别名（fieldKey）
      aliasName: '日期',              // 字段显示名称
      isDim: true,                    // true=维度，false=度量
      dataType: 'DATE',              // STRING | NUMBER | DATE | BOOLEAN | ARRAY
      aggregateType: 'NONE',         // NONE | SUM | AVG | COUNT | MAX | MIN | COUNT_DISTINCT
      timeGranularityType: 'DAY',    // YEAR | MONTH | DAY | HOUR | MINUTE | SECOND | null
    }),
    buildFieldDefinition({
      alias: 'sales',
      aliasName: '销售额',
      isDim: false,
      dataType: 'NUMBER',
      aggregateType: 'SUM',
    }),
  ],
  fieldList: ['date', 'sales'],       // 查询字段别名列表
  filterList: [],                     // 过滤条件列表
  orderByList: [                      // 排序列表
    buildOrderByItem('date', 'ASC'),  // ASC | DESC
  ],
  limit: 1000,                        // 数据条数限制
  // 以下为筛选器专用参数
  cubeCodes: ['your_cube_code'],      // cubeCode 数组（筛选器使用）
  valueField: ['field_alias'],        // 值字段数组（筛选器使用）
  labelField: ['field_alias'],        // 显示字段数组（筛选器使用）
})
```

### 常用组件 Schema 构建示例

#### 指标卡

```javascript
buildSchema.simpleIndicatorCard({
  dataSetModelMap: {
    kpi_dataset: buildDataSetEntry({
      cubeCode: 'your_cube_code',
      fieldDefinitionList: [
        buildFieldDefinition({ alias: 'total_sales', aliasName: '总销售额', isDim: false, dataType: 'NUMBER', aggregateType: 'SUM' }),
        buildFieldDefinition({ alias: 'order_count', aliasName: '订单数', isDim: false, dataType: 'NUMBER', aggregateType: 'COUNT' }),
      ],
      fieldList: ['total_sales', 'order_count'],
    })
  },
  settings: { columnCount: 4, columnCountForH5: 2 }
})
```

#### 折线图

```javascript
buildSchema.lineChart({
  dataSetModelMap: {
    line_dataset: buildDataSetEntry({
      cubeCode: 'your_cube_code',
      fieldDefinitionList: [
        buildFieldDefinition({ alias: 'date', aliasName: '日期', isDim: true, dataType: 'DATE', timeGranularityType: 'DAY' }),
        buildFieldDefinition({ alias: 'sales', aliasName: '销售额', isDim: false, dataType: 'NUMBER', aggregateType: 'SUM' }),
      ],
      fieldList: ['date', 'sales'],
      orderByList: [buildOrderByItem('date', 'ASC')],
    })
  },
  settings: {
    titleConfig: { label: '销售趋势' },
    height: 400,
    smooth: true,
    drillDown: false,
  }
})
```

#### 饼图（环形图）

```javascript
buildSchema.pieChart({
  dataSetModelMap: {
    pie_dataset: buildDataSetEntry({
      cubeCode: 'your_cube_code',
      fieldDefinitionList: [
        buildFieldDefinition({ alias: 'category', aliasName: '类别', isDim: true, dataType: 'STRING' }),
        buildFieldDefinition({ alias: 'amount', aliasName: '金额', isDim: false, dataType: 'NUMBER', aggregateType: 'SUM' }),
      ],
      fieldList: ['category', 'amount'],
    })
  },
  settings: {
    titleConfig: { label: '销售占比' },
    innerRadius: 0.6,  // >0 为环形图
  }
})
```

#### 基础表格（明细表）

```javascript
buildSchema.table({
  dataSetModelMap: {
    table: buildDataSetEntry({
      cubeCode: 'your_cube_code',
      fieldDefinitionList: [
        buildFieldDefinition({ alias: 'name', aliasName: '姓名', isDim: true, dataType: 'STRING' }),
        buildFieldDefinition({ alias: 'dept', aliasName: '部门', isDim: true, dataType: 'STRING' }),
        buildFieldDefinition({ alias: 'sales', aliasName: '销售额', isDim: false, dataType: 'NUMBER', aggregateType: 'SUM' }),
      ],
      fieldList: ['name', 'dept', 'sales'],
      orderByList: [buildOrderByItem('sales', 'DESC')],
    })
  },
  settings: {
    fixedHeader: true,
    theme: 'border',
    maxBodyHeight: 500,
    pagination: {
      pageSize: 20,
      showPageSelect: true,
      pageSizeList: [10, 20, 50, 100],
    }
  }
})
```

#### 筛选器（下拉 + 时间 + 区间）

```javascript
// 下拉筛选器
buildSchema.selectFilter({
  dataSetModelMap: {
    selectFilter: buildDataSetEntry({
      cubeCode: 'your_cube_code',
      cubeCodes: ['your_cube_code'],
      fieldDefinitionList: [
        buildFieldDefinition({ alias: 'dept_id', aliasName: '部门ID', isDim: true, dataType: 'STRING' }),
        buildFieldDefinition({ alias: 'dept_name', aliasName: '部门名称', isDim: true, dataType: 'STRING' }),
      ],
      fieldList: ['dept_id', 'dept_name'],
      valueField: ['dept_id'],
      labelField: ['dept_name'],
    })
  },
  settings: { labelConfig: { label: '部门' }, mode: 'multiple', showLabel: true }
})

// 时间筛选器
buildSchema.timeFilter({
  dataSetModelMap: {
    filterData: buildDataSetEntry({
      cubeCode: 'your_cube_code',
      cubeCodes: ['your_cube_code'],
      fieldDefinitionList: [
        buildFieldDefinition({ alias: 'create_date', aliasName: '创建日期', isDim: true, dataType: 'DATE', timeGranularityType: 'DAY' }),
      ],
      fieldList: ['create_date'],
      valueField: ['create_date'],
    })
  },
  settings: { labelConfig: { label: '日期范围' }, mode: 'range', dataConfig: { queryType: 'Between' } }
})
```

### 完整报表页面 Schema 构建示例

以下示例展示如何组合多个组件构建一个完整的报表页面：

```javascript
const {
  buildSchema, buildDataSetEntry, buildFieldDefinition, buildOrderByItem,
} = require('./build-yida-report-schema');

const CUBE_CODE = 'your_cube_code_here';

const reportPageSchema = buildSchema.pageHeader({
  titleContent: '销售数据看板',
  titleTip: '数据每日 08:00 更新',
  children: [
    buildSchema.topFilterContainer({
      showTag: true,
      children: [
        buildSchema.timeFilter({ /* 时间筛选器配置 */ }),
        buildSchema.selectFilter({ /* 下拉筛选器配置 */ }),
      ],
    }),
    buildSchema.simpleIndicatorCard({ /* 指标卡配置 */ }),
    buildSchema.lineChart({ /* 折线图配置 */ }),
    buildSchema.table({ /* 明细表格配置 */ }),
  ],
});

console.log(JSON.stringify(reportPageSchema, null, 2));
```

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
