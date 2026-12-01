---
name: yida-code-app
description: 搭建或修改宜搭全码应用（CODE_APP），包括工作台、报告、个人简历和小游戏。用于已明确的全码载体或已有 CODE_APP；普通宜搭应用与单文件 Canvas 走各自技能。
---

# 全码应用生成与验收

以当前业务目标设计页面，再使用 OpenYida 包内 React 19 脚手架生成、送测和验收。主题、布局和模块由需求决定，组件与样例提供可修改的基础，不限定同一种工作台外观。

## 1. 确认本轮目标与能力

按[资源上下文](../../references/resource-context.md)复用明确目标。已有应用核实真实 appTag；CODE_APP 使用应用级源码，没有普通页面不需要补 Canvas。普通应用不因页面叫“工作台”而转换载体。仅指定 yida-code-workspace 不决定载体，已核实为普通应用时继续普通应用技能；目标类型与全码意图冲突先确认，不转换原应用。仅操作源码快照、准备目录或组件元数据时，通过 use_skill("yida-code-workspace", "管理源码工作区") 加载对应技能。

同一对话切换任务时，每轮重新确认“修改哪个应用/页面、属于哪种载体、执行什么动作”，只加载该载体的编码材料：

| 本轮动作 | 使用材料与操作 |
| --- | --- |
| 在 CodeApp 增加标准应用入口 | 核实源应用真实 URL，在当前 CodeApp 写普通 a 链接；不修改源应用 |
| 实际修改入口指向的普通页面 | 切到源应用/页面对应技能；保留 CodeApp 源码目录与回执 |
| 回到 CodeApp 修改内容 | 回到已确认的 CodeApp 工程，使用本文和本地能力源码 |

来源应用、表单、字段、连接器和目标 URL 从真实回执核实。页面读取使用当前访问者权限，入口可见不代表有权访问。仅有展示需求时不额外建立数据源；缺能力时保留明确状态，不猜 API 或创建演示数据回退。MCP、Pin 和宿主导航恢复不作为当前流程依赖。

## 2. 一起确定页面、数据和路由

沿用已有需求、品牌与参考；简单页面在当前执行记录中说明即可，不强制长 PRD、样式选择题或固定业务模块。需要澄清时只询问会改变任务范围的缺失事实，已确认选择不重复确认。

在写代码前明确以下内容，并据此选组件与样例：

- 主任务与首屏：用户首先判断什么、完成什么动作；真实内容的主次与分组。
- 模块与资源：已有应用入口、自定义模块、列表/详情或分析内容；每项数据来源、字段、分页和访问身份。
- 视觉：主题、文字层级、颜色角色、密度与容器宽度变化；用户指定的风格优先。
- 导航：单页是否需要路由，内部视图、详情与返回路径；源应用按真实链接整页跳转。
- 状态与验收：加载、真实空态、无权限、缺能力、错误与重试；需要恢复的非敏感条件和未保存输入。

页面设计先读[设计与质量](references/page-design.md)；数据/连接器模块再读[数据与工具](references/data-and-tools.md)；分析卡片按需读[报表卡片](references/report-cards.md)。工作台、业务列表、报告和小游戏采用适合自身任务的结构，不默认生成 KPI、图表、侧栏或装饰入口。

## 3. 创建或拉取，按需组合

仅在目标缺失且用户允许新建时创建：

```bash
openyida create-app --code-app --name "已确认的应用名称" --json
openyida code-workspace pull APP_ID ./code-app --init-if-empty --json
```

核对创建回执 appTag=CODE_APP，保留 appType、codeAppUrl 和 adminUrl。已有应用直接 pull 到新目录；已有本轮目录继续修改，普通 pull 读取实际快照，不用新模板覆盖用户源码。

阅读初始化工程 SCAFFOLD.md，保留 main.tsx 的 CodeAppProvider 装配和真实 runtime。业务统一通过 `const codeApp = useCodeApp()` 调用 `codeApp.utils`、`codeApp.utils.yida` 和 `codeApp.connector`；不复制普通页面的 this、Canvas window 桥或另建 mock context。React、依赖和编译 preset 由工程确定，不让模型手选版本；不另建 ReactDOM root，不修改锁文件或安装任意依赖。

最小启动页适用于轻量页面。需要应用组合、列表详情或路由时从包内样例按需提取，依工程 SCAFFOLD.md 的真实接口装配；真实资源配置与业务展示分开。样例不是固定页面设计，不把示例文案与数据直接冒充用户业务。内部采用 hash 路由；涉及未保存保护时使用受控依赖提供的 hash data router。标准应用保持正常刷新跳转，不 SPA 内嵌、不加 iframe。

例如选择门户组合时，在保留现有修改后提取：

```bash
openyida sample yida-code-app resources --output ./code-app/src/resources.ts
openyida sample yida-code-app business --output ./code-app/src/Business.tsx
openyida sample yida-code-app portal --output ./code-app/src/App.tsx
```

resources 填真实应用 URL 和需要的 form 绑定。只要业务操作页时，business 直接输出到 App.tsx；报告、简历或小游戏不必采用这些样例。导航恢复与未保存保护可用 `@/navigation` 的 useViewRestore/useUnsavedChanges，按 SCAFFOLD.md 在稳定布局内接入；标准 a 保留 href 并接其 onExternalLinkClick。保存回调只接真实业务能力，失败留在当前页；没有写入需求就不造保存成功。

编译覆盖工程内 TS/TSX 和 CSS，固定 Tailwind preset 需要静态可识别的类名。模块错误用局部边界隔离，查询异常保留自身状态；导航与根 Provider 保持稳定。需要本地预览时按 SCAFFOLD.md 启动显式 mock 宿主，始终显示模拟标识；它不能证明真实接口、访问权限或服务端等待态通过。

## 4. 每轮送测、实际验收、交付

```bash
openyida code-workspace sync-test APP_ID ./code-app --json
```

每轮修改完成后保存、构建、送测并核对源码/构建/测试绑定回读。通过回执 testUrl 打开实际页面，保留其环境、路径与参数；不从正式地址推测测试地址。失败按[交付与恢复](references/delivery.md)处理，在同一资源上修复，未知结果先回读。

验收当前任务的内容、主操作、真实数据与连接器、路由/返回/刷新，以及宽窄布局、长标题、状态、浮层和键盘操作。测量实际容器和图表像素比例，不把浏览器尺寸设置成功当作布局已验证；完成后恢复临时视口。设计效果依据页面实测判断，不能用编译或截图数量代替交互验收。

发现生成缺陷时先修当前源码并重新送测；若缺陷来自通用模板或指引，修复其来源后用新生成的页面复验，不能只把一个验收产物修漂亮。分别记录真实页面通过、本地模拟通过和未覆盖项。

交付使用业务名称与实际 testUrl，说明本轮行为及影响使用的缺口。正式发布按[固定候选确认](references/delivery.md#正式发布)执行；构建、送测和浏览器验收不构成正式发布授权。
