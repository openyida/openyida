# 集成自动化草稿

设计器类型为 `logic_flow` 时，在公共规则之外遵守以下规则。

## 目标与基线

- 资源 ID 即当前自动化的 `processCode`。只修改这个自动化，不新建、复制或替换其他自动化。
- 触发表单、事件类型和触发条件以画布开始节点为准；用户没有明确要求时不改变触发语义。字段 ID 按触发表单只读查询。
- 离线编译自动化节点需要应用 ID；草稿模式下 `process draft` 默认使用宿主声明的 `appType`，不要传入其他应用。

## 插入工作通知

替换示例中的标题、正文和已核实的接收人，把整个数组交给 `openyida process draft --data-file <changes.json>`。示例把节点追加到主干的结束节点前。已有明确插入位置时，把 `afterId` 或 `parentId` 写在 `insert` 操作里。

```json
[
  {
    "op": "insert",
    "nodes": [
      {
        "type": "sendMessage",
        "name": "工作通知",
        "title": "申请已提交",
        "content": "请查看申请详情",
        "toUsers": [{ "userId": "<已核实的 userId>", "userName": "<成员姓名>" }]
      }
    ]
  }
]
```

- `type`、`title`、`content` 和接收人字段都直接放在 `nodes` 数组里的节点对象中。接收人至少提供一类，可以是 `toUsers`、`toRoles` 或 `userFields`。角色、表单成员字段和更多选项见[通知节点](../../yida-flow-node-config/references/notifications.md)。
- 遇到 `FLOW_DRAFT_INVALID_FIELDS`，根据 `details.field` 和 `details.allowedFields` 修正对应层级后重试一次。仍失败时说明 CLI 返回的错误和当前草稿状态。

## 配置规则

- 其他节点和高级选项加载 `yida-flow-node-config`，按类别只读需要的参考。触发设置读[触发设置](../../yida-integration/references/triggers.md)，查看已有画布结构时读[原生节点结构](../../yida-integration/references/integration-node-schemas.md)。`process draft` 的输入使用业务操作和节点字段，由 CLI 生成原生结构。公式加载 `yida-formula`。
- 自动化没有审批、办理、抄送等人工节点；需要审批时使用发起审批节点调用目标流程，在目标流程中配置审批人。
- 当前草稿不支持删除数据、邮件、卡片、代码和 AI 节点。平台设计器有该节点不代表草稿可生成；用户要求时说明缺口，不改用其他节点或改变语义。
- 连接器节点的动作和输入只能来自只读发现的真实 schema，不自行声明字段；凭据不写入节点参数。
- 增量修改时保留其他节点已有的配置，只改用户要求的节点。
- 更新数据和循环可通过节点 ID 或唯一名称引用可见的上游查询。移动或删除查询时，在同一批次内修正引用。整条自动化最多包含一个循环。编译子表查询缺少 Schema 时，草稿会返回诊断。

## 变更操作

- `process draft` 接收有序的业务操作数组：`insert`（新增）、`update`（改属性）、`move`（移动）、`remove`（删除）、`replace_flow`（从空白画布搭建或整图替换）。OpenYida 负责编译和校验完整原生画布，只提交业务操作，不提交原生 Schema、任意 props 或 JSON Patch。
- `insert` 和 `move` 可用 `parentId` 指定条件或并行分支（省略则在主干），`afterId` 指定同一分支或主干中的前一个节点（省略则追加到末尾或终点前）。
- 宿主声明的选中节点用于理解“这个节点”等指代，不限制其他位置的增删移；标记为 opaque 或不可编辑的节点保持原样。
