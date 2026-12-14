# 应用代码工程工具

应用草稿预览使用 `app-preview APP_ID 目录 --json`，复用原应用草稿资源和工作台 VM，保存源码及构建并返回应用和页面链接；检查受影响页面后，按用户授权，用 `save-preview APP_ID 目录 --preview-id PREVIEW_ID --source-digest SOURCE_DIGEST --json` 应用同一份草稿构建引用。关闭测试环境时保存后立即生效；开启时保存到测试草稿，再按用户要求使用 `publish-application APP_ID --json` 发布，不重新编译。`preview` 仍是本地预览；`push` 仍只保存源码。

APP_ID 填真实应用编码。init、preview、guide 和 lint 在本地执行。build 优先复用已校验产物，再由当前 Agent 构建；环境不可用时，登录后交给匹配的服务端构建器。构建不会保存源码草稿或发布应用。

使用 `openyida code-workspace --help` 查看各动作的完整用法。参数放在所属动作后：register 需要 --build-dir，save-test-draft/publish 同时需要 --draft-version 和固定的 --publish-id。所有动作均支持 --json；参数名和值用空格分开。

## 创建、构建与本地预览

```bash
openyida code-workspace init APP_ID ./workspace --json
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace preview APP_ID ./workspace --entry home --port 0 --json
```

init 在新目录生成构建配置、依赖锁文件、页面入口、局部 CSS 和平台 API 类型。构建器固定为 esbuild 0.25.12，运行协议为 iife-v1；使用前核对目标环境支持情况。已有应用用 prepare/pull 获取工程，保留已有文件。

build 校验本地文件、构建配置和锁文件摘要，编译各页面入口及其引用的文件。共享模块构建模式会先编译公共入口。React 等依赖由平台提供，不重复打包。产物默认保存到 .openyida/build-构建编码，实际目录由 buildDirectory 返回。未保存到服务端的源码也能构建，但 registerable=false，不能直接登记为保存后的构建。

构建默认自动选择位置。需要保证仅在本地执行时，加 `--build-location local`；明确使用服务端时加 `--build-location server`。服务端必须支持当前构建器和运行协议，否则明确报错。语法、入口和依赖配置错误直接返回；只有编译器不可用、依赖网络或凭证不可用等环境问题才转到服务端。不要因代码错误反复换环境。

push 保存源码并确认结果后，再执行 build。本地文件与已保存版本完全一致时，build 返回 registerable=true，并生成 runtime.manifest.json 和 files/，可上传给 register。下面以新工程首次上传为例，显式指定初始版本和新输出目录：

```bash
openyida code-workspace push APP_ID ./workspace --expected-revision 0 --json
openyida code-workspace build APP_ID ./workspace --build-dir ./frozen-output --json
openyida code-workspace register APP_ID ./workspace --build-dir ./frozen-output --json
```

已通过 prepare/pull 获取的工程使用其实际版本记录，push 时省略 --expected-revision，不填 0。

preview 启动只监听 127.0.0.1 的临时服务，返回预览 URL，按 Ctrl+C 停止。请在新的浏览器上下文中打开，使用预览页指定的依赖版本。原生卡片、宜搭数据请求和权限需要在真实应用代码 Tab 验证；本地预览只展示编译结果。

## 比较并合并本地与服务端修改

```bash
openyida code-workspace diff APP_ID ./workspace --json
openyida code-workspace sync APP_ID ./workspace --output ./workspace-synced --json
```

diff 对比本地原始版本、当前文件和服务端最新草稿，列出新增、修改、删除、冲突及构建配置变化。它只读取数据。affectedEntries 列出全部已声明入口，供逐页检查，不是精确的依赖分析结果。

sync 将服务端最新文件和本地无冲突修改合并到新目录，保留原目录。两端对同一文件的修改不同、同一文件一端修改另一端删除，或构建配置、组件目录有冲突时，返回 conflicts 并停止，先由执行者处理。

写入前会再次校验双方版本。合并后在新目录检查，再用 push 保存到服务端；sync 本身不送测或发布。已有 module-changes.json 会保留，保存组件变更时仍需传 --module-changes。

## 完整源码工程的应用迁移

重建前向用户说明新版界面与操作体验的变化，确认采用新版主题或保留已核实的原主题模式。下面示例采用用户已选择的新版主题；保留旧版时传 `--theme-mode legacy`。

```bash
openyida export SOURCE_APP ./application.json
openyida import ./application.json 新应用名称 --theme-mode modern --json
```

应用含已绑定工作区的页面（V2 页面）时，export 会导出当前草稿的源码、样式、构建配置、锁文件和组件目录。尚无绑定页面、仅有源码或公共组件时，加上 --with-workspace。导出内容是当前可编辑草稿，可能与线上版本不同。

import 先校验工程包、路径、文件摘要、页面入口和组件信息；有页面入口时，还会先在本地编译。示例使用已确认的新版主题；保留原主题时先核实源应用模式，传对应的 `--theme-mode modern|legacy`。创建目标应用后核实主题，再创建页面，将源码中明确写出的应用、页面 ID 替换为新 ID，保存、构建并绑定页面。组件也会分配新 ID，结果报告给出新旧 ID 对应关系。仅含源码、没有页面入口的工程只保存源码。

迁移范围是源码和页面结构。业务记录、权限、连接器、外部原生卡片等资源需另行配置；动态拼接的 ID 和外部依赖也需逐项核对。导入后先在测试版验证数据和页面，再按用户要求发布。中途失败时，先查看 yida-migration-report.json 中的已完成进度和服务端结果，再继续处理，避免重复创建应用或页面。

旧 V2 包缺少完整源码工程时，会在创建资源前停止。请从源应用重新导出完整工程。

## 可直接导入的依赖

支持 react、react-dom、antd、dayjs、recharts、echarts、echarts-wordcloud 及 React JSX runtime 别名。浏览器和 CLI 使用相同版本、运行协议和 window 全局对象。这些库由平台提供，构建时不打入产物；各入口的 importedModules 记录实际使用的库，也包含公共模块的依赖。

额外的浏览器兼容 npm 依赖写入工程 package.json 的 dependencies，并提供对应的 package-lock.json（版本 2 或 3）。project.json 的 lockfilePath 指向 package-lock.json，lockfileHash 使用该文件实际字节的 SHA-256。构建器按锁文件准备依赖，不执行安装脚本或应用构建脚本；JS/CSS 随应用打包，小资源内联。宿主 React 在第三方包中仍使用同一个运行时。工程的 .npmrc 只供本地安装使用，不上传到服务端。

目标页面运行环境需支持所用依赖。出现缺少导出或平台能力的错误时，先核对环境支持的版本，再继续构建。

## 只读状态与资源校验

```bash
openyida code-workspace doctor APP_ID ./workspace --form-uuid FORM-真实页面 --json
openyida code-workspace status APP_ID --json
openyida code-workspace verify APP_ID --form-uuid FORM-真实页面 --canvas-node-id 真实节点ID --json
```

doctor/status 汇总源码草稿、已发布组件及源码版本、测试构建、发布状态、应用资格和页面绑定。传入本地目录时，还会检查本地修改和构建配置；仅有公共组件、没有页面入口的工程也可检查。各部分分别显示成功或失败原因，全程只读，不改变测试参与状态。

verify 获取服务端允许指定页面和节点加载的构建文件，校验运行协议、应用及版本信息、文件清单、大小和 SHA。resourcesVerified=true 表示文件校验通过；runtimeVerified=false 表示还需在浏览器中验证页面运行。

在目标页面运行环境中调用 workspaceRuntimeCapabilities(window)，将返回的 JSON 保存到 host.json。通过 doctor/status --host-report ./host.json 可补充可用库、React 版本和分析卡片能力信息。该文件用于辅助排查，仍需实际运行页面验证。

## 类型、token 与诊断

```bash
openyida code-workspace guide APP_ID --json
openyida code-workspace lint APP_ID ./workspace --json
```

guide 返回平台 API 类型、V2 查询参数格式、样式变量（token）和可用依赖。init 会生成 workspace-host.d.ts；已有工程可使用 guide 返回的 types。代码编辑器提供同一份 API 类型和 CSS 变量提示。查询前仍需通过 capabilities 核对能力，并读取真实字段和权限。

lint 给出文件、行号和警告，检查页面 CSS 是否全局覆盖 :root、未知样式变量是否缺少备用值，以及是否将 CSS var 字符串直接传给 ECharts。它不改源码；动态样式需切换主题验证。应用主题在 app_theme.css 中维护，局部 CSS 保留用户变量和备用值。
