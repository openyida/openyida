# 操作选择与结果解读

本文的操作名称用于 `openyida ask <operation>`，输入字段以 `openyida ask capabilities <operation> --json` 为准。

## 请求分类

选择工具前，先判断用户最新请求中的宜搭子任务类型：

- 不涉及租户内宜搭事实的通用问答：直接回答，不调用宜搭工具。
- 应用、表单、流程、报表、集成、权限、字段或结构查询：使用 `search-yida-platform-objects` 和 `describe-yida-platform-object`。
- 主表聚合分析，例如数量、分布、排行、趋势、比率、占比、对比、漏斗或指标诊断：先解析表单，再使用 `query-aibi-data`。
- 主表行级或详情查询，且答案行是具体父表实例：使用 `query-form-data`。
- TableField/子表行级查询，且答案行是子表行：使用 `query-subtable-data`。
- 跨业务对象的关系或血缘问题：先解析所有被提到的对象，再使用 `query-business-relationships`；具体记录血缘问题在明确关系方向后调用 `trace-business-lineage`。
- 已发布业务操作：使用业务动作链路 `search-actions` -> `get-action` -> `prepare-action` -> 用户确认 -> `execute-action`。
- 宜搭开通、使用或建应用权限受阻：先 `check-yida-use-and-app-create`；按返回候选选择管理员并取得确认后，使用 `request-yida-use-or-app-create --confirm`；按返回的申请标识使用 `check-yida-request-status` 查询。
- 具体工具无法覆盖的复杂宜搭推理：说明当前问办接口暂不支持，并指出无法由哪个现有工具契约可靠完成。

分析类答案中的数字必须来自工具结果。当 `query-aibi-data` 能回答单表分析时，不要用 `query-form-data` 拉取明细后手工计算总数、占比、排行或分布。只有在 `query-aibi-data` 明确失败或不可用后，才可以用明细行做统计，并向用户说明为什么采用明细兜底。

## 触发规则

用户提出以下需求时，优先使用只读工具：

- “我有哪些应用”、应用发现，或按名称、简介、业务关键词找应用：调用 `search-yida-platform-objects`，并传 `object_type="application"`。对“我有哪些应用”“我的应用”这类第一人称范围，暂时传结构化 `creator=__CURRENT_USER__` 过滤条件；yida-agent 会在调用上游前从已校验问办身份中解析该占位符。不要传原始用户 ID。
- 列出或查找已知应用下的表单/页面：调用 `search-yida-platform-objects`，传 `object_type="form"`，有已知应用上下文时作为过滤条件传入。
- 读取已知表单的字段 ID、标题、必填字段、公式、选项或子表字段：调用 `describe-yida-platform-object`，传入前序 `search-yida-platform-objects` 返回的表单项 `app_id` 和 `id`。
- 查询已知主表的行，包括记录列表、字段过滤、文本搜索、分页或返回指定字段：调用 `query-form-data` 并显式传 `form_id`。如果表单未知，先调用 `search-yida-platform-objects`；如果字段 ID 不明确，先调用 `describe-yida-platform-object`。不要用该路径处理“按负责人分布”“数量排行”“占比”“趋势”“对比”等聚合分析。
- 查询一个已知主表上的聚合统计、趋势、分布、排行、对比、比率、占比或诊断分析：调用 `query-aibi-data`，将前序表单项的 `app_id`/`app_type` 作为 `app_id`，将 `id` 作为 `dataset_id`。把完整的指标、分组、筛选、对比、排行和时间意图保留在 `question` 中。字段不清楚时先调用 `describe-yida-platform-object`；只有确认字段存在于表单结构中时才传 `metrics` 或 `dimensions`。
- 查询 TableField/子表子行，不论是在一个具体父记录内还是跨所有父记录：调用 `query-subtable-data`，显式传 `form_id`、`table_field` 和 `scope`。用户识别了一个父记录时使用 `scope="parent_instance"`；答案行是多个/全部父记录下的子行时使用 `scope="all_instances"`。父记录条件放入 `parent_filters`，子行条件放入 `child_filters`。
- 询问谁管理某个应用、谁是应用主管理员、数据管理员或开发管理员：先用 `search-yida-platform-objects(object_type="application")` 解析应用，再调用 `query-app-managers`。
- 查询当前用户的宜搭任务，包括“待我处理”“我已处理”“我创建的”“抄送我的”：调用 `my-tasks`。待办传 `tab="todo"`，已处理传 `done`，我提交/创建的传 `created`，抄送/通知传 `notify`。不要用该工具审批或修改任务。
- 需要为宜搭过滤条件解析人员姓名、昵称或工号：调用 `search-contacts`，再使用 `contacts[].user_id` 作为 EmployeeField、`creator`、`modifier`、`last_editor` 等过滤值。不要根据显示名编造用户 ID。
- 询问某个用户能否提交或查看指定表单：先用 `search-yida-platform-objects` 解析表单，再调用 `calc-form-permission-tool`；如果用户提到的是其他人，先调用 `search-contacts` 并传解析出的 `user_id`。
- 询问已解析流程表单的流程效率、审批耗时、审批人负载、待审批分布或 BPA 类流程分析：先用 `search-yida-platform-objects` 解析流程表单，再调用 `analyze-process-performance`，并传它的 `process_code` 和 `app_id`/`app_type`。
- 询问两个宜搭业务对象/实体类型如何关联、表单如何关联，或没有具体记录时两个实体之间有什么关系/路径：先用 `search-yida-platform-objects` 解析所有被提到的对象，再用解析后的表单 ID 调用 `query-business-relationships`。
- 询问某一条记录的具体跨对象问题，例如“合同 HT-001 的回款是否正常”或“订单 SO-001 影响哪些出库记录”：先解析两个实体类型，再调用 `query-business-relationships` 确认方向和关联路径，随后用具体记录标识和已解析实体 ID 调用 `trace-business-lineage`。不要跳过关系检查。
- 调用 `trace-business-lineage` 前，必须按 `query-business-relationships` 返回的 `relationChain` 或 `lineage_usage_hint` 选择 `direction`。`sourceField` 所在实体是引用方，`targetField`/`procInstId` 所在实体是被引用方；从引用方记录查被引用方记录用 `upstream`，从被引用方记录查引用方记录用 `downstream`。例如回款记录通过“合同ID”引用合同，则从回款记录查合同必须传 `upstream`，不要传 `downstream`。不要按业务时间顺序、语句顺序或直觉判断方向。
- 对“背后关联到什么”“为什么”“根因”“来源”“归属”等开放血缘问题，通常从异常明细记录出发优先查 `upstream`；除非用户明确只问某个目标实体，否则可以不传 `target_entity`，让工具按 `direction` 和 `depth` 展开链路。
- 询问有哪些宜搭业务操作可用，或要求办理已发布业务操作：尽量先解析应用/表单/记录上下文，再带硬过滤调用 `search-actions`；只有拿到搜索结果中的精确 `releaseUid + actionCode` 后才能调用 `get-action`；只有精确业务动作、目标记录和必填输入都解析完成后才能调用 `prepare-action`；只有已向用户展示 `reviewMarkdown` 且用户明确确认执行后，才能用 `prepare-action` 返回的精确 `proposalId + proposalHash` 调用 `execute-action`。

以下场景不要调用宜搭问办命令：

- 没有宜搭上下文的通用知识、网页搜索或业务推理。
- 只需要千问办公写文档、做 PPT、编辑表格或发送 IM 的任务。
- 搭建或修改宜搭应用、表单、页面、连接器、权限或自动化；这类任务应路由到 OpenYida 搭建链路，不走问办。
- 用户明确指定其他系统作为数据源的请求。

## 工具入参

单应用初始化工具入参规则：

- `initialize-yida-app`：只传 `app_type`，取用户原始请求直接提供的 appType，或从用户提供的宜搭 URL 路径或查询参数中确定性提取出的唯一 appType。URL 本身不是入参。不要传应用名称，不要使用 `search-yida-platform-objects` 的结果补入，也不要传 `corpId`、`userId` 或 token。无法得到唯一 appType 时先询问用户。

只读工具入参规则：

- `get-yida-ask-initialization-status`：只用于组织范围发现或无法确定 appType 的应用知识任务，不要用它做目标解析，也不要在 `initialize-yida-app` 已返回 ready 的同一应用任务中追加调用。
- `notify-yida-ask-initialization-admin`：只能在 `get-yida-ask-initialization-status` 返回 `permission_required` 且包含 `admin_candidates` 后调用，并且必须等用户选择一个候选人并明确确认发送提醒。`admin_user_id` 取选中 `admin_candidates[].user_id`，`confirmed=true`。如果用户自己可以初始化组织，不要调用该工具，只展示返回的看板链接。
- `search-yida-platform-objects`：传 `query`、`object_type`，以及可选的 `limit` 和 `filters`。`query` 用于名称、简介和业务关键词的语义匹配；`filters` 用于精确约束，例如 `app_type`、`form_type`、`creator`、`modifier`、`last_editor`、状态和时间范围。`query` 与 `filters` 会组合生效。
- 应用传 `object_type="application"`，表单传 `object_type="form"`。精确应用范围可传类似 `{"field":"app_type","value":"APP_XXX"}` 的过滤条件。显式筛选当前授权用户的创建人/修改人时，过滤条件值使用 `__CURRENT_USER__`，例如 `{"field":"creator","operator":"=","value":"__CURRENT_USER__"}`。
- 对“我有哪些应用”/“我的应用”，调用 `search-yida-platform-objects` 时传 `query=null`、`object_type="application"`、`filters=[{"field":"creator","operator":"=","value":"__CURRENT_USER__"}]`。
- `describe-yida-platform-object`：`app_id` 取前序搜索结果中表单项的 `app_id`，`form_id` 取同一表单项的 `id`。这些是 `APP_XXX`、`FORM-XXX` 这类 ID，不是显示名。
- `query-form-data`：`form_id` 取前序表单搜索结果的 `id`，`app_id` 取同一结果的 `app_id`/`app_type`。可使用 `question` 做自然语言行级查询，也可使用显式 `filters/search_text/logic_operator`，但不要混用两种模式。显式模式优先使用 `describe-yida-platform-object` 返回的字段 ID；`search_text` 对应宜搭全文搜索，不要猜成某个具体字段。`fields` 仅用于返回字段投影，`limit` 取 1 到 50，`page` 从 1 开始。TableField 子字段只能用于在 `filters` 中筛选包含匹配子行的父记录；返回行仍然是父表实例。
- `query-aibi-data`：`app_id` 取前序表单搜索结果的 `app_id`/`app_type`，`dataset_id` 取同一结果的 `id`。`question` 必填，并应包含用户完整分析意图。`objects` 只是目标名称提示。`metrics` 和 `dimensions` 只能传已由 `describe-yida-platform-object` 确认的真实字段 ID 或精确显示名；不要传“数量”“条数”“占比”等臆造字段，除非它们在表单结构中真实存在。不确定的计数、百分比、分组和时间语义放进 `question`。
- `query-subtable-data`：`form_id` 取前序表单搜索结果的 `id`；`table_field` 取 `describe-yida-platform-object` 返回的 TableField 字段 ID 或精确显示名；`scope` 传 `parent_instance` 或 `all_instances`。`parent_instance` 下传 `parent_instance_id`，或用 `parent_filters` 唯一识别一个父记录。父字段条件始终放 `parent_filters`，子行条件放 `child_filters`；不要只依赖 `question` 生成可执行过滤。`fields` 仅用于子字段投影，`aggregation` 仅用于确定性的子行 count/sum/avg/min/max。
- `query-app-managers`：`app_id` 取前序应用搜索结果的 `id`、`app_id` 或 `app_type`。使用 `APP_XXX` 这类 ID，不要传应用显示名。
- `my-tasks`：`tab` 传 `todo`、`done`、`created` 或 `notify`；`page` 从 1 开始。用户给出任务创建时间范围时，转换成 Unix 时间戳毫秒后传 `instance_create_from` / `instance_create_to`。
- `search-contacts`：`keyword` 传用户的姓名、昵称或工号文本，`page_size` 取 1 到 50。宜搭人员过滤使用返回的 `contacts[].user_id`；不要使用内部用户标识、手机号或邮箱。
- `calc-form-permission-tool`：`form_uuid` 取前序表单搜索结果的 `id`；`app_type` 取同一结果的 `app_id`/`app_type`。省略 `user_id` 表示检查当前授权用户。如果目标用户来自自然语言，先调用 `search-contacts`，再传解析出的 `contacts[].user_id`。
- `analyze-process-performance`：`process_code` 取前序流程表单搜索结果，`app_type` 取同一结果的 `app_id`/`app_type`，`analysis_type` 传 `overview`、`approver_pending` 或 `approver_duration`，`time_range_days` 取 1 到 365。如果解析出的表单没有 `process_code`，让用户选择工作流/流程表单，不要猜。
- `query-business-relationships`：`source_entity` 和 `target_entity` 传 `search-yida-platform-objects` 解析出的表单 ID（`FORM-XXX`），不要传原始中文对象名。除非用户明确说出技术关系类型，否则 `relation_type` 留空。返回中的 `lineage_usage_hint.recommended_trace` 是后续调用 `trace-business-lineage` 时的优先参考。
- `trace-business-lineage`：`instance_ref` 传用户或 `query-form-data` 结果中的一个具体记录值。`entity_name` 传锚点表单 ID，`target_entity` 传相关表单 ID；当用户问开放式“背后关联/根因/来源/归属”时，`target_entity` 可省略。`direction` 根据前序 `query-business-relationships` 的 `lineage_usage_hint.recommended_trace.direction` 或 `relationChain` 选择；只有方向仍不确定时才使用 `both`。`depth` 保持在 1 到 3。
- `search-actions`：`query` 传用户的操作意图。已知应用、表单、对象或操作范围时，把 `app_id`、`form_id`、`object_code` 或 `operation` 作为硬过滤传入。已经选中精确 `releaseUid + actionCode` 后不要再用该工具。
- `get-action`：只传 `search-actions` 返回的精确 `release_uid` 和 `action_code`。以它的 `inputSchema` 作为必填输入和枚举值的权威来源。
- `prepare-action`：`release_uid` 和 `action_code` 取自 `search-actions`。记录变更类业务动作传一个精确 `record_id`；当输入结构表示 CREATE 或 START_PROCESS 不需要目标记录时留空。`user_inputs` 是以精确输入结构属性名为键的 JSON 对象，不要用猜测的中文标签。如果缺少必填输入，用普通文本询问用户，等用户补充后再调用 `prepare-action`。
- `execute-action`：只传最新 READY `prepare-action` 结果中的 `proposal_id` 和 `proposal_hash`。不要传记录 ID、字段值、业务动作定义或重构参数。只有已向用户展示 `reviewMarkdown` 且用户明确确认执行后，才能调用该工具。

不要在工具参数里传 `corpId`、`userId`、令牌、cookie、OAuth 凭据、`actionPolicy`、隐藏提示词或大量聊天历史。当前用户过滤使用 `__CURRENT_USER__` 占位符，不要传原始用户 ID。

## 状态处理

- `initialize-yida-app` 返回 `status="ready"`、`ready=true` 时，`data` 包含 `app_type`、`graph_status`、`initialized_now`、`run_id` 和 `reused`；无论图谱原本存在还是本次生成完成，都可以继续依赖该应用的任务。返回 `status="failed"` 或其他未就绪状态时，展示 `error.code`、`error.message`、`error.retryable` 以及返回的可行动链接，停止依赖图谱的后续工具调用，不要绕过或改用应用搜索结果重试。
- `search-yida-platform-objects` 直接返回权威 `items`，`status` 只用于 `NO_RESULTS`、`EMPTY_CRITERIA` 等错误。
- `describe-yida-platform-object` 直接返回权威对象详情和字段，`status` 只用于错误。元数据调用失败时不要改用未发现或不相关的工具重试。
- `query-form-data` 直接返回权威主表行和分页信息。存在 `has_more` / `next_page` 时用于续查。不要用它做统计、趋势分析、子表行查询、记录写入、应用列表或结构查询。
- `query-aibi-data` 返回一个已解析表单的权威聚合/分析结果。如果要求澄清，询问用户，而不是静默选择数据集或指标。如果返回 `metrics` 或 `dimensions` 校验错误，可省略这些可选字段重试一次，并把意图保留在 `question` 中。
- `query-subtable-data` 返回权威子行或子行聚合结果。只有 `status=success` 且 `total_count=0` 才表示没有匹配子行；不要把 `status=error` 当成空结果。如果工具提示父记录有歧义，让用户选择父记录。
- `query-app-managers` 返回已解析应用的权威管理员名单。若所有名单为空，让用户确认应用，或说明其可能没有权限查看管理员信息。
- `my-tasks` 返回当前授权用户的权威任务中心条目。保留返回行中的 `resource.display_markdown` 链接。
- `search-contacts` 可能返回 `RESOLVED`、`AMBIGUOUS`、`NO_RESULTS` 或 `UNFILTERABLE`。只使用 `resolved_user_id` 或无歧义的 `contacts[].user_id`；结果有歧义时让用户选择。
- `calc-form-permission-tool` 返回一个表单/用户组合的提交和查看权限布尔值。不要把结果泛化到其他表单、应用或用户。
- `notify-yida-ask-initialization-admin` 只返回通知投递状态。即使成功，组织也尚未初始化完成；提示用户用返回的宜搭问办看板链接查看进度，并且在初始化状态 ready 前不要继续组织范围发现或其他要求组织就绪的任务。
- `analyze-process-performance` 返回一个流程表单和时间窗口内的权威 BPA 流程分析数据。若返回鉴权或依赖错误，说明流程分析服务暂时不可用，不要编造数量或时长。
- `query-business-relationships` 返回结构级关系路径、关联字段和血缘调用建议。它本身不回答具体记录事实；用它判断是否以及如何调用 `trace-business-lineage`。
- `trace-business-lineage` 返回具体实例级血缘，并受当前用户访问边界限制。答案只能使用可见节点/字段；不要根据结构关系推断受限下游值。
- `search-actions` 返回简要业务动作摘要。将这些元数据只视为操作发现，不代表某条具体记录一定可被修改。
- `get-action` 返回一个当前业务动作定义。若返回 NOT_FOUND，重新调用 `search-actions`，不要猜替代组合。
- `prepare-action` 返回 `NEEDS_INPUT`、`READY` 或错误。`NEEDS_INPUT` 时只询问返回的缺失字段；`READY` 时先展示 `reviewMarkdown`，再考虑执行；不要改写提案值。
- `execute-action` 返回持久执行状态。成功响应可能包含资源链接。遇到 UNKNOWN、CONFLICTED、FAILED、EXPIRED、STALE 或 NOT_FOUND 时，不要自动重试；解释返回状态，并在适合时重新准备业务动作提案。

## 写入安全

日常业务创建、更新、删除、提交和审批走已发布动作。应用知识初始化与用户明确确认的管理员通知使用专用操作。

- 不要直接调用任意 CRUD、连接器 HTTP、SQL、表单写入或流程写入工具。
- 只有 `execute-action` 返回成功状态后，才能把提案视为最终成功的业务动作。
- `prepare-action` 返回提案后不要修改提案参数。
- 调用 `execute-action` 时只能使用 `prepare-action` 返回的精确 `proposalId` 和 `proposalHash`。
- 如果 `prepare-action` 表示无法执行或业务动作不受支持，报告预览或 `ACTION_NOT_SUPPORTED`，不要执行。

## 组合规则

- 复合请求中，应用/表单/结构发现使用元数据工具，主表行检索使用 `query-form-data`，单表分析使用 `query-aibi-data`，子行检索使用 `query-subtable-data`，应用管理员、当前用户任务、通讯录、表单权限、流程效率、结构关系、具体血缘或已发布业务动作使用辅助工具。无法由这些专用工具可靠完成的宜搭子任务要明确标注为暂不支持，其余结果继续交给千问办公完成。
- 例如“核对宜搭逾期跟进项并生成周报”，已解析的单表详情或统计用具体只读工具处理；如果核对步骤需要当前专用工具不支持的跨对象推理，说明该限制，仍可使用已取得的可靠结果生成周报。
- 如果结果被截断，优先使用返回的宜搭打开/导出链接，不要编造缺失行。
- 多个应用或指标都可能成立时，直接让用户选择，不要静默选择。
- `sources` 作为引用来源，`warnings` 在影响解读时作为用户可见提示。

## 流程与审批解释

流程定义用 `describe-process-definition`，自动化定义用 `describe-automation-definition`，某个流程实例的审批轨迹用 `describe-process-instance-approval-track`，“为什么由此人审批”用 `explain-approver-reason`。先读取对应 capabilities Schema，再从用户明确链接或前序真实结果取得所需标识；不要猜流程/实例/节点 ID。区分定义和实例轨迹，无法查看的节点或人员不要推断。
