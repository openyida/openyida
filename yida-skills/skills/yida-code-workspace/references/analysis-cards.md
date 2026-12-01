# 在多文件页面中使用卡片和主题

先确认要修改页面布局、卡片内容，还是数据查询。应用代码工程、原生卡片 CARD、原生报表卡片和公共组件 moduleId 分别管理，使用对应的保存方式。

## 根据卡片所在位置选择写法

| 位置 | 源码与数据归属 | 保存方式 |
| --- | --- | --- |
| 应用代码页面 | 每页声明入口 entry；每个分析区块使用一个 YidaAnalysisCard，内容组件接收 analysis | 统一 push、build、register，再送测 |
| 普通单文件 Canvas | 在一个 Canvas 组件内组合 Host 和内容，合并相应 import | 原单文件发布流程 |
| 原生报表 analysis 卡片 | renderCard.source 默认导出内容组件，宿主传入 analysis | 原生报表/原生卡片配置流程，宿主使用 CommonJS 产物 |
| 已发布原生 CARD 引用 | 页面只持有 cardCode，卡片自己的源码、公式、筛选与权限仍由原资源维护 | 改外层页面时保留 CARD 引用；改源卡片使用 yida-data-card |

多文件工程保留各文件的默认导出和相对 import，由构建器将页面入口及其依赖编译成最终 YidaComp。工作区页面使用 IIFE 运行格式；原生报表 renderCard 使用 CommonJS 格式，按所在位置分别构建。

## 提取可运行的 React 多文件示例

在同一目录提取下面三个文件，再由实际页面入口引用：

```bash
openyida sample yida-code-workspace analysis-card --output ./workspace/src/components/analysis/analysis-card.jsx
openyida sample yida-code-workspace analysis-content --output ./workspace/src/components/analysis/analysis-content.jsx
openyida sample yida-code-workspace analysis-style --output ./workspace/src/components/analysis/analysis-card.css
```

```jsx
import WorkspaceAnalysisCard from '../components/analysis/analysis-card';

export default function Overview({ query }) {
  return <WorkspaceAnalysisCard title="经营分析" query={query} />;
}
```

先通过 capabilities 查询可用能力，再用真实数据源和字段按 [独立查询 API](../../yida-programmable-card/references/independent-query-api.md) 构造 query。页面可以统一维护筛选状态，再将 query 分别传给每张卡片，各卡独立查询。筛选变化时，重置分页和下钻状态。

已有原生卡片时，传入 nativeCardCode="真实CARD编码" 并省略 query。示例将其转换为平台组件需要的 cardCode，显示原卡片已发布的内容。修改源卡片时使用 yida-data-card。

目标环境缺少 YidaAnalysisCard 时显示明确错误。内容组件分别处理缺少配置、加载、错误、空数据和有数据的状态；只有平台提供相应能力时，才显示刷新、下钻或返回操作。

## 核对可用依赖和预览结果

代码 Tab 与 CLI 支持相同版本的 React/ReactDOM、antd、dayjs、recharts、echarts、echarts-wordcloud 和 JSX runtime 别名。构建和预览清单会记录实际使用的依赖。目标环境需部署相互兼容的共享包和平台运行环境。上述示例只导入 React，数据能力由平台全局对象 YidaAnalysisCard 提供。版本和本地构建用法见 [工程工具](tools.md)。

需要其他库时，先确认构建器、代码 Tab 预览和实际页面都支持该库及其版本。任一环节不支持时，保留源码并说明缺少的依赖，补齐支持后再使用。历史页面迁移也需重新编译，验证依赖是否兼容。

## 样式 token 与卡片外观

- app_theme.css 由应用主题流程维护。页面自己的 CSS 使用独立类名，并通过 --pod-*、--color-*、--analysis-* 样式变量继承主题。保留用户指定的样式，避免用全局 :root 影响其他页面。
- 卡片外框由平台组件 Host 设置，内容组件只设置内部文字、表格和控件。自绘图例使用 analysis.appearance.legendMarkerStyle/legendTextStyle，ECharts 图例使用 echartsLegend；标题和数据标签使用各自样式。旧环境缺少 appearance 时保留样式变量默认值。
- ECharts 需要实际颜色值。先在图表所在节点调用 getComputedStyle 解析 CSS 变量，再传入 option；拆分色组时保留 rgb()/color-mix() 内部的逗号。主题或单卡外观变化后更新 option，卸载时调用 dispose。完整用法见 [可编程卡片](../../yida-programmable-card/references/presentation.md)。
- 构建器将导入的 CSS 写入 cssFiles 和 runtime.manifest.json。register 前核对源码版本、运行协议、入口、CSS 文件和 SHA。共享样式由平台去重，并在页面卸载后释放，避免手动插入永久全局 style。

保存前核对资源 ID、页面入口、卡片和查询配置、依赖及主题。测试时逐项检查多卡查询、筛选、下钻、主题切换、局部样式恢复、页面切换和 CSS 清理。分别记录源码保存、构建上传、测试绑定、正式发布和浏览器验收结果。
