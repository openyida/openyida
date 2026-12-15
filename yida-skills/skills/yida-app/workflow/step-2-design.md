# Step 2：需求分析与设计

基于旧应用迁移、复刻、拆分或整体升级时，先按 [基于已有应用](existing-app.md) 沿用源业务并确认资源归属、界面方案、数据和必要适配。额外流程检查只授权提出建议，采纳的具体业务改进另行确认。范围已明确后再进入下方对应模式，不把旧应用当空白需求重新推导一套业务。

**已明确 Fast 且需求足以实施时**：直接按 [立即搭建](fast-build.md) 进入 Step 3 创建/复用应用，独立准备主题和页面；不执行本页 Plan 规划字段、brief 文件、JSON、PRD 或设计文档门槛。仅需求确有阻塞缺项时使用下方需求澄清，已确认事实直接复用。


本阶段对应的用户待办：

- 需求识别与分析
- 设计功能和页面
- 确认搭建方案（仅 Plan）

## 2.0 先分析并确认需求

调用 `yida-requirement-analysis`，按 [首轮需求分析](../../yida-requirement-analysis/workflow/prepare-brief.md) 读取必需来源，尽早确认核心功能和关键用法。该技能统一负责提问、答案合并和需求记录；完成后进入规划准备。

取得 `intake.confirmed=true` 的需求记录（Fast 可沿用原始需求与实际回答，无文件要求）后进入规划准备；确认依据符合[需求分析与续做规则](../../yida-requirement-analysis/workflow/prepare-brief.md#适用阶段与续做)且范围未变化时直接复用。

### 规划准备

澄清结束后，完成以下准备；字段格式按 [交接契约](../../yida-requirement-analysis/references/handoff.md#规划阶段补齐) 写回同一份 brief：

1. 按 Step 1 核验确实需要的资源上下文，保留用户显式目标；仅整理需求或编写方案时不要求登录，不执行资源写操作。
2. 按 [模式路由](../../yida-design/references/design-mode.md) 确定执行方式，沿用用户最后一次明确选择。
3. AI 根据有效功能、`userTasks` 与 `entryRecommendation`，按 [导航决策](../../yida-design/references/navigation-decision.md) 规划各入口的页面和菜单，补齐稳定 `pageScenes` 与主题映射。新增建议标记来源，范围遵守 explicitScope。

待办中心默认复用原生能力。只有用户明确要求用自定义页面开发，或对该建议通过 ask_human 明确同意后，才规划自定义待办中心或审批任务区块并交接 `yida-task-center`。问题说明采用自定义页面、沿用应用风格、办理打开原生审批页，提供“采用自定义页面 / 保留原生待办中心”选择。未回答、拒绝或含糊答复时不创建该自定义页；Fast、通用搭建确认、已有 Canvas 和“你决定”不能代替这项选择。记录真实选择与应用范围供装配使用；受管本地 Run 按总入口使用 `agent ask-human`，其余使用宿主 ask_human。

进入视觉阶段前，先按[已选风格只确认一次](../../yida-design/references/theme-selection.md#已选风格只确认一次)复用用户已选结果；补充设计细节不重新选型。

Fast / Plan 先按[已选风格只确认一次](../../yida-design/references/theme-selection.md#已选风格只确认一次)检查用户原始需求、最新补充与视觉参考：已有风格意向就直接推演，参考网站或设计图按[视觉 DNA 提取](../../yida-design/references/reference-visual-dna.md)读取后设计，不再询问主题风格。记录选型结果与来源，Fast 在当前任务中交接，Plan 写回 brief。按已确认的视觉意图补齐 themeId、主色和需要的变量。仅没有风格意向、视觉参考或可复用选择时，按[设计方向比较](../../yida-design/references/theme-selection.md#设计方向比较)生成三套方向：Fast 内部选定；Plan 未获 AI 决策委托时按[宿主展示规则](../../yida-design/references/theme-selection.md#选择时展示名称与效果图)收集选择，用户明确要求时才展示预览。

进入 2.1 前校验规划字段完整性和 `intake.designMode`。页面、导航、主题等建议随整体搭建方案展示。

执行规划前读取 `constraints.prohibitedActions`。PRD 与 design 必须把禁止项写成实现门禁：`theme-file` 禁止时沿用现有平台主题且不安排主题文件任务；`page-source` 禁止时只允许只读核查与非源码配置；`publish` 禁止时把发布明确标记为跳过。不得为了满足默认九步流程静默删除这些约束。

按 [访问态入口契约](../references/entry-navigation.md) 为每个入口补齐角色、默认任务、菜单、资源/视图/操作权限。Fast 在当前任务中交接，Plan 写入 `execution.entryRecommendation`；管理端按 [首页按任务选择](../../yida-requirement-analysis/references/experience-groups.md#首页按任务选择) 确定默认任务；需要汇集办事入口时设计业务工作台，无汇总价值时直接进入业务页。

前台和后台都按 [首页与菜单顺序](../references/entry-navigation.md#每个入口都确定首页与菜单顺序) 确定默认页面、菜单及分组顺序、打开后的首屏任务。顺序写入各入口 `menu`，默认页写入 `defaultMenuKey`；不沿用资源创建顺序，不把前台首页自动放进后台，也不将自定义导航视为无需排序。

## 2.1 按已确认方式推进

按 [模式路由](../../yida-design/references/design-mode.md) 读取本次选择：

- Fast：按 [Fast 直接搭建](fast-build.md) 名称、范围和授权明确后立即进入 Step 3 创建/复用应用，主题和页面独立推进；无需完整 JSON、build-context 或方案校验。不执行下方 2.2–2.3 的长文档生成与关联检查；保留已要求的数据和权限。
- Plan：执行 [Plan 编排](plan/workflow.md)，用户确认当前方案后，按返回的 `assetTasks` 启动素材任务，同时进入 Step 3 创建应用。

Plan 分支从已加载 `yida-app` 的 Available Files 读取精确路径 `workflow/plan/workflow.md`；不要把当前文件名当目录拼成 `workflow/step-2-design/plan/workflow.md`，也不要用 Glob 猜路径。

用户显式要求“预览效果辅助风格选择”时，先匹配 catalog 中的模板原图，以对话内 HTML 卡片与 `ask_human` 同轮展示；该请求优先于 Fast 内部选型，不能只返回链接或替用户选定。仅查看效果不重新提问。

共享需求只整理一次。创建出的资源 ID 写入执行上下文；用户需求或范围实质变化时再更新需求与相关规划。需求文件与实施文档供内部执行，Plan 的 HTML 用于用户查看和确认方案。

## 2.2 文档流程：同时生成 PRD 和视觉设计

本节至文档产出清单仅用于 Plan 的派生文档与已有文档任务；Fast 输入、主题和素材按 [Fast 直接搭建](fast-build.md)，不补造 Markdown。

需求确认完成后，按 [并行执行](parallel-work.md) 同时启动：

| 内容 | 负责技能 | 输出 | 完成条件 |
| --- | --- | --- | --- |
| Product PRD | `yida-prd` | `prd/<项目名>/prd.md` | 资源蓝图、资源创建顺序、页面实现交付顺序、导航顺序、页面 handoff 和验收标准完整 |
| Visual Design | `yida-design` | `prd/<项目名>/design.md` | 导航、应用框架、表单、详情与自定义页面共用完整主题 token；布局、材质、形状、密度、组件、状态、响应式和页面场景引用完整 |

两个技能读取同一份已确认需求，业务规划与基础视觉同时准备；页面任务、区块和 sceneKey 确定后补齐逐页视觉绑定。各自维护职责内的文件。某一份生成失败时只重跑对应技能，不覆盖已经完成的另一份。

## 2.3 校验两份结果

`yida-app` 必须等待两个文件都生成完成，再执行 `openyida check-design prd/<项目名>/design.md --prd prd/<项目名>/prd.md --json`。Plan 物化内部调用同一校验。检查：

- 两个文件路径存在且非空；
- PRD 每个 display 页面的 `designFile` 指向当前 `design.md`；
- PRD 的 `designRefs` 在 `design.md` 中可定位；
- 页面场景、主题摘要和 `explicitScope` 没有冲突；
- 冲突时业务范围交给 `yida-prd` 修正，视觉规则交给 `yida-design` 修正，不由 `yida-app` 猜测覆盖。

校验未通过时 Step 2 未完成，不得进入资源创建。校验通过后，后续页面实现以 `prd.md` 和 `design.md` 为准；`page-spec.json` 只用于把要求传给页面实现阶段。

## 2.4 条件式素材分支

`design.md.assetStrategy` 按页面分级：

- 商品目录、品牌、营销和媒体展示页通常为 `required`；
- 门户、工作台、档案、知识库和引导页有图片槽位时为 `beneficial`；
- 表单、审批、台账、设置和库存流水默认 `none`。

文档设计就绪后按 [素材调度](parallel-work.md#素材与页面同时推进) 派发 `yida-image-assets` 后台任务，记录任务编号后主流程继续创建应用、表单和页面，有图页面先做布局、数据绑定和交互。Plan 在方案确认后启动同一流程。各页及同页各图片位置并发搜索，每个位置一张、最多两轮。每页草稿就绪即执行 `asset resolve --design design.md --page-id <pageId>`；允许外链的图片直接交付，上传时追加 `--app-type <真实appType>`，写入独立清单；页面按自身状态接图并验收。

装修官网等展示型需求先完成首页、案例筛选/详情、联系页和移动端布局，不让图片成为实现或首版预览的前置依赖。整次素材采集默认共用60秒，沿用同一个截止时间；搜索失败立即切换来源，素材到位只更新图片绑定。用户未提供真实案例时，示例内容必须明确标注，不伪装成客户真实项目。

## 主题文件实现指令

在设计中同时确定导航、应用框架、表单、详情与自定义页面的整体风格。命名模板提供完整导航 token 与派生的导航明暗，自由创意明确填写；布局沿用业务规划。未禁止 `theme-file` 时，Plan 使用 CLI 返回的 `outputs.theme`，已有文档任务按 [主题文件生成与更新](../../yida-design/workflow/output-design.md#cli-token-契约fast--plan-共用) 准备主题 CSS；用户确认计划或主题后即可启动 CSS 生成，不等待表单或页面开发。Plan 已生成当前版本的 CSS 时直接复用。拿到真实 appType 后，先按 [旧主题注入与停用规则](../../yida-design/references/application-style-library.md#旧主题应用的样式作用域与确认) 核验能力与注入授权，符合条件后在应用级配置同一份主题文件，与表单创建和页面开发并行；页面组件按已确认契约消费主题 token。若 `theme-file` 被禁止，跳过生成、复制、修改和上传，沿用现有平台主题并在交付中说明未更改主题。详见 [主题与业务资源的依赖](parallel-work.md#主题与业务资源的依赖)。

## 产出

进入 Step 3 前，必须确认：

- `prd.md` 和 `design.md` 路径存在；
- 若选择 Plan Design，`meta.planState` 已确认当前最新搭建计划版本；
- PRD 写明资源创建顺序、页面实现交付顺序、导航顺序或明确兜底策略；
- PRD 写明业务表单、流程表单、主页面和可选报表/大屏/权限等资源蓝图；
- `design.md` 能直接指导后续页面实现，不需要页面技能再反推视觉方向。

## 下一步

→ [Step 3：创建或复用应用](step-3-create-or-reuse-app.md)


分前后台时，把 [前台返回业务后台](../references/entry-navigation.md#前台返回业务后台设计建议) 作为默认设计考虑：在现有页面操作说明中交接入口位置、可见身份和管理端目标。已有等效入口直接复用；单前台不额外创建后台。该建议不增加必填字段或确认轮次，不作为发布门禁。
