---
name: yida-app-version
description: 创建和查询应用草稿检查点，回滚指定版本或显式发布草稿。回滚和发布前确认目标；受管命令执行以当前宿主策略为准。
---

# 宜搭应用草稿版本管理

管理宜搭应用的 Agent 草稿版本（检查点）。支持创建、查询、回滚和显式发布草稿。

当前 manifest 对受管命令执行声明 `managedRun.scope=denied`。当前任务使用受管执行时，不运行此命令，也不改用 shell 绕过；可选检查点记录缺口后继续已有授权的独立操作。独立 CLI 按下方步骤执行。

## 使用场景

- 用户在搭建或修改应用前希望“保存一个检查点/草稿/备份”。
- 用户想查看最近自动或手动创建的草稿版本。
- 用户希望将应用回退到之前的某个草稿状态。
- 用户明确要求发布已有应用草稿。

## 严格要求 (MUST DO)

- 执行前必须确认唯一的 `appType` 和当前登录组织；目标不明确时先询问用户。
- 可通过 `OPENYIDA_SESSION_ID` 或全局 `--session-id` 提供真实会话标识；CLI 也可读取受支持的宿主环境变量，无法取得时不伪造 ID。
- `rollback` 会回退应用资源，执行前展示目标 `appType` 与版本号并获得确认；`publish` 会发布应用草稿，同样须确认目标和发布意图。两者均不接收虚构的 `--confirm` 参数。
- 动作失败后保留原错误并停止该动作，不原样连续重试。可选的创建检查点失败不阻断已有授权的独立搭建操作；回滚或发布结果未知时先核实实际状态。
- 首个检查点在应用首次发布成功后创建；后续**资源级变更**（建表单、改 Schema、换主题等会登记平台资源版本的操作）发布前再建检查点，保留真实版本回执。页面源码的 `publish` 即时生效、不产生新的平台资源版本且会把当前草稿转正——纯页面源码改版前建检查点会以「不存在新的资源版本」失败，属预期行为；失败时如实报告并直接发布，不重试。

## 严格禁止 (NEVER DO)

- 不得把创建草稿版本与发布页面、启用应用混淆。
- 不得在测试、评测或默认 shared real E2E 中执行真实回滚。

## 命令

创建草稿版本：

```bash
OPENYIDA_SESSION_ID=<sessionId> openyida app-version create <appType> [--description <desc>] [--json]
```

查询最近的草稿版本：

```bash
openyida app-version list <appType> [--json]
```

回滚到指定草稿版本：

```bash
OPENYIDA_SESSION_ID=<sessionId> openyida app-version rollback <appType> <version> [--json]
```

确认发布意图后，发布应用草稿：

```bash
OPENYIDA_SESSION_ID=<sessionId> openyida app-version publish <appType> [--json]
```

`--description` 仅适用于 `create`，兼容 `--desc` 和 `-d`。`rollback` 的版本号是第二个位置参数。四个动作均支持 `--json`；stdout 始终是一份 JSON，普通列表和进度信息写 stderr。`--quiet` 可隐藏普通进度。使用 `openyida app-version --help --json` 或具体动作的 `--help --json` 读取参数帮助，无需登录。

## 完成条件

- CLI 返回 `success: true`，且 `action` 与操作类型一致。
- 创建成功时返回 `version`；列表成功时返回 `versions` 数组；回滚和发布成功时返回 `result`。保留目标应用、动作与版本回执。

## 异常处理

| 异常场景 | 处理方式 |
|---------|----------|
| 缺少或存在多个 appType 候选 | 停止并要求用户确认唯一目标 |
| 登录态失效 / 组织不符 | 重新登录或切换到目标组织后再执行 |
| 权限不足 | 停止并提示使用具备应用管理权限的账号 |
| 平台返回 `success: false` | 展示 `errorMsg` / `errorCode`，不得重试或宣称成功 |
