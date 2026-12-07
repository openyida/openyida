---
name: yida-rechart
description: 在宜搭自定义页面中用 Recharts 绘制趋势、对比和组合图。展示可编程卡片或指定原生报表接口返回的统计数据，页面负责展示和交互。明确要求 ECharts、维护已有 ECharts 页面或需要其他图形时使用 yida-chart。
---

# 自定义页面 Recharts 图表

需要可编程数据卡片时，加载 `yida-programmable-card`，按页面承载选择原生报表或 CodeCanvas 接入；本技能负责图形与交互实现。

用户要求沿用已有报表的数据、公式、筛选或原生接口时，加载 `use_skill("yida-report-to-custom-page", "复用已有原生报表的数据，重新设计 Recharts 页面")`，按该技能接入查询，再用本技能绘图。

## 核心定位

本技能是“高级图表 / 可视化 / 看板图表”的默认实现链路：

- 页面使用 `.canvas.jsx` / `.canvas.tsx`。
- 入口使用 `YidaComp` React 函数组件。
- 状态、筛选和生命周期使用 React hooks。
- 图表使用白名单依赖 `recharts`，页面组件优先使用 `antd`。
- 数据读取与错误态遵循 `yida-canvas-data-binding`。

本技能负责图表展示和交互。普通自定义分析页面默认通过[卡片查询 API](../yida-programmable-card/references/independent-query-api.md)在服务端计算，页面按返回字段绘图。

## 路由边界

| 用户意图 | 选择 |
| --- | --- |
| 高级图表、可视化、看板图表、趋势组合图，没有指定技术栈 | `yida-rechart` |
| 用户选择宜搭原生报表页面 | `yida-report` |
| 明确指定 ECharts | `yida-chart` |
| 维护已有 ECharts / 普通自定义页面 | `yida-chart` |
| 地图、graph、custom series、复杂 option 等 Recharts 无法覆盖 | `yida-chart` |
| 自定义页面图表接真实数据、CSRF、同源 fetch、错误态 | 同时遵循 `yida-canvas-data-binding` |

不要仅因为用户说“高级”“好看”“大屏”就切到 ECharts。默认先用本技能；只有明确技术要求、维护平台 JSX 组件页面或能力缺口才使用 `yida-chart`。

## 致命规则（FATAL）

1. **禁止前端全量聚合**：不得拉取全量表单明细后在浏览器中 `reduce` / `groupBy` 计算 KPI、趋势、占比或排名。
2. **聚合口径有来源**：按真实数据源、分组、指标和筛选配置卡片查询 API，或使用已验证的服务端聚合接口；沿用平台权限。
3. **YidaCodeCanvas 组件契约正确**：源码使用 `.canvas.jsx` / `.canvas.tsx`，主入口是 `YidaComp` 函数组件，使用 hooks，不使用 `renderJsx`、`didMount` 或 `this.utils.yida.*`。
4. **依赖只用可用资源清单**：从 `recharts`、`react`、`antd` 等 `YidaCodeCanvas` 可用资源清单内的包导入；不通过脚本标签加载 Recharts。
5. **错误与空态真实**：接口失败、无权限、字段不匹配和无数据分别展示明确状态，不用 seed 数据伪装真实成功。
6. **按页面类型核验正式生效**：单文件页面修改后执行 `openyida publish <source> <appType> <displayPageFormUuid>` 并回读；V2 绑定或多文件页面使用 `yida-code-workspace` 保存同一源码与构建，测试环境开启时还须发布并核对在线版本。本地编译或测试草稿保存只说明对应阶段已完成。

## 数据边界

| 数据类型 | 正确来源 | 页面允许做什么 |
| --- | --- | --- |
| KPI、求和、平均、分组、趋势、占比、排名 | 卡片查询 API 或已验证的服务端聚合接口 | 格式化、排序已聚合点、切换展示窗口 |
| 已聚合时间序列 | 服务端聚合查询 | 映射字段、过滤当前展示范围、渲染组合图 |
| 明细记录 | 分页表单查询 | 展示明细、跳转详情，不在前端转成聚合指标 |
| seed 数据 | 本地演示 | 必须显式标注未接真实数据 |

需要定义统计口径时，先按查询元数据填写数据源、维度、指标及筛选，再用 `analysis.api.useQuery(config, drillDimensions)` 查询并展示。已有聚合接口的请求与错误态按 `yida-canvas-data-binding` 核对。

## 推荐实现结构

需要快速复用单个指标卡、趋势图、排行图或环形图时，先读取[可编程卡片组件模板](../yida-programmable-card/references/presentation.md#组件优先页面只是组合示例)，提取 `analysis-metric` / `analysis-chart`。它们是组件源码；独立卡片的多组件组合参考使用 `analysis-card-explorer`，原生报表使用 `analysis-card-report-explorer`，均通过 CLI 提取。不能把整页模板当作唯一复用粒度，也不把原生报表链接模式用于独立查询。

先按[标准主题桥](../yida-canvas-custom-page/references/canvas-theme-provider.md)接入应用主题。下例采用脚本装配标记，合并业务后用真实主题 CSS 生成独立输出文件，再编译该输出；已有 Provider 时保留它，只替换业务部分。多业务系列使用项目分类色盘，目标参考线可用中性文字色和虚线区分。

```jsx
/* @canvas-theme-provider */
import { Segmented } from 'antd';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

function PageContent(props) {
  const { token } = useCanvasThemeContext();
  const [windowSize, setWindowSize] = React.useState(7);
  const aggregatedRows = Array.isArray(props.aggregatedRows)
    ? props.aggregatedRows
    : [];
  const visibleRows = React.useMemo(
    () => aggregatedRows.slice(-windowSize),
    [aggregatedRows, windowSize]
  );

  return (
    <div style={{ color: token.colorText, background: token.colorBgContainer }}>
      <Segmented value={windowSize} onChange={setWindowSize} options={[7, 30]} />
      <ResponsiveContainer width="100%" height={320}>
        <ComposedChart data={visibleRows}>
          <CartesianGrid stroke={token.colorBorderSecondary} strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fill: token.colorTextSecondary }} stroke={token.colorBorder} />
          <YAxis tick={{ fill: token.colorTextSecondary }} stroke={token.colorBorder} />
          <Tooltip contentStyle={{ background: token.colorBgElevated, color: token.colorText, borderColor: token.colorBorder }} />
          <Bar dataKey="amount" fill={token.colorPrimary} />
          <Line dataKey="target" stroke={token.colorTextSecondary} strokeDasharray="4 4" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function YidaComp(props) {
  return <CanvasThemeProvider><PageContent {...props} /></CanvasThemeProvider>;
}

export default YidaComp;
```

这段结构只消费已聚合行；不要在 `useMemo` 中把原始明细聚合成图表点。

## 开发流程

下面命令以仓库根为视角；如果 cwd 已是 `<workspace>/project`，把 `project/pages/src/...` 改成 `pages/src/...`。

```bash
# 1. 核对真实数据源和字段，填写卡片查询配置并处理加载、错误与空态
# 服务端计算统计结果；页面通过 analysis.api.useQuery 读取并绘图

# 2. 本地快检
openyida compile project/pages/src/trend-combo.canvas.jsx --json

# 3. 真实交付时发布
openyida publish project/pages/src/trend-combo.canvas.jsx <appType> <displayPageFormUuid>
```

## 验收清单

- [ ] 源码后缀是 `.canvas.jsx` / `.canvas.tsx`，入口是 `YidaComp`。
- [ ] `compileCanvasLocal` 返回的依赖包含 `react`、`recharts`，使用 antd 时包含 `antd`。
- [ ] 图表消费的是报表结果或已聚合接口，不是全量明细前端聚合。
- [ ] 筛选控件受控，并真正改变展示数据或请求参数。
- [ ] loading、空态、错误态、无权限状态可区分。
- [ ] 响应式容器有明确高度，Tooltip、坐标轴和图例可读。
- [ ] 控件、图表和浮层消费应用主题；分类色与状态色分开，换主题后轴线、图例、提示框和选中态仍可读。未实测换肤时不声明主题验收通过。
- [ ] seed 数据有可见标识；真实交付不把 seed 当真实数据。
- [ ] 只有真实 `publish` 成功后才声明页面已发布。

## 完成证据

- 本地样例或源码：`compileCanvasLocal` 成功且依赖清单正确。
- 真实交付：聚合数据源已验证，页面发布成功并返回目标页面 URL。
- 本轮修改完成并通过本地校验时，远程发布前说明“已完成修改，待发布”。
