# OpenYida 功能完整列表

这份清单面向宜搭使用者和 AI Agent，按用户任务说明现有能力。当前安装版本的完整命令、参数和权限以 `openyida --help`、`openyida <command> --help` 和 `openyida commands --json` 为准。

<Note>
日常使用建议先运行 `openyida agent-capabilities --summary-json`，它会轻量返回版本、登录态、组织、工作目录和命令清单摘要。只有排查命令契约、权限元数据或登录异常时，再使用完整的 `openyida agent-capabilities --json`。
</Note>

## 基础操作

| 功能 | 执行操作 |
|---|---|
| 检测当前环境和登录态 | `openyida env` / `openyida env --json` |
| 管理环境 profile（切换目标环境、维护 endpoint/login-url） | `openyida env <setup\|list\|show\|switch\|add\|remove>` |
| 登录宜搭 | `openyida login` |
| 指定入口登录 | `openyida login <target-url>` |
| 只检查是否已登录 | `openyida login --check-only --json` |
| 查看可切换组织 | `openyida org list` |
| 交互式切换组织 | `openyida org switch` |
| 切换到指定组织 | `openyida org switch --corp-id <corpId>` |
| 退出登录 | `openyida logout` |
| 管理 token 登录态 | `openyida auth <status\|login\|refresh\|logout>` |
| 查看全部命令清单 | `openyida commands --json` |
| 默认轻量预检 | `openyida agent-capabilities --summary-json` |
| 获取完整 Agent 能力诊断 | `openyida agent-capabilities --json` |

## 业务问办与主动监控

已有应用的自然语言查询、统计、审批解释和业务办理使用 [宜搭问办](../yida-skills/skills/yida-ask/SKILL.md)。复用明确的应用 ID；只有名称时，使用应用列表定位，多候选先请用户选择。首次进入目标应用先初始化并核对就绪状态，再原样传入业务问题。会话返回可用的完成结果后直接交付；超时或中断时恢复原会话，不重新提交问题或办理动作。

| 功能 | 执行操作 |
|---|---|
| 按应用名称定位并读取分页、选择状态 | `openyida app-list --keyword "<名称>" --size 100 --json` |
| 初始化已确定的应用 | `openyida ask initialize-yida-app --data '{"app_type":"APP_EXAMPLE"}' --json` |
| 发起问办并显示公开回复进度 | `openyida ask question "<原始问题>" --app <appType> --progress --json` |
| 在原会话继续追问 | `openyida ask question "<原始问题>" --session <id> --progress --json` |
| 读取状态、结果或取消原运行 | `openyida ask status` / `result` / `cancel`，携带 `--session <id> --run <id>` |
| 回复澄清或已确认的业务提案 | `openyida ask reply --session <id> --interrupt <id> --answer "<回复>"`；明确同意或拒绝提案时使用 `--approve` / `--reject` |
| 上传附件、读取报告授权链接 | `openyida ask upload --file <path>` / `openyida ask report-link --resource <id>` |
| 查询原子操作及输入格式 | `openyida ask capabilities [operation] --json` |
| 创建、查询和控制宜搭主动监控 | `openyida monitor <capabilities\|prepare\|draft\|get\|list\|register\|pause\|resume\|stop\|runs\|report> [--data <json>\|--input <file.json>] [--json]`；注册使用 `--confirm` |

[主动监控](../yida-skills/skills/yida-monitor/SKILL.md) 按实际规则、执行状态和回读结果确认是否启用。普通业务问答交给问办会话；卡片搭建中的聚合配置校验、接口排障和脚本化 CSV 导出继续使用 [可编程数据分析](../yida-skills/skills/yida-analysis-query/SKILL.md)。

## 应用与组织管理

原生数据卡片支持 `data-card list/create/get/save/publish/probe`，可导出完整 Schema、备份保存草稿并独立发布；`save --config` 从真实表单字段搭建九类原生组件、多指标和同源下拉筛选，probe 逐组件核对运行时数据；单卡最多五个图表。配置字段及图表使用原生数据模型，详见[数据卡片指南](guides/data-cards.md)。投放另有 `release-get/release-save/release-check/release-test/refs`，支持播报配置、启停、显式测试发送和使用记录，群安装仍需钉钉客户端确认，门户暂不自动挂载。`app-settings <appType> --section theme|basic|data-card --json` 返回目标应用的主题、业务前后台配置或数据卡片管理入口。

| 功能 | 执行操作 |
|---|---|
| 查询我管理的或我创建的应用（手动分页、当前页名称筛选） | `openyida app-list [--type managed\|created] [--page N] [--size N] [--keyword <text>] [--json]` |
| 创建应用 | `openyida create-app "<应用名称>"` |
| 更新应用名称、自定义主题、导航风格、Logo 来源、布局、访问态应用导航显示 | `openyida update-app <appType> [--theme-file <css>] [--nav-theme light\|dark\|white\|gray] [--logo-source appIcon\|customImage] [--layout side\|top\|l_shape]` |
| 启用应用 / 上线应用 | `openyida app-online <appType> [--to-ding-app-center] [--show-app-center]` |
| 停用应用 / 下线应用 | `openyida app-offline <appType> [--to-ding-app-center] [--show-app-center]` |
| 导出应用迁移包 | `openyida export <appType> [output]` |
| 导入应用迁移包（先确认保留原主题或升级） | `openyida import <file> [name] --theme-mode modern\|legacy` |
| 管理左侧导航分组 | `openyida nav-group <list\|create\|rename\|delete\|move\|order\|auto-order\|hide\|show> <appType> ...` |
| 管理应用管理员 | `openyida app-permission <get\|set\|add\|remove\|search-user> ...` |
| 查询和维护应用多语言 | `openyida i18n overview <appType>`、`config get\|set <appType>`，以及 `list/get/upsert/batch-upsert/delete/bind`；本地翻译沿用平台允许的语言和权益 |
| 提取、写回和迁移原生文案 | `openyida i18n scan\|apply\|migrate <appType> ...`；覆盖页面及明确选择的应用资源，执行前核对提取计划，写入后回读 |
| 改造 CodeCanvas 源码文案 | `openyida i18n source-scan\|source-apply <appType> ...`；修改本地源码后需编译发布，业务表达式按报告复核 |
| 平台翻译及结果核验 | `openyida i18n translate\|translate-all\|task-status\|task-wait\|coverage <appType> ...`；平台翻译受权益约束，受理与完成分别核验 |
| 查询组织基础信息、容量、额度、域名 | `openyida basic-info <overview\|commodity\|grant\|capacity\|quota\|abs-path\|dataflow\|i18n\|domain>` |
| 查询企业效能 | `openyida corp-efficiency [overview\|details\|detail\|groups\|notify] [options]` |
| 管理平台管理员和通讯录权限 | `openyida corp-manager <search-user\|list\|add\|remove\|address-book> ...` |

说明：CLI 界面语言默认内置 `zh` / `en`。其他语言包可通过 `OPENYIDA_LOCALE_DIR` 按需加载；应用内多语言仍使用 `openyida i18n` 管理宜搭应用文案。

## 表单与数据模型

| 功能 | 执行操作 |
|---|---|
| 创建表单 | `openyida create-form create <appType> ...` |
| 校验表单字段配置 | `openyida create-form validate-fields <fieldsJsonOrFile>` |
| 更新表单字段 | `openyida create-form update <appType> ...` |
| 用 patch 更新表单 | `openyida create-form patch <appType> <formUuid> <patchJsonOrFile>` |
| 配置表单联动规则 | `openyida create-form rule <appType> <formUuid> <rulesJsonOrFile>` |
| 配置字段校验 | `openyida create-form validation <appType> <formUuid> <validationsJsonOrFile>` |
| 快速新增字段校验 | `openyida add-validation <appType> <formUuid> --field <labelOrId> --type <phone\|regex\|idCard\|email\|...>` |
| 绑定字段远程数据源 | `openyida create-form bind-datasource <appType> <formUuid> <fieldLabelOrId> <dataSourceJsonOrFile>` |
| 给选项字段追加选项 | `openyida create-form add-option <appType> <formUuid> <fieldLabel> <option1> [option2] ...` |
| 查询应用内表单/页面 | `openyida list-forms <appType> [--keyword <text>]` |
| 获取表单 Schema | `openyida get-schema <appType> <formUuid>` |
| 获取应用全部 Schema | `openyida get-schema <appType> --all` |
| 导出 ER 关系图 | `openyida er <appType> [--format mermaid\|json] [--output file]` |
| 管理聚合表 virtualView | `openyida aggregate-table <list\|create-empty\|inspect\|preview\|save\|publish\|status> <appType> ...` |

## 打印模板与单据

`openyida print-template` 管理宜搭原生富文本打印模板，支持查询、按真实字段编排多种单据、创建、复制、保存、备份恢复、模板设置、启停、排序、字段二维码/条形码和请求单条记录 PDF。通过 `openyida sample yida-print-template order|quotation|delivery|receipt|approval|codes --output <file.json>` 输出六种可编辑示例；也可 build --scene 配合 --bindings 映射实际字段。create --config 完成新建和正文保存，已有模板通过 inspect 指纹与 save 修改，copy 创建版式变体。数据详情链接可通过 list --detail-url 查询当前记录可用模板，再 render --detail-url --template-id 打印该条记录；与管理端列表分开校验权限。保存后直接生效，PDF 请求受理与文件生成成功分开验证。详见 [打印模板技能](../yida-skills/skills/yida-print-template/SKILL.md)。Word、叮当和物理打印机操作不在此命令范围内。

## 自定义页面与发布

| 功能 | 执行操作 |
|---|---|
| 创建自定义页面 | `openyida create-page <appType> "<页面名称>"` |
| 创建看板页 | `openyida create-page <appType> "<页面名称>" --mode dashboard` |
| 查看或输出自定义页面示例 | `openyida sample yida-canvas-custom-page <sample> --output project/pages/src/<name>.canvas.jsx` / `openyida sample yida-custom-page <sample> --output project/pages/src/<name>.oyd.jsx` |
| 构建宜搭兼容页面源码 | `openyida build-page <sourceFile> [--output file\|--write]` |
| 检查普通自定义页面 JSX 规范 | `openyida check-page <src> [--compat]` |
| 本地编译普通自定义页面 JSX | `openyida compile <src>` |
| 发布普通自定义页面 JSX | `openyida publish project/pages/src/home.oyd.jsx <appType> <formUuid>` |
| 发布 Code Canvas 页面 | `openyida publish project/pages/src/home.canvas.jsx <appType> <formUuid>`（`.canvas.jsx` / `.canvas.tsx` 自动启用 Canvas 编译，生成 `runtimeCode` + `importedModules` 并保存为 `YidaCodeCanvas` Schema） |
| 显式按 Code Canvas 链路发布 | `openyida publish <src> <appType> <formUuid> --canvas` |
| 发布并做健康检查 | `openyida publish <src> <appType> <formUuid> --health-check` |
| 更新页面/表单配置 | `openyida update-form-config <appType> ...` |
| 查询页面/表单配置 | `openyida get-form-config <appType> <formUuid> [--json]` |
| 开发高级自定义页面、看板、图表或幻灯片 | 默认优先使用 Code Canvas 链路；明确要求普通自定义页面 JSX/Jsx，或强依赖普通自定义页实例桥时使用 `.oyd.jsx` + `check-page` / `compile` / `publish` |
| Code Canvas 页面使用成员/部门/上传等宜搭运行态组件 | `openyida sample yida-canvas-custom-page native-components-smoke --output pages/src/native-components-smoke.canvas.jsx`；再参考 `yida-canvas-custom-page/references/native-components-bridge.md` |
| Code Canvas 门户 + 成员/部门/上传组件示例 | `openyida sample yida-canvas-custom-page portal-native-components --output pages/src/portal-native-components.canvas.jsx` |
| 普通自定义页面 JSX/Jsx 使用成员/部门组件 | 使用 `.oyd.jsx`，参考 `yida-custom-page/references/component-jsx-guide.md` |
| 普通自定义页面 JSX/Jsx 使用附件/图片上传 | 使用 `.oyd.jsx`，参考 `yida-custom-page/references/attachment-upload-guide.md` |

### 自定义页面链路选择

| 需求 | 推荐链路 |
|---|---|
| 现代 React、Hooks、官网、工作台、看板、列表、详情、可视化、AI 首次生成页面 | Code Canvas：`.canvas.jsx` / `.canvas.tsx` / `YidaCodeCanvas` |
| 需要成员、部门、附件上传、图片上传等宜搭运行态组件，且希望页面保持现代 React 体验 | Code Canvas + 原生组件桥；先跑 smoke 示例验证运行态组件，再做 fallback 和值归一化 |
| 用户明确要求普通自定义页面 JSX/Jsx 组件链路 | 普通自定义页面：`.oyd.jsx` / `Jsx` |
| 强依赖 `this.$(fieldId)`、`this.utils.yida.*`、`this.dataSourceMap`、表单提交或字段双向绑定 | 普通自定义页面：`.oyd.jsx` / `Jsx` |
| 已有普通 `.oyd.jsx` 页面要迁移到 Code Canvas | 参考 `yida-canvas-upgrade` 技能 |

<Tip>
新版自定义页面默认走 Code Canvas。`check-page` 和 `compile` 主要用于普通自定义页面 JSX；`.canvas.jsx` / `.canvas.tsx` 由 `openyida publish` 的 Canvas 编译阶段校验。
</Tip>

## 流程、审批与任务

| 功能 | 执行操作 |
|---|---|
| 创建流程表单并配置流程 | `openyida create-process <appType> ...` |
| 配置并发布流程规则 | `openyida configure-process <appType> ...` |
| 检查流程设计器字段来源和子表路径 | `openyida process fields <appType> <formUuid> --json` |
| 预览并按版本替换现有流程的固定审批人 | `openyida process change-approver <appType> <formUuid> <nodeId> --from <userId> --to <userId> --dry-run --json`，再用 `--save` 和 `--publish` 确认草稿及发布版本 |
| 配置发起、审批和办理节点字段权限 | 发起页用顶层 `startFormConfig`，人工节点用 `formConfig`；见 [字段权限](../yida-skills/skills/yida-flow-node-config/references/fields.md) |
| 人工节点条件选人 | `approver/executor/receiver.kind=conditional`；见 [条件选人](../yida-skills/skills/yida-flow-node-config/references/actors.md#按条件选人) |
| 配置审批节点的加签、转交 | 在流程定义的 `nodes[].actions.normalActions/appendActions` 中声明，由上述创建/配置命令编译；见 [操作权限配置](../yida-skills/skills/yida-flow-node-config/references/actions.md) |
| 预览流程实例 | `openyida process preview <appType> <processInstanceId> [--output <path>]` |
| 查询 AI 审批提示配置 | `openyida ai-form-setting get <appType> <formUuid>` |
| 查询 AI 审批可用字段 | `openyida ai-form-setting fields <appType> <formUuid>` |
| 查询 AI 审批模型 | `openyida ai-form-setting models <appType>` |
| 开启或关闭 AI 审批提示 | `openyida ai-form-setting <enable\|disable> <appType> <formUuid>` |
| 保存 AI 审批提示配置 | `openyida ai-form-setting save <appType> <formUuid> <config.json>` |
| 查询任务中心 | `openyida task-center <type> [options]` |
| 管理流程代理/离职代理 | `openyida agent-center <list\|create\|update\|cancel\|range\|search-user> ...` |

## 数据、权限与分享

| 功能 | 执行操作 |
|---|---|
| 查询表单数据 | `openyida data query form <appType> <formUuid> [options]` |
| 新增表单数据 | `openyida data create form <appType> <formUuid> --data-file <file> --expect-form-name <name> --expect-form-type receipt` |
| 更新表单数据 | `openyida data update form <appType> --form-uuid <formUuid> --inst-id <formInstId> --data-file <file> --expect-form-name <name> --expect-form-type receipt` |
| 查询流程/任务/子表数据 | `openyida data <action> <resource> [args]` |
| 查询表单权限 | `openyida get-permission <appType> <formUuid>` |
| 通用数据权限 AND／OR 条件 | `save-permission ... --conditions-file conditions.json --dry-run`；见 [条件编排](../yida-skills/skills/yida-form-permission/references/row-field-access.md) |
| 权限组复制／重命名／删除及矩阵管理 | `permission-manage`、`matrix`；见 [管理说明](../yida-skills/skills/yida-form-permission/references/management.md) |
| 保存表单权限 | `openyida save-permission <appType> <formUuid> ...` |
| 权限组成员、数据范围和字段权限 | 完整配置用 `--data-permission`、`--field-permission`；角色和字段简写用 `--roles`、`--field-access`，先用 `--dry-run` 看差异；见 [配置说明](../yida-skills/skills/yida-form-permission/references/row-field-access.md) |
| 提前查询 OA 矩阵可用性 | `get-permission <appType> <formUuid> --check-matrix --json`；结果不证明已购买 |
| 查询、配置谁能发起流程 | 查询和保存权限命令均加 `--package-type FORM_PACKAGE_START`；见 [发起权限](../yida-skills/skills/yida-form-permission/SKILL.md#发起权限-start) |
| 验证短链接 | `openyida verify-short-url <appType> ...` |
| 保存公开访问/分享配置 | `openyida save-share-config <appType> ...` |
| 查询页面分享配置 | `openyida get-page-config <appType> <formUuid>` |
| 规划公开表单镜像字段 | `openyida externalize-form <appType> <formUuid> [--schema-file file]` |

全量查询 `data query form --all` 会以 `complete` 标明是否核实了本次请求范围的分页覆盖，`fetchedCount` 是返回行数，`sourceTotalCount` 是服务端最近有效的声明总数，缺失时为 `null`。旧字段 `totalCount` 保留原有回退行为。未核实读全时 `complete: false`，并返回 `incompleteReason`。检查依据是当前查询的回包及其中可用的记录标识。

表单详情自动补读子表时，补读不完整则保留原内联行，并在 `_openyidaIncompleteSubforms` 中说明字段和原因。

## 报表、看板与可视化

| 功能 | 执行操作 |
|---|---|
| 创建宜搭原生报表 | `openyida create-report <appType> "<报表名称>" ...` |
| 向已有报表追加图表 | `openyida append-chart <appType> <reportId> ...` |
| 创建 Recharts 高级看板 | 使用 Code Canvas + Recharts 示例，并执行 `openyida publish ...` |
| 维护 ECharts 复杂图表页面 | 使用普通自定义页面或 ECharts 兼容链路，并执行 `openyida publish ...` |
| 创建经营看板/管理驾驶舱/数据大屏 | 使用 `create-page`、数据源配置、报表命令和 `publish` 组合完成 |

## 连接器、集成与钉钉

| 功能 | 执行操作 |
|---|---|
| 查询 HTTP 连接器 | `openyida connector list` |
| 创建 HTTP 连接器 | `openyida connector create "name" "domain" ...` |
| 查看连接器详情 | `openyida connector detail <id>` |
| 删除连接器 | `openyida connector delete <id>` |
| 添加连接器动作 | `openyida connector add-action --operations <file> --connector-id <id>` |
| 查询连接器动作 | `openyida connector list-actions <id>` |
| 删除连接器动作 | `openyida connector delete-action <id> <operation-id>` |
| 测试连接器动作 | `openyida connector test --connector-id <id> --action <actionId>` |
| 查询连接器鉴权账号 | `openyida connector list-connections <id>` |
| 创建连接器鉴权账号 | `openyida connector create-connection <id> <name>` |
| 从 cURL 智能创建连接器 | `openyida connector smart-create --curl "..."` |
| 解析 API 文档/接口信息 | `openyida connector parse-api [options]` |
| 生成 API 文档模板 | `openyida connector gen-template [output]` |
| 创建集成自动化 | `openyida integration create <appType> ... [--spec file.json]` |
| 批量取数、新增和复制子表明细 | `integration create --spec`；见 [批量数据配置](../yida-skills/skills/yida-integration/references/batch-data.md) |
| 获取数据节点按字段筛选 | `dataRetrieve.conditions` / `--data-condition`，目标字段与触发记录／上游单条节点字段比较；数字操作符别名转原生码；见 [条件与变量](../yida-skills/skills/yida-flow-node-config/references/conditions-variables.md) |
| 自动化按条件删除普通表单记录 | `integration create --spec` 的 `deleteData` 节点使用同一应用内已配置筛选与数量上限的上游查询结果；保存后核对节点及关联 |
| 按角色发送自动化消息 | spec 的 `sendMessage.toRoles`；见 [通知节点](../yida-skills/skills/yida-flow-node-config/references/notifications.md) |
| 已有自动化安全增量修改 | `integration update ... --patch patch.json --dry-run`，可靠基线仅支持名称、描述和消息正文补丁；见 [安全更新](../yida-skills/skills/yida-integration/references/operations.md) |
| 定时及字段变化触发 | spec `schedule`、`changedFields`；见 [触发配置](../yida-skills/skills/yida-integration/references/triggers.md) |
| 并行及循环 | spec `parallel/cycle`；见 [控制节点](../yida-skills/skills/yida-flow-node-config/references/control.md) |
| 节点日志、异常监听及自动化生命周期 | `integration detail-log/monitor/copy/rename/delete`；见 [操作说明](../yida-skills/skills/yida-integration/references/operations.md) |
| 查询集成自动化 | `openyida integration list <appType> [--form-uuid <uuid>]` |
| 启用集成自动化 | `openyida integration enable <appType> <formUuid> <processCode>` |
| 停用集成自动化 | `openyida integration disable <appType> <formUuid> <processCode>` |
| 检查集成异常日志 | `openyida integration check <appType...>` |
| 诊断集成配置问题 | `openyida integration diagnose (--text <text>\|--file <path>\|--rules)` |
| 生成钉钉 AppLink | `openyida dingtalk-link <url> [--target fullScreen]` |

## AI、公式与知识整理

| 功能 | 执行操作 |
|---|---|
| AI 文生文 | `openyida ai text [options]` |
| AI 识图 | `openyida ai image [options]` |
| 检测素材能力 | `openyida asset status [options]` |
| 检查单个图片槽位 | `openyida asset resolve --slot <slotId>=<路径或URL> [options]` |
| 生成素材清单 | `openyida asset resolve --input <草稿> --manifest <清单> [options]` |
| 查看图片来源规则 | `openyida asset sources [--json]` |
| 查看公式保存方式和检查范围 | `openyida formula contracts [--json]` |
| 检查公式写法、字段和类型 | `openyida formula check <formula\|file> [--schema file] [--contract field-value\|validation-rule\|business-action\|node-expression] [--context form\|validation\|automation\|business] [--target-type NumberField]`；原 `evaluate` 继续执行本地检查 |
| 查询当前组织的公式函数和参数 | `openyida formula functions <appType> [--name ROUND] [--output metadata.json] [--json]` |
| 查询字段组件支持的公式值类型 | `openyida formula types <appType> [--component NumberField] [--json]`；组件名从 Schema 读取，结合函数参数和返回类型检查 |
| 查看表单字段已保存的公式 | `openyida formula inspect <appType> <formUuid> [--field fieldId] [--json]` |
| 调用表达式接口核对样例 | `openyida formula test <appType> <formUuid> <formula\|file> --data-file data.json [--binding platform\|numeric-literals] [--expect JSON] [--json]`；只运行已确认不写业务数据的函数 |
| 按原生字段链路试算 | `openyida formula test <appType> <formUuid> --field <fieldId> --data-file data.json [--expect JSON] [--timezone-offset 480] --json`；读取已存公式，按依赖顺序计算并保留子表行 |
| 重跑多组公式样例 | `openyida formula test <appType> <formUuid> --field <fieldId> --cases cases.json --json`；每组提供 `name/data/expect`，报告缺失值及类型转换问题 |
| 读取钉钉文档并转为 Markdown | `openyida read-dingtalk-doc <docUrl> [--output <file>] [--json]` |
| 按 taskUuid 读取钉钉听记 | `openyida read-dingtalk-tingji <taskUuid> [--json]` |
| 闪记/会议纪要转 PRD | 当前 Agent 使用 `yida-flash-note-to-prd` 技能读取材料、生成并核对 PRD |
| 导出 AI 对话记录 | `openyida export-conversation [options]` |
| 整理 VOC 反馈材料 | 按故障、需求或性能问题整理成可提交材料 |
| 配置体验反馈入口 | `openyida feedback <setup\|url\|dismiss\|status> [options]` |

## 本地开发、诊断与运维

| 功能 | 执行操作 |
|---|---|
| 初始化 project 工作目录 | `openyida copy [--force]` |
| 查看/输出示例模板 | `openyida sample [--list]` |
| 环境诊断与自动修复 | `openyida doctor [--fix\|--repair] [--report markdown\|json\|html]`；报告写入本地缓存 |
| 登录存储诊断 | `openyida doctor --auth --json`；需要目录写入探测时显式追加 `--probe-auth-store` |
| 批量执行命令文件 | `openyida batch <file> [--stop-on-error] [--json]` |
| 批量执行内联命令 | `openyida batch --commands "cmd1 ; cmd2" [--stop-on-error] [--json]` |
| 检查并更新 OpenYida | `openyida update` |
| 配置 CDN/OSS 上传 | `openyida cdn-config [options]` |
| 上传图片到 CDN | `openyida cdn-upload <image-path>` |
| 刷新 CDN 缓存 | `openyida cdn-refresh [options]` |
| 检测/修复 PostgreSQL Sequence 漂移 | `openyida db-seq-fix [--fix]` |
| 输出机器可读命令清单 | `openyida commands --json` |
| 静默 CLI 装饰输出 | `openyida --quiet ...` 或 `YIDA_QUIET=1` |
| 禁用更新检查提示 | `OPENYIDA_SKIP_UPDATE_CHECK=1` / `NO_UPDATE_NOTIFIER=1` / `CI=1` |
| 输出完整 Agent 能力诊断 | `openyida agent-capabilities --json` |
| 在源码仓库运行技能评测 | `npm run eval:routing` 等，见下文 |

## Agent 能力、评测与安全提示

| 功能 | 执行操作 |
|---|---|
| 快速判断当前工作区、登录态、组织和命令能力 | `openyida agent-capabilities --summary-json` |
| 获取完整 Agent 能力诊断（含完整环境、登录状态与命令 Manifest） | `openyida agent-capabilities --json` |
| 获取完整命令 Manifest、副作用和权限元数据 | `openyida commands --json` |
| 运行无副作用路由评测 | `npm run eval:routing -- --skill <name>` |
| 运行文档质量 / 安全 / 覆盖率评测 | `npm run eval:doc-quality`、`eval:safety`、`eval:coverage` 或 `eval:comprehensive` |
| 运行真实端到端评测 | `OPENYIDA_E2E=1 npm run eval:e2e` 或 `OPENYIDA_E2E=1 npm run eval:generate` |

`commands --json` 中的 `sideEffect` 和 `permission` 是 Agent 执行前的重要依据。`mixed` 命令需要继续查看具体子命令或参数：例如 `data query` 是读操作，`data delete` 是删除；`nav-group list` 是读操作，`nav-group delete` 需要确认。
