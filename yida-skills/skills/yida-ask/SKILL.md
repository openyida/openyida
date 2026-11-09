---
name: yida-ask
description: 查询和分析已有宜搭业务、解释流程和审批、查任务与权限、追踪业务关系，以及通过已发布业务动作预览确认后办理。适用于日常问办；创建应用、设计表单或修改流程配置仍走相应搭建技能。
---

# 宜搭问办

优先使用 `openyida ask`，必要时按[只读降级规则](references/query-analysis.md#只读降级)完成查询。先遵循根技能的环境与登录规则；桌面和 Web 使用同一命令与技能。不读取、保存或输出宿主凭证，不管理连接器。准备完成后继续用户原始业务任务。

## 调用入口

按用户当前请求选择操作，即使上一轮仍在搭建应用；沿用已确认的资源，但不要把上一轮筛选当作下一次请求的隐式条件。先按[操作选择](references/operations.md)选定操作，再查看该操作的实时参数定义：

```bash
openyida ask capabilities query-form-data --json
openyida ask query-form-data --data '{"app_id":"APP_EXAMPLE","form_id":"FORM-EXAMPLE","limit":20,"page":1}' --json
```

简单查询默认用 `--data '<JSON对象>'`，直接传入参数，不先创建 JSON 文件。上面的 ID 是占位符，执行前替换为真实查询结果。仅长参数、复杂转义或确需复用时使用 `--input` JSON 文件；写入请求参数文件不等于修改业务数据，但普通查询没有这一步的必要。按当前 shell 正确引用 JSON，不为短请求额外写脚本。operation 使用连字符，字段名以 capabilities 返回的 `input_schema` 为准，不将字段名改成连字符。不猜字段、操作或 URL。多个候选需用户选择。

`capabilities` 返回契约版本、操作和参数 Schema，以及服务端支持时的用途、参数来源、示例、前置条件和后续操作说明。优先只读相关操作，同版本内容可在当前上下文复用，不反复获取完整目录、保存文件再解析；实际权限每次执行重新校验。新操作或新参数未被发现时停止依赖该能力的步骤，不猜接口。`availability` 仅表示依赖就绪，`scope_authorized` 只表示本次发现请求内部凭证的 scope，不表示业务权限，不能据此判断用户能执行某条业务动作。Tianshu 按固定操作签发所需 scope 的内部凭证，服务端继续检查权限。

命令保留原始业务 JSON，服务端支持时另有 `ask_context`。按[结果与后续调用](references/result-contract.md)解释来源、范围、下一步和停止原因；CLI 不自动执行建议，当前 Agent 决定是否再次调用。旧服务端没有 `ask_context` 时仍依据实际业务字段判断。检查 `status/success/error`、分页、warnings 与 proposal；命令完成或 HTTP 成功不代表业务完成。参数错误先按实际 Schema 修正；确实缺少能力时，可按只读降级规则使用已有官方查询命令，不手写 HTTP、SQL 或用底层写入绕过办理。

## 按场景读取

- 汇总、去重、排名、多数据集或子表分析：读取[查询与分析](references/query-analysis.md)。
- 人员、部门、跨表记录集合或血缘：读取[人员部门与业务关系](references/subjects-relations.md)。
- 流程解释、任务、权限和业务动作：按[操作选择](references/operations.md)定位，下方办理和权限申请规则仍适用。

## 初始化

CLI 后端保持原问办初始化策略：
- 平台对象搜索、主表查询、业务关系和血缘：参数包含明确应用时按应用初始化，否则检查组织就绪。
- AIBI 聚合和子表查询：检查组织就绪。
- 结构详情、流程解释、任务、通讯录、权限、流程效率和业务动作：具备参数即可调用，不追加初始化。

用户显式要求初始化一个应用时，用 `initialize-yida-app`，`app_type` 必须来自本次明确输入或其 URL 的唯一标识。普通查询先消费后端初始化回执，不为每个操作重复预检。

`initializing` 时不继续依赖查询；单应用明确给出 `retry_after_seconds` 时按指引续查；组织初始化展示返回看板链接，不持续轮询。权限不足时展示返回的操作入口；通知管理员必须先让用户选择返回的候选人并明确确认，再调用 `notify-yida-ask-initialization-admin --confirm`，成功只表示通知投递。

`gray_not_enabled` 或 `YIDA_ASK_GRAY_NOT_ENABLED` 时停止并展示服务端申请链接；没有链接时使用[灰度申请](https://ding.aliwork.com/o/ai-yidaone)。`YIDA_ASK_GRAY_CHECK_FAILED` 是检查失败，不等于未开放。

## 办理链路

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
