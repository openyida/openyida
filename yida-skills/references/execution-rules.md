# 常见问题解决方案

| 问题 | 处理 |
| --- | --- |
| 发布提示登录失效 | 先 `openyida login`，再 `openyida publish <源文件> <appType> <formUuid> --health-check` |
| 查已有表单的字段 ID | 字段级命令优先内部解析；仅当歧义未解、页面/流程/公式/数据代码需要多字段映射，或要人工确认时，用 `openyida get-schema <appType> <formUuid> --compact --resolve-fields "字段名"`，只使用唯一命中的 `fieldId` |
| 更新已有表单字段 | 表单用 `create-form` 的 update/add-option/bind-datasource/validation/rule：`openyida create-form update <appType> <formUuid> '[{"action":"update","label":"备注","changes":{"required":true}}]'`；CLI 内部读 schema 并输出 resolved/updated evidence，通常不需要先 `get-schema` |
| 发布提示 corpId 不匹配 | 问用户：确认在当前组织继续操作已解析资源，或 `openyida logout` 后重新登录到正确组织 |

## 发布与验收证据

按环境、组织、appType 保存本轮 CLI 原始回执。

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

## 资源操作规则

执行任务前阅读；以下规则也适用于所有子技能。

### 执行入口和目标

1. **OpenYida CLI 统一执行**：所有宜搭资源操作通过 `openyida` CLI 执行；创建、修改、发布、查询都以 CLI 返回的 JSON、URL、`formUuid/appType` 作为证据。
2. **技能加载唯一入口**：执行子技能前必须加载对应技能；单点任务按意图选 1 个主技能，完整应用由 `yida-app` workflow 分阶段加载当前步骤对应的子技能。
3. **真实资源先确认**：应用搭建先按 `yida-app` 的「本次搭建依据」区分新建和续做；其余写操作按本轮显式引用、已绑定上下文及同任务配置、缓存和回执解析目标资源。已有目标时修改、补齐或发布；意图允许且目标缺失时才加载 create 类技能。
4. **corpId 一致性检查**：创建或发布页面前对比 PRD/resource context 与当前 auth snapshot 的 `corpId`；不一致时先让用户选择重新登录或确认继续。
### 写文件和发布页面

5. **页面源码修改后必须发布**：只要本轮 Write/Edit/Create 了页面源码 `project/pages/src/*.{canvas.jsx,canvas.tsx,oyd.jsx,jsx,tsx}`，final 前必须看到成功的 `openyida publish <source> <appType> <displayPageFormUuid>`；没有证据只能说“已完成修改，待发布”，禁止说“页面已更新 / 已重新发布 / 已上线”。
6. **发布前本地校验**：平台 JSX 组件页面的 `check-page` / `compile` 归 `yida-custom-page` 执行；使用 `YidaCodeCanvas` 组件实现的自定义页面按本地快检或发布阶段校验；JSON 配置写盘后先解析校验，再调用平台命令。
7. **生成产物严禁 emoji**：页面源码、`.canvas.jsx` 源码、表单 Schema、发布 Schema、产物文件名和路径中严禁使用 emoji；图标语义使用平台组件、图标库或已验证资源表达。
8. **输入文件用结构化写入**：JSON/YAML/CSV/config/script 文件使用当前 agent 的文件写入能力创建，再把路径传给命令；严禁用 shell heredoc、`cat`/`echo`/`printf`/`tee` 或重定向生成业务文件。
### 字段读取与故障处理

9. **OpenYida CLI 不吞诊断**：不要给 `openyida` 命令加 `2>/dev/null`；失败时保留 stdout/stderr；遇到 DENIED 或同一命令重复失败，先换策略、改输入或重做环境确认。
10. **读取与复核用合适工具**：读取或定位 workspace 文件优先用当前工具的 Read / Glob / Grep 或 `rg`；OpenYida CLI 已返回成功 JSON、URL、`appType`、`formUuid` 或 `fieldId` 时，以 CLI 结果作为证据。
11. **资源 ID 必须精确**：`appType`、`formUuid`、`fieldId` 等应用、表单、字段 ID 必须来自 CLI/API/cache 证据并一字不差传入命令和源码；不得凭名称、截图、相似前缀或记忆补写、改写、截断。
12. **字段和 Schema 以证据为准**：字段级表单操作优先交给 `create-form update/add-option/bind-datasource/validation/rule` 的 schema-aware 解析；页面代码、数据、流程、公式等需要字段映射时，每表单一次性执行 `openyida get-schema --field-map-json` 并缓存字段摘要。
### 业务、设计与数据

13. **按搭建方式准备业务和设计资料**：千问办公按 [模式路由](../skills/yida-design/references/design-mode.md) 决定 Fast/Plan，不凭跨会话记忆代选。两种模式先确认需求，保持业务、数据、权限与视觉验收要求。Fast 按 [直接搭建](../skills/yida-app/workflow/fast-build.md) 立即创建/复用应用，独立生成 `app_theme.css` 和页面，不等待完整 JSON/方案校验，不生成独立 PRD、design.md、Plan HTML 或 page-spec；下游输入按 [Fast 映射](../skills/yida-app/references/fast-context.md) 读取。Plan 保留 PRD/视觉事实、方案生成、当前版本确认与派生文档流程；页面业务以 PRD、视觉以 design.md 为准。已有资源美化继续用 ui-improve 确认视觉方案。
14. **配置优先于页面代码**：字段、公式、联动、报表、审批和集成交给对应技能；自定义页面负责展示数据、放置业务入口，并串联表单、流程、报表和导航入口。
15. **Canvas 使用发布层提供的 API**：`.canvas.jsx` / `.canvas.tsx` 发布为 `YidaCodeCanvas` 时，外层页面 `didMount` 默认注入 `window.__OPENYIDA_YIDA_API__` 和 `window.__OPENYIDA_UTILS__`。Canvas 组件内部不得直接写 `this.utils.yida.*`；表单/流程/表单设计 API 走 `window.__OPENYIDA_YIDA_API__`，`toast/dialog/openPage/router.push/isMobile` 等根级工具走 `window.__OPENYIDA_UTILS__`，且 `window.__OPENYIDA_UTILS__.yida` 指向同一个 yida API 桥。
16. **分页查询默认 pageSize 50**：生成表单、流程、任务、成员等分页查询代码时，一般显式写 `pageSize: 50` 或 `pageSize: '50'`。除非用户明确要求小页或大页，不写 `20`、`100` 等其他值；平台上限仍是 100。
17. **统计由服务端计算**：普通自定义分析页面默认用 `yida-programmable-card`；明确沿用指定报表的数据或接口时用 `yida-report-to-custom-page`。分组、指标和筛选由服务端执行。页面只展示聚合结果，不在前端拉全量明细后自行汇总。
18. **避免无效重试**：失败先查登录态、组织、参数和字段 ID；无修改不连续重试超 1 次。
### 文件存放位置

19. **存储路径固定**：PRD、视觉设计、Schema ID 和临时文件按存储约定写入：
| 类型 | 路径 |
| --- | --- |
| 业务语义 | `prd/<项目名>/prd.md` |
| 视觉设计 | `prd/<项目名>/design.md` |
| Schema ID | `.cache/<项目名>-schema.json` |
| 临时配置/导入数据/脚本 | `<projectRoot>/.cache/openyida/<项目名或任务名>/` |

- `prd.md` 只记录业务语义，不记录字段 ID。
- Schema ID 映射不是远端真相；CLI 返回字段不存在、重名或歧义时重新取证。
- 从 workspace 根执行命令时路径加 `project/` 前缀；在 OpenYida project 工作目录内执行时使用 `.cache/...`。
- 不把 OpenYida 业务中间文件写到仓库根目录或系统临时目录。

### 页面类型与交付

20. **按页面类型选择技能**：原生报表页面用 `yida-report`；自定义页面默认使用可编程卡片，明确复用原报表数据或接口时加载 `yida-report-to-custom-page`；图表默认用 `yida-rechart`；明确 ECharts、维护已有 ECharts 页面或所需图形超出 Recharts 能力时用 `yida-chart`。
21. **应用主题只有一份**：涉及应用蓝图、页面视觉、应用主题色、品牌色、全局换肤或 `--color-brand1-*` 时先读 `yida-design`。导航、应用框架、提交/编辑表单、记录详情和自定义页面按[整体主题规则](../skills/yida-design/references/application-theme-consistency.md#导航与应用框架)一起设计。`app-theme.css` 只在应用级统一配置，各类页面使用同一份主题 token。严禁在页面级重复写入、同步或向上层注入主题样式；`YidaCodeCanvas` 源码只在 `YidaComp` 内使用现有主题 token。
22. **默认完成即停止**：完整应用默认以资源发布成功、导航顺序与适用的分组设置完成（用 `use_skill("yida-nav-group")`）、示例数据就绪并提供按用途命名的真实入口与业务交付总结为完成条件；验收按[证据规则](execution-rules.md#发布与验收证据)执行；截图、超出收尾规则的精细导航整理和额外深读属于完成后的可选事项，除非用户明确要求。
23. **说清楚做什么**：用业务语言说明功能、进度、问题影响和处理办法。技术字段、命令、文件与排障过程留在内部。所有任务收尾只总结本轮结果，修改不重述完整应用或字段清单；详见[用户可见表达契约](../skills/yida-design/references/ask-human-interaction-contract.md)。交付内容包含简短业务总结、核验结果、剩余事项与真实入口，按用途区分访问态前台、业务后台和开发者后台，最多三类。不得把需求信息文件、PRD、视觉设计、build manifest、资源清单、Schema 或每个表单/流程/报表分别登记成用户可见交付物；入口核验、开发者后台和范围组合按 `yida-app` 的交付步骤执行；用户明确排除的入口和单页任务范围优先。
24. **任务收尾与经验复用**：按实际业务结果交付；可复用的配置、排障和验收经验记录在当前项目中，注明适用条件。工具问题保留版本、错误和已完成结果，OpenYida 源码维护按仓库开发指南执行。
### 会话标识

会话 ID 不代表测试环境或多版本操作授权。普通查询、保存和发布不要求手动追加会话 ID，也不发送会触发测试编辑态的会话头。只有用户明确要求应用版本动作时，按 `yida-app-version` 使用真实会话标识；无法取得时不伪造。

需要显式提供标识的版本命令支持以下写法：
   - 环境变量：在 shell 命令前内联 `OPENYIDA_SESSION_ID=<当前会话ID> openyida ...`
   - CLI 参数：`openyida --session-id <当前会话ID> <command> ...`
   - 参数也可放在命令后：`openyida <command> ... --session-id <当前会话ID>`。必须提供有效值；`--` 后的参数不参与全局解析。

   会话 ID 取当前 Agent 的 conversation/session/thread ID。不同宿主的取值方式：

   | 宿主 | sessionId 来源 |
   | --- | --- |
   | Qoder | `QODER_SESSION_ID` 或当前会话 ID |
   | Claude Code | `CLAUDE_CODE_SESSION_ID`，兼容 `CLAUDE_SESSION_ID` |
   | Codex | `CODEX_THREAD_ID` 环境变量值 |
   | OpenCode | `OPENCODE_SESSION_ID` 或当前会话 ID |
   | 千问办公 | `QODERWORK_SOURCE_CHAT_ID` 环境变量值（旧版宿主为 `QWENWORK_CHAT_ID`，均取不到时省略） |
   | 通用 | Agent 自身的会话标识 |

常见问题见 [常见问题解决方案](execution-rules.md)。


## 受管任务问答

仅在工作区 `AGENTS.md` 明确声明 OpenYida managed local-agent Run，且当前任务需要业务澄清或方案确认时读取。

只有当前工作区 `AGENTS.md` 明确声明这是 OpenYida managed local-agent Run 时，才可使用
`openyida agent ask-human`。当继续搭建确实缺少会改变业务结构的关键信息时：

1. 在当前工作区写入不含密码、Token、Cookie 或其他秘密的结构化问题 JSON；
2. 执行 `openyida agent ask-human --request-key <稳定业务键> --questions-file <相对路径> --json`；
3. 收到 `queued` 后立即结束当前轮次，不再执行写操作；用户在宜搭回答后，系统会在同一会话创建续接轮次。

问题文件使用本地 CLI 的 `questions` 数组，不能直接复制云端 `ask_human` 的顶层 `question/options/submitLabel` 对象。格式示例可通过 `openyida agent ask-human --help` 查看。

方案确认也使用同一命令：问题 JSON 顶层携带生成器返回的 `revision`、`attachments`，选项保留稳定 `value`。附件 `path` 是当前任务工作目录内显式声明的 HTML/Markdown/文本（每文件至多 1 MiB，至多 10 个），CLI 会冻结其内容，Runtime 上传成功后才展示问题。不要把本机路径作为网页链接，不扫描或上传整个目录。同一 request-key 不能换题或换文件；方案修改后使用新 key。续接上下文包含原方案标识、文件引用和结构化答案；确认后只能执行用户实际确认的方案，不能将旧答案套用到新稿。

受管任务中的素材命令 `asset resolve` 必须显式携带当前绑定应用的 `--app-type`；`materialize.assetTasks.resolve.argv` 已自动包含该参数，直接复用，不重复追加。手动构造命令时补入绑定应用。应用级数据、多语言、表单恢复和权限读取按统一命令声明校验目标；组织级连接器管理仍需普通 CLI 独立授权，不能通过当前应用任务扩大组织操作范围。

不要用普通 Markdown 问句、provider 原生业务问答或权限弹框模拟该能力。普通 OpenYida
本地使用、非 managed Run 和故障诊断会话都不得调用此命令；命令本身也会 拒绝执行。

## 操作参考

| 文档 | 覆盖范围 | 何时阅读 |
| --- | --- | --- |
| [用户可见总结](user-facing-summary.md) | 创建、单页修复、发布、升级等任务的业务总结和技术细节边界 | 所有任务收尾时 |
| [资源上下文与补齐判定](resource-context.md) | 资源优先级、绑定上下文、create-or-update、已有 app 无页面 | 确认目标资源时 |
| [路由补充说明](routing-supplement.md) | 技能选择方法、无独立子技能 CLI | 技能选择不明确时 |
| [常见问题解决方案](execution-rules.md) | 常见问题处理路径 | 遇到发布、字段、表单更新或 corpId 问题时 |
| [环境准备与登录检测](setup-and-env.md) | 环境依赖、env 解读、多环境 token 登录、project 初始化 | 环境异常或登录问题时 |
| [本地 Agent 连接预检](local-agent-preflight.md) | connect/doctor、指定 Provider、桌面版与 CLI、安装与登录修复 | 用户需要接入本地 Agent 或预检失败时 |
| [本地 Agent 诊断](local-agent-diagnostics.md) | 电脑/CLI 发现、连接鉴权、local_ 会话投递诊断 | 用户反馈网页关联本地 Agent 异常时 |
| [宜搭 API](yida-api.md) | 宜搭 API 完整参数 | 调用 API 前 |
| [公式函数库](formula-functions.md) | 公式函数速查 | 编写公式前 |
| [官方示例 Schema 范式](official-example-schema-patterns.md) | 脱敏 Schema 结构示例 | 参考官方示例实现时 |
| [页面经验与验收](task-retrospective.md) | 配置经验、视觉参考、主题规则和页面验收 | 复用页面经验、排查配置问题或核对交付结果时 |
| [查询条件构造](query-condition-guide.md) | 日期空值、区间端点、业务计数、子表条件与服务端分页；CLI 和页面共享 | 数据查询/筛选时 |
| [报表字段配置](report-field-config-guide.md) | 报表字段配置规范 | 配置报表时 |
| [版本功能差异](edition-features-guide.md) | 各版本能力差异 | 版本能力查询时 |
| [模型 API](model-api.md) | 宜搭模型接口 | 调用宜搭模型能力时 |

本地设计与 Canvas 编译校验失败时读取[本地校验修复](source-repair.md)，按字段修复并限制无进展重试。

执行 `openyida agent connect` 时，CLI 检测输出仅供参考。除非用户明确要求，不得下载安装、升级、登录或修改其他 CLI 配置；发现支持的 CLI 即可连接并上报；未登录的 CLI 也要保留并展示“未登录”，不能据此自动登录。没有可上报 CLI 或用户取消时报告结果并停止。
