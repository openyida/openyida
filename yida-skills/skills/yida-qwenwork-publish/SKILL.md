---
name: yida-qwenwork-publish
description: 在千问办公的「应用」中打开已有宜搭应用的个人添加确认页，支持核对当前卡片。
---

# 发布到千问办公

## 打开添加表单

1. 从当前已确认的宜搭应用、用户提供的宜搭链接或 `openyida app-list` 的结果取得应用的 HTTPS 来源和 `appType`。同名应用有多个时，请用户选定一个。沿用来源所在的租户与环境。
2. 用该来源拼接 `/<encodeURIComponent(appType)>/admin/qwappAdd`。只取来源和应用标识，丢弃原链接的查询串和片段。
3. 在千问办公任务中直接调用 `open_in_qwenwork`。以下 URL 为参数格式示例，执行时替换为上一步得到的完整地址。

```json
{"target":{"type":"app-confirmation","url":"https://tenant.aliwork.com/APP_EXAMPLE/admin/qwappAdd"}}
```

4. 收到 `opened` 或 `reused` 后告知用户已打开添加页。由用户在表单确认名称、图标和打开页面。已有卡片时由用户决定是否覆盖，取消即结束。只在得到实际写入成功的回执后才报告本次添加成功。

## 核对与兼容

- 用户要求核对卡片时，用 `qwenwork_app_get_personal_entry`，传 `provider_id: "business-yida"` 和 `source_app_id: <appType>`。报告当前账号、组织的查询结果。已存在的卡片不能证明本次覆盖成功。
- 工具不可用或旧客户端不支持确认页目标时，提供当前宜搭应用的发布渠道入口，让用户点「添加」。浏览器联调时沿用原入口明确指定的 `qwappClient=dev`。收到 `unknown` 时先让用户查看已打开的页面，避免重复唤起。
- 用户明确要看「发布渠道」时，直接打开该应用已有的发布渠道链接。普通应用使用 `/<appType>/admin/appPublish`，AI 搭建的应用使用 `/<appType>/admin/appSetting/publishChannels`。发布到企业走宜搭发布渠道里的企业入口。
