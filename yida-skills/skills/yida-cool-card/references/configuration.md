# 宜搭原生酷卡片配置与验收

[官方酷卡片设计文档](https://docs.aliwork.com/docs/yida_support/_9/tspkdk/pqnynb) 区分消息通知卡片、交互卡片和置顶卡片。当前命令覆盖应用酷卡片管理的后两类；消息通知卡片由表单/流程消息设置维护，不能套用管理卡片接口。

## 管理接口与编辑入口

管理接口位于目标应用的 `/query/cardDesign/`：`listCards.json`、`listTpls.json`、`createCard.json`、`getCardSchema.json`。类型 `im` / `onebox`，读取参数为 `cardAppId` 与 `cardPageCode`，创建参数仅 `cardName` 与 `cardType`。平台返回 cardSchema 内部的 template、editorData、widgetInfo、renderTemplate、extension 和变量信息，必须保留未知配置。

编辑器地址为 `/editor?templateId=...&scene=yida_card&bizId=<appId>.<cardPageCode>`。在官方编辑器中配置并保存后，通过宜搭回读核对 `publishStatus=build`、目标模板和编译结果。宜搭场景提供保存操作；保存与发送是两项独立操作。

编辑器使用用户自己的钉钉 SSO 登录态，CLI 的宜搭登录态不代替编辑器登录。按官方入口登录和操作，不提取 Cookie、修改 OAuth 回调白名单或绕过鉴权。

管理接口的 `editCard` 会复制模板，产生新的 templateId，是写操作；不能用于只读查询。`copyCard` 和 `deleteCard` 分别复制并发布、删除并发布，也不能伪装为草稿操作。`saveUseCardSetting` 接受平台配置标记，不属于当前支持范围。CLI 不调用这些接口。

新建资源可能已有 cardTemplateId，但 getCardSchema 仍返回平台 500“卡片模板不存在”。创建流程分别标记资源列表回读与模板回读，不重复创建，不把模板失败当成空配置。已有卡片的 cardTemplateId 与 cardSchema.templateId 也可能不同；原样保留，并显示 templateIdsMatch，不凭字段名假定版本相同。

## 代码与样式边界

宜搭原生酷卡片使用平台组件及其原生属性，不是任意 HTML/CSS/React 的执行环境。按原生组件的属性配置内容和样式：

- 原始 HTML 或 JSX 源码作为导入内容时，被 JSON 格式检查拒绝；写进 `BaseText` 文本后可以保存，但原样显示，不执行。
- 原生 `BaseText` 的 `fontSizeType`、`customFontSize`、`fontColorType`、`customLightColor`、`customDarkColor` 和 `bold` 用于配置文字样式。样式通过这些原生属性配置，不使用任意 `props.style` CSS 对象代替。
- `RichText` 的 DX 内容及样式结构有专用协议，需同时保留编辑表示、辅助变量和数据绑定；其中的 `style` 不是任意 CSS。使用原生富文本组件及其变量绑定渲染。
- 使用已注册的原生组件。导入后核对原生编译结果和实际预览；保存状态为 `build` 不代表所有节点都已渲染。

`editorData` 是编辑数据，`widgetInfo` 和 `renderTemplate` 是原生编译结果；保存编辑数据不代表其中的内容已被执行。Markdown 和表达式变量按各自协议使用。外观超出原生组件能力时，按 [完全不同样式的处理方式](design.md#用户要求完全不同的样式时) 说明可用方案。

## 配置保存与结果核对

使用官方编辑器配置、保存和预览，CLI 用于创建与回读。

分别验证交互与置顶卡片的多组件布局、变量绑定、循环内容、条件可见、链接/动作；回读结果、编辑器可编辑性、真实业务变量渲染需分开记录。文档的组件数量不作为固定白名单：平台组件可能升级，未知配置应读取保留，尚未支持的生成能力明确拒绝。酷卡片不是原生报表，不能照搬 Youshu 图表 Schema。

发送另需用户明确指定接收目标和用途。只做配置测试时使用本地样例变量，不发送卡片。需要验证真实发送时再核对酷应用发布、群安装及人员/群上下文；定时触发没有“当前群”上下文。保存成功不证明已发送的卡片更新，也不证明客户端可见。

## 复杂配置的编辑器验收

- 循环文本用 `${loop.title}` 等 `${loop.<字段>}`，数值动态绑定则保留平台生成的变量 ID（如 `tasks[0].progress`）并标记 `variableType=loop`。直接把 `${tasks[0].title}` 当作文本会原样显示；选择属性面板可能自动规范化，所以验收必须重新打开并预览，不能只看设计态。
- 布尔条件使用平台生成的 `isTrue` / `isFalse` 规则。当前编辑器中固定条件值应保持字符串（示例为空字符串），不能把原始 boolean 传给字符串编译路径；以目标编辑器生成的条件结构为准，保存后重新打开并预览。
- 导入是异步操作。确认覆盖后先观察画布已切换到目标内容，再点保存；紧接导入点击保存可能仍构建旧配置。自动保存提示仅证明草稿保存，不能替代显式保存与宜搭回读。回读核对目标类型、变量/循环样例、`publishStatus=build` 及非空编译产物。
- 设计态会展示条件分支和循环占位行；预览才验证实际可见性。至少覆盖多条不同循环数据与空数组、有风险与无风险两个分支，并重新打开核验。编辑器预览不等同于真实客户端送达，链接按钮存在也不证明动作执行成功。

## 外部 dws 安装与调用

[钉钉 Workspace CLI 官方安装说明](https://github.com/DingTalk-Real-AI/dingtalk-workspace-cli#installation)。dws 独立安装和升级；使用前检查已有版本，不因路径不同删除旧程序或重建软链。

先运行 `dws version` 检查已有安装；命令不存在时提供下面的官方安装指引，不执行下载脚本。只有用户明确要求安装/升级时才执行相应动作。已安装但版本缺少命令时说明缺口，并给出官方升级说明；不自动升级。

需要钉钉侧功能时，直接调用已安装的 `dws <command> [args]`，参数和输出格式以其 `--help` 为准。

macOS / Linux：

```bash
curl -fsSL https://raw.githubusercontent.com/DingTalk-Real-AI/dingtalk-workspace-cli/main/scripts/install.sh | sh
```

Windows PowerShell：

```powershell
irm https://raw.githubusercontent.com/DingTalk-Real-AI/dingtalk-workspace-cli/main/scripts/install.ps1 | iex
```

也可使用 npm 独立安装：

```bash
npm install -g dingtalk-workspace-cli
dws version
```

钉钉业务访问使用 dws 自己的 `dws auth login`；不读取它的凭据存储、不将宜搭令牌写入 dws。核对 dws 的目标组织与账号，不能因两者在同一台机器上就假定身份相同。遵守平台实际权限错误，不自动申请更广权限。

按用户所需能力检查精确命令，例如离线 A2UI 编写/校验检查 `dws aicard --help`，消息卡片更新检查 `dws chat message update-a2ui-card --help`。Help 只是能力发现，不能据此宣称业务调用成功；`aicard preview` 会向当前用户发送卡片，不作为离线检查运行。实际调用外部 CLI 使用参数数组及结构化输出，不拼接用户内容为 shell 命令。

宜搭卡片使用 `appId`、`cardPageCode` 和 `cardTemplateId` 定位；dws 消息更新使用消息自己的 `bizId`，两类标识不能互换。宜搭原生酷卡片的模板配置继续通过官方编辑器保存。
