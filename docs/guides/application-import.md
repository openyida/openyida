# 应用迁移与表单别名

`openyida export <appType> <file>` 导出迁移包，`openyida import <file> [name] --theme-mode modern|legacy [--json]` 在当前登录组织创建新应用。导入先核实主题，再创建全部空表，使用完整 UUID 映射保存 Schema，支持前向引用和循环关联。已有不含 alias 的迁移包仍可使用。

## 重建前确认主题

导入、拆分或重建已有应用前，先询问用户：

> 这次重建是否升级到宜搭当前新版主题？新版体验更佳，但页面样式可能变化。也可以保留原主题。

当前对话已明确选择时直接沿用，否则通过宿主提问工具提供“升级新版主题（推荐）”和“保留原主题”，等待明确回答。选择保留时，先沿用已核实的源应用主题模式；没有依据时，用 `openyida app-theme runtime <sourceAppType> --json` 查询。源应用不可访问或模式不明时，先补齐该信息，不猜测为 legacy，也不默认升级。

用户确认升级时：

```bash
openyida import ./yida-export.json "重建应用" --theme-mode modern --json
```

用户确认保留且源应用已核实为旧版时，传 `--theme-mode legacy`；源应用本来是新版则仍传 `modern`。这个选择控制主题版本，迁移包仍只迁移表单 Schema，不复制源应用的品牌 CSS 或全量外观设置。

缺少选择返回 `IMPORT_THEME_CHOICE_REQUIRED`，不会创建应用。普通从零新建仍用 `create-app`，默认新版主题，无需增加这个导入参数。

导入与普通创建共用注册请求和主题校验：新版显式传 `createWithModernTheme=y`，旧版显式传 `n`；创建后保存配置和服务端运行态都须与选择一致，才开始创建表单。回执和迁移报告分别记录 `themeVerification` 与 `runtimeContextVerification`；`runtimeVerified=false` 表示尚未验收浏览器效果。

## 表单别名与恢复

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
- `app_theme_verify_pending/app_theme_unverified`：应用已创建，但主题尚未核实或与选择不一致。报告保留 `targetAppType`，先只读检查这个应用，不重新创建。
- `create_pending/create_unknown`：可能已经创建，先查询应用页面列表，不要重复创建。
- `save_pending/save_unknown`：可能已经保存，先回读目标表单 Schema。
- `read_failed/save_failed`：读取失败或保存被拒绝；此前成功的表单仍保留。
- `verify_pending/verify_failed`：保存已接受，但关键标识引用的回读核对尚未完成或不一致；只回读排查，不重放保存。
- `success`：Schema 已保存，页面、应用、表单引用和字段标识回读一致，不代表关联业务数据、流程执行或自定义页面运行已验证。

存在未完成报告时拒绝直接重跑。先根据报告检查已有资源，在这些资源上修正或手动恢复；报告不能作为自动重试写入的依据。确认需要重新创建整个副本时，归档旧报告后再导入。导入不回滚、删除残留资源，也不迁移业务数据或保证跨组织成员权限有效。

## 真实回归

此文档中的确定性迁移用例明确为两个测试副本选择新版主题，脚本使用 `--theme-mode modern`。全量真实回归中的导入步骤须通过 `OPENYIDA_E2E_IMPORT_THEME_MODE=modern|legacy` 明确选择模式。

`scripts/e2e-real/issue-560-479.js` 提供隔离真实用例，使用已明确选定的测试组织。需设置 `OPENYIDA_E2E=1`、`OPENYIDA_E2E_ISSUES_560_479=1`、`OPENYIDA_E2E_CORP_ID`；可用 `OPENYIDA_E2E_ISSUE_CASES=479` 单独执行迁移。资源和逐步结果记录在 `project/.cache/e2e-real/issues-560-479/<runId>/`，不提交仓库。

用例新建 A/B 双向关联表，分别以 UUID 和 alias 导入两个新应用，核对字段及新表标识，再为每个副本写入两条互相关联记录并真实回读。重用相同 `OPENYIDA_E2E_ISSUE_RUN_ID` 时复用已确认的创建结果，不自动重放失败或未知写入；先核实对应报告。测试应用和记录保留用于审阅，不自动删除。
