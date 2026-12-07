# Step 9：输出与收尾

Fast 按 [阶段输入映射](../references/fast-context.md) 直接使用已确认需求、真实回执和 app_theme.css，无创建前 JSON/方案门槛；下文 PRD/design.md 输入与相关文档检查只适用于 Plan/已有文档流程。Fast 不补写这些文件，业务实施与验收标准相同。


最终输出让用户先理解业务能力，再看到按用途命名的真实应用入口。内部 ID、构建产物、中间文件和逐项业务资源不作为用户可见交付物。

迁移、复刻、拆分和整体升级按 [专项验收](existing-app.md#6-验收切换与恢复) 分别核实业务结果、资源归属及联动、界面体验和已采纳的业务改进。各目标分别交付真实入口，保留数据迁移、在途审批及共享来源的未完成项；正式切换、停用或删除老应用单独确认，不以页面发布或 Schema 导入成功报告全量完成。

按[证据规则](../../../references/execution-rules.md#发布与验收证据)分别记录上传、配置回读与页面验收；浏览器检查仅限用户本机 Agent。

交付话术遵循 [用户可见表达契约](../../yida-design/references/ask-human-interaction-contract.md)。本文件中的接口字段用于内部核验；对用户描述已验证的业务效果。例如，自定义导航完成配置和跨页跳转验证后写“已启用自定义导航，可在各业务页面间切换”。真实业务缺口及用户明确要求但未执行的验收须说明；云端未验状态留在内部。

完成总结按[完成总结规则](../../../references/user-facing-summary.md)执行：默认 1–3 句，简单修改一句即可。最终回复、卡片描述和后续建议只表达业务变化、实际结果与必要下一步；内部校验记录、发布命令和环境排障过程保留在执行记录。CLI 指令仅在用户明确询问命令或用法时提供。

## 输入

- 发布成功证据；
- 主入口 URL；
- 资源创建、复用、更新摘要；
- seed records 写入或跳过结果；
- 导航排序结果。
- 页面/资源数量完整性风险检查结果。
- `requirement-brief.json.constraints.prohibitedActions` 与对应跳过证据。

完整应用的业务入口先按下文登记并回读，最终前台和业务后台卡片分别使用 `app-entry` 回读的 `urls.frontend` 和 `urls.management`，不能混用、交换或拿最后发布的页面覆盖两端。开发者入口仍单独使用 `adminUrl`。单页交付不扩大为应用级登记。

主入口与页面入口必须取自本轮 CLI 成功结果返回的 `appUrl`、`workbenchUrl`、`adminUrl`、`standaloneUrl` 或 `url`，并在后续只读回查中保持一致。前台自定义页面优先使用 `publish` 或发布后 `get-form-config` 回读确认的 `standaloneUrl`；这是页面持久化隐藏导航后的无参数地址。不得由模型根据 `appType` 自行拼接或猜测链接；下文 URL 规则仅用于校验服务端/CLI 返回值，不是缺失链接时的生成规则。若成功结果没有权威 URL，必须明确交付失败并执行只读回查，不能交付空地址或用模板补齐。

入口层级由用户的交付目标决定：应用访问、应用入口或应用工作台使用成功结果的 `appUrl`；具体表单、流程、报表或页面入口使用对应资源结果的 `url` / `workbenchUrl`。同一结果同时提供两种入口时，优先满足用户明确点名的层级。

## 完成条件核对

`execution.explicitScope.allowInferredResources=false` 时，逐项核对范围内资源的成功结果、必要回读和真实链接，完成后交付。下面的完整应用检查表适用于 `allowInferredResources=true`。

按 PRD 的有效交付范围核对：第 1–2 条仅适用于本轮有自定义页面发布任务的应用；仅原生管理视图时记录不适用，并验证真实管理列表。frontend-only 不执行平台排序，不能为满足默认条件追加首页。其余条件按实际资源核验：

1. 主页面发布成功；
2. Canvas 主页面发布结果为 `publishMode=canvas`，读回 `hasYidaCodeCanvas=true` 且 `runtimeCodeBytes>0`；
3. 本机 Agent 验收真实数据页面时，核对页面退出 loading、无业务错误，并显示至少一条已 query 确认的记录；看板还必须有至少一个 KPI 数量或列表记录与只读 query 结果一致。已知记录数大于 0 但页面 KPI 全 0、列表为空或显示“暂无数据”时必须失败或标记 `needs_review`；
4. 获得可访问 URL；
5. 各入口的菜单顺序、默认页面和首屏任务已按规划落实；平台导航有排序回读，触发 [收尾分组](../../yida-nav-group/SKILL.md#完整应用收尾分组) 时核对实际分组及子项，自定义导航有页面验证。未完成项按入口明确列出，不能仅因平台命令不适用就将排序记为完成；
6. 核心普通表单的 1–3 条真实示例已核验，范围内流程示例已完成 seed、编辑和最终发布，或明确说明跳过原因；
7. 汇合主题任务，按[主题证据](../../../references/execution-rules.md#主题上传与绑定)按[新旧主题完成条件](../../../references/execution-rules.md#应用主题配置完成条件)核对 `themeCompletion.complete=true`，保存上传、绑定、主色与导航回执到 `build-manifest.themeEvidence`。已有主题记录复用；旧主题或能力未知时按[旧主题规则](../../yida-design/references/application-style-library.md#旧主题应用的样式作用域与确认)保留平台主题及页面局部样式。主题更新在前序完成，收尾只汇合；自定义页面只在 `YidaComp` 内消费对应 token。
8. final 前先写入轻量 `prd/<项目名>/build-manifest.json`，Fast 运行 `openyida check-prd-completeness --manifest-only --app-type <appType> --build-manifest <build-manifest.json> --json`；Plan/已有文档再运行 `openyida check-prd-completeness prd/<项目名>/prd.md --app-type <appType> --build-manifest prd/<项目名>/build-manifest.json --json`；该命令回读资源及已声明的导航、主题配置，检查已提供的素材执行记录。`verdict=pass` 后按证据规则描述已完成范围；只有运行态证据通过才宣称页面验收通过。`needs_review` 时说明真实业务复核项，`fail` 时说明 `hardFailures` 对应未完成项；云端页面未验不转为用户补验任务；
9. 未继续执行用户未要求的公开访问、额外截图报告、报表、大屏、数据源深接或超出收尾规则的精细导航调整。

适用的页面检查按[跨页验收](../../yida-design/references/application-theme-consistency.md#验证主题是否真正一致)核对原生页、自定义页与抽屉；视觉结果单独记录。

范围内包含大屏时，核对其品牌色、明暗、画布、图表、地图和控件与当前应用主题搭配，并检查实际入口的导航衔接。原生 DataV 单独按 [主题与应用一致](../../yida-datav/references/components-and-configuration.md#主题与应用一致)回读样式并验收；未检查运行画面时明确保留视觉待验收状态，不能用应用主题完成或大屏创建成功替代。

Fast 将主题命令回执的 `applicationTheme` 写入 `build-manifest.json`。Plan 的 `applicationTheme` 由 CLI 写入 PRD。`check-prd-completeness` 读取当前配置；品牌、CSS 启用或资源不符为 fail，无法读取为 needs_review。局部修改保持原换肤范围。

本地验收前后台入口：前台仅页面内导航，后台保留原生导航、管理任务及正确默认页；前台专用页在后台 PC/移动菜单隐藏。`build-manifest` 写入真实资源 ID 后，完整性检查核验 PRD `navigationVisibility`：仍可见为 fail，配置或 ID 未知为 needs_review。历史 PRD 缺字段不算通过，须补清单或回读。

页面验收覆盖[阅读无障碍门禁](../../yida-design/references/page-quality-gates.md#阅读无障碍门禁)中的适用页面、抽屉、窄屏及放大态。`check-design` 检查 token 配色，运行画面另验；未执行的检查按证据规则记录待验。

用户明确禁止的动作优先于上述默认条件：禁止 `theme-file` 时，第 7 条改为核验本轮没有生成、复制、修改或上传主题文件，并如实说明沿用现有/平台默认主题，不把它判为主题任务失败；禁止 `publish` 时不得宣称完整应用已发布或把历史 URL 当成本轮发布产物，只交付已完成的未发布范围和后续发布条件；禁止 `page-source` 时不得宣称本轮修改了页面源码，也不得用编译或现有页面状态替代源码变更证据。写操作的跳过必须来自用户明确约束；浏览器检查先按执行位置判定，仅用户本机 Agent 可执行；未验不能记为通过或省略接口回读。

第 6 条按资源独立核验：每个被 final 声称“已写入”“已验证”或给出记录数的表单/流程，都必须有该资源自己的成功 create 返回值和只读 query/readback 证据。不得把一张表单的 3 条记录复制成其他表单也有 3 条；没有证据的资源只能写“未写入”“未抽查”或“跳过”，不能用应用发布成功替代数据核验。

单文件页面修改后，若没有成功执行 `openyida publish <source> <appType> <displayPageFormUuid>`，只能交付“已完成修改，待发布”的说明。V2 绑定或多文件页面按 `yida-code-workspace` 核对同一源码与构建的保存结果：测试环境关闭时确认正式访问已生效；开启时区分已保存测试草稿与已正式发布，只有发布并核对在线版本后才能说明正式生效。

需求含 `userTasks` 和 `entryRecommendation` 时，按最终 PRD 核对服务与管理任务的实际访问路径，沿用用户已确认的调整；入口建议不作为完成证据。只有相关页面及访问配置回读通过后才交付对应入口，不为双入口补造后台功能，不用 `/admin` 开发后台代替业务管理工作区。

## 登记应用访问入口

**完整应用交付前默认必须登记并回读本轮范围内的业务入口。** 这是搭建收尾的一部分，不是输出链接后的可选动作，不需要用户另行要求配置“访问地址设置”。按已确认的业务场景填写：分前后台时两项都填；只有前台只填前台；只有后台或不分前后台填业务后台/系统入口。不能为了填满两个字段新增页面，也不能只因创建结果含 `appUrl` 就用它覆盖已规划的管理任务首页。明确禁止应用设置写入时遵从并标记登记未完成。

发布与导航验收后、最终输出前，先执行 `openyida app-entry get <appType>` 查看已有配置，再按以下情况调用。命令内部执行版本校验、局部更新和保存后回读，输出 `urls` 供交付使用。

| 本轮实际场景 | 登记方式 |
| --- | --- |
| 只有已验证的前台入口，例如公开展示或用户提交页面 | `openyida app-entry set <appType> --frontend <已验证前台完整URL>` |
| 只有已验证的业务管理入口，例如内部管理工作区 | `openyida app-entry set <appType> --management <已验证业务管理完整URL>` |
| 两类入口均在交付范围内，且各自验证通过 | `openyida app-entry set <appType> --frontend <已验证前台完整URL> --management <已验证业务管理完整URL>` |
| 入口不在本轮范围 | 保留已有配置，不创建另一端 |
| 范围内入口尚未验证、登记失败或回读不一致 | 标记该端未完成，修复后再交付；不输出猜测或错位链接，不传空字符串、`null`、占位 URL |

- 按入口规划的 `sceneKey`、`defaultMenuKey`、真实页面 ID 和视图建立前后台映射，不按页面创建/发布顺序或页面标题猜测。业务后台优先使用已验证的具体任务 `/workbench/{formUuid}?viewUuid=...`；只有确认根 `/workbench` 落到正确默认任务时才使用根入口。
- 已有配置与本轮已验证目标一致时直接复用回读，不重复保存；不同且在本轮完整搭建范围内时局部更新。登记后以 `urls` 为最终入口事实源，保持完整域名、页面 ID、有效 query/hash 和公开地址。`verification.configurationReadback=true` 只证明配置保存，`runtimeVerified=false` 不能当访问成功。页面验收遵循本机 Agent 边界。
- 原生门户前台或明确保留平台导航的前台，用已验证的 `workbenchUrl` 通过 `--frontend` 登记。`--frontend-page` 只接受隐藏平台导航的 display 页面。
- 前台地址必须来自已发布页面的成功返回及回读；独立前台核验持久化 `renderNav=false`，仅字段缺失时兼容 `isRenderNav`，不通过 URL 参数配置。
- **登记 URL 必须是发布返回并回读确认的那条完整访问地址，原样传入 `app-entry set`**：单文件自定义页面使用 `publish` 返回的完整 URL，结合 `get-form-config` 核对配置；多文件页面使用应用保存或发布后实际访问验证通过的正式页面 URL，不用草稿预览链接登记正式入口；原生门户使用创建后回读并实测的 `workbenchUrl`，保留其域名、路径段（如 `/workbench/{formUuid}` 或 `/custom/{formUuid}`）和有效参数。不得手工改写、截断或凭 `appType`/`formUuid` 拼接一条未经发布回读的路径来登记；保存后回读核对同一条完整 URL。完整 URL 参数不会截断工作台页面 ID。
- 只有已有明确页面 ID 且无需保留公开地址或参数时，才用 `--frontend-page <formUuid>` / `--management-page <formUuid>`。前者检查 display 类型、非空 pathName，并实际读取页面配置确认 `renderNav=false`（仅缺字段时兼容 `isRenderNav`），复用发布流程的 `standaloneUrl` 解析器；配置缺失、开启导航或资源不匹配时拒绝保存，不自动隐藏导航；后者检查页面归属，生成 `/workbench/<formUuid>`。生成路径与配置回读不代替实际访问验收；公开入口始终传已验证的完整 URL。
- 已验证的公开地址按完整 URL 原样登记，保留所选入口的域名、路径和有效参数；不能替换成需要登录的长链接，也不能为了登记而自动开启公开访问。
- 业务工作台使用已验证的访问态 URL，不能登记 `/admin` 或设计器地址。
- 单页、表单、流程等局部修改不自动覆盖应用入口。只搭前台时不传 `--management`；缺省值保留原配置。
- 仅在用户明确移除入口时使用 `--clear-frontend` 或 `--clear-management`。
- 版本冲突时重新读取并核对，不盲目重试覆盖。接口未部署、保存或回读失败时，明确说明入口尚未登记，不能宣称应用入口已可访问。返回「入口页面不存在或不属于当前应用」时，先核对传入的是不是发布回读确认的那条完整 URL，不要反复更换路径形态盲目重试。

## build-manifest 约定

完整搭建收尾前，从本轮真实创建、复用和发布结果写入 `prd/<项目名>/build-manifest.json`。它只是轻量事实源，不是严格 schema；只记录已经拿到的真实资源名、类型和 ID，用于让 `check-prd-completeness` 做一次 app 资源列表 readback 后判断页面/资源数量是否完整。

`build-manifest.json` 与 Step 2 的 `requirement-brief.json`、`prd.md`、`design.md` 一样只供内部编排和验收使用。不得把它们登记为用户可见附件或下载卡片。若 final 将概述 seed records，manifest 中为每个资源分别记录实际写入数、query 抽查数和核验状态；未知值保持未知，不得从其他资源推导。

平台导航管理页需另外从实际 workbench 入口核对没有重复跨模块菜单；将页面配置回读与视觉检查分开记录，未打开页面时标记视觉待验证，不把 build-manifest 资源齐全或编译成功当作导航验收。

资源检查读取 `display-page`、`normal-form`、`process-form` 和 `native-portal`。原生门户以 `native-portal` 记入 `resources`，填写实际页面 ID。

导航验收读取 Fast 的 manifest 或 Plan 的 PRD 交接：

- `appConfig.hideAppNav` 记录应用导航显隐，全应用自绘记 `y`，后台保留平台导航记 `n`。
- `pageNavigation` 记录独立前台的真实页面 ID、名称、`type: "display-page"` 和 `isRenderNav: false`。回读确认后打开 `standaloneUrl`。
- `navigationVisibility` 为前台专用页记录同一页面 ID 及 `hidden: true`、`mobileHidden: true`。后台排序只使用后台可见任务。

最小示例：

```json
{
  "resources": [
    { "name": "销售工作台", "type": "display-page", "formUuid": "FORM-HOME", "main": true, "required": true },
    { "name": "客户信息", "type": "normal-form", "formUuid": "FORM-CUSTOMER", "required": true }
  ],
  "pages": [
    { "name": "销售工作台", "type": "display-page", "formUuid": "FORM-HOME", "main": true, "required": true }
  ],
  "forms": [
    { "name": "客户信息", "type": "normal-form", "formUuid": "FORM-CUSTOMER", "required": true }
  ],
  "seedEvidence": [
    { "name": "客户信息", "formUuid": "FORM-CUSTOMER", "createdCount": 3, "queriedCount": 3, "verified": true },
    { "name": "商机信息", "formUuid": "FORM-OPPORTUNITY", "createdCount": 0, "queriedCount": 0, "verified": true }
  ]
}
```

## 素材调度记录

有素材任务时，build-manifest 另保留物化输出 `assetTasks`（Fast 使用同契约），并汇总每页真实 taskState 到 `assetExecution.tasks`；业务任务起止时间记录在 `assetExecution.businessWork`。所有时间使用带时区的 ISO 格式，不能用当前时间补造历史。示例只说明字段，值必须换成真实执行回执：

```json
{
  "assetExecution": {
    "tasks": [{
      "taskKey": "/actual/project/asset-manifests/home.json", "pageId": "home",
      "executionMode": "background_shell", "toolName": "Bash", "backgroundOption": "run_in_background=true",
      "hostTaskId": "actual-host-job-id", "status": "completed",
      "startedAt": "2026-09-16T07:00:00Z", "dispatchReturnedAt": "2026-09-16T07:00:01Z", "endedAt": "2026-09-16T07:00:30Z"
    }],
    "businessWork": [{ "taskKey": "create-app", "startedAt": "2026-09-16T07:00:02Z", "endedAt": "2026-09-16T07:00:20Z" }]
  }
}
```

`executionMode=synchronous` 必须记录 fallbackReason，并先推进独立业务；不伪造 hostTaskId。复用已验证 final 素材用 reused/completed 和 reuseEvidence。纯素材修补确无独立业务时，记录 independentWork=none、noIndependentWorkReason，businessWork 为空；仍不能声称业务并行。

`check-prd-completeness` 返回 assetExecution 审计状态。后台调用完成后才返回、业务与素材没有实际时间重叠、同步路径素材前置、缺少时间或预期任务记录，都会产生 needs_review 项；正确的同步退化可通过记录检查，不被说成异步。旧 manifest 没有这类记录时为 not_checked，不能认定已经并行；有 assetTasks 却缺记录则需复核。本检查只验证记录一致性，不独立证明宿主确实执行，更不替代图片内容验收。

## 访问态入口验收

按 [访问态入口契约](../references/entry-navigation.md) 分别验收访客与业务管理者。管理端可以直接交付已验证的 `/workbench/{formUuid}?viewUuid=...` 作为本入口的唯一默认任务链接，不展开全部表单地址；根 `/workbench` 只有默认落点符合任务时才使用。管理端没有自定义首页时以原生管理视图和权限验证为准，不要求主页面 KPI。前台必须使用已回读的独立 custom 链接；菜单隐藏不授予权限，未取得真实角色证据时明确标记多身份在线验收未完成。开发后台不属于前后台业务切换。

## 结果输出格式

千问办公按[收尾必做检查](../../../references/qwenwork-link-presentation.md#收尾必做检查)先实际调用展示工具、核对本轮回执，再输出总结、完成交付待办。应用壳和创建后的部分完成交付同样适用。

- 准备简短业务交付总结，简单修改一句即可；按“访问态前台、业务后台、开发者后台”提供最多三类已核验入口。完整应用默认同时提供适用的业务访问入口与开发者后台，每个入口使用用途清楚的名称。
- 通过当前可用的展示方式提供简短业务总结和真实入口。千问办公单个已有页面修改选工作台，其余选已确认的 `adminUrl`；仅工具明确不可用或实际调用失败时保留可点击链接。缺少入口时说明影响，不重复创建资源。
- 同一应用的后续交付复用已有资源和已验证 URL；资源变更只按用户本轮明确要求执行，多个用途共用同一 URL 时去重并说明用途。
- 业务资源在总结中按能力或数量概述；修改、修复、美化只写本轮变化与结果，不重述完整应用或字段表。核验细节留在内部，影响使用的未完成项用一句话说明。
- 用户或调用方明确要求资源清单、资源 UUID/ID、发布状态或测试数据摘要时，在本轮业务结果中附简洁交付清单，只含真实返回值/readback；未知项标记未核验。面向用户的清单使用业务名称、状态和数量，内部编号按明确的编号或技术需求提供。
- 业务总结中的资源数量、seed records 数量和完成状态与逐资源真实返回值/readback 一一对应；证据不完整的资源标记为未核验。
- 新增、修改或发布单个具体页面时，交付当前页面并保持单页范围。
- 完整应用的入口组按有效范围交付：不分前后台时提供经验证的“系统入口”，分前后台或只有访问后台时提供经验证的“业务后台入口”：根 `{base_url}/{appType}/workbench` 或上述指定任务/视图链接；明确仅前台时不追加业务后台，但仍提供开发者管理后台。
- 只有访问后台时核验业务处理人员的入口、数据范围和操作，不追加前台；只有访问前台且提交后需要处理时，核验已有系统、人员入口或自动流程如何承接，未核验的部分明确说明。
- 业务范围已包含前台自定义页面时，入口组必须包含已验证的“前台”单页面地址。用户明确保留平台导航时交付已验证的 `workbenchUrl`；其余前台即使 PRD 漏写 `entryMode`，也先补齐独立入口配置，按 Step 8 回读确认 `renderNav=false` 后直接使用 CLI 的 `standaloneUrl`；不得静默省略，不能只返回工作台或开发后台，也不能追加 URL 参数临时隐藏导航。配置或回读未完成时明确列出“前台入口未完成”，不宣称整体交付完成。
- 完整应用默认交付“开发者管理后台” `{base_url}/{appType}/admin`，使用 `create-app` 或 `app-list` 成功结果中的 `adminUrl`。`application_entry_policy.entries.admin=include` 不受云端/本地宿主或登录态注入方式影响；不要沿用旧版本云端省略 admin 的规则。地址生成不代表已验证收件人的管理权限，实际访问仍由平台鉴权。
- 完整应用一般提供 2–3 类入口：有前后台时为“前台、业务后台、开发者管理后台”；仅前台时为“前台、开发者管理后台”；仅业务后台时为“业务后台、开发者管理后台”；不分前后台时为“系统入口、开发者管理后台”。同一业务入口不重复凑数，不为补链接创建额外业务后台。用户明确排除开发者入口时遵从；单页任务保持单页交付范围。
- 若历史创建结果缺少 `adminUrl`，分页查询 `app-list` 并匹配真实 `appType`（名称仅辅助识别），保留其 `adminUrl`；不要自行猜租户域名或资源 ID。无法取得时明确标记开发者入口待补齐，不得静默省略或声明交付完成。
- 不把 `g.alicdn.com` 的 `index.css`、`index.js`、`index.html`、`locales/*.json`、构建产物 URL、CDN 资源 URL 或中间文件链接当成最终结果展示。
- 调用方或评测要求结构化结果时，在内部机器回执中额外输出顶层 `skillsUsed`，只填写本轮实际读取并使用的 `yida-*` 子技能名；不得把计划使用或未加载的技能写入。面向用户的描述按业务语言单独生成。

交付内容示例（根据本轮实际完成内容填写）：

```markdown
已完成订单、客户和商品等核心业务表单，并发布首页、订单管理和库存看板等入口页面。当前应用已支持订单录入、库存预警、销售统计、表单提交入口和详情查看，示例记录、轻量导航排序与统一应用主题也已就绪。

按用途命名的入口：

- 访问态前台：`{base_url}/{appType}/custom/{formUuid}`（仅 `standalone` 且回读通过）
- 业务后台：`{base_url}/{appType}/workbench`（有独立业务后台时，按已验证的默认任务选择入口）
- 开发者后台：`{base_url}/{appType}/admin`（完整应用默认提供）
```

用户明确要求资源 UUID/ID、技术报告或配置复制时，按实际需要提供对应标识。发布状态、资源清单和测试数据摘要使用业务名称、状态与数量；排障、复盘或迁移说明先讲实际影响和处理结果。面向 Agent 的结构化回执保留其协议要求的精确信息。

## URL 规则

| 页面类型 | URL 格式 |
| --- | --- |
| 开发者管理后台 | `{base_url}/{appType}/admin`（取 CLI `adminUrl`） |
| 应用首页 | `{base_url}/{appType}/workbench` |
| 表单提交页（默认隐藏导航） | `{base_url}/{appType}/submission/{formUuid}?isRenderNav=false` |
| 自定义页面 | `{base_url}/{appType}/custom/{formUuid}` |
| 独立自定义页面 | `{base_url}/{appType}/custom/{formUuid}`；页面 `renderNav=false` 回读通过，混合前后台应用保留 `hideAppNav=n` |
| 原生报表（仅单独交付该报表时） | 使用 CLI 返回的 `{base_url}/{appType}/workbench/{reportId}`；禁止拼接 `/{appType}/report/{reportId}` |
| 表单详情页（抽屉/隐藏导航） | `{base_url}/{appType}/formDetail/{formUuid}?formInstId={formInstId}&navConfig.layout=1180&isRenderNav=false` |
| 表单详情页（编辑模式） | `{base_url}/{appType}/formDetail/{formUuid}?formInstId={formInstId}&mode=edit&navConfig.layout=1180&isRenderNav=false` |

完整应用即使包含原生报表，也不得把模型猜测的报表路由或每张表单的管理地址作为应用交付入口。入口组包含范围内的工作台、经回读确认的前台，以及完整应用默认提供的开发者管理后台。

## 可选后置

以下动作只在用户明确要求或 PRD 验收标准命中时追加：

| 可选项 | 子技能 | doneWhen |
| --- | --- | --- |
| 精细导航整理 | `use_skill("yida-nav-group", "整理应用导航分组")` | 主页面/核心表单顺序符合业务入口 |
| 数据桥深度接入 | `use_skill("yida-canvas-data-binding", "接入页面数据")` 或 `use_skill("yida-data-source-connectors", "绑定设计器数据源")` | 页面真实数据读写稳定，空态/错误态可恢复 |
| 报表/图表 | `use_skill("yida-report", "创建原生报表")`、`use_skill("yida-rechart", "创建 Recharts 页面")` 或 `use_skill("yida-chart", "创建 ECharts 页面")` | 报表或图表页面已创建/发布 |
| 公开访问 | `use_skill("yida-page-config", "配置页面公开访问")` | 分享配置保存成功 |
| 截图/人工验收 | 本机 Agent 或用户明确要求的人工验收 | 有实际截图或用户确认 |

## 错误处理

- 不编造 `appType`、`formUuid`、`fieldId`、`reportId`。
- OpenYida CLI 失败时保留 stdout/stderr 诊断。
- 同一命令失败后，必须改变登录态、组织、参数、输入文件或字段 ID 后才能重试。
- corpId 与目标组织不一致时先停下，让用户选择重新登录或确认在当前组织继续。
- 输入 JSON/YAML/CSV/JSX 等业务文件必须用结构化文件写入工具创建。
- 用户要求删除应用时，必须展示应用名称、应用 ID、影响范围，并等待明确“确认删除”后才可执行。

## Checklist

- [ ] 完整应用范围内的业务前台/后台访问地址已在最终输出前保存并回读；最终入口与 `urls.frontend/management` 及默认任务逐一对应，失败项明确标记未完成；

- [ ] 已提供实际范围内的真实入口及简短业务总结，包含适用的访问态入口与开发者后台；
- [ ] 全部适用入口已按宿主现有交付机制传递；用户明确要求的事实清单和资源 ID 已包含在本轮结果中；
- [ ] final 中每个资源数量和数据完成声明都有对应资源自己的成功返回值/readback；未把一张表单的记录数套用到其他表单；
- [ ] 用户或调用方显式要求资源清单/UUID/发布状态/测试数据摘要时，本轮结果已完整列出经核验的交付清单；
- [ ] 已写入轻量 build-manifest 并运行页面/资源数量完整性风险检查；未通过时没有声称“已按 PRD 完成搭建”；
- [ ] 已按 `constraints.prohibitedActions` 调整完成条件；跳过写操作时没有伪造已换肤、已修改源码或已发布；
- [ ] 未把内部文件或每个业务资源分别交付；
- [ ] 按有效范围交付管理入口，frontend-only 不追加工作台；custom 只在 `standalone` 写后回读通过时存在，完整应用默认包含开发者管理后台，登录方式不作为省略依据；
- [ ] 未默认暴露资源 ID 或其他管理态链接；
- [ ] 结构化结果中的 `skillsUsed` 只包含实际读取并使用的技能；
- [ ] 未把 CDN 构建产物当作交付链接；
- [ ] 未执行用户未要求的可选后置动作。

整个应用采用自定义导航时，交付前核对应用导航已隐藏，且 PRD 清单中每个表单、流程表单和自定义页面均有 `get-form-config` 回读 `renderNav=false` 的记录（仅字段缺失时兼容 `isRenderNav`）。任一页面配置失败时，该导航方案尚未完成。
