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
