# 资源上下文与补齐判定

## 用途

在 Step 2 使用本文件解析目标资源，再判断复用、补齐、修改还是创建。

先核实已有应用类型。`appTag=CODE_APP` 的全码应用直接加载 `yida-code-app`，不因没有普通页面而进入 `yida-app` 补齐，也不额外创建 Canvas。本文普通页面、表单、流程的补齐规则适用于普通宜搭应用。

## 基于已有应用创建或拆分

迁移、复刻、提取、拆分或合并应用时，通过 `use_skill("yida-app")` 进入基于已有应用流程，先标明读取来源和每个写入目标。源应用的显式链接只确定来源，不触发下表的目标复用；明确允许新建的目标分别创建，已有或预创建目标分别复用。同一个绑定目标不能代表其他新目标也已获操作权限。

## 资源解析顺序

按以下优先级选择 app/page/form/process，上游来源更明确时覆盖下游来源：

1. 本轮用户明确给出的 `appType`、`formUuid`、应用 URL、页面 URL、流程标识或页面/表单上下文；
2. 外部工具注入的当前任务资源上下文；
3. workspace 中的 `project/config.json`、`.cache/<项目名>-schema.json`、`.cache/openyida/**` 等本地 cache/config；
4. 当前会话历史中已创建或已确认的资源；
5. 无资源且用户明确说“从零创建 / 新建另一个 / 创建新应用或新页面”时，允许创建缺失资源；
6. 仍有多个同优先级候选、当前轮显式资源互相冲突，或无法判断目标时，必须先按当前宿主的确认方式询问用户并等待回答。

## 仅凭应用名称定位时的确认

用户只给应用名称、没有明确 `appType` / URL 或已确认目标时，`app-list` 和 `search-yida-platform-objects` 的结果都是候选，不能把搜索首条、语义排名最高、名称最接近或没有测试后缀当成用户已选定的应用。

问办默认先执行 `openyida app-list --keyword '应用名称' --size 100 --json`。`items` 是当前页按名称筛选并按 `appType` 去重后的候选，`pagination.totalCount` 是筛选前的应用总数；不把它当作匹配数。`selection.status=needs_selection` 时立即澄清，不为凑齐列表继续翻页。`resolved` 只在第一页已覆盖完整范围且仅有一个精确名称匹配时返回；`incomplete` 不表示唯一，缺少可靠总数或只看到后续页时也不会自动选中。需要继续定位时保留原关键词、范围和页大小，只读取 `pagination.nextPage`；不得同时切换多个搜索入口。跨页结果按同一规则汇总，发现多个候选就停止并让用户选择。

定位应用只需要应用元数据；不要列出多个候选的表单、读取 schema、试查客户数据或编写批量扫描脚本来推测目标。普通问办选定应用后交给完整会话处理表单与字段选择。

- 命中多个不同 `appType` 的同名或近似名称应用时，必须先让用户选择；即使其中一项名称完全相同，也不能忽略其余候选直接继续。只有唯一候选且名称与用户给出的名称一致时，才可直接使用；只有一个近似名称也要确认，例如不能自行把“客户销售管理”解释为“销售客户管理”。
- 按根技能使用当前宿主的人机确认工具（如 `ask_human`），每个选项对应一个应用，展示真实应用名称和 `appType`，有链接时附上链接。同名但 ID 不同的应用不得合并为一个选项；同一 `appType` 的重复结果可去重。候选较多时分批展示或请用户补充名称/链接，不自行缩减成一个“推荐”应用。
- 提问后等待用户实际回答，确认前不初始化候选应用，不查询其业务数据，也不创建监控；展示选项、默认勾选或 Agent 自己在上一轮猜选都不算用户确认。宿主没有可用的人机确认工具时，在对话中询问并等待，不能自行选择继续。
- `app-list` 仍有后续页时，不能仅凭当前页的一条匹配判定唯一；也不能通过 `limit=1` 或自行截断搜索结果制造唯一候选。

用户已给出唯一标识，或本会话已经确认同一应用且本轮未切换目标时，直接复用，不重复要求选择；已确认应用的连续追问和监控沿用原会话规则。

## 本轮显式目标覆盖注入上下文

外部工具注入的已绑定 app/page/form 只是默认候选，不是锁定目标。若当前会话绑定页面 A，但用户本轮明确给出页面 B 的 URL、`formUuid`、页面名称或其他可识别线索，必须重新解析 B；B 能唯一解析时切换到 B，B 不能唯一解析时 `ask_human`，禁止静默回落到 A。

## 可选资源上下文协议

本地工具不支持时忽略，不作为运行前置。

```json
{
  "kind": "openyida_resource_context",
  "version": 1,
  "app": {
    "appType": "APP_xxx",
    "source": "explicit_prompt|url|agent_bound|workspace_cache",
    "allowCreate": false,
    "precreated": true
  },
  "page": { "formUuid": "FORM_xxx", "source": "explicit_prompt|url|agent_bound|workspace_cache", "allowCreate": false },
  "form": { "formUuid": "FORM_xxx", "source": "explicit_prompt|url|workspace_cache", "allowCreate": false }
}
```

`precreated` 表示该 app 由外部工具提前创建并绑定到本轮任务。字段缺失时按普通已有资源处理。

## create-or-update 判定

| 已解析到 | 正确动作 |
| --- | --- |
| 目标 app | 在该 app 内修改、补齐或发布，不执行 `yida-create-app` |
| 目标 CODE_APP 应用 | 加载 `yida-code-app`，复用应用级源码；没有普通页面不触发普通应用补齐 |
| 目标普通 app 但没有任何页面 | 加载 `yida-app`，复用 app，按 PRD 补齐表单、流程、页面/发布/导航（如需要）；PRD 不需要页面时不强制创建自定义页面 |
| 目标自定义页面 URL / `formUuid` / bound page | 写源码并发布到该页面，不执行 `yida-create-page` |
| 目标表单 `formUuid` | 使用 `yida-create-form-page` 的 update/patch/rule/bind-datasource 模式，不创建同名或同类表单 |
| 目标流程表单 / `processCode` | 使用 `yida-process-rule` 配置或更新流程，不从零执行 `yida-create-process` |
| 目标缺失且用户允许创建 | 记录 `allowCreate=true`，再进入对应创建技能 |

绑定 app 只复用不改名。OpenYida 技能侧不自动修改应用名称；应用名修正如有需要由外部工具侧负责。

## 典型场景

| 场景 | 正确动作 |
| --- | --- |
| `帮我搭建访客系统` + bound app/page | 不 create app/page；直接在已有 app/page 内补表单、写页面并发布 |
| `APP_xxx 现在没有任何页面，帮我补成订单系统` | 加载 `yida-app`；复用已有 app，按 PRD 补表单、流程、页面（如需要）和导航 |
| `在 APP_xxx 里增加客户表和回访页面` | 不 create app；允许按缺口 create form/page |
| `优化这个页面 URL` | 不 create app/page；直接进入 custom-page + publish existing page |
| bound 页面 A，但用户说“修复页面 B 的 xx 字段” | 先解析页面/表单 B；B 有 URL/formUuid 时改 B，只有 B 无法唯一识别时询问用户，不能默认改 A |
| `从零创建一个 CRM 应用` 且无 context | 允许 create app/form/page 并发布 |
| 多个 app/page 候选 | 按来源优先级解析；名称搜索命中多个应用时先让用户选择，不按排名或相似度代选 |

## 命令选择

- 已有显式 `appType`、应用 URL 或已绑定资源上下文中的 `appType` 且能唯一解析时，直接复用该 app，不要调用 `app-list` 做存在性确认。
- 只有用户只给应用名称、存在多个候选、resource context 冲突，或需要诊断目标 app 访问失败时，才运行 `openyida app-list [--type managed|created] [--page N] [--size N] [--keyword <text>] [--json]`。默认查询“我管理的”第 1 页、每页 16 条；问办名称定位使用上面的 100 条结构化命令。关键词只筛当前页，不自动拉取全量。不加 `--json` 时仍输出原有 JSON 数组；加上该参数才输出包含 `items`、分页和选择状态的对象。
- 已知 `appType` 后，查询应用下表单/页面用 `openyida list-forms <appType> [--keyword <text>]`；选择页面发布目标时只用 `formType=display`。
- 查询表单/页面 Schema、字段 ID 或批量字段摘要用 `openyida get-schema <appType> <formUuid|--all> ...`。
- 页面、流程、公式或多表 dataBinding 确实需要多个 `fieldId` 时，对每个目标业务表单最多一次性执行 `openyida get-schema <appType> <formUuid> --field-map-json`，读取完整 JSON 并合并到 `.cache/<项目名>-schema.json`。
- 禁止编造 `list-apps` / `get-app`；不要把 `--app-type` / `--form-uuid` 当成 `list-forms` 或 `get-schema` 的参数。

## 路径口径

- 从仓库根执行页面命令时使用 `project/pages/src/...`。
- 如果 cwd 已是 `<workspace>/project`，使用 `pages/src/...`，不要传 `project/pages/src/...` 导致 `project/project`。
- 读取 PRD、字段 JSON、页面源码或 schema 文件时优先用当前工具的 Read / Glob / Grep；OpenYida CLI 成功输出已经是操作证据，不要再 Bash `cat`/`ls` 复核。
