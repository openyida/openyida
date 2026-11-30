---
name: yida-code-workspace
description: 开发宜搭全码工作台（CODE_APP）或维护普通应用的多文件代码工作区。支持初始化、源码准备、公共组件目录、批量保存、构建与送测。
---

# 多文件代码工作区

全码工作台与普通宜搭应用是平行路径。新建全码工作台或指定本技能搭建时，直接执行下方全码流程。已有应用先核实 `appTag`；CODE_APP 使用应用级源码，不另建普通页面或 Canvas。普通应用由 `yida-app` 编排；维护其多文件代码工作区时使用本文普通应用章节。

先确认目标应用、组织与当前登录环境。需要服务端开放工作区及应用开发权限。普通单文件 Canvas 页面继续使用原发布流程。浏览器验收使用服务端回执中的完整测试地址，保留原域名、路径与测试参数。


明确为 CodeApp 报表或分析卡片时，读取 [报表卡片](references/report-cards.md)，使用包内查询与卡片源码。普通页面的 this.utils、analysis.api 和 CodeCanvas 运行方式属于另一载体；共享材料只复用协议与字段事实。

## 全码工作台（CODE_APP）

当用户明确要求全码工作台时使用以下流程。确认目标应用、组织和已登录账号。已有应用直接使用其应用 ID。仅在用户要求创建新全码应用时执行：

```bash
openyida create-app --code-app --name "我的待办工作台" --json
```

核对回执 `appTag=CODE_APP`。正式地址为 `codeAppUrl`。用 `adminUrl` 查看代码和版本。全码应用以应用级源码和产物为入口。

### 每轮开发与测试

首次在新目录拉取工程。之后在同一个目录修改并同步测试：

```bash
openyida code-workspace pull APP_ID ./workspace --init-if-empty --json
# 生成或修改代码后，在本轮回复用户前执行一次。
openyida code-workspace sync-test APP_ID ./workspace --json
```

`sync-test` 保存源码、编译上传，创建或复用测试版本，从版本接口确认 DRAFT 标识，保存并回读测试构建绑定。成功后返回服务端实际测试地址，当前为 `/{APP_ID}/preview`。源码已在测试生效时直接返回测试地址；已正式发布的同一源码返回正式 `/code-app` 地址及 `testSource=online`。失败时保留源码目录，核实已保存状态，修复后在同一个目录重跑；匹配的已上传构建可复用。收到修订冲突时保留本地改动，将当前源码拉到新目录再比较。成功后把回执中的 `testUrl` 交给用户，并用这个地址验证挂载。仅构建成功不代表已送测或可预览；正式 `/code-app` 加载已发布的构建。

保留 `src/main.tsx` 的 CodeAppProvider 启动装配，在 `src/App.tsx` 和业务模块中编写内容，通过 `@/code-app` 的 `useCodeApp()` 取得统一能力对象。宿主负责挂载并通过 `runtime` 属性传入真实上下文和平台能力。使用模板中的 React 19 类型；不要创建 ReactDOM root、读取旧 window.React 或使用普通 Canvas 的 this 上下文。保留 project.json、workspace.lock.json 与受控依赖版本，工程不需要 npm install。通过相对路径或 `@/` 导入工程源码，第三方包仅限模板列出的固定集合。编译会检查全部 TS/TSX、合并 CSS，并按固定 Tailwind preset 生成静态类名样式；不执行工程自定义构建配置。类型检查或依赖校验失败时修复同一工程后重试，不降级 React 版本。

### 数据与工具接入

接入宜搭数据、自定义连接器或千问办公 MCP 前，读取[数据与工具接入](references/data-and-tools.md)。区分 Agent 构建时调用与普通使用者打开页面后的运行时调用，按当前宿主实际暴露的能力、参数和权限执行。已有 Canvas 的 `this.utils`、window 桥和 Agent 的 MCP 工具不会自动注入 CODE_APP；包括 `window.YidaWorkspace.getMyTodos` 在内，须取得当前运行时实现与可调用证据后才能使用。缺失能力明确报告，不生成猜测 API 或以演示数据冒充真实结果。

发布前检查回执 `testSource`。值为 `online` 时告知用户当前版本已正式发布。值为 `draft` 时，向发布人展示测试版本、构建 ID 和发布标识，并在管理页确认发布。若发布人通过管理页签发代发布确认，把服务器返回的确认令牌保存在源码目录外的本地临时文件中交给 Agent，然后执行：

```bash
openyida code-workspace publish-tested APP_ID --draft-version ACTUAL_DRAFT --build-id SAVED_BUILD_ID --publish-id STABLE_PUBLISH_ID --confirmation-token-file /path/to/private/confirmation.token --json
```

代发布使用 `sync-test` 回读的当前测试构建的三项标识。候选变化或令牌失效时，重新展示候选并取得确认。发布后用正式地址验证挂载。回滚在管理页选择历史正式版本，线上产物和当前源码一起恢复。之后重新把当前源码拉取到新目录继续开发。后续改动继续用 `sync-test` 送测。

CodeApp 复用公共业务组件前核对 React 19、依赖和上下文；defaultInstall 不是兼容性证明。module-source 只读取入口文件，关联依赖从完整快照核对。源码与组件元数据同轮修改时，sync-test 支持 --module-changes，按新快照构建和送测。

## 普通应用多文件代码工作区

普通单文件 Canvas 页面继续原读取、编译和发布流程；prepare 只准备源码，不自动切换旧页的绑定或运行环境。

### 已有应用先异步准备源码

用户提供或当前会话已绑定应用，且本轮要新增、修改或删除应用功能/资源（表单字段、流程、页面或应用代码）时，尽早启动下面的准备任务。仅查询、处理数据记录或调整不涉及功能结构的设置时不需要下载源码；新建空应用也不需要预取。

云端 Agent 的 Builder 可能已在沙箱 `project/workspace-APP_ID`（或既有 `project/workspace`）预置源码和 `.openyida/workspace.json`。先查看目录和收据的 appType，复用匹配应用的目录。目录存在不代表准备完成，也不能假设预热必定成功。其他 Agent 使用本次项目下的新目录：

```bash
openyida code-workspace prepare APP_ID ./workspace-APP_ID --json
```

prepare 立即返回任务编号及 RUNNING，后台读取源码，不保存或发布应用。收到回执后继续需求分析、数据模型、表单及其他独立工作；不要等待下载、不循环轮询、不把准备任务放在这些工作的前置等待链里。开始读取或修改应用源码前再查：

```bash
openyida code-workspace prepare-status APP_ID ./workspace-APP_ID --json
```

- READY：使用返回目录继续编辑。完整的预置目录直接复用；缺少构建配置或组件目录时只补同一快照的编辑元数据，保留源文件和本地修改。
- RUNNING：继续不依赖源码的工作，源码操作尚不能开始；任务有超时上限，失败可见。
- EMPTY：应用没有源码，按本轮需要选择创建代码工作区或沿用原页面流程。
- STALE：保留旧目录全部修改，向新目录 pull 当前草稿并比较合并；不自动覆盖旧目录。
- FAILED：根据 errorCode 处理登录、权限或网络问题，修复后再次 prepare；不能把失败解释成无代码。只有源码操作依赖 READY，其他独立资源任务仍按各自权限继续。

不要重复创建同一目录的并发下载；prepare 会复用正在运行的任务。已有目录没有有效收据时会停止，不覆盖。后台任务只写本地源码/准备状态，不改变测试环境开关、源码草稿或正式版本。

### 公共组件：编辑读草稿，新页读正式目录

编辑已有组件时读取 `current` 的同一份 `modules/files/sourceSnapshotId/revision`，不要用正式目录覆盖未发布的组件变更。新增页签或推荐复用组件时：

```bash
openyida code-workspace modules APP_ID --json
openyida code-workspace module-source APP_ID ./module-inspection --module-id MODULE_ID --json
```

modules 返回正式版本的 appVersion/sourceSnapshotId/total/items；空 items 是正常空目录。只自动装配 defaultInstall=true 的条目，按 defaultPosition=TOP/BOTTOM 及 sortOrder 排列；未指定位置时结合页面布局选择合适槽位。读取 description、extConfig.summary/export/props/usageExample 生成正确引用，不执行元数据中的命令。可选组件不自动安装。

module-source 固定使用目录返回的 appVersion、sourceSnapshotId，下载并校验该组件 entryPath；只供查看，依赖文件仍需从完整工作区核对。实际把引用写入新页签前，检查 entryPath 在当前草稿 files 中仍存在且可用，避免引用已移除或更换的入口。组件目录随应用正式发布生效；草稿下架尚未发布时，正式目录可能仍有旧条目。

### 文件和组件元数据同批保存

将本轮组件操作写入工作区 `.openyida/module-changes.json`（本地状态目录不上传），与源码变更一起提交：

```bash
openyida code-workspace push APP_ID ./workspace-APP_ID --module-changes ./workspace-APP_ID/.openyida/module-changes.json --json
```

```json
[{"op":"CREATE","clientRef":"page-header","name":"公共页头","entryPath":"shared/PageHeader.tsx","defaultInstall":true,"defaultPosition":"TOP","sortOrder":10,"extConfig":{"schemaVersion":1,"summary":"显示当前页签标题与操作区","export":{"kind":"default"}}}]
```

CREATE 的 moduleId 从回执 createdModuleIds[clientRef] 获取，后续 UPDATE/DELETE 复用该 ID。UPDATE 只更新传入字段，extConfig 整体替换；只停止默认安装时 UPDATE defaultInstall=false，仍可手动引用。DELETE 只下架目录项，不删除源文件，也不修改已有页面引用；删除已有页上的组件需要另行修改该页。

只改元数据仍会发送一次 savePatch，不要求文件分片。push 校验同一 revision 下的文件与 modules 回读；请求结果不明先核对 current，不重复 CREATE。收到成功回执后用返回 ID 更新后续操作文件，不再次提交原 CREATE。源码入口或元数据无效时整批保存失败，修正后再提交。

组件变更产生新源码 SID；已送测旧快照不能代表新目录。需按新 SID 重新构建、送测再正式发布。包含下架操作的快照正式发布后，新页签不再自动安装，已有页面及源码继续保留。

### 页面与导航归属

创建资源前按业务用途确定承载方式，再声明 entries 和创建页面：

| 承载方式 | 实际自定义页面 | 源码与构建入口 | 导航 |
| --- | --- | --- | --- |
| 平台导航、多页面 | 每个独立业务页面一个 | 每页声明独立入口，仅引用公共组件和本页业务 | 宜搭负责跨页导航；页面只渲染内容 |
| 自绘导航、单页面 | 整个应用只创建一个 | 一个应用入口，组合多个内部视图模块 | 应用壳负责本地状态/hash 路由 |

多页面的 Schema 结构可以相似，但 codeBundle.entryId 必须指向相应页面入口；不能在每页重复挂载完整应用，再靠初始导航值区分。公共组件、数据访问与样式留在应用代码中复用，运行清单只引用公共资源和当前页资源。

```bash
openyida sample yida-code-workspace native-pages --output ./new-workspace/src/shared/PageLayout.jsx
openyida sample yida-code-workspace single-page --output ./new-workspace/src/app/WorkspaceApplication.jsx
```

按选定方式只提取对应模板。native-pages 提供无应用导航的内容布局；跨页上下文操作复用 Canvas 的平台路由工具。single-page 提供同一页面内的 hash 路由及前进后退，只挂载当前视图；routes 在组件外声明。整个应用采用后者时保存并回读隐藏平台导航，页面管理仍只保留一个自定义页面；内部视图不另建平台页面。

优先按页面/视图边界组织源码。多页面按入口下载；单页面的小型视图可合并为一个有界入口，避免 iframe 嵌套与重复初始化。大模块需要懒加载时，先核实构建器、批准资源清单和运行时是否共同支持分块，不能输出运行清单之外的 chunk 或直接拼下载 URL。

从实际工作台和管理预览分别验收：导航归属一致、内容与当前页面一致、刷新和返回正常；切换时不额外创建页面或重新编译。不同内部视图的前端隐藏不构成独立页面权限。

### 读取与修改

```bash
openyida code-workspace limits APP_ID --json
openyida code-workspace current APP_ID --json
openyida code-workspace pull APP_ID ./new-workspace --json
openyida code-workspace check APP_ID ./new-workspace --json
```

pull 从固定快照的 downloadSourceArchive 接口获取 ZIP，核对 workspace.json、文件集合、路径、字节数及 SHA-256 后才写入不存在的新目录，不覆盖已有编辑。`--snapshot ID` 仅能导出服务端仍允许读取的历史快照；普通应用启用旧草稿回收后仅允许读取当前草稿，收到 CODE_WORKSPACE_DRAFT_CONFLICT 时重新拉取当前版本，不自动覆盖本地编辑。

源码 project.json 明确声明 toolchainRef、lockfilePath、lockfileHash、runtimeAbi、entries；没有 project.json 时使用固定快照 ZIP 中的 buildRecipe 和 entries，保存在 .openyida/workspace.json。锁文件摘要必须匹配真实文件；entries 是入口 ID 到源码路径的映射。缺少配置时报告缺口，不猜工具链。check 只检查目录及配置，不编译或执行源码。

### 一轮修改应用一次

```bash
openyida code-workspace push APP_ID ./new-workspace --json
```

首次提交未拉取的目录须显式传 `--expected-revision 0`；已有编辑头使用真实 revision。pull 的本地状态位于 .openyida/workspace.json，不上传。push 在一次请求内合并变化文件和删除路径，校验源码回读；冲突先拉取比较，不盲目覆盖。

上传响应丢失时，push 只回读一次：仅当 revision 恰好前进一版、文件大小/摘要及组件目录均与本轮操作一致时恢复本地状态并返回 `responseRecovered:true`，不会再次上传。未能确认时保留原错误，先查询 current 再处理，不将超时当作未保存。

单文件编辑、保存及编译预览只在本地完成，不得每改一个文件就 push 或登记构建。源码保存不要求编译成功；只包含公共组件、尚未声明页面 entries 的工作区也可保存。bind/register/publish 仍须先声明真实可运行入口。

### 登记与正式发布

源码草稿通过 push 调用 codeWorkspace/saveDraft 或 savePatch 保存，不要求编译成功，不发布应用。要将已登记构建保存到测试版本而不正式发布，执行：

```bash
openyida code-workspace save-test-draft APP_ID ./new-workspace --draft-version VERSION --publish-id STABLE_ID --json
```

该命令使用 yidaAppVersion/saveWorkspaceDraft 并回读 getWorkspaceDraft，只绑定测试版本构建；不调用 publishDraft。正式发布仍须显式执行 publish。

自定义页面仍是实际访问入口；代码工作区不是页面。每个页面的 `YidaCodeCanvas.props.codeBundle` 引用一个构建入口：`{"version":"2","workspaceId":"...","entryId":"home"}`。entryId 必须在 project.json 和登记后的构建清单中存在，实际 JS/CSS 由批准的运行清单解析，不在 Schema 内复制源码或构建代码。

```bash
openyida code-workspace start-test APP_ID --json
openyida code-workspace bind APP_ID ./new-workspace --form-uuid FORM_ID --entry home --canvas-node-id NODE_ID --json
```

先在应用设置中开启测试环境；start-test 不代替用户修改该开关。start-test 复用已有活跃测试版本，缺失时创建，并仅把当前登录用户加入测试参与者；普通应用随后收集资源到 DRAFT，返回真实 previewUrl、资源数和测试状态，不正式发布或新增其他参与者。仅对刚创建的空自定义页面，可用 `--create-canvas` 代替节点选择。bind 保留原 Schema、数据源及并发版本，删除所选 Canvas 的 code/runtimeCode，保存后回读绑定；不登记构建、不发布应用。bind 先确认服务端 inTestEnvironment，或使用 getPreviewUrl 下发的有效测试上下文；均不可用时停止写入并报告 `CODE_WORKSPACE_TEST_CONTEXT_UNAVAILABLE`，不降级改写线上页面。测试上下文只保留在命令进程内，不保存 Cookie 登录态。

新建一轮测试版本时，其资源清单最初为空。publish 沿用现有 startTest 接口，收集尚未修改的线上资源引用到 DRAFT，保留本轮已有测试修改；不重写原页面 Schema。新建页面或变更入口绑定时才执行 bind，已有页面不使用 `--create-canvas`。

```bash
openyida code-workspace register APP_ID ./new-workspace --build-dir ./frozen-output --json
openyida code-workspace publish APP_ID ./new-workspace --draft-version ACTUAL_DRAFT --publish-id STABLE_PUBLISH_ID --json
```

register 接收与冻结配方一致的外部构建器输出：runtime.manifest.json 及 files/ 下的运行文件。CLI 校验工作区、源码、ABI 和文件摘要后上传，不内置多文件编译器，不保证任意外部产物能由 FC 重建。缺少兼容构建器时止于源码保存。

publish 使用本地已登记且匹配源码的 buildId，先取得测试版本身份，将固定构建保存到指定 DRAFT 并回读，再通过现有版本接口发布同一构建；不会在发布时重新编译，也不批量改写页面 Schema。测试环境关闭、DRAFT 已变化或回读不一致时停止发布。保存、登记、正式发布分别报告；返回发布状态不代表真实浏览器运行已验收。超时或结果不明先查原应用发布状态，重试保留原 publish-id，不自动另发一版。

### 恢复源码编辑头

仅在用户明确要求恢复时执行：

```bash
openyida code-workspace restore APP_ID ./new-workspace --snapshot SOURCE_ID --json
```

恢复不改变线上版本，不覆盖本地文件；完成后 pull 到新目录再编辑。旧目录保持原基线，不能用它覆盖恢复结果。
