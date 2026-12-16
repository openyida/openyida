# 表单草稿

设计器类型为 `form` 时，在公共规则之外遵守以下规则。

## 目标与基线

- 资源 ID 即当前表单的 `formUuid`。只修改这张表单，不新建表单，不修改其他表单。
- 当前表单的字段、组件树和配置以画布为准，不对当前表单执行 `get-schema`；画布缺少对应字段时先向用户澄清。

## 配置规则

- 字段类型、字段写法、重复记录建模、布局决策和质量规则加载 `yida-form-field-config`；公式、默认值和校验公式加载 `yida-formula`。
- `create-form draft` 默认应用字段更新。业务规则、字段校验和 Schema 补丁分别使用 `--mode rule`、`--mode validation` 和 `--mode patch`。补丁中的动作代码使用内联 `source` 或 `compiled`。
- `after` 定位已有字段，补丁路径从原生草稿根节点开始，例如 `/utils`。校验回执的 `changes` 记录实际应用项，`skippedChanges` 记录跳过项。
- 增量修改时保留已有字段的 `fieldId`、组件树位置、校验、联动规则、数据源和其他未提及的属性，只改用户要求的内容。
- 新增字段沿用表单已有的分组与分栏方式：放入语义对应的 `Divider` 分组，短字段可并入已有 `ColumnContainer`。
- 关联表单、成员默认值等需要引用其他资源时，目标表单和字段 ID 通过只读查询取得，不猜测。
- 应用主题、全局样式 CSS 和 `design.md` 不在表单草稿范围内；用户要求调整全局风格时说明需在普通搭建中处理。

## 变更格式

- 一次 `create-form draft` 只传一种模式的数据；字段增删改、联动、校验和补丁分多次调用，后一次在前一次的结果上继续。
- 能用字段增删改表达的需求优先用默认模式：`add` 把字段定义放在 `field` 对象中，可用 `after` 指定已有字段，省略则追加到末尾；`update` 传 `fieldId` 与 `changes`；`delete` 传 `fieldId`。字段写法以 `yida-form-field-config` 为准。
- 字段联动用 `--mode rule`，校验用 `--mode validation`，数据格式以 `yida-form-field-config` 中的规则与校验说明为准。校验回执出现 `skippedChanges` 时，向用户说明哪些校验未应用及原因。
- 移动字段或默认模式无法表达的原生配置用 `--mode patch`（JSON Patch：`add` / `remove` / `replace` / `move`，基于执行前状态），只提交必要改动，保留未变更节点 ID，新节点分配唯一 ID。
