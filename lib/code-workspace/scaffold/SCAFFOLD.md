# CodeApp 页面基础

React 19.2.7 由宿主提供，页面默认导出组件，不能自行 createRoot。工程内源码可编辑；依赖及编译 preset 使用 OpenYida 固定版本，不能自行安装任意 npm 包。普通宜搭自定义页面仍使用自身载体与 this 上下文，不引用本工程入口。

业务调用统一从 `@/code-app` 的 `useCodeApp()` 取得 utils、数据和连接器，不从 UI 组件导入另一套 toast，也不使用 this。运行时由宿主提供；本地合成数据应显式标注，不作为接口失败的回退。

## 选用组件

- 基础：Input、Textarea、Card、Table、Skeleton、Button、Badge、Alert、Label、Tabs、Separator。
- 状态：Empty/EmptyState（empty/no-results/error/forbidden/unavailable/loading）、Spinner、ErrorBoundary/SectionErrorBoundary。
- 反馈：`utils.toast/dialog` 共用内置 Sonner/Radix 组件与实例主题。声明式 DialogContent 自动使用当前实例 Portal，原始 Radix Portal 不应脱离实例根节点。
- 组合：DashboardCard 支持 actions、tabs、真实 skeleton loading；DataTable 接收服务端当前页、总数、排序条件及回调；TopNavShell、SidebarShell、LShapedShell 提供页面布局。
- 导航表现：Breadcrumb、Pagination。分页是受控按钮；真实路由、详情返回和恢复由业务路由接入，不由这些控件猜测。

模块渲染异常用 SectionErrorBoundary，查询失败用请求状态。边界的 resetKeys 由业务传入稳定的模块/详情标识，onReset 处理可恢复状态；onHome 只接受实际可用的回调，不默认跳到网站根路径。不把原始异常详情展示给普通使用者，排障可通过 onError 取得。

DataTable 的 currentPage 从 1 开始，getRowId 必须使用稳定业务标识。data 是接口的一页，不再本地分页、排序或统计。onPageChange/onSortingChange 由业务更新查询条件；筛选或排序变化回到第 1 页，忽略旧请求结果。总数由服务端返回；失败通过 error/onRetry 呈现，不能传空数组伪装成功。loading 时隐藏旧记录并禁用排序/分页。

## 主题、密度和容器

```tsx
import { CodeAppProvider } from '@/code-app';
import { fromDesignPalette } from '@/lib/theme';
// 选定设计主题后映射，不强制每页使用此配色。
const tokens = fromDesignPalette({ primary: '#2563eb', background: '#fff',
  surface: '#fff', text: '#111827', muted: '#6b7280', border: '#d1d5db' });
// 在原 main 的 Provider 上传入 theme、density、tokens，保留真实 runtime。
// <CodeAppProvider runtime={runtime} theme="light" density="comfortable" tokens={tokens}>...</CodeAppProvider>
```

选用已有 yida-design 主题时，使用 `fromYidaThemeVariables(resolvedVariables)` 映射其颜色契约：`--color-brand1-6` → primary/ring、`--pod-page-bg-color` → background、`--pod-card-bg-color` → card/popover、`--color-text1-4/3/5` → 正文/辅助/主操作文字、`--color-line1-1` → border/input、`--color-fill1-1` → muted/secondary/accent。先解析选定主题中的 var()，缺值会明确报错；不复制面向 RenderEngine 的全局 CSS、表单样式和全部平台变量。已使用 app-platinum 实际配对 CSS 验证此映射。

主题限实例作用域，不修改 html class、父页面样式或全局存储。HEX/HSL 统一转为 HSL 通道；OKLCH、透明颜色需明确转换后再传。自定义文字与背景须一起检查对比度；自动切换明暗时应提供对应主题 palette。Portal 保留当前实例主题。UiProvider 只用于不依赖业务能力的独立组件测试；真实页面仍使用 CodeAppProvider。

compact/comfortable/spacious 分别为 12/14/16px 正文字号、28/34/40px 控件高度；窄容器的 spacious 降为 comfortable，粗指针控件最小 44px。容器宽度通过 ResizeObserver 测量，卸载移除监听，不轮询。

使用 `.ca-grid` 搭配 `.ca-col-4/6/12`；在 1024/768px 容器断点降列。文本允许换行，宽表格只在自身滚动区域横向滚动。页面壳有一个主内容滚动区，可用 style.height 适配承载区域；导航只接受实际 href 或 onSelect，标准宜搭应用使用真实 href 整页跳转，不做 SPA 内嵌。

组件参考 dingtalk-ai-app 的固定版本并完成最小适配：移除 next-themes、专有鉴权、SvgIcon、HoverActionBar 和后端依赖。未迁入整套 Vite、图表或上传框架；按页面需求组合，不生成固定 KPI、假菜单或演示业务数据。

## 报表与独立分析卡片

从 `@/components/analysis` 使用 AnalysisCard、AnalysisChart、AnalysisMetric；从 `@/code-app/report` 使用 useAnalysisQuery、筛选/下钻转换、CSV 与固定 CDN 加载器。平台请求由 `useCodeApp().utils.report` 委托宿主，脚手架不包含会话/CSRF 或任意 URL 请求代理。

AnalysisCard 接受 title、source（appType、config、drillDimensions、可选 mode），以及可选 option(result,config) 或 children(query)。config 为真实 V2 数据源、维度、指标、筛选、排序和分页。默认柱图是起始源码，可改成任何 ECharts option；AnalysisMetric 只显示调用者提供的真实统计，不自行汇总截断分页。

queryResult 保留 offset/limit/totalCount，query 仅返回 rows。报表方法还包括 capabilities、validate、startQuery、poll、export，均显式传源 appType。只读访问者按服务端权限查询；配置缺失、宿主未提供方法、服务端能力未开放、无权限和错误分别反馈。不将失败改成零条，不使用演示数据回退。

每卡独立刷新、分页和下钻；条件变化取消旧请求并清除旧路径。跨卡联动由页面通过显式字段映射修改 config.filters；不要按不同数据集字段同名而隐式关联。多卡同页不创建多个 Provider。

默认不轮询。mode:'async' 显式发起任务，pending 时调用 checkTask() 手动读取任务；普通查询只在加载、条件变化或刷新时请求。用户要求实时/周期更新或自动跟进时，可在业务模块基于 refresh()/checkTask()/utils.report 编写相应调度，处理请求重叠、可见性、失败及卸载清理；这属于业务源码能力，不受卡片预设限制。

ECharts 5.6.0 从已核实的 g.alicdn.com 固定资源加载，按窗口复用，失败及超时后清理并允许重试。wordcloud=true 时在 ECharts 就绪后从同一公司 CDN 加载 echarts-wordcloud 2.1.0；其他图表资源也须先确认公司 CDN 地址，不添加外部回退。React19 继续来自宿主；不复制普通 Canvas 的 echarts/recharts/antd bare import 或 CodeCanvas 动态执行器。图表组件支持任意 option 对象，提供当前所用加载器/图表交互接口类型；不声称对全部 ECharts option 做完整类型校验。主题颜色来自本实例 token，显式 option 覆盖保留，resize/dispose 随生命周期清理。

“导出当前页结果”只导出眼前这一页，独立标识 current-page；“导出筛选范围汇总”调用服务端完整筛选导出，仅按实际能力开放，受权限和行数/体积上限约束。报表提供聚合结果、筛选和下钻，不提供记录明细接口。需要查看原记录时，使用已核实的标准源应用入口整页跳转；单独开发业务记录列表时使用宜搭数据方法并独立核对权限、过滤和分页，不当作报表同口径明细。

已有原生 cardCode 仍依赖标准应用 RenderEngine；使用源报表真实链接整页跳转。这里接入独立 V2 查询卡，不宣称支持原生卡片嵌入。

真实页面通过 columnTitles 为输出别名提供业务名称。默认图表 data 项保留 raw 源聚合行供选择/下钻；自定义 ECharts option 也应保留 raw，或在自绘内容中直接调用 query.select(row)。数据表提供可键盘操作的下钻/选择按钮，零值图形不可点击时仍可到达同一分析路径。


## 按需组合样例与内部路由

最小启动页不预装侧栏或指标。按需求通过已安装 OpenYida 的 sample 提取源码；显式输出到目标文件前先保留本地修改。

```bash
# 业务操作型：读取、筛选、服务端分页、详情、返回、工作笔记离开保护。
openyida sample yida-code-app resources --output ./workspace/src/resources.ts
openyida sample yida-code-app business --output ./workspace/src/App.tsx
# 门户组合型：两个或更多已核实标准应用入口 + 内部业务模块。
# 门户复用 Business 的列表与详情；不会创建第二个运行时或第二个活跃路由器。
openyida sample yida-code-app business --output ./workspace/src/Business.tsx
openyida sample yida-code-app portal --output ./workspace/src/App.tsx
```

resources.ts 中的 applications 填写从目标环境实际资源回读得到的 id/name/href；form 填写真实源 appType、formUuid、titleField 与需要时的 filterField/filterOptions/pageSize（默认50）。缺绑定显示“尚未连接业务来源”，不生成假的记录或可点击占位入口。样例是可改源码，不规定所有页面必须使用这套布局、配色或信息层级。

复杂业务模块采用已冻结 react-router-dom 的 createHashRouter + RouterProvider，URL仍为 #/records、#/records/真实标识?page=2；它支持 useBlocker，普通 HashRouter 不支持该阻拦合同。只保留一个活跃路由器和启动层 CodeAppProvider。轻页面无须路由壳。未知地址显示未找到；详情失效保留错误与返回入口，不替换成其他记录。

`@/navigation` 提供可选的 useViewRestore({ready,scrollRef})、useUnsavedChanges({dirty,onSave})。前者由 ready 明确等数据布局完成，再恢复当前路由滚动位置；默认使用 ca-shell-main，也可传实际主滚动容器 ref。URL保存必要非敏感筛选和页码，会话存储只写滚动数值，key隔离组织、当前用户、CodeApp和路由。BFCache恢复时重新加载真实宿主，避免复用冻结的身份/权限/业务数据；普通整页返回由宿主重新装配并读取数据。不存凭据、业务记录正文或未经约定的草稿。

useUnsavedChanges放在上述 data router 的稳定布局中。内部Link/navigate和浏览器后退/前进由useBlocker处理；标准应用保持普通a的真实href，并接onExternalLinkClick；浏览器关页/刷新使用beforeunload的原生提示。应用内离开可选择继续编辑、放弃，以及有真实onSave回调时的保存并离开；保存失败保留当前页和错误，不伪造成功。业务在成功保存或明确放弃后更新自己的dirty状态；标准应用自身的返回与草稿规则不改。标准应用不使用Router Link/navigate、iframe或猜测returnUrl。

## 显式本地合成预览

```bash
openyida sample yida-code-app local-preview --output ./workspace/.cache/code-app-preview.cjs
node ./workspace/.cache/code-app-preview.cjs ./workspace --mock success
# 另三种明确选择：--mock empty / --mock forbidden / --mock error
# 可选 --port 0（系统分配）或指定空闲端口；Ctrl+C结束。
```

启动器绑定到生成它的实际OpenYida安装位置；移动、升级或卸载CLI后重新提取，不依赖猜测全局npm目录。它只监听127.0.0.1，输出实际URL；用同一CodeApp编译器、固定React19与单一root挂载。顶部始终标明“本地合成数据”，数据、运行包和HTML只写工作区.cache/code-app-preview并从源码上传排除。合成读取覆盖成功/空/拒绝/失败；连接器只做合成回显，不发业务请求；报表等未提供能力明确缺失，不假称全接口模拟。仅预览本地源码，编译失败保留源码并停止，不上传/送测/发布，不代理真实接口，不读取凭据，不自动watch或轮询；改代码后重启预览。

本地合成预览不能代替真实sync-test与浏览器验收。真实preview和正式页不会加载本地fixture或在失败时回退合成数据。
