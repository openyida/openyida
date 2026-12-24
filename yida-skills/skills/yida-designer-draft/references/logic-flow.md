# 集成自动化草稿

设计器类型为 `logic_flow` 时，在公共规则之外遵守以下规则。

## 目标与基线

- 资源 ID 即当前自动化的 `processCode`。只修改这个自动化，不新建、复制或替换其他自动化。
- 触发表单、事件类型和触发条件以画布开始节点为准；用户没有明确要求时不改变触发语义。字段 ID 按触发表单只读查询。
- 离线编译自动化节点需要应用 ID；草稿模式下 `process draft` 默认使用宿主声明的 `appType`，不要传入其他应用。

## 配置规则

- 其他节点和高级选项加载 `yida-flow-node-config`，按类别只读需要的参考。触发设置读[触发设置](../../yida-integration/references/triggers.md)，查看已有画布结构时读[原生节点结构](../../yida-integration/references/integration-node-schemas.md)。`process draft` 的输入使用业务操作和节点字段，由 CLI 生成原生结构。公式加载 `yida-formula`。
- 自动化没有审批、办理、抄送等人工节点；需要审批时使用发起审批节点调用目标流程，在目标流程中配置审批人。
- 支持 AI 大模型（`aiSingleStep`）与 AI Agent（`aiPlusAgent`）节点，底层统一编译为 `AIExecutor`；配置前先运行 `openyida integration ai-options <appType> --json` 获取真实 `model` 与 `agentRef`，并至少声明 1 个 `outputs` 输出字段。AI Agent 的 `builtinTools`（`yida_query_data`）须使用当前应用内的真实普通/流程表单 `formUuid`。详细字段见[扩展执行](../../yida-flow-node-config/references/extensions.md)。
- AI 提示词用 `${字段ID}` 引用触发表单，用 `${查询节点ID或别名.字段ID}` 引用查询结果。引用上游 AI 大模型或 AI Agent 时，把节点 ID 和输出 `fieldId` 用下划线连接，整体放进同一对花括号。例如 `${node_abc_risk_summary}`。同批新建节点可写 `${risk_check_risk_summary}`，其中 `risk_check` 是上游别名，`risk_summary` 是它声明的输出。
- 当前草稿不支持删除数据、邮件、卡片和代码节点（以及旧版连接流式 `AINode`）。平台设计器有该节点不代表草稿可生成；用户要求时说明缺口，不改用其他节点或改变语义。
- 连接器节点的动作和输入只能来自只读发现的真实 schema，不自行声明字段；凭据不写入节点参数。
- 增量修改时保留其他节点已有的配置，只改用户要求的节点。
- 更新数据和循环可通过节点 ID 或唯一名称引用可见的上游查询。移动或删除查询时，在同一批次内修正引用。整条自动化最多包含一个循环。编译子表查询缺少 Schema 时，草稿会返回诊断。
