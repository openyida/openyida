---
name: yida-create-form-page
description: 新建或修改宜搭普通表单，添加业务字段、富文本、联动规则、数据源绑定、加载与提交动作。新建分组使用分割线，横向布局使用分栏；更新时保留未修改的字段和配置。历史分组转换使用 yida-form-layout-upgrade。
---

# 表单页面创建与更新

修改已有字段、选项或校验前，按[修改影响检查](../../references/change-impact.md)核实实际引用和兼容性。

用户要求多语言时，通过 `use_skill` 加载 `yida-i18n` 核对权益和语言配置，由当前 Agent 为 label、placeholder、tips 等提供真实国际化对象；中英文基础能力可使用本地译文。额外原生语种启用和平台智能翻译沿用平台权益，未翻译的回退文案不算已完成翻译。

新建表单用 `Divider` 组织章节，横向排布用 `ColumnContainer`。已有分组的结构升级通过 `use_skill` 加载 `yida-form-layout-upgrade`，先确认替换和权限迁移方案。

> 资源边界：本技能处理普通表单创建与更新。目标不明时先只读确认或询问用户。

已有表单仅美化时，先进入 [ui-improve](../yida-design/sub_skill/ui-improve/SKILL.md)，确认视觉方案并完成可恢复备份后才改视觉属性；保留字段、校验、规则、数据源和动作，不用重新创建或重建组件树实现美化。自定义页 UI 优化也先走该流程，再按原运行时交接页面开发与发布。

## 原生表单详情及关联列表

普通表或流程表已有记录的详情布局先用 `openyida form-detail inspect <appType> <formUuid> --json` 核对模板、草稿、正式版本及来源表。按节点 ID 修改用 `layout --config`，发布用 `publish`，停用与恢复用 `disable` 和 `enable`。表级反向关联用 `relations --config`，同表多列按 OR 匹配，保存立即影响默认与自定义详情。每项命令均在操作名后传应用和表单 ID，先 `--dry-run` 展示差异并向用户确认，再用该次 `--apply <fingerprint>`，失败先重新 inspect。用 `verify --instance` 配合已知实例与预期 ID 核验正式详情。

## Resource-First create/update 判定

执行本技能前必须先解析 app/form resource context：

- 已有目标 `formUuid`、表单 URL、bound form，或 workspace cache/config 中可确认的表单时，字段结构诉求默认走 update/patch/rule/bind-datasource 模式；不要再 create 同名或同类表单。
- bound form/page 只是默认候选，不是锁定目标；如果当前会话绑定表单或页面 A，但用户本轮明确要求修改 B 的字段，必须先解析 B 对应的表单 `formUuid`。B 能唯一解析时改 B；B 无法唯一解析或字段归属不清时问用户；禁止默认改 A。
- 已有目标 app 但缺少业务数据表，且用户明确要求“增加客户表 / 新建订单表 / 新增数据收集入口”等，才使用 create 模式创建新表单。
- 用户给页面 URL 或自定义页面 `formUuid` 且诉求是优化页面 UI 时，先走 `yida-design` 的 ui-improve 确认和备份，再交给页面源码开发和 `yida-publish-page`；不要创建表单。
- 多个表单候选时按根技能来源优先级选择；同级冲突、字段目标不明或无法判断要改哪张表时才问用户。

## 严格禁止 (NEVER DO)

- 不要编造 formUuid，必须从命令返回的 JSON 中提取
- 不要猜测 fieldId。字段级命令优先用字段 `label`，必要时用已知 `fieldId` 或 `tableLabel + label`；CLI 会读取当前表单、定位字段并返回 compact evidence。只有字段解析失败或歧义、patch 底层路径或页面/公式/流程确实需要多字段映射时，才用 `yida-get-schema` 一次性取证。
- 不要用此命令操作数据记录（增删改查），应使用 `yida-data-management`
- 不要用 shell heredoc、`cat`/`echo`/`printf`/`tee` 或重定向生成字段、变更、补丁、规则、数据源 JSON 文件
- OpenYida CLI 不要加 `2>/dev/null`；失败时保留 stdout/stderr 诊断，遇到 DENIED 或重复失败必须换策略
- 多表单 batch 契约已在本技能给出时，不要再调用 `create-form batch --help`、`create-form batch --check`，也不要搜索 CLI 安装目录或源码来探测格式；这些调用同样占用本轮唯一一次 batch 调用名额

## 严格要求 (MUST DO)

- 拿到或确认真实 `formUuid` 后，用于后续字段更新、数据绑定和页面入口配置。
- create 成功后，将 formUuid 记录到 `.cache/<项目名>-schema.json`
- `create`、`batch` 新建步骤和 `resume` 自动保存服务端默认数据视图，将已显示的实例标题置于最后一个数据列；核对回执 `defaultView.readbackVerified=true`。视图未完成时保留已创建的 formUuid；保存已受理但回读待确认时按 `nextAction` 只读核验，不重放写入或新建表单。用户指定列配置时，创建后再用 `yida-form-view` 保存并回读。
- 完整应用生成场景中，create 成功并记录 formUuid 后，把核心普通表单交给 `yida-data-management` 默认写入 1-3 条业务化示例记录。
- 迁移、复刻或拆分应用时沿用已确认的数据计划，不默认写入示例记录；保留来源业务约定，真实字段和引用按目标映射适配，历史记录与试用数据分别处理。
- update / add-option / bind-datasource / validation / rule 等字段级操作不要求先执行外部 `get-schema`；直接提交 compact JSON 或字段 label/fieldId，CLI 会读取当前表单、定位字段，并在成功 JSON 中输出 compact `resolved`/`updatedProps` evidence。字段解析失败或歧义时，按 `diagnostics[].candidates` 补 `tableLabel`、修正 label，或再执行一次 compact `get-schema`。
- 字段定义或变更定义需要落盘时，必须使用 agent 的结构化文件写入工具创建到 `<projectRoot>/.cache/openyida/<项目名或任务名>/`，例如 `<projectRoot>/.cache/openyida/pm/pm-fields-team.json`
- 创建或更新表单结构时，按[布局决策规则](#布局决策规则)规划组件树；编辑已有表单时保留原组件树
- **重复结构化记录默认使用 `TableField`**：用户未指定具体字段类型时，凡一个业务字段承载多条同构记录，且每条记录由一组固定子字段组成，必须用 `TableField + children` 建模，不以字段名称或业务领域作为判断依据；用户明确指定具体字段类型时按用户要求执行，不将模型推断、跨会话记忆或历史兼容性说法视为用户指定。未在当前应用、当前提交链路验证的限制不能作为字段改型依据。
- **本技能不读写 memory**：formUuid 等信息输出到 stdout，通过 `.cache/<项目名>-schema.json` 持久化，不依赖跨会话的 memory 状态

## 适用场景

用户需要“创建表单”“新建表单”“新增字段”“修改字段”“删除字段”“修改表单结构”“字段显示隐藏联动”“onChange 自动带出”“搜索选择字段绑定数据源”时使用。

关键区分：

| 用户意图 | 选择 |
|------|------|
| 创建新表单 / 设计字段结构 | 本技能 `create` 模式 |
| 增删改字段结构 | 本技能 `update` 模式 |
| 表单级 JS 加载、提交前拦截、提交后动作 | 先读 [表单加载与提交动作](references/advanced-form-modes.md#表单加载与提交动作)，`patch` 模式使用 `form-action` |
| 配置 OpenYida 尚未封装的平台字段属性/动作 | 本技能 `patch` 模式；字段事件动作使用原子 `field-action`，先读 [advanced-form-modes.md](references/advanced-form-modes.md) |
| 字段显示隐藏、只读、自动赋值 | 本技能 `rule` 模式，先读 [advanced-form-modes.md](references/advanced-form-modes.md) |
| 选项字段远程搜索数据源 | 本技能 `bind-datasource` 模式，先读 [advanced-form-modes.md](references/advanced-form-modes.md) |
| 表单数据记录增删改查 | `yida-data-management` |
| 字段公式、默认值、计算 | `yida-formula` |
| 流程审批规则 | `yida-process-rule` |
| 连接器动作创建 | `yida-connector` |

## 可编辑的初始值

新单或新增明细行需要预填内容时，普通表单、流程表单、批量建表和子表字段都使用 `initialValue`。运行时按实际填报人和业务日期求值。不要将搭建人 ID 或搭建日期写成固定值。以下是报销单的字段示例。

```json
[
  {"type":"EmployeeField","label":"申请人","initialValue":{"variable":"currentUser"}},
  {"type":"DepartmentSelectField","label":"申请部门","initialValue":{"variable":"currentDepartment"}},
  {"type":"DateField","label":"申请日期","initialValue":{"variable":"today"}},
  {"type":"NumberField","label":"报销金额","initialValue":{"value":0}},
  {"type":"SelectField","label":"状态","options":["待提交","已提交"],"initialValue":{"value":"待提交"}}
]
```

- `value` 支持单行及多行文本、数字、日期时间的毫秒时间戳、单选内部值、多选内部值数组。选项须来自该字段的静态可选项。固定成员、部门用已核实的 `[{"value":"真实ID","text":"显示名称"}]`，单选至多一个。默认所属部门交给宜搭的主部门规则，核对多部门、无部门用户及必填校验。
- `value`、`variable`、`clear:true` 三选一。不要同时写旧默认值、选项默认勾选或公式。省略时保持组件原行为，成员默认当前人。要留空，显式配置 `{"clear":true}`。
- 从已发布聚合表带出数值使用独立的 `aggregate-linkage` 补丁，按 `use_skill("yida-aggregate-table", "聚合结果联动")` 映射全部维度并核对填报页结果。
- 更新使用 `[{"action":"update","label":"申请人","changes":{"initialValue":{"clear":true}}}]`。补丁用 `field-props` 的 `props.initialValue`。只有用户明确要求替换业务计算公式时，才在 `initialValue` 内另加 `"replaceFormula":true`。既有数据需确认后使用 `--force`。
- 用 `create-form validate-fields` 预检，创建或更新成功后核对 `initialValuesVerified:true`。重复设置且无差异时返回 `mutationPerformed:false`。保存状态不明时只用 `get-schema <appType> <formUuid> --full --json` 复查，避免重放。验收请实际打开新单、修改并提交，检查旧单及历史空值。数据命令写入时需单独提供业务值。

## 多表单创建

同一轮需要新建两个及以上普通表单时，必须按 [并行创建表单](references/batch-forms.md) 把全部表单写入同一个 `forms.json`，并且只调用一次 `openyida create-form batch <appType> <任务文件> --json`。独立表单和关联表单放在同一任务文件中，依赖通过 `dependsOn` / `$form` 表达，由 CLI 在一次 batch 内部完成分组、真实 `formUuid/fieldId` 回读和依赖调度；不要手工拆成多次 batch，也不要逐个调用 `create-form create`。调用前先确认 CLI 的实际项目根目录，并让 Write 创建的绝对路径与 Bash 使用的任务文件指向同一个物理文件：常见 `<workspace>/project` 布局中应写入 `<workspace>/project/.cache/openyida/<项目名>/forms.json`，再从该项目根传 `.cache/openyida/<项目名>/forms.json`。先用 Read 确认任务文件存在。batch 返回 background pending 时等待运行时投递完成结果，不得再次调用 batch。只有修改已有表单、恢复已有 `formUuid`，或当前 batch 契约无法表达依赖时，才走明确的非 batch 路径并说明原因。

主技能内的最小任务文件契约如下：

```json
{
  "forms": [
    { "key": "customer", "title": "客户", "fields": [{ "type": "TextField", "label": "客户名称", "required": true }] },
    { "key": "contact", "title": "联系人", "fields": [{ "type": "TextField", "label": "联系人姓名", "required": true }] },
    {
      "key": "relation",
      "title": "客户联系人关系",
      "dependsOn": ["customer", "contact"],
      "fields": [{
        "type": "AssociationFormField",
        "label": "关联客户",
        "associationForm": {
          "appType": "APP_XXX",
          "formUuid": { "$form": "customer" },
          "formTitle": "客户",
          "mainFieldId": { "$form": "customer", "field": "客户名称" },
          "mainFieldLabel": "客户名称",
          "mainComponentName": "TextField"
        }
      }]
    }
  ]
}
```

`fieldsFile` 也可替代内联 `fields`，其路径相对 `forms.json` 所在目录；已有完整表单可提供 `formUuid` 回读复用。batch 项的 `icon` 与 `locale` 遵循 [create 模式](#create-模式)的同名参数规则。普通多表单创建的执行顺序固定为：确认 `projectRoot` → Write 一个任务文件 → Read 确认文件 → 唯一一次真实 batch → 使用 batch 结果和必要的 compact `get-schema` 回读。

最小 `forms.json` 结构如下；`fieldsFile` 相对 `forms.json` 所在目录解析：

```json
{
  "forms": [
    { "key": "customer", "title": "客户", "fieldsFile": "customer-fields.json" },
    {
      "key": "order",
      "title": "订单",
      "fieldsFile": "order-fields.json",
      "dependsOn": ["customer"]
    }
  ]
}
```

关联字段的引用放在 `associationForm` 内。推荐使用紧凑写法 `"associationForm": { "$form": "customer", "field": "客户名称" }`；batch 会将其规范化为 `associationForm.formUuid` 和 `associationForm.mainFieldId`。完整写法则分别在 `formUuid` 使用 `{ "$form": "customer" }`、在 `mainFieldId` 使用 `{ "$form": "customer", "field": "客户名称" }`。

Batch 以任务文件指纹和 `<forms.json>.state.json` 共同标识一次批量操作，恢复动作由结果中的 `recoveryAction` 唯一决定：

| 当前结果 | 状态事实 | 下一动作 |
| --- | --- | --- |
| background pending | 原任务仍在执行，task/state/lock 保持为同一操作 | 保持当前执行单元，后续只接收该任务的最终结果 |
| `FORM_BATCH_PARTIAL_FAILURE` + `rerun_unchanged_plan` | 已知 `formUuid` 已记录在 state，原任务指纹可安全恢复 | 后续使用原任务文件和原参数重新执行同一 batch，由 CLI 从 state 复用已知资源 |
| `verify_pending_schemas` | 已有表单 ID，结构仍待核验 | 依次执行 `nextAction[].argv` 只读核验。结构不可用或字段不符时保留原任务和状态，报告待核验；确认字段完整后再用原计划接续。 |
| `verify_pending_default_views` | 已知表单的默认视图待核验；字段状态另看 `schemaVerified` | 按 `nextAction` 检查原视图；inspect 的 `writableConfigHash` 等于保存回执 `expectedHash` 才能确认。已核验的字段依赖可继续，待验证视图不能算完成 |
| `FORM_BATCH_PARTIAL_FAILURE` + `inspect_unknown_write_then_reconcile` | 至少一个远端写结果缺少资源 ID，当前指纹进入待核对状态 | 先回读远端资源；核对完成后建立新的 reconcile 任务，用已确认 `formUuid` 表示已有表单，仅保留确定尚未创建的任务 |

保存结果未知时，即使取得了 `formUuid`，也只能先核验原结构，不能将暂时空读当成可重建的空壳。每个结果状态只沿表中对应的下一动作推进。

## 官方表单示例范式

字段涉及金额计算、默认日期、人员、明细汇总或校验公式时，编写配置前通过 `use_skill` 加载 `yida-formula`，查看“写配置前先处理这些易错点”。引用新字段时先复用创建结果的字段映射，再配置公式；保留已有公式、校验及其他属性。普通子表字段使用子字段自身 ID，并区分同行计算和整列汇总。

官方示例中心的表单类能力大多用 `FormContainer + 标准字段 + 字段属性/公式/联动` 承载，少量 `RichText` 用于说明。创建或更新表单时优先按这个顺序落地：

1. 字段结构：用 `TextField`、`NumberField`、`DateField`、`EmployeeField`、`SelectField`、`TableField`、`AssociationFormField` 等标准字段表达数据模型。
   电话号码使用 `TextField` 加 `validation: [{ "type": "regex", "pattern": "^1[3-9]\\d{9}$", "message": "请输入正确的 11 位手机号码" }]`；不要创建或 patch `PhoneField`。CLI 会把正则规则编译为 `customValidate`。
2. 字段公式：计算、默认值、日期/文本转换等用字段 `valueType: "formula"`、`complexValue.formula`、`formula`，不要改写成自定义页面 JS。
3. 字段联动：显示隐藏、只读、onChange 自动赋值优先用 `rule` 模式；只有 OpenYida DSL 不覆盖的平台属性才用 `patch`。
4. 说明/示例文字：需要解释能力时可增加 `RichText` 或说明字段，但业务字段仍应保持结构化。
5. 提交后跨表/通知/流程动作不要塞进字段 JS；分别交给 `yida-integration`、`yida-process-rule` 或 `yida-connector`。

## 布局决策规则

原生表单支持组件化布局。按任务规划顶部、左侧、主体、右侧和字段间区域，再将组件与字段放入对应区域。

- 区域设计：先写清每个区域的组件、作用和响应式规则，再安排字段。
- 字段排布：长文本、附件、地址和子表通常整行；短字段可按业务关系放入 `ColumnContainer`。可采用单列、局部多列、主次分栏或多区域布局。
- 组件选用：业务字段负责数据采集，Tab/切换负责导航，按钮组/操作入口执行业务动作，图片或图形建立视觉焦点，状态区提供反馈，标题与 `Divider` 组织层级和节奏，`ColumnContainer` 组织横向字段。编辑已有表单时保留现有组件。
- 分组规则：普通业务分组和章节分隔使用 `Divider`；横向字段组合使用 `ColumnContainer`。
- Divider 样式：同一应用的所有普通表单和流程表单默认共用一种 `dividerType`。先按应用业务场景、密度、标题长度和主题从 [23 个可见样式](references/form-field-properties.md#divider) 选定并记录到 `design.md`，各表单及后续新增表单显式复用；用户指定的例外优先，局部编辑保留未涉及样式。
- 深色表单配色：先区分深色内容与仅深色导航，再按[分割线配色引导](../yida-design/references/native-form-styles.md#分割线弱背景)选择背景和标题色。默认继承主题；默认绑定不适合时可用 `colorType: "custom"` 成组设计主色、辅助色、标题色，无需用户逐项指定。内嵌椭圆等复合样式分别考虑外条、内底和文字，不能直接沿用浅底配浅字；已有页面局部修复不随意改动全局品牌色。
- 主色实底标题与 label：`dark-bar`、`light-left-title` 等样式的文字位于主色块时，优先考虑白色/近白色，并按实际亮度成组调整局部底色；自定义时显式填写 `titleColor`。章节与字段 label 同时考虑字体、字重、对齐和间距，不靠压暗 label 突出章节。具体见[主色实底标题与字段标签](../yida-design/references/native-form-styles.md#主色实底标题与字段标签)。

## 企业级表单质量规则

生成企业级表单时按以下规则执行：

- 字段必须先覆盖 PRD 明确要求，再按真实业务补充少量必要字段，避免堆砌冗余字段。
- 内容较多时，按[布局决策规则](#布局决策规则)为各区域选择组件。
- 完整业务应用包含多张表单时，表单之间应有业务关联；涉及数据流转的主表建议有文本型业务编号/名称字段，涉及时间、金额、数量的业务应使用日期/数值字段表达。
- 复杂业务表单应自然使用多种字段类型，例如文本、数值、日期、选择、成员/部门、附件、子表、关联表单；字段类型多样性服务于业务语义。
- `TableField` 必须提供 `children` 子字段，`AssociationFormField` 必须提供关联表单信息。
- 审批人、审批状态、审批节点等流程运行字段由流程能力承载；表单只收集业务数据。
- 表单标题、字段 label/title、选项、提示语、校验文案、动作源码、字段 JSON 常量和字段 JSON 文件路径都禁止 emoji；`create-form` 报 emoji 错误时必须修改字段 JSON 或路径，不能重复 create 或用同义命令绕过。

## 表单布局样式

- 提交、编辑和记录详情与导航、应用框架、自定义页面共用 `design.md` 的整体风格。按 [表单样式与提交页背景](../yida-design/references/native-form-styles.md) 将字体、控件、状态、背景与底栏规则写入同一份应用主题 CSS。
- 布局结构按[布局决策规则](#布局决策规则)执行，并在 `design.md` 记录列宽、标签位置、分组间距与响应式安排。
- `--theme default|compact|comfortable` 配置页面密度；应用主题 token 配置完整视觉风格。美化已有表单时保留现有 `formUuid` 和字段结构，只更新布局与主题。
- 局部多列容器使用统一、克制的背景。
- 流程表单优先采用单列和清晰分段，颜色用于章节识别。
- 用户指定颜色，或默认绑定不适合当前主题下的分割线时，可写入 `colorType: "custom"`，成组设计主色、辅助色和标题色；无需等待用户逐项指定色值。

## create 模式

```bash
openyida create-form create <appType> <formTitle> <fieldsJsonOrFile> [--layout single|double] [--theme default|compact|comfortable] [--label-align top|left|right] [--icon auto|<iconName>] [--locale zh_CN|en_US|ja_JP] [--open|--no-open]
# 文件路径示例：.cache/openyida/<项目名或任务名>/<表单名>-fields.json
```

默认不传 `--icon`，由 CLI 根据表单标题和字段语义选择导航图标，再更新导航节点并回读校验。只有用户明确指定某个图标时才传 `--icon <iconName>`；普通搭建不得调用 `openyida create-form icons` 枚举候选，也不得先猜图标、失败后再探索。`icons` 仅供用户明确指定但值不合法时的人工诊断。表单导航图标是纯图标名（如 `name-card`、`Project`、`Todo`、`clock`），不是应用图标的 `xian-*%%color` 协议。

导航图标更新必须先读取 `getFormNavigationListByOrder.json` 的当前节点，保留完整节点及 `gmtModified`、`formType`、`isNewForm`、`listOrder` 等原值，将 `title` 序列化为 JSON，沿用节点的 `formUuid`（缺失时使用 `NAV-SYSTEM-FROM-ME-UUID`），仅替换目标 `icon`。再请求带 `_api=Nav.update&_mock=false&_stamp=...` 的 `updateFormNavigation.json`，最后重新读取导航列表校验图标。禁止仅凭 formUuid 拼一个精简更新 payload。

> 文件先用 create_file / Write / file edit tool 创建。上方路径默认从 OpenYida project 工作目录执行；如果从 workspace 根执行命令，传 `project/.cache/openyida/<项目名或任务名>/<表单名>-fields.json`。

输出：

```json
{"success":true,"formUuid":"FORM-XXX","formTitle":"用户信息表","appType":"APP_xxx","fieldCount":4,"icon":"name-card","iconSource":"auto","url":"{base_url}/APP_xxx/workbench/FORM-XXX","formUrl":"{base_url}/APP_xxx/workbench/FORM-XXX","appUrl":"{base_url}/APP_xxx/workbench"}
```

`url` 是兼容字段，与 `formUrl` 表示同一表单入口；`appUrl` 表示应用工作台入口。普通表单保存成功后进入可用状态，自定义展示页使用 `publish-page` 生命周期。终态交付按用户请求的层级选择对应权威入口和 `resourceType`/`resourceId`：应用级使用 `appUrl`、`app_home`、`appType`，表单级使用 `formUrl`、`form`、`formUuid`。

完整应用模式下的下一步：

创建成功必须经过保存后及导航更新后的真实 schema 回读核验。若返回 `CREATE_FORM_CREATE_READBACK_MISMATCH` 或读取失败，保留返回的 `formUuid`，按下方半成功恢复流程处理，不能重跑 create 生成第二张表单。

1. 将 `formUuid`、字段摘要和字段 JSON 路径写入 `.cache/<项目名>-schema.json`。
2. 对需要作为页面列表、看板或详情数据源的核心普通表单，加载 `yida-data-management`。
3. 用 `openyida get-schema <appType> <formUuid> --field-map-json` 获取真实 `fieldId`，按数据技能每表一次 `data seed form --json` 写入 1-3 条业务化记录，保留回执供关联与恢复使用。
4. 写入失败时不要在表单技能里重建表单；保留表单，报告数据写入失败原因，页面阶段展示空态和登记入口。

### create 失败恢复决策树

create 命令失败后，不要立刻重复同一条 create：

1. 先确认字段 JSON 文件存在，且内容是结构化写入后的最终字段数组/对象，不是半截 JSON、update changes 或 shell 拼接残留。
2. `schemaReadbackPending=true` 时先按 `nextAction.argv` 只读核验原表，结构不可用或字段不符时停止写入。默认视图失败先执行回执 `nextAction.argv` 的只读检查，核对原视图，不用 `resume` 重放已受理或未知的视图写入。其他字段保存失败时，先按 `formUuid` 回读；缺少 ID 时用 `openyida list-forms <appType> --keyword "<表单名>"` 查找。仅字段缺失且归属明确时使用 `openyida create-form resume <appType> <formUuid> <fieldsJsonOrFile> --json` 补齐兼容字段。冲突或结果未知时停止；普通已知修改用 `update` / `patch`。
3. 只有确认远端没有同名目标表单，并且已经修改输入文件、参数、登录态或组织后，才重试 create。
4. 同一 create 命令最多重试 2 次；仍失败时停止并带上完整 stdout/stderr、字段文件路径、appType、表单名和已发现的 formUuid 给用户。

create、update 和 resume 按[交付契约](../yida-design/references/ask-human-interaction-contract.md#统一写法)提供真实入口与本轮结果；修改只总结本轮变化。

## update 模式

修改已有表单的字段时，先核对组织、应用、表单、父路径和字段。主子表重名时用真实 fieldId 消歧，新增位置也要唯一。预览和提交按整批变更后的中文、英文、日文字段名分别检查，同一主表或同一子表内不得引入同一语言的新重名。不同子表可重名，已有重名不影响无关修改。表单更新用 compact changes，字段属性补丁用 `patch` 的 `field-props`。先核对当前 CLI 命令清单支持以下选项，旧版不得靠追加参数试探预览。

```bash
openyida create-form update <appType> <formUuid> --data-file <changesJsonOrFile> --dry-run --json
openyida create-form patch <appType> <formUuid> <patchJsonOrFile> --dry-run --json
```

1. 预览只看配置。核对实际差异、影响范围和必须保留的内容。用业务名称说明改前改后，列明对已有数据、默认视图和其他使用方的影响。预览内容超出要求、目标不唯一或关键影响不明时停下。无差异不提交。
2. 只执行用户授权的修改。涉及字段结构、公式、历史记录或可见范围的变更先展示风险并确认。指纹用于校对输入和线上版本，不能代替用户确认。应用时可能查询存量记录，需事先获得相应权限。
3. 沿用同一输入，将 `--dry-run` 换成 `--apply <fingerprint>`。若提示已有数据，先核实具体风险并取得对应确认，再保留原指纹追加 `--force`。指纹失效时重新预览。禁止去掉保护参数、切换到直接写入或全量覆盖来绕过拒绝。
4. 保存后核对实际 ID、目标和非目标配置及 `readbackVerified`。写入结果未知时只读复查，不重发。修改公式还需核对业务样本。

预览与按指纹提交适用于以下变更。其他专项操作按各自的输入和校验要求处理。
- `update` 的 `add` 在主表添加普通业务字段，可用 `before` 或 `after` 指定位置。预览检查类型、名称、必填和插入位置，保存后从 `addedFields` 取真实 ID。子表、关联表单和流水号使用专属配置。
- `update` 的 `update` 可改 `label`、`placeholder`、`required`、`formula`。`patch` 的 `field-props` 可改 `label`、`placeholder`、`tips`、`formula`。公式摘要仅用于比对，还需检查实际表达式与字段引用。

位置参数和 `--data-file` 是 update 的两种输入方式，不能同时使用。以下为普通更新的回执示意。


输出：

```json
{"success":true,"formUuid":"FORM-YYY","appType":"APP_XXX","changesApplied":1,"changes":[{"action":"update","label":"备注","changedProps":"required","resolved":{"label":"备注","fieldId":"textField_xxx","componentName":"TextField"},"updatedProps":{"required":true}}],"url":"{base_url}/APP_XXX/workbench/FORM-YYY","formUrl":"{base_url}/APP_XXX/workbench/FORM-YYY","appUrl":"{base_url}/APP_XXX/workbench"}
```

常见 compact changes：

```json
[
  { "action": "update", "label": "备注", "changes": { "required": true } }
]
```

字段不存在、重名或歧义时，CLI 会返回 `success:false`、`diagnostics[].code` 和 compact `candidates`；优先按候选补充 `tableLabel`、改用 `fieldId` 或修正 label 后重试。只有仍不明确、需要底层 patch path，或要为页面/公式/流程生成多字段映射时，才调用 `get-schema --compact --resolve-fields` 或 `--field-map-json`。

字段级内置解析也覆盖常用高级字段命令：

```bash
openyida create-form add-option <appType> <formUuid> <fieldLabelOrId> <option1> [option2] ...
openyida create-form bind-datasource <appType> <formUuid> <fieldLabelOrId> <dataSourceJsonOrFile>
openyida create-form validation <appType> <formUuid> <validationsJsonOrFile>
openyida create-form rule <appType> <formUuid> <rulesJsonOrFile>
```

`validation` / `rule` JSON 可优先写 label，例如 `{ "field": "备注", "type": "required" }`；若位于子表或存在重名，补 `{ "tableLabel": "明细", "field": "备注" }` 或直接使用已知 `fieldId`。成功 JSON 会返回每条规则或事件绑定的 compact `resolved` evidence；失败只返回 compact `diagnostics[].candidates`，不会打印完整字段列表。

常见字段比较、条件必填优先用结构化规则。这里自定义 `expression/formula/source` 接收的是 JavaScript，例如 `Number(value) <= Number(getFieldValue('numberField_stock'))`，自定义校验返回 `true` 表示通过。原生公式校验则读取 [校验保存说明](../yida-formula/references/expression-formats.md#提交校验)，确认公式原文、预处理后的执行内容及阻断含义。

字段校验引用其他字段时，先确认是否要求实时提示。需要时按[跨字段重校验](references/advanced-form-modes.md#跨字段重校验)配置依赖字段的触发动作，并验证错误出现与清除。

## 半成功 create 恢复

create 已返回真实 `formUuid`、但字段保存或回读未完成时，使用以下保守恢复命令。默认视图失败先按 `nextAction.argv` 只读核验；该命令会保存默认视图，不能当作视图回读工具：

```bash
openyida create-form resume <appType> <formUuid> <fieldsJsonOrFile> --json
```

该命令先回读目标表单并核对字段，只添加可唯一判定的缺失字段，保存后再次回读。字段按完整子表路径与字段名定位，再核对组件类型；主表和不同子表允许使用相同字段名，布局容器不改变作用域。新建后的字段验收与 `resume` 共用此规则，无需为避开重名而改业务字段名。

同一作用域内同名异类型、重复目标字段、归属不匹配或回读不确定时均停止且不写入，诊断中的 `tablePath` 标明子表范围。已有子表缺失子字段时，不会将它补到主表；它不会新建替代表单，也不会覆盖已有字段。

`resume` 的保存端 HTTP 5xx 恢复流程固定为：精确回读目标表单；目标字段已存在时收口为成功，目标字段缺失且无冲突时绑定最新服务端 revision 执行一次保存，再做最终回读。成功 JSON 提供真实 `formUuid`、表单入口 `url`/`formUrl` 和应用工作台入口 `appUrl`，据此完成终态交付；用户要求资源 ID 时，将已验证的 `formUuid` 写入终态 artifact 的可见 `description`。


输出示例（已有两个字段，补齐一个字段）：

```json
{"success":true,"appType":"APP_XXX","formUuid":"FORM-YYY","completedStages":["read_target","verify_ownership","compare_fields","add_missing_fields","save_schema","verify_final_schema"],"requestedFieldCount":3,"existingFieldCount":2,"addedFieldCount":1,"finalFieldCount":3,"recoveredBlankShell":false,"url":"{base_url}/APP_XXX/workbench/FORM-YYY","formUrl":"{base_url}/APP_XXX/workbench/FORM-YYY","appUrl":"{base_url}/APP_XXX/workbench"}
```

`resume` 的终态交付沿用相同入口映射：应用级交付选择 `appUrl` / `app_home`，表单级交付选择 `formUrl` / `form`；`url` 继续兼容表单入口。

## 高级模式

高级模式只在用户明确要求或普通 create/update 不足时使用，执行前必须先读取 [advanced-form-modes.md](references/advanced-form-modes.md)。

| 模式 | 命令 | 何时使用 |
|------|------|------|
| `patch` | `openyida create-form patch <appType> <formUuid> <patchJsonOrFile>` | 受控修改表单底层配置；字段事件动作必须用 `field-action` 并确认 `designerBindingFound: true`、`readbackVerified: true` |
| `rule` | `openyida create-form rule <appType> <formUuid> <rulesJsonOrFile>` | 字段显示隐藏、只读、自动赋值、onChange 带出 |
| `validation` | `openyida create-form validation <appType> <formUuid> <validationsJsonOrFile>` | 字段校验规则，优先用内置校验，复杂场景再用 customValidate |
| `bind-datasource` | `openyida create-form bind-datasource <appType> <formUuid> <fieldLabelOrId> <dataSourceJsonOrFile>` | 选项字段绑定远程搜索数据源；成功输出 `resolved` |
| `add-option` | `openyida create-form add-option <appType> <formUuid> <fieldLabelOrId> <option1> [option2] ...` | 给已有选项字段追加选项；成功输出 `resolved` |

## 字段定义 JSON 高频范式

字段 JSON 详细属性、`Divider` / `ColumnContainer` 结构、update changes 和完整字段类型表见 [field-definition-guide.md](references/field-definition-guide.md)。

常用结构：

```json
[
  { "type": "Divider", "title": "基本信息", "dividerType": "light-left-bar" },
  {
    "type": "ColumnContainer",
    "layout": "6:6",
    "children": [
      [{ "type": "TextField", "label": "申请人", "required": true }],
      [{ "type": "DepartmentSelectField", "label": "所属部门" }]
    ]
  },
  { "type": "Divider", "title": "业务信息", "dividerType": "light-left-bar" },
  { "type": "TextField", "label": "事项名称", "required": true },
  { "type": "SelectField", "label": "优先级", "dataSource": ["P0", "P1", "P2"] },
  { "type": "AttachmentField", "label": "附件" }
]
```

常用 update changes：

```json
[
  { "action": "add", "field": { "type": "TextField", "label": "备注" }, "after": "事项名称" },
  { "action": "update", "label": "优先级", "changes": { "required": true } },
  { "action": "delete", "label": "旧字段" }
]
```

## 常用字段类型

| 字段类型 | 说明 | 特殊说明 |
|------|------|------|
| `TextField` / `TextareaField` | 单行 / 多行文本 | 最常用文本字段 |
| `EditorField` | 可填写的原生富文本 | PC 端填写和编辑，按记录保存 |
| `NumberField` | 数字 | 金额、数量、分值 |
| `DateField` / `CascadeDateField` | 日期 / 日期区间 | 流程表单常用 |
| `SelectField` / `RadioField` | 单选 | 创建字段 JSON 时必须提供 `dataSource`，不要省略或只写旧式 `options` |
| `CheckboxField` / `MultiSelectField` | 多选 | 创建字段 JSON 时必须提供 `dataSource`，不要省略或只写旧式 `options` |
| `EmployeeField` | 成员 | 细节见 [employee-field.md](references/employee-field.md) |
| `DepartmentSelectField` | 部门 | 支持 `multiple` |
| `AttachmentField` / `ImageField` | 附件 / 图片 | 表单内上传能力 |
| `TableField` | 子表 | `children` 必填，子表不能嵌套子表 |
| `AssociationFormField` | 关联表单 | 细节见 [association-form-field.md](references/association-form-field.md) |
| `SerialNumberField` | 流水号 | 细节见 [serial-number-field.md](references/serial-number-field.md) |
| `Divider` / `ColumnContainer` | 分组 / 局部多列 | 细节见 [field-definition-guide.md](references/field-definition-guide.md) |

## 参考文件

| 文档 | 何时读取 |
|------|------|
| [field-definition-guide.md](references/field-definition-guide.md) | 需要完整字段属性、`Divider` / `ColumnContainer` 结构、update changes 或字段类型表时 |
| [advanced-form-modes.md](references/advanced-form-modes.md) | 使用 patch / rule / validation / bind-datasource 高级模式前必须读取 |
| [form-field-properties.md](references/form-field-properties.md) | 需要字段属性细节或平台属性映射时 |
| [employee-field.md](references/employee-field.md) | 成员字段配置 |
| [association-form-field.md](references/association-form-field.md) | 关联表单字段配置 |
| [serial-number-field.md](references/serial-number-field.md) | 流水号字段配置 |

## 注意事项

- `appType` 必须来自已创建应用或用户提供
- 字段类型必须使用标准组件名，如 `TextField`、`SelectField`
- 电话字段固定使用 `TextField` 加正则自定义校验；读取已有表单时可以识别历史 `PhoneField`，但不得把它作为新建或 patch 能力。
- `SelectField`、`MultiSelectField`、`RadioField`、`CheckboxField` 固定选项必须提供 `dataSource`；远程选项字段必须提供 `remoteDataSource` 或通过 `bind-datasource` 配置，不要生成无选项源的字段 JSON。
- `TableField` 必须提供 `children`，且子表不能嵌套子表
- `AssociationFormField` 必须提供 `associationForm`
- update / add-option / bind-datasource / validation / rule 按字段 `label`、`fieldId` 或 `tableLabel + label` 解析并要求唯一命中；如果有重名字段，先看命令返回的 `diagnostics[].candidates`，可用 `tableLabel` 或 `fieldId` 缩小范围，仍不明确时再用 `get-schema --compact --resolve-fields`。

## 异常处理

| 异常场景 | 处理方式 |
|---------|----------|
| create 返回失败 | 检查 appType 是否正确，确认登录态有效 |
| 字段级命令找不到字段 | 先看命令 JSON 的 `diagnostics[].candidates` 修正 label、补 `tableLabel` 或改用已知 `fieldId`；仍不明确时再用 `openyida get-schema --compact --resolve-fields` |
| 字段类型不支持 | 查阅字段定义参考中的支持列表 |
| 子表字段创建失败 | 确认 `children` 数组格式正确，子表字段不能嵌套子表 |
| 返回 JSON 中无 formUuid | 按前述创建恢复规则先查询并恢复已有结果；结果未知时停止，仅确认未创建且修正失败原因后才重试 |


应用整体设计可使用[应用风格模板或自由创意](../yida-design/references/application-style-library.md)。导航、自定义页面、表单与详情继承同一设计语言；自由创意从业务推演。模板中的原生布局 JSON 用于建立结构，使用时填入真实字段并核对间距和响应式。表单组件树按[布局决策规则](#布局决策规则)创建。
