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
- 逐 ID 修改用 `{"records":[{"formInstId":"FINST_A","data":{"textField_status":"跟进中"}},{"formInstId":"FINST_B","data":{"textField_status":"已完成"}}]}`。只写补丁，禁止整表覆盖子表。清空日期只传主表日期的 null，与其他字段分开。要求目标实例和当前表单版本一致。
- 指定 ID 删除用 `{"ids":["FINST_A","FINST_B"]}`。
- 条件修改用下方对象。条件删除去掉 data。与指定 ID 互斥。limit 是用户确认的上限，超限即停止。日期按业务时区换算为固定截止毫秒，展示截止日和时区。超过 30 天用严格 lt，正好 30 天与空日期不纳入。空值查询显式使用 is 和空字符串。多个条件需同时匹配。支持主表文本、数字、日期和选择字段，参见[条件指南](../../../references/query-condition-guide.md)。仅使用能逐条核实的条件，匹配不一致时停止。

```json
{
  "search":[{"key":"dateField_follow","type":"DOUBLE","componentName":"DateField","operator":"lt","value":1767196800000}],
  "timezone":"+08:00",
  "limit":100,
  "data":{"textField_status":"待激活"}
}
```

## 核对与确认

读取返回的 planFile，逐条核对 rows 中的目标 formInstId、原值 before、提交值 data 和 state。向用户说明代表性差异、总数 total、实际待写 ready、值相同 unchanged、原本不存在 absent 和删除范围，敏感值脱敏。零命中直接结束。未经授权不能执行。按明确确认的操作、数量和摘要执行，保留原文件、名称、别名参数。删除还需明确删除授权。只执行已冻结目标，预览后新匹配的数据不会加入。

```bash
openyida data batch-create form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file create.json --plan <plan> --confirm-count <total> --json
openyida data batch-update form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file update.json --plan <plan> --confirm-count <total> --json
openyida data batch-delete form APP_XXX FORM_XXX --expect-form-name 客户 --expect-form-type receipt --batch-file delete.json --plan <plan> --confirm-count <total> --confirm-batch-delete --json
```

## 回执与中断

读 receiptFile 的 rows。每条按 index、formInstId、state、sent、readbackVerified、errorCode 和 nextStep 核对。只有 verified 表示写入被接受且逐条核实。reconciled 仅表示当前结果相符，不能归因于本任务。sentNow 为本次请求条数。部分完成非零退出，向用户报告已更改范围及未核实目标。

- 仅查回执用原命令附加 `--plan <plan> --status`，去掉确认和恢复参数。
- 用户确认继续同一范围后，使用原执行命令加 `--resume`。先只读核对 pending，已完成、原本不存在、值相同项不重写，核对通过才继续 ready。
- 新增 ID 缺失或冲突、删除未收到成功响应、读取失败或结果不一致时停止。按可靠 ID、业务键与原生回执人工核查，勿猜测 ID 或新建重复记录。保留计划和回执。权限或原值冲突时，只为确认未执行的部分重新预览和确认。
- 本地回执保护同一计划，不提供跨记录回滚、跨设备去重和丢失回执后的重放保证。删除前再次读取，读取与删除之间仍可能有其他写入。需要服务端条件删除保证时停止。
