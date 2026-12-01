---
name: yida-code-workspace
description: 管理宜搭多文件源码工作区，包括源码准备、快照拉取、组件目录、批量保存、构建和测试绑定。全码应用生成与页面验收由 yida-code-app 编排；普通单文件 Canvas 沿用原发布技能。
---

# 多文件源码工作区

CodeWorkspace 是源码资源，不是应用类型；普通宜搭应用和 CODE_APP 都可拥有源码工作区。已有应用按已核实 appTag 选择载体；CODE_APP 的页面搭建与修改，或目标缺失且明确新建全码应用时，通过 use_skill("yida-code-app", "生成与验收全码应用") 加载对应技能。仅指定本技能不决定载体；仅操作源码准备、文件/组件元数据、快照或构建时使用本文。普通完整应用仍由 yida-app 编排，单文件 Canvas 不自动迁移绑定。

先核实目标 appType、appTag、组织和已有目录收据。保留 project.json、workspace.lock.json、源码快照身份和本地修改；不让工作区名称决定页面运行时。CodeApp 的 React 19 规则不用于普通应用。

## CodeApp 源码交付

新目录初始化只用于服务端空工作区；已有工程正常拉取实际快照，不覆盖为新模板：

```bash
openyida code-workspace pull APP_ID ./code-app --init-if-empty --json
openyida code-workspace sync-test APP_ID ./code-app --json
```

sync-test 保存、构建、绑定并回读测试版本，不正式发布。使用回执完整 testUrl；冲突和未知结果先保留目录并核对服务端状态。页面设计、数据/连接器、内部路由、浏览器验收、正式候选确认与回滚遵循 [全码应用交付](../yida-code-app/references/delivery.md)。CodeApp 复用组件时核对 React 19、受控依赖及上下文，defaultInstall 不等于兼容；同轮元数据改动可使用 --module-changes。

## 普通应用多文件代码工作区

普通单文件 Canvas 页面继续原读取、编译和发布流程；prepare 只准备源码，不自动切换旧页的绑定或运行环境。

### 已有应用先异步准备源码

用户明确要求准备或下载已有应用源码供查看时，直接使用 prepare；它只写本地目录，不保存或发布远端应用。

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
- FAILED 且 errorCode=CODE_WORKSPACE_DISABLED：仅普通应用的单页任务可沿用对应 Canvas/JSX 单页流程，读取目标页面当前 Schema/源码后继续，不再等待或反复 prepare，不新建工作区、不改变原绑定。CodeApp 或仅源码操作任务保留能力未开放的结果，不能转为普通页面或声称源码已准备。
- FAILED 且为其他 errorCode：保留真实错误，处理登录、权限、网络、超时或快照问题后再 prepare；不能沿用上述降级，也不能把失败解释成无代码。依赖工作区的操作须先恢复 READY，其他独立资源任务仍按各自权限继续。

EMPTY 是成功确认无源码，与 FAILED 分开处理。只有 CODE_WORKSPACE_DISABLED 允许普通单页任务从失败状态降级；错误码缺失或仅有“未开放”等模糊文案不足以降级。STALE 继续按上面的比较合并规则处理。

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
