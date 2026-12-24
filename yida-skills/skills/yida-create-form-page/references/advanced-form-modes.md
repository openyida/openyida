# 高级表单模式：patch / rule / bind-datasource

## patch 模式（表单配置补丁）

当宜搭后台已有配置项，但 OpenYida 还没有高阶 DSL 时，使用 patch 模式受控修改表单配置：

```bash
openyida create-form patch <appType> <formUuid> <patchJsonOrFile>
# 文件路径示例：.cache/openyida/<项目名或任务名>/<表单名>-patch.json
```

执行前必须先 `openyida get-schema <appType> <formUuid> --json` 确认现有结构，补丁文件必须用结构化文件写入工具写在 `<projectRoot>/.cache/openyida/<项目名或任务名>/` 下。

| 操作 | 说明 |
|------|------|
| `field-props` | 按 `fieldId` / `field` / `label` 合并字段 `props`，适合补字段状态、提交策略、设计器属性 |
| `form-props` | 合并 `FormContainer.props` |
| `add` / `replace` / `remove` | 按 JSON Pointer 路径添加、替换或删除表单配置 |
| `merge` | 对指定 JSON Pointer 路径做对象深合并 |
| `actions-module` | 写入表单业务动作模块 `source` / `compiled`，`source` 会自动编译 |
| `bind-field-action` | 给字段事件（如 `onChange`）绑定动作引用 |
| `form-action` | 绑定页面加载、提交前校验或提交成功后的动作 |
| `field-action` | 原子写入动作函数、注册动作并绑定字段事件；字段自定义事件默认使用此操作 |
| `bind-datasource` | 给选项类字段绑定远程搜索数据源（高阶入口优先用 bind-datasource 模式） |

### 表单加载与提交动作

普通表单使用 `openyida get-schema <appType> <formUuid> --full --json` 核对 `actions.module.source`、动作目录、根节点 `lifeCycles.componentDidMount` 及 `FormContainer.props`。通过 `create-form patch` 单独提交一组 `form-action`，每个事件最多一次。以下示例假设加载事件已绑定 `didMount`，两个提交事件均为空。将数量字段 ID 换成实际值。

```json
[
  { "action": "form-action", "event": "didMount", "name": "showHint", "after": "didMount", "source": "export function showHint() { this.utils.toast({title:'请填写正数'}); }" },
  { "action": "form-action", "event": "beforeSubmit", "name": "checkQty", "source": "export function checkQty() { return Number(this.$('numberField_qty').getValue()) > 0; }" },
  { "action": "form-action", "event": "afterSubmit", "name": "saved", "source": "export function saved(event) { if (event.submitResult) this.utils.toast({title:'已提交'}); }" }
]
```

- 每个 `source` 或 `sourceFile` 仅定义一个同名顶层导出函数。复用已有函数时省略源码。遇到不同实现的同名函数，另选唯一名称。
- 事件为空时省略 `after`。已有单一无参配置的 `actionRef` 时，`after` 填实际绑定函数名。旧动作先执行，若返回或异步解析为 `false` 就停止，`beforeSubmit` 将阻止保存。`afterSubmit` 在提交成功后运行，此时数据已写入。需要联动规则时先配 `rule`，再按读回的加载动作名串联。
- 已有数据时先确认影响，再按提示用 `--force`。核对 `readbackVerified` 和 `eventBindings`。相同配置重试应返回 `mutationPerformed: false`。若写入结果未确认，先重新读取完整配置。打开运行页分别验证加载、无效输入不入库、有效输入只提交一次并执行后续动作。

### 字段动作命名与复用

字段事件动作不得只写 `actions-module`。默认使用 `field-action`。写入源码时，`field-action` 按动作名替换表单动作模块中同名的生成代码块。即使目标字段还没有绑定事件，也可能覆盖其他字段正在使用的函数。

- **新增动作**：先检查整张表单的动作列表和导出函数，选用全表唯一的名称。同步修改 `name` 和 `source` 中的导出函数名。
- **复用动作**：先核对引用该动作的所有字段和事件。只需绑定已有导出函数时，省略 `source` 和 `sourceFile`。确需修改共享函数时，保留原有逻辑，并逐一验证受影响的字段。

保存后确认 `designerBindingFound: true` 和 `readbackVerified: true`。这两项检查只能确认绑定，无法证明原函数的行为未变。还要分别触发新增和原有事件，核对实际效果。

以下示例为“状态”字段新增动作：

```json
[
  {
    "action": "field-action",
    "field": "状态",
    "event": "onChange",
    "name": "handleStatusChange",
    "source": "export function handleStatusChange(value) {\n  var actionValue = value && value.value !== undefined ? value.value : value;\n  var selectedValue = actionValue && actionValue.value !== undefined ? actionValue.value : actionValue;\n  if (selectedValue === 'A') {\n    this.$('textField_result').setValue('已执行');\n  }\n}"
  }
]
```

入口动作必须是顶层 `export function`，否则不会出现在宜搭动作面板。导出动作之间通过 `this.xxx()` 调用；未导出的纯 helper 可直接调用，但不能使用宜搭页面上下文。下拉单选 `onChange` 会把动作参数作为 `value` 传入，不要从 `event` 取值。该参数可能是原始值、`{ value, actionType }`，开启 `useDetailValue=true` 后也可能是 `{ value: { label, value }, actionType }`；先取动作值，再取选项明细值即可兼容三种形态。宜搭动作面板不支持空值合并运算符，使用 `?:`。

不同组件不能统一 `String(value)`。先用 `value && value.value !== undefined ? value.value : value` 去掉动作参数外层，再按组件处理：

| 组件 | 实际动作值 |
|------|------------|
| TextField / NumberField / RateField / RadioField | 字符串或数字 |
| DateField | 毫秒时间戳 |
| MultiSelectField / CheckboxField | 选中值数组 |
| DepartmentSelectField / CountrySelectField | `{ text, value }` 数组 |
| AttachmentField / ImageField | 文件对象数组 |
| CascadeDateField | `{ start, end }` |
| EmployeeField | 单选交互可能是成员对象，初始化可能是成员数组，先归一化为数组 |

`SelectField` 开启 `useDetailValue` 后再取一次 `.value`；其他对象或数组必须保留结构，不能盲目取第二层。

如果目标事件已有其他动作，命令默认停止，避免静默覆盖；只有确认替换时才设置 `replaceExisting: true`。`actions-module` + `bind-field-action` 仅保留给低阶迁移场景，仍会执行设计器原生绑定校验和保存后回读。运行时发生联动但设计器仍显示“新建动作”属于失败，不能作为验收通过。

隐藏但仍提交字段：

```json
[
  {
    "action": "field-props",
    "fieldId": "textField_xxx",
    "props": { "behavior": "HIDDEN", "submittable": "ALWAYS" }
  }
]
```

## 自定义校验函数（customValidate）

这里保存 JavaScript 函数，使用 `value`、同行数据或页面 API；函数返回 `true` 表示校验通过。`validation` 模式的自定义表达式同样采用 JavaScript，例如 `Number(value) <= Number(getFieldValue('numberField_stock'))`。需要原生 `GT(#{字段ID}, 0)` 或 `EXIST(...)` 公式时，先读 [原生校验的保存方式](../../yida-formula/references/expression-formats.md#提交校验)，沿用其完整规则和预处理，而不是填入 JS 输入。

`validation` 的自定义表达式通过 `getFieldValue(真实ID)` 读取其他字段，`fields` 仅含当前字段。下方 `param.source` 函数则使用自身回调上下文；不要把表达式辅助函数当作所有回调都有的全局函数。多条件校验参照 [带文件和返回值对照的完整示例](../../yida-formula/references/nested-examples.md#同一提交规则原生阻断公式与-js-通过条件)。

通过 patch 模式的 `field-props` 给字段绑定自定义校验函数。推荐把完整逻辑写在字段 `validation` 中，避免不必要的 JS 面板桥接。

```json
[
  {
    "action": "field-props",
    "fieldId": "numberField_xxx",
    "props": {
      "validation": [
        {
          "type": "customValidate",
          "param": {
            "source": "function validateRule(value) {\n  var values = (this.item && this.item.values) || {};\n  var stock = Number(values.numberField_yyy) || 0;\n  return Number(value) <= stock;\n}",
            "type": "js",
            "error": {}
          },
          "message": { "zh_CN": "领用数量不能超过当前库存", "en_US": "Quantity cannot exceed current stock", "type": "i18n" }
        }
      ]
    }
  }
]
```

关键规则：

- `param` 必须是 `{ source, type: "js", error: {} }`，不能用 `{ actionType, actionName }` 或 `{ type: "JSExpression" }`
- `source` 中的函数名必须是 `validateRule`
- 函数返回 `true` 表示校验通过，`false` 表示校验失败
- 子表内字段通过 `this.item.values` 获取同行其他字段的值

如必须桥接 JS 面板函数，使用 `field-action` 原子写入并绑定入口函数，再在字段自定义函数里通过 `this.xxx()` 调用。

### 跨字段重校验

金额的自定义校验读取上限时，`getFieldValue` 只负责取值。只改上限，金额可能不报错，也可能保留旧错误。先列出每条规则读取的字段，区分提交时拦截与填写时实时提示。只要求提交时拦截时，保留原有提交校验即可。

需要实时提示时，比较条件、空值处理和错误文案只在金额字段维护。上限变化后调用金额组件的 [validate](https://docs.aliwork.com/docs/developer/guide/concept/validation)，复用该字段的校验规则。

下面的 `create-form patch` 示例适用于普通表单主表的数字字段。替换上限标签和金额字段 ID 后，按[字段动作命名与复用](#字段动作命名与复用)检查全表动作名。若 `revalidateAmount` 已被其他逻辑占用，在 `name` 和 `source` 的导出函数声明中换用同一个新名称。

```json
[
  {
    "action": "field-action",
    "field": "上限",
    "event": "onChange",
    "name": "revalidateAmount",
    "source": "export function revalidateAmount() {\n  this.$('numberField_amount').validate(function () {});\n}"
  }
]
```

- 先检查已有事件。已有动作时把重校验合入原动作，保留其余逻辑，避免直接覆盖。多个来源同时更新时，在相关值更新完成后对每个受影响字段只校验一次，不要用回写字段值触发校验。
- 公式计算、联动回填和 JS 赋值要分别确认是否触发 `onChange`。未触发时，在可控的赋值完成处调用同一重校验动作。子表单须单独确认行上下文和目标组件，不能直接套用主表示例。
- 按上文检查事件绑定及回读，再在目标端验证。以金额不超过上限为例，金额固定为 800，只改上限 1000 → 500 → 800 → 1200，确认超限时报错、恢复时清除。再测零值、清空、反复切换和修改金额本身，按原规则判断空值，最后确认超限仍阻止提交。仅回读配置无法证明提示会刷新。

## rule 模式（字段联动与自动赋值）

常见字段联动不要直接修改表单底层配置，优先使用 rule 模式：

```bash
openyida create-form rule <appType> <formUuid> <rulesJsonOrFile>
# 文件路径示例：.cache/openyida/<项目名或任务名>/<表单名>-rules.json
```

| 类型 | 说明 |
|------|------|
| `visibility` / `show-hide` | 根据字段值动态设置目标字段 `NORMAL` / `HIDDEN` / `READONLY` |
| `set-value` / `assign` | 在字段 `onChange` 时给目标字段赋固定值、复制字段值、模板值或 JS 表达式结果 |

显示隐藏：

```json
[
  {
    "type": "visibility",
    "when": { "field": "部门", "operator": "eq", "value": "技术部" },
    "target": "预算说明",
    "behavior": "NORMAL",
    "elseBehavior": "HIDDEN"
  }
]
```

自动赋值：

```json
[
  {
    "type": "set-value",
    "on": "状态",
    "target": "处理说明",
    "template": "当前状态：{{状态}}"
  }
]
```

JS 表达式计算目标值，表达式可使用 `value`（触发字段值）和 `fields`（按字段名/fieldId 映射的当前表单值）：

此处按 JavaScript 取值和计算。普通字段默认值公式另按 [字段取值](../../yida-formula/references/field-values.md) 保存；从已有配置迁移时，先确认执行时机和空值处理相同，再决定是否更换方式。

```json
[
  {
    "type": "set-value",
    "on": "数量",
    "target": "金额",
    "expression": "Number(value || 0) * Number(fields['单价'] || 0)"
  }
]
```

rule 模式会自动生成宜搭动作代码，绑定触发字段的 `onChange`，并在页面加载/表单数据初始化后执行一次规则。每次调用传入的规则数组视为当前 OpenYida 联动规则全集；重写时会清理不再使用的生成绑定。若字段已有 `onChange` 动作，OpenYida 会保留并先调用原动作，再执行生成的规则。

## bind-datasource 模式（选项字段远程搜索数据源）

当 `SelectField` / `MultiSelectField` / `RadioField` / `CheckboxField` 不是固定选项，而是需要从接口、连接器代理或宜搭内部接口搜索加载时，使用 bind-datasource 模式：

```bash
openyida create-form bind-datasource <appType> <formUuid> <fieldLabelOrId> <dataSourceJsonOrFile>
# 文件路径示例：.cache/openyida/<项目名或任务名>/<字段名>-datasource.json
```

数据源配置示例：

```json
{
  "url": "/query/deptService/searchDepts.json",
  "dataType": "json",
  "queryParam": "key",
  "listPath": "values",
  "labelField": "name",
  "valueField": "deptId",
  "notFoundContent": "无匹配数据"
}
```

复杂返回结构可提供宜搭运行时 `beforeFetch` / `afterFetch` 函数源码：

```json
{
  "url": "https://example.com/api/customers",
  "dataType": "json",
  "beforeFetch": "function willFetch(params) { params.keyword = params.key || ''; return params; }",
  "afterFetch": "function didFetch(content) { return (content.data || []).map(function(item) { return { text: item.name, value: item.id }; }); }"
}
```

创建字段时也可直接在字段定义里写 `remoteDataSource`：

```json
[
  {
    "type": "SelectField",
    "label": "客户",
    "remoteDataSource": {
      "url": "https://example.com/api/customers",
      "listPath": "data",
      "labelField": "name",
      "valueField": "id"
    }
  }
]
```

说明：bind-datasource 负责写入字段的 `searchConfig`、`defaultDataSource.searchConfig`、`filterLocal=false` 和初始选项；如果要绑定宜搭连接器动作，请先用 `yida-connector` 创建连接器/动作，再把平台可访问的代理 URL 或设计器抓取到的原始配置放入该 JSON。
