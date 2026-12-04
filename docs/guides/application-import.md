# 应用导入导出

`openyida export <appType> <file>` 导出迁移包，`openyida import <file> [name]` 在当前登录组织创建新应用。导入先创建全部空表，再使用完整 UUID 映射保存 Schema，支持前向引用和循环关联。已有不含 alias 的迁移包仍可使用。

## 迁移完整源码工程

应用包含多文件代码页面（V2 绑定）时，export 自动导出当前源码草稿、样式、构建配置、锁文件和公共组件目录。尚未绑定页面、仅有源码或公共组件时，使用 --with-workspace：

```bash
openyida export SOURCE_APP ./application.json --with-workspace
openyida import ./application.json 新应用名称
```

import 在创建资源前校验完整工程；有页面入口时还会先在本地编译。随后在目标应用保存源码、分配组件 ID、重新构建，并将页面绑定到新工作区入口。只有源码、没有页面入口时只保存源码。迁移报告的 workspace 字段记录工作区进度和 ID 对应关系。

旧迁移包包含 V2 页面却缺少完整工程时，会在创建资源前停止。请从源应用重新导出后再导入。导出内容是当前草稿，可能与线上版本不同；导入不正式发布。业务记录、权限和外部原生卡片需另行配置。工作区后续操作见[源码工程工具](../../yida-skills/skills/yida-code-workspace/references/tools.md)。

## 表单别名

迁移包中的每个 `forms[]` 可声明唯一的 `alias`（字母开头，允许字母、数字、下划线、点和连字符）。导出默认以原表单 UUID 作为 alias，可在迁移包中调整为业务名称。例如：

```json
{
  "sourceAppType": "APP_SOURCE",
  "forms": [
    {"formUuid": "FORM_CUSTOMER", "alias": "customer", "name": "客户", "schema": {"pages": []}},
    {"formUuid": "FORM_ORDER", "name": "订单", "schema": {"pages": [{"id": "FORM_ORDER", "children": [{"componentName": "AssociationFormField", "props": {"associationForm": {"formAlias": "customer"}, "mainFieldId": "textField_name"}}]}]}}
  ]
}
```

`formAlias` 在保存前替换为目标应用的 `appType/formUuid`，不会传给平台。`mainFieldId` 等字段标识保持不变。别名缺失、重复或与同时提供的 `formUuid` 冲突时，导入在创建应用之前失败。alias 只属于迁移包及报告，不是 `publish/get-schema/data` 的独立参数语法。

运行期间持续更新当前目录的 `yida-migration-report.json`，记录 `alias/oldFormUuid/newFormUuid` 和每一步状态。中断或部分失败返回非零退出码：

- `created`：空表已创建，尚未保存 Schema。
- `create_pending/create_unknown`：可能已经创建，先查询应用页面列表，不要重复创建。
- `save_pending/save_unknown`：可能已经保存，先回读目标表单 Schema。
- `read_failed/save_failed`：读取失败或保存被拒绝；此前成功的表单仍保留。
- `verify_pending/verify_failed`：保存已接受，但关键标识引用的回读核对尚未完成或不一致；只回读排查，不重放保存。
- `success`：Schema 已保存，页面、应用、表单引用和字段标识回读一致，不代表关联业务数据、流程执行或自定义页面运行已验证。

存在未完成报告时拒绝直接重跑。先根据报告检查已有资源，在这些资源上修正或手动恢复；报告不能作为自动重试写入的依据。确认需要重新创建整个副本时，归档旧报告后再导入。导入不回滚、删除残留资源，也不迁移业务数据或保证跨组织成员权限有效。
