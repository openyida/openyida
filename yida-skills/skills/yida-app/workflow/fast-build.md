# Fast 立即搭建

先按 `yida-app` 确认需求与模式，再进入本流程。能推导 MVP 不代表用户已确认范围或选择 Fast；已有回答或明确委托直接复用。

Fast 在应用名称、业务范围及创建授权明确后，立即创建或复用应用。没有创建前的 Plan、完整业务 JSON、build-context、PRD、design.md、page-spec 或统一物化门槛。主题、页面和业务资源按自己的依赖推进。已有明确需求直接复用，只有实际阻塞业务的缺项才澄清。

基于老应用迁移、复刻、提取、拆分、合并或整体升级时，先读取 [基于已有应用](existing-app.md)，沿用已确认的来源、目标、归属和变更范围再实施。Fast 不省略未决业务取舍，也不强制新增 Plan 或文件；保留现有界面时沿用已确认主题与布局，复制或拆分不执行下方默认示例数据及临时审批流程。

按 [模式路由](../../yida-design/references/design-mode.md) 确认本次进入 Fast，按 [主题选择](../../yida-design/references/theme-selection.md) 确定本项目的风格和主色。

本文件是 Fast 唯一默认 workflow 入口；其他模式沿用原流程。加载根技能和 `yida-app` 后，按操作加载子技能，不默认展开九阶段文件、`parallel-work.md` 或 `fast-context.md`。子技能明确要求的安全、实现和验收材料仍需读取；复用已读内容和回执，只补读缺项、冲突或变化。旧文档续做确需映射时再读 `fast-context.md`。

## 1. 创建或复用应用

先按本轮真实资源上下文判断复用还是新建，不重复执行能力和登录探测。本次要新建完整应用且尚无本任务已创建或预创建的 app 时，加载 `yida-create-app` 并单独调用：

```bash
openyida create-app --name "应用名称" --desc "本轮业务范围" --json
```

完整保留原始回执和退出状态，不在创建命令前后拼接 date、管道、head/tail 或 JSON 筛选；计时另起只读命令，复用真实工具时间。记录真实 appType 与返回入口。复用已有应用时不调用创建。授权、当前组织和既有资源边界仍由原技能与 CLI 保护。未知写入先回读，不重复创建。

创建权限不足时按 [创建权限处理](../../yida-create-app/SKILL.md#创建权限不足时的处理) 给出当前组织的申请表并暂停。

## 2. 同时准备主题与独立页面

普通应用新建或修改自定义展示页时，取得 appType 后先加载 `yida-code-workspace`，执行 `openyida code-workspace capabilities APP_ID --json`，再决定源码结构。即使只做一个页面也要检查。返回 `enabled: true` 时，新页面默认使用多文件工作区，已有 V2 绑定继续使用工作区。仅明确返回 `CODE_WORKSPACE_DISABLED` 且无 V2 绑定时，新页面才走单文件。检查失败先处理原错误，已有 V2 页面禁止降级。使用平台导航时，按实际访问页面绑定独立入口；自绘导航的多个视图可共用一个入口。页面数量不决定源码文件数。

需求包含多语言时，加载 `yida-i18n`，依据已创建应用的真实权益与语言配置决定可启用范围。当前 Agent 可直接准备译文，表单使用国际化对象，自定义代码使用集中式文案字典和宿主语言回退；不把原文复制到其他语言后当作翻译完成，不因使用本地翻译而绕过平台额外语种权益。

按[入口交接](../../yida-requirement-analysis/references/handoff.md)核对入口场景和默认页；业务工作台列入待建页面，绑定实际业务资源，交付时打开默认入口验收。

**必须生成并应用 `app_theme.css`**，明确禁止 theme-file 的范围除外。生成前完成本轮选型：

1. 按[共享主题选择](../../yida-design/references/theme-selection.md)复用当前任务的已选风格，或按用户的风格、品牌与参考直接推演；均无时，在内部比较三套方向后选定。Fast 没有固定推荐主题或主色，命令示例和其他应用的选择不作为本轮依据。默认不增加风格问答；用户明确要求预览选型时按其请求执行。
2. 需要主题目录时一次执行 `openyida design-plan catalog --compact --json`，直接读取完整 JSON 的 `themes` 与 `creativeOption`，按 `styleSummary` 和 `supportedNavigationLayouts` 选择并复用结果。选型无需截断输出、内联解析或将目录重定向到文件。命名主题选定后，用文件读取工具读取该项 `templatePath` 的完整主题及 `cssTemplatePath` 的配对 CSS，核对真实表面、文字、强调色和导航明暗，再确定主色；不按主题名称猜测冷暖或材质。目录与模板读取不代表采用 Plan，不运行 init/materialize/preview。
3. 在当前任务上下文保留选定主题、主色、选择来源和一句业务理由，沿用共享规则的 `visualDirection.description` 与 `colorStrategy.usage` 说明配色关系。直接用于下面的参数和页面实现，无需新增 JSON、设计文档或确认门槛。

换主色时按[跨端主色准备](../../yida-design/references/application-theme-consistency.md#跨端品牌主色)一起处理 PC 与移动端输入。移动端默认引用 `--color-brand1-6`；模板已有引用直接复用，需要补齐时通过 `--tokens-file` 的 `tokens.--color-brand-3` 写入 `var(--color-brand1-6)`。有明确独立用途时保留覆盖并简短说明，不因两端不同色暂停搭建或增加确认。

```bash
openyida sample yida-app fast-theme --style-id <本轮选定themeId> --output <绝对路径>/app_theme.css --json
```

命令中的占位参数须替换为本轮已确定的实际值。固定配色模板默认沿用原主色；已有明确项目主色时添加 `--primary-color '<本轮确定的主色>'`。含 `{{PRIMARY_COLOR}}` 的模板和自由创意主题需要项目主色，也可通过主题输入的 `tokens.--color-brand1-6` 提供。不要为了执行 Fast 命令给已选固定配色主题另选颜色。

命名主题自动读取配对模板及导航明暗，补齐品牌变量，并按上传预检及文字对比度校验，不验证业务资源、页面、章节或锚点。`--primary-color` 覆盖 PC 主色；移动主色等角色按模板显式 `var()` 引用联动，项目明确覆盖的 token 优先。模板中固定的背景、材质、控件和其他色阶不会自动整体重配；按[配色协调规则](../../yida-design/references/theme-selection.md#主色与模板表面的协调)判断是否需要 token 覆盖。返回 `outputs.theme`、`theme.themeColor/navTheme`、`applicationTheme`，不生成任何方案文件。`--check` 只检查本次主题，不写文件；相同产物复用，不同内容保护已有文件，实质改版使用新输出路径。

命名主题如需覆盖主题变量，可用 `--tokens-file` 传入含 `tokens` 对象的主题 JSON。有明确自由创意需求时使用 `free-creative`，在同一输入中提供 `creativeDirection`，并传 `--nav-theme light|dark`。app-pop 沿用明确风格/展示任务依据，不因 Fast 自动选择。主题 token 与 CSS 消费、旧主题全局作用域确认等规则仍适用。主题失败只暂缓主题应用，主流程继续已授权且独立的资源/页面工作。

需要输入结构时读取一次 `openyida sample yida-app fast-theme --help --json`，其中包含命名主题覆盖与自由创意的完整 schema。自由创意可先用 `openyida sample yida-app fast-theme-input --output <主题输入.json> --json` 导出待填写骨架；按业务完成全部 token 值和五项 `creativeDirection`，不能将空骨架直接用于生成。token 名使用完整 CSS 变量名。CLI 一次返回独立输入问题及 `repair.inputHash/errorHash`，按 `details.issues` 合并修正，避免原样重试。

appType 和 CSS 各自就绪后，按 `yida-create-app` 的 `update-app` 示例，将 `outputs.theme` 返回的真实 CSS 文件绝对路径传给 `--theme-file`，上传主题并设置布局/导航。需要修正时更新主题输入并生成到新文件路径，再上传新回执中的文件；不使用 `/dev/stdin`、进程替换或 heredoc 充当主题文件。调用时省略 `--json`，直接从默认回执核对主题和导航。将 applicationTheme 存入逐步积累的 build-manifest。页面直接编写 Canvas 源码并消费共享变量，不补造设计文件或 page-spec。

范围内包含数字大屏时，先消费本轮应用实际落地的主题，默认与应用品牌色和明暗搭配。普通大屏用自定义页面消费主题变量；用户明确选择原生 DataV 时加载 `yida-datav`，创建、复制或编辑前读取主题快照，再按组件版本调整画布、图表、地图、控件与浮层。浅色应用不照搬深色模板；保存值回读与应用工作台中的视觉检查分别留证，不以应用主题上传成功代替大屏适配完成。

## 3. 按操作执行必要业务校验

- 只有首页、案例展示/详情和联系我们的展示需求：直接实现页面、导航、联系方式与明确标注的示例内容，默认不创建案例表、留言表、后台或种子数据。用户明确要求提交保存、持续维护、数据库时才创建对应真实数据资源。
- 有数据库、角色隔离、审批或自动化要求：保留全部范围；创建/更新表单前核对当前表的字段契约，配置权限时核对真实成员和服务端数据范围，审批按真实流程执行。失败只阻塞依赖该资源的工作，独立页面继续。前端隐藏和角色文字不算权限落地。
- 本轮新建表单由 CLI 自动保存服务端默认数据视图并将实例标题置于最后一个数据列；核对创建回执 `defaultView.readbackVerified=true`。失败时用原表单 ID 恢复，见[新建表单的默认列顺序](../../yida-form-view/SKILL.md#新建表单的默认列顺序)。用户指定列配置时，创建后按用户要求保存并回读。
- 用户要求重命名原生视图或向表格操作列添加按钮时，表单和目标资源就绪后用 `use_skill("yida-form-view", "配置视图名称或操作列按钮")` 执行并回读。
- 普通表单执行 `data seed form --json`；流程示例按[流程 seed 编排](../../yida-data-management/references/process-seed-workflow.md)，用 `create-process --seed-template` 发布本人审批临时流程，seed 核验后编辑并发布最终流程。先被关联表、后依赖表，按 recordIndex 复用已核验 ID，按需业务抽查；字段与恢复规则见[数据技能](../../yida-data-management/SKILL.md#一次写入普通表单示例记录)。
- 并行按下节依赖与调度规则执行，沿用 batch、资源锁和失败回读保护。
- 缺图使用设计允许的明确状态，先发布已有授权的可用首版；素材独立运行，整次共享60秒、单请求15秒，不 sleep 重试。只有某页需要素材时写该页 asset draft（assets 和 assetStrategy），`asset resolve --input <绝对草稿路径> --manifest <绝对清单路径> --page-id <pageId>` 即可；无需 business context 或 design.md。来源与最终缺口按素材技能处理。
- 使用固定工作根及绝对文件路径，不在 cd 后重复拼接相对路径。校验错误先读完整 issues，按实际值和允许类型一次修正；本地无写入错误不触发安装目录或 CLI 源码搜索。相同输入不重复调用。fast-build --help 可查询旧上下文的字段契约，但 fast-build/fast-spec 仅为已有文件兼容工具，默认 Fast 不运行它们。

### 按依赖启动就绪任务

沿用 `task_execution`，分别核实任务并发、子 Agent 和后台能力。在内存维护任务依赖；任务就绪、无冲突且工具支持时，同批启动独立工作，继续其他就绪工作，只在消费该任务结果时等待；不新增计划文件或 JSON 门槛。

| 真实输入就绪 | 同时推进 | 汇合点 |
| --- | --- | --- |
| 名称、范围和授权明确 | 创建/复用应用、主题 CSS、字段定义与页面布局 | CSS 等选型；布局不等应用 ID |
| appType 就绪 | 调度资源、页面占位和主题上传；继续页面开发 | 遵守 CLI 串行边界与设置单写入者 |
| 某表/页依赖就绪 | 该表造数回读、报表绑定；该页编译发布；其他工作继续 | 样例统计等写入；每页等自身绑定；视觉验收等主题 |
| 全部资源/页面完成 | 导航排序、入口登记与最终验收 | 保留数据、权限与业务检查 |

- CLI 遵守 `task_concurrency`；已审计任务可用 `openyida batch <任务文件> --concurrency 3 --json`，依赖真实输出的任务放下一批。多个新表单用一次 `create-form batch`。不得用宿主并发绕过串行边界、受管范围或权限。发布加 `--no-open`，排序单独汇合。
- 可用子 Agent 承接独立主题、页面源码或验证；先核实工具、参数和类型，交接需求、Skill 路径、只读输入、真实 ID、独占输出和完成标准，不派发 PRD/设计文档。非阻塞派发后继续工作，消费结果时回收；同步委派仅在同批调用可并行时用于并发。
- 源码、主题文件、应用设置和同页发布各有唯一写入者。布局先行，绑定与发布使用真实 ID；共享输入只读复用。失败只阻塞其下游；未知写入先回读，收齐在途回执，不整批重跑。
- 工具只支持串行时，先业务/页面后素材，记录限制，不声称已并发。在原 build-manifest 记录依赖、方式、工具/句柄、起止和等待原因；真实重叠才算并行，总耗时按墙钟，业务验收继续保留。

## 4. 逐页发布与收尾

自定义页面就绪即检查、编译和发布，真实数据绑定、权限和主题未验证时保留缺口。默认沿用普通保存和发布流程，不自动创建草稿版本检查点、切换测试编辑态或开启测试环境。用户明确要求检查点、多版本或测试环境时，才加载 `yida-app-version` 核对目标和操作范围；会话 ID、宿主环境变量及搭建授权不代表多版本或测试环境授权。当前受管执行策略禁止版本命令时不以 shell 绕过。统一核对导航与实际入口。完整应用的可见平台菜单按 [收尾分组](../../yida-nav-group/SKILL.md#完整应用收尾分组) 检查，超过 8 个一级业务页面时先分组并回读，再交付。build-manifest 只随真实执行增补资源 ID、字段映射、主题回执、素材任务和验收证据，不写预设完整方案，不作为创建门槛。

按 [build-manifest 约定](step-9-output-finish.md#build-manifest-约定) 记录本轮应交付的资源和导航显隐，再执行回读检查。

```bash
openyida check-prd-completeness --manifest-only --build-manifest <绝对路径>/build-manifest.json --app-type <真实appType> --json
```

交付前打开实际入口，验证导航、角色和业务操作。

分别记录需求路由、应用创建、主题、页面源码、编译发布、业务验收和素材的真实开始/结束时间，总耗时按墙钟计算，不累加并发区间。少量简单页面以五分钟为优化目标，实际以端到端记录为准；复杂数据、角色或审批按真实范围记录，不以本地 CLI 耗时宣称整次达标。
