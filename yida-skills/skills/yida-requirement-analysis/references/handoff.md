# requirement-brief 交接契约

Fast 完整应用直接沿用已确认事实和范围，按 yida-app 的 [Fast 直接搭建](../../yida-app/workflow/fast-build.md) 立即创建/复用应用并独立生成 app_theme.css，不等待完整 JSON、requirement-brief、PRD 或 design.md；下方文件输出约定用于 Plan/已有文档任务。需求确认、禁止项、实际并行能力与验收要求不变。


保存或更新 brief 时读取。写入 `.cache/openyida/<项目名>/requirement-brief.json`，供 PRD 与视觉设计共用。

基于已有应用的迁移、复刻、拆分和升级，按 [专项流程](../../yida-app/workflow/existing-app.md) 交接来源、各目标、资源归属、依赖、数据与切换范围。使用已有 `explicitScope`、`constraints`、`assumptions`、`openQuestions` 和来源证据保留已确认事项，映射随真实回执在任务记录维护；不为单应用 CLI 虚构多应用字段。额外分析的授权、待选业务建议、用户已采纳的具体变更分别保留；Fast 沿用当前任务上下文，不要求新增 brief 文件。

## 兼容现有字段

保留 `schemaVersion: 1`、根级 `projectName` 和已有字段形态，按已有事实补充新关系字段。

| 字段 | 内容与阶段 |
| --- | --- |
| `appName` / `industry` | 应用名称候选、业务领域；真实应用标识写入 `resourceContext.app.appType`，不把业务类型当真实 ID |
| `targetUsers` / `businessGoals` | 使用者和目标，保持字符串数组；单个目标也写数组 |
| `coreFunctions` / `businessObjects` | 当前有效功能与对象，保持数组及原有细项；新建功能项可用 `{key,name,purpose}`，不强制改写旧字符串项 |
| `pageScenes` | 用户明确要求的页面及下游规划补齐的场景，使用 `{key,name,kind,purpose}`；kind 为 `custom-page/form/process-form/report`。首轮未知时为 `[]`，不把功能选择等同于页面选择 |
| `intake` | `firstBuild`、`sourceDetail: detailed/brief`、`designMode: fast/plan/null`、`confirmed`；confirmed 仅表示关键前置澄清完成 |
| `visualSelection` | 首轮保留 `visualDirection` 与已有主题/颜色要求；下游补齐主题映射。Plan 初始化前必须含非空 `themeId` |
| `navigation` | 应用工作区导航；首轮保留用户要求或既有决策，未知时 type 为 null；规划字段见下方“前后台导航交接” |
| `resourceContext` | 有证据的 app/page/form/process 复用上下文，不编造 ID；后续创建出的 ID 写入执行上下文或 schema |
| `explicitScope` | 用户明确页面、表单、流程、报表、导航与交付；窄范围含 `allowInferredResources:false`，无明确资源边界时为 null |
| `brandHints` / `colorHints` | 品牌、参考页面、主题、偏好色及避用色 |
| `constraints` | 组织、设备、权限、交付限制；`prohibitedActions` 同时保留禁止原文和规范化动作 `theme-file/page-source/publish` |
| `assumptions` / `openQuestions` | 分别记录可调整的建议，以及影响业务范围或实际用法的关键待答问题 |
| `userTasks` | `{key,user,functionRefs,source,reason}` 数组；functionRefs 引用有效功能的稳定 key，旧字符串项引用原文，不重复复制功能内容 |
| `entryRecommendation` | `{mode,source,reason,entries}`；mode 为 `unified`（不分前后台）、`service-management`（分前后台）、`frontend-only`（只有访问前台）、`backend-only`（只有访问后台）、`undetermined`（实际用法待明确），每项 `{key,name,taskRefs}` 引用 userTasks；可补 `role: service/management/workspace`、`sceneKey` 和 `presentationHint`。backend-only 的入口 role 使用 management；新建不分前后台的入口通常使用 workspace。旧 unified 记录保留原值和角色，不自动改分类 |
| `evidence` | 必要时用 `{path,source,reason}` 数组为旧字段保留简短来源；path 使用 JSON Pointer 指向当前有效值，数组变化后同步更新 |

来源统一区分 `user_explicit`（用户直接说明）、`user_selected`（可见选项的回答）、`ai_inferred`（有业务依据的推导）、`ai_default`（技能默认建议）。导航沿用既有兼容规则：AI 决策写 `ai_default` 并在 reason 说明依据，用户明确指定归属才写 `user_selected`。用户委托的具体方案仍是 AI 推导，reason 保留委托依据。

按 [需求确认与续做](../workflow/prepare-brief.md#适用阶段与续做) 核对来源。使用现有 `evidence[].reason` 记录原话、回答或引用范围。Fast 在当前任务中直接传递这些依据。

## 保留式更新

- 按首轮分析得到的有效范围更新变化字段，保留其余已确认内容，同步移除失效角色、关系、入口及来源引用。
- `intake.designMode` 保留用户最后一次明确选择，仅限同任务有原始回答依据的选择；委托保留依据，不标为用户选择。跨会话记忆、历史偏好不写入模式；无依据时为 null，来源用 `evidence` 保留。具体路由按 [模式规则](../../yida-design/references/design-mode.md) 执行。
- 短需求保存简短事实及关系；已有字段、流程与页面细项完整保留。
- 用户禁止事项作为执行约束；与要求的结果直接冲突时说明并澄清。
- 明确只完成一个表单并交付链接时，`explicitScope.pages=[]`，仅保留对应 forms/delivery，Plan 按此资源范围执行。
- 中断恢复可保存 `confirmed=false` 草稿；收到关键问题的实际回答或明确委托后，按完成条件更新状态。

## 规划阶段补齐

由 `yida-app` 按 [规划准备](../../yida-app/workflow/step-2-design.md#规划准备) 补齐页面场景、导航和主题，AI 新增内容记录来源并遵守 explicitScope。

Plan 在 `design-plan init` 前必须补齐合法的导航结构（见下节）及 `visualSelection.themeId`。视觉沿用 `visualSelection` 的 `themeId/visualDirection/colorStrategy/navigationStyle.structure`，AI 补齐颜色等细节时只在对应新增字段标记 `ai_default`，保留已选 themeId 及用户选择来源；不能重置整个 visualSelection。仅无任何已选风格时才由选型流程确定主题。`navigationStyle.tone` 不在 brief 中推导，由 CLI 从所选主题模板的 `navTheme` 派生；Fast 共用同一规则。主题 ID 尚未确定时，通过 `openyida design-plan catalog --json` 查询合法主题及页面模式，复用本轮查询结果。

先按[已选风格只确认一次](../../yida-design/references/theme-selection.md#已选风格只确认一次)检查原始需求、最新补充、视觉参考和已有选择。保留用户的风格原话与参考 URL 或图片标识 到 `visualSelection.visualDirection.description`；自然语言意向用 `user_explicit`，实际提取的参考视觉事实用 `material_extracted`。没有 themeId 或色值不代表需要用户重新选择；由 AI 映射合法主题，无合适模板时用 `free-creative`。

用户显式要求“预览效果辅助风格选择”时，先匹配 catalog 中的模板原图，以对话内 HTML 卡片与 `ask_human` 同轮展示；该请求优先于 Fast 内部选型，不能只返回链接或替用户选定。仅查看效果不重新提问。

已有风格意向直接推演；视觉参考网站或设计图按[视觉 DNA 提取](../../yida-design/references/reference-visual-dna.md)实际读取后生成设计与 CSS。仅没有风格意向、视觉参考或可复用选择时，按[设计方向比较](../../yida-design/references/theme-selection.md#设计方向比较)生成三套方向；Fast 内部选择，Plan 未获 AI 决策委托时按[宿主展示规则](../../yida-design/references/theme-selection.md#选择时展示名称与效果图)获得选择。AI 建议记录具体依据，不伪造用户选项回答。

`visualSelection.colorStrategy` 使用对象：`primaryColor` 填本项目选定的 6 位 HEX 色值，`primaryColorName` 填对应色名，`usage` 写配色依据及背景、主操作和强调色的关系。只有文字配色要求时也可先保存字符串；CLI 将原文放入 `usage`，并提示补齐 `primaryColor`。

只有访问前台且提交后需要处理时，在 `entryRecommendation.reason` 和业务流程中记录承接方式，未明确的内容保留在 `openQuestions`；无需新增字段。PRD 将 userTasks 与入口建议转为页面的访问路径、任务和权限；Plan 的 business.json 使用现有 facts 契约，视觉设计共用入口和导航记录。

## 前后台导航交接

入口通过 sceneKey 关联页面，同一场景的多个业务视图共用一个页面资源。需求阶段保存建议，规划准备填写：

- 根级 `navigation`：应用工作区导航，包含 `type/source/reason`；type 为 `platform-l-shape/platform-top/platform-side/custom`，custom 另含 `variant: side/top/mixed/dock`。
- `pageScenes[].pageSpecHandoff.entryMode`：平台工作区为 `platform-shell`，独立入口为 `standalone`。
- 独立入口的 `pageScenes[].pageSpecHandoff.navigation` 仅含菜单字段：`{type:"custom",variant:"top",reason:"员工只需报修与查询"}`，variant 支持 top/side/mixed/dock；无菜单时为 `{type:"none",reason:"单步办理"}`；省略时沿用既有页面契约。

管理端采用自定义页面也默认使用 `platform-shell`；其 menu 描述平台任务，不直接渲染为页面导航。只读交接中的 `navigationPolicy` 由 CLI 派生，不写回 brief 或 pageSpecHandoff。导航按[导航交付与确认](../../yida-design/references/navigation-decision.md#导航交付与确认)随业务方案说明。

例如：报修前台为 standalone + custom，维修后台为根级 platform-side。Plan 初始化保留 pageSpecHandoff，PRD、design 和计划分别展示各入口方案。导航执行和验证按 [导航壳配置](../../yida-nav-shell/SKILL.md#必做配置) 完成；页面访问范围和数据权限按用户要求独立配置。

规划阶段按 [访问态入口契约](../../yida-app/references/entry-navigation.md) 补齐 entryRecommendation.entries 的 role、menu、defaultMenuKey 和权限依赖。Plan 初始化保留建议并要求业务片段补齐；Fast 在当前任务中按同一结构交接。入口为 `presentationHint: "workbench"` 时，先在 `pageScenes` 登记对应自定义页（`scene: "workbench"`），然后用同一个 `sceneKey` 关联，`defaultMenuKey` 指向工作台菜单。

## 保存校验

检查 JSON 与集合类型、稳定 key、功能/任务引用、来源标记及用户约束。`intake.confirmed` 按 [需求完成条件](../workflow/prepare-brief.md#3-依据有效功能推导入口) 设置；计划批准由计划版本状态记录。

需求未变化时直接复用，后续仅更新实际变化涉及的字段。
