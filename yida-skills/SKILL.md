---
name: openyida
description: >
  宜搭任务入口：创建、补齐或迁移应用，修改表单、页面、审批、数据、报表和权限，并处理 OpenYida 使用问题。
  完整应用先使用 yida-app；已有资源的单项修改选择对应子技能。通用代码讨论、非宜搭产品或只解释概念时不触发。
---

# 宜搭任务入口

按下面五步选择并执行任务。只读取当前步骤需要的子技能和参考文档。

## 1. 先选任务入口

| 用户要做什么 | 使用哪个技能 |
| --- | --- |
| 新建或补齐完整系统，迁移、复刻、拆分或合并应用 | `yida-app` |
| 修改已有字段、页面、数据、流程、报表或权限 | 从下方分类表选一个主技能 |
| 反馈 OpenYida 使用问题或建议 | `yida-feedback`；默认提交宜搭，无需 GitHub 账号 |
| 网页找不到本地 CLI、电脑离线、Agent 忙碌或不执行，或链接含 `sessionId=local_*` | 先读[本地 Agent 诊断](references/local-agent-diagnostics.md)，不先索要运行 ID 或日志 |

完整应用先确认核心需求和 Fast / Plan 方式，再按 `yida-app` 执行。已有回答继续复用，不因恢复会话重新提问。Fast 直接搭建；Plan 先展示并确认当前方案。
单项修改只处理本次目标，不自动扩展为完整应用。卡片、模板、插件等易混任务，选技能前读[详细选择规则](references/routing-supplement.md#易混任务怎么选)。

## 2. 准备执行条件

需要读取或修改宜搭资源时，执行 `openyida agent-capabilities --summary-json`。按[环境准备与登录检测](references/setup-and-env.md)检查 CLI、工作目录和登录；完整应用首次澄清不等待这些检查。
千问办公使用当前办公组织，按该文档区分桌面和网页登录。`cloud_token`、`caller_open_url` 及登录失败的处理也以该文档为准。

准备过程不写进用户回复、进度、待办、卡片或工具标题；禁止播报安装、登录、换票、刷新和“环境就绪”。需要用户操作时只说明必要动作。完整规则见[用户可见表达](references/user-facing-summary.md)。

## 3. 确认目标应用和资源

任何写操作前，必须读[资源上下文与补齐判定](references/resource-context.md)，按本轮明确引用、已绑定资源、同任务配置与缓存、会话历史的顺序确定目标。
已有目标继续修改或补齐；目标缺失且用户允许创建时才新建。同级候选冲突或目标不明时再询问。
迁移、复刻、拆分和合并时分别确认源与目标；源应用只读，不能把它当成默认写入目标。创建或发布前核对当前组织与目标组织一致。

## 4. 加载技能并执行

宿主提供 `use_skill` 时，用 `use_skill("<技能名>", "<本阶段目的>")` 加载。没有该工具时，读取 `skills/<技能名>/SKILL.md`。完整应用由 `yida-app` 分阶段加载，单项任务只加载所需技能。

执行前读[资源操作规则](references/execution-rules.md#资源操作规则)：资源操作统一使用 OpenYida CLI，ID 使用真实回执，保留错误，按授权修改。只查询时不写资源。
会话 ID 只标识会话，不授权开启测试环境或自动创建草稿检查点；普通资源保存保持普通编辑模式。检查点和版本动作仅按用户明确要求执行。
受管本地任务需要业务问答或方案确认时，读[受管任务问答](references/execution-rules.md#受管任务问答)；只有工作区 `AGENTS.md` 明确声明 managed local-agent Run 才能调用 `agent ask-human`。

## 5. 核验结果并交付

页面源码修改后，须取得成功发布回执才能说页面已更新；未发布则说明待发布。配置回读、页面发布成功和页面实际可用分别核验，见[发布与验收证据](references/execution-rules.md#发布与验收证据)。
浏览器验收仅限用户本机 Agent，按[本地浏览器验收](references/execution-rules.md#本地浏览器验收)执行。
收尾只说明本轮业务结果、核验情况、剩余事项和真实入口，通常 1–3 句。任务标题、待办步骤和创建提示使用[用户可见表达](references/user-facing-summary.md)；完整应用阶段清单由 `yida-app` 提供。
千问办公结束前按[链接展示检查](references/qwenwork-link-presentation.md#收尾必做检查)调用展示工具并核对回执。完成本次范围后停止，不自动增加截图、整理或其他操作。

## 按任务选择子技能

先选任务大类，再选其中最符合本次目标的技能。`skills-index.json` 可辅助搜索，不是执行前置条件。

| 任务分类 | 用户要做什么 | 子技能 |
| --- | --- | --- |
| 登录与组织 | 登录、退出、切换组织、组织版本/容量、Schema、fieldId、执行前检查 | `yida-login`、`yida-logout`、`yida-basic-info`、`yida-get-schema`、`yida-corp-efficiency` |
| 应用管理 | 完整搭建、迁移、复刻、提取、拆分/合并、整体现代化升级、方案中心模板、应用启停、草稿版本、导航、多语言、原应用主题切换 | `yida-app`、`yida-solution-template`（方案中心模板查询、AI 搭与启用）、`yida-create-app`、`yida-app-lifecycle`、`yida-app-version`、`yida-nav-group`、`yida-i18n`、`yida-upgrade-app-theme`（仅明确升级要求并 ask_human 确认） |
| 需求与设计 | 完整应用需求分析、PRD、视觉设计、单页 UI 改造、应用主题色、全局换肤、图片素材 | `yida-requirement-analysis`、`yida-prd`、`yida-design`、`yida-data-manage-ui`、`yida-image-assets` |
| 表单与记录 | 表单字段、公式、校验、业务关联规则、原生自定义按钮、消息通知、打印模板、批量录入、数据记录 | `yida-create-form-page`、`yida-custom-button`、`yida-form-message`、`yida-print-template`、`yida-form-view`、`yida-formula`、`yida-formula-evaluate`、`yida-business-rule`、`yida-canvas-table-form`、`yida-table-form`、`yida-data-management` |
| 审批与流程 | 审批、流程表单、流程规则、节点/分支/字段权限、流程代理、钉钉数字员工预审与补件 | `yida-create-process`、`yida-process-rule`、`yida-flow-node-config`、`yida-agent-center`、`yida-digital-employee-approval` |
| 页面开发 | 工作台、办事门户、任务看板、自定义展示页、页面源码开发、平台 JSX 组件页面维护、页面发布、页面内导航、PPT 页面 | `yida-create-page`、`yida-create-portal`、`yida-canvas-custom-page`、`yida-custom-page`、`yida-canvas-data-binding`、`yida-task-center`（仅显式选择自定义待办）、`yida-canvas-upgrade`、`yida-publish-page`、`yida-openyida-publish-guard`、`yida-density`、`yida-nav-shell`、`yida-ppt-slider` |
| 统计与图表 | 用户显式指定宜搭原生数据卡片（含其投放播报）；聚合表、虚拟视图、报表、统计、图表、Recharts、ECharts、经营分析看板、驾驶舱、大屏 | `yida-data-card`、`yida-aggregate-table`、`yida-report`、`yida-rechart`、`yida-chart`、`yida-chart-colors`、`yida-programmable-card`、`yida-report-to-custom-page`、`yida-analysis-query`、`yida-dashboard`、`yida-datav`（仅显式原生大屏）、`report-to-native-datav`（报表与原生大屏等价搭建） |
| 连接器与集成 | 用户明确指定宜搭平台插件或原生酷卡片；连接器、钉钉开放平台、外部 API、执行动作、设计器数据源、集成自动化、逻辑流 | `yida-plugin-lifecycle`、`yida-plugin-frontend-deploy`、`yida-cool-card`、`yida-integration`、`yida-flow-node-config`、`yida-dingtalk-openapi`、`yida-connector`、`yida-connector-safe-actions`、`yida-data-source-connectors` |
| 权限与分享 | 平台/应用/表单/页面权限、公开访问、分享 | `yida-corp-manager`、`yida-app-permission`、`yida-form-permission`、`yida-page-config` |
| 故障与反馈 | Sequence、主键冲突、VOC、OpenYida 宜搭反馈、Issue/Fork PR | `yida-db-seq-fix`、`yida-voc`、`yida-feedback` |
| 文档与对话 | 导出对话、读取钉钉文档/听记、会议纪要/闪记转 PRD | `yida-export-conversation`、`yida-document-markdown`、`yida-tingji`、`yida-flash-note-to-prd` |

详细区别和特殊限制见[易混任务怎么选](references/routing-supplement.md#易混任务怎么选)。只在候选不清楚时读对应行，不预读全部技能。

表单布局整理使用 `yida-form-layout-upgrade`；用户要求评测技能质量时使用 `yida-skill-evaluator`。

## 按场景查详细说明

| 何时读取 | 文档 |
| --- | --- |
| 执行前、写文件、取字段、发布或处理失败 | [资源操作规则](references/execution-rules.md) |
| 选择卡片、图表、模板、插件、数据接入等技能时有歧义 | [详细路由](references/routing-supplement.md) |
| 任务标题、待办、提问、业务总结和链接交付 | [用户可见表达](references/user-facing-summary.md) |
| 安装、登录、工作目录或宿主环境有问题 | [环境与登录](references/setup-and-env.md) |
| 绑定应用、页面、表单、流程或迁移源与目标 | [资源上下文](references/resource-context.md) |
| 受管本地任务缺少关键业务信息或等待方案确认 | [受管任务问答](references/execution-rules.md#受管任务问答) |
| 页面本地校验或 Canvas 编译失败 | [本地校验修复](references/source-repair.md) |
| 接入或诊断本地 Agent | [连接预检](references/local-agent-preflight.md)、[诊断步骤](references/local-agent-diagnostics.md) |
| 用户多次纠正或发现可复用的问题处理办法 | [任务复盘](references/task-retrospective.md) |
