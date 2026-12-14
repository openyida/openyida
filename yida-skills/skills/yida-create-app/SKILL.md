---
name: yida-create-app
description: 创建宜搭应用并返回 appType；仅当没有目标 app 且用户意图允许新建时使用。
---

# 创建应用

> 资源边界：本技能只处理普通 OpenYida 应用创建；目标不明时先只读确认或询问用户。

创建成功结果同时包含 `url` / `appUrl` / `workbenchUrl`（应用工作台）和 `adminUrl`（开发者管理后台）。完整应用最终交付默认保留 `adminUrl`，与前台、可选业务后台区分；不因云端登录态省略。地址可生成不等于收件人已获得管理权限。历史结果缺少该字段时可通过 `app-list` 分页匹配真实 `appType` 回查。

## Resource-First 使用门槛

本技能不是完整搭建的默认第一步，只能在以下条件同时满足时加载/执行：

1. 根技能或 `yida-app` 已完成 `resolve_resource_context`；
2. 本次任务没有明确的既有目标，也没有本任务已创建或预创建的目标 `appType`；
3. 用户明确要求从零创建、迁移或拆分时创建缺失目标，或完整搭建缺少 app 且 `allowCreate=true`。已有源应用只作读取来源，不视为本轮写入目标。

按 [资源解析规则](../yida-app/workflow/step-1-resource-context.md#资源解析顺序) 判断复用目标。新建独立应用时，确认本次应用名后创建；千问办公默认使用当前组织，用户明确指定其他组织时按宿主规则处理。

若该 app 是外部工具预创建的 app（上下文标记 `source=agent_bound` 或 `precreated=true`），也仍然视为“已有目标 app”：不得调用 `openyida create-app`，也不得在本技能中修改应用名称。本技能只负责在确实没有目标 app 且允许创建时新建应用。

## 严格禁止 (NEVER DO)
- 不要编造 appType，必须从命令返回的 JSON 中提取
- 不要在同一轮已成功创建应用后重复创建。若接口明确返回名称冲突，单点任务先询问用户；`yida-app` 完整应用统一编排可追加短后缀重试一次，不要为了查重额外探测。

## 导入、拆分和重建已有应用

通过 `use_skill("yida-app")` 进入 [基于已有应用](../yida-app/workflow/existing-app.md)，先确定源应用、每个目标和资源归属，再确认界面、数据与必要适配；额外业务改进先给具体建议，用户采纳后实施。本技能仅执行已确认范围内的目标创建，不将拆分任务简化为导入同一份包多次。

新建空目标后重新搭建时使用 `create-app`，默认新版主题。一个完整 Schema 包适合重建到一个新目标、且用户要求复用时，可执行 `openyida import <file> [name] --theme-mode modern|legacy --json`；import 自己创建应用，不用于向已有或预创建空壳追加资源。已有目标或未完成迁移报告先核实恢复，不重复创建。

- 用户确认“换成新版界面，功能和审批不变”：导入传 `--theme-mode modern`，页面布局和实现按已确认方案另行适配。
- 用户确认“界面、菜单和操作步骤都照现在的来”：沿用源应用已核实的 modern/legacy 模式；缺少依据时用 `openyida app-theme runtime <sourceAppType> --json` 查询。模式不明先补齐信息，不猜测为 legacy。可支持的布局与外观另行恢复，无法还原项先说明。
- 尚无明确选择：按专项流程的具体说明提问，等待回答。CLI 返回 `IMPORT_THEME_CHOICE_REQUIRED` 时没有创建目标，不凭推荐项补参数。

主题参数只选择模式，不复制完整外观，也不迁移业务数据、完整流程权限或集成。创建后核实配置和运行态与选择一致，再写表单；失败或中断时保留报告中的 `targetAppType`，先只读排查，不直接重跑创建。

## 更新已创建应用的信息

在已确认的目标和修改范围内，用 `openyida update-app <appType> --name "新名称"` 改名，用 `--desc "新描述"` 更新描述，也可同时传入两者。只改名称走改名接口；描述更新先读取现有配置，再通过应用设置接口保存。

核对结果中的 `submittedFields` 和 `metadataVerification`。回读失败或值不符时，修改尚未确认，先查询应用当前状态，不自动重复提交。当前名称为空或异常时，全量设置保存会停止；经用户明确指定合法名称后，先单独用 `--name` 修复，再继续更新设置。

描述更新要求详情接口提供当前基础配置。缺少配置对象、应用模式、主题色调或图标时返回 `APP_SETTINGS_INCOMPLETE`，不提交默认值；先通过应用设置界面核对当前配置。

## 严格要求 (MUST DO)

- 真正执行创建前，按[创建应用时的提示](../../references/user-facing-summary.md#创建应用时的提示)只说“当前在{组织名称}组织下为您创建{应用名称}应用”。名称必须已确认，不把环境标签当组织名；编排已告知时不重复。

- 创建成功后，将 appType 记录到 `.cache/<项目名>-schema.json`
- 千问办公保留 `adminUrl` 和 `linkPresentation` 待办，按[收尾检查](../../references/qwenwork-link-presentation.md#收尾必做检查)实际调用展示工具、核对回执后再总结；应用壳也适用。
- 若完整搭建已确认 PRD 和视觉设计，创建成功后不得回写 `.cache/openyida/<项目名>/requirement-brief.json`，也不得仅因拿到真实 `appType` 重新生成或校验 PRD 和视觉设计；真实 `appType` 只写入 schema 或当前任务资源上下文。
- 创建前沿用 [任务准备](../../references/setup-and-env.md) 的组织与登录结果，已有结果直接复用。
- **本技能不读写 memory**：appType 等信息输出到 stdout，通过 `.cache/<项目名>-schema.json` 持久化，不依赖跨会话的 memory 状态

## 适用场景

用户说"只创建应用壳"、"新建应用并返回 appType"，且 resource context 没有目标 app 时使用此技能。
创建应用后，若任务只是创建应用壳，交付真实 `appType` 与入口；千问办公先完成上述链接展示检查，再结束回复。若继续完整搭建，把真实 `appType` 写入 `.cache/<项目名>-schema.json` 或当前任务资源上下文，保留待展示入口，然后直接按已经确认的 PRD 与视觉设计执行：创建/更新表单（`yida-create-form-page`）→ 创建或复用页面（`yida-create-page` / existing page）→ 发布页面（`yida-publish-page`）。
后续如果需要自定义页面，源码写到 `project/pages/src/<页面名>.canvas.jsx` 并发布。

---

## 命令

```bash
openyida create-app --name <appName> [--desc <description>] [--i18n-file <translations.json>] [--json]
# 提取返回的 appType 后，单独更新应用基础设置
openyida update-app <appType> --theme-file <app-theme.css> --nav-theme <light|dark> --logo-source appIcon --layout <side|top|l_shape>
```

创建成功后，从返回的 JSON 中提取 `appType`。`update-app` 成功时默认输出 JSON 回执，不接受 `--json` 参数。上传主题时保留完整回执，核对 `themeCompletion.complete` 和本次请求的导航设置。

需要多语言名称或描述时，先由当前 Agent 翻译，传入 `--i18n-file`，文件结构为 `{"appName":{"zh_CN":"客户管理","en_US":"Customer management"},"description":{"zh_CN":"客户服务","en_US":"Customer service"}}`。未提供的译文保留为空，不把同一原文复制到多种语言后视为已翻译。中英文基础能力按平台授权使用，额外语言须通过平台高级多语言权益检查；本地 Agent 翻译不自动解锁原生语言。

### 新建应用的主题结果

创建应用时默认申请应用主题，创建后分别核对主题保存配置与实际生效状态，查询前后须为同一登录身份：

- 保存配置核对结果为 `themeVerification.verified=true`。
- 服务端生效状态为 `runtimeContextVerification.verified=true` 且 `themeCapability=modern`。浏览器是否已加载 CSS 另外验收。
- 返回 `APP_CREATED_THEME_UNVERIFIED` 时，保留 `details.appType`，用 `app-theme runtime <appType> --json` 查询已创建应用；不重跑创建、不自动降级，也不把主题失败解释为登录或 302 问题。

正常搭建继续主题上传，主题校验过程不向用户播报。

### 千问办公调用约定

仅在当前宿主为千问办公（QwenWork）时执行以下约定；可复用已确认的宿主信息，需核实时单独执行 `openyida env --json`，以 `active.toolId=qwenwork` 为准。其他云端、Codex 等环境沿用各自的命令与浏览器交接方式。

- 使用 Bash 工具单独执行一条 `openyida create-app` 命令，添加 `--quiet --no-open`，保留本次已确定的名称、描述等业务参数；已有 `--open` 时替换为 `--no-open`。
- 命令直接以 `openyida create-app` 开头；工作目录通过工具参数指定。不要包装成脚本、命令替换或变量赋值，也不要拼接 `cd`、管道 `|`、重定向（如 `>`、`2>&1`）、分号、`&&`、`||` 或其他命令；不要追加 `echo`、`wc`、查询或验证命令。
- 保留 Bash 返回的原始 stdout、stderr 和退出码，直接交给宿主 Hook；不要截断、过滤、重定向或用自行整理的文本替换工具输出。宿主 Hook 从成功结果的顶层 `url` 接管侧边栏开页，AI 不再主动调用浏览器重复打开。
- `--no-open` 只关闭 `browser_handoff` 提示，成功结果仍包含 `url`、`appType` 等字段。侧边栏是否打开不作为创建成功依据；按返回结果记录真实 `appType`，不要因未开页而重跑创建。
- `--quiet --no-open` 不取消 `linkPresentation` 待办；创建后错误的 `details` 也保留该动作。`pending` 不代表展示成功，按[收尾检查](../../references/qwenwork-link-presentation.md#收尾必做检查)执行。
- 原始工具输出保留后，继续本次已授权的搭建步骤。Schema 文件使用文件写入工具保存，后续主题更新或必要查询通过新的工具调用执行。

千问办公示例（整行单独执行）：

```bash
openyida create-app "客户管理" --quiet --no-open
```

### 参数

| 参数 | 必填 | 默认值 | 说明 |
|------|------|--------|------|
| `appName` | 是 | — | 应用名称 |
| `description` | 否 | 同 appName | 应用描述 |
| `icon` | 否 | 见下文 | 显式指定优先；否则优先使用命中的行业图标，仅未命中行业时从平台系统图标中随机选择 |
| `iconColor` | 否 | 见下文 | 创建时的图标颜色；后续 `update-app --theme-file` 会同步为 CSS 主色 |

以下参数只用于 `update-app <appType>`，不能传给 `create-app`：

| 更新参数 | 作用 |
|---------|------|
| `--colour` / `--theme` | 平台主题 key，例如 `podBlue`、`podGreen`、`podOrange`、`black`、`custom`；禁止填写 HEX、RGB 或自造名称 |
| `--nav-theme` | `light` / `dark` / `white` / `gray` |
| `--layout` | 顶部传 `top`、侧边传 `side`、L 型传 `l_shape`；CLI 写入接口字段 `layoutDirection`，使用平台导航时同时传 `--show-app-nav` |
| `--theme-file` | 上传主题 CSS，保存 `customThemeStyle` 资源及从 CSS 提取的 `themeColor` |
| `--theme-color` | 仅更新应用主色；与主题文件同传时以 CSS 主色为准 |
| `--logo-source` | `appIcon` / `customImage`；后者要求应用已有 `homepageLogo` |
| `--hide-app-nav` / `--show-app-nav` | 隐藏或显示应用原生导航 |

主题确认后立即生成 CSS，可与表单创建和页面开发并行；真实 appType 与 CSS 就绪后立即更新，不等待页面完成。OpenYida 统一在 CSS 生成后通过一次 `update-app` 同步 `colour`、`themeColor`、`customThemeStyle`、`navTheme`、`logoSource`、`layoutDirection` 和导航显隐。创建命令不接受或提交这些设置字段。

## 创建应用壳层兜底

如果用户只说“创建一个律所/茶叶官网/数据大屏应用”，先由 `yida-design` 根据行业、品牌、业务情绪和视觉目标设计任意合适的品牌色，禁止把行业词直接映射成固定颜色。把完整色盘写入应用主题 CSS；获得真实 appType 后，必须执行 `update-app --theme-file` 上传该文件并保存到应用基础设置，同时保存导航主题、Logo 来源和导航布局。

创建命令只提交名称、描述、图标和必要的创建标记，不推断或提交应用主题与导航配置。创建完整应用、使用 PRD/design.md 或用户要求配置主题时，主题更新命令默认传入主题文件；只有用户明确只创建空壳或暂不配置主题时才跳过主题更新。搭建流程必须采用先 `create-app`、再 `update-app --theme-file` 的两个步骤。`create-app` 不接受 `--theme-file` 和 `--logo-source`，也不接受 `--colour`、`--theme`、`--nav-theme`、`--layout` 或旧位置参数里的主题与布局，不隐式执行应用设置更新。

CLI 始终按“显式 `--icon` → 行业推断 → 随机系统图标”的顺序选择图标，只有未显式指定且未命中行业时才随机，与后续是否更新主题文件无关。主题文件生成后按 PRD 在 `update-app --layout` 中显式设置布局；用户未指定布局时按业务场景选择，不固定使用 `l_shape`。参数映射与保存后核对遵守 [平台导航参数](../yida-app/workflow/step-3-create-or-reuse-app.md#平台导航参数)。在 `update-app --theme-file` 步骤中校验 CSS 并将图标颜色统一为 `--color-brand1-6` 转换后的 HEX；`--nav-theme` 显式取 design.md 的 `themeProfile.navTheme`，不按页面明暗推断导航；Logo 配置沿用 PRD。

**应用主题（colour）口径**：

默认不要把黑色、深灰或灰黑中性色作为普通应用主题色。`black` 仅在用户明确要求暗色模式、高对比、奢侈品牌或极简黑色视觉时使用。

主色遵从用户最新指定的颜色、风格及已选主题；品牌化差异通过项目 token 成组落实。未指定部分按实际任务、品牌证据、阅读条件和状态语义分析；CRM、库存等业务名称不绑定颜色。预置 key 和模板示例均不构成默认色，也不按行业限制蓝、绿或中性色。

主题颜色不受平台预置 key 限制。先执行以下命令复制内置主题模板，再定点修改品牌相关 token：

```bash
openyida sample yida-design app-theme --output .cache/openyida/<项目名>/app-theme.css --design-file prd/<项目名>/design.md
```

将任意设计主色写入 `--color-brand1-6` 后执行：

```bash
openyida create-app --name "<应用名>" --desc "<描述>"
# 从创建结果提取 appType 后执行；以下为 PRD 选择平台顶部导航的示例
openyida update-app <appType> --theme-file <app-theme.css> --nav-theme <light|dark> --logo-source appIcon --layout top --show-app-nav
```

CLI 校验主题文件完整声明平台实际生成的 `--color-brand1-1/2/3/5/6/9/10`，允许缺少 4/7/8。`update-app --theme-file` 联合保存 CSS 资源、主色及导航设置；系统应用图标会同步保存为 `iconName%%主题色HEX`，图片图标保持原值。

`colour` 只保存平台 key，实际色值保存在 `themeColor`。导入主题文件时自动使用 `colour=custom`，无需手动填写；显式 `--colour custom` 需要主题文件或有效主题色，已有有效主题色可沿用。平台预置 key 不能与自定义 CSS 或 `--theme-color` 同传；切换预置主题会清空旧自定义 CSS。

按[主题上传与绑定](../../references/execution-rules.md#主题上传与绑定)保存本轮上传与绑定证据，并按[新旧主题完成条件](../../references/execution-rules.md#应用主题配置完成条件)核对 `themeCompletion.complete=true` 后才报告完整主题配置完成；失败沿用当前 appType 和资源，先只读核实。CSS 变更后重新上传。

完整应用主题 key、颜色倾向和 token 变量统一维护在 `yida-design/references/theme/theme-token-presets.md`，本技能不重复维护完整清单。

## 输出

```json
{"success":true,"appType":"APP_XXX","appName":"考勤管理","url":"{base_url}/APP_XXX/workbench"}
```

## 图标列表

| 名称 | 标识 | | 名称 | 标识 |
|------|------|-|------|------|
| 新闻 | `xian-xinwen` | | 地球 | `xian-diqiu` |
| 政府 | `xian-zhengfu` | | 汽车 | `xian-qiche` |
| 应用 | `xian-yingyong` | | 飞机 | `xian-feiji` |
| 学术帽 | `xian-xueshimao` | | 电脑 | `xian-diannao` |
| 企业 | `xian-qiye` | | 工作证 | `xian-gongzuozheng` |
| 单据 | `xian-danju` | | 购物车 | `xian-gouwuche` |
| 市场 | `xian-shichang` | | 信用卡 | `xian-xinyongka` |
| 经理 | `xian-jingli` | | 活动 | `xian-huodong` |
| 法律 | `xian-falv` | | 奖杯 | `xian-jiangbei` |
| 报告 | `xian-baogao` | | 流程 | `xian-liucheng` |
| 火车 | `huoche` | | 查询 | `chaxun` |
| 申报 | `shenbao` | | 打卡 | `daka` |

**图标背景色**：`update-app --theme-file` 时固定跟随 CSS 的 `--color-brand1-6`；下面这些颜色仅用于应用创建时的初始图标：`#0089FF` `#00B853` `#FFA200` `#FF7357` `#5C72FF` `#85C700` `#FFC505` `#FF6B7A` `#8F66FF` `#14A9FF`

## 创建后交付约定

- 将 `appType`、页面 `formUuid`、表单 `fieldId` 写入 `.cache/<项目名>-schema.json`，PRD 只保留业务语义。
- 自定义页面源码默认使用 `.canvas.jsx`，完成编写后发布。
- 造测试数据或修旧数据时，可以用 Python 或 JS 编写 `.cache/` 下的一次性脚本；优先选择更快更清晰的方式，但字段 ID 和记录 ID 必须来自真实查询。

## 创建权限不足时的处理

执行 `openyida create-app`，以 CLI 返回的权限结果和申请指引为准。

如果拒绝原因是当前组织未授予宜搭使用权限，按[平台权限处理](../../references/setup-and-env.md#宜搭平台使用权限不足)给出平台申请表。

`status=permission_required` 时暂停搭建。先说明缺少的权限，再将 `details.permissionLinkMarkdown` 原样放到回复正文，使“申请宜搭应用创建权限”本身可点击。旧回执没有此字段时，用 `nextAction.label` 和 `nextAction.url`（或 `details.permissionLabel` 和 `details.permissionUrl`）组成 Markdown 链接，也可原样使用已包含具名链接的 `nextStep`。不要把网址单独贴出、把链接放进代码块，或把名称和可点击地址分开。只有旧版 `create-app` 明确返回“没有权限”“无权限”或“暂无权限”且未给链接时，才以本次命令已确认的宜搭服务地址为来源，展示同源官方页面 `/defaultPage.html?type=noAppCreationAuth`，名称用“申请宜搭应用创建权限”。地址未确认时保留权限结论，不猜链接。

申请当前组织的权限是默认下一步。用户也可选择在其他组织测试；仅在用户明确选择后，按 `yida-login` 走宿主的切换流程。不从历史选择组织，不用终端命令代替申请表。保留本次进度，等待用户处理后再继续，不自动重试创建。

## 异常处理

| 异常场景 | 处理方式 |
|---------|----------|
| 命令返回失败（非 success） | 按 CLI 返回的错误说明和下一步指引处理；权限不足时暂停 |
| 应用名称重复 | 询问用户是否使用已有应用，或修改应用名称后重试 |
| 登录态失效（401） | 按 `yida-login` 的认证快照处理；千问办公复用宿主的身份处理，不因权限申请另发起登录 |
| 返回 JSON 中无 appType | 不猜测 appType；先核实失败原因及创建结果，确认可安全重试后再执行 |
