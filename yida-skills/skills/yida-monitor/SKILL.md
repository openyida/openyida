---
name: yida-monitor
description: 创建和管理宜搭主动监控。用户希望持续关注宜搭业务、定时检查、接收或查看监控报告时使用。
---

# 宜搭主动监控

通过 `openyida monitor` 复用当前用户的 CLI 登录态。任务由宜搭执行，报告发布到宜搭原会话。

1. 复用已确认的应用；需要定位应用/表单时使用已有 ask 搜索能力。调用 `openyida monitor capabilities --json` 核对准入和支持范围。
2. `openyida monitor prepare --data '{"clientRequestId":"稳定准备请求ID","appType":"已定位应用ID","intent":"完整监控条件、检查时间及结束条件"}' --json`。已定位表单时可传 `datasetIds`，任务名称、循环时间和结束条件可使用 `title`、`scheduleSettings`、`ending`。服务端查询真实数据并准备规则，不上传业务行、SQL 或私有执行计划。
3. 对照用户原始要求检查返回的 `data.ruleView`，逐项核对监控范围、条件、时间和 `completionSummary`。结束方式不符时先按完整参数重新 prepare，核对一致后再 register；用户已授权精确规则且返回一致时复用该授权，不重复确认。
4. `openyida monitor register --data '{"clientRequestId":"稳定注册请求ID","draftId":"草稿ID","expectedDraftVersion":1}' --confirm --json`。使用真实草稿及版本。原生注册直接创建并启用，只有回读到实际任务状态为 `ACTIVE` 且 `paused=false` 才说明正在监控，不再额外调用 resume。
5. 使用返回的 `data.monitorTaskId` 只读调用 `monitor get` 回查状态，并告知用户报告将在宜搭原会话中展示。
6. 准备或注册响应丢失时，复用原请求读取：原生草稿可用 `monitor draft get --data '{"clientRequestId":"原准备请求ID"}' --json` 恢复；prepare 传过 `sessionId` 时，按请求 ID 恢复也必须携带原 `sessionId`。再读其中的 `monitorTaskId`。不要更换参数或请求 ID 重复注册。

## 用户交互与停止条件

- 监测过程中，若 `ask question/reply/status/result` 返回待处理 `interaction`，先按[原生提问与回复闭环](../yida-ask/references/conversation.md#原生提问与回复闭环)调用宿主原生提问工具，等待用户真实回答后再调用原会话的 `ask reply`。等待期间停止依赖该答案的注册或其他业务调用，不能替用户决定监测范围、直接批准或只转述“需要确认”。
- `monitor prepare/register/get` 沿用各自的结果契约；`draftId` 和 `clientRequestId` 不是问办中断 ID。仅有规则摘要、确认卡片文案或规划失败，不能自行拼出 `ask reply` 或确认接口。
- 用户关闭提问或未回答时停止后续写入；用户明确拒绝提案时按实际交互回传拒绝，不换路径执行。仍保留用户已精确授权且规则一致时不重复确认的约定；服务端已经发出待处理交互时不能用该约定代答。
- 技术规划失败时说明实际阻塞并保留原草稿，不反复修改同一意图重试，也不自动切换为自然语言 `ask question` 重新创建监测。需要新业务信息时先原生提问；技术故障不要求用户编造新条件。
- 只有真实任务回执才能说明已创建或启用；没有可操作卡片或实际链接时不声称卡片已推送，不编造入口。明确失败、取消或结果未知时及时说明并结束本轮等待，按原请求标识恢复。

## 查询后继续监控

- 当前对话已通过 `ask question` 查询同一应用时，prepare 必须传入该轮实际返回的 `session_id`，字段名为 `sessionId`。例如：`openyida monitor prepare --data '{"clientRequestId":"稳定准备请求ID","sessionId":"上一轮实际会话ID","appType":"已定位应用ID","intent":"沿用已明确口径的完整监控目标"}' --json`。
- 只复用当前对话、同一应用的真实宜搭会话 ID。独立创建监控或切换应用时省略，不全局保存或猜测最近会话。
- `sessionId` 关联监控所在会话，不会自动为准备查询补全历史条件。将当前对话中已经明确的指标、年份、筛选条件、统计粒度和用户本轮的时间及结束要求完整保留在 `intent`，可沿用已定位的 `datasetIds`；不复制推测或失败查询的结论。
- 对照上述完整目标核对 `ruleView`。例如“完全没有回款的合同”与“存在未回款期次的合同”不是同一指标，不能自动替换，也不能遗漏年份。口径有歧义时澄清，执行能力不支持时说明实际限制。
- 核对 prepare 返回的 `sessionId` 与传入值一致。register 只使用真实 `draftId` 和版本，任务会继承草稿的会话；恢复时使用 `monitor draft get --data '{"clientRequestId":"原准备请求ID","sessionId":"原会话ID"}' --json`，已有 `draftId` 时只传 `draftId`。
- 能力 Schema 不支持 `sessionId`，或服务端拒绝该会话时，说明阻塞；不能去掉字段或换 ID 重试而悄悄创建另一会话。

## 执行中的交流

保持原来的 prepare/register/get JSON 调用，在有意义的业务节点向用户简短反馈：

- 准备前说明正在确认的监控内容、频率和结束要求，例如“我来设置每半小时汇报客户总数，汇报一次后结束。”
- 查询与监控连在一起时，拿到真实查询结果就先告知数量和口径，再继续创建监控。
- prepare 成功且规则核对一致后，再说明“关注范围和提醒时间已核对好，我来帮你开启监控。”不能在准备中宣称已启用。
- 创建后以 register/get 的真实状态说明结果，不为展示进度反复轮询。
- 准备失败、超时或需用户选择时及时说明实际阻塞及下一步，不长时间沉默，不把失败包装成继续处理中。

每个节点一句即可，使用自然的用户口吻；初始化、能力 Schema、草稿注册、会话绑定等内部步骤不向用户播报，也不播报登录、环境、命令、ID 或内部推理。需要用户处理时说明实际业务影响和下一步。`monitor` 不使用 `ask question/reply` 的 `--progress` 参数，也不增加轮询或额外创建步骤。

## 汇报次数与结束条件

- `intent` 必须保留用户完整的结束要求。用户说“先汇报一次就结束”“只报一次”“汇报 N 次后结束”时，在 prepare 中显式传 `ending: {"kind":"count","count":N}`；一次对应 `count:1`。不能在整理意图时漏掉结束条件，也不能把它解释为仅结束当前对话。
- 循环频率与结束条件分别传入：例如“每半小时告诉我一次，先汇报一次就结束”使用 `scheduleSettings: {"frequency":"interval","intervalMinutes":30,"timezone":"Asia/Shanghai"}` 和 `ending: {"kind":"count","count":1}`。`mode:"continuous"` 不表示必须无限期运行；用户没有指定结束方式时沿用现有默认行为。
- 次数统计的是监控实际发布的报告。当前会话查询并回答客户总数，不计作监控已汇报一次；不能据此省略 `ending` 或宣称监控报告已完成。
- 注册前核对 `data.ruleView.completionSummary` 与上述次数一致；注册后回读 `data.task.editorConfig.ending`，单次任务应为 `{"kind":"count","remainingCount":1}`（尚未发布报告时），已发布的次数见 `data.task.reportCount`。回读不符时说明实际状态并处理，不能宣称按要求创建成功。

短参数使用 `--data`；长参数可使用 `--input <file.json>`。实时输入 schema 使用 `openyida ask capabilities <operation> --json`，例如 `prepare-yida-monitor`。

## 查询与控制

- `monitor draft get` 按 `draftId` 或原始准备请求标识读取草稿。沿用原会话时要携带原 `sessionId`。
- `monitor list/get/runs/report` 查询任务、运行记录和报告。后三项使用 `monitorTaskId`。读报告时，另将 get 的 `data.task.latestReportMessageId` 或 runs 的 `data.items[].reportMessageId` 作为 `reportRef` 传入。仅已发布报告可读。
- `monitor pause/resume/stop` 使用当前任务版本和稳定请求 ID。

CLI 调用检查 `status` 和 `error`。注册超时先读取草稿关联的 `monitorTaskId`，不生成新请求重建。冲突先读取当前版本，不盲目覆盖。

不通过 OpenYida 上报业务事件唤醒监控；本能力使用既有云端检查。不要更换账号绕过准入或数据权限。普通 CLI 用户登录态与受管任务凭证不同，`monitor` 不接受受管任务凭证。
