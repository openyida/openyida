# 宜搭报表字段配置指南

本文档详细说明宜搭报表中不同字段类型的配置规则,避免常见的配置错误。

## 核心规则

原生报表使用 **6 列栅格**，`w` 为 1–6 的整数，整行为 `w:6`，两张同级图并排用 `3+3`。按配置顺序自动排布，`h` 为正整数；省略 `w`、`h` 时使用图表类型的默认尺寸。

### 1. 字段类型与 fieldCode 格式

先执行 `openyida analysis fields <appType> --cube-code <cubeCode> --json` 读取报表数据源字段树。下表用于理解字段格式，填写配置时以元数据实际返回的 `fieldCode` 为准。表单 `get-schema` 只能提供候选，关联表单组件 ID 也需要核对，不能推断为可查询的报表字段。

| 字段类型 | fieldCode 格式 | dataType | 说明 |
|---------|---------------|----------|------|
| **TextField** (单行文本) | `textField_xxx` | `STRING` | 直接使用原始 fieldCode |
| **TextareaField** (多行文本) | `textareaField_xxx` | `STRING` | 直接使用原始 fieldCode |
| **NumberField** (数字) | `numberField_xxx` | `DOUBLE` | 直接使用原始 fieldCode |
| **SelectField** (下拉单选) | `selectField_xxx` / `selectField_xxx_value` | `STRING` | 以当前 cube 运行时探针为准 |
| **RadioField** (单选) | `radioField_xxx` / `radioField_xxx_value` | `STRING` | 以当前 cube 运行时探针为准 |
| **MultiSelectField** (下拉多选) | `multiSelectField_xxx` / `multiSelectField_xxx_value` | `STRING` | 以当前 cube 运行时探针为准 |
| **CheckboxField** (多选) | `checkboxField_xxx` / `checkboxField_xxx_value` | `STRING` | 以当前 cube 运行时探针为准 |
| **DateField** (日期) | `dateField_xxx` | `DATE` | 直接使用原始 fieldCode,**不要拆分** |
| **EmployeeField** (成员) | `employeeField_xxx` | `STRING` | 直接使用原始 fieldCode |
| **DepartmentSelectField** (部门) | `departmentSelectField_xxx` | `STRING` | 直接使用原始 fieldCode |

### 2. 关键注意事项

#### 字段身份与显示名称

原生图表、指标卡、表格和可编程卡片使用相同的字段命名规则：

| 属性 | 用途 | 填写方式 |
| --- | --- | --- |
| `fieldCode` | 绑定数据源中的真实字段 | 使用查询元数据返回的字段编码 |
| `aliasName` | 设计器中已选字段及结果列的显示名称 | 沿用业务字段名称，或用户明确设置的名称 |
| `fieldKey` / 查询定义的 `alias` | 生成 Schema 后的查询结果标识 | 保留生成结果；展示源码按 `columns[].key` 读取行 |

中文业务的分组和指标使用“商品品类”“库存金额”“可用库存”等业务名称。`dimension`、`amount`、`secondary` 这类程序角色只用于代码内部映射；只有用户明确要求该显示名称时才填入 `aliasName`。英文业务和用户自定义名称按原意保留。

独立 V2 查询的 `as` 是结果 key，原生报表的 `aliasName` 是显示名称，按各自协议填写。更换数据集或示例字段后，同时核对显示名、聚合方式及单位；保存后读取 Schema，按目标组件检查字段的 `title`、`text` 和查询定义的 `aliasName`。

#### Select/Radio/MultiSelect/Checkbox 的后缀不是静态契约

`get-schema` 会给出 raw 与 `_value` 候选，但只有报表组件的真实 `getDataAsync` 查询能证明当前 cube 暴露哪个 fieldCode。`create-report` 必须在同一 reportId 内验证并做至多一次候选切换，不能靠重复创建报表试错。

#### DateField 不要拆分为年月日时分秒

**错误示例**:
```json
//❌错误:不要拆分为6个字段
{
  "fieldCode": "dateField_k2ak7mxcx_year",
  "aliasName": "年",
  "dataType": "DATE",
  "aggregateType": "NONE"
}
```

**正确示例**:
```json
// ✅ 正确:直接使用原始 fieldCode
{
  "fieldCode": "dateField_k2ak7mxcx",
  "aliasName": "创建日期",
  "dataType": "DATE",
  "aggregateType": "NONE"
}
```

#### 聚合类型与 dataType 的对应关系

当使用聚合函数时,`dataType` 会自动转换为 `DOUBLE`:

| aggregateType | 实际 dataType | 说明 |
|--------------|--------------|------|
| `COUNT` | `DOUBLE` | 计数结果始终是数值 |
| `SUM` | `DOUBLE` | 求和结果始终是数值 |
| `AVG` | `DOUBLE` | 平均值结果始终是数值 |
| `MAX` | `DOUBLE` | 最大值结果始终是数值 |
| `MIN` | `DOUBLE` | 最小值结果始终是数值 |
| `COUNT_DISTINCT` | `DOUBLE` | 去重计数结果始终是数值 |
| `NONE` | 保持原类型 | 不进行聚合,保持字段原始类型 |

## 完整配置示例

### 示例 1: CRM 客户报表

```json
[
  {
    "type": "indicator",
    "title": "客户总数",
    "cubeCode": "FORM-D399CAC7A21D4F43B8ED222FF67F96EESK3J",
    "kpi": [
      {
        "fieldCode": "textField_k2ak1lrej",
        "aliasName": "客户名称",
        "dataType": "STRING",
        "aggregateType": "COUNT"
      }
    ],
    "w": 6,
    "h": 6
  },
  {
    "type": "pie",
    "title": "客户行业分布",
    "cubeCode": "FORM-D399CAC7A21D4F43B8ED222FF67F96EESK3J",
    "xField": {
      "fieldCode": "selectField_k2ak55yx3_value",
      "aliasName": "行业",
      "dataType": "STRING",
      "aggregateType": "NONE"
    },
    "yField": [
      {
        "fieldCode": "textField_k2ak1lrej",
        "aliasName": "客户名称",
        "dataType": "STRING",
        "aggregateType": "COUNT"
      }
    ],
    "w": 3,
    "h": 20
  },
  {
    "type": "bar",
    "title": "客户来源渠道",
    "cubeCode": "FORM-D399CAC7A21D4F43B8ED222FF67F96EESK3J",
    "xField": {
      "fieldCode": "selectField_k2ak68ptp_value",
      "aliasName": "客户来源",
      "dataType": "STRING",
      "aggregateType": "NONE"
    },
    "yField": [
      {
        "fieldCode": "textField_k2ak1lrej",
        "aliasName": "客户名称",
        "dataType": "STRING",
        "aggregateType": "COUNT"
      }
    ],
    "w": 3,
    "h": 20
  },
  {
    "type": "line",
    "title": "客户创建趋势",
    "cubeCode": "FORM-D399CAC7A21D4F43B8ED222FF67F96EESK3J",
    "xField": {
      "fieldCode": "dateField_k2ak7mxcx",
      "aliasName": "创建日期",
      "dataType": "DATE",
      "aggregateType": "NONE"
    },
    "yField": [
      {
        "fieldCode": "textField_k2ak1lrej",
        "aliasName": "客户名称",
        "dataType": "STRING",
        "aggregateType": "COUNT"
      }
    ],
    "w": 6,
    "h": 20
  },
  {
    "type": "table",
    "title": "客户列表",
    "cubeCode": "FORM-D399CAC7A21D4F43B8ED222FF67F96EESK3J",
    "columnFields": [
      {
        "fieldCode": "textField_k2ak1lrej",
        "aliasName": "客户名称",
        "dataType": "STRING",
        "aggregateType": "NONE"
      },
      {
        "fieldCode": "textField_k2ak2gbo8",
        "aliasName": "联系人",
        "dataType": "STRING",
        "aggregateType": "NONE"
      },
      {
        "fieldCode": "textField_k2ak3dlc4",
        "aliasName": "电话",
        "dataType": "STRING",
        "aggregateType": "NONE"
      },
      {
        "fieldCode": "selectField_k2ak55yx3_value",
        "aliasName": "行业",
        "dataType": "STRING",
        "aggregateType": "NONE"
      },
      {
        "fieldCode": "selectField_k2ak68ptp_value",
        "aliasName": "客户来源",
        "dataType": "STRING",
        "aggregateType": "NONE"
      },
      {
        "fieldCode": "dateField_k2ak7mxcx",
        "aliasName": "创建日期",
        "dataType": "DATE",
        "aggregateType": "NONE"
      }
    ],
    "w": 6,
    "h": 40
  }
]
```

## 报表布局最佳实践

报表一行共 6 列。`w` 表示占几列，`h` 表示占几行。表中标为“按内容估算”的图表，通常只填 `w`。

| 组件类型 | 默认宽度 `w` | 基础高度 `h` | 布局效果 |
|---------|-------------|-------------|---------|
| **指标卡** (indicator) | 6 | 6 | 占满整行，紧凑醒目 |
| **漏斗图、可编程卡片** (funnel、analysis) | 3 | 按内容估算 | 默认占半行 |
| **饼图** (pie) | 3 | 按内容估算 | 默认占半行 |
| **柱状图** (bar) | 3 | 按内容估算 | 默认占半行 |
| **折线图** (line) | 3 | 按内容估算 | 默认占半行 |
| **组合图** (combo) | 6 | 按内容估算 | 占满整行 |
| **表格** (table) | 6 | 38 | 占满整行，更高以显示更多数据 |
| **透视表** (pivot) | 6 | 30 | 占满整行 |
| **仪表盘** (gauge) | 2 | 18 | 1/3 行，可三个并排 |

- 创建和追加图表时，如果只有一个分组字段且首个指标支持聚合，工具最多读取 32 个分组，用分组数和标签长度估算高度。相同查询只执行一次。整次排版最多为这些查询预留 5 秒。查询超时或不支持采样时，按图表类型、标题、图例和列宽估算。切换组织或账号会中止操作。
- 同一行内，自动估算的高度与最高自动卡片相差不超过 6 格，且对齐后不超过该图表的高度上限时，工具会把它们拉到同一高度。手动填写 `h` 的图表不参与采样和对齐。
- `layoutHint.padding` 填单侧内边距（0–64 像素），`layoutHint.headerHeight` 填标题区高度（0–160 像素）。仅可编程卡片可用 `layoutHint.kind` 指定估算所用的图形类型。`--check` 仅预检配置与元数据，不查询分组数据。

### 推荐布局顺序

```
第1行：指标卡（w=6, h=6）— 占满整行，一目了然
第2行：饼图（w=3）+ 柱状图（w=3）— 并排展示分布和对比
第3行：折线图（w=6）— 占满整行，展示时间趋势（如有日期字段）
第4行：明细表格（w=6, h=38）— 占满整行，展示详细数据
```

> 用户可通过 `chart.w` / `chart.h` 覆盖默认值。

## 常见错误及解决方案

### 错误 1: SelectField 字段显示为空

**原因**: fieldCode 与当前 cube 实际元数据不一致

**解决**: 查看 `report inspect` 的 `queryProbe`；只修复已有 reportId，并重新执行运行时查询

### 错误 2: DateField 字段报错或显示异常

**原因**: 错误地拆分为年月日时分秒6个字段

**解决**: 直接使用原始 `dateField_xxx`,不要拆分

### 错误 3: 报表创建失败

读取命令的完整 JSON 结果，按 `errorCode` 和 `details.issues` 中的字段路径处理：

- `REPORT_LAYOUT_INVALID`：逐项检查 `w` 是否为 1–6 的整数、`h` 是否为正整数。修改后重新读取配置，确认所有问题项均已修正。
- `REPORT_METADATA_FIELD_NOT_FOUND`：表单字段存在不代表报表 cube 暴露同名字段。核对真实报表数据集字段，不能统一补 `_value`，也不能删除业务要求的关联维度来掩盖错误。
- 返回 `partial:true` 或 `residual.reportId`：先按 `nextAction` 检查既有报表及 `queryProbe`，保留资源身份，按 `retrySafe` 处理，不重新创建同名报表。

保留完整的 `--json` 输出，不使用 `head`、`tail` 截断错误。编辑配置返回 `old_string not found` 时，先重新读取实际文件，再按真实内容修改；编辑失败不代表配置已更新。

### 错误 4: 数值字段无法聚合

**原因**: 字段类型是 `TextField` 而非 `NumberField`

**解决**: 在表单中将字段类型改为 `NumberField`,或使用 `COUNT` 聚合(计数任意类型)

## 获取字段配置信息

### 查询实际报表字段

```bash
openyida analysis fields <appType> --cube-code <cubeCode> --json
```

使用返回的真实 `fieldCode` 和数据类型配置图表、筛选器及关联字段，保留字段树中的派生字段含义。

### 用表单 Schema 辅助定位

```bash
openyida get-schema <appType> <formUuid>
```

Schema 中的 `fieldId` 和组件类型用于定位业务字段，再与报表元数据核对；不能将表单组件 ID 直接作为报表可查询字段。

## 总结

配置报表字段时,牢记以下三点:

1. **SelectField/RadioField/MultiSelectField/CheckboxField**: raw / `_value` 候选必须由运行时查询确认
2. **DateField**: 使用实际元数据中的日期 `fieldCode`，按需配置时间粒度，不手工拆分字段编码
3. **其他字段**: 使用实际报表元数据返回的 `fieldCode`

遵循这些规则，可避免把“Schema 已保存”误判成“图表运行时可查询”。
