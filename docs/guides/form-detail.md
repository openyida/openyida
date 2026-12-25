# 原生表单详情和关联列表

在已有普通表单或流程表单上维护详情模板，用正式记录验证。需要对应应用的设计权限、可用权益和完整的表单元数据。运行验证只使用当前登录身份。模板与关联列表独立保存，关联列表保存立即影响默认详情和已发布详情。

## 查看与修改

```sh
openyida form-detail inspect APP_XXX FORM-XXX --json
openyida form-detail layout APP_XXX FORM-XXX --config layout.json --dry-run
openyida form-detail layout APP_XXX FORM-XXX --config layout.json --apply <fingerprint>
openyida form-detail publish APP_XXX FORM-XXX --dry-run
openyida form-detail publish APP_XXX FORM-XXX --apply <fingerprint>
```

每个操作分别向用户展示目标、前后差异、影响范围并确认，用该次预览的 fingerprint 替换占位符。layout 只保存草稿，publish 发布当前整份草稿并启用，包括其他未发布修改。disable 恢复默认详情，enable 重新启用现有正式版本。启停命令与 publish 的参数相同。

首次 layout 可用以下 layout.json 在六列网格里设置摘要和标签码，并将评论与变更记录拆开。

```json
{
  "separateRecords": true,
  "edits": [
    { "id": "DetailTopBanner", "width": 4 },
    { "id": "DetailLabelCode", "width": 2 },
    { "id": "DetailFormRecord", "after": "DetailFormContent" },
    { "id": "DetailFormComment", "visible": false }
  ]
}
```

已有模板沿用当前草稿，通过 inspect 返回的 blocks[].id 定位。after 为 null 表示移到最前，width 取 1 到 6，调序或改宽会重新排列网格。保留表单内容、对应类型的操作区和流程审批信息。动态条件与不明确的布局会被拒绝。

## 配置关联列表

```sh
openyida form-detail relations APP_XXX FORM-XXX --config relations.json --dry-run
openyida form-detail relations APP_XXX FORM-XXX --config relations.json --apply <fingerprint>
```

```json
{ "changes": [{ "formUuid": "FORM-ORDER", "visible": true, "after": null }] }
```

只从 inspect 的完整候选中选择同应用来源表。订单的购买客户和结算客户均指向客户时，任意一列指向当前客户就会展示该订单。逐列确认 OR 范围，不能传单列 ID 缩小范围。隐藏用 visible 为 false，其他候选保留。初始候选不稳定或缺失时停止写入并重新 inspect。

## 正式入口核验

安装 Playwright 和 Chromium 后，用已知实例及独立的预期记录集合核对实际页面。账号必须属于当前应用所在组织。

```sh
openyida form-detail verify APP_XXX FORM-XXX --instance FINST-XXX --config expected.json --json
```

```json
{
  "formType": "receipt", "designId": "DETAIL-XXX", "version": 1,
  "blocks": ["DetailTopBanner"], "texts": ["客户名称"], "pageSize": 1,
  "lists": [{ "title": "订单", "formUuid": "FORM-ORDER", "ids": ["FINST-ORDER1"] }]
}
```

核对当前组织、成员、实例、真实模板和版本，以及指定的可见文本、区块和关联页签。核对列表会点击原生页签，检查真实查询中的来源表、主表和实例，再以指定分页大小逐页校验 ID，不输出记录内容。ids 为空数组表示期望零命中。单表最多校验 500 条，pageSize 取 1 到 100。按实际用户分别验证，不用管理员结果推断普通成员权限。

流程表单用 formType 为 process，--instance 传流程实例 ID；校验移动端模拟环境时传 mobile 为 true、texts 提供可见业务标识和要检查的按钮文字，省略 PC 网格 blocks。不会点击审批按钮。核验结果只覆盖指定的检查项。

## 恢复

写前备份存于 project/.cache/openyida/form-detail/，可能包含业务配置，请妥善保管。写请求单次发送。发生超时、回读不一致或权限变化时，先 inspect 复核设计 ID、草稿、版本、启用状态及表级配置。重新预览仍有差异的操作，单独确认后再执行。若发布已完成、列表未完成，只处理列表。
