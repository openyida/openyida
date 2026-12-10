# 路由补充说明

## 用途

主入口 `../SKILL.md` 保留任务分类表，详细选择规则集中在本文件。`../skills-index.json` 供工具搜索和校验技能。本文件说明如何选定一个主技能，以及哪些任务可直接使用 CLI。

## 主入口与机器索引

- `SKILL.md` 写人可读的执行步骤、任务分类表和共用边界。
- `skills-index.json` 写机器可读的 `route_groups`、技能 `category`、`tags`、`aliases`、信号和完成条件。
- 主入口不维护完整子技能清单；完整清单以 `skills-index.json` 为准。
- 主入口用业务名称展示分类；索引通过 `route_groups` 和技能的 `category` 记录对应分类。

## 路由方法

能读取索引的工具优先按 `skills-index.json` 自动匹配；不能读取索引时，按主入口分类表和本文件选择。

先应用技能的显式触发边界，再做信号匹配：`yida-data-card` 只处理用户显式指定的宜搭原生数据卡片及其已明确的后续操作。泛称卡片、指标卡、看板或播报不触发；索引命中关键词不能替代用户选择。

同名卡片按配置归属分流：独立 CARD 资源与页面里的 Canvas/React 展示组件分别处理。页面存在 CARD 引用时，改页面外层仍选页面/UI 技能；只有明确修改源卡片才选 `yida-data-card`。FORM 也可能是原生卡片的数据源，ID 前缀本身不构成选择依据。

工具能读取索引时，按以下顺序选择：

1. 用 `route_groups[].signals` 确定任务大类。
2. 在该分类中，根据 `description`、`tags`、`aliases` 和 `positive_signals` 比较候选技能；不选择与 `negative_signals` 冲突的候选。
3. 对照下方易混任务表，确认实际修改对象和用户授权，选定一个主技能。
4. 调用 `use_skill` 加载该技能；没有该工具时按技能的 `path` 读取文档。

`command_ids` 说明技能可能使用的 CLI，不能代替加载技能；`done_when` 用于判断任务是否完成。`category` 是分类标识，不是文档路径，格式为 `yida-skills/<简名>`。

## 无独立子技能的 CLI

| 意图 | 直接执行 |
| --- | --- |
| 流程表单 AI 审批提示 | `openyida ai-form-setting` |
| 文生文 / 识图通用 AI 能力 | `openyida ai` |
| 批量顺序执行 OpenYida 命令 | `openyida batch` |

## 易混任务怎么选

`yida-data-card` 只在用户显式指定宜搭原生数据卡片，或继续已明确的原生卡片上下文时触发。泛称数据卡片、指标卡、看板、投放、数据播报或发送到群不满足条件；不能在完整应用搭建中自行添加原生数据卡片。用户主动提供原生卡片链接并要求操作该资源属于明确指定；否定原生时按实际页面、图表或自动化意图路由。按本次实际修改对象判断，提及或引用原生卡片不等于请求修改该资源。

`yida-cool-card` 只在用户明确指定宜搭原生酷卡片（交互卡片、置顶卡片），或继续已明确的酷卡片任务时使用。它使用 `cardPageCode`/`cardTemplateId`，独立于 `yida-data-card` 的 `CARD-xxx` 和页面中的展示卡片。`dataCardDesigner.html?cardCode=CARD-...` 属于原生数据卡片；酷卡片管理入口为 `coolCardManage`。创建前核对认证环境；集团版（`alibaba`）直接告知“集团版不支持酷卡片搭建”并停止搭建流程。名称与链接冲突时说明实际资源并核对目标，不能互换接口。泛称卡片、图表或群通知不自动选择这两类原生资源。

`yida-solution-template` 和 `solution-template` CLI 仅供独立本地 Agent 处理用户明确要求的模板操作，或继续其已授权任务；云端、受管本地任务及未知环境不使用。云端已注入 `templateReference` 或 `.resources/template-reference.md` 时，保留原生模板 PRD 链路，在当前绑定应用内搭建。普通应用创建继续走 `yida-app`，不默认搜索、推荐或启用方案模板，也不以模板兜底失败。查询不代表同意启用；启用、拒绝后的重试及另建一份分别需要用户明确授权。具体触发与执行边界见 `yida-solution-template`。

`yida-digital-employee-approval` 用于钉钉数字员工接入已有宜搭审批、材料预审、补件、跨应用受理跟进与运行排障。新建完整数字员工审批应用仍先加载 `yida-app`，由它在业务规则和流程阶段加载该场景技能。普通个人待办、流程代理、群机器人、宜搭内置 AI 助理和虚拟人形象不触发；“数字人”含义不明时先确认产品与任务。

### 按实际修改对象选择

| 用户意图 | 选哪个 |
| --- | --- |
| 从零搭一个完整应用/系统 | `yida-app`；先分析需求并完成首次搭建确认，再规划与搭建 |
| 新建包含钉钉数字员工预审和工作台的完整应用 | `yida-app`；按阶段加载 `yida-digital-employee-approval`，不默认读取其他案例资源 |
| 数字员工接入已有宜搭流程、材料预审/补件、跨应用受理跟进或运行排障 | `yida-digital-employee-approval`；DWS 身份、连接与真实节点动作分别核验 |
| 独立本地 Agent 中明确要求查询、AI 搭或启用方案模板 | `yida-solution-template`；先查询并选定模板，定制提供云端 AI 入口，原样使用走启用摘要与直接启用 |
| 云端平台已注入模板参考 PRD | 保留原生模板任务，在当前绑定应用中继续搭建；不加载 `yida-solution-template` 或调用其 CLI |
| 已有 app 但没有任何页面，需要补成完整系统 | `yida-app`；属于首次搭建，同样先询问搭建方式，复用已有 `appType` 补齐资源 |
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
| 历史表单分组替换为分割线及权限迁移 | `yida-form-layout-upgrade`；先准备方案，确认替换及子字段权限变化后执行 |
| 启用/上线或停用/下线已有应用 | `yida-app-lifecycle`；只有用户明确要求时执行，`app-offline` 执行前需再次确认目标应用 |
| 创建自定义展示页、一般门户、首页或工作台，或明确用自定义页面实现门户 | `yida-create-page`，之后交给 `yida-canvas-custom-page` 编写页面源码，再交给 `yida-publish-page` 发布 |
| 明确要求宜搭原生门户，或明确排除用自定义页面开发门户 | `yida-create-portal` 使用 `create-portal` 创建、`portal configure` 配置，并在实际工作台验收 |
| 开发表单字段结构 / 增删改字段 | 使用 `yida-create-form-page` 落地字段结构 |
| 创建/查询/回滚或显式发布应用草稿版本 | `yida-app-version`；携带可取得的真实会话标识，回滚与发布前确认目标；当前受管执行禁止时不绕过 |
| 创建带审批的流程表单 | `yida-create-process` |
| 修改已有流程节点/分支/字段权限，配置加签/转交操作权限 | `yida-process-rule` 保存；人员、字段权限及按钮按需加载 `yida-flow-node-config` |
| 流程或自动化的节点、人员、字段权限、按钮、条件变量配置 | `yida-flow-node-config` 按六类节点与共用配置项读取；保存交回 `yida-process-rule` 或 `yida-integration` |
| 设置发起节点能填写、只读或隐藏哪些字段 | `yida-process-rule` 入口，通用节点技能的字段权限说明；使用顶层 `startFormConfig` |
| 设置谁能发起或提交 | `yida-form-permission`，查询和保存都指定 `FORM_PACKAGE_START` |
| 权限组成员、通用 AND／OR 条件、操作权限、字段权限、权限组及矩阵本体管理 | `yida-form-permission`，组合配置时按需读取成员、数据范围与字段权限说明 |
| 流程设计器字段列表空白 | `yida-process-rule`，先用 `process fields` 检查字段来源 |
| 查字段 ID / 保存 Schema 证据 | `yida-get-schema`；凡涉及 fieldId 的数据、流程、公式、页面代码先取证 |
| 改表单/流程数据记录、写入示例数据 | `yida-data-management`；示例数据用 `data seed form/process` 一次提交数组、转换日期并核验；流程示例按临时本人审批、seed、编辑及最终发布顺序，完整使用回执，按 recordIndex 复用关联 ID，不为找已有 ID 查询列表或编写造数脚本；不是 `yida-create-form-page` |
| 查询流程当前任务、管理员转交已有流程任务 | `yida-data-management`；先查询 process-tasks，再 transfer task 并回读实际处理人 |
| 查询指定应用/流程表单中当前审批人为某人的实例或条数 | `yida-data-management`；`data query process --current-approver <userId> [--count]`，仅统计当前登录人经服务端授权可见的实例 |
| 配置或修改公式、字段计算、提交校验、节点筛选、报表计算 | 共用 `yida-formula`，按实际保存内容读取说明；查看字段公式、查参数和检查用 `yida-formula-evaluate` |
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
| 查询聚合能力、查找数据源与字段、校验统计配置、执行聚合查询或导出聚合 CSV | `yida-analysis-query` |
| 产品化经营分析看板/驾驶舱交付 | `yida-dashboard`，按指标分析任务触发 |
| 自定义内容需要“我创建的”“待我处理”等个人流程任务或业务待处理数据 | `yida-canvas-data-binding`；按用户描述确定任务含义、数据来源和所需能力，不因页面或区块名称默认四类栏目或待办中心 |
| 用户已明确选择自定义流程任务展示，并需要复用任务列表生成 | `yida-task-center`；按需求选择栏目，已有明确要求不重复确认，沿用应用主题 |
| 普通待办查询 | `yida-data-management`，使用 CLI 任务查询，不加载 `yida-task-center` |
| 增加待办中心、审批工作台或任务页签，但未指定自定义页面 | 不加载 `yida-task-center`、不默认创建自定义待办页面；先复用原生入口，已有入口整理用 `yida-nav-group`。完整应用仍由 `yida-app` 编排；Agent 建议自定义实现时先 ask_human，明确同意后才交接；Fast、通用授权和已有 Canvas 均不能替代该选择 |
| 业务操作队列、业务工作台或办事门户页面 | `yida-canvas-custom-page`；接业务数据时加载 `yida-canvas-data-binding`，不因页面名称或辅助统计转为经营看板；不顺带新增自定义审批待办中心 |
| 批量录入、表格填写、多行编辑 | 默认 `yida-canvas-table-form`；已检测到平台 JSX 组件页面、native 页面或存量源码使用 `this.utils.yida.saveFormData` 时用 `yida-table-form` |
| 页面设置中的自定义按钮、客户跟进/分配、审批后发起订单、按钮触发自动化或打开页面 | `yida-custom-button`；配置原生按钮定义和显示位置，自定义页面内 React 按钮不走此入口 |
| 页面设置中的消息通知、表单提交/编辑/删除/评论后通知、原生工作通知与详情/置顶卡片 | `yida-form-message`；选择发送时机、接收人和七种消息样式，保存后核对配置；按用户要求执行真实发送测试，沿用已明确的接收对象与测试授权 |
| 打印这条数据/数据详情链接、原生打印模板、打印设置、订单/报价/出入库/审批单、单据版式与字段明细、字段二维码/条形码、备份恢复和PDF生成 | `yida-print-template`；复用已有表单和模板，以真实打印字典生成动态内容；Word组件、叮当打印和浏览器页面打印不走此入口 |
| 原生数据管理视图、显示列显隐与顺序、列宽、冻结列、默认筛选与排序、视图重命名、向表格操作列追加自定义按钮 | `yida-form-view`，使用原生配置读写、备份和回读 |
| 当前数据管理页换风格、只留横线、突出新增/筛选/行操作、列级强调、状态列标签、数据管理 UI 异常、自定义简单数据管理 | `yida-data-manage-ui`（优先于通用美化）；保留保存类型和业务，从目标推导维度、定位 token/CSS 并按页改写；备份发布并实测，不要求选择配方 |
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
| 创建或配置宜搭原生报表页面、原生报表零值隐藏 | `yida-report`；隐藏数值 0 必须由用户明确要求，默认关闭 |
| 聚合表 / 虚拟视图的读取、预览、草稿保存或发布 | `yida-aggregate-table`；save 验证 stash revision，publish 验证 live revision |
| PPT 页面 | `yida-ppt-slider` |
| 公开访问/组织内分享 | `yida-page-config` |
| 评测指定技能质量并给出评分建议 | `yida-skill-evaluator` |

索引选择方法和无独立子技能的 CLI 见 [路由补充说明](#易混任务怎么选)。
