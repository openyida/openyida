# CodeApp 报表卡片

仅供 CODE_APP / React19；普通应用继续自己的报表或 Canvas 技能。读取共享的独立查询协议和实际字段规则时，只复用接口参数事实，不复制 this.utils、analysis.api、CodeCanvas 执行器或普通载体的包导入。

先确认每卡业务问题与真实源应用，然后通过 CLI 核对数据集及字段：

```bash
openyida report datasets APP_SOURCE --keyword "业务表单名称" --page 1 --page-size 50 --json
openyida report fields APP_SOURCE CUBE_CODE_FROM_DATASETS --json
```

使用 datasets 回执中的真实 cubeCode；hasMore=true 时继续下一页，不把第一页当完整目录。fields 返回当前数据集的物理 fieldCode、dataType、层级 path 和 timeGranularityType；日期的同一字段可以有多个粒度节点，节点 id 不是字段编码。下拉显示值字段必须从回执选择，不自行补 `_value`。两个命令只读元数据，不需要已有原生报表，也不创建或发布资源。失败、无权限、数据集缺失应按真实错误处理，不猜编码或另写认证/HTTP 辅助脚本。V2 的 source/field 归属、日期粒度、受限公式、排序和筛选树遵循 [独立查询协议](../../yida-dashboard/references/independent-query-api.md)。

生成代码统一使用 useCodeApp().utils.report；capabilities({appType}) 先核对版本和目标操作，validate({appType,config}) 校验后仍需真实查询。宿主方法缺失和服务端不支持分别停止对应能力，不用 mock 或普通明细绕过。

组件从 @/components/analysis 导入，查询 hook 与辅助函数从 @/code-app/report 导入。每卡 source 显式传 appType/config，允许 drillDimensions 和 mode:'async'。用 option(result,config) 或 children(query) 自由编写内容，保留一套 Provider。初始化工程的 SCAFFOLD.md 提供真实可用接口、交互、状态与部署边界。

```tsx
import { AnalysisCard } from '@/components/analysis';
import type { AnalysisSource } from '@/code-app/report';

export function BusinessReports({ reports }: { reports: Array<{ id: string; title: string; source: AnalysisSource; columnTitles: Record<string, string> }> }) {
  // source 和业务名称来自已核对的真实资源，跨卡映射在页面显式实现。
  return <div className="ca-grid">
    {reports.map(report => <div key={report.id} className="ca-col-6"><AnalysisCard title={report.title}
      source={report.source} columnTitles={report.columnTitles} /></div>)}
  </div>;
}
```

业务标题和 columnTitles 使用真实维度/指标名称；保留稳定输出别名用于查询、排序与选择。报表请求通过宿主提供的方法调用，不添加任意 URL 请求桥，不把凭据放进源码。ECharts 运行库用脚手架加载器，不直接 import echarts/echarts-wordcloud；现有受控依赖不支持普通样例中全部包。

图表脚本只使用已核实的公司 CDN 资源，不新增外部 CDN 或外部回退地址。词云通过 AnalysisChart 的 wordcloud 属性按需加载；所需其他资源缺失时明确说明，不能用未经核实的地址补齐。

默认不定时刷新。用户要求实时/周期更新时，直接在页面代码中基于 refresh 或任务状态查询实现，处理请求重叠、可见性、失败与卸载。默认异步任务提供手动状态查询；服务端异步任务与整卡周期刷新分别处理。

需要查看原记录时，使用已核实的标准源应用链接整页跳转。报表卡片仅提供聚合与下钻，不生成记录明细调用或按钮；独立业务列表按宜搭数据合同核对，不当作报表同口径明细。

验收真实统计和同口径源数据、分页不重复、筛选/下钻/返回、跨卡字段映射和实际 CSV 下载。分别记录编译、测试绑定、宿主部署、查询及浏览器结果；缺少宿主/服务端部署不算验收通过。保持普通宜搭与原 Canvas 回归，正式发布仍需确认。
