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

仅当全码宿主已注册并核验 `window.__OPENYIDA_CONNECTOR_API__.invoke` 时，使用如下调用形式，标识和 inputs 均来自真实配置：

```js
const bridge = window.__OPENYIDA_CONNECTOR_API__;
if (!bridge || typeof bridge.invoke !== 'function') {
  throw new Error('当前工作台未提供连接器运行时能力');
}
const result = await bridge.invoke(
  { connectorName, operationId, connectionId },
  { path: pathValues, query: queryValues, header: headerValues, body: bodyValues }
);
```

`body` 传对象；query、path、header 按动作 Schema 传值。处理 HTTP 失败、业务失败和未识别响应，不能统一转换成空列表。鉴权与当前访问者权限以服务端执行结果为准，配置了 connectionId 不等于页面或所有访问者已获授权。

桥未提供时报告运行时缺口，不直接复制 Canvas 的请求代理或拼接调用 URL 绕过宿主接入。宿主实际提供其他正式接口时，按其文档和真实签名适配。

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
