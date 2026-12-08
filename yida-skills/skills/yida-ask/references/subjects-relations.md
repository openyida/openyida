# 人员、部门和业务关系

## 主体定位

- 按姓名找人用 `search-contacts`；部门用 `query-organization-directory` 的 search_departments。候选不唯一先澄清。
- “我们部门”先 get_person_departments；省略 user_ids 表示当前用户。多任职不能擅自选择，任职不能推断为管理范围。
- 目录支持 search_departments、get_departments、list_child_departments、list_department_members、get_person_departments。详情使用 department_ids，即使只有一个部门。
- 目录仅提供当前可见范围，不是历史组织快照。page_size 最大 200，批量最多 100 个 ID。搜索续页需同时传 nextCursor 和 searchUuid；空页仍检查 hasMore。
- 不自动读取全企业，不把部门成员名单传给人员查询或拼进分析问题。部门业务范围交给服务端解析。

## 主体关联记录与分析

明确人员/部门在业务里的角色，区分业务人员字段、部门字段、提交人和提交时部门。

- `query-yida-person-instances` 使用 `user_ids`（1–100 个明确目标，即使只有一人也传数组），匹配其中任一人。person_field 使用实际人员字段；originator 不传角色字段。
- `query-yida-department-instances` 使用 department_id 和 relation_mode：department_field、member_field、member_originator 或 submission_department。include_descendants 明确控制子部门；系统提交关系不带业务角色字段。
- 人员/部门记录查询每页最多 50 个定位信息。保留所有业务 filters、逻辑关系、主体和角色；不要自行展开成员逐个调用。成员范围最多 1000 人，递归范围最多 1000 部门，分页不能绕过限制。
- 统计主体关联数据使用 AIBI 的 `subject_scope`：kind、dataset_id、role_field_id、relation_mode，以及 user_ids 或 department_id。部门成员关联须声明 membership_time=current；这些字段表达查询对象，不能改变鉴权身份。
- 读取返回记录的具体字段时，使用 item.appId/item.formId 和 `filters=[{"field":"formInstanceId","operator":"eq","value":item.instanceId}]`。新的主表查询不会继承上一调用的人员或部门范围，不能省略记录 ID。

## 结构关系、血缘与记录集合

- `query-business-relationships` 解释实体结构。只有整条关系链为 ONTOLOGY_RELATION 时，sourceField 为引用方、targetField 为被引用方；BEHAVIOR_EFFECT 不能当作字段引用。
- `trace-business-lineage` 追踪已定位的单条记录。引用方找被引用方用 upstream，反向用 downstream；来源、根因等开放问题优先 upstream，不按业务时间或语句顺序猜方向。
- `query-graph-context` 查询跨表记录集合。entry_entity 和 target_entity 来自已定位实体；entry_filters 仅能过滤入口，最多 8 个 AND 条件、3 跳。不能删除用户要求的目标/中间实体条件以凑可执行请求。
- 路径歧义时从返回候选中选择，path_id 只能使用返回的 pathId；后续分页保持全部条件与所选路径。
- 图结果是授权记录定位和路径，不等于完整业务字段。按返回定位逐条精确读取，不从关系结构推断不可见记录值。
- 只有结果明确给出 fallback.allowed=true 时，才使用返回推荐工具并重建完整范围；图服务不可用不是任意换工具取数的许可。
