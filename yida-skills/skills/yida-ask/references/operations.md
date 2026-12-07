# 操作选择

操作名称用于 `openyida ask <operation>`，参数和可用性以 `openyida ask capabilities <operation> --json` 为准。每次只加载当前任务相关说明。

## 先定位真实资源

- 应用搜索用 `object_type="application"`（也支持 `app`）；表单搜索用 `form`。没有 `dataset` 对象类型。
- 表单结果中的 `id` 就是 `form_id` / `dataset_id`；同一结果的 `app_id` / `app_type` 是所属应用。不要从名称编造 ID。
- 指定应用的表单搜索使用 `filters=[{"field":"app_type","operator":"eq","value":"已确认的应用ID"}]`；多个应用分别查询，不在一个 AND 条件组中并列多个 app_type。
- 字段、TableField、选项或类型未明确时调用 `describe-yida-platform-object`。用户已明确提供的资源 URL 可提取唯一标识，执行时仍由服务端验证。
- 应用搜索按[应用名称定位确认规则](../../../references/resource-context.md#仅凭应用名称定位时的确认)处理：多个不同应用先提问并等待用户选择，单个近似名称也不代选。姓名先用 `search-contacts` 解析，只有明确结果的 canonical user_id 才用于过滤。
- “我的应用”等范围按当前服务端支持的用户态搜索说明执行，不将“我有权访问”自行缩窄为“我创建”。

## 操作目录

| 需求 | 操作 | 关键边界 |
|---|---|---|
| 应用、表单发现 | `search-yida-platform-objects` | 不查询业务记录；完整保留范围过滤 |
| 字段和结构 | `describe-yida-platform-object` | 应用和表单来自同一资源 |
| 普通主表明细 | `query-form-data` | 明确筛选、字段和分页；不代替聚合 |
| 统计、趋势、排名、多表分析 | `query-aibi-data` | 读取[查询与分析](query-analysis.md) |
| 子表行、父子表聚合 | `query-subtable-data` | 读取[查询与分析](query-analysis.md) |
| 部门定位、成员与任职 | `query-organization-directory` | 读取[人员部门与业务关系](subjects-relations.md) |
| 指定人员关联业务 | `query-yida-person-instances` | 返回记录定位，非统计结果 |
| 指定部门关联业务 | `query-yida-department-instances` | 服务端解析成员，明确业务角色 |
| 跨表记录集合与路径 | `query-graph-context` | 定位与路径，具体字段另行精确查询 |
| 表单结构关系 | `query-business-relationships` | 区分字段引用与行为影响 |
| 单条记录来源或影响 | `trace-business-lineage` | 方向基于真实关系，开放来源问题优先 upstream |
| 流程节点和规则 | `describe-process-definition` | process_code 是定义代码，不是实例 ID |
| 自动化触发和步骤 | `describe-automation-definition` | 解释定义，不证明实际执行 |
| 实例实际审批经过 | `describe-process-instance-approval-track` | 使用真实 process_instance_id |
| 为什么由某人审批 | `explain-approver-reason` | 仅明确问“我”时省略目标；其他人使用 user_ids；TASK_NOT_FOUND 回查轨迹 |
| 应用管理员 | `query-app-managers` | 查询不等于已联系或获得权限 |
| 本人待办等任务 | `my-tasks` | tab: todo/done/created/notify；保留 resource.display_markdown |
| 按姓名等查人 | `search-contacts` | AMBIGUOUS 需澄清；NO_RESULTS 不猜身份 |
| 某人表单权限 | `calc-form-permission-tool` | user_id 仅为被查询人，不是操作人 |
| 流程效率 | `analyze-process-performance` | process_code、analysis_type、time_range_days；不外推样本 |
| 可办理动作发现 | `search-actions` | 应用/表单等范围是硬过滤 |
| 动作输入要求 | `get-action` | 精确 release_uid/action_code；NOT_FOUND 重新发现 |
| 准备办理提案 | `prepare-action` | 持久化提案，不执行业务写入 |
| 执行已确认提案 | `execute-action` | 原始 proposal_id/hash + --confirm；遵循主技能确认流程 |
| 问办就绪状态 | `get-yida-ask-initialization-status` | 普通查询先消费后端预检，不重复预检 |
| 显式初始化应用 | `initialize-yida-app` | 用户明确选择的应用；初始化未完成不能继续依赖查询 |
| 通知初始化管理员 | `notify-yida-ask-initialization-admin` | 用户选择候选并确认；仅代表通知投递 |
| 开通、使用、建应用权限 | `check-yida-use-and-app-create` | 展示首个阻断项 |
| 权限申请 | `request-yida-use-or-app-create` | self_service=true，用户选择候选且明确确认 |
| 申请处理结果 | `check-yida-request-status` | 原 request_id/blocker_type，不持续轮询 |

只有实际需要对应能力时才读取该操作的 capabilities。附件正文、知识文档和报告制作由已有相应能力承接，不把它们描述成 ask 的操作。
