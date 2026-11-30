# 全码工作台的数据与工具接入

## 先确认执行位置

| 需求 | 执行位置与依据 |
| --- | --- |
| 构建时查字段、连接器定义或外部资料 | Agent 使用已加载技能、CLI 或当前宿主提供的工具 |
| 使用者打开工作台后查询数据或执行动作 | 页面通过已核实的运行时接口与宿主桥执行 |
| 千问办公里的 MCP 工具调用 | 分别确认 Agent 可调用的工具与应用获准调用的工具，不能互相代替 |

读取当前运行时契约和真实能力信息，记录数据来源、资源或工具标识、参数 Schema、返回映射、读写性质和访问身份。只有运行时已暴露且当前页面可用的方法才进入生成代码；缺失时报告能力缺口。运行时 context 传递真实能力，本地 mock 仅用于标明演示的开发样例。真实测试版本不自动切换 mock。

## 宜搭自定义连接器

加载 [yida-connector](../../yida-connector/SKILL.md)，复用发现、配置和鉴权流程：

```bash
openyida connector list
openyida connector detail <connector-id>
openyida connector list-actions <connector-id>
openyida connector list-connections <connector-id> --json
```

从真实回执确定 `Http_*` 格式的 `connectorName`、动作 `operationId`、所需的 `connectionId` 及参数 Schema。数字 connectorId 用于 CLI 管理，页面使用 connectorName。连接器需要账号鉴权时，沿用该技能的账号配置与回读流程；凭据留在平台侧，不写入页面或聊天。按动作的真实读写性质选择测试输入，CLI test 成功不能代替页面运行态验收。

参数和响应语义参考 [Canvas 连接器调用](../../yida-canvas-custom-page/references/data-bridge-guide.md#在组件里调用平台连接器)。只复用调用契约；Canvas 发布层的自动注入不适用于 CODE_APP。

CodeApp 的运行时接入统一从内置源码取得：

```tsx
import { useState } from 'react';
import { useCodeApp, type ConnectorBinding, type ConnectorInputs } from '@/code-app';

function StatusModule({ binding, inputs }: { binding: ConnectorBinding; inputs: ConnectorInputs }) {
  const codeApp = useCodeApp();
  const [status, setStatus] = useState('尚未读取');
  async function loadStatus() {
    setStatus('读取中');
    try {
      const result = await codeApp.connector.invoke(binding, inputs);
      // 按实际返回 Schema 映射 result 到业务内容。
      setStatus(result === undefined ? '未返回内容' : '读取成功');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '读取失败');
    }
  }
  return <><button onClick={() => { void loadStatus(); }}>读取状态</button><p role="status">{status}</p></>;
}
```

标识、Schema 与输入来自真实回执；业务文件不另建 Provider，保留启动文件已装配的 CodeAppProvider。body/path/query/header 使用对象，宿主负责当前访问者会话与连接器凭据；connectionId 不等于访问授权。宿主的 HTTP/业务错误原样保留，缺能力时得到 CODE_APP_CAPABILITY_UNAVAILABLE，不回退 Canvas window 桥或任意 URL 请求。

## 宜搭数据与基础 utils

业务统一先取得 `const codeApp = useCodeApp()`。用户/语言使用 `codeApp.utils.getLoginUserId/getLoginUserName/getLocale()`；反馈使用 `codeApp.utils.toast/dialog`。可调用的数据方法为 `codeApp.utils.yida.searchFormDatas/getFormDataById/getProcessInstances/getProcessInstanceById`。

复用共享 [宜搭 API 参数参考](../../../references/yida-api.md) 的相应方法段落，只取参数和返回事实。那里的 this.utils 示例属于普通宜搭页面；CodeApp 使用上述门面，且四个方法均显式传入数据所在的源 appType。列表传原 currentPage/pageSize/searchFieldJson/dynamicOrder，详情使用真实 formInstId 或 processInstanceId；不改写响应、不把失败当作零条，也不自动拉全量。

能力、类型、反馈和调用细节见初始化工程 README.md 与 src/code-app。toast 返回关闭函数，dialog 返回 hide/destroy 句柄；不要把 dialog 当 Promise<boolean>。脚手架只实现选定的反馈参数，不透传旧组件库全部选项。已生成工程的能力源码随自身快照保留，升级 CLI 不会自动覆盖它。

## 千问办公 MCP

### Agent 调用

使用当前宿主实际提供的工具发现与调用机制，核对目标服务、真实工具名、输入 Schema 和结果结构。服务已配置不等于已连接、已授权或对当前任务可见；缺失时按宿主支持方式恢复或报告缺口，不编造工具名、服务端地址和调用函数。

构建时返回的数据仅证明当次工具调用结果。若将其用于固定内容或示例，标明来源与静态性质，不能宣称普通使用者打开页面后可以实时刷新。

### 页面运行时调用

先确认当前页面的承载类型、正式 SDK/桥、应用身份和授权范围，再通过该入口执行调用。普通宜搭 CODE_APP 网页、MCP App 和其他千问应用承载类型分别核实；Pin 到导航不自动使页面成为 MCP App，也不自动赋予工具权限。

调用前确认服务已连接、目标工具向当前应用开放且未被禁用，按真实 inputSchema 生成参数。调用时消费宿主建立的身份、会话和实例绑定，不能让页面自行填写他人的绑定标识。宿主 MCP Pool、主进程 service、Electron IPC 和 SDK 内部消息协议不能直接复制成业务页面 API；不从网页直连本机 MCP 端口或暴露 token、stdio 配置和本地路径。

遵循当前桥支持的超时、取消、确认与授权流程。返回值检查 `isError`、业务状态和实际 content/structuredContent，不把文本包装或 HTTP 成功等同于业务成功。页面离开或实例失效后按正式协议释放请求，迟到结果不覆盖当前模块。

没有针对 CODE_APP 的正式调用入口时，说明“页面运行时 MCP 接入未提供”。Agent 代调可以作为已明确授权的独立动作，但不能用于伪装页面按钮已完成运行时接入。不生成未经证实的 `window.QwenWork.callMcp` 等调用。

## 状态与验收

模块分别呈现加载、真实空结果、能力未提供、服务未连接、未授权、失败与成功，并提供适用的重试或配置入口。演示数据明确标识；失败不静默回退成演示结果。查询参数变化后忽略旧请求结果，写操作结果未知时先核对服务端状态，不自动重复调用。

验收通过实际工作台入口执行：连接器参数与上游实际收到的值一致；MCP 调用命中真实工具并正确处理业务结果；普通访问者按自己的身份与授权访问。另验未授权、断连、失败、刷新重入及脱离千问宿主的可用性边界。Agent 的成功回执或本地 mock 通过不算页面运行时验收。
