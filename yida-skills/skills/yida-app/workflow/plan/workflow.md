# Plan：生成方案并确认

由 `yida-app` 在需求确认完成且选择 Plan 后进入。需求与选择明确后并行准备业务和视觉事实，统一生成产物；确认当前方案后进入资源创建。

已有方案需要修改时，直接执行 [局部调整](step-4-deliver.md#4-处理调整)，不重走下面的首版流程。

## 中断恢复与文件缺失

已有方案的继续、调整或确认，先沿用原 `build-plan.json`，通过 patch/materialize 延续其 revision；`init` 仅用于新方案，不能把原文件读取失败当作首次规划。

原文件不存在时，先使用当前运行环境提供的工作区恢复或用户可访问的原方案附件，确认内容和 revision 后继续。不要读取 runtime-internal 路径，不要靠改目录名、反复 init 或手填 revision 伪造恢复成功。

确实无法恢复原方案时，告知用户“原方案文件无法恢复，需要根据已确认需求重建”，请求确认后才能新建；保留已确认需求，不从头重复需求采集。重建产生独立方案，明确标为“重建方案（第 1 版）”，用新的最终确认调用展示，原确认不再适用于新文件。只有用户确认本次重建方案后才能实施；不能将旧确认或旧附件视为新方案已获确认。

## 当前待办名称

- 规划功能、页面和配色：设计功能和页面
- 生成方案并等待用户确认：确认搭建方案
- 方案确认后：读取同一 revision 的 `execution.explicitScope`，为其中非空的资源集合生成对应实施步骤，最后增加“检查范围并交付”
- `allowInferredResources=true` 的完整应用：按 `yida-app` 完整应用模版生成后续步骤
- `allowInferredResources=false` 的闭合范围：后续步骤总集等于确认方案中的资源步骤与交付步骤；每完成并回读一个资源，就从内部剩余集合中移除，用户待办保留并标记完成

沿用已有待办，不把下面的内部执行顺序另建成一份任务列表。

## 执行顺序

任务含首页风格引用时，先按[首页已选风格引用](../../../yida-design/SKILL.md#首页已选风格引用)准备并实际读取文件，跳过下面第 2 步的候选选型。将所选 ID、摘要、引用文件和回执路径保留在任务上下文。引用 ID 不作为 catalog ID 传入 `init`：采用 `free-creative` 作为方案生成载体，将实际 design.md、CSS 和可选布局中的颜色、材质、排版、导航、组件与状态转为 `visualSelection` 和 `visual.json` 中的 tokens、creativeDirection、pageApplications。这里的自由创意只提供生成结构，视觉来源仍是首页选择。按生成的设计和 CSS 逐项核对原文件中的视觉特征，修正视觉事实后再物化和展示方案；不能因使用此载体而换成默认视觉或重复询问风格。后续调整和恢复继续复用这些事实与原始回执。

含待办中心时先核对实现方式：未明确选择自定义页面就保留原生能力；Agent 推荐自定义实现须先 ask_human，明确同意后才纳入该页及后续 `yida-task-center` 交接。普通方案确认和 Fast/Plan 选择不能代替此项选择；用户已显式要求或已明确确认同一范围时复用，不重复询问。

1. 直接复用已确认的 `requirement-brief.json`；若尚未完成 Step 2 的规划准备，先按 [交接契约](../../../yida-requirement-analysis/references/handoff.md#规划阶段补齐) 补齐页面承载、导航与主题，AI 建议保留来源，不重新询问业务或导航；本文件已经包含规划入口，不再额外读取 `step-1-understand.md` 或 `step-2-confirm.md`。
2. 先按[已选风格只确认一次](../../../yida-design/references/theme-selection.md#已选风格只确认一次)识别用户风格意向并复用已有选择。用户已说明风格时直接推演；给出视觉参考网站或设计图时按[视觉 DNA 提取](../../../yida-design/references/reference-visual-dna.md)实际读取并设计，不再提风格选择题。仅没有风格意向、视觉参考或可复用选择且未委托 AI 决定时，执行 [Plan 视觉分支](../../../yida-design/sub_skill/yida-design-plan/SKILL.md)，按共用规则准备三套候选，再按[宿主展示规则](../../../yida-design/references/theme-selection.md#选择时展示名称与效果图)提问。按[交互顺序](../../../yida-design/references/theme-selection.md#交互顺序)与当前必要问答合并。已有意向或已获得选择后，AI 补齐主题映射并初始化；完整设计和 Token 不作为再次选型的前提。
3. 主题映射未确定时，执行一次 `openyida design-plan catalog --json`，从返回的 `themes` 或 `creativeOption` 确定 themeId，并复用 `pagePatterns`。已有合法主题 ID 时直接初始化。初始化计划草稿，CLI 返回编写契约与当前主题的精简上下文：

   ```bash
   openyida design-plan init .cache/openyida/<项目名>/requirement-brief.json --theme-id <已选主题> --json
   ```
   `requirement-brief.json` 必须复用 `yida-requirement-analysis` 的输出结构：`projectName` 位于 JSON 根级，`businessGoals` 等集合字段保持数组。命令第一次就传入 `visualSelection.themeId` 对应的 `--theme-id` 值。

   初始化失败时，按 `expectedPath` 修正 `requirement-brief.json`，再按[本地校验修复](../../../../references/source-repair.md)重试。初始化和后续物化使用同一停止规则；不要更换项目名规避错误。初始化成功后进入下一步，不重复 init。

4. **确定待补字段。** 按 init 返回的 `parallelTasks`、`dependsOn` 和 `authoring.pendingFields` 安排工作。待填项带文件、路径、错误码，以及适用的类型、枚举或示例；一次处理同批可独立修复的问题。保留两个片段中的 `base` 与已有事实；业务页面确定后再补视觉内容。仅在用户明确要求原生门户或明确排除用自定义页面做门户时，将原生门户加入完整的 `facts.execution.resourceBlueprint`（`type: "native-portal"`）。入口用 `targetType: "page"` 指向门户资源，无需 `sceneKey`；Canvas 页面才写入 `customPageDetails`。
5. **补齐业务事实。** init 已预填 `business.json`；读取该文件及 `context` 中的类型示例，在 facts 中补齐 overview、dataModels、businessFlows、pages 和可选 execution。一次补齐所有普通表单的 sampleDataPlan（窄范围不造数时写 skipReason）及所有自定义页面的 permissionSummary。
6. **补齐视觉事实。** 在 `visual.json` 的 facts.visualStyle 中落实用户风格意向或已提取的参考视觉 DNA，填写具体 Token；自由创意补齐 creativeDirection 和导航明暗。补齐自定义页的焦点、布局、主操作、响应式和验收。仅在存在品牌稿、参考图、页面级特殊风格或用户明确要求精修时，执行 `optionalTasks.visual-refinement`。纯原生资源没有这些待补项时沿用 init 的视觉内容。
7. **标记片段就绪。** 复核两个片段覆盖已确认需求且必填内容齐全，将已完成片段设为 `ready=true`。两个片段均已就绪后进入生成步骤。

初始化已补齐字段的缺省结构、可确定的菜单名称和页面内 viewKey，并将已选主色归一为六位 HEX。显式值保留；权限范围、入口用途和多任务入口的默认选择仍按实际业务填写。缺省 contentLayers 由完整 blocks 派生，无需重复抄写；assetStrategy.pages 始终使用数组，图片需求按已确认页面补齐。context 中的项目字段与入口示例只说明格式，不复制为业务事实。

需要集中预检时，执行 init 返回的 `materialize.checkCommand`。已有 `--check` 会聚合字段、菜单、素材结构和字面主色不一致等独立问题，返回 `details.issues`，不写方案产物，也不返回确认附件。按每项路径修正源文件后正式生成；变量引用、复杂资源关系和后续渲染仍执行原有完整校验。预检不计入首版正式生成次数。
8. **生成首版产物。** 直接执行 init 返回的 `materialize.command`。成功后进入展示步骤；`maxSuccessfulCalls: 1` 表示首版成功后不重复物化。失败按 `repairPolicy` 修复，不能重复提交未修改的输入，具体停止条件见[本地校验修复](../../../../references/source-repair.md)。标准首版不先试 `--from-preview`、`preview`、`--check` 或无参数 materialize。
9. **实际提问并等待。** 按返回的 `confirmationPolicy` 和 [Plan 交付](step-4-deliver.md) 使用宿主实际问答工具；千问办公客户端展示不可变方案后调用 `confirmationAdapters.AskUserQuestion.input`，由 Agent 记录快照、版本与真实问答的关联，工具无需 attachments/revision 参数。支持附件与版本的工具使用 `confirmation`；仅已核实的 managed Local 用 `agent ask-human` 封装。生成成功不代表用户同意。只有当前交互与 revision、快照内容匹配的 `confirm_build` 才能返回 yida-app 继续 CLI 搭建；queued/pending 时等待，无工具或失败时保留待确认，不能用普通对话、文件链接或状态标记代替。已有同版有效确认直接复用。不转浏览器找入口，不另建网页搭建任务。

超大需求需要展示中间进展或用户明确要求边生成边查看时，使用[按模块更新方案](../incremental-preview.md)。普通首版按上述步骤完成，不逐模块预览和重复渲染。

明确范围的方案以 `explicitScope` 作为完整执行清单。确认后的每个写操作都对应清单中的一个资源或交付项；清单资源全部回读且真实链接完成交付时，本轮达到完成态。

初次编写只读 CLI 返回的紧凑契约、当前主题上下文及共享需求；模板全文由 CLI 读取。具体组件定制、暗色浮层或复杂页面需要额外规则时，再读取对应章节。

并行调度与耗时记录见 [并行执行](../parallel-work.md)。

## 产物与交接

全部产物位于 `prd/<项目名>/`：

```text
build-plan.json（业务和视觉的源事实）
  ├─ prd.md（业务与搭建执行契约）
  ├─ design.md（视觉契约）
  ├─ build-plan.html（供用户查看和确认）
  └─ app-theme.css（应用主题）
```

草稿按已确定的模块更新，最终校验后统一保存三份文档和主题 CSS。后续业务或视觉调整按 [局部调整](step-4-deliver.md#4-处理调整) 更新并确认；素材进度同步沿用已有确认。

用户交互按 [可见表达契约](../../../yida-design/references/ask-human-interaction-contract.md) 执行。当前展示版本确认后，先按物化返回的 `assetTasks` 启动素材任务，再将 `prd.md`、`design.md` 和 `outputs.theme` 交给主流程 Step 3；搜索与创建应用同时推进。仅完整应用同步主题设置；`explicitScope.allowInferredResources=false` 时忽略主题和导航交接，只创建范围内资源并交付，不重复物化计划。

## 加载失败与内容修复

技能加载失败、限流或换模型后，先成功读取本工作流和当前步骤，再沿用已确认需求继续；未加载成功不得凭记忆生成 HTML 或确认参数。首次物化前只修 business.json/visual.json 对应 facts（菜单与执行规划在 business.facts.execution），不要直接修初始化主计划。字段错误按具体路径修正后重试。

如果已经改动主计划并出现 DESIGN_PLAN_STALE_PART，在原 materialize 命令增加 --rebase-parts。CLI 使用 init 保存的 .build-plan-base.json 做三方核对，保留已完成 facts；冲突按 details.conflicts 明确选择后重试。基线缺失或无法核实时告知阻塞并恢复可信文件，不手填 digest、不删除重建、不重新 init。方案确认后调整一律走 patch --materialize；确认前重复物化仍可用 --rebase-parts 与基线核对，但改动内容以当前 build-plan.json 为准。

本地校验失败统一按[本地校验修复](../../../../references/source-repair.md)处理：先修正并回读源文件，未变化不重跑，连续两次修复无进展时保留产物并报告阻塞。


### Windows 参数传递

修改方案中的数组、对象或包含双引号的文本时，先用文件写入工具保存 UTF-8 JSON 文件，再执行

`openyida design-plan patch prd/build-plan.json --set-file prd/changes.json --materialize --json`

changes.json 是字段路径到值的映射，例如 {"dataModels[0].fields":[{"name":"物品名称","type":"TextField","required":true}]}。
不要把整个 JSON 内联到 PowerShell 或 cmd 参数中；文件输入仍经过相同字段保护、方案校验和确认失效处理。
