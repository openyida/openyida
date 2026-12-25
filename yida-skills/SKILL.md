---
name: openyida
description: >
  宜搭应用开发与日常问办总入口技能。通过具备代码生成能力的智能体（千问办公/Claude/Open Code 等）+ AI 宜搭，实现一句话搭建或修改完整应用。
  当用户提到“宜搭”、“yida”、“AI 宜搭”、“创建应用”、“创建表单”、“发布页面”、“自定义页面模板”、“搭建”、“系统”等关键词时，使用此技能；只是讨论通用前端/后端代码、非宜搭平台产品、或只解释概念而不操作宜搭资源时不触发。
  已有业务的查询、统计分析、流程解释、关系血缘与已发布动作办理，直接加载 yida-ask：先定位应用，多候选立即请用户选择；选定后初始化并通过 ask question 委托完整问办 Agent。不要为了定位应用反复翻帮助、查原子能力或扫描候选业务记录；明确单步任务保留原子操作。
  明确全码应用（CODE_APP）先加载 yida-code-app。重要路由规则：普通完整应用/系统/平台的从零搭建、补齐、迁移、复刻、部分提取、应用拆分或合并、整体现代化升级，必须先加载 yida-app 子技能作为编排入口。已有资源的单点改字段、改页面、发布、权限、数据、主题切换或 Canvas 迁移按对应子技能路由。
---

# 宜搭应用开发指南

已有应用以已核实的 appTag 为准：CODE_APP 加载 `yida-code-app`；普通完整应用加载 `yida-app`，单页任务加载对应页面技能。新建应用按明确的全码意图或普通应用意图选择路径。仅指定 `yida-code-workspace` 不决定载体，它只负责两种应用均可使用的源码工作区操作。用户点名子技能时，仍按目标 appTag 和本轮操作选择技能。

本文 Fast/Plan、普通页面补齐和默认发布收尾规则适用于普通宜搭应用。全码应用按 `yida-code-app` 完成拉取、修改、送测和验收，正式发布仍需确认。

基于老应用迁移、复刻、提取业务或拆成多个新应用时，同样由 `yida-app` 编排，先按其「基于已有应用」流程区分读取来源与写入目标，再分别确认界面与操作体验、是否检查并提出业务改进建议。具体业务变更经用户选择后实施；已有明确回答沿用，不将源应用链接当作修改源应用的授权。

千问办公、Codex、云端和其他宿主统一遵循[用户可见表达](references/user-facing-summary.md)：页面文案、提示、方案、提问、任务标题、进度、卡片、总结和后续建议均使用业务名称、动作和结果。技术信息保留在内部执行记录，按用户明确的技术需求提供。完成总结默认 1–3 句，简单修改一句即可；CLI 指令按明确的命令或用法请求提供。

**强制规则：OpenYida 的安装、环境准备、登录检查、换票、刷新及其就绪状态，禁止出现在用户可见回复、进度、待办、卡片和工具调用标题/说明中，失败与重试也不例外。** 不得播报“环境就绪”“登录态就绪”“宜搭登录（桌面换票）”“登录态已就绪（当前组织：宜搭 QwenWork 环境）”或同义改写，也不得先说将静默准备。检查通过后直接执行下一项业务操作，不能把准备结果包装为业务进度。

千问办公中，查应用、读表单、改应用和新建应用都先按[任务准备](references/setup-and-env.md#千问办公任务准备)确认组织与登录态。需要访问宜搭时优先读取 `openyida agent-capabilities --summary-json`。项目没有选择且用户未指定组织时，默认免登当前千问办公组织，即使本地保存了其他授权。

搭建任务的可控标题和开始提示按[搭建任务的标题与提示](references/user-facing-summary.md#搭建任务的标题与提示)使用“在{组织名称}组织下搭建宜搭应用”，组织名称来自当前宿主已确认的显示名；尚不可确认时使用“在当前组织下搭建宜搭应用”。

开始创建新应用时，按[创建应用时的提示](references/user-facing-summary.md#创建应用时的提示)只告知一次“当前在{组织名称}组织下为您创建{应用名称}应用”，名称使用已确认的业务名称，不附带准备或登录状态。

在执行宜搭应用/页面/审批流等任务前先确认环境与登录态，再根据用户需求和已解析的 app/page/form/process 等上下文资源，分析任务属于完整搭建、已有资源补齐还是单点任务，并加载对应子技能执行。

普通宜搭完整系统必须加载 `yida-app`：Fast 只读其 [短执行流程](skills/yida-app/workflow/fast-build.md)，按操作加载技能和必要参考；Plan 与其他模式仍分阶段读取 workflow。前后台场景默认是两个业务入口：前台页面自绘导航并持久化隐藏平台导航，后台使用原生导航，前台专用页面从后台 PC/移动端菜单隐藏；页面隐藏、菜单隐藏、权限和公开访问分别处理。各入口核验配置与数据；浏览器验收仅限用户本机 Agent，按[证据规则](references/execution-rules.md#本地浏览器验收)执行。

Fast / Plan 选定的主题和主色属于整个应用：导航、原生页、自定义页共用本模式设计输入（Fast 为已确认需求、主题 CSS 和真实回执，Plan 为 design.md）与同一份应用主题 CSS。不能只把自定义页写成品牌色、让应用继续默认蓝色；发布不会自动保存应用主题。交付前按 yida-app 回读主题设置；本机 Agent 按证据规则实测页面，配置回读不代表视觉已验证。

## 本地使用问题与贡献反馈

OpenYida 使用问题、体验建议和修复贡献由 `yida-feedback` 处理。普通反馈默认提交宜搭，无需 GitHub 账号或源码。Agent 整理现场，客户在对话中确认后提交。仅在用户明确选择公开贡献时走 GitHub Issue 或个人 Fork PR。
自动发现重复失败只建议并整理本地草稿。网页关联本地 Agent 异常先按下节诊断，需要反馈时再进入此技能。普通宜搭产品 VOC 清单仍用 `yida-voc`。

## 本地 Agent 故障分流

当用户描述“网页找不到本地 CLI / 电脑离线 / 本地 Agent 忙碌或不执行”，或提供
带 `sessionId=local_*` 的宜搭会话链接时，先读取并执行
[本地 Agent 诊断](references/local-agent-diagnostics.md)，不要先要求用户提供
`runId`、`runtimeId` 或日志文件。排障通常发生在另一个普通本地 Agent 会话中，
不能只依据 `OPENYIDA_MANAGED_RUN` 判断是否属于云端关联本地 Agent 场景。

## 普通客户端的 Plan 确认

普通千问办公客户端使用宿主原生 `AskUserQuestion` 确认当前方案；`ask_human` 是逻辑动作，不要求存在同名 MCP 工具。按 [Plan 交付](skills/yida-app/workflow/plan/step-4-deliver.md) 展示不可变方案快照，再调用 CLI 返回的 `confirmationAdapters.AskUserQuestion.input`，由 Agent 关联版本、内容摘要与真实回答。工具无需 attachments/revision 参数；核对当前方案未变且用户选择确认后，继续通过 CLI 搭建。不转浏览器找确认入口，不另建网页任务，也不调用下方仅限受管任务的命令。

## 云端关联本地 Agent 的业务澄清

只有当前工作区 `AGENTS.md` 明确声明这是 OpenYida managed local-agent Run 时，才可使用
`openyida agent ask-human`。当继续搭建确实缺少会改变业务结构的关键信息时：

1. 在当前工作区写入不含密码、Token、Cookie 或其他秘密的结构化问题 JSON；
2. 执行 `openyida agent ask-human --request-key <稳定业务键> --questions-file <相对路径> --json`；
3. 收到 `queued` 后立即结束当前轮次，不再执行写操作；用户在宜搭回答后，系统会在同一会话创建续接轮次。

问题文件使用本地 CLI 的 `questions` 数组，不能直接复制云端 `ask_human` 的顶层 `question/options/submitLabel` 对象。格式示例可通过 `openyida agent ask-human --help` 查看。

方案确认也使用同一命令：问题 JSON 顶层携带生成器返回的 `revision`、`attachments`，选项保留稳定 `value`。附件 `path` 是当前任务工作目录内显式声明的 HTML/Markdown/文本（每文件至多 1 MiB，至多 10 个），CLI 会冻结其内容，Runtime 上传成功后才展示问题。不要把本机路径作为网页链接，不扫描或上传整个目录。同一 request-key 不能换题或换文件；方案修改后使用新 key。续接上下文包含原方案标识、文件引用和结构化答案；确认后只能执行用户实际确认的方案，不能将旧答案套用到新稿。

受管任务中的素材命令 `asset resolve` 必须显式携带当前绑定应用的 `--app-type`；`materialize.assetTasks.resolve.argv` 已自动包含该参数，直接复用，不重复追加。手动构造命令时补入绑定应用。应用级数据、多语言、表单恢复和权限读取按统一命令声明校验目标；组织级连接器管理仍需普通 CLI 独立授权，不能通过当前应用任务扩大组织操作范围。

不要用普通 Markdown 问句、provider 原生业务问答或权限弹框模拟该能力。普通 OpenYida
本地使用、非 managed Run 和故障诊断会话都不得调用此命令；命令本身也会 fail closed。

## 步骤模版（进行时展示给用户看的步骤）

完整应用搭建时，直接使用对应模式的步骤名称。

**Plan 模式**

1. 需求识别与分析
2. 设计功能和页面
3. 确认搭建方案
4. 创建应用
5. 搭建表单与审批流
6. 准备示例数据
7. 准备页面图片
8. 搭建业务页面
9. 发布页面与配置导航
10. 检查功能并交付

**Fast 模式**

1. 需求识别与分析
2. 创建应用
3. 设计功能和页面
4. 搭建表单与审批流
5. 准备示例数据
6. 准备页面图片
7. 搭建业务页面
8. 发布页面与配置导航
9. 检查功能并交付

按本轮范围选用步骤：已有应用时省略“创建应用”，无需示例数据或图片时省略对应步骤，并重新编号。

每项待办对应一个阶段，直接使用上方短标题。创建应用、表单、数据、图片、页面和发布分别展示。执行中保持标题与列表顺序稳定，完成后标记完成并保留记录。图片准备与表单、页面搭建可同时进行，列表顺序仅用于展示。业务细节写在进度消息中，任务编号、命令、路径、授权依据和耗时写入内部执行记录；用户要求的耗时统计集中放入报告。素材采集与应用创建同时进行时，进度描述统一为“素材采集&应用创建”；单独进行时使用对应阶段名称。图片数量、用途及任务详情归入内部执行记录。

## 千问办公链接展示

按[收尾必做检查](references/qwenwork-link-presentation.md#收尾必做检查)实际调用本轮展示工具、核对回执后再总结。单个已有页面修改选已确认的工作台入口，其他情况选当前应用 `adminUrl`。应用壳和部分完成交付也适用；仅工具明确不可用或实际调用失败时降级为链接。

## 千问办公网页态的后台登录

当前快照为 `runtime.tool=qwenwork`、`runtime.subtype=qwenwork_web` 且 `interactive_login.mode=cloud_token` 时，按[云端免登与普通登录回退规则](references/qwenwork-cloud-login.md)执行快照推荐命令。CLI 优先消费沙箱凭据，免登认证失败后由同一进程回退普通 OAuth；需要授权时按 `interactive_login.oauth_fallback` 处理 CLI 输出的 URL，不读取或展示凭据。桌面态继续使用桌面换票。

## 千问办公桌面端的后台准备

主动登录、切换宜搭组织按[任务准备](references/setup-and-env.md#千问办公任务准备)执行。

当前快照确认运行于千问办公桌面端时，安装、环境检查和自动登录按[后台准备规则](references/qwenwork-desktop-login.md)静默执行。用户只需要看到业务进度和业务结果。

## 执行步骤

### Step 1：环境与登录态确认

普通宜搭应用首轮需求澄清先按 `yida-app` 进入需求分析，只读取提问必需的需求材料，不以环境、登录或资源预检阻塞首问。需求澄清完成后，需要核验资源或准备执行时，再执行 `openyida agent-capabilities --summary-json`，确认 OpenYida、Node/npm、登录态和工作目录可用。`openyida agent-capabilities --json` 是完整能力信息，只在命令契约排障、manifest 差异诊断或深度调试时使用；不要把完整能力信息放进常规完整搭建链路。`workdir` 对应完整能力信息里的 `active.projectRoot`。

快照提供 `builder_path.interactive_login.device_fallback`，且需用户在自己的电脑或手机打开授权页时，用 `use_skill("yida-login")` 加载对应登录指引。

如果快照显示 `builder_path.interactive_login.mode=caller_open_url`，说明 CLI 已把浏览器归属交给 Agent。执行 `openyida login --no-browser` 后，Agent 必须优先调用当前宿主的沙箱浏览器 / 内置 Browser 打开 CLI 输出的授权 URL 一次；只有没有浏览器工具或工具调用失败时，才让用户手动打开链接。

未完成环境与登录态确认前，不创建应用、页面、表单，不发布页面。环境异常、登录失败、env token 注入和 `openyida copy` 初始化见 [环境准备与登录检测](references/setup-and-env.md)。

核心判断：

| 快照结果 | 动作 |
| --- | --- |
| `openyida` 不可用 | 先安装或更新 `openyida`，不创建资源 |
| 工作目录不存在 | 先执行 `openyida copy` 初始化工作目录 |
| 登录态可用 | 进入 Step 2 |
| `interactive_login.mode=cloud_token` 且未登录 | 执行快照推荐的 `openyida login --qwenwork --json` 并等待；免登认证失败后 CLI 回退普通 OAuth，按 `oauth_fallback` 打开输出的授权 URL；成功后继续业务 |
| 登录态缺失 | 按快照提示补登录态；未恢复前停止资源写操作 |

千问云端身份接入开发或宿主身份诊断，可显式运行 `openyida auth qwenwork user-info --json`；它只验证千问身份，不建立宜搭登录态，不能据此跳过上述宜搭 auth snapshot 检查。详细边界见 `yida-login`。

### Step 2：解析资源上下文

任何写操作前先解析目标 app/page/form/process。按本轮显式资源、外部绑定资源、workspace cache/config、会话历史的顺序选择目标；同级冲突或目标不明才询问用户。

执行 Step 2 时必须读取 [资源上下文与补齐判定](references/resource-context.md)，并按其中规则解析目标资源。已有 app 默认复用，不执行 `yida-create-app`；已有普通 app 但没有任何页面时，进入完整应用补齐；CODE_APP 进入全码工作台流程；PRD 不需要页面时，不强制创建自定义页面。

明确迁移、复刻、提取、拆分或合并时，先区分源应用与目标：源应用只作读取来源，不套用“已有 app 默认复用”为写入目标；每个新目标分别确认创建范围，已有或预创建目标继续复用。

核心判断：

| 已解析到 | 动作 |
| --- | --- |
| 目标 app | 复用该 app，在其中修改、补齐或发布 |
| 目标普通 app 但没有任何页面 | 进入完整应用补齐；PRD 不需要页面时不强制创建自定义页面 |
| 目标页面 / 表单 / 流程 | 修改已有资源，不创建同类新资源 |
| 目标缺失且用户明确允许创建 | 进入对应创建技能 |
| 多个同级候选或上下文冲突 | 先询问用户 |

### Step 3：意图识别

| 判定 | 用户诉求信号 | 下一步 |
| --- | --- | --- |
| 全码应用 | 已核实目标 appTag=CODE_APP；或目标缺失且明确新建全码应用、CODE_APP、`yida-code-app` | 直接加载 `yida-code-app`，创建或复用 CODE_APP |
| 普通应用完整搭建 / 补齐 | 创建/搭建/做一个普通宜搭应用或系统；普通 app 没有任何页面；或普通 app/page 需要补成完整系统 | 加载 `yida-app` |
| 基于已有应用创建或整体改造 | 迁移、复刻、复制完整应用、提取业务、应用拆分/合并、同时升级主题与页面实现 | 加载 `yida-app`，按其基于已有应用流程处理来源、目标、依赖和具体变更确认 |
| 单一 / 增量任务 | 对已有应用/表单/页面做单点操作：加字段、查改数据、配公式、建报表、改权限、发布、美化等 | 从下方技能路由表选 1 个子技能 |

已有应用先核实应用类型；CODE_APP 没有普通页面不代表需要转入普通应用补齐。应用类型与全码意图冲突时，先确认继续原应用还是另建全码应用，不直接转换载体。只说“工作台”“门户”“首页”或只指定源码工作区技能时，结合应用类型和当前上下文判断；承载方式仍不明确再询问用户。未知 appTag 不等于普通应用。已确认的路径在后续轮次持续有效。

意图识别只决定入口，不展开执行细节。`yida-code-app` 适用于全码工作台、报告、简历与小游戏；泛称报告或工作台不单凭名称决定载体。两条应用路径各自按所选技能执行：全码使用应用级源码和构建，不额外创建普通自定义页面或 Canvas；普通应用继续按 `yida-app` workflow 执行。单点任务只选 1 个主技能，不升级成完整搭建。

### Step 4：加载子技能并执行

如果当前 AI 工具提供 `use_skill` / `search_skills`，必须用 `use_skill("<技能名>", "<本阶段目的>")` 加载技能，不用 `Read` / `read_file` / `cat` 直接读取 `SKILL.md` 路径。如果当前工具没有 `use_skill` / `search_skills`，按 `skills/<技能名>/SKILL.md` 定位当前阶段要执行的子技能文档。

单点任务按意图选 1 个主技能；全码应用由 `yida-code-app` 编排，普通完整应用由 `yida-app` workflow 分阶段推进，每一步加载当前步骤对应的子技能。`skills-index.json` 只给能读取索引的工具辅助匹配，不作为运行前置。执行边界见下方核心规则。

## 技能路由表

宿主提供 `designerContext` 和当前未保存画布时，先按草稿模式路由。`form`、`approval_flow`、`logic_flow` 三种设计器都直接加载 `yida-designer-draft`，再按设计器类型读取对应的配置规范。

普通任务按用户意图命中一个大类目录，再在该目录内选定最匹配的子技能。机器索引和精排方法见 [路由补充说明](references/routing-supplement.md)。

按用户当前请求重新判断意图：已有搭建会话转为查询、统计或办理时，进入 `yida-ask`，沿用已确认资源，优先按问办技能选择操作；必要的只读降级由该技能判断，不因上轮使用旧命令就固定沿用。

先完成 Step 2/3 的目标与载体判断，再使用下表。已选 CodeApp 的页面设计、数据、图表与主题由 `yida-code-app` 编排；复用普通技能的接口参数或设计参考不改变主技能，不加载其普通页面初始化、发布或主题保存流程。只有本轮实际修改源普通应用资源时，才按该资源重新选技能。

这张表给人工 fallback 和人审使用：先按用户任务命中一个大类目录，再在该目录内选定 1 个最匹配的子技能。机器索引和精排方法见 [路由补充说明](references/routing-supplement.md)。

`yida-data-card` 只在用户显式指定宜搭原生数据卡片，或继续已明确的原生卡片上下文时触发。泛称数据卡片、指标卡、看板、投放、数据播报或发送到群不满足条件；不能在完整应用搭建中自行添加原生数据卡片。用户主动提供原生卡片链接并要求操作该资源属于明确指定；否定原生时按实际页面、图表或自动化意图路由。按本次实际修改对象判断，提及或引用原生卡片不等于请求修改该资源。

`yida-cool-card` 只在用户明确指定宜搭原生酷卡片（交互卡片、置顶卡片），或继续已明确的酷卡片任务时使用。它使用 `cardPageCode`/`cardTemplateId`，独立于 `yida-data-card` 的 `CARD-xxx` 和页面中的展示卡片。`dataCardDesigner.html?cardCode=CARD-...` 属于原生数据卡片；酷卡片管理入口为 `coolCardManage`。创建前核对认证环境；集团版（`alibaba`）直接告知“集团版不支持酷卡片搭建”并停止搭建流程。名称与链接冲突时说明实际资源并核对目标，不能互换接口。泛称卡片、图表或群通知不自动选择这两类原生资源。

`yida-solution-template` 和 `solution-template` CLI 仅供独立本地 Agent 处理用户明确要求的模板操作，或继续其已授权任务；云端、受管本地任务及未知环境不使用。云端已注入 `templateReference` 或 `.resources/template-reference.md` 时，保留原生模板 PRD 链路，在当前绑定应用内搭建。普通应用创建继续走 `yida-app`，不默认搜索、推荐或启用方案模板，也不以模板兜底失败。查询不代表同意启用；启用、拒绝后的重试及另建一份分别需要用户明确授权。具体触发与执行边界见 `yida-solution-template`。

日常问办加载 `yida-ask` 及其会话说明，初始化后默认委托完整问办 Agent；明确单步任务或有依据的只读降级才进入原子操作。已加载的同包、同版本技能和本任务有效的准备回执直接复用，不重新读取搭建流程、技能索引或运行版本/help 检查。切换包版本、环境、身份或遇到明确错误时再核对相应内容。办理仍须展示提案并取得用户确认；仅为搭建定位资源仍留在原搭建流程。

`yida-digital-employee-approval` 用于钉钉数字员工接入已有宜搭审批、材料预审、补件、跨应用受理跟进与运行排障。新建完整数字员工审批应用仍先加载 `yida-app`，由它在业务规则和流程阶段加载该场景技能。普通个人待办、流程代理、群机器人、宜搭内置 AI 助理和虚拟人形象不触发；“数字人”含义不明时先确认产品与任务。

### 大类目录

| 大类目录 | 第一层意图信号 | 子技能 |
| --- | --- | --- |
| `yida-skills/ask` | 已有业务问答、聚合分析、审批解释、业务关系、血缘、已发布动作办理 | `yida-ask` |
| `yida-skills/monitor` | 直接创建宜搭主动监控、通过创建回调同步问办任务、查询及控制监控 | `yida-monitor` |
| `yida-skills/context` | 登录、退出、切换组织、组织版本/容量、Schema、fieldId、执行前检查 | `yida-login`、`yida-logout`、`yida-basic-info`、`yida-get-schema`、`yida-corp-efficiency` |
| `yida-skills/app` | 完整搭建、迁移、复刻、提取、拆分/合并、整体现代化升级、方案中心模板、应用启停、草稿版本、导航、多语言、原应用主题切换 | `yida-app`、`yida-solution-template`（方案中心模板查询、AI 搭与启用）、`yida-create-app`、`yida-app-lifecycle`、`yida-app-version`、`yida-nav-group`、`yida-i18n`、`yida-upgrade-app-theme`（仅明确升级要求并 ask_human 确认） |
| `yida-skills/design` | 完整应用需求分析、PRD、视觉设计、单页 UI 改造、应用主题色、全局换肤、图片素材 | `yida-requirement-analysis`、`yida-prd`、`yida-design`、`yida-data-manage-ui`、`yida-image-assets` |
| `yida-skills/form` | 表单字段、公式、校验、业务关联规则、原生自定义按钮、消息通知、打印模板、批量录入、数据记录 | `yida-create-form-page`、`yida-form-field-config`（字段类型、建模与布局规范）、`yida-custom-button`、`yida-form-message`、`yida-print-template`、`yida-form-view`、`yida-formula`、`yida-formula-evaluate`、`yida-business-rule`、`yida-canvas-table-form`、`yida-table-form`、`yida-data-management` |
| `yida-skills/process` | 审批、流程表单、流程规则、节点/分支/字段权限、流程代理、钉钉数字员工预审与补件 | `yida-create-process`、`yida-process-rule`、`yida-flow-node-config`、`yida-agent-center`、`yida-digital-employee-approval` |
| `yida-skills/page` | 源码工作区、多文件源码、工作台、办事门户、任务看板、自定义展示页、页面源码开发、平台 JSX 组件页面维护、页面发布、页面内导航、PPT 页面 | `yida-create-page`、`yida-create-portal`、`yida-canvas-custom-page`、`yida-custom-page`、`yida-canvas-data-binding`、`yida-task-center`（仅显式选择自定义待办）、`yida-canvas-upgrade`、`yida-publish-page`、`yida-openyida-publish-guard`、`yida-density`、`yida-nav-shell`、`yida-ppt-slider` |
| `yida-skills/analytics` | 用户显式指定宜搭原生数据卡片（含其投放播报）；聚合表发布与结果查询、聚合表库存联动、虚拟视图、报表、统计、图表、Recharts、ECharts、经营分析看板、驾驶舱、大屏 | `yida-data-card`、`yida-aggregate-table`、`yida-report`、`yida-rechart`、`yida-chart`、`yida-chart-colors`、`yida-programmable-card`、`yida-report-to-custom-page`、`yida-analysis-query`、`yida-dashboard`、`yida-datav`（仅显式原生大屏）、`report-to-native-datav`（报表与原生大屏等价搭建） |
| `yida-skills/integration` | 用户明确指定宜搭平台插件或原生酷卡片；连接器、钉钉开放平台、外部 API、执行动作、设计器数据源、集成自动化、逻辑流 | `yida-plugin-lifecycle`、`yida-plugin-frontend-deploy`、`yida-cool-card`、`yida-integration`、`yida-flow-node-config`、`yida-dingtalk-openapi`、`yida-connector`、`yida-connector-safe-actions`、`yida-data-source-connectors` |
| `yida-skills/access` | 平台/应用/表单/页面权限、公开访问、分享 | `yida-corp-manager`、`yida-app-permission`、`yida-form-permission`、`yida-page-config` |
| `yida-skills/ops` | Sequence、主键冲突、VOC、OpenYida 宜搭反馈、Issue/Fork PR | `yida-db-seq-fix`、`yida-voc`、`yida-feedback` |
| `yida-skills/agent` | 导出对话、读取钉钉文档/听记、会议纪要/闪记转 PRD | `yida-export-conversation`、`yida-document-markdown`、`yida-tingji`、`yida-flash-note-to-prd` |

明确创建或开发宜搭全码应用（CODE_APP）时，通过 use_skill 加载 `yida-code-app`，按需求设计页面、数据与内部路由，再生成、sync-test 和浏览器验收。仅增加标准应用入口时仍修改 CodeApp，标准应用按真实链接整页跳转；明确修改源普通页面才切换对应技能，回来时复用原 CodeApp 工程。源码准备、快照与组件目录操作使用 `yida-code-workspace`，普通单文件页面继续原 Canvas 发布流程。

以下情况通过 use_skill 加载 `yida-code-workspace`：

- 读写应用的多文件代码或公共组件：只存源码用 `push`。要看应用效果用 `build` → `app-preview`，确认后才用 `save-preview`。测试环境关闭时，确认保存会立即影响正式访问。
- 按代码 Tab 的选区意见修改：消息引用含 `kind: code`、来源应用和文件选区，按“按代码标记意见修改”处理。
- 将旧 agentApp、单文件 Canvas 或 JSX 页面迁移为应用代码：先备份、转换源码，再统一保存、构建和绑定测试页。
- 修改已有应用的表单字段、流程、页面或应用代码：先按该技能的 capabilities 命令确认能力，开放后尽早用 prepare 在后台准备源码，编辑前再查 prepare-status；下载期间继续需求、数据和表单等独立工作。

选择多文件实现前按 `yida-code-workspace` 检查能力；新应用取得 appType 后检查。未开放时只有非 V2 页面可走单文件流程；已有 V2 页面停止源码操作，检查失败保留原错误。

云端先复用属于目标应用的已有源码目录，其他 Agent 下载到新目录。新增页签读取已发布的公共组件目录；编辑组件读取当前草稿。组件目录有变化时用 `push --module-changes` 一起保存源码和目录，再核对结果。普通单文件页面继续使用原单页发布流程。

### 高频分歧

| 用户意图 | 选哪个 |
| --- | --- |
| 从零搭一个普通宜搭完整应用/系统 | `yida-app`；先分析需求并完成首次搭建确认，再规划与搭建 |
| 新建包含钉钉数字员工预审和工作台的完整应用 | `yida-app`；按阶段加载 `yida-digital-employee-approval`，不默认读取其他案例资源 |
| 数字员工接入已有宜搭流程、材料预审/补件、跨应用受理跟进或运行排障 | `yida-digital-employee-approval`；DWS 身份、连接与真实节点动作分别核验 |
| 独立本地 Agent 中明确要求查询、AI 搭或启用方案模板 | `yida-solution-template`；先查询并选定模板，定制提供云端 AI 入口，原样使用走启用摘要与直接启用 |
| 云端平台已注入模板参考 PRD | 保留原生模板任务，在当前绑定应用中继续搭建；不加载 `yida-solution-template` 或调用其 CLI |
| 已有普通 app 但没有任何页面，需要补成完整系统 | `yida-app`；属于首次搭建，同样先询问搭建方式，复用已有 `appType` 补齐资源 |
| OpenYida 使用问题、体验建议、希望贡献改进或不会提 Issue/PR | `yida-feedback`；普通反馈默认提交宜搭；用户明确选择 GitHub 后再准备 Issue/PR |
| 读取钉钉在线文档正文 | `yida-document-markdown`，使用登录态接口获取 Markdown |
| 按 taskUuid 读取钉钉听记 | `yida-tingji`，将听记任务 ID 原样传入命令 |
| 将钉钉开放平台官方 API 接入宜搭或 Canvas | `yida-dingtalk-openapi`；密钥不进聊天，账号由用户在宜搭或本机 TTY 配置 |
| 钉钉事件订阅、Stream 或 HTTP 回调 | OpenYida 不支持；直接说明能力边界并停止，不生成连接器动作 |
| 用户给 taskUuid 并要求转 PRD | 先用 `yida-tingji` 读取听记内容，再把已有内容交给 `yida-flash-note-to-prd` 由当前 Agent 直接生成 PRD |
| 已有会议纪要/闪记内容转 PRD | `yida-flash-note-to-prd`，由当前 Agent 直接处理已有内容；生成阶段无需宜搭登录或远端 AI 接口 |
| 只创建应用壳并拿 appType | `yida-create-app`；若随后继续完整搭建，已经确认的 `requirement-brief.json`、`prd.md` 与 `design.md` 保持不变，真实 `appType` 只写入 schema 或当前任务资源上下文 |
| 导入迁移包、迁移或复刻应用、提取业务、应用拆分/合并、整体现代化升级 | `yida-app` 的基于已有应用流程；区分来源和目标，确认界面方案、数据与依赖；业务改进先出建议再确认实施。import 仅用于适合单目标重建的 Schema 包 |
| 明确强制要求 AI 老应用升级成新版主题 | `yida-upgrade-app-theme`；必须先取得针对目标应用的 ask_human 肯定回复，普通美化/换色/建应用不得触发 |
| 原生自定义详情页和反向关联列表 | `yida-create-form-page` 使用 `form-detail` 配置，分别核对正式版本和实际关联记录 |
| 历史表单分组替换为分割线及权限迁移 | `yida-form-layout-upgrade`；先准备方案，确认替换及子字段权限变化后执行 |
| 启用/上线或停用/下线已有应用 | `yida-app-lifecycle`；只有用户明确要求时执行，`app-offline` 执行前需再次确认目标应用 |
| 创建自定义展示页、一般门户、首页或工作台，或明确用自定义页面实现门户 | `yida-create-page`，之后交给 `yida-canvas-custom-page` 编写页面源码，再交给 `yida-publish-page` 发布 |
| 明确要求宜搭原生门户，或明确排除用自定义页面开发门户 | `yida-create-portal` 使用 `create-portal` 创建、`portal configure` 配置，并在实际工作台验收 |
| 开发表单字段结构 / 增删改字段 / 加载及提交动作 | 使用 `yida-create-form-page` 落地字段结构 |
| 创建/查询/回滚或显式发布应用草稿版本 | `yida-app-version`；携带可取得的真实会话标识，回滚与发布前确认目标；当前受管执行禁止时不绕过 |
| 创建带审批的流程表单 | `yida-create-process` |
| 修改已有流程节点/分支/字段权限，配置加签/转交操作权限 | `yida-process-rule` 局部修改优先用 `process edit`，完整定义用 `configure-process`；人员、字段权限及按钮按需加载 `yida-flow-node-config` |
| 流程或自动化的节点、人员、字段权限、按钮、条件变量配置 | `yida-flow-node-config` 按六类节点与共用配置项读取；保存交回 `yida-process-rule` 或 `yida-integration` |
| 设置发起节点能填写、只读或隐藏哪些字段 | `yida-process-rule` 入口，通用节点技能的字段权限说明；使用顶层 `startFormConfig` |
| 按已授权身份核实页面、样本、字段、操作权限实际生效情况 | `yida-form-permission`，使用 `permission-verify` 分开核对页面展示、加载响应和数据接口 |
| 设置谁能发起或提交 | `yida-form-permission`，查询和保存都指定 `FORM_PACKAGE_START` |
| 权限组成员、通用 AND／OR 条件、操作权限、字段权限、权限组及矩阵本体管理 | `yida-form-permission`，组合配置时按需读取成员、数据范围与字段权限说明 |
| 流程设计器字段列表空白 | `yida-process-rule`，先用 `process fields` 检查字段来源 |
| 查字段 ID / 保存 Schema 证据 | `yida-get-schema`；凡涉及 fieldId 的数据、流程、公式、页面代码先取证 |
| 批量修改、批量删除普通表单数据或恢复批次 | `yida-data-management` 的 `references/business-batch.md`，先预览并展示清单，上传、修改和删除分别取得用户明确确认 |
| 搭建调试中的表单/流程数据维护、写入示例数据 | `yida-data-management`；示例数据用 `data seed form/process` 一次提交数组、转换日期并核验；流程示例按临时本人审批、seed、编辑及最终发布顺序，完整消费回执，按 recordIndex 复用关联 ID，不为找已有 ID 查询列表或编写造数脚本；不是 `yida-create-form-page` |
| 查普通表单变更历史、批量修改记录 | `yida-data-management`，按实例查 form-history，按表单查 modify-task |
| 日常查询个人任务列表或审批经过 | `yida-ask`；按任务中心或实例轨迹能力查询 |
| 撤回本人申请、转交、退回、前后加签、查询流程当前任务 | `yida-data-management` 用 process action，管理员转交用 data transfer task。先预览、按单确认、提交一次、核对待办与新增历史 |
| 查询指定应用/流程表单中当前审批人为某人的实例或条数 | `yida-data-management`；`data query process --current-approver <userId> [--count]`，仅统计当前登录人经服务端授权可见的实例 |
| 配置或修改公式、字段计算、提交校验、节点筛选、报表计算 | 共用 `yida-formula`，按实际保存内容读取说明；查看字段公式、查参数和检查用 `yida-formula-evaluate` |
| 自动化运行验收与失败恢复 | `yida-integration` 核实源记录、运行实例与新增结果，恢复前先预览并确认 |
| 提交后跨表写入/更新/删除 | 默认 `yida-integration`；用户明确要业务关联规则/高级函数时用 `yida-business-rule` |
| 集成自动化定时、字段变化触发、并行循环、批量取数及生命周期管理 | `yida-integration` 的 `--spec` 路径，读取 `references/batch-data.md`；已有自动化按其更新能力处理 |
| 自定义页面开发 | `yida-canvas-custom-page`，新建和默认页面源码开发入口，源码使用 `.canvas.jsx`；Canvas 发布层会自动注入 `window.__OPENYIDA_YIDA_API__` 和 `window.__OPENYIDA_UTILS__` |
| 给已有 Canvas 页面加按钮、改交互或恢复本地缺失的源码 | 先用 `yida-openyida-publish-guard` 导出目标页源码和 Schema，再用 `yida-canvas-custom-page` 做局部修改 |
| JSX 自定义页面开发 | `yida-custom-page`，仅用于已检测到的 `.oyd.jsx` / `.oyb.jsx` / `renderJsx` / 平台 `Jsx` 组件页面维护 |
| `.canvas.jsx` 页面使用成员/部门/门户等宜搭运行态组件 | `yida-canvas-custom-page`，读取 `native-components-bridge.md` |
| 自定义页面需要上传附件或图片 | `yida-canvas-custom-page`，必读 `references/file-upload.md`，提取 `canvas-file-upload` 示例；使用 OpenAPI 文件桥完成真实上传、确认和保存后绑定，仅支持登录用户 |
| `.canvas.jsx` 页面接真实数据、表单 API、流程 API、根级工具，轮询刷新列表或 KPI，排查页面 0 条但数据管理有数据 | `yida-canvas-data-binding`，默认消费发布层注入的 yida/utils window 桥 |
| 已有 `.oyd.jsx` / `renderJsx` 迁到 `YidaCodeCanvas` 组件实现 | `yida-canvas-upgrade` |
| 自定义页面的高级图表、可视化、看板图表 | 默认 `yida-rechart`；原生可编程卡片沿用宿主模板 |
| 明确 ECharts、维护旧 ECharts 页面、复杂 option 超出 Recharts 能力 | `yida-chart` |
| 按主色生成图表分类套色、对比套色或连续色阶 | `yida-chart-colors`，已有设计师套色优先复用 |
| 沿用指定原生报表的数据、公式、筛选或接口，重新设计自定义页面 UI；维护已有报表绑定 | `yida-report-to-custom-page`，保留原生报表查询口径，图表库按页面需求选择 |
| 编写或配置可编程数据卡片 | `yida-programmable-card`，按原生报表或 CodeCanvas 选择数据接入方式 |
| 卡片数据配置、聚合接口排障、查找数据源与字段、校验聚合配置或明确的脚本化 CSV 导出 | `yida-analysis-query`；普通业务问答和统计使用 `yida-ask` 完整会话 |
| 产品化经营分析看板/驾驶舱交付 | `yida-dashboard`，按指标分析任务触发 |
| 自定义内容需要“我创建的”“待我处理”等个人流程任务或业务待处理数据 | `yida-canvas-data-binding`；按用户描述确定任务含义、数据来源和所需能力，不因页面或区块名称默认四类栏目或待办中心 |
| 用户已明确选择自定义流程任务展示，并需要复用任务列表装配 | `yida-task-center`；按需求选择栏目，已有明确要求不重复确认，沿用应用主题 |
| 普通待办查询 | `yida-ask`，使用 `my-tasks`，不加载 `yida-task-center` |
| 增加待办中心、审批工作台或任务页签，但未指定自定义页面 | 不加载 `yida-task-center`、不默认创建自定义待办页面；先复用原生入口，已有入口整理用 `yida-nav-group`。完整应用仍由 `yida-app` 编排；Agent 建议自定义实现时先 ask_human，明确同意后才交接；Fast、通用授权和已有 Canvas 均不能替代该选择 |
| 业务操作队列、业务工作台或办事门户页面 | `yida-canvas-custom-page`；接业务数据时加载 `yida-canvas-data-binding`，不因页面名称或辅助统计转为经营看板；不顺带新增自定义审批待办中心 |
| 批量录入、表格填写、多行编辑 | 默认 `yida-canvas-table-form`；已检测到平台 JSX 组件页面、native 页面或存量源码使用 `this.utils.yida.saveFormData` 时用 `yida-table-form` |
| 页面设置中的自定义按钮、客户跟进/分配、审批后发起订单、按钮触发自动化或打开页面 | `yida-custom-button`；配置原生按钮定义和显示位置，自定义页面内 React 按钮不走此入口 |
| 页面设置中的消息通知、表单提交/编辑/删除/评论后通知、原生工作通知与详情/置顶卡片 | `yida-form-message`；选择发送时机、接收人和七种消息样式，保存后核对配置；按用户要求执行真实发送测试，沿用已明确的接收对象与测试授权 |
| 打印这条数据/数据详情链接、原生打印模板、打印设置、订单/报价/出入库/审批单、单据版式与字段明细、字段二维码/条形码、备份恢复和PDF生成 | `yida-print-template`；复用已有表单和模板，以真实打印字典生成动态内容；Word组件、叮当打印和浏览器页面打印不走此入口 |
| 原生数据管理视图、显示列显隐与顺序、列宽、冻结列、默认筛选与排序、视图重命名、向表格操作列追加自定义按钮 | `yida-form-view`，使用原生配置读写、备份和回读 |
| 当前数据管理页换风格、只留横线、突出新增/筛选/行操作、列级强调、状态列标签、数据管理 UI 异常、自定义简单数据管理 | `yida-data-manage-ui`（优先于通用美化）；保留承载类型和业务，从目标推导维度、定位 token/CSS 并按页改写；备份发布并实测，不要求选择配方 |
| 页面视觉方向、页面美化、去 AI 味、优化应用 UI、不好看、太乱、美化后不满意或恢复 | `yida-design`；已有资源优先走 `sub_skill/ui-improve/SKILL.md`，先展示视觉方案，经 `ask_human` 确认并备份后才交接实施，只改 UI；不满意恢复本轮前状态。新页面设计沿用原设计流程 |
| 应用级主题、品牌色、全局换肤 | `yida-design`；已有应用按 ui-improve 确认应用级影响范围和恢复方式后执行 |
| 图片需求、搜图、生图 | `yida-image-assets`；完整应用按 `design.md.assetStrategy` 加载 |
| 平台左侧导航树分组/排序 | `yida-nav-group` |
| 自定义应用导航或独立前台菜单 | `yida-nav-shell` |
| 用户明确指定宜搭原生酷卡片（交互卡片或置顶卡片） | `yida-cool-card`；创建、读取与模板查询，返回官方入口由用户配置保存，再由 CLI 回读；要求完全不同的样式或自由 HTML/CSS/React 时仍由本技能判断原生限制和替代方案，不自动切换成网页；不代替编辑器保存、发布或发送，不调整权益 |
| 用户明确指定宜搭平台“插件管理”、开发插件、插件版本或组织已安装插件 | `yida-plugin-lifecycle`；区分开发配置、资源可达、运行时注册与消费者真实执行，不路由到 npm/Codex 插件管理 |
| 已明确宜搭平台插件，询问 remoteEntry.js 构建、第三方资产命名空间、资源托管或加载失败 | `yida-plugin-frontend-deploy`；部署资源与平台配置分开，保存版本、权限申请和组织发布交回 `yida-plugin-lifecycle`；普通网站部署、Canvas 页面发布不触发 |
| 用户显式指定宜搭原生数据卡片，或在已明确的原生卡片上下文中继续操作 | `yida-data-card`；仅泛称卡片、指标卡、看板、投放或播报不触发；原生卡片保存、发布与播报分离，启用或测试发送另需明确授权 |
| 自定义页面中的数据卡片、指标卡、统计卡 | 页面内组件随页面发布：新增/开发走页面技能，接数据走 `yida-canvas-data-binding`，仅外观走 `yida-design`；不自动创建原生 CARD 资源 |
| 自定义页面中的分组统计、趋势分析或可编程数据卡片 | `yida-canvas-custom-page` 编写页面，`yida-programmable-card` 配置 CodeCanvas 卡片；多图看板由 `yida-dashboard` 组织 |
| 页面引用了原生 `CARD-xxx` | 按实际修改对象分流：页面外层或引用配置仍归页面；用户明确要求修改源卡片配置才用 `yida-data-card`，不能只凭 CARD/FORM 字样判断 |
| 查询主题配置、业务前后台配置或数据卡片管理入口 | 使用 `openyida app-settings <appType> --section theme|basic|data-card|cool-card --json`，直接返回对应 url；只问入口不修改设置 |
| 将原生报表转为原生 DataV 大屏，或要求报表和原生大屏都搭建并对照 | `report-to-native-datav` 编排报表与大屏的等价搭建，逐图核对维度、指标、聚合、时间粒度及筛选；保留两端访问入口 |
| 明确要求宜搭原生数字大屏、原生数据大屏或 DataV 大屏，或继续已有原生大屏操作 | `yida-datav`，使用 `datav templates/create/inspect/components/config/data/configure-data/copy/rename/publish`；CLI 可读取并更新已有图层的宜搭查询，布局、首次数据源绑定和蓝图在原生设计器编辑 |
| 数据看板（Dashboard）、数据大屏或驾驶舱 | `yida-dashboard` 组织分析内容，默认用 `yida-canvas-custom-page` 承载；仅在用户明确要求宜搭原生大屏时转交 `yida-datav` |
| 报表数据集和字段元数据（report datasets / report fields）、创建或配置宜搭原生报表页面、原生报表日期区间和组合筛选、图表点击联动、零值隐藏、修改或删除图表、调整报表布局 | `yida-report`；隐藏数值 0 必须由用户明确要求，默认关闭 |
| 聚合表 / 虚拟视图的读取、预览、草稿保存或发布 | `yida-aggregate-table`；save 验证 stash revision，publish 验证 live revision |
| PPT 页面 | `yida-ppt-slider` |
| 公开访问/组织内分享 | `yida-page-config` |
| 评测指定技能质量并给出评分建议 | `yida-skill-evaluator` |

索引精排方法和无独立子技能的 CLI 见 [路由补充说明](references/routing-supplement.md)。

## 核心规则

以下规则都是执行 OpenYida 任务时必须遵守的全局边界；具体子技能可以补充更细规则，但不能覆盖这些规则。

1. **OpenYida CLI 统一执行**：所有宜搭资源操作通过 `openyida` CLI 执行；创建、修改、发布、查询都以 CLI 返回的 JSON、URL、`formUuid/appType` 作为证据。
2. **技能加载唯一入口**：执行子技能前必须加载对应技能；全码应用由 `yida-code-app` 编排，普通完整应用由 `yida-app` workflow 分阶段加载当前步骤对应的子技能；单点任务按意图选 1 个主技能。
3. **真实资源先确认**：普通应用搭建先按 `yida-app` 的「本次搭建依据」区分新建和续做；其余写操作按本轮显式引用、已绑定上下文及同任务配置、缓存和回执解析目标资源。已有目标时修改、补齐或发布；意图允许且目标缺失时才加载 create 类技能。
4. **corpId 一致性检查**：创建或发布页面前对比 PRD/resource context 与当前 auth snapshot 的 `corpId`；不一致时先让用户选择重新登录或确认继续。
5. **页面源码修改必须发布闭环**：本轮修改页面源码 `project/pages/src/*.{canvas.jsx,canvas.tsx,oyd.jsx,jsx,tsx}` 后，单文件页面核对成功的 `openyida publish <source> <appType> <displayPageFormUuid>`；V2 绑定或多文件页面按 `yida-code-workspace` 核对同一源码与构建的应用保存回执，测试环境开启时先交付测试草稿，只有明确要求正式发布时才发布并核对在线版本。没有正式生效证据只能说明已完成的本地修改或测试草稿状态，禁止说“页面已更新 / 已重新发布 / 已上线”。
6. **发布前本地校验**：平台 JSX 组件页面的 `check-page` / `compile` 归 `yida-custom-page` 执行；使用 `YidaCodeCanvas` 组件实现的自定义页面按本地快检或发布阶段校验；JSON 配置写盘后先解析校验，再调用平台命令。
7. **生成产物严禁 emoji**：页面源码、`.canvas.jsx` 源码、表单 Schema、发布 Schema、产物文件名和路径中严禁使用 emoji；图标语义使用平台组件、图标库或已验证资源表达。
8. **输入文件用结构化写入**：JSON/YAML/CSV/config/script 文件使用当前 agent 的文件写入能力创建，再把路径传给命令；严禁用 shell heredoc、`cat`/`echo`/`printf`/`tee` 或重定向生成业务文件。
9. **OpenYida CLI 不吞诊断**：不要给 `openyida` 命令加 `2>/dev/null`；失败时保留 stdout/stderr；遇到 DENIED 或同一命令重复失败，先换策略、改输入或重做环境确认。
10. **读取与复核用合适工具**：读取或定位 workspace 文件优先用当前工具的 Read / Glob / Grep 或 `rg`；OpenYida CLI 已返回成功 JSON、URL、`appType`、`formUuid` 或 `fieldId` 时，以 CLI 结果作为证据。
11. **资源 ID 必须精确**：`appType`、`formUuid`、`fieldId` 等应用、表单、字段 ID 必须来自 CLI/API/cache 证据并一字不差传入命令和源码；不得凭名称、截图、相似前缀或记忆补写、改写、截断。
12. **字段和 Schema 以证据为准**：字段级表单操作优先交给 `create-form update/add-option/bind-datasource/validation/rule` 的 schema-aware 解析；页面代码、数据、流程、公式等需要字段映射时，每表单一次性执行 `openyida get-schema --field-map-json` 并缓存字段摘要。
13. **产品与视觉输入按模式交接**：千问办公按 [模式路由](skills/yida-design/references/design-mode.md) 决定 Fast/Plan，不凭跨会话记忆代选。两种模式先确认需求，保持业务、数据、权限与视觉验收要求。Fast 按 [直接搭建](skills/yida-app/workflow/fast-build.md) 立即创建/复用应用，独立生成 `app_theme.css` 和页面，不等待完整 JSON/方案校验，不生成独立 PRD、design.md、Plan HTML 或 page-spec；下游输入按 [Fast 映射](skills/yida-app/references/fast-context.md) 读取。Plan 保留 PRD/视觉事实、方案物化、当前版本确认与派生文档流程；页面业务以 PRD、视觉以 design.md 为准。已有资源美化继续用 ui-improve 确认视觉方案。
14. **配置优先于页面代码**：字段、公式、联动、报表、审批和集成交给对应技能；自定义页面负责展示数据、放置业务入口，并串联表单、流程、报表和导航入口。
15. **Canvas 运行桥统一口径**：`.canvas.jsx` / `.canvas.tsx` 发布为 `YidaCodeCanvas` 时，外层页面 `didMount` 默认注入 `window.__OPENYIDA_YIDA_API__` 和 `window.__OPENYIDA_UTILS__`。Canvas 组件内部不得直接写 `this.utils.yida.*`；表单/流程/表单设计 API 走 `window.__OPENYIDA_YIDA_API__`，`toast/dialog/openPage/router.push/isMobile` 等根级工具走 `window.__OPENYIDA_UTILS__`，且 `window.__OPENYIDA_UTILS__.yida` 指向同一个 yida API 桥。
16. **分页查询默认 pageSize 50**：生成表单、流程、任务、成员等分页查询代码时，一般显式写 `pageSize: 50` 或 `pageSize: '50'`。除非用户明确要求小页或大页，不写 `20`、`100` 等其他值；平台上限仍是 100。
17. **统计由服务端计算**：CodeApp 使用 yida-code-app 的本地查询门面。普通自定义分析页面默认用 `yida-programmable-card`；明确沿用指定报表的数据或接口时用 `yida-report-to-custom-page`。分组、指标和筛选由服务端执行。页面只展示聚合结果，不在前端拉全量明细后自行汇总。
18. **避免无效重试**：失败先查登录态、组织、参数和字段 ID；无修改不连续重试超 1 次。
19. **存储路径固定**：PRD、视觉契约、Schema ID 和临时文件按存储约定写入：
| 类型 | 路径 |
| --- | --- |
| 业务语义 | `prd/<项目名>/prd.md` |
| 视觉契约 | `prd/<项目名>/design.md` |
| Schema ID | `.cache/<项目名>-schema.json` |
| 临时配置/导入数据/脚本 | `<projectRoot>/.cache/openyida/<项目名或任务名>/` |

- `prd.md` 只记录业务语义，不记录字段 ID。
- Schema ID 映射不是远端真相；CLI 返回字段不存在、重名或歧义时重新取证。
- 从 workspace 根执行命令时路径加 `project/` 前缀；在 OpenYida project 工作目录内执行时使用 `.cache/...`。
- 不把 OpenYida 业务中间文件写到仓库根目录或系统临时目录。

20. **按页面类型选择技能**：CodeApp 按 yida-code-app 使用本地查询门面及图表组件，普通宜搭原生报表页面用 `yida-report`；自定义页面默认使用可编程卡片，明确复用原报表数据或接口时加载 `yida-report-to-custom-page`；图表默认用 `yida-rechart`；明确 ECharts、维护已有 ECharts 页面或所需图形超出 Recharts 能力时用 `yida-chart`。
21. **应用主题只有一份**：CodeApp 在自身 Provider 内消费实例 token。普通宜搭涉及应用蓝图、页面视觉、应用主题色、品牌色、全局换肤或 `--color-brand1-*` 时先读 `yida-design`。导航、应用框架、提交/编辑表单、记录详情和自定义页面按[整体主题规则](skills/yida-design/references/application-theme-consistency.md#导航与应用框架)一起设计。`app-theme.css` 只在应用级统一配置，各类页面消费同一份主题 token。严禁在页面级重复写入、同步或向上层注入主题样式；`YidaCodeCanvas` 源码只在 `YidaComp` 内消费现有主题 token。
22. **默认完成即停止**：普通宜搭完整应用默认以资源发布成功、轻量导航排序与适用的收尾分组完成（用 `use_skill("yida-nav-group")`）、示例数据就绪并提供按用途命名的真实入口与业务交付总结为 doneWhen；验收按[证据规则](references/execution-rules.md#发布与验收证据)执行；截图、超出收尾规则的精细导航整理和额外深读属于 optionalAfterDone，除非用户明确要求。
23. **说清楚做什么**：用业务语言说明功能、进度、问题影响和处理办法。技术字段、命令、文件与排障过程留在内部。所有任务收尾只总结本轮结果，修改不重述完整应用或字段清单；详见[用户可见表达契约](skills/yida-design/references/ask-human-interaction-contract.md)。交付内容包含简短业务总结、核验结果、剩余事项与真实入口，按用途区分访问态前台、业务后台和开发者后台，最多三类。不得把需求信息文件、PRD、视觉设计、build manifest、资源清单、Schema 或每个表单/流程/报表分别登记成用户可见交付物；入口核验、开发者后台和范围组合按 Step 9 执行；用户明确排除的入口和单页任务范围优先。
24. **任务收尾与经验复用**：按实际业务结果交付；可复用的配置、排障和验收经验记录在当前项目中，注明适用条件。工具问题保留版本、错误和已完成结果，OpenYida 源码维护按仓库开发指南执行。
25. **会话追踪注入**：优先携带可取得的真实 Agent 会话 ID，便于关联请求上下文。CLI 参数优先于通用环境变量，再按宿主变量回退；无法取得时不伪造 ID，不增加业务执行门槛：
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

配置业务关联规则、流程或自动化时，先按[平台能力契约与任务结束条件](references/platform-contracts.md)区分开发验收、配置回读和持续业务对账；证据齐全且适用条件未变时复用结论，完成本次验收后推进交付。未知写入、权限或并发变化、异步未完成仍按领域规则检查。

常见问题见 [常见问题解决方案](references/execution-rules.md)。

## 参考文件

| 文档 | 覆盖范围 | 何时阅读 |
| --- | --- | --- |
| [用户可见总结](references/user-facing-summary.md) | 创建、单页修复、发布、升级等任务的业务总结和技术细节边界 | 所有任务收尾时 |
| [资源上下文与补齐判定](references/resource-context.md) | 资源优先级、绑定上下文、create-or-update、已有 app 无页面 | Step 2 必读 |
| [路由补充说明](references/routing-supplement.md) | 索引精排方法、无独立子技能 CLI | Step 3 排障或索引匹配不准时 |
| [常见问题解决方案](references/execution-rules.md) | 常见问题处理路径 | 遇到发布、字段、表单更新或 corpId 问题时 |
| [平台能力契约与任务结束条件](references/platform-contracts.md) | 配置与运行证据、原生能力组合、结论复用与重验条件 | 业务关联规则、流程节点更新、自动化与验收收尾时 |
| [环境准备与登录检测](references/setup-and-env.md) | 环境依赖、env 解读、多环境 token 登录、project 初始化 | 环境异常或登录问题时 |
| [本地 Agent 连接预检](references/local-agent-preflight.md) | connect/doctor、指定 Provider、桌面版与 CLI、安装与登录修复 | 用户需要接入本地 Agent 或预检失败时 |
| [本地 Agent 诊断](references/local-agent-diagnostics.md) | 电脑/CLI 发现、连接鉴权、local_ 会话投递诊断 | 用户反馈网页关联本地 Agent 异常时 |
| [宜搭 API](references/yida-api.md) | 宜搭 API 完整参数 | 调用 API 前 |
| [公式函数库](references/formula-functions.md) | 公式函数速查 | 编写公式前 |
| [官方示例 Schema 范式](references/official-example-schema-patterns.md) | 脱敏 schema 承载范式 | 蒸馏官方示例时 |
| [页面经验与验收](references/task-retrospective.md) | 配置经验、视觉参考、主题规则和页面验收 | 复用页面经验、排查配置问题或核对交付结果时 |
| [查询条件构造](references/query-condition-guide.md) | 日期空值、区间端点、业务计数、子表条件与服务端分页；CLI 和页面共享 | 数据查询/筛选时 |
| [报表字段配置](references/report-field-config-guide.md) | 报表字段配置规范 | 配置报表时 |
| [版本功能差异](references/edition-features-guide.md) | 各版本能力差异 | 版本能力查询时 |
| [模型 API](references/model-api.md) | 宜搭模型接口 | 调用宜搭模型能力时 |

本地设计与 Canvas 编译校验失败时读取[本地校验修复](references/source-repair.md)，按字段修复并限制无进展重试。

执行 `openyida agent connect` 时，CLI 检测输出仅供参考。除非用户明确要求，不得下载安装、升级、登录或修改其他 CLI 配置；发现支持的 CLI 即可连接并上报；未登录的 CLI 也要保留并展示“未登录”，不能据此自动登录。没有可上报 CLI 或用户取消时报告结果并停止。
