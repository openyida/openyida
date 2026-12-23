# 普通表单批量业务数据

先确认操作、应用、普通表单、名称、目标范围及上限。每批只处理一张表的一种动作，最多 1,000 条。在本地 CLI 使用当前身份，核对批量及逐条权限。输入写入本地私有 JSON 文件，计划和回执存放于用户目录 `~/.openyida/data-batches`。受管运行无法安全访问这些私有文件，须使用普通本地 CLI。

## 预览

下列命令默认预览，业务零写入。字段可使用真实字段 ID，传 `--resolve-aliases` 时也可用已配置的别名。写入日期用毫秒整数。

```bash
openyida data batch-create form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file create.json --json
openyida data batch-update form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file update.json --json
openyida data batch-delete form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file delete.json --json
```

- 新增用 `{"records":[{"textField_code":"A"},{"textField_code":"B"}],"businessKey":"textField_code"}`。可选 businessKey 只检查本批业务键是否为空或重复。按输入索引从 0 开始保存，不按相似内容合并。
- 原生批改用 Excel 条件匹配，可按行写不同值。输入示例为 `{"matchBy":"textField_code","records":[{"formInstId":"FINST_A","data":{"textField_status":"跟进中"}},{"formInstId":"FINST_B","data":{"textField_status":"已完成"}}]}`。matchBy 选用唯一、稳定、可核实的单行文本字段，不能同时修改此字段。匹配键和更新值必须为非空单行文本，避免公式前缀、首尾空白和控制字符。CLI 按相同字段组合生成工作簿，每组至多 100 行。原生修改按业务键执行，预览后仍有并发换绑风险。应用需要开启关联、校验或消息联动时停止，当前请求使用关闭选项。
- 无唯一键、需要精确 ID 或其他补丁类型，用户明确同意后用 `--execution per-record`，输入移除 matchBy。告知请求次数，重新预览。禁止原生失败后自动切换。只写补丁，禁止整表覆盖子表。清空日期只传主表日期的 null，与其他字段分开。要求目标实例和当前表单版本一致。
- 指定 ID 删除用 `{"ids":["FINST_A","FINST_B"]}`。
- 条件修改用下方对象。条件删除去掉 matchBy 和 data。与指定 ID 互斥。limit 是用户确认的上限，超限即停止。日期按业务时区换算为固定截止毫秒，展示截止日和时区。超过 30 天用严格 lt，正好 30 天与空日期不纳入。空值查询显式使用 is 和空字符串。多个条件需同时匹配。支持主表文本、数字、日期和选择字段，参见[条件指南](../../../references/query-condition-guide.md)。仅使用能逐条核实的条件，匹配不一致时停止。

```json
{
  "matchBy":"textField_code",
  "search":[{"key":"dateField_follow","type":"DOUBLE","componentName":"DateField","operator":"lt","value":1767196800000}],
  "timezone":"+08:00",
  "limit":100,
  "data":{"textField_status":"待激活"}
}
```

## 必须由用户确认

1. 首次调用只做本地预览和平台读取，不传文件。读 `planFile` 的完整清单，展示组织和应用、表名与 ID、筛选范围和时区、原值及目标值样例、计划总数 `total`、待写 `counts.ready`、跳过的无变化或已不存在数量、执行方式、任务数和不可撤销风险。提供可核查的全部目标 ID 清单，展示时脱敏。没有待写项直接结束。
2. 原生批改必须先说明会上传哪些行、匹配键和目标列，上传文件留在当前宜搭环境，确认是否同意。用户明确同意后才传 `--confirm-upload`。这一步只上传和预览匹配，不提交业务修改。检查每组 `matches`，每行必须只命中一条。向用户展示匹配结果、规则联动关闭、异步执行、期间可能限制其他写入及无法撤销的风险。
3. 再询问是否确认修改这 N 条，取得用户对操作和实际数量的明确确认才传 `--confirm-batch-update N`。逐条模式同样确认写入。删除前展示完整 ID 清单及关联影响，说明无法保证恢复，要求用户回复“确认删除这 N 条记录”或等价的明确动作及数量，再传删除专用标志及数量。
4. 原始意图、泛泛回复、沉默、批准上传、其他批次或旧范围的授权均不能代替本次写入确认。AI 不得自行授权、补齐确认参数、伪造用户回答或拆成单条命令绕过确认。收到取消立即停止。身份、输入、范围、原值或匹配数变化时停止，重新预览并取得新确认。
5. 每个阶段沿用相同操作、原文件、表名、别名及执行方式。以下命令需逐步授权，禁止串联执行。`TOTAL` 是原计划目标总数，`N` 是本次实际待传或待写数，`PLAN` 取自本次预览。新增也须先确认。

```bash
openyida data batch-create form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file create.json --plan PLAN --confirm-count TOTAL --json
openyida data batch-update form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file update.json --plan PLAN --confirm-upload N --json
openyida data batch-update form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file update.json --plan PLAN --confirm-count TOTAL --confirm-batch-update N --json
openyida data batch-delete form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file delete.json --plan PLAN --confirm-count TOTAL --confirm-batch-delete --confirm-delete-count N --json
```

## 回执和中断

- 用原命令附 `--plan PLAN --status`，移除所有确认及恢复参数。核对原生修改任务和逐实例结果，或读取逐条执行的本地回执。`sentNow` 为本次业务写请求数，`dispatched` 为已发记录数。`verified` 只统计核验通过的行，`reconciled` 只说明现状相符。查 `receiptFile` 的行状态和下一步，不向用户输出私有文件链接、票据或原始回执。
- 收到 `DATA_BATCH_PENDING` 表示平台已受理，结果尚未核实。向用户报告待核实，稍后仅用 `--status` 查询，不能重发或宣布失败。
- 异步任务尚不可见、部分失败、结果未知、权限变化或回读失败时不得报成功。先查询原任务，不得重放、换入口写或猜测最新任务。明确失败的目标单独重新计划。保留本地回执，跨设备和丢失回执不保证去重。
- 恢复前再次核实已发范围并展示剩余清单，明确确认后才在执行命令增加 `--resume`，使用原总数和当前待写数。已发部分只读核验。旧版修改和删除计划只能查状态，写入必须重新预览。平台不提供跨记录回滚保证，严格要求服务端条件删除时停止。
