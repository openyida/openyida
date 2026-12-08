---
name: yida-monitor
description: 直接创建和管理宜搭主动监控，通过已有创建回调在问办建立任务并回写关联。用户希望持续关注宜搭业务、定时检查和汇报时使用；也兼容关联调用方已有任务。
---

# 宜搭主动监控

通过 `openyida monitor` 复用当前用户的 CLI 登录态。默认直接在宜搭创建监控；环境开启原生创建同步时，由已有回调在问办建立对应任务并回写关联，不预先创建问办自动任务。

1. 复用已确认的应用；需要定位应用/表单时使用已有 ask 搜索能力。调用 `openyida monitor capabilities --json` 核对准入和支持范围。需要回调同步问办时核对 `nativeCreationSyncEnabled`；关闭时不能承诺问办已建立任务，也不要改用预建问办任务绕过。
2. `openyida monitor prepare --data '{"clientRequestId":"稳定准备请求ID","appType":"已定位应用ID","intent":"完整监控条件、检查时间及结束条件"}' --json`。不传 `externalTaskId`；已定位表单时可传 `datasetIds`，任务名称、循环时间和结束条件可使用 `title`、`scheduleSettings`、`ending`。服务端查询真实数据并准备规则，不上传业务行、SQL 或私有执行计划。
3. 对照用户原始要求检查返回的 `data.ruleView`，逐项核对监控范围、条件、时间和 `completionSummary`。结束方式不符时先按完整参数重新 prepare，核对一致后再 register；用户已授权精确规则且返回一致时复用该授权，不重复确认。
4. `openyida monitor register --data '{"clientRequestId":"稳定注册请求ID","draftId":"草稿ID","expectedDraftVersion":1}' --confirm --json`。使用真实草稿及版本，不传 `externalTaskId`。原生注册直接创建并启用，只有回读到实际任务状态为 `ACTIVE` 且 `paused=false` 才说明正在监控，不再额外调用 resume。
5. 使用返回的 `monitorTaskId` 只读调用 `monitor get` 回查；已有创建回调异步建立问办任务并回写 `binding.externalTaskId`。为空时仅说明关联尚未完成，不能声称问办同步成功；不要先建问办任务、人工补绑定或重复注册。
6. 准备或注册响应丢失时，复用原请求读取：原生草稿可用 `monitor draft get --data '{"clientRequestId":"原准备请求ID"}' --json` 恢复；prepare 传过 `sessionId` 时，按请求 ID 恢复也必须携带原 `sessionId`。再读其中的 `monitorTaskId`。回调写回的外部任务 ID 不得补入原生注册重试，保持原始参数和请求 ID 不变。

## 查询后继续监控

- 当前对话已通过 `ask question` 查询同一应用时，prepare 必须传入该轮实际返回的 `session_id`，字段名为 `sessionId`。例如：`openyida monitor prepare --data '{"clientRequestId":"稳定准备请求ID","sessionId":"上一轮实际会话ID","appType":"已定位应用ID","intent":"沿用已明确口径的完整监控目标"}' --json`。
- 只复用当前对话、同一应用的真实宜搭会话 ID。它不是千问对话 ID，也不是 `externalTaskId`；独立创建监控或切换应用时省略，不全局保存或猜测最近会话。
- `sessionId` 关联监控所在会话，不会自动为准备查询补全历史条件。将当前对话中已经明确的指标、年份、筛选条件、统计粒度和用户本轮的时间及结束要求完整保留在 `intent`，可沿用已定位的 `datasetIds`；不复制推测或失败查询的结论。
- 对照上述完整目标核对 `ruleView`。例如“完全没有回款的合同”与“存在未回款期次的合同”不是同一指标，不能自动替换，也不能遗漏年份。口径有歧义时澄清，执行能力不支持时说明实际限制。
- 核对 prepare 返回的 `sessionId` 与传入值一致。register 只使用真实 `draftId` 和版本，任务会继承草稿的会话；恢复时使用 `monitor draft get --data '{"clientRequestId":"原准备请求ID","sessionId":"原会话ID"}' --json`，已有 `draftId` 时只传 `draftId`。
- 能力 Schema 不支持 `sessionId`，或服务端拒绝该会话时，说明阻塞；不能去掉字段或换 ID 重试而悄悄创建另一会话。

## 执行中的交流

保持原来的 prepare/register/get JSON 调用，在有意义的业务节点向用户简短反馈：

- 准备前说明正在确认的监控内容、频率和结束要求，例如“我来设置每半小时汇报客户总数，汇报一次后结束。”
- 查询与监控连在一起时，拿到真实查询结果就先告知数量和口径，再继续创建监控。
- prepare 成功且规则核对一致后，再说明“关注范围和提醒时间已核对好，我来帮你开启监控。”不能在准备中宣称已启用。
- 创建后以 register/get 的真实状态说明结果；问办关联还为空时明确同步尚未完成，不为展示进度反复轮询。
- 准备失败、超时或需用户选择时及时说明实际阻塞及下一步，不长时间沉默，不把失败包装成继续处理中。

每个节点一句即可，使用自然的用户口吻；初始化、能力 Schema、草稿注册、会话绑定等内部步骤不向用户播报，也不播报登录、环境、命令、ID 或内部推理。需要用户处理时说明实际业务影响和下一步。`monitor` 不使用 `ask question/reply` 的 `--progress` 参数，也不增加轮询或额外创建步骤。

## 汇报次数与结束条件

- `intent` 必须保留用户完整的结束要求。用户说“先汇报一次就结束”“只报一次”“汇报 N 次后结束”时，在 prepare 中显式传 `ending: {"kind":"count","count":N}`；一次对应 `count:1`。不能在整理意图时漏掉结束条件，也不能把它解释为仅结束当前对话。
- 循环频率与结束条件分别传入：例如“每半小时告诉我一次，先汇报一次就结束”使用 `scheduleSettings: {"frequency":"interval","intervalMinutes":30,"timezone":"Asia/Shanghai"}` 和 `ending: {"kind":"count","count":1}`。`mode:"continuous"` 不表示必须无限期运行；用户没有指定结束方式时沿用现有默认行为。
- 次数统计的是监控实际发布的报告。当前会话查询并回答客户总数，不计作监控已汇报一次；不能据此省略 `ending` 或宣称监控报告已完成。
- 注册前核对 `data.ruleView.completionSummary` 与上述次数一致；注册后回读 `data.task.editorConfig.ending`，单次任务应为 `{"kind":"count","remainingCount":1}`（尚未发布报告时），已发布的次数见 `data.task.reportCount`。回读不符时说明实际状态并处理，不能宣称按要求创建成功。

## 关联调用方已有任务

仅当调用方已经提供真实的问办任务 ID、明确需要关联它时，在 prepare 和 register 中同时传入同一个 `externalTaskId`。不要为满足该参数自行创建、复用其他任务或编造 ID。该兼容流程仍注册为暂停；调用方保存关联后，再按实际任务版本调用 `monitor resume`。原生直建流程不使用这些外部关联步骤。

短参数使用 `--data`；长参数可使用 `--input <file.json>`。实时输入 schema 使用 `openyida ask capabilities <operation> --json`，例如 `prepare-yida-monitor`。

## 查询与控制

- `monitor draft get`：按 `draftId` 读取准备状态；原生准备可仅用原 `clientRequestId` 恢复；已有任务关联模式还需原 `externalTaskId`。
- `monitor list/get/runs/report`：查询任务、运行、报告及投递状态。`get/runs/report` 使用 `monitorTaskId`，`report` 另传 `reportRef`。
- `monitor pause/resume/stop`：使用当前任务版本和稳定请求 ID。暂停/停止不会撤回已被千问接收的执行。

CLI 调用检查 `status` 和 `error`。注册超时先读取草稿关联的 `monitorTaskId`，不生成新请求重建。冲突先读取当前版本，不盲目覆盖。通知状态 `SENT` 仅表示 webhook 调用成功，千问负责后续执行；`FAILED` 表示本次发送失败，不会自动暂停监控。

不通过 OpenYida 上报业务事件唤醒监控；本能力使用既有云端检查。不要更换账号绕过准入或数据权限。普通 CLI 用户登录态与受管任务凭证不同，`monitor` 不接受受管任务凭证。
