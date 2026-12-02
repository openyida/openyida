# 应用代码工程工具

命令中的 APP_ID 使用真实目标应用编码。本地操作不登录、不安装项目依赖、不保存或发布应用，不创建模拟业务数据。

## 创建、构建与本地预览

```bash
openyida code-workspace init APP_ID ./workspace --json
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace preview APP_ID ./workspace --entry home --port 0 --json
```

init 创建新目录，声明固定 esbuild 0.25.12 / iife-v1 配方、lockfile、页面入口、作用域 CSS 和宿主类型，不覆盖已有目录。配方是否被实际环境接受仍需核对。已有应用继续 prepare/pull，不用 init 替换已有工程。

build 校验本地文件、配方和锁摘要，按每个 entry 编译整个 import 图，共享配方先编译公共入口；只使用受支持宿主库，不打入另一份 React。构建默认进入 .openyida/build-构建编码，返回 buildDirectory。未保存源码也能本地编译，但 registerable=false，不产生可登记清单。

源码通过 push 回读后再 build，本地文件与保存收据完全一致时返回 registerable=true，并生成 runtime.manifest.json 和 files/。register 使用真实返回目录，不猜目录名：

```bash
openyida code-workspace push APP_ID ./workspace --json
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace register APP_ID ./workspace --build-dir ./workspace/.openyida/实际返回目录 --json
```

preview 启动仅监听 127.0.0.1 的临时服务，返回真实 URL，只提供本次编译资源，Ctrl+C 停止。本地预览使用固定资源版本的新浏览器上下文，不与平台宿主混入第二份 React。原生卡片宿主、宜搭数据请求和权限需在真实应用代码 Tab 验证，本地预览不会模拟它们。测试保存、正式发布继续使用原有独立步骤。

## 并发比较与同步

```bash
openyida code-workspace diff APP_ID ./workspace --json
openyida code-workspace sync APP_ID ./workspace --output ./workspace-synced --json
```

diff 比较本地收据、当前文件与服务端最新草稿，列出新增、修改、删除、双方冲突和构建配方变化。affectedEntries 是所有声明入口的保守影响范围，不代表已完成精确依赖分析。它不修改本地或远端。

sync 将服务端最新文件与本地无冲突改动写入新的外部目录，保留原目录。两端修改同一文件且正文不同、修改与删除相撞、配方或组件目录冲突时停止，返回 conflicts，不猜测合并结果。命令在写目录前再次核对本地与服务端版本；同步完成不保存远端、不送测或发布。后续在新目录检查、构建后再 push；原有 module-changes.json 会保留，保存组件操作时仍显式传 --module-changes。

## 完整源码工程的应用迁移

```bash
openyida export SOURCE_APP ./application.json
openyida import ./application.json 新应用名称
```

包含 V2 页面时，export 自动把当前源码草稿的完整文件、CSS、构建配方、锁文件和组件目录装入校验包。仅有源码或公共组件、尚无绑定页面时，使用 `export SOURCE_APP ./application.json --with-workspace`。导出的是可编辑草稿，不代表线上版本。

import 在创建资源前校验包、路径、摘要、页面入口、组件元数据，并对有入口的工程执行本地编译。随后重建应用和页面，映射显式应用/页面标识字面量，保存新工作区和组件目录，按新源码重新构建并登记，将页面绑定到新 workspaceId/entryId。结果报告包含组件 ID 映射及构建身份；源应用的构建和发布指针不复用。只有源码的工程只保存源码，不虚构构建。

此流程迁移源码与页面结构，不复制业务记录、权限、连接器、外部 CARD 或其他应用的资源；动态拼接标识及外部依赖须逐项核对。它不发布新应用。完成后分别准备测试版本、验证数据与页面、再按用户要求正式发布。失败时保留 yida-migration-report.json 中的应用、页面和工作区进度，先核对远端结果再处理，不直接重跑创建。

缺少完整工程内容的旧 V2 包仍在创建前拒绝。不要手工修改包摘要绕过预检；从源应用重新导出。

## 绑定原生代码组件

目标页面须已包含 `CodeComponent` 节点，且宿主已接入工作区产物适配器。此操作只设置组件的工程入口引用，保留原生字段、事件、参数和布局；不会创建节点，也不会将整页改成 Canvas。

```bash
openyida code-workspace bind APP_ID ./workspace --form-uuid FORM-真实页面 --component-node-id 真实组件节点ID --entry 已声明入口 --json
openyida code-workspace verify APP_ID --form-uuid FORM-真实页面 --component-node-id 真实组件节点ID --json
```

bind 要求本地源码与当前已保存快照一致，沿用测试版本身份与服务端 Schema 版本保存，回读确认目标节点的 V2 引用。支持表单、流程表单、自定义页、门户和报表的 V5 `pages[].componentsTree` 树；`--component-node-id` 与 `--canvas-node-id`、`--create-canvas` 互斥。先读实际 Schema 确认节点及宿主能力，不将普通字段当作代码组件。

`content` 留在原生布局中；`background` 和 `overlay` 要有祖先 `CodeComponentRegion`。整页背景需要页面外壳提供根区域。带本地 `resolve`、`code` 或 `runtimeCode` 的节点须先明确处理其原有实现，再绑定工程引用，不能自动覆盖。

组件引用复用 `{version:"2",workspaceId,entryId}`，入口须在构建配方中声明。公共组件目录记录源码模块，目录中的模块不自动成为可运行入口。verify 调用 `resolveComponent` 并校验批准资源字节，不执行组件代码。

此链路保留现有 `yida-code-canvas/iife-v1` ABI。直接接收 React 组件的本地 resolver 与工作区产物加载器职责不同；不能把产物里的 React 18 组件直接交给原生 React 16 宿主。绑定、资源校验通过仍需宿主适配和浏览器验收，不能据此判断页面已可运行。表单产物读取采用页面新建权限；仅有记录级查看权限的详情场景不在此接口范围内。

## 依赖契约

支持 react、react-dom、antd、dayjs、recharts、echarts、echarts-wordcloud 及 React JSX runtime 别名。浏览器和 CLI 共用版本、窗口映射、前置依赖与 ABI；库保持 external，按实际 import 写入每个 entry 的 importedModules，公共模块依赖也进入消费页的清单和预览消息。未收录依赖明确报错，不使用自动 CDN 猜测。

共享包和宿主需要一起更新：yc-utils → yida-ui/yida-next → yida-app/运行宿主。代码提交不等于包已发布或环境已部署。混用旧包时先解决缺少导出或能力问题，不删除业务 import 掩盖不兼容。

## 只读状态与资源校验

```bash
openyida code-workspace doctor APP_ID ./workspace --form-uuid FORM-真实页面 --json
openyida code-workspace status APP_ID --json
openyida code-workspace verify APP_ID --form-uuid FORM-真实页面 --canvas-node-id 真实节点ID --json
```

doctor/status 聚合当前源码、正式组件目录/快照、测试版本构建、发布状态、应用资格及可选页面绑定；有本地目录时检查草稿差异和配方兼容。各项失败分别呈现，不吞掉权限或未部署信息。不会调用 enterTest、恢复构建或发布，不改变测试参与状态。

verify 解析指定页面和节点的批准上下文，检查 ABI、身份、资源清单、大小和 SHA。resourcesVerified=true 只表示批准资源字节通过校验，runtimeVerified=false 表示尚未完成浏览器运行验收，不以下载成功代替渲染成功。

目标宿主调用共享 workspaceRuntimeCapabilities(window) 获得的 JSON，可通过 doctor/status --host-report ./host.json 补充模块全局、React 版本和分析卡片能力。该文件是诊断观察，不是经过认证的运行证明。

## 类型、token 与诊断

```bash
openyida code-workspace guide APP_ID --json
openyida code-workspace lint APP_ID ./workspace --json
```

guide 返回宿主声明、V2 query 字段形态、样式 token 和运行依赖契约。init 已生成 workspace-host.d.ts；已有项目按需采用返回的 types。Monaco 使用同源声明提供卡片 API 类型，在工作区 CSS 模型提示 token 名称和分组。真实字段与查询权限仍从目标应用读取，类型不能代替 capabilities。

lint 返回文件、行号和 warning：页面 CSS 全局 :root 覆盖、未知且无 fallback 的 token，以及将 CSS var 字符串直接传给 ECharts 的明确写法。不会改源码，动态样式仍需主题切换验证。app_theme.css 继续由应用主题流程维护，局部 CSS 保留用户 token 和兼容 fallback。
