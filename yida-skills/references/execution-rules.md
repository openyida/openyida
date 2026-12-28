# 常见问题解决方案

| 问题 | 处理 |
| --- | --- |
| 发布提示登录失效 | 先 `openyida login`，再 `openyida publish <源文件> <appType> <formUuid> --health-check` |
| 查已有表单的字段 ID | 字段级命令优先内部解析；仅当歧义未解、页面/流程/公式/数据代码需要多字段映射，或要人工确认时，用 `openyida get-schema <appType> <formUuid> --compact --resolve-fields "字段名"`，只使用唯一命中的 `fieldId` |
| 更新已有表单字段 | 表单用 `create-form` 的 update/add-option/bind-datasource/validation/rule：`openyida create-form update <appType> <formUuid> '[{"action":"update","label":"备注","changes":{"required":true}}]'`；CLI 内部读 schema 并输出 resolved/updated evidence，通常不需要先 `get-schema` |
| 发布提示 corpId 不匹配 | 问用户：确认在当前组织继续操作已解析资源，或 `openyida logout` 后重新登录到正确组织 |

## 发布与验收证据

按环境、组织、appType 保存本轮 CLI 原始回执。已有资源的修改按[修改后业务回归](edit-regression.md)分别核对目标、业务效果和未改部分。

业务关联、流程及自动化按[平台能力契约与任务结束条件](platform-contracts.md)确定证据范围与结束条件。配置回读、实际运行验收和业务持续对账分别记录；复用有效结论不取消 CLI 的必要校验，也不自动新增定时扫描。

### 应用运行态主题

使用 `openyida app-theme runtime <appType> --json` 读取实际主题准入和生效模式。`themeCapability=modern` 要求服务端 Agent 来源有效、`appThemeEnable=y` 且 `appThemeMode=modern`；旧版返回 `legacy`。查询失败、缺失字段或身份不一致时保持未核实，不能改用应用详情里的保存值推断新版。接口不提供 `isV4`，平台版本和灰度由服务端决定。

创建和主题配置回执里的 `runtimeContextVerification` 单独记录这项查询；`themeVerification` / `themeCompletion` 继续表示配置回读。服务端上下文核实后，`runtimeVerified` 仍为 `false`，须用实际页面和交互证据验收浏览器。

### 主题上传与绑定

- 上传成功须 `themeUpload.status=uploaded`、`uploadedThisRun=true`。核对目标、文件名、`sourceSha256/sourceBytes` 和 `cssUrl`，保存到执行记录或 `build-manifest.themeEvidence`；CSS 变更后重新上传。
- 绑定成功须 `themeVerification.scope=configuration_readback`、`operation=bind_resource`、`verified=true`，且 `colour=custom`、主色符合设计、`customThemeStyle.enabled=true`、URL 与上传回执一致；导航单独回读。
- `not_requested` / `operation=preserve` 按已有主题复用记录。上传 `unknown` 或绑定失败时保留 appType、资源和错误，先只读核实，再决定是否重试。
- `sourceSha256` 对应实际上传字节；`resourceContentVerified=false` 表示远端文件内容尚未比对。`runtimeVerified=false` / `runtimeVerification.verified=false` 表示页面未验，`iframePropagation` 是配置；均不能单独诊断主题加载失败。`app-settings --section theme` 仅提供入口。

### 应用主题配置完成条件

完整主题须 `themeCompletion.complete=true` 且覆盖本轮要求；上传或字段回读成功不能替代配置完成。

- **modern CSS**：保存前后均有 modern 依据；`colour=custom`、CSS 主色、启用的 URL 与上传结果一致，本轮导航配置回读一致。
- **legacy CSS**：已确认应用及 CSS 范围，保留 legacy；资源、主色及导航一致。旧协议 `side/top/l_shape` → `ver/hoz/ver`，`white/gray` → `light`，不升级主题。
- **预置主题**：保存预置 key、清除旧 CSS 和自定义主色，核验导航；无需上传。
- **仅主色或导航**：`status=partial`，不能报告整套主题完成。

从零新建应用必须同时核实 modern 配置和运行态。迁移、复刻、拆分和重建由 `yida-app` 按基于已有应用流程区分来源与目标，用“换成新版界面，功能和审批不变（推荐）”和“界面、菜单和操作步骤都照现在的来”说明具体变化并等待明确选择；已有回答复用。`import --theme-mode` 按选择传 modern 或已核实的源主题模式，配置与运行态均须一致；主题参数不代表页面改造或全量复制已完成。源主题不明时先核实，不猜测。查询失败时保留已创建的 appType，先只读核实，不重新创建。历史 302 不能跳过当前上传或静默改为主色；失败保留资源，先只读核实。`sample` 仅是生成方式，有效 CSS 可直接上传。配置完成不证明浏览器生效。

### 本地浏览器验收

- 先读取 `builder_path.browser_verification` 并核实执行位置。浏览器验收仅限用户本机 Agent，使用已有工具、登录态和正确目标；云端、沙箱、远程或未知位置一律跳过，即使有浏览器、登录态或公开 URL，也不得打开。能力不足时记录待验，不安装工具或注入凭据补验。
- 各环境均执行编译、发布回读、资源/配置核对和数据 query。云端的页面未验状态留在内部，按[完成总结](user-facing-summary.md)交付业务结果与真实入口，不默认交给用户补验。
- 运行态通过须有页面和交互证据；`browser_handoff`、打开标签页及完整性检查只证明各自结果。用户明确要求的页面验收未执行时，记录未完成；入口按权威 URL 及配置回读登记。
