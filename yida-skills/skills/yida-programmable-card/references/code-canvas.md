# CodeCanvas 接入

在自定义页面源码中配置服务端聚合查询，并把结果交给 React 组件展示。页面与 Tab 由 `yida-canvas-custom-page` 组织。

## 数据与组件

1. 加载 `yida-analysis-query`，依次检查 `analysis capabilities`、`sources`、`fields`，使用真实 `cubeCode` 和字段编码构造 V2 查询。执行 `validate` 和实际 `query`，核对统计口径。
2. 提取 `openyida sample openyida-page-template canvas-analysis-card --output pages/src/card.canvas.jsx`。已有页面沿用原 formUuid，将所需组件合并到现有源码。
3. 查询配置传给 `YidaAnalysisCard.query`，分组下钻传给 `drillDimensions`，内容通过 `renderContent(analysis)` 渲染。模板通过 `window.__VcDeepYidaUtils__.YidaAnalysisCard` 获取运行态组件，缺失时显示能力缺口。

以下是接入结构；`verifiedQuery` 是已经核对的 V2 配置，`CardContent` 是本地编写或提取的内容组件：

```jsx
const Card = window.__VcDeepYidaUtils__?.YidaAnalysisCard;
return Card ? <Card
  query={verifiedQuery}
  drillDimensions={drillDimensions}
  renderContent={analysis => <CardContent analysis={analysis} />}
/> : <div role="alert">当前环境未提供可编程数据卡片组件</div>;
```

`analysis` 提供 `rows`、`displayRows`、`columns`、`loading`、`error`、`select`、`refresh`、`drillPath` 和 `back`。内容源码可提取 `analysis-card-content` 或 `analysis-card-explorer`；图形、表格和操作按业务编写。

复用已发布原生数据卡片时，页面模板接收 `nativeCardCode` 并传给组件的 `cardCode`，沿用该资源的数据配置；自己编写 V2 查询时使用 `query` 路径。

已有聚合结果时，可用模板的 `aggregatedRows` 与 `fields.dimension/metric` 指定字段，`onSelect` 接收原始维度值。示例数据只用于明确标注的演示，真实查询的空结果保持空态。

## 卡片外壳与内容边界

整卡背景、边框、圆角和阴影只绘制一次：

- **Host 外壳**：原生报表、`cardCode` 和默认 query 卡片的内容根只保留内容与留白。`canvas-analysis-card` 的 Host 路径使用内容模式；`analysis-card-explorer` 默认 `embedded={true}`，独立画布设为 `false`。`AdvancedChart` 传 `embedded` 和图例外观，不重复传 `analysis.appearance.cardStyle`。
- **页面自绘外壳**：在共同 Grid/Flex 区块绘制面板，query Host 显式透明、零圆角，内部继续使用内容模式。

```jsx
// 标题、查询状态和附加内容共用页面面板。
<section className="sales-panel">
  <h2>门店经营</h2>
  <Card query={verifiedQuery}
    appearance={{ background: 'transparent', borderRadius: 0 }}
    renderContent={analysis => <CardContent analysis={analysis} />} />
</section>
```

`sales-panel` 样式限定在当前页面，布局节点设 `min-width:0`；等高由共同外壳参与 Grid/Flex stretch，加载、错误和空态也放在其中。不要只给内层设 `min-height`，或用负边距、遮挡白角、全局 Host 样式补边界。

`canvas-analysis-card` 的 `aggregatedRows` 独立模式保留自身外壳；`cardCode` 外观沿用资源配置。

## 查询与交互

需要源码控制额外查询时，在函数组件顶层使用 `analysis.api.useQuery(config, drillDimensions)`；命令式分页使用 `analysis.api.queryResult(config)`。方法、限制与 V2 字段格式见[查询协议](independent-query-api.md)。

页面筛选通过 state 更新查询配置，按每个数据源的真实字段映射条件；更换筛选时重置 offset。每个卡片分别维护加载、错误、刷新与下钻状态。共享筛选和 Tab 切换按业务选择保留或重置状态，旧响应不能覆盖当前查询。

独立查询使用聚合结果与分组下钻，不生成原始记录明细入口，不配置 `detailSource`、`analysis.details` 或 `analysis.api.queryDetails`。占比、排名和导出注明结果范围，截断结果不能充当全量统计。

## 保存与检查

- 应用代码页面：按[应用预览与源码保存](../../yida-code-workspace/references/preview.md)更新工程，用 `build` 和 `app-preview` 检查全部入口，再通过 `save-preview` 保存确认的代码、页面和构建。测试环境关闭时保存后立即生效；开启时先 `start-test`，保存仅更新测试草稿，按授权执行 `publish-application` 后正式访问才生效。分别核对查询、交互、样式和跨页导航。不使用单文件 `publish --canvas` 覆盖 V2 页面。
- 旧单文件 Canvas 页面：由 `yida-canvas-custom-page` 编译和发布，使用 `--canvas --health-check` 回读保存内容。页面已升级为应用代码时，改走上面的工作区流程。

已有工程编写卡片前，运行 `openyida code-workspace guide APP_ID --json` 核对当前接口声明。工程含 `src/workspace-host.d.ts` 时，用返回的 `types` 更新其中的平台声明，保留用户的自定义扩展；再检查卡片源码类型。该声明用于编写提示，接口是否可用仍以目标环境的能力检查为准。

回读成功只说明保存内容一致。两种页面都需在实际访问页验证查询、已配置的交互及响应式布局；修改公共模块时检查所有受影响入口。

`check-page` 与 Canvas 编译提供 `analysis-card-double-surface` 提示；动态样式、复杂层叠和外部组件须实页检查。宽窄容器、主题切换及正常、加载、空、错误状态下，检查白角、等高、溢出与焦点、下钻浮层裁切。
