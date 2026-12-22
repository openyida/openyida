# 局部修改已发布审批流程

使用当前身份的本地 CLI。按表单核实唯一发布版本。先读节点清单，用节点 ID、上级路径和名称共同核实目标。相同名称不能代替 ID。

```bash
openyida process edit APP_XXX FORM_XXX --dry-run --json
openyida process edit APP_XXX FORM_XXX --patch-file edit.json --dry-run --json
```

从返回的 `nodes` 中取得 `nodeId`，修改条件时同时取 `rules[].ruleId`。准备 UTF-8 JSON 数组，每个原节点最多出现一次。下例只选用用户明确要求的项，替换全部示例标识。

```json
[
  {"op":"approver","nodeId":"approvalA","actor":{"kind":"directLeader","level":1}},
  {"op":"mode","nodeId":"approvalB","mode":"or"},
  {"op":"condition","nodeId":"branchA","ruleId":"item-xxx","operator":"Bigger","value":500},
  {"op":"carbon","nodeId":"ccA","actor":{"kind":"user","userIds":["USER_ID"]}},
  {"op":"insertApprovalAfter","nodeId":"approvalC","name":"财务复核","actor":"originator"},
  {"op":"removeApproval","nodeId":"approvalD"}
]
```

- `actor` 为 `"originator"` 或指定成员对象。成员使用真实 ID，写前按通讯录精确核对。普通审批节点还可用 `directLeader`（直属主管）、`deptLeader`（部门主管），`level` 从 1 起。指定成员可同时给 `mode`，`all` 会签、`or` 或签。单独改模式适用于固定成员审批或多人审批节点。
- `condition` 修改非默认分支的一条直接字面量规则，保留原字段和其他条件。数值用 JSON 数字，支持 Equal、NotEqual、Bigger、BiggerOrEqual、Lesser、LesserOrEqual。单行文本用非空字符串，支持 Equal、NotEqual、Contains、NotContain。省略 operator 时保留原操作符。
- 在发起、普通审批、办理或抄送节点后插入普通审批。删除仅限没有子节点、没有其他引用的普通审批。核实每个删除目标、后续路径及对审批控制的影响，明确确认后保存。
- 展示 `changes`、版本与实际差异。无变化时结束。确认修改后使用同一文件和预览返回的 `viewFingerprint` 保存。保存需本机可解析 Playwright 与 Chromium，原生设计器编译阶段拦截保存请求，核对编译结果后单独建立草稿。
- 草稿核对通过后，展示草稿 ID 和差异，取得发布授权才用 `draft.processId` 与 `publishFingerprint` 发布。不要使用预览摘要发布。

```bash
openyida process edit APP_XXX FORM_XXX --patch-file edit.json --save --expect VIEW_HASH --json
openyida process edit APP_XXX FORM_XXX --patch-file edit.json --publish DRAFT_ID --expect PUBLISH_HASH --json
```

版本、人员、文件或草稿有变化时重新预览。与其他编辑者协调暂停并发修改。结果不明按回执阶段和草稿 ID 先查版本，不重放写入。发布回读证明定义一致，实际派单按授权样本查询 `data query process-tasks`，核对旧单与新单各自路径。
