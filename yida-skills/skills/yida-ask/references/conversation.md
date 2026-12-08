# 完整问办会话

先按入口技能定位应用并真实执行 initialize-yida-app。就绪后 question 从完整 ontology Agent 开始，业务权限、办理确认及 handoff 沿用原生机制。

## 原话与上下文

新问题和连续追问都将用户本轮问题原样传给 `question`，不自行解释“最多”等含糊表达，不补分组、金额、数量或其他口径。连续追问使用 `--session` 复用 ontology 的上下文，不把历史总结或千问的分析拼入本轮问题。澄清回答同样保留用户真实反馈；批准和拒绝按下面的确认流程处理。

例如，用户问“我们采购的钱主要花在哪儿了？哪家供应商、哪种商品最多？”，问题参数就是这句话，不改成“按供应商和商品分别统计采购金额”。安全转义引号、换行等字符后，CLI 收到的文本仍须与用户原话一致。

## 命令与输出

直接执行技能中的 `openyida ask ... --json` 命令，保持 stdout 的最终 JSON 与 stderr 的进度、警告分离。不为获取退出码追加 `echo`、`2>&1` 或 `|| true`；使用宿主工具返回的退出状态。普通问答不预建输入或结果文件。

CLI 内部已校验会话能力，不需要先打印完整能力目录。版本、技能路径和说明在当前任务中确认后复用；只有环境变化或明确错误才补查对应项。不要为 ontology 将要执行的业务查询预读原子能力 Schema。

JSON 响应中的公开答案、产物、错误、提案和转交信息会保留在最终结果中；同批响应同时包含非空快照和历史事件时，以快照为准，避免重复拼接；空默认值仍保留同批公开事件。只有事件时按事件累积。显式 `error` 会产生非零退出码；业务是否完成仍按下面的状态与交互规则核对。

## 执行中的交流

- 开始处理时用一句自然的话说明本轮业务，例如“我来查一下今年的合同回款情况。”首次查看应用的说明可与这句话合并，不为每个命令重复发送过渡语；具体口吻遵循[入口技能](../SKILL.md#用户可见的表达)。
- 应用仍在准备可查询的信息时，只说明真实等待状态，例如“还在确认这个应用可查询的信息，暂时还没有统计结果。”就绪后继续查询，不单独播报“初始化完成”；受阻时说明哪些业务暂时无法继续及实际需要的下一步，不把内部状态名或错误码直接当作答复。
- 当前 CLI 的 `ask --help` 支持 `--progress` 时，交互式 `question/reply` 加上该参数，将宜搭公开业务文字增量写到现有工具输出区；没有该参数的旧版本沿用原命令。无需额外宿主参数，不改用户问题来索取进度。
- stdout 仍只输出最终 JSON；宿主可能把 stderr 过程文字合并进最终工具结果，不能将过程文字当作新的用户输入或完成凭据。是否折叠、如何显示由宿主现有界面决定。不要追加 `2>&1`、后台轮询或新会话。
- 只在有实际信息时反馈；宜搭没有产生公开文字时不编造查询进度。中断仍按真实 `interaction` 询问用户，失败仍说明实际阻塞。
- 最终结果到达后概括结论、来源和必要限制，不重复朗读全部过程文字；不要因已看到部分流式文字而提前结束。

## 结果与停止条件

会话返回以下字段；可选字段可能缺失，缺失本身不表示失败：

| 字段 | 用途 |
|---|---|
| `version`、`session_id`、`run_id` | 会话协议和本次运行标识，追问/恢复时使用实际值 |
| `status` | 本次运行状态；不能把 stderr 的中间进度当作最终结果 |
| `answer` | 服务端回答，保留其中的业务结论、来源、口径和警告 |
| `artifacts` | 实际交付的产物；没有产物时可以为空 |
| `interaction` | 需向用户展示的澄清或确认请求；没有交互时可以为空 |
| `error`、`proposal`、`handoff` | 有返回时分别按错误、确认或转交语义处理 |

- **成功即交付**：`status=completed`，无 `error`、待处理交互或 handoff，且已有可用 `answer` 或产物时，直接组织用户回答并结束本轮。不再例行查询 `status/result`、保存 JSON、写 Python 或重新查询业务数据。可以精简过程性文字，但不重新计算、补造结论或丢弃限制；运行完成不等于其中每项业务都成功，办理仍以实际执行回执为准。
- **交互优先**：有 `interaction` 或提案时先展示并等待用户真实反馈，通过 `reply` 恢复；`interrupted` 不等于完成，不能自动批准。handoff 按下方规则处理。
- **未完成或未知**：只有断线、超时、`ASK_RESULT_UNKNOWN` 或结果仍为运行中时，才按已有标识读取状态/结果，不重发问题。`failed/cancelled` 或 `error` 保留实际失败/取消信息，不解释为零条数据。
- **必要内容缺失**：明确截断、只有完成状态但没有答案/产物，或用户要求的必要信息被宿主摘要省略时，才补读实际返回的完整输出引用，或用已有 `session_id/run_id` 调用 `result`。不猜临时文件名或输出路径。补读后仍缺失则说明限制，不循环获取相同结果；缺少可选字段不是补读理由。

**会话与原子操作是两种结果契约**：本入口不要求 `ask_context`、`resolved_context`、`result_scope`、`execution_status`、`answer_contract`、`total_count` 或 `has_more`。不因缺少这些字段运行脚本遍历 JSON，也不把缺失解释成查询不完整。会话的实际范围和来源以回答及产物中明确提供的内容为准；没有给出就不声称覆盖全部数据。原子操作才读取[原子结果说明](result-contract.md)。

## 等待和超时

- 调用 `ask question` / `ask reply` 的宿主命令工具时，显式设置 `timeout=300000`（毫秒）；若工具 Schema 使用秒则设为 `300`。不要省略后落到默认 120 秒，也不要给 OpenYida 拼不存在的 `--timeout` 参数。
- CLI 会话 HTTP 请求最多等待 5 分钟。宿主若不支持该等待时长，遵循实际工具限制和现有后台执行机制，不能假设技能能覆盖宿主硬限制。
- 命令超时、被终止或连接断开，不代表业务失败或未执行。保留进度中的 `session_id` / `run_id`，用 `status` / `result` 获取真实状态与结果；即使 shell 提示用更大超时重试，也不能重发 `question` / `reply`。
- 未取得运行标识时明确结果未知，不自动重试；5 分钟是本次等待上限，不是业务必定完成的承诺。

## 连续追问和恢复

```bash
openyida ask question '只看本月采购的商品' --session SESSION_ID --json
openyida ask status --session SESSION_ID --run RUN_ID --json
openyida ask result --session SESSION_ID --run RUN_ID --json
openyida ask reply --session SESSION_ID --interrupt INTERRUPT_ID --answer '按采购金额分析' --json
openyida ask reply --session SESSION_ID --interrupt INTERRUPT_ID --approve --json
openyida ask reply --session SESSION_ID --interrupt INTERRUPT_ID --reject --json
openyida ask cancel --session SESSION_ID --run RUN_ID --json
```

仅在展示实际办理提案并获得用户明确批准后使用 --approve。按 interaction 中的交互类型回答，结构化答案和提案 revision 使用 --data；不猜交互 ID。服务端校验待确认状态，过期或已处理的交互不能重放。

以上命令按场景择用，不是一套每轮都要执行的顺序。`question/reply` 已返回可用的完成结果时，跳过 `status/result`。恢复时 `status` 只查看状态，不会继续执行 Agent；状态仍在运行则按返回建议间隔查询，完成且尚未取得答案时读取 `result`，取得可用答案后停止查询。切换应用先初始化并创建新会话；不要全局保存最近会话供其他任务复用。

用户接着要求监控同一应用时，按 [yida-monitor](../../yida-monitor/SKILL.md) 将当前对话实际返回的 `session_id` 作为 prepare 的 `sessionId`，并沿用已明确的业务口径。监控完成后的普通追问继续使用原 `--session`。

## 附件和报告

```bash
openyida ask upload --file ./业务说明.pdf --json
openyida ask question --data '{"app_id":"APP_EXAMPLE","question":"解释这份资料与业务的关系","resources":[{"resourceId":"实际上传回执ID","resourceName":"业务说明.pdf","sourceType":"managed"}]}' --json
openyida ask report-link --resource RESOURCE_ID --json
```

上传使用原生资源服务，CLI 单次附件上限 12 MiB，仍受服务端类型和容量限制。文件名和本地路径不直接交给服务端读取。已有文档链接可放在业务问题中，由原生工具按权限读取。

报告展示实际返回的链接与产物。HTML 报告链接过期时用 report-link 获取短期授权链接；不得把凭证附在链接上，不猜报告地址。

## 原生 handoff

若结果包含 handoff，展示转交原因，使用服务端返回的 targetSessionId 进入目标会话；需要继续时把实际 handoffPrompt 与用户补充要求作为问题传入，不自行指定 agentId。目标会话由原生服务创建，服务端逐层校验来源与用户/组织归属。原生 autoStart=false 的转交不自动启动；涉及搭建或修改仍遵循目标 Agent 的权限和确认流程。
