# CodeApp 数据与工具

## 能力入口与来源

Agent 在构建时通过 CLI 和对应资源技能查找源应用、字段、连接器与数据。页面运行时使用本地能力源码，由宿主按当前访问者执行；构建时工具可用不代表页面可用。共享[数据与连接器参数事实](../../../references/data-runtime-contracts.md)不含任何载体的初始化代码；本文仅写 CodeApp 的调用方式。

统一取得 `const codeApp = useCodeApp()`：

| 能力 | 当前调用 |
| --- | --- |
| 用户/语言 | codeApp.utils.getLoginUserId/getLoginUserName/getLocale() |
| 通知/弹窗 | codeApp.utils.toast/dialog |
| 表单列表/详情 | codeApp.utils.yida.searchFormDatas/getFormDataById |
| 流程列表/详情 | codeApp.utils.yida.getProcessInstances/getProcessInstanceById |
| 连接器 | codeApp.connector.invoke(binding, inputs) |

调用前查看工程 src/code-app/types.ts，使用其中声明的方法和参数。toast 返回关闭函数，loading 持续显示直到关闭。dialog 返回 hide/destroy 句柄；onOk()/onCancel() 不接收参数，callback(confirmed) 接收确认或取消的布尔结果；dialog 不返回 Promise<boolean>。能力文件随源码快照保留，CLI升级不自动替换已生成源码。

## 数据接入

从真实 schema 确定字段，不从标签猜编码。每个调用显式传数据所在的源 appType；formUuid、formInstId 与 processInstanceId 不能互换。列表在服务端分页/筛选/排序，当前页不是全量，不拉全量制造指标。按真实返回结构写业务适配；原始表单/流程形状可能不同，错误响应不当空数组，0/false保留。

```tsx
import { useCodeApp } from '@/code-app';

export function useSourceRecords(source: { appType: string; formUuid: string }) {
  const codeApp = useCodeApp();
  return (currentPage: number, searchFieldJson: string) => codeApp.utils.yida.searchFormDatas({
    appType: source.appType, formUuid: source.formUuid,
    currentPage, pageSize: 50, searchFieldJson,
  });
}
```

source 从真实回执装配。业务模块承担加载、异常、分页重置和字段展示，取消或忽略过期请求；卸载后不回写状态。写入、发起或处理审批不在这四个方法中，不凭普通页面示例生成不存在的方法。

## 自定义连接器

用 [yida-connector](../../yida-connector/SKILL.md) 发现/配置平台资源：connector list、detail、list-actions、list-connections 的真实回执提供 binding 与输入 Schema。需要鉴权时按该技能完成平台配置，凭据不进入源码；CLI test 成功还需页面按钮实际调用验证。只读与写动作按真实业务性质处理，结果未知的写入先回读，不自动重复。

```tsx
import { useCodeApp, type ConnectorBinding, type ConnectorInputs } from '@/code-app';

export function useExternalAction(binding: ConnectorBinding) {
  const codeApp = useCodeApp();
  return (inputs: ConnectorInputs) => codeApp.connector.invoke(binding, inputs);
}
```

binding 使用 Http_* connectorName、operationId 和需要时的 connectionId；数字 connectorId 仅用于 CLI 管理。inputs 的 path/query/header/body 传对象。响应依据真实动作 Schema 取值，不能把 HTTP200 当业务成功。根 Provider 由 main.tsx 装配，模块不创建另一套 context，不回退普通页面 window 桥或任意 fetch URL。

对照动作详情准备四类 inputs，并显式传入执行所需的非敏感固定值，例如动作已声明的 `Content-Type`。CLI `connector test` 会装配动作默认参数，页面 `connector.invoke` 透传当前 inputs，两者的请求参数要分别核对；鉴权仍由平台连接配置承担，不把认证头或凭据复制进源码。页面实测除了请求成功，还要核对业务字段及 0/false 等值，不能用 CLI 测试通过代替页面验证。

## 报表与未开放能力

分析需求按需读[报表卡片](report-cards.md)，使用独立聚合与同口径下钻/导出，不通过分页明细推算全量指标。宿主缺方法、服务端未开放、无权限与请求失败分别处理；本地模拟必须有可见标记，真实 /preview 从不静默回退模拟数据。

脚手架未提供页面运行时 MCP 或 Pin API。Agent 的 MCP 工具、千问内部 service/IPC 或导航入口不等于 CODE_APP API；用户要求该能力时先核实正式宿主桥、应用权限和协议，未提供则报告缺口，不编造调用函数或暴露凭据。
