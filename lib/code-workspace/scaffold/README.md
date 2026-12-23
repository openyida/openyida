# CodeApp 源码

React 19 全码应用。宿主负责挂载 `src/main.tsx`，并向 CodeAppProvider 传入真实 runtime；在 `src/App.tsx` 和业务模块中写内容。

```tsx
import { useCodeApp } from '@/code-app';

function Orders() {
  const codeApp = useCodeApp();
  async function load() {
    try {
      // 标识来自实际资源回执；appType 始终是数据所在的源应用。
      return await codeApp.utils.yida.searchFormDatas({
        appType: 'APP_REPLACE_WITH_REAL_SOURCE', formUuid: 'FORM-REPLACE_WITH_REAL_FORM',
        currentPage: 1, pageSize: 20, searchFieldJson: '',
      });
    } catch (error) {
      codeApp.utils.toast({ title: error instanceof Error ? error.message : '读取失败', type: 'error' });
    }
  }
  return <button onClick={() => { void load(); }}>读取订单</button>;
}
```

业务统一使用 `codeApp.utils` / `codeApp.utils.yida` / `codeApp.connector`。普通宜搭自定义页面的 this.utils 与 window 桥属于另一载体；这里只复用参数事实，不复用其运行环境。

- 上下文：`codeApp.context` 只读；`utils.getLoginUserId/getLoginUserName/getLocale` 返回当前访问者信息。
- 宜搭：`searchFormDatas`、`getFormDataById`、`getProcessInstances`、`getProcessInstanceById`。全部显式传 appType，保留原分页、筛选、排序和结果；不会把失败改成空数组。表单详情用 formInstId，流程详情用 processInstanceId。
- 连接器：`codeApp.connector.invoke({ connectorName, operationId, connectionId? }, { path, query, header, body })`。绑定来自真实配置，connectorName 是 Http_*；inputs 各项保持对象。平台负责凭据、当前会话和权限，页面不保存凭据。
- 错误：宿主错误的 code/status/message 原样传递。能力缺失为 CODE_APP_CAPABILITY_UNAVAILABLE，无效上下文为 CODE_APP_CONTEXT_INVALID。实例卸载或替换后，迟到请求抛 AbortError；业务模块还须按请求序号忽略旧筛选结果。数据封装不自动轮询、遍历全部分页或建立跨用户缓存。
- Toast：`utils.toast(string | { title, content?, type?, duration?, afterClose? }, afterClose?)` 返回关闭函数；duration 单位毫秒，默认 1500，warning/error 默认 3000，0 与 loading 持续展示。关闭回调只执行一次，第二参数优先。支持 notice/help/success/warning/error/loading。
- Dialog：`utils.dialog(options, afterClose?)` 返回 `{ hide, destroy }`，不是 Promise。支持 type/method 为 show/alert/confirm、title/content/footer、okProps/cancelProps 的 children/disabled、onOk/onCancel、callback、onClose/afterClose、closeable/closeOnEsc/closeOnMaskClick。onOk/onCancel 可异步，返回 false 保留弹窗；失败显示错误。callback 收到确认 true 或取消/关闭 false，每次关闭执行一次；随后 onClose，再执行 afterClose（第二参数优先）。参数以 src/code-app/types.ts 的声明为准。
- Toast 与 Dialog 挂载在本实例主题容器内。Provider 卸载仅清理自己的浮层，且不把卸载当成业务确认/取消。保留一个 Provider；仅在有明确独立实例需求时嵌套使用。

接入数据前通过 CLI/技能查询真实资源、字段和连接器动作，查看源接口参数与响应；这些管理工具不在普通访问者页面内执行。页面请求必须在 effect 或事件中触发，并分别展示加载、空、无权限、缺能力和失败。不把演示数据自动当成真实结果。

使用 `openyida code-workspace sync-test APP_ID 当前目录 --json` 保存、编译和送测，成功后按 testUrl 做浏览器验收。正式发布仍需管理页确认。不要改宿主类型、project.json、workspace.lock.json 或受控依赖版本。

首次构建、送测或本地预览前，在 CodeApp 工程目录执行 `npm ci --include=dev --ignore-scripts`。依赖已安装且锁文件未变时复用 `node_modules`。组件、能力及 CSS 源码随快照构建，不执行项目自定义构建配置，不创建新的 ReactDOM root。

页面组件、主题、密度、容器布局和受控表格请按需阅读 [SCAFFOLD.md](./SCAFFOLD.md)。保持最小启动页，按业务需求组合组件。

报表与卡片：从 codeApp.utils.report 使用有限宿主接口，从 @/components/analysis 组合独立卡片。按需阅读 SCAFFOLD.md 的报表章节。默认不主动轮询；用户要求持续更新时在业务源码中按需求实现调度。

按需门户/业务操作样例、hash路由离开保护和显式本地合成预览见[SCAFFOLD.md](./SCAFFOLD.md)。它们不改变最小初始页，不替代真实送测。
