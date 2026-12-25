# 应用导入导出

`openyida export <appType> <file>` 导出迁移包，`openyida import <file> [name] --theme-mode modern|legacy [--json]` 在当前登录组织创建新应用。导入先核实主题，再创建全部空表，使用完整 UUID 映射保存 Schema，支持前向引用和循环关联。已有不含 alias 的迁移包仍可使用。

## 迁移、复刻、拆分与升级

先说明来源和目标：可以在原应用内升级、完整复制、提取部分业务，或把一个应用拆成多个。已有源应用只作为读取来源，创建新目标不会自动修改或停用老应用。

界面与操作体验尚未明确时，说明具体变化后提供选择：

- **换成新版界面，功能和审批不变（推荐）**：用宜搭新版主题，整理页面和表单、让常用按钮更好找，适配电脑和手机。审批怎么走、谁能看哪些数据、金额怎么算，仍按原来执行；要改这些会另列出来让您确认。
- **界面、菜单和操作步骤都照现在的来**：保留现在的页面样式和使用习惯。有复制不了的地方，会先说明并确认。

额外的业务改进分析独立选择：

> 要不要顺便看看，哪些地方填起来麻烦、要重复填，或者需要来回切页面？我先列出怎么改、会影响什么，您选中的才会改。

提供“先检查，再给我改进建议”和“这次只做已经说好的内容”。后者也会检查功能、数据和审批能正常使用。迁移必需的只读核对沿用已有授权；同意给建议、换界面不等于同意改变业务规则。已有明确回答直接采用，不重复询问。

拆成多个应用前，先看清每个表单、页面和审批该放到哪个新应用，哪些资料要共用、由谁维护。例如拆成政府采购、非政府采购、费控管理时，要说明供应商资料是否共用、费用是否关联采购单、汇总报表和没办完的审批放在哪里。新应用还需要读取老应用的资料时，也会明确告知。

先把每个应用做什么、页面怎么改、哪些改进会执行、老数据和没办完的审批怎么办说清楚，再确认方案。重要老应用可以继续用，新应用先试用；何时正式切换、是否停用或删除老应用另行确认。还要说明出问题怎么退回，以及切换后新产生的数据怎么办。

展示方案时按五项说清：“新建哪几个应用”“每个应用放什么”“页面和功能会改哪里”“旧数据和没办完的审批怎么办”“怎么试用、何时切换”。不把内部技术检查清单原样发给用户。

## 选择创建或导入方式

新建空目标并按方案重新搭建时使用 `create-app`；一个完整迁移包适合重建到一个新目标时才使用 import。import 会自行创建应用，不向已有空壳追加。迁移包包含表单 Schema；多文件页面随包携带完整源码工程，并在目标应用重新构建。业务数据、完整权限、流程实例、集成和全量外观仍需按实际范围另行迁移或配置并验收。重复导入同一份包不等于完成一拆多的资源归属与跨应用适配。

界面升级按方案统一新版主题，自定义页面优先评估 CodeCanvas，分析模块按需采用可编程数据卡片；原生表单与审批保留原生能力。指定保留原报表的数据、公式和筛选时核对并沿用原查询语义。组件替换、编译发布和主题核验均不能代替业务结果与实际页面验收。

### 将已确认界面方案映射到主题参数

当前对话已明确选择时直接沿用。保留现有界面时，先核实源应用主题模式；没有依据时，用 `openyida app-theme runtime <sourceAppType> --json` 查询。源应用不可访问或模式不明时先补齐该信息，不猜测为 legacy，也不默认升级。普通 create-app 默认新版，无法满足已确认旧模式时先说明限制，确认可行替代方案。

用户确认升级界面，且采用迁移包重建时：

```bash
openyida import ./yida-export.json "重建应用" --theme-mode modern --json
```

用户确认保留且源应用已核实为旧版时，传 `--theme-mode legacy`；源应用本来是新版则仍传 `modern`。这个选择控制主题版本。多文件工程中的源码和样式随包迁移；应用级品牌 CSS 或全量外观设置不因此自动复制。

缺少选择返回 `IMPORT_THEME_CHOICE_REQUIRED`，不会创建应用。普通从零新建仍用 `create-app`，默认新版主题，无需增加这个导入参数。

导入与普通创建共用注册请求和主题校验：新版显式传 `createWithModernTheme=y`，旧版显式传 `n`；创建后保存配置和服务端运行态都须与选择一致，才开始创建表单。回执和迁移报告分别记录 `themeVerification` 与 `runtimeContextVerification`；`runtimeVerified=false` 表示尚未验收浏览器效果。

## 迁移完整源码工程

应用包含多文件代码页面（V2 绑定）时，export 自动导出当前源码草稿、样式、构建配置、锁文件和公共组件目录。尚未绑定页面、仅有源码或公共组件时，使用 --with-workspace：

```bash
openyida export SOURCE_APP ./application.json --with-workspace
openyida import ./application.json 新应用名称 --theme-mode modern --json
```

主题示例使用已确认的新版模式；保留原模式时传已核实的 modern 或 legacy。import 在创建资源前校验完整工程；有页面入口时还会先在本地编译。随后在目标应用保存源码、分配组件 ID、重新构建，并将页面绑定到新工作区入口。只有源码、没有页面入口时只保存源码。迁移报告的 workspace 字段记录工作区进度和 ID 对应关系。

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
