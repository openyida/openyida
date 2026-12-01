# 历史 agentApp 迁入应用代码

适用于用户明确要求把已有应用从内联单文件 Canvas、旧 codeBundle 或平台 JSX 页面迁到应用级多文件代码。先确认应用、组织、登录环境和迁移页面范围。migrate 会校验服务端 agentAppType；不修改应用类型、主题、导航、权限、业务表单或数据。

## 1. 备份并准备工程

选择与当前服务端、构建器相容的本地工程模板。模板必须已有可核实的 project.json 构建配方与真实锁文件；也可使用已 pull 的工程配方。保留模板依赖、共享模块和锁文件，迁移会用原页面清单替换模板 entries。不要猜 toolchainRef、runtimeAbi 或编造空锁文件。

```bash
openyida code-workspace migrate APP_ID ./migrated-app --template ./verified-template --json
```

此步骤只读远端并写入新的本地目录。应用已有代码工作区时停止，改用 pull 和人工比较，不覆盖已有源码。遍历应用全部 display 页面；无代码组件的页面列入 skipped，原样保留。逐页备份完整 Schema、源代码和校验摘要到 .openyida/migration-backup/，迁移清单为 .openyida/migration.json；这些备份不上传。

- 内联 Canvas：原始 code 写入独立页面入口，不拿 runtimeCode 充当源码。
- 旧 codeBundle：通过应用归属校验的下载接口获取 source，校验大小与 SHA-256。
- 平台 JSX：备份 actions.module.source，列出 NEEDS_CONVERSION、目标入口及原节点 ID。没有可编辑源码时停止，不反编译。

目标文件按 src/migrated/pageN_M/index.jsx 组织，每个 Canvas/JSX 节点各有独立入口。保持平台多页或单页自绘导航的原有归属；共享代码再按实际需要抽到 shared/。不要把每页重复改成完整应用。

已有 YidaAnalysisCard 节点、原生 CARD 引用、query 和单卡外观继续归原页面/资源，迁移不能把这些配置改写为工作区 moduleId 或 V2 绑定。仅包含原生卡片而没有 Canvas/Jsx 的展示页会列入 skipped 并保持原样；混合原生卡片的复杂 JSX 页面需要人工等价改写。源码中的宿主调用和原生卡片 ID 保持原语义，按 [多文件卡片与主题](analysis-cards.md) 核对依赖与样式。

## 2. 等价转换 JSX

加载 yida-canvas-upgrade，读取本地源码与 Schema 备份，完成源码等价改写；此时直接写迁移清单中的目标入口文件，不执行该技能的单页 publish。

将 renderJsx 转成默认导出的 React 组件；状态、生命周期、平台实例 API、数据源、依赖、权限及跳转逐项适配。用当前 Canvas 数据桥替换 this.utils.yida/dataSourceMap；保留真实字段 ID、请求参数和业务行为。不能证明等价的入口保留未完成状态，不生成占位页面来通过检查。

当前 migrate-bind 支持标准独立 JSX 页面：一个 Page 根节点，仅含 RootHeader/RootContent/RootFooter 结构与一个 Jsx 节点。混合原生控件、多个 JSX、额外根方法需要单独设计迁移；自动绑定会停止并保留测试页。它把原 Jsx 节点替换成 Canvas，切换该页 actions/生命周期到 Canvas 宿主，保留根样式、数据源、布局、页面身份和其他配置。原实例生命周期的业务逻辑应已进入 React 源码，避免继续执行两份逻辑。

```bash
openyida code-workspace check APP_ID ./migrated-app --json
```

缺少任何目标入口时 check 失败。check 通过只说明文件和配方完整，不等于编译或业务验收通过。完成 JSX 转换与业务检查后，将 check 返回的 sourceFilesSha256 和已审查的 JSX 入口 ID 写到工程外的 review.json：

```json
{"sourceFilesSha256":"CHECK_RETURNED_SHA256","entries":["page2_1"]}
```

此记录证明执行者审查了这些确切文件；不能代替实际运行验收。源码、锁文件或 project.json 变化后重新检查并更新记录。不要将未改写的原 JSX 直接放到新入口；migrate-bind 会检查默认导出并拒绝残留 this。

## 3. 保存、构建并切换测试页

```bash
openyida code-workspace push APP_ID ./migrated-app --expected-revision 0 --json
openyida code-workspace build APP_ID ./migrated-app --build-dir ./frozen-output --json
openyida code-workspace register APP_ID ./migrated-app --build-dir ./frozen-output --json
openyida code-workspace start-test APP_ID --json
openyida code-workspace migrate-bind APP_ID ./migrated-app --jsx-review ./review.json --json
```

build 使用 CLI 内置的冻结版本构建器，输出目录应为新目录或同一构建的完整产物；只把 registerable 为 true 的结果送入 register。修改源码后重新 push、build，再登记新快照的产物。

纯 Canvas 应用省略 --jsx-review。测试环境开关由用户在应用设置中开启，start-test 只准备测试版本及当前用户参与身份。migrate-bind 必须取得有效测试上下文，不降级写正式页。绑定前核对同一应用/组织/环境、当前源码快照、已登记构建、全部原页摘要和独立服务端页面版本。任一页已变化则先停止比较，不能用备份覆盖新内容。

页面保存逐页执行，全部先预检，每次保留服务端并发版本并回读。多页不是原子事务；中途失败时 details.completedPages/pendingPages 给出实际进度，保留现场，先回读再重试。已等于目标绑定的页面会跳过；不要回滚覆盖并发修改，也不要发布部分迁移。

保存源码、登记构建和绑定测试页均不正式发布。继续按工作区的 save-test-draft 把固定构建送测；逐页验证业务、数据访问、导航、刷新、移动端及原生命周期效果，再在用户要求发布时使用现有 publish 流程。报告源码、测试绑定、正式发布与浏览器验收的各自状态。构建配方或依赖不兼容时保留本地工程和源码草稿，按构建错误修正后重试。
