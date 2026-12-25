# 流程操作与管理员转交

## 本人审批操作

先运行 `openyida process action <appType> <formUuid> <processInstId> --json`。核对登录身份、申请单及活动，查看 `allowed`、`taskId`、`candidates`、`route` 和 `positions`。只对已保存数据操作，CLI 无法读取其他浏览器标签页的未保存修改。审批人操作使用本人真实 taskId 字符串和意见。不可猜 ID、代签、升级到管理员身份或传入表单变更。

以下示例共用上面的命令和三个位置参数，追加表中参数及 `--dry-run`。

| 操作 | 预览参数 |
| --- | --- |
| 发起人撤回 | `--action withdraw`。仅本人发起且允许撤销的运行单，发起后 15 秒内停止。撤回永久结束申请并取消活动待办 |
| 转交 | `--action transfer --task-id <id> --remark <理由> --to-user-id <userId>`。本人待办将转给另一成员 |
| 退回上游 | `--action return --task-id <id> --remark <意见> --target-activity-id <候选id>`。会重建上游审批任务 |
| 退回发起人 | `--action return --task-id <id> --remark <意见> --target-activity-id sid-restartevent --route restart`。restart 重新依次审批，resume 修改后回原审批节点。按当前返回的路线选择，route 为 c 且选择 restart 时另传 `--trigger-rule yes` 或 `--trigger-rule no`，先确认是否触发规则 |
| 加签 | `--action add-sign --task-id <id> --remark <意见> --position before --to-user-id <userId>`。after 表示后签。仅开放多人时可用逗号传入至多十个不同的同组织成员，排除本人。独立多人加签必须另传 `--multi-approve all`（会签）或 `--multi-approve or`（或签） |

展示预览的单号、节点、当前办理人、目标、意见、待办与通知影响，请用户逐单明确确认。同一目录、身份和环境，五分钟内保留完全相同的动作参数，把 `--dry-run` 换为 `--apply <fingerprint> --confirm`。只确认当前预览。指纹失效先重新预览和确认。

后加签返回 `WAITING_FOR_ORIGINAL_APPROVAL` 表示平台已登记目标成员，原审批任务仍在办理。此时不能宣称已派单。等原办理人完成审批后用原回执只读核验，禁止重新加签。

仅在 `readbackVerified=true` 时认定已核验。超时、受理后待办未更新或后签尚未轮到，使用原三个位置参数加 `--verify <receipt>`，不再发起操作。若返回 `ORIGINATOR_EDIT_CHECK_REQUIRED`，请发起人以自己身份使用原三个位置参数及错误详情的 nextStep 参数核实新修改入口与对应历史。重新审批按原任务 `--verify-return <退回前taskId>` 核实，修改后续审用 `--verify-return record-<退回记录ID>` 核对原生 BACK 待办。发起人无需经办人的本地回执。此独立只读结果仅证明退回和可编辑状态，重新提交后的实际派单另查。

## 管理员入口

现有 `data query form/process` 列表接口保持不变。以下接口属于管理员任务操作，不使用浏览器 Cookie 或抓包中的 CSRF token；复用 CLI token session和环境 baseUrl。`byManager=true` 不授予管理员权限，平台仍校验当前身份。

## 查询指定流程任务

`openyida data query process-tasks <appType> --process-inst-id <processInstanceId> --json`

- GET `/dingtalk/web/<appType>/query/formProcInstData/getInstTaskDatas.json`
- `_api=DataManage.getInstTasks`，`procInstId=<processInstanceId>`。
- 成功响应 `content` 为任务数组，空数组表示未查到任务；查询失败不能当成无任务。
- 每条任务 `processInstanceId` 必须等于目标实例，`id` 必须是正整数，重复 ID 或不合法结构停止操作。
- CLI 保留原始任务字段，并新增字符串 `taskId`，由 `id` 转换；不会解析任务 URL。

| 返回字段 | 含义 |
| --- | --- |
| `id` / `taskId` | 转交目标任务 ID |
| `status` | 仅 `RUNNING` 可转交 |
| `activityCode` / `groupName` | 所属节点 / 节点名称 |
| `actualActionerId` / `actualActionerDisplayName` | 当前实际处理人 |
| `originalActionerId` | 原始处理人，不用于验证转交后的接收人 |
| `taskGroupId` | 任务组标识，不是任务 ID |

## 管理员转交

```bash
openyida data transfer task APP_xxx --process-inst-id <processInstanceId> --form-uuid FORM-xxx --to-user-id <真实接收人userId> --expect-form-name <真实表单名称> --expect-form-type process --task-id <taskId> [--remark '用户说明的理由'] --dry-run --json
```

- 默认只预览。核对应用管理员权限后采用上面的单条确认和只读复核流程。旧脚本不再直接写入。
- POST `/dingtalk/web/<appType>/query/instance/redirectTask.json`。
- `_api=DataManage.redirectTask`；表单编码参数为 `taskId`、`procInstId`、`nowActionerId`（接收人）、`remark`、`byManager=true`。
- 用户未说明理由时，省略可选参数 `--remark`，CLI 默认备注为“转交”；用户说明理由时，原样传入 `--remark`，不添加前缀或自行编写理由。显式空备注或只有 `--remark` 没有值属于参数错误。
- 写前校验资源名称、类型及实例归属，再重查任务。只有一个运行任务时可省略 taskId；多个运行任务必须明确选择，禁止默认选择第一条。
- 不修改业务字段，不需要为转交准备 data-json/data-file 或字段映射；接收人必须来自用户明确指定或真实通讯录解析，不得编造。
- 接收人已是该任务的实际处理人时，返回 `ALREADY_ASSIGNED`、`mutationPerformed=false`，不提交转交。
- 单次提交，不因登录刷新、网络超时或空响应自动重放。`success=true/content=null` 是正常受理响应。

## 回读与结果

受理后立即重新查该流程任务及同操作人、任务和节点的新增转交历史。还需以下证据之一才算转交已验证：

1. 原 taskId 仍为 RUNNING，且 `actualActionerId` 等于接收人；或
2. 原任务不再运行，且同 `activityCode/taskGroupId` 出现唯一新增 RUNNING 任务，实际处理人为接收人。已有并行任务、仅 originalActionerId 匹配、旧任务消失但无新任务，都不足以证明成功。

| 结果 | 行为 |
| --- | --- |
| `TRANSFERRED` | `transferred=true`、`mutationAccepted=true`、`readbackVerified=true`；输出原 taskId 与 currentTaskId |
| `ALREADY_ASSIGNED` | `transferred=false`、`readbackVerified=true`，无需转交写入 |
| `REJECTED` | 平台明确拒绝，报告错误，核对权限与任务状态 |
| `RESULT_UNKNOWN` | 提交超时、鉴权异常、非 JSON 等；仅按 details.nextStep 只读回查，禁止自动重放 |
| `UNVERIFIED` | 已受理但回读失败或不能确认接收人；仅按 details.nextStep 只读回查，禁止自动重放 |

不得把命令退出成功、旧任务消失、列表 actionerId 为空或仅接口受理当作转交验收通过。不能证明结果时如实报告，不改用一次性脚本或浏览器请求绕过 CLI。
