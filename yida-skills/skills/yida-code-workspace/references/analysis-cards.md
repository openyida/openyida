# 多文件卡片与主题

应用代码是源码工程；原生 CARD、原生报表卡片和工作区 moduleId 是不同资源。先核对用户要改页面布局、卡片自身还是查询配置，再使用相应入口。

## 按宿主编写源码

| 位置 | 源码与数据归属 | 保存方式 |
| --- | --- | --- |
| 应用代码页面 | 每个页面声明 entry；每个分析区块一个 YidaAnalysisCard，内容组件接收 analysis | 整工程 push、兼容构建、register、送测 |
| 普通单文件 Canvas | 在一个 Canvas 组件内组合 Host 和内容，合并相应 import | 原单文件发布流程 |
| 原生报表 analysis 卡片 | renderCard.source 默认导出内容组件，宿主传入 analysis | 原生报表/原生卡片配置流程，宿主使用 CommonJS 产物 |
| 已发布原生 CARD 引用 | 页面只持有 cardCode，卡片自己的源码、公式、筛选与权限仍由原资源维护 | 改外层页面时保留 CARD 引用；改源卡片使用 yida-data-card |

多文件保留每个模块的默认导出和相对 import；只将声明的页面入口构建成最终 YidaComp。不要把所有组件改名粘成一个文件，也不要逐文件调用单页编译器后拼接。工作区 IIFE 配方与报表 renderCard 的 CommonJS 协议分别使用。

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

query 必须来自真实数据源/字段，按 [独立查询 API](../../yida-programmable-card/references/independent-query-api.md) 构造，并先核对 capabilities。页面入口可自行持有筛选 state 并向每卡显式传 query，卡片分别查询，改变筛选时重置分页和下钻。不要把第一张卡的数据当作所有卡片数据。

已有原生卡片时，改传 nativeCardCode="真实CARD编码"，省略 query；示例将它映射为宿主 cardCode。原生卡片仍显示自己的已发布内容，不使用这个示例覆盖源卡片。缺少 YidaAnalysisCard 宿主时显示明确错误，不渲染模拟数据。独立内容保留配置缺失、加载、错误、空态及数据状态，刷新/下钻/返回只在宿主提供对应能力时显示。

## 依赖与预览边界

代码 Tab 与 CLI 使用同一份依赖契约，支持 React/ReactDOM、antd、dayjs、recharts、echarts、echarts-wordcloud 和 JSX runtime 别名，按实际 import 写入运行与预览清单。需要本次共享包和宿主一起更新，旧环境可能仍不支持这些工作区导入。上述示例仅依赖 React，通过已有全局 YidaAnalysisCard 提供数据能力。版本及本地构建见 [工程工具](tools.md)。

需要在工作区中直接导入其他库时，先核实构建器、浏览器预览与运行宿主三方的支持和版本映射；存在外部构建产物不能证明浏览器可编辑。未支持时保留源码并说明缺口，不去掉 import、复制 CDN 脚本或混入另一份 React 来伪造通过。历史迁移也遵守此限制，提取原始源码不代表已通过新工作区编译。

## 样式 token 与卡片外观

- app_theme.css 由应用主题流程生成/更新，不作为每个页面的局部 CSS 重复上传注入。页面 CSS 放在各自类名作用域，使用 --pod-*、--color-* 和 --analysis-* 变量；保留用户显式覆盖，避免全局 :root 重写其他页面。
- 示例由 Host 应用卡片外框，内容只设置内部文字、表格与控件。自写图例消费 analysis.appearance.legendMarkerStyle/legendTextStyle；ECharts 图例消费 echartsLegend，不把图例样式误用到标题或数据标签。旧宿主缺少 appearance 时保留 token 默认值。
- ECharts Canvas 颜色需要从实际渲染节点的 getComputedStyle 解析，不能把 CSS var 字符串直接传入；色组分割须保留 rgb()/color-mix() 内的逗号。主题/单卡外观变化后更新 option，实例卸载时 dispose。完整图表规范见 [可编程卡片](../../yida-programmable-card/references/presentation.md)。
- CSS import 需要兼容构建器输出 cssFiles，并进入同一 runtime.manifest.json。register 前核对源码快照、ABI、入口、CSS 文件和 SHA；正式运行只加载批准资源。共享样式随宿主引用去重并在卸载时释放，不自行插入永久全局 style。

保存前核对真实资源 ID、工作区 entries、CARD/query 归属、共享依赖和主题；测试版本分别检查多卡查询、筛选/下钻、主题切换、局部覆盖恢复、页面切换及 CSS 清理。批量保存、构建登记、测试绑定、正式发布和真实浏览器验收分别报告。
