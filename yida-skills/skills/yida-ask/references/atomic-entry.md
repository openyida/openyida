# 原子操作入口

## 明确单步任务

按用户当前请求选择操作，即使上一轮仍在搭建应用；沿用已确认的资源，但不要把上一轮筛选当作下一次请求的隐式条件。先按[操作选择](operations.md)选定操作，再查看该操作的实时参数定义：

```bash
openyida ask capabilities query-form-data --json
openyida ask query-form-data --data '{"app_id":"APP_EXAMPLE","form_id":"FORM-EXAMPLE","limit":20,"page":1}' --json
```

简单查询默认用 `--data '<JSON对象>'`，直接传入参数，不先创建 JSON 文件。上面的 ID 是占位符，执行前替换为真实查询结果。仅长参数、复杂转义或确需复用时使用 `--input` JSON 文件；写入请求参数文件不等于修改业务数据，但普通查询没有这一步的必要。按当前 shell 正确引用 JSON，不为短请求额外写脚本。operation 使用连字符，字段名以 capabilities 返回的 `input_schema` 为准，不将字段名改成连字符。不猜字段、操作或 URL。多个候选需用户选择。

`capabilities` 返回契约版本、操作和参数 Schema，以及服务端支持时的用途、参数来源、示例、前置条件和后续操作说明。优先只读相关操作，同版本内容可在当前上下文复用，不反复获取完整目录、保存文件再解析；实际权限每次执行重新校验。新操作或新参数未被发现时停止依赖该能力的步骤，不猜接口。`availability` 仅表示依赖就绪，`scope_authorized` 只表示本次发现请求内部凭证的 scope，不表示业务权限，不能据此判断用户能执行某条业务动作。Tianshu 按固定操作签发所需 scope 的内部凭证，服务端继续检查权限。

命令保留原始业务 JSON，服务端支持时另有 `ask_context`。按[结果与后续调用](result-contract.md)解释来源、范围、下一步和停止原因；CLI 不自动执行建议，当前 Agent 决定是否再次调用。旧服务端没有 `ask_context` 时仍依据实际业务字段判断。检查 `status/success/error`、分页、warnings 与 proposal；命令完成或 HTTP 成功不代表业务完成。参数错误先按实际 Schema 修正；确实缺少能力时，可按只读降级规则使用已有官方查询命令，不手写 HTTP、SQL 或用底层写入绕过办理。

