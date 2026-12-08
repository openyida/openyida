---
name: yida-app-version
description: 宜搭应用草稿版本管理。用于在 Agent 搭建过程中创建检查点、查询最近草稿版本、或将应用资源回滚到指定草稿版本。
---

# 宜搭应用草稿版本管理

管理宜搭应用的 Agent 草稿版本（检查点）。支持创建草稿、查询最近草稿列表、回滚到指定草稿版本。

## 使用场景

- 用户在搭建或修改应用前希望“保存一个检查点/草稿/备份”。
- 用户想查看最近自动或手动创建的草稿版本。
- 用户希望将应用回退到之前的某个草稿状态。

## 严格要求 (MUST DO)

- 执行前必须确认唯一的 `appType` 和当前登录组织；目标不明确时先询问用户。
- 创建草稿版本时应携带 `OPENYIDA_SESSION_ID` 环境变量，便于服务端关联 Agent 会话。
- `app-version rollback` 会回退应用资源，执行前必须向用户展示目标 `appType` 与版本号并获得确认。
- 命令失败后完整展示错误并停止；不得无修改连续重试。

## 严格禁止 (NEVER DO)

- 不得把创建草稿版本与发布页面、启用应用混淆。
- 不得在测试、评测或默认 shared real E2E 中执行真实回滚。

## 命令

创建草稿版本：

```bash
OPENYIDA_SESSION_ID=<sessionId> openyida app-version create <appType> [--description <desc>]
```

查询最近的草稿版本：

```bash
openyida app-version list <appType> [--json]
```

回滚到指定草稿版本：

```bash
OPENYIDA_SESSION_ID=<sessionId> openyida app-version rollback <appType> <version>
```

## 完成条件

- CLI 返回 `success: true`，且 `action` 与操作类型一致。
- 创建成功时返回 `version`；列表成功时返回 `versions` 数组；回滚成功时返回 `result`。

## 异常处理

| 异常场景 | 处理方式 |
|---------|----------|
| 缺少或存在多个 appType 候选 | 停止并要求用户确认唯一目标 |
| 登录态失效 / 组织不符 | 重新登录或切换到目标组织后再执行 |
| 权限不足 | 停止并提示使用具备应用管理权限的账号 |
| 平台返回 `success: false` | 展示 `errorMsg` / `errorCode`，不得重试或宣称成功 |
