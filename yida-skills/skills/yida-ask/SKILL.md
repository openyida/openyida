---
name: yida-ask
description: 查询和分析已有宜搭业务、解释流程和审批、查任务与权限、追踪业务关系，以及通过已发布业务动作预览确认后办理。适用于日常问办；创建应用、设计表单或修改流程配置仍走相应搭建技能。
---

# 宜搭问办

优先使用 `openyida ask`，必要时按[只读降级规则](references/query-analysis.md#只读降级)完成查询。先遵循根技能的环境与登录规则；桌面和 Web 使用同一命令与技能。不读取、保存或输出宿主凭证，不管理连接器。准备完成后继续用户原始业务任务。

## 收到 interaction：原生提问后再恢复

每次 `ask question/reply/status/result` 返回后，先检查是否存在待处理 `interaction`，再判断本轮是否完成；即使同时返回 `status=completed`，也不能跳过交互。

1. 保留本次实际 `session_id`、`run_id`、`interaction.interruptId` 和 `revision`，按原问题、选项及实际提案调用宿主已经暴露的原生用户提问工具。千问办公 OpenCode 使用 `question`；其他宿主使用其实际可用的 AskUserQuestion / ask_human 等工具，不猜工具名，也不使用仅供受管本地任务的 `openyida agent ask-human` 替代。
2. 等待该工具返回用户真实答案，再按交互类型调用 `openyida ask reply`。等待期间不继续依赖该答案的业务调用、不轮询状态、不代答或自动批准；只在正文说“需要你确认”不算已完成原生提问。
3. `reply` 使用原 `session_id`、`interruptId` 和返回的版本，用户答案原样传递；拒绝、关闭提问和超时分别处理。收到新的交互时继续同一流程，明确完成且无待交互时才交付结果。

具体参数、确认和取消规则见[原生提问与回复闭环](references/conversation.md#原生提问与回复闭环)。缺少恢复标识时先按该规则补查；宿主没有原生提问工具时，在正文展示实际问题并结束本轮等待用户，不伪装已弹卡，也不自行继续。

## 用户可见的表达

回复、进度、待办和可控工具标题使用自然的用户口吻，围绕本轮业务说明正在做什么。例如：“我先查看下这个应用的问办能力，再帮你查询今年的合同回款情况。”按实际问题调整，不固定复述示例。

初始化、结构入图、ontology、能力 Schema、会话 ID 和接口调用等属于内部执行细节，普通问办不向用户播报；用户明确询问技术实现或排障时再按需解释。仍按下面的步骤执行初始化和就绪检查，不能因为调整措辞就省略前置调用。后续进度只说明真实业务阶段，不提前声称查询或办理成功。

## 默认入口：完整问办会话

普通自然语言查询、统计、关联分析、根因、文档、办理和报告，按下面的短路径执行，读取一次[会话调用](references/conversation.md)；当前上下文已有同包、同版本说明时直接复用。此路径不预读原子操作目录或各场景参考，业务工具选择由 ontology 完成。

1. 有明确 `appType` / 应用 URL 或本会话已确认应用时直接复用；连续追问沿用已有 `session_id`。
2. 只有应用名称时，先执行 `openyida app-list --keyword '用户给出的应用名称' --size 100 --json`。直接读取 `items`、`pagination` 和 `selection`，不写脚本解析或截断输出；`--keyword` 只筛当前页，`totalCount` 是筛选前范围总数。
3. `selection.status=needs_selection` 时，立即按宿主确认方式展示真实名称、`appType` 和链接，等待用户选择；不继续翻页或查表单、字段和业务记录来猜目标。候选很多时请用户补充名称或链接。
4. `resolved` 可使用返回的 `appType`；`incomplete` 不表示唯一，当前页 0/1 个匹配且有 `pagination.nextPage` 时只沿同一列表继续翻页，汇总已读页中的候选。已出现多个不同应用就立即停止定位并澄清；无后续页且仍无法确定时询问用户。`not_found` 时请用户核对名称或提供应用链接，不切换全组织表单搜索或批量试读数据。
5. 对唯一确定的应用执行下面的初始化并检查回执，就绪后通过 `ask question` 原样委托业务问题。普通问办到这里不再自行列客户表、查 schema 或读取记录。

例如“进销存应用下的 A 级客户有哪些”：列表返回多个进销存应用时，本轮下一步就是选择应用；不逐个应用找客户表、读取前 20 条或扫描任意字段里的 `A` 来筛选候选。

当前包已提供上述命令，不需要为这条路径重复执行全局 `--help`、`commands`、`env`、搜索 CLI 源码或 `ask capabilities`。只有实际错误或明确的原子操作任务才按需查对应契约；同任务同版本的说明直接复用。

先按[应用名称定位确认规则](../../references/resource-context.md#仅凭应用名称定位时的确认)确定应用，再初始化：仅凭名称命中多个不同应用时必须按当前宿主的确认方式提问并等待用户选择，不能按相似度或排名代选；名称不一致的单个候选也须确认。应用 ID 来自用户输入、URL 或按该规则确定的定位结果。首次进入已确定的应用必须先调用 `initialize-yida-app`，检查真实回执；读取技能不等于完成初始化。

```bash
openyida ask initialize-yida-app --data '{"app_type":"APP_EXAMPLE"}' --json
openyida ask question '哪些商品库存积压，可能是什么原因？' --app APP_EXAMPLE --progress --json
```

**原样传递用户问题**：`ask question` 的问题参数必须保留用户本轮原话，不润色、概括、翻译或扩写，不自行补充时间范围、分组、指标、去重或统计口径。歧义由 ontology 判断并澄清；应用和会话分别通过 `--app`、`--session` 传递，不拼进问题正文。Shell / JSON 转义仅用于正确传参，解码后的问题内容必须与用户原话一致。

执行 `ask question` / `ask reply` 时，将宿主命令工具的超时显式设为 **300000 毫秒（5 分钟）**；工具以秒为单位时传 `300`。这是宿主工具参数，不是 OpenYida CLI 选项。超时后按[会话恢复规则](references/conversation.md#等待和超时)读取已有运行，不重新提交。

确认初始化就绪后才能调用 question。进行中按回执续查；失败或待授权时停止依赖步骤。结构就绪不表示实例入图全部完成。使用本次实际 ID 替换示例占位符。

同一应用、同一会话复用有效回执；连续追问携带返回的 `session_id`。切换应用先初始化并创建新会话。后端也会检查就绪状态，不传 `initialized` 声明绕过。

会话命令内部已检查 `capabilities.conversation.version` 和命令支持情况，不额外运行全量 `capabilities`、版本或 help 查询作为固定前置。诊断能力错误时才读取目录；`conversation` 是目录字段，不是原子操作名，不使用 `capabilities conversation`。服务端不支持时明确说明；如果任务适合，可按原子查询及只读降级规则处理。普通问题直接传参，不写临时文件。

委托后由 ontology 组织业务查询，不同时用原子工具另做分析。千问负责澄清、确认和展示，保留来源、口径和警告；不重新计算或补造结论。办理必须展示服务端提案，等待用户明确同意后才恢复；不能把最初的问题当作后续写入授权。

收到 `status=completed`、无错误或待交互请求且已有可用答案/产物时，直接按[会话结果契约](references/conversation.md#结果与停止条件)回答并结束本轮；不例行调用 `status/result`、写文件或运行脚本复核。会话结果不要求原子操作的 `ask_context`、`execution_status` 或分页字段。

## 问办原子操作

用于固定脚本、参数明确的单步请求及有依据的降级，读取[原子入口](references/atomic-entry.md)。原子能力和服务端 Agent 复用业务服务，不通过 CLI 相互递归调用。参数错误先修正；权限拒绝不得绕过；办理结果未知不得换用原子执行命令重做。

## 原子操作按场景读取

仅执行原子操作或评估具体降级路径时读取；自然语言会话继续使用会话说明。

- 汇总、去重、排名、多数据集或子表分析：读取[查询与分析](references/query-analysis.md)。
- 人员、部门、跨表记录集合或血缘：读取[人员部门与业务关系](references/subjects-relations.md)。
- 流程解释、任务、权限和业务动作：按[操作选择](references/operations.md)定位，下方办理和权限申请规则仍适用。

## 原子操作的初始化策略

CLI 后端保持原问办初始化策略：
- 平台对象搜索、主表查询、业务关系和血缘：参数包含明确应用时按应用初始化，否则检查组织就绪。
- AIBI 聚合和子表查询：检查组织就绪。
- 结构详情、流程解释、任务、通讯录、权限、流程效率和业务动作：具备参数即可调用，不追加初始化。

原子操作保持原策略；自然语言会话按上面的强制前置步骤执行。用户显式要求初始化一个应用时，用 `initialize-yida-app`，`app_type` 必须来自本次明确输入或其 URL 的唯一标识。普通查询先消费后端初始化回执，不为每个操作重复预检。

`initializing` 时不继续依赖查询；单应用明确给出 `retry_after_seconds` 时按指引续查；组织初始化展示返回看板链接，不持续轮询。权限不足时展示返回的操作入口；通知管理员必须先让用户选择返回的候选人并明确确认，再调用 `notify-yida-ask-initialization-admin --confirm`，成功只表示通知投递。

`gray_not_enabled` 或 `YIDA_ASK_GRAY_NOT_ENABLED` 时停止并展示服务端申请链接；没有链接时使用[灰度申请](https://ding.aliwork.com/o/ai-yidaone)。`YIDA_ASK_GRAY_CHECK_FAILED` 是检查失败，不等于未开放。

## 原子操作办理链路

完整会话的办理使用 `interaction` 和 `ask reply`，不再自行启动下面这套原子操作链路。

`search-actions → get-action → prepare-action → 展示原始 reviewMarkdown → 用户明确确认 → execute-action`。

1. 用真实搜索结果的 `release_uid/action_code` 获取 `inputSchema`。
2. 缺少输入先询问用户；准备提案不等于执行授权。
3. `prepare-action` 返回 READY 后展示原始 `reviewMarkdown`，保留具体目标、修改值与影响；等待用户确认这份提案。
4. 仅将最新提案的 `proposal_id/proposal_hash` 原样写入 JSON，执行 `openyida ask execute-action --input confirmed-proposal.json --confirm --json`。不接受记录值、身份或任意额外字段，不重构提案。
5. 只有明确成功回执才能报告完成。UNKNOWN、CONFLICTED、FAILED、EXPIRED、STALE、NOT_FOUND 时停止；核对结果，必要时重新准备并再次确认。不得同时用 MCP 再执行一次。

`--confirm` 记录已获得的确认，不能代替用户确认。日常业务写入只用已发布动作；应用知识初始化和明确确认的管理员通知使用各自专用操作。

## 权限申请

需要处理宜搭开通、使用或建应用权限时，调用 `check-yida-use-and-app-create`。展示返回的首个阻断原因和可选管理员；仅在 `self_service=true` 且用户选择候选管理员、明确同意发送申请后，调用 `request-yida-use-or-app-create --confirm`，传 `blocker_type/admin_user_id`。CLI 自动补入确认字段，不手写身份或伪造候选人。`PENDING` 只表示已申请。按返回的 request_id 使用 `check-yida-request-status` 查询结果，不持续轮询，不重复发送。此链路用结构化结果和对话确认完成。

## 身份和失败处理

参数错误、能力缺失和依赖不可用分别按[错误分类](references/result-contract.md#错误分类)处理，不把所有失败解释为需要升级。

- 操作人、组织来自当前 CLI 登录态。参数不得携带操作人身份、corpId、token、Cookie 或接收地址；`calc-form-permission-tool.user_id` 是被查询对象，不是身份覆盖。
- CLI 使用已有登录凭证调用 Tianshu 统一入口；内部短期问办凭证只在服务端流转。业务请求不自动重放。
- 401 按根技能恢复登录；403 表示权限拒绝，不自动重新登录、切组织或绕过。认证恢复后先核对未完成业务结果。
- 网络中断、超时或 `status=unknown/outcome=UNKNOWN` 不能证明操作没有发生；先核对实际结果，不自动重试。只读调用可按明确的 `retryable` 指引重试。
- 最终答案的数字、状态和链接来自实际结果；保留来源、受限范围和影响解读的 warnings。无关的文档、表格或演示任务交回宿主继续。
