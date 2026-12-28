---
name: yida-app
description: 创建或补齐完整宜搭应用，以及基于已有应用迁移、复刻、提取、拆分、合并和整体现代化升级时使用。首次完整搭建先确认核心功能和实际用法，再确定 Fast/Plan；仅系统名称先用 ask_human 确认范围，模式未定再问，已有回答或明确委托复用。区分来源与目标，确认归属、界面、数据与切换范围；业务改进先提出具体建议，用户选择后实施。Fast 明确范围后立即创建或复用应用，独立生成 app_theme.css，按实际依赖推进资源和页面；Plan 先确认方案。页面 UI 按已确认设计实现，代码示例按需参考；前后台都规划菜单顺序与默认页面，发布后分别验收实际入口。
---

# yida-app

完整应用编排技能。它负责把一次“创建/搭建/补齐应用”的需求拆成资源解析、产品设计、资源落地、页面发布和结果输出。全局 CLI、ID、存储、发布和输出规则以主入口 `SKILL.md` 为准；按步骤执行该步骤所需 `use_skill(...)`。

首次完整搭建按“需求确认 → 模式确定 → 对应流程”推进。仅说“帮我生成一个客户管理系统”时，先按[首轮需求分析](../yida-requirement-analysis/workflow/prepare-brief.md)提问，再按模式路由推进。“帮我生成”不等于“不要追问、按默认方案”；常规 MVP 是候选，不是需求确认或 Fast 委托。已有回答或明确委托直接复用。

基于老应用迁移、复刻、复制完整应用、提取业务、拆分或合并，以及同时升级主题与页面实现时，先读取 [基于已有应用](workflow/existing-app.md)。在原应用内升级和创建新目标分开，界面方案与可选业务改进分开；必要只读核对沿用授权，具体业务变更先确认。单点任务保持对应子技能范围。

本次需求明确包含钉钉数字员工预审、材料补件或跨应用审批跟进时，在确认业务范围后、创建或修改业务资源前，通过 `use_skill("yida-digital-employee-approval")` 加载场景技能，先核验组织、数字员工能力和所需权限。保留本技能的完整应用编排和 Fast / Plan 规则，按用户范围增加数字员工接入与验收；不将其作为所有审批应用的默认能力。

普通应用新建或修改自定义展示页时，取得 appType 后先加载 `yida-code-workspace`，执行 `openyida code-workspace capabilities APP_ID --json`，再决定源码结构。即使只做一个页面也要检查。返回 `enabled: true` 时，新页面默认使用多文件工作区，已有 V2 绑定继续使用工作区。仅明确返回 `CODE_WORKSPACE_DISABLED` 且无 V2 绑定时，新页面才走单文件。检查失败先处理原错误，已有 V2 页面禁止降级。

## 本次搭建依据

先判断是新应用还是同任务续做，再进入 Fast / Plan。新建独立应用只用本次输入和用户明确指定的参考。不主动查找旧应用，也不从历史任务、记忆或缓存带入组织、资源、需求、主题和模式；名称或业务相近也按新任务处理。同任务续做沿用当前目标的有效回答、明确委托和真实回执，不因恢复或切换技能重新提问。已有应用但未确认业务范围时先澄清。

用户指定旧应用作为迁移、复刻或拆分来源时，先按 [基于已有应用](workflow/existing-app.md) 核查必要现状并确认本次变更，来源不自动成为写入目标。Fast 的立即创建、主题生成及示例数据规则按该流程已确认的范围执行；保留现有界面时不自动换肤，复制或拆分时不默认填入示例记录。

- 功能、角色、流程、视觉选择按 [需求分析](../yida-requirement-analysis/workflow/prepare-brief.md#适用阶段与续做) 核对本次依据，资源按 [上下文识别](workflow/step-1-resource-context.md) 解析。
- 范围足以实施后按 [模式路由](../yida-design/references/design-mode.md) 选择 Fast 或 Plan。

**Fast 输入分支**：以 [短执行流程](workflow/fast-build.md) 为唯一 workflow 入口，范围和授权明确即创建/复用应用，按依赖并行；不以 Plan、完整 JSON、build-context、PRD 或设计文档校验作为前置。保留 app_theme.css 和业务校验。主题生成前按[共享主题选择](../yida-design/references/theme-selection.md)确定本轮风格与主色，读取所选模板的真实配色；Fast 没有固定默认主题，不直接沿用命令或样例文件里的主题值。按操作加载技能，不逐步读取九阶段或并行长文；旧文档缺项才读 [阶段映射](references/fast-context.md)。Plan 保留原流程。默认保持普通搭建与保存模式；仅在用户明确要求草稿检查点、多版本或测试环境时，加载 `yida-app-version` 核对目标和授权，不自动开启测试环境或创建草稿检查点。

图片采集不作为创建应用、页面实现或首版预览的前置依赖。布局和交互就绪即按已有发布授权提供可用预览，缺图使用设计允许的明确状态；素材到位仅更新图片绑定。整次采集默认共用60秒截止时间，失败来源立即切换，不 sleep 退避重试；必需图片未齐仍保留最终验收缺口。执行细则见 [素材调度](workflow/parallel-work.md#素材与页面同时推进)。

对话按[用户可见表达](../../references/user-facing-summary.md)只反馈业务进度、结果与必需动作；后台准备和恢复过程不播报。千问办公按[任务准备](../../references/setup-and-env.md#千问办公任务准备)使用当前组织，不默认追问环境或翻查历史凭据。

搭建任务的可控标题和开始提示按[搭建任务的标题与提示](../../references/user-facing-summary.md#搭建任务的标题与提示)使用“在{组织名称}组织下搭建宜搭应用”，例如“在钉钉组织下搭建宜搭应用”。名称未核实时使用“在当前组织下搭建宜搭应用”，确认后更新可控标题，不使用环境标签或历史账号名称。

创建新应用前，按[创建应用时的提示](../../references/user-facing-summary.md#创建应用时的提示)告知“当前在{组织名称}组织下为您创建{应用名称}应用”，仅发送一次；续做已有应用不重复提示。

完整应用交付默认保留开发者管理后台（CLI `adminUrl`），与业务后台区分：有前后台时共三个地址；仅前台、仅业务后台或不分前后台时共两个地址。登录态来源不影响 `/admin` 的交付；单页任务保持单页范围，用户明确排除的入口优先。详见 Step 9。

千问办公按[收尾必做检查](../../references/qwenwork-link-presentation.md#收尾必做检查)实际调用展示工具、检查本轮回执后再总结，完成交付待办；应用壳和部分完成交付同样适用。

前后台默认交付两个业务地址：前台在自定义页内实现导航组件，页面配置持久化隐藏平台导航；后台保留原生平台导航及已选样式，前台专用 display 页通过 `nav-group hide` 从后台 PC/移动端菜单隐藏并回读。共享表单和明确用于后台的页面保留；单步前台可不绘菜单，用户明确保留平台导航时沿用其决定。完整系统不能省略 Step 8/9，再以发布成功代替两端访问、主题与阅读验收。

Fast / Plan 确定主题后，Step 3 的应用主题同步和 Step 7 的页面消费缺一不可。前台、后台原生导航、表单和自定义页共用同一主色与设计角色；不用页面固定色盘模拟主题已生效。Plan 自动派生 `applicationTheme` 交接，Fast 独立生成 `app_theme.css` 并随真实执行在 build-manifest.applicationTheme 记录 `themeColor/navTheme`；交付检查读取真实应用配置，主题未同步不能以页面发布成功收尾。中性色、辅助色与状态色按设计搭配，无须把所有背景或所有信息都染成主色。

## 模式入口（先按这里路由）

首次需求澄清优先进入 Step 2 的 2.0；首问前不执行 Step 1 的环境和资源预检，已有明确资源引用作为需求上下文保留。澄清完成后再按需核验资源、补齐规划输入。

已有任务先按 [续做与恢复](#续做与恢复) 定位当前阶段。

修改已有应用结构或代码时，先通过 use_skill 加载 `yida-code-workspace`，执行 `openyida code-workspace capabilities APP_ID --json` 并按结果分流。开放后用 prepare 在后台准备源码；云端复用目标应用的已有目录，其他 Agent 下载到新目录，保留本地修改。拿到任务编号后继续需求、模型和表单等独立工作，编辑前再查 prepare-status。仅查询、维护数据记录或调整非结构设置时，无需下载源码。

千问办公按 [模式路由](../yida-design/references/design-mode.md) 判断 Fast / Plan 及是否 `ask_human`，不依据跨会话记忆或历史偏好代选。

需求确认不能替代当前 Plan revision 的批准或工具权限确认。`intake.designMode` 沿用用户最后一次明确选择，其他问题的回答只更新对应字段。Plan 必须实际调用 `ask_human` 或宿主允许的等价结构化工具；千问办公客户端可用 `AskUserQuestion`，先展示不可变方案，再由 Agent 记录版本、快照摘要和真实问答关联，工具无需 attachments/revision 参数，详见 [Plan 交付](workflow/plan/step-4-deliver.md)。收到该次交互与当前 revision、快照内容匹配的 `confirm_build` 后继续 CLI 资源实施；普通文字询问、展示文件或手写 confirmed 状态不能替代确认。无可用工具时停在待确认，不切换 Fast，不转浏览器找入口或另建网页任务；同版有效确认复用，选择 `continue_editing` 时修改当前计划，生成新 revision 后再确认。素材进度更新不改变已有的需求确认和模式选择。

适用时先读取 `workflow/existing-app.md`。Plan 规划阶段的工作流入口只读取 `workflow/step-1-resource-context.md`、`workflow/step-2-design.md` 和精确路径 `workflow/plan/workflow.md`；后者已经包含完整 Plan 入口。禁止用 Glob 查找 Plan 文件，也不要额外读取 `workflow/plan/step-1-understand.md` 或 `workflow/plan/step-2-confirm.md`。此读取范围不限制确认后的实施、验收和交付，各阶段按需读取对应 workflow。Plan 确认恢复后，若 `explicitScope.allowInferredResources=false`，直接读取 `workflow/step-4-forms-processes.md` 实施范围内资源，不再重读 Step 1、调用 list-forms 或做应用设置预检。

## 续做与恢复

按 [需求分析的适用阶段与续做](../yida-requirement-analysis/workflow/prepare-brief.md#适用阶段与续做) 核对当前任务的确认依据，复用有效回答、设计和资源回执，从未完成阶段继续。刷新、恢复、压缩或“继续”只补齐影响下一步的缺项。

已发布但尚未完成本轮导航、验收或交付时，按缺项进入 [Step 8](workflow/step-8-publish-navigation.md) 或 [Step 9](workflow/step-9-output-finish.md)，不返回需求首问。发布成功回执不能替代实际验收。

## 执行步骤（进行时展示给用户）

先从已经确认的 `execution.explicitScope` 生成本轮步骤，再开始资源实施。步骤对应范围内资源和交付；资源成功回读后从内部执行队列中移除，用户待办保留并标记完成。`allowInferredResources=true` 表示完整应用交付，可使用下面的完整应用模版；`allowInferredResources=false` 表示边界已闭合，使用“需求识别与分析 / 设计功能和页面 / 确认搭建方案（Plan）+ 范围内资源步骤 + 检查范围并交付”的精简步骤。

完整应用搭建时使用对应模式的步骤名称。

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

用户明确把本轮交付限定为一个或若干具体表单、流程、报表或页面时，按 `explicitScope` 只保留达到该交付所需的步骤；即使需求背景使用“应用/系统”，也不自动补示例数据、自定义工作台、主题设置、导航排序或其他资源。Plan 模式仍生成并确认方案，但确认后只执行该窄范围。

若窄范围只要求创建一个普通表单并交付链接，成功的 `create-form create` 结果就是本轮资源回读证据。`url` 是兼容字段，与 `formUrl` 表示同一表单入口；`appUrl` 表示应用工作台入口。按用户要求的入口层级选择权威字段，资源保存成功且证据齐全后完成当前范围；证据缺失时执行一次针对性只读回查。普通表单保存成功后进入可用状态，自定义展示页遵循页面发布生命周期。

本轮还要求计算、校验或联动时，将这些配置计入该表单的剩余工作。依赖新字段 ID 的公式，在创建后复用字段映射完成更新并回读，再报告配置完成；按实际执行证据说明运行是否验证。

每项待办对应一个阶段，直接使用上方短标题。创建应用、表单、数据、图片、页面和发布分别展示。执行中保持标题与列表顺序稳定，完成后标记完成并保留记录。图片准备与表单、页面搭建可同时进行，列表顺序仅用于展示。业务细节写在进度消息中，任务编号、命令、路径、授权依据和耗时写入内部执行记录；用户要求的耗时统计集中放入报告。素材采集与应用创建同时进行时，进度描述统一为“素材采集&应用创建”；单独进行时使用对应阶段名称。图片数量、用途及任务详情归入内部执行记录。

## 触发条件

用户要求创建、搭建、生成一个完整宜搭应用/系统/平台/管理工具，或已有 app/page 需要补齐成完整业务系统时使用本技能。

## 工作流

完整应用先分析需求；首次搭建按 yida-requirement-analysis/workflow/prepare-brief.md 确认未决事项，再进入已选 Fast / Plan。两种模式共享需求事实和业务验收。Fast 按明确需求直接创建/复用应用，独立准备主题和页面；Plan 确认当前版本后交接 PRD/设计派生文件，直接进入 Step 3。只有 Plan 的 build-plan.html 用于方案展示，其余设计文件保持内部使用。

以下 9 步仅用于内部执行，不复制为宿主待办；用户可见的步骤名称直接使用上方“步骤模版”。需求首问前只读必要材料；Plan 与其他文档模式每一步开始前读取对应 workflow 文件。九阶段文件不作为 Fast 默认必读清单，Fast 按短流程加载技能。两者按真实依赖满足下游输入后继续：appType 就绪即创建表单，主题独立同步。无直接依赖的页面同时开发，每页只等待自身资源，独立校验并发布；全部页面完成后再统一导航排序。

| 步骤 | 名称 | 目标 | 产出 |
| --- | --- | --- | --- |
| 1 | [解析资源上下文](workflow/step-1-resource-context.md) | 合并本轮显式资源、绑定上下文、workspace 配置/缓存和会话历史，确认复用还是允许创建 | 目标 app/page/form/process 上下文 |
| 2 | [业务与视觉设计](workflow/step-2-design.md) | 整理需求后 Fast 直接交接明确需求并独立准备主题，不阻塞 Step 3，Plan 生成并确认方案 | Fast：已确认需求 + `app_theme.css` + 真实执行回执；Plan：需求、PRD 与设计文件 |
| 3 | [创建或复用应用](workflow/step-3-create-or-reuse-app.md) | 已有 `appType` 直接复用；缺少 app 且允许创建时执行 `use_skill("yida-create-app")` | 真实目标 `appType` |
| 4 | [创建或更新业务资源](workflow/step-4-forms-processes.md) | 执行 `use_skill("yida-create-form-page")`；按 PRD 执行 `use_skill("yida-create-process")`、`use_skill("yida-get-schema")`、`use_skill("yida-report")` 和 `use_skill("yida-integration")` | 真实 `formUuid`、`processCode`、必要 `fieldId/reportId` |
| 5 | [写入初始表单数据](workflow/step-5-seed-records.md) | 执行 `use_skill("yida-data-management")`，按数据技能准备普通/流程示例，核验回执和真实页面 | 真实表单记录或明确跳过原因 |
| 6 | [创建或复用主页面](workflow/step-6-main-page.md) | 已有 display 页面直接复用；PRD 明确需要且缺失时执行 `use_skill("yida-create-page")` | 真实主页面 `formUuid` |
| 7 | [编写或更新页面](workflow/step-7-page-code.md) | 按本模式 assetStrategy 加载素材、页面、看板和数据绑定技能 | 素材状态明确；页面源码和 dataBinding 通过校验 |
| 8 | [发布页面并排序导航](workflow/step-8-publish-navigation.md) | 执行 `use_skill("yida-publish-page")`，发布本轮源码到主页面并执行轻量导航排序 | 已发布主页面 URL |
| 9 | [输出与收尾](workflow/step-9-output-finish.md) | 核对完成条件，按业务语言输出结果 | 简短业务总结 + 按范围提供真实入口 |

Fast 直接按短执行流程内的依赖与调度规则执行；Plan 与其他模式沿用 [并行执行](workflow/parallel-work.md)。两者均消费能力摘要 `task_execution`：就绪 CLI 任务批量并发，独立推理/页面编写在宿主支持时委派子 Agent，分别产出并按依赖汇合。完整应用在计划或主题确认后生成主题 CSS，appType 和 CSS 就绪就同步应用设置；`explicitScope.allowInferredResources=false` 的资源级交付不生成或上传主题、不修改应用设置、不排序导航。

## 核心规则

素材准备先核实宿主后台 Agent 与后台 Bash 能力。按 materialize.assetTasks[].executionContract 派发后立即继续主流程；QwenWork 核实 Bash.run_in_background 后可后台执行脚本步骤。只有同步工具时先做已授权资源及独立页面工作，再分批素材，禁止将整包素材前置。仅在对应页面接图/验收时等待该页结果；执行记录按 [并行执行](workflow/parallel-work.md) 汇总校验。

1. **资源判断以 Step 1 为准**：已有 app/page/form/process 默认复用；只有用户明确从零创建，或目标缺失且本轮允许创建时，才创建缺失资源。
2. **显式目标优先**：本轮用户给出的 `appType`、`formUuid`、URL、页面名或流程标识，优先级高于绑定上下文和历史缓存；同级冲突或无法唯一识别时才问用户。
3. **业务与视觉输入**：Fast 从已确认名称、范围与授权直接创建/复用应用，按真实依赖独立生成 app_theme.css、业务资源及页面；不编写或校验创建前完整 JSON/方案。Plan/已有文档流程保留 PRD、设计物化与确认。两种模式均保留必要业务、权限、数据和发布检查。
4. **阶段技能按需加载**：进入应用壳、表单、流程、页面、发布、数据写入等阶段时，才执行对应 `use_skill(...)`。
5. **真实 ID 和真实数据**：不编造 `appType`、`formUuid`、`fieldId`、`processCode`、`reportId`。无显式窄范围的完整应用默认给核心普通表单准备 1–3 条记录，流程示例按已确认范围编排并核验；`explicitScope.allowInferredResources=false` 时不得增加未点名的 seed records 或页面。
6. **自定义页面开发技能固定**：完整应用页面源码按 Step 7 执行；管理端仅需原生视图时不创建 display 首页。前后台按 [访问态入口契约](references/entry-navigation.md) 分别规划菜单及分组顺序、默认页面、首屏任务和权限；平台导航与自定义导航都要落实排序并验收。
7. **删除必须确认**：用户要求删除应用时，先展示应用名称、应用 ID 和影响范围，等待明确“确认删除”后才能执行。
8. **页面实现选择**：前台默认一个 coding 页承载已选任务的多个视图；后台按操作效率选择原生或 coding。平台数据管理满足任务时可复用，需要不同交互时由 AI 为已选功能规划自定义视图。
9. **交付物收口**：Step 2 的本模式执行文件和 Step 9 的 build manifest 都是内部文件，不是用户交付物。表单、流程、报表和页面只在业务总结中概述，不逐项生成用户可见附件；按用途提供最多三类真实入口：访问态前台、业务后台、开发者后台。
10. **范围完成点**：以 `explicitScope` 的资源集合为任务队列；集合清空且真实链接已交付时，本轮完成。完整应用默认完成条件只在 `allowInferredResources=true` 时生效。

## 关键决策树

- 需要收集或存储数据：先创建或复用核心普通表单，再生成页面；纯展示或静态内容可跳过表单创建。
- 需要审批、申请、审核、工单流转：先创建或复用流程表单，再生成页面。
- 用户要求基于指定原生报表保留数据、公式或筛选并重做 UI 时，加载 `yida-report-to-custom-page`；目标仍是自定义页面，源报表保持原有配置和导航。
- 页面需要可编程数据卡片时加载 `yida-programmable-card`，按原生报表或 CodeCanvas 的接入方式实现；页面结构由业务决定。原生报表资源由 `yida-report` 创建和配置，自定义页面由 `yida-canvas-custom-page` 编写和发布。
- 数字大屏、数据大屏、驾驶舱和投屏监控默认使用自定义页面承载，由 `yida-dashboard` 组织分析内容、`yida-canvas-custom-page` 实现页面。仅在用户明确要求宜搭原生大屏时加载 `yida-datav`，选择原生承载，并先核实平台能力与操作入口。
- 创建或编辑大屏前读取本轮应用主题，默认让大屏与应用的品牌色及明暗搭配；浅色应用不直接套用深色模板。原生 DataV 使用 `use_skill("yida-datav", "按当前应用主题创建或编辑原生大屏")` 执行主题前置检查并配置具体样式，自定义页面消费应用主题变量；两种承载均在实际入口连同导航验收，应用主题落地不能代替大屏主题验收。
- 用户明确要求宜搭原生门户，或明确排除用自定义页面做门户时，加载 `yida-create-portal`。一般门户、首页和工作台沿用自定义页面流程。
- 按页面主任务选技能：经营分析、指标判断或投屏监控页面加载 `yida-dashboard`；综合工作台由 `yida-canvas-custom-page` 实现，按 PRD 组织内容；其中的分析、洞察及快捷操作按实际需要实现，不能仅凭“工作台”或“看板”名称加载经营看板技能。页面读取任何表单业务数据时继续加载 `yida-canvas-data-binding`。
- PRD 明确包含报表或集成自动化时，它们属于 Step 4 主流程资源，不得推迟到 final 后置建议；自动化动作必须按通知、数据新增/更新、审批完成、定时或手动触发分别建模，不得统一退化成新增通知。

## 页面数据契约

- 默认页面源码不得使用 `this.dataSourceMap.*`，除非本轮已经创建并绑定对应设计器数据源。
- 普通表单数据默认通过页面数据桥或 `window.__OPENYIDA_YIDA_API__.searchFormDatas(params)` 读取；流程发起、流程列表、表单保存/更新等能力也通过发布层注入的同一个 yida API 桥调用；不要用前端 seedRows 冒充真实表单数据。
- 页面根级运行态工具通过 `window.__OPENYIDA_UTILS__` 读取，`toast/dialog/openPage/router.push/isMobile` 等工具不能在 `YidaComp` 内直接写 `this.utils.*`。
- 自定义页内普通表单新建/提交/详情必须接入 CLI 提供的 `FormOpenContainer` 抽屉模板，前台全码开发也不豁免；调用 `openForm` 并挂载 `formOpenContainer`，详情页从真实行数据解析 `formInstId`。不另写普通填写表单、直接跳转或简化弹层。
- 用户明确要求的自定义列表、看板和详情页优先读取真实表单数据；页面源码使用真实 `appType/formUuid/fieldId` 和字段映射；按实际目标选择普通表单 `dataBinding.mode=form` 或流程 `dataBinding.mode=process`；使用 page-spec 的已有文档流程同步该绑定。表单数据管理页不另生成页面源码。
- 完整应用按数据技能准备示例并核验；流程示例使用临时本人审批、seed、编辑和最终发布顺序。无数据时显示“暂无数据”，业务动作沿用已确认范围。
- 若页面确实依赖 `this.dataSourceMap.*`，必须执行 `use_skill("yida-data-source-connectors")` 创建/绑定数据源，并在发布后确认页面 Schema 中存在对应数据源；发布输出出现 `No custom page data sources to preserve` 时，本次发布不能视为完成。

## 完成条件

按 [Step 9：输出与收尾](workflow/step-9-output-finish.md) 核对完成条件。包含自定义数据页面的完整应用，完成点除资源和发布外，还要求已知非空的数据源在该页面显示至少一个一致的 KPI 数量或业务记录；仅原生管理视图以真实列表和权限验证为准，不追加首页；页面全 0、空列表或数据绑定未验证时不得宣称完成。只有 `verdict=pass` 且运行态数据证据通过时才能说“已按 PRD 完成搭建”。

## 参考文件

下表用于 Plan/文档模式。Fast 默认只读 `workflow/fast-build.md`，按操作加载技能，缺项再定向补读。

| 文档 | 覆盖范围 | 何时阅读 |
| --- | --- | --- |
| [Step 1：解析资源上下文](workflow/step-1-resource-context.md) | 只读预检、资源优先级、命令选择、路径口径 | 必读 |
| [Step 2：业务与视觉设计](workflow/step-2-design.md) | 模式选择、业务与视觉交接、主题文件交付 | 必读 |
| [Step 3：创建或复用应用](workflow/step-3-create-or-reuse-app.md) | app 复用、app 创建、主题文件与导航配置 | 必读 |
| [Step 4：创建或更新表单/流程](workflow/step-4-forms-processes.md) | 表单、流程、字段 ID 与表单结构规则 | 必读 |
| [Step 5：写入初始表单数据](workflow/step-5-seed-records.md) | seed records、字段类型、query 抽查、跳过条件 | 必读 |
| [Step 6：创建或复用主页面](workflow/step-6-main-page.md) | display 页面复用、页面创建、corpId 一致性检查 | 必读 |
| [Step 7：编写或更新页面](workflow/step-7-page-code.md) | 页面源码、page-spec、dataBinding、本地校验 | 必读 |
| [Step 8：发布页面并排序导航](workflow/step-8-publish-navigation.md) | publish、导航排序、发布完成证据 | 必读 |
| [Step 9：输出与收尾](workflow/step-9-output-finish.md) | final 口径、URL 规则、可选后置、错误处理 | 必读 |
| [常见问题解决思路](references/common-issues.md) | 资源冲突、字段 ID、seed records、页面数据、发布失败、输出口径等高频问题 | 遇到异常或执行结果不符合预期时 |


应用整体设计可使用[应用风格模板或自由创意](../yida-design/references/application-style-library.md)。导航、自定义页面、表单与详情继承同一设计语言；自由创意从业务推演，不强制选模板。模板中的表单布局 JSON 提供结构起点，使用时填入真实字段并核对间距和响应式。


完整应用的收尾默认包含业务访问地址登记：发布和导航验证后，先按 [Step 9 登记规则](workflow/step-9-output-finish.md#登记应用访问入口) 保存并回读范围内的前台/业务后台，再输出与 `urls.frontend/management` 对应的链接。分前后台两端都登记；单页修改不扩大配置范围，开发者后台不占用业务后台字段。


前后台场景设计前台时，默认考虑按当前访问者身份展示“进入后台”次级入口，复用已验证的业务后台地址。按 [前台返回业务后台](references/entry-navigation.md#前台返回业务后台设计建议) 处理位置、角色与未知状态；这是设计提示，不是新增字段、强校验或发布阻断。
