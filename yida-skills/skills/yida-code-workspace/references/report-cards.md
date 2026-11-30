# CodeApp 报表卡片

仅供 CODE_APP / React19；普通应用继续自己的报表或 Canvas 技能。读取共享的独立查询协议和实际字段规则时，只复用接口参数事实，不复制 this.utils、analysis.api、CodeCanvas 执行器或普通载体的包导入。

先确认每卡业务问题、源应用、数据集 cubeCode、真实字段和输出别名。通过已有应用资源和元数据读取方式核对数据集及字段；缺失标识先查询，不从表单标题、字段标签或其他环境猜编码。V2 的 source/field 归属、日期粒度、受限公式、排序和筛选树遵循 [独立查询协议](../../yida-dashboard/references/independent-query-api.md)。

生成代码统一使用 useCodeApp().utils.report；capabilities({appType}) 先核对版本和目标操作，validate({appType,config}) 校验后仍需真实查询。宿主方法缺失和服务端不支持分别停止对应能力，不用 mock 或普通明细绕过。

组件从 @/components/analysis 导入，查询 hook 与辅助函数从 @/code-app/report 导入。每卡 source 显式传 appType/config，允许 drillDimensions 和 mode:'async'。用 option(result,config) 或 children(query) 自由编写内容，保留一套 Provider。初始化工程的 SCAFFOLD.md 提供真实可用接口、交互、状态与部署边界。

```tsx
import { AnalysisCard } from '@/components/analysis';
import type { AnalysisSource } from '@/code-app/report';

export function BusinessReports({ reports }: { reports: Array<{ id: string; title: string; source: AnalysisSource; columnTitles: Record<string, string> }> }) {
  // source 和业务名称来自已核对的真实资源，跨卡映射在页面显式实现。
  return <div className="grid grid-cols-1 gap-[var(--ui-section-gap)] lg:grid-cols-2">
    {reports.map(report => <AnalysisCard key={report.id} title={report.title}
      source={report.source} columnTitles={report.columnTitles} />)}
  </div>;
}
```

业务标题和 columnTitles 使用真实维度/指标名称；保留稳定输出别名用于查询、排序与选择。报表请求通过宿主提供的方法调用，不添加任意 URL 请求桥，不把凭据放进源码。ECharts 运行库用脚手架加载器，不直接 import echarts/echarts-wordcloud；现有受控依赖不支持普通样例中全部包。

图表脚本只使用已核实的公司 CDN 资源，不新增外部 CDN 或外部回退地址。词云通过 AnalysisChart 的 wordcloud 属性按需加载；所需其他资源缺失时明确说明，不能用未经核实的地址补齐。

默认不定时刷新。用户要求实时/周期更新时，直接在页面代码中基于 refresh 或任务状态查询实现，处理请求重叠、可见性、失败与卸载。默认异步任务提供手动状态查询；服务端异步任务与整卡周期刷新分别处理。

验收真实统计和同口径源数据、分页不重复、筛选/下钻/返回、跨卡字段映射、明细权限和实际 CSV 下载。分别记录编译、测试绑定、宿主部署、查询及浏览器结果；缺少宿主/服务端部署不算验收通过。保持普通宜搭与原 Canvas 回归，正式发布仍需确认。
