# 查询与分析

## 主表明细和统计

普通明细用 `query-form-data`；聚合、趋势、排行、服务端排序以及包含复合条件的分析问题用 `query-aibi-data`。先确定答案的一行代表记录、分组还是总体。

- `dataset_id` 接收表单搜索结果的 `id`。多表使用同应用已确认的 `dataset_ids`（1–5 个），两者不能同时传；关联和合法组合由服务端校验；替代计算遵守下方只读降级规则。
- `question` 保留完整筛选、时间、指标和分组意图。`metrics/dimensions` 只用结构中已确认的字段。
- 一次请求一个统计粒度。例如“按科目统计成绩，并给总体记录数和学生数”：分别请求科目分组和总体统计，两次均保留“本次考试”等全部条件。
- “人数/订单数”等实体计数先确认稳定标识。按姓名去重可能合并同名对象；只有用户明确要求不同姓名数量时才使用姓名去重。
- 比率、同比等若需要多个结果，事先规划同范围、可比较的分子分母或时间窗口；不能在服务端已禁止降级后改写问题继续取数。
- 分组结果只覆盖返回的分组。未出现的选项不能补成 0；失败结果中的 rows=[] 或 total_count=0 也不能当作真实零值。
- 优先让服务端过滤、统计和排序；需要本地计算时，按下方只读降级规则核实完整性和业务口径。

## 子表与父子表

先从结构中取得 `table_field` 和对应子字段。

- 一个明确父记录使用 `scope="parent_instance"` 和准确 `parent_instance_id`；跨父记录查询使用 `all_instances`。
- 所有主表条件放 `parent_filters`，所有子行条件放 `child_filters`。`question` 不替代结构化条件，字段投影也不等于筛选。
- `parent_fields` 仅支持 `all_instances`；`include_empty_parents=true` 也仅用于该范围。`parent_instance` 要展示主表字段时，使用同一父记录 ID 另行精确查询，不静默去掉用户要求的字段或扩大为全表。
- 单指标用 `aggregation`，多指标用 `aggregations`，二者互斥。多指标仅用于 all_instances，最多 20 项，必须有不同 `output_alias`、相同 `group_by`。
- `order_by` 仅支持 `all_instances`。按聚合值排序时，其中 `scope="aggregation"`、`field` 为准确输出别名。多排序键按用户要求顺序排列，优先一次请求取得可比较的多指标；替代计算不得把不同范围、截断结果拼成完整排名。
- `count` 指定 `field` 时按该稳定标识去重；不指定才是物理子表行数。
- 不把子表 Cube 单独传给 AIBI，也不混入多数据集；不扩展为额外外部主表关联。

`query-subtable-data` 没有 `page` 参数，不能照搬主表分页。`limit` 只是返回上限，结合结果的截断与范围字段判断完整性，不自行递增页码。

最小调用示例（ID 和字段须替换成真实返回值；业务条件按需完整追加）：

```bash
openyida ask query-subtable-data --data '{"question":"查询指定订单的明细行","form_id":"FORM-EXAMPLE","table_field":"tableField_example","scope":"parent_instance","parent_instance_id":"instance-from-result","limit":20}' --json
openyida ask query-subtable-data --data '{"question":"查询订单明细行","form_id":"FORM-EXAMPLE","table_field":"tableField_example","scope":"all_instances","limit":20}' --json
```

## 连续查询与失败

追加条件后重新构造完整请求，保留仍有效的原条件；返回的权限、分页和范围不能跨调用默认为继承。翻页沿用相同条件和后端游标。读取[结果与后续调用](result-contract.md)决定继续、澄清或停止。

`degrade_allowed=false` 时停止对应分析，不去掉 metrics/dimensions 重试，不拆条件、换工具或拉明细补算。服务端提供替代路径时按其限制执行；未提供路径的能力缺失，按下方规则评估只读替代。


## 只读降级

Ask 参数错误先根据 Schema 修正，不把误传 `page` 等错误当作能力缺失。确实缺少操作、依赖暂不可用或当前查询无法表达业务需求时，可以用已有官方只读命令（如 `openyida data query form`）和必要的本地过滤、计算完成任务。先读取同包 `yida-data-management` 技能及实际命令帮助；CLI 不自动切换命令。

- 沿用同一已验证身份与组织，仍由接口检查业务权限。权限拒绝、初始化未就绪、灰度未开放或明确 `degrade_allowed=false` 时，不换工具绕过；若返回 `fallback.allowed` 和指定路径，遵守其范围。
- 保留全部业务条件、时间范围和用户所需字段。接口不能完整表达条件时，先确认取得的数据足以覆盖该条件，再精确过滤；不能少传条件后直接把结果当答案。
- 分页读取直至有全量证据，检查截断、游标、重复记录与请求期间的数据变化。空页不一定结束。数据量过大、获取不全或范围不确定时，说明局部范围，不给全量总数或完整排名。
- 去重和关联使用稳定业务 ID、真实关系字段；区分主记录、子行、实体和分组粒度，避免重复计数。采用可复核的计算，不凭文本估算；只有完整成功查询才能确认零结果。
- 答复说明实际数据来源、筛选范围、是否本地计算及必要警告，不展示无关人员信息。业务结果正确不表示 Ask 链路已覆盖该能力；评测时分别记录。
- 每轮按当前需求重新选择操作；上一轮降级不表示后续都走旧查询命令。能力恢复后优先使用 Ask。
