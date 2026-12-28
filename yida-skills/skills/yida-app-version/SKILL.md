---
name: yida-app-version
description: 创建和查询应用草稿检查点，回滚指定版本或显式发布草稿。回滚和发布前确认目标；受管命令执行以当前宿主策略为准。
---

# 宜搭应用草稿版本管理

用户要保存多文件源码、使用应用预览结果或发布已保存的应用代码时，按 [yida-code-workspace](../yida-code-workspace/references/preview.md) 核对构建和保存结果。不要用普通检查点替代工作区保存。两类操作都遵守当前宿主的执行权限。

仅在用户明确要求检查点、多版本、回滚、草稿发布或测试环境时加载。管理宜搭应用的 Agent 草稿版本（检查点），支持创建、查询、回滚和显式发布草稿；这些动作不等同于开启应用设置中的测试环境，用户只要求开启测试环境时先核实对应配置入口，不用创建检查点代替。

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
- 仅在用户明确要求创建检查点时执行 `create`；首个检查点需等应用首次发布成功，后续检查点按用户明确的范围执行，保留真实版本回执。普通搭建、保存、发布、会话 ID 或宿主变量不构成创建授权。
- 全局 `--session-id` 只提供会话身份，不开启测试环境或改变普通资源保存模式。版本命令按显式动作使用会话协议；普通资源请求不发送该版本编辑头。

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
