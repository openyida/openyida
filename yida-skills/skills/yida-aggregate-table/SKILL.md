---
name: yida-aggregate-table
description: 宜搭聚合表（virtualView）管理。用于列出、创建空聚合表、读取/预览设计配置、保存草稿、发布配置、查询构建状态和已发布数据，向表单和原生报表提供聚合结果；严格区分 stash 与 live revision，并在写入前校验固定前端已确认的六数组契约。
---

# 宜搭聚合表技能

调整已有聚合表前，按[修改影响检查](../../references/change-impact.md)核实来源、发布版本和使用结果的表单与报表。

## 触发条件

用户明确提到“聚合表”“虚拟视图”“virtualView”，或要检查、预览、保存、发布已有聚合表时使用本技能。普通统计报表使用 `yida-report`；自定义看板使用 `yida-dashboard` / `yida-rechart`，不要混用。

本技能只编排 `openyida aggregate-table` 已有的确定性窄命令，不生成通用高层 DSL，不复刻聚合公式引擎，不调用前端 AI authoring 接口。

## 安全边界

- 写操作前必须从当前资源上下文取得精确 `appType` 和聚合表 `formUuid`，不得按名称猜 ID。
- `preview` 是远端计算请求但不持久化；`save` 写草稿；`publish` 写 live 配置并触发构建。
- `save` 的并发轴是 `stashGmtModified`，`publish` 的并发轴是 `gmtModified`。对应 GET readback 轴必须存在且前进；响应包含 revision 时还必须与该 readback 轴一致，不能用响应替代回读证据。
- 设计 JSON 的六个顶层数组是 `relationForms`、`relationships`、`aggregatedFields`、`auxFields`、`formulaFields`、`validators`。显式错误类型必须失败，不能改成空数组继续写。
- 不实现或猜测整表 delete。当前没有固定前端证据证明删除 API；物理 cleanup 必须报告 `remote_cleanup_unsupported`，不能声称删除成功。域内真实 E2E 只能在 exact runId/name ownership 证明成立后写入，并以 live revision 条件恢复至写前 canonical 配置；并发或归属证据变化时必须 `restore_blocked`，不得覆盖。
- 租户限额和公式的业务语义按平台实际结果核实。发布后等待构建成功，读取已发布数据时不得混入草稿。

## 工作流

### 1. 读取目标与现状

```bash
openyida aggregate-table list <appType> --json
openyida aggregate-table inspect <appType> <formUuid> --json
```

需要新建资源且用户已授权时，才执行：

```bash
openyida aggregate-table create-empty <appType> "<名称>" --no-open
```

### 2. 准备设计 JSON

设计 JSON 放在 `<projectRoot>/.cache/openyida/<任务名>/aggregate-design.json`，通过结构化文件写入工具创建。不要用 shell heredoc、`cat`、`echo`、`printf`、`tee` 或重定向生成。

发布前至少满足：

- 每个 relationship 的 `relationshipInfos` 数量与 `relationForms` 数量一致。
- `relationId` 唯一，并与 `aggregatedFields[].id` 一一对应。
- 指标包含唯一 `id`、非空 `name` 和 `formula`。
- validator 同时包含 `formula` 与非空 `text.zh_CN`。
- filter rules 不超过固定前端默认上限 10，且每条 rule 有 `operator`。
- aux field 包含唯一 `id` 与非空 `name`。

以上只做结构与引用完整性校验，不在本地判断聚合公式业务语义。

### 3. 预览、保存与发布

```bash
openyida aggregate-table preview <appType> <formUuid> <design.json> --json
openyida aggregate-table save <appType> <formUuid> <design.json> --json --no-open
openyida aggregate-table publish <appType> <formUuid> <design.json> --json --no-open
openyida aggregate-table status <appType> <formUuid> --json
```

不要跳过 preview 后直接发布未经平台计算验证的复杂配置。发布成功只证明配置持久化；构建状态还必须精确读取到 `SUCCESS`。`FAIL` 时保留 `errorMsg`，不要无修改重复发布。

### 4. 使用已发布的聚合结果

```bash
openyida aggregate-table query APP_XXX FORM_STOCK --page 1 --size 100 --json
```

核对 `source=published`、`revision`、`fields` 及 `rows[].values`。按 `hasMore` 翻页，页码从 1 开始，每页 1–100 条。读取前后都要求同一已发布版本、构建成功且无草稿遮蔽。版本变化时重新读取。零条结果与值为零不同，缺失字段不可补零。发布版本只代表配置，分页期间源数据可能变化。

**库存计算与校验**。两张源表按商品编号关联，`aggregatedFields[].id` 与 `relationships[].relationId` 一致。用实际表单和数值字段 ID 组装 `formulaFields[].formula`，例如 `#{FORM-IN/numberField_in}-#{FORM-OUT/numberField_out}`，并在 `formUuids` 中列出来源。指标 ID 为 `numberField_stock` 时，`validators` 可写为：

```json
[{"formula":"#{numberField_stock}>=0","formulaText":{"type":"i18n","zh_CN":"可用库存>=0"},"text":{"type":"i18n","zh_CN":"库存不足"}}]
```

配置字段名和公式展示文本用 i18n 对象。验收时分别检查正常写入、越界拒绝和拒绝后源表及库存未变。只有聚合表校验能约束这条业务规则，表单带出的余额仅用于展示。

**表单联动**。先读取同应用目标表单字段，在独立补丁文件中写一项操作。使用真实 ID，`match` 从每个聚合维度映射到当前主表同类型的单行文本或数值字段，`fieldId` 是未设置默认值、公式或联动的主表数值字段，`metricId` 是已发布数值指标。

```json
[{"action":"aggregate-linkage","sourceFormUuid":"FORM_STOCK","metricId":"numberField_stock","fieldId":"numberField_available","match":{"textField_product":"textField_sku"}}]
```

```bash
openyida create-form patch APP_XXX FORM_REQUEST linkage.json --no-open --json
```

如目标已有记录，说明影响并取得确认后再传 `--force`。核对 `aggregateLinkageVerified` 和实际填报页的带出值。相同补丁返回 `mutationPerformed=false`。失败后先读原表配置，禁止直接重放。草稿或已有配置冲突时停止，不自动覆盖。

**原生报表**。用 `analysis sources`、`analysis fields` 核实同一聚合表的数据集和可见物理字段。通过 `use_skill("yida-report", "聚合表作为原生报表数据源")` 使用实际 cubeCode，按商品编号分组，以可用库存为度量。用 `create-report --check` 预检，正式创建后核对图表运行查询和同口径数据。源单刚变更时数据集可能晚于表单更新，读数不符时先重新只读核实，不能重写源单。

## 完成契约

修改已被使用的指标时，按[修改后业务回归](../../references/edit-regression.md)核对发布版本、下游表单取值和报表统计口径。

- 只读任务：返回精确 `appType/formUuid`、当前六数组摘要与 revision 状态。
- 草稿任务：`revisionAxis=stashGmtModified`、stash readback revision 已前进且六数组 canonical readback 一致；响应 revision 存在时须与 stash readback 一致。
- 发布任务：`revisionAxis=gmtModified`、live readback revision 已前进且六数组 canonical readback 一致；响应 revision 存在时须与 live readback 一致，并读取构建终态。
- 运行态查询应确认版本及目标行。物理清理标注 `remote_cleanup_unsupported`；域内 E2E 的 conditional restore 还必须单独给出 exact readback 证据，不能用命令退出 0 替代。

## WHEN NOT（明确不做）

- 整表 delete、模糊名称清理或跨 run 清理。
- AI 文生聚合表、拖拽设计器复制、每个 UI 动作一个 CLI 子命令。
- 通用 high-level DSL、动态 limits 平台或本地公式引擎。
