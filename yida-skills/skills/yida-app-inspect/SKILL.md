---
name: yida-app-inspect
description: 只读理解已有宜搭应用、定位字段或页面、解释计算规则及数据来源。适合没有本地工程的现有应用。明确查字段 ID 用 yida-get-schema，改配置用对应领域技能。
---

# 理解已有应用

先读[已有资源定位](../../references/resource-context.md)。用当前登录身份、当前应用和本轮问题决定读取范围。独立 Agent 可从明确的应用链接或授权候选开始，无需问办、图谱或历史工程。不创建资源、不执行页面代码、不读取单据、不运行查询探针或触发流程。

## 按问题取证

| 用户想了解 | 如何检查 |
|---|---|
| 这个系统做什么 | `openyida list-forms <appType> --require-complete --json` 取得导航，再分批核对相关表单和业务配置。已知隐藏页单独按 ID 核实。导航与 `get-schema --all --require-complete` 都不代表全部资源 |
| 这个字段在哪 | 已知表单直接用 `openyida get-schema <appType> <formUuid> --compact --resolve-fields "金额"`。核对父路径、类型及选中的字段 ID。多选、缺失、重复 ID 分别说明，不猜目标 |
| 金额怎么算 | `openyida formula inspect <appType> <formUuid> --field <fieldId> --json` 读已保存的字段公式。必要时用 `get-schema --analysis-json` 核对事件和联动，再查对应配置。公式为空不能排除脚本赋值 |
| 列表与详情为何不同 | 对照 `form-view list/inspect` 和 `form-detail inspect` 的字段、关联列表、启用状态及草稿与发布差异。页面隐藏不证明接口不返回该字段 |
| 报表数据来源 | `openyida report inspect <appType> <reportId> --config-only --json` 只读配置。表单直连数据集比对时按报表约定把 formUuid 中的连字符转成下划线，再核对 cubeCode、fieldCode 和聚合方式。其他数据集单独追溯来源，聚合表查 `aggregate-table inspect` 并核对生效版本。缺少绑定时说明未核实，不切换到运行查询 |
| 自动化怎样回写 | 先用 `integration list` 确认绑定，再用 `openyida integration update <appType> <formUuid> <processCode> --remote --dry-run --json`，不带补丁或提交参数。节点规则不能证明已执行 |
| 谁负责审批 | 区分审批规则和某一单的待办。只核实可读的流程版本与节点路径。字段列表不能证明审批人。受管任务禁用的 `process edit` 包括预览，不绕过 |

只看一个字段时不遍历全应用。完整配置只取所需片段，无法取得可维护源码时只解释已识别的结构。分批查询遇到权限不足、非预期空结果或缺页时，保留已核实范围和失败项。当前会话失效后不得沿用其他身份的读取结果。

存量分析依赖完整导航时先核对本地命令清单支持 `--require-complete`。导航响应损坏、分页未结束或条数不足时停止全量判断，不去掉参数重试。已知 ID 仍可单独核对。

## 给用户的结果

用业务名、路径和可证实的规则回答。区分配置事实、静态推断、未核实部分。不要把脚本原文、成员 ID、凭据或业务值放入回答。重名时只问会改变目标的问题，例如“您说的是销售合同主表的金额，还是付款计划明细的金额？”

后续需要调整时，向对应领域技能交接目标 ID、父路径、版本、来源和缺口。身份、时间戳、内容摘要和草稿状态须分开记录。仅定位到对象不代表已获得修改授权。
