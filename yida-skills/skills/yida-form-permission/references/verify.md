# 按成员核验普通表单的实际访问结果

只在已获授权的隔离应用、原生默认列表和合成样本上运行。提前与业务方确定预期，选择组织内能看到全部样本和明文标记的对照成员。每位成员使用自己的用户级 OAuth 档案。计划保存在受保护的本地目录，禁止放入密码、令牌、真实客户数据，禁止提交到仓库。受管任务不执行本命令。

## 准备计划

下例将对照成员和访客都纳入核验。替换示例中的环境、组织、应用、档案、用户、表单、实例、字段和合成标记。档案来自已授权登录记录，使用成员约定的代号作为 name。环境必须是档案对应的 HTTPS 源，不能指定任意页面链接。

```json
{
  "appType": "APP_EXAMPLE",
  "baseUrl": "https://www.aliwork.com",
  "corpId": "corpExample",
  "control": "admin",
  "subjects": [
    {"name":"admin","profile":"adminProfile","userId":"u1"},
    {"name":"guest","profile":"guestProfile","userId":"u2"}
  ],
  "forms": [{
    "name": "finance",
    "formUuid": "FORM-EXAMPLE",
    "records": [
      {"name":"one","formInstId":"FINST-EXAMPLE","markers":{"textField_code":"SAMPLE-001","numberField_amount":"73101"}}
    ],
    "expect": {
      "admin": {
        "page": "allow",
        "records": {
          "one": {
            "access": "allow",
            "fields": {"textField_code":"plain","numberField_amount":"plain"},
            "operations": {"OPERATE_EDIT":"allow","OPERATE_DELETE":"allow"},
            "edit": {"textField_code":"editable"}
          }
        }
      },
      "guest": {"page":"deny","records":{"one":{"access":"deny"}}}
    }
  }]
}
```

- 每个页面为每位成员列出全部样本。用 `allow` 或 `deny` 表达是否可以打开页面、查看记录。记录同时核对列表、直达详情及接口。页面拒绝时记录也须拒绝。
- 允许查看的记录逐字段指定 `plain`、`hidden` 或 `masked`。用各不相同的合成字符串，数字金额写为字符串。少于四个字符的编号只能按列精确核对明文，不能用来验证隐藏或掩码。选择默认视图中可直接核对的简单字段，避免数值格式化或折叠。测试数据应在原生列表首屏完整显示。查询接口最多核对 10 页，每页 50 条，空列表、截断或缺失证据不能证明拒绝。
- 可选的 `operations` 核对平台返回的操作标志。仅在预期 `OPERATE_EDIT` 允许时填写 `edit`，逐项指定 `editable`、`readonly` 或 `hidden`。只看编辑态约束，不执行编辑、删除或提交。

## 分别核验展示和数据返回

`fields` 中的 `"hidden"` 要求详情页和列表都隐藏该字段。它只约束页面展示，加载响应和独立数据接口会分别报告实际结果。需要验证数据保密时，必须给对应渠道添加明确预期。简写 `"plain"` 和 `"masked"` 分别要求全部六个渠道均为明文或掩码。

例如，客户代号应可见。合同金额在页面隐藏，两个独立数据接口也应隐藏，详情和列表的页面加载响应只记录实际结果。将下列对象用作该成员对应记录的 `fields`。

```json
{
  "textField_code": "plain",
  "numberField_amount": {
    "display": "hidden",
    "apiField": "hidden",
    "apiListField": "hidden"
  }
}
```

| 键 | 核验内容 | 省略时 |
| --- | --- | --- |
| `display` | 详情展示 | 必填 |
| `listDisplay` | 列表展示 | 同 display |
| `pageResponse` | 详情加载响应 | observe |
| `listResponse` | 列表加载响应 | observe |
| `apiField` | 独立详情数据接口 | observe |
| `apiListField` | 独立列表数据接口 | observe |

展示渠道只接受 `plain`、`hidden` 或 `masked`。其余四个渠道也接受 `observe`，结果为 `observed`，不计入通过或失败。要检查详情加载是否返回原值，可加 `"pageResponse": "hidden"`。匹配到明文会判失败，缺少可靠证据会判未核实。只有默认列表中确有该行、缺少该字段的单元格且详情有原生隐藏依据时，才会把缺列判为展示隐藏。单单看不到一列不足以判定权限。

单成员计划可按实际角色指定字段预期，只能产生采样结果。多成员计划的对照身份必须在所有渠道核实明文。记录访问、操作权限、身份和版本始终独立核验，不受字段观察设置影响。

## 执行并判断

本地需有可加载的 Playwright 与 Chromium。核验前后检查档案身份、样本及版本。使用 `openyida permission-verify APP_EXAMPLE --plan plan.json --json`。多身份自动通过要求同机独立授权档案、页面和记录均有明确允许和拒绝对照、所有必验项一致且 `runtimeVerified` 为真。输出使用别名和字段 ID，不含合成值。

各成员也可以在自己设备上用相同计划单独采样，只传递脱敏回执。

```sh
openyida permission-verify APP_EXAMPLE --plan plan.json --subject admin --json > admin.json
openyida permission-verify APP_EXAMPLE --plan plan.json --subject guest --json > guest.json
openyida permission-verify APP_EXAMPLE --plan plan.json --compare admin.json guest.json --json
```

只有 `sampled` 为单人采样成功。汇总要求计划摘要相同、成员齐全且不重复、时间在 30 分钟内、可见记录版本一致。外部回执不能自动核实来源，`manual_review` 需人工比对原始脱敏回执。发现意外放行或拒绝时检查 `failed` 对应的成员、表单、记录及渠道。遇到 `incomplete` 或 `changed` 先确认登录、浏览器、列表完整性及数据稳定性，再重新采样。核验命令不会补权限。
