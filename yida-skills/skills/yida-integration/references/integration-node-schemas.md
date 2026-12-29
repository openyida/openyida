# 集成&自动化节点 JSON 结构详解

> 本文档是 `yida-integration` 技能的参考文档，描述各节点的完整 JSON 结构。
> 编写逻辑流定义前必须参考本文档，节点格式复杂且易出错。

## 节点类型速查

| 节点名称 | `json` 中的 `type` | `viewJson` 中的 `componentName` |
| --- | --- | --- |
| 触发节点 | `trigger` | `StartNode` |
| 消息通知节点 | `sendMessage` | `SendMessageNode` |
| 新增数据节点（单条或批量） | `dataCreate` | `AddDataNode` |
| 获取单条数据节点 | `dataRetrieve` | `GetSingleDataNode` |
| 更新数据节点 | `dataUpdate` | `UpdateDataNode` |
| 删除数据节点 | `dataDelete` | `DeleteDataNode` |
| 调用连接器节点 | `innerConnector` / `httpConnector` | `ConnectorNode` |
| 发起审批节点 | `initiateApproval` | `InitiateApprovalNode` |
| AI 大模型 / AI Agent 节点 | `AIPlusExecutor` | `AIPlusExecutor` |
| 条件分支容器 | `route` | `ConditionContainer` |
| 条件分支子节点 | `condition` | `ConditionNode` |
| 结束节点 | `finish` | `EndNode` |

## 典型链路示例

**最简通知流（3 个节点）：**
```
trigger → sendMessage → finish
```

**跨表查询后通知（4 个节点）：**
```
trigger → dataRetrieve → sendMessage → finish
```

**复杂流（含新增、查询、条件分支、更新/新增）：**
```
trigger
  → sendMessage（通知）
  → dataCreate（新增表单B数据）
  → dataRetrieve（获取表单C单条数据）
  → route（条件分支）
      ├─ condition（条件1：C有数据）→ dataUpdate（更新C的字段）→ finish
      └─ condition（其他情况，isDefault=true）→ dataCreate（新增C数据）→ finish
```

---

## 各节点 JSON 结构详解

### 触发节点（trigger）

```json
{
  "type": "trigger",
  "nodeId": "node_xxx",
  "nextId": ["node_yyy"],
  "props": {
    "inputs": {
      "formEventType": ["insert"],
      "formUuid": "FORM-XXX",
      "conditions": null,
      "activityAction": [],
      "triggerFormEventRecursively": false
    },
    "triggerType": "FormEvent"
  }
}
```

- `formEventType`：触发事件数组，可选值：`insert`（新增）、`update`（修改）、`delete`（删除）、`comment`（评论）
- `triggerFormEventRecursively`：默认 `false`；仅在显式开启递归触发时设为 `true`

---

### 消息通知节点（sendMessage）

```json
{
  "type": "sendMessage",
  "nodeId": "node_xxx",
  "props": {
    "messageType": "NORMAL",
    "messageInfo": {
      "title": "标题：#{textField_abc-TextField}#",
      "content": "内容：#{textField_xyz-TextField}#",
      "buttons": [
        {
          "name": "查看详情",
          "type": "commit",
          "value": "//yidalogin.aliwork.com/{appType}/formDetail/{formUuid}?formInstId=${formInstId}&isRenderNav=false",
          "buttonUuid": "button-XXXX"
        }
      ]
    },
    "appType": "APP_XXX",
    "toRoles": [],
    "toUsers": [
      { "userId": "0162193625672514", "userName": "张三" }
    ],
    "userFields": ["employeeField_abc"]
  }
}
```

- `toUsers`：指定接收人（userId + userName），可为空数组
- `toRoles`：指定角色（`roleCode` + `roleName`）；NORMAL 消息可与成员、成员字段同时使用。自动化 spec 直接在节点上配置，完整格式加载 `use_skill("yida-flow-node-config", "消息通知指定角色")`。
- `userFields`：引用触发表单中的成员字段 ID，该字段的值也会收到通知
- 标题/内容中引用字段变量格式：`#{fieldId-ComponentType}#`（注意带组件类型后缀）
- 按钮 URL 中用 `${formInstId}` 引用当前触发的表单实例 ID

---

### 新增数据节点（dataCreate）

```json
{
  "type": "dataCreate",
  "nodeId": "node_xxx",
  "props": {
    "formUuid": "FORM-目标表单",
    "appType": "APP_XXX",
    "subFormUuid": "",
    "insertType": "form",
    "type": "single",
    "sourceId": "",
    "assignments": [
      {
        "column": "textField_目标字段",
        "valueType": "processVar",
        "value": "textField_触发表单字段",
        "assignments": []
      },
      {
        "column": "textareaField_目标字段",
        "valueType": "column",
        "value": "CONCATENATE(#{textField_a},#{textField_b})",
        "assignments": []
      },
      {
        "column": "numberField_目标字段",
        "valueType": "literal",
        "value": 0,
        "assignments": []
      }
    ]
  }
}
```

结构化 `--spec` 在子表中新增一行时，运行态和画布的 `formUuid` 都是上游节点 id，不是目标表单 UUID：

```json
{
  "type": "dataCreate",
  "insertType": "sub_table",
  "source": "school",
  "subFormUuid": "tableField_history",
  "assignments": [
    { "column": "textField_dealer_code", "valueType": "processVar", "value": "textField_selected_dealer_code" }
  ]
}
```

- `insertType: "sub_table"` 时 `source` 和 `subFormUuid` 必填；`source` 必须是拓扑上游的 `getSelf` 或 `dataRetrieve` 节点；赋值字段必须是该子表字段
- 编译后 `props.formUuid` / `addDataRules.formUuid` 为上游 `nodeId`，`subFormUuid` 为子表 fieldId
- 可选 `parentFormUuid` 只用于读取主表 Schema；不写时：来源是 `getSelf` 则回退触发表单 UUID，否则从上游节点的 `formUuid` 推断

---

### 获取单条数据节点（dataRetrieve）

```json
{
  "type": "dataRetrieve",
  "nodeId": "node_xxx",
  "props": {
    "type": "single",
    "filterType": "condition",
    "sort": { "type": "none", "column": "" },
    "sourceId": "FORM-目标表单",
    "appType": "APP_XXX",
    "originalType": "form",
    "subSourceId": "",
    "condition": {
      "condition": "AND",
      "rules": [
        {
          "id": "employeeField_目标表单字段",
          "op": "等于任意一个",
          "opCode": "In",
          "value": "employeeField_触发表单字段",
          "componentType": "EmployeeField",
          "extValue": "processVar",
          "ruleValue": "employeeField_触发表单字段",
          "valueType": "processVar",
          "multiple": false,
          "ruleType": "rule_text"
        }
      ],
      "conditionCode": "&&"
    },
    "quantity": "1",
    "assignments": []
  }
}
```

- `quantity: "1"` 表示只取一条
- 过滤条件中 `extValue: "processVar"` 表示右侧值来自触发表单的流程变量
- 该节点的 `nodeId`（如 `node_ocmmzsdai63`）在后续节点中通过 `${nodeId}.fieldId` 引用其查询结果
- 从上游节点子表取数时，spec 写 `originalType: "sub_table"`、`source` 为拓扑上游的 `getSelf` 或 `dataRetrieve` 别名、`subSourceId` 为子表 fieldId；不要再填目标表 `formUuid`
- 编译后运行态 `sourceId` 为上游 `nodeId`；画布 `targetItem.value` 也是该 `nodeId`，`relativeItem` 指向子表，且没有 `targetItem.formItem.formUuid`
- 来源为流程表单时，运行态 `processJson` 的实例条件字段使用 `pid`，设计器 `viewJson` 的对应字段使用 `proc_inst_id`；普通表单两侧均使用 `form_inst_id`。

---

### 更新数据节点（dataUpdate）

```json
{
  "type": "dataUpdate",
  "nodeId": "node_xxx",
  "props": {
    "type": "node",
    "sourceId": "node_上游dataRetrieve节点ID",
    "subSourceId": "",
    "condition": {},
    "subCondition": {},
    "assignments": [
      {
        "column": "numberField_目标字段",
        "valueType": "column",
        "value": "${node_上游节点ID}.numberField_目标字段+1",
        "__display": "获取单条数据.通知次数+1",
        "__source": "#{node_上游节点ID//numberField_目标字段}+1"
      }
    ],
    "noneOperation": "ignored",
    "rulesFilter": [],
    "tableRulesFilter": []
  }
}
```

- `type: "node"` 表示更新来源是上游节点查询到的那条记录（无需额外过滤条件）
- `sourceId` 填写上游 `dataRetrieve` 节点的 `nodeId`
- `value` 用于执行；`__source` 保存公式编辑器内容，`__display` 保存显示文字。新增、更新字段及取数公式的完整格式见 [自动化中的公式](../../yida-formula/references/automation-formulas.md)。

---

### 发起审批节点（initiateApproval）

结构化 `--spec` 使用以下最小合同；目标必须是流程表单，`assignments` 不能为空。`current_user` 会在首个远端写入前解析为当前认证用户。若显式使用 `select_user`，`value` 必须是包含非空 `id` 与 `type: "employee"` 的 JSON 字符串。

```json
{
  "type": "initiateApproval",
  "formUuid": "FORM-PROCESS-XXX",
  "initiator": {
    "type": "select_user",
    "value": "{\"id\":\"user-id\",\"label\":\"发起人\",\"type\":\"employee\"}"
  },
  "assignments": [
    { "column": "textField_title", "valueType": "literal", "value": "自动发起审批" }
  ]
}
```

### AI 大模型与 AI Agent 节点（AI_LLM / AI_AGENT）

两个节点在 `json`（`type`）与 `viewJson`（`componentName`）中均为 `AIPlusExecutor`，通过 `aiExecuteType` 区分：`AI_LLM`（AI 大模型，运行态 `taskType: "model_once"`）和 `AI_AGENT`（AI Agent，运行态 `taskType: "agent"`）。运行态均使用 `executionMode: "TASK"`，不需要配置任务执行人。

配置前先调用 `openyida integration ai-options <appType> --json` 获取当前应用可用的 `models`、`agents`（以及 Qoder 智能体的 `qoderModels`）。`integration create` 与 `integration update` 会在写入前调用 `/alibaba/web/{appType}/query/automationAgent/resolve.json` 校验并签发运行态 `config: { keyId, snapshot }`，`viewJson` 保持可编辑草稿。

```json
{
  "type": "AI_AGENT",
  "id": "ai_analyze",
  "name": "智能核查订单",
  "agentRef": "official",
  "model": "{\"source\":\"PLATFORM\",\"modelCode\":\"qwen-max\"}",
  "prompt": "请根据客户 ${textField_customer} 查询历史订单并给出风险评级",
  "outputs": [
    { "fieldId": "risk_level", "label": "风险等级", "componentName": "TextField", "description": "高/中/低" },
    { "fieldId": "risk_score", "label": "风险分值", "componentName": "NumberField" }
  ],
  "builtinTools": [
    {
      "toolId": "bt_1",
      "toolType": "yida_query_data",
      "name": "查询历史订单",
      "description": "按客户查询当前应用内的历史订单记录",
      "config": {
        "formUuid": "FORM-ORDER-XXX",
        "formType": "FORM",
        "maxRowsLimit": 100
      }
    }
  ],
  "maxSteps": 10,
  "timeoutSeconds": 120,
  "errorStrategy": "terminate"
}
```

- `errorStrategy` 仅支持 `terminate`（终止流程，默认）和 `ignore`（忽略当前节点，继续执行）。
- 提示词变量使用 `${fieldId}` 引用触发表单字段，使用 `${查询节点ID或别名.fieldId}` 引用查询节点的字段。大模型读取表单附件时，在 `attachments` 中声明 `{ "path": "attachmentField_xxx", "componentName": "AttachmentField", "label": "附件" }`。
- 自定义事件传递附件时，在开始节点将参数（如 `contract`）声明为附件类型，触发时将已上传的附件对象数组放入 `payload.contract`。大模型提示词引用 `${hook_input_contract}`，并在 `attachments` 中声明 `{ "path": "hook_input_contract", "componentName": "AttachmentField", "label": "合同" }`。
- `outputs` 必填 1 至 20 个输出字段，`fieldId` 须匹配 `/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/`，支持 `TextField`、`NumberField`、`BooleanField`、`DateField`。
- 下游 AI 提示词用 `${ai_analyze_risk_level}` 引用上游 AI 节点 `ai_analyze` 声明的 `risk_level`。编译后为 `${节点ID_risk_level}`，也可直接使用已有节点的真实 ID。使用完整的 `fieldId`，并确保来源位于当前分支可见的上游。
- `AI_LLM` 仅支持单次大模型推理，不接受 `agentRef`、`builtinTools`、`mcpTools`、`openYida`。
- `AI_AGENT` 支持内置查询工具 `builtinTools`（`yida_query_data`，最多 10 个，仅限当前应用内的普通表单或流程表单）和已授权的 `mcpTools`（最多 10 个）。

### 条件分支节点（route + condition）

条件分支由一个 `route` 容器节点 + 多个 `condition` 子节点组成：

使用 CLI spec 配置公式分支时，在 `route.branches[]` 中写 `expression: {value, __source, __display}`。CLI 会生成平台的 `calculate: "expression"` 和公式内容；完整示例见 [分支按公式判断](../../yida-formula/references/automation-formulas.md)。普通 `conditions` 与 `expression` 选择一种。

```json
{
  "type": "route",
  "nodeId": "node_route",
  "nextId": ["node_cond1", "node_cond2"],
  "props": { "outgoingType": "priority" },
  "childNodes": [
    {
      "type": "condition",
      "nodeId": "node_cond1",
      "prevId": "node_route",
      "nextId": ["node_操作节点"],
      "props": {
        "priority": 1,
        "isDefault": false,
        "conditions": {
          "condition": "AND",
          "rules": [
            {
              "id": "${node_上游节点ID}.employeeField_字段",
              "op": "有值",
              "opCode": "ExistValue",
              "componentType": "EmployeeField",
              "extValue": "value",
              "valueType": "literal",
              "multiple": false,
              "ruleType": "rule_text"
            }
          ],
          "conditionCode": "&&"
        },
        "calculate": "condition"
      },
      "childNodes": [
        { "type": "dataUpdate", "nodeId": "node_操作节点" }
      ]
    },
    {
      "type": "condition",
      "nodeId": "node_cond2",
      "prevId": "node_route",
      "nextId": ["node_操作节点2"],
      "props": {
        "priority": 2147483647,
        "isDefault": true
      },
      "childNodes": [
        { "type": "dataCreate", "nodeId": "node_操作节点2" }
      ]
    }
  ]
}
```

- `outgoingType: "priority"`：按优先级从上到下匹配，第一个满足条件的分支执行
- `priority: 1`：最高优先级（数字越小越优先）
- `isDefault: true` + `priority: 2147483647`：默认分支（其他情况），兜底执行
- 条件中引用上游节点数据：`"id": "${nodeId}.fieldId"`
- 常用 `opCode`：`ExistValue`（有值）、`NotExistValue`（无值）、`Equal`（等于）、`In`（等于任意一个）

---

## 字段赋值 valueType 规律总结

在 `assignments`（字段赋值）中，`valueType` 决定了 `value` 的解析方式：

| `valueType` | 含义 | `value` 格式示例 |
| --- | --- | --- |
| `processVar` | 引用触发表单的字段值 | `"textField_mmq4ldti"`（直接写字段 ID） |
| `literal` | 固定值（字符串/数字） | `"固定文本"` 或 `0` |
| `column` | 公式计算 | 执行文本及编辑器内容按赋值位置保存，见 [节点表达式](../../yida-formula/references/automation-formulas.md) |
| `column` | 引用上游节点字段值 | `"${nodeId}.fieldId"` |
| `column` | 引用上游节点字段并运算 | `"${nodeId}.numberField_xxx+1"` |

> ⚠️ 公式中引用字段变量格式为 `#{fieldId}`（不带组件类型），与消息通知中的 `#{fieldId-ComponentType}#` 不同。

---

## 变量引用格式对照

| 使用场景 | 格式 | 示例 |
| --- | --- | --- |
| 消息通知标题/内容 | `#{fieldId-ComponentType}#` | `#{textField_abc-TextField}#` |
| 公式中引用触发表单字段 | `#{fieldId}` | `#{textField_abc}` |
| 赋值中引用触发表单字段 | `processVar` + `fieldId` | `valueType: "processVar", value: "textField_abc"` |
| 赋值中引用上游节点字段 | `column` + `${nodeId}.fieldId` | `"${node_xxx}.numberField_abc"` |
| 条件中引用上游节点字段 | `${nodeId}.fieldId`（作为 `id`） | `"id": "${node_xxx}.employeeField_abc"` |

---

## 接口说明

### saveProcess（保存 / 发布逻辑流）

> 保存和发布使用**同一个接口**，通过 `isOnline` 参数区分。

- **地址**：`POST /alibaba/web/{appType}/query/simpleProcess/saveProcess.json`
- **Content-Type**：`application/x-www-form-urlencoded`
- **参数**：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `_csrf_token` | String | 是 | CSRF Token |
| `formUuid` | String | 是 | 关联表单 UUID |
| `isLogic` | String | 是 | 固定 `"true"` |
| `isOnline` | String | 是 | `"false"`=保存草稿，`"true"`=发布生效 |
| `json` | String (JSON) | 是 | 节点定义 JSON 字符串 |
| `viewJson` | String (JSON) | 是 | 画布 Schema JSON 字符串 |
| `processCode` | String | 是 | 逻辑流唯一标识，格式 `LPROC-xxx` |
| `needReportLine` | String | 是 | 固定 `"y"` |

- **返回值**：`{ "success": true }` 只表示写请求被接受，不是最终发布状态证据。发布后必须按 `formUuid + processCode` 完成全量 list、`status=y` 与 `getProcess` 详情存在性回读；任一项无法证明都失败。详情未携带可验证 identity 时不得宣称 detail exact。

---

### listLogicflows（查询逻辑流列表）

- **地址**：`GET /alibaba/web/{appType}/query/appLogicflowBinding/listflow.json`
- **Query 参数**：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `appType` | String | 是 | 应用 ID |
| `key` | String | 否 | 按名称关键字模糊搜索 |
| `formUuid` | String | 否 | 按触发表单 UUID 过滤 |
| `status` | String | 否 | `y`=开启，`n`=关闭，空=全部 |
| `pageIndex` | Number | 是 | 页码，从 1 开始 |
| `pageSize` | Number | 是 | 每页条数，**最大 10** |
| `type` | String | 是 | 触发类型：`1`=表单事件，`2`=应用事件，`3`=定时，`5`/`6`=手动触发，前端手动触发页可能传 `5,6` |

> ⚠️ `totalCount` 是表单分组数（不是自动化总数），每个分组内的 `flowList` 才是具体的自动化列表。
> ⚠️ 应用级列表对同一表单只返回首批 `flowList`；当分组 `hasMore=true` 时，需要继续调用 `/query/formLogicflowBinding/listflow.json` 拉取该表单下的剩余自动化。
> CLI 公共 `integration list` 与写后回读必须复用同一安全 paginator，不得只读第一页。

### getLogicflowDetail（按 processCode 查询设计详情）

- **地址**：`GET /alibaba/web/{appType}/query/simpleProcess/getProcess.json`
- **精确参数**：`appType`、`formUuid`、`processCode`
- **证据边界**：已观测返回可包含 `schema/globalSetting` 等 view 内容且不携带已证 identity，只可与精确列表结果组合为 `PLATFORM_LIST_EXACT_DETAIL_PRESENT`。若详情顶层出现 `processCode/formUuid`，CLI 会投影校验并在冲突时失败，但这不提升为 detail exact。完整 runtime graph wrapper 仍为 `PLATFORM_PROBE_REQUIRED`。

---

### switchLogicflow（开启 / 关闭逻辑流）

- **地址**：`POST /alibaba/web/{appType}/query/formLogicflowBinding/switchflow.json`
- **Content-Type**：`application/x-www-form-urlencoded`
- **参数**：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `_csrf_token` | String | 是 | CSRF Token |
| `processCode` | String | 是 | 逻辑流唯一标识（`LPROC-xxx` 格式） |
| `formUuid` | String | 是 | 触发表单 UUID |
| `enable` | String | 是 | `"y"`=开启，`"n"`=关闭 |
| `type` | String | 是 | 固定 `"1"` |

> ⚠️ 写响应不能证明最终状态。CLI 必须在写后按 `formUuid + processCode` 精确匹配唯一列表项、校验 `status=y/n`，并完成详情回读；否则启停命令失败。

### ConnectorNode schema 证据

- action 的 `inputs/outputs` 只能来自平台只读 connector detail 的 exact action 匹配，或仓库固定已证 preset。
- 未知连接器、未知 action、缺失/malformed operations、assignment 字段不在已验证 inputs 中时，必须在首个远端写之前失败。
- 禁止把未知输入合成为 `TextField`，也禁止把调用方 `--connector-inputs` 文件当成平台 schema 证据。

---

### listLogicflowLogs（查询运行日志）

- **地址**：`GET /alibaba/web/{appType}/query/formLogicflowBinding/listLog.json`
- **Query 参数**：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `processCode` | String | 是 | 逻辑流唯一标识（`LPROC-xxx` 格式） |
| `dateType` | String | 否 | 前端默认 `modifyTime`，表示按完成时间筛选；也支持 `startTime` |
| `status` | String | 否 | `3`=执行成功，`2`=执行异常，`0`=执行中；筛选“执行异常”时传 `2` |
| `formInstId` | String | 否 | 表单实例 ID |
| `procInstId` | String | 否 | 运行实例 ID |
| `startTime` | Number | 否 | 时间范围起点，毫秒时间戳 |
| `endTime` | Number | 否 | 时间范围终点，毫秒时间戳 |
| `pageIndex` | Number | 是 | 页码，从 1 开始 |
| `pageSize` | Number | 是 | 每页条数 |

批量查询和新增的 spec 参数、来源行绑定及子表复制示例见 [批量数据配置](batch-data.md)。
