# 将旧 Canvas 或 JSX 页面迁移为应用代码

用户明确要求将历史 agentApp（AI 创建的应用）中的单文件 Canvas、旧 codeBundle 或平台 JSX 页面迁移为多文件应用代码时，使用本流程。先确认应用、组织、登录环境和页面范围。migrate 会校验服务端 agentAppType，迁移保留应用类型、主题、导航、权限、业务表单和数据。

## 1. 备份并准备工程

使用与目标环境兼容的本地工程模板，或已 pull 的工程。模板需包含可核实的 project.json 构建配置和真实依赖锁文件。保留模板的依赖、共享模块和锁文件；迁移时用原页面清单替换 entries。toolchainRef、runtimeAbi 和锁文件均以实际配置为准。

```bash
openyida code-workspace migrate APP_ID ./migrated-app --template ./verified-template --json
```

命令读取远端页面，写入新的本地目录。应用已有代码工作区时，会停止迁移；改用 pull 获取现有工程后比较。命令遍历全部自定义页面（display），将没有代码组件的页面记为 skipped 并保留原样。每页的 Schema、源码和校验摘要保存在 .openyida/migration-backup/，迁移清单保存在 .openyida/migration.json；这些备份只留在本地。

- 内联 Canvas：原始 code 写入独立页面入口，不拿 runtimeCode 充当源码。
- 旧 codeBundle：通过应用归属校验的下载接口获取 source，校验大小与 SHA-256。
- 平台 JSX：备份 actions.module.source，列出 NEEDS_CONVERSION、目标入口及原节点 ID。没有可编辑源码时停止，不反编译。

每个 Canvas/JSX 节点对应一个独立入口，文件路径为 src/migrated/pageN_M/index.jsx。保留原来的多页面或单页面导航结构，再按需要把公共代码提取到 shared/。

保留原有 YidaAnalysisCard、原生卡片 CARD 引用、查询配置 query 和单卡外观。原生卡片仍由原资源维护，不能改成工作区组件 ID 或页面入口绑定。只有原生卡片、没有 Canvas/Jsx 的页面会跳过；混合原生卡片的复杂 JSX 页面需人工转换。按 [多文件卡片与主题](analysis-cards.md) 核对平台 API 调用、卡片 ID、依赖和样式，保持原业务行为。

## 2. 转换 JSX 并核对业务行为

加载 yida-canvas-upgrade，读取源码和 Schema 备份，将转换后的代码写入迁移清单指定的入口文件。应用代码迁移继续使用本流程统一保存和构建，不执行该技能的单页 publish。

将 renderJsx 转成默认导出的 React 组件，逐项核对状态、生命周期、平台 API、数据源、依赖、权限和跳转。用 Canvas 当前提供的数据接口替换 this.utils.yida/dataSourceMap，保留真实字段 ID、请求参数和业务效果。尚未确认行为一致的入口，继续标记为未完成。

migrate-bind 可自动绑定标准独立 JSX 页面：一个 Page 根节点，只有 RootHeader/RootContent/RootFooter 结构和一个 Jsx 节点。它将 Jsx 替换成 Canvas，调整页面 actions 和生命周期配置，同时保留根样式、数据源、布局、页面 ID 及其他配置。原生命周期中的业务逻辑应先迁入 React 源码，避免重复执行。

包含原生控件、多个 JSX 或额外根方法时，命令会停止并保留测试页，先逐项处理这些内容再继续。

```bash
openyida code-workspace check APP_ID ./migrated-app --json
```

缺少任何目标入口时 check 失败。check 通过只说明文件和配方完整，不等于编译或业务验收通过。完成 JSX 转换与业务检查后，将 check 返回的 sourceFilesSha256 和已审查的 JSX 入口 ID 写到工程外的 review.json：

```json
{"sourceFilesSha256":"CHECK_RETURNED_SHA256","entries":["page2_1"]}
```

review.json 记录已审查的具体源码版本，实际运行仍需验证。源码、锁文件或 project.json 变化后，重新 check 并更新审查记录。migrate-bind 会检查默认导出，并拒绝仍含 this 的旧 JSX 代码。

## 3. 保存、构建并切换测试页

```bash
openyida code-workspace push APP_ID ./migrated-app --expected-revision 0 --json
openyida code-workspace build APP_ID ./migrated-app --build-dir ./frozen-output --json
openyida code-workspace register APP_ID ./migrated-app --build-dir ./frozen-output --json
openyida code-workspace start-test APP_ID --json
openyida code-workspace migrate-bind APP_ID ./migrated-app --jsx-review ./review.json --json
```

build 使用 CLI 内置的固定版本构建器。输出到新目录，或复用内容完全相同的构建目录；registerable=true 时才可 register。修改源码后重新 push、build，再上传新版本的产物。

纯 Canvas 应用可省略 --jsx-review。先由用户在应用设置中开启测试环境，start-test 再准备测试版本并将当前用户加入参与者。migrate-bind 只写测试页，绑定前会确认应用、组织、环境、源码版本、已上传构建和每页服务端版本。任一原页已变化时，先比较差异，保留新内容。

旧 Canvas 缺少平台数据桥时，绑定会补齐标准数据桥，并保留原挂载生命周期的参数、返回值、业务 actions 和数据源。已识别的标准数据桥及已完成的绑定不会重复添加；无法安全组合的生命周期会在保存页面前停止，先将其整理为函数或 actionRef 再重试。

所有页面先检查，再逐页保存和重新读取确认。页面无法一次全部成功或全部撤销。中途失败时，查看 details.completedPages（已完成）和 pendingPages（待处理），先核对服务端结果再重试。已完成目标绑定的页面会跳过。全部页面迁移完成后再发布，保留他人并发修改。

完成测试页绑定后，用 save-test-draft 将同一构建保存到测试版本，再按用户要求执行 publish。构建或依赖不兼容时，保留工程和源码草稿，修正错误后重试。
