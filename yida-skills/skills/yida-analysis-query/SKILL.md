---
name: yida-analysis-query
description: 查询和验证可编程数据卡片的聚合数据。通过 CLI 检查服务能力、查找数据源与字段、校验配置、执行查询、等待异步任务和导出 CSV。用于搭建卡片前的数据核对、聚合查询排障和脚本化导出。
---

# 可编程数据分析

使用当前应用和登录账号执行服务端查询。先读取真实数据源和字段，再编写查询配置；服务端校验应用归属、数据权限、字段权限和导出权限。

本技能用于卡片数据配置、聚合接口排障和明确的脚本化导出。用户直接用自然语言询问已有业务、统计或原因时，通过 `use_skill` 加载 `yida-ask`，交给完整问办会话；不自行编写聚合配置替代该入口。问办已经返回可用答案时不再通过本技能重复查询。

## 1. 查询能力、数据源和字段

```bash
openyida analysis capabilities <appType> --json
openyida analysis sources <appType> --search "订单" --page 1 --size 50 --json
openyida analysis fields <appType> --cube-code <cubeCode> --json
```

核对 `supportedVersions` 包含 2，并按返回的聚合函数、日期粒度、筛选和资源限制构造配置。能力缺失或权限不足时保留错误，说明需要处理的环境或权限。

`sources.result` 保留服务端分页信息，每次查询一页；顶层 `sources` 将服务端的 code 映射为查询使用的 cubeCode。将选中的 `sources[].cubeCode` 传给 fields。`fields.result` 保留完整元数据树；顶层 `fields` 列出所选数据源的物理字段，保留字段编码、类型和日期粒度信息。日期和下拉字段可能位于子节点，使用实际返回的 `fieldCode`。

## 2. 编写配置并校验

将下列占位值替换为上一步返回的真实编码，保存为 `query.json`：

```json
{
  "version": 2,
  "cubeCode": "<数据源编码>",
  "dimensions": [{ "field": "<分组字段编码>", "as": "region" }],
  "metrics": [{ "field": "<数值字段编码>", "aggregation": "SUM", "as": "amount" }],
  "filters": [],
  "orderBy": [{ "by": "region", "direction": "ASC" }],
  "offset": 0,
  "limit": 100,
  "enabledCache": false
}
```

```bash
openyida analysis validate <appType> --config query.json --json
openyida analysis query <appType> --config query.json --json
```

validate 会检查配置、数据源和字段访问权限；公式计算仍通过 query 验证。query 返回 `result.rows`、`columns`、`offset`、`limit`、`totalCount`；服务端未提供总数时 totalCount 为 null。保留零值、false 和 null 的含义。按已知同口径数据核对指标，再将通过验证的配置用于卡片。

查询每次返回一页，limit 最大 1000。翻页前在配置中更新 offset，并用包含全部分组别名的 orderBy 保持排序稳定；更换筛选后将 offset 重置为 0。筛选、日期粒度和公式写法见[查询协议](../yida-programmable-card/references/independent-query-api.md)。

## 3. 异步查询

```bash
openyida analysis start <appType> --config query.json --json
openyida analysis poll <appType> <taskId> --json
openyida analysis start <appType> --config query.json --wait --timeout 60 --json
openyida analysis poll <appType> <taskId> --wait --timeout 60 --json
```

start 可能直接返回结果，也可能返回 `result.continuePolling=true`、taskId 和 retryAfterMs。poll 读取同一任务。加 `--wait` 后按服务端建议间隔串行轮询，默认等待 60 秒，允许 1–300 秒。

超时错误保留 taskId，使用 poll 继续读取。任务服务端有效期为 300 秒，过期或失败时显示实际错误。等待期间保持同一应用、组织和账号。

## 4. 导出聚合 CSV

```bash
openyida analysis export <appType> --config query.json --output .cache/openyida/analysis/region-total.csv --json
```

服务端按配置中的完整筛选范围重新读取聚合结果，忽略展示时的 offset 和 Top N，并检查源表导出权限。当前上限为 10000 行、2097152 个 Java 字符，以目标环境能力声明为准。

成功后返回 output、bytes、rowCount、mimeType 和 `scope: filtered-result`。核对范围与行数，再交付文件。输出路径必须是新文件；已有文件和符号链接会被拒绝。失败时先处理返回的权限、配置或数量限制。
