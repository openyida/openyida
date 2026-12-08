# 审批流程草稿

设计器类型为 `approval_flow` 时，在公共规则之外遵守以下规则。

## 目标与基线

- 资源 ID 即当前流程的 `processCode`，绑定表单为画布中的 `bindingForm`。只修改这个流程，不新建流程表单，不切换或替换流程。
- 画布摘要只包含节点结构，不包含完整表单字段。配置字段权限或条件时，按 `bindingForm` 只读查询字段 ID。

## 配置规则

- 节点类型、人员、条件分支、字段权限和操作按钮的结构加载 `yida-flow-node-config`，按类别只读需要的参考；公式加载 `yida-formula`。
- **整图搭建**（从空白画布生成或整体重画）时，遵守 [AI 流程生成规范](../../yida-process-rule/references/process-ai-rules.md)，包括字段权限覆盖、回退跳转规则和分支嵌套层数；完整业务示例见[流程示例](../../yida-process-rule/references/examples.md)。
- **增量修改**（新增、修改、移动或删除个别节点）时，保留其他节点已有的人员、字段权限、按钮和跳转规则，只为新增或被修改的节点按职责配置。
- 部分更新按钮时只传需要调整的按钮。删除跳转目标时，在同一批变更里一并更新引用它的跳转规则。
- 发起节点只支持修改字段权限，不改名称和描述；结束节点保持原样。
- 标记为 opaque 或不可编辑的高级节点（如连接器、子流程、代码、AI 节点）保持原样，不修改、不删除；使用官方组件高级配置时先读[官方组件节点规则](../../yida-process-rule/references/official-component-nodes.md)。
- 指定成员必须同时提供真实 `id` 和 `name`；用户指向本人时使用当前编辑人。

## 变更操作

- `process draft` 接收有序的业务操作数组：`insert`（新增）、`update`（改属性）、`move`（移动）、`remove`（删除）、`replace_flow`（从空白画布搭建或整图替换）、`update_global_setting`（改全局设置）。OpenYida 负责编译和校验完整原生画布，只提交业务操作，不提交原生 Schema、任意 props 或 JSON Patch。
- `insert` 和 `move` 可用 `parentId` 指定条件或并行分支（省略则在主干），`afterId` 指定同一分支或主干中的前一个节点（省略则追加到末尾或终点前）。
- 宿主声明的选中节点用于理解“这个节点”等指代，不限制其他位置的增删移；标记为 opaque 或不可编辑的节点保持原样。
