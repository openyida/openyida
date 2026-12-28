# Step 7：编写或更新页面

Fast 按 [阶段输入映射](../references/fast-context.md) 直接使用已确认需求、真实回执和 app_theme.css，无创建前 JSON/方案门槛；下文 PRD/design.md 输入与相关文档检查只适用于 Plan/已有文档流程。Fast 不补写这些文件，业务实施与验收标准相同。


普通应用新建或修改自定义展示页时，取得 appType 后先加载 `yida-code-workspace`，执行 `openyida code-workspace capabilities APP_ID --json`，再决定源码结构。即使只做一个页面也要检查。返回 `enabled: true` 时，新页面默认使用多文件工作区，已有 V2 绑定继续使用工作区。仅明确返回 `CODE_WORKSPACE_DISABLED` 且无 V2 绑定时，新页面才走单文件。检查失败先处理原错误，已有 V2 页面禁止降级。已核实的历史单文件页面按原格式维护，迁移需用户明确要求；空白页、没有源码或本地只有一个文件都不能证明是历史单文件页面。

按 `prd.md` 和 `design.md` 实现页面。页面源码通过本地校验只表示“可发布”，不表示远端页面已更新。

页面开发消费已确认的设计与 token 契约，不等待主题文件上传或页面导航配置请求。页面创建/复用取得 formUuid 后，仅已规划独立展示或应用级自绘导航的页面执行导航隐藏并回读；平台导航管理页保留导航。配置与本步骤并行。主题任务应在 CSS 和 appType 就绪时立即更新应用设置；视觉验收前核对其回读结果，不在本步骤结束后才启动主题更新。

无直接依赖的页面按 [页面并行规则](parallel-work.md#页面按实际依赖并行) 同时开发，每页只等待自身需要的资源，不按导航顺序串行。共享主题或同一已就绪表单不构成页面间依赖；当前页就绪即可进入发布步骤，导航排序等待全部页面完成。

独立前台只实现本入口的菜单与任务，多视图共用同一页面时按状态或 hash 切换。普通表单新增、填写提交和详情按第 9 条接入提供的 iframe 抽屉模板；全码前台也不另写一套填写与提交 API 逻辑。已有计划若写成自绘普通提交表单，先局部对齐交互描述，保留业务字段、权限与结果刷新。后台按自己的任务和导航实现，不被前台菜单影响。平台导航下的自定义后台默认只写业务内容，不渲染整份管理菜单；跨模块用平台菜单，同任务分类才用页内 Tab。派发任务时传递该页 `navigationPolicy` 与 `pageSpecHandoff`，Fast 也明确同样边界，详见[管理页面边界](../../yida-canvas-custom-page/references/navigation-and-entry-guide.md#平台导航下的管理页面)。

## 输入

- `prd/<项目名>/prd.md`；
- `prd/<项目名>/design.md`；
- 真实 `appType`、当前页面 `formUuid`；
- `.cache/<项目名>-schema.json`；
- Step 5 写入的 seed records 或跳过原因。
- 需要图片时读取 `prd/<项目名>/asset-manifests/<pageId>.json`；已有总清单按 pageId 读取。

## 操作

确认页面为原生门户时，交给 `yida-create-portal` 配置与验收。以下 Canvas 实现步骤用于 display 页面。

页面已有工作区 V2 绑定，或能力已开放且本轮新建自定义展示页时，先加载 `yida-code-workspace`，编写对应页面入口和共享模块。页面内容、主题、数据接入沿用下列规则，单文件的编译与发布命令改用工作区流程。完成后进入 Step 8 的工作区发布分支。

自定义待办中心或审批任务区块只在用户显式要求该实现方式，或 ask_human 明确确认后加载 `yida-task-center`，由 CLI 装配。缺少选择时不因已有 Canvas、工作台或辅助待办指标自动进入；返回编排阶段确认或保留原生能力。继续沿用本应用 `design.md` 和主题，不追加另一套品牌与导航。

**先接通主题与动作**：给页面实现者传入真实资源映射（appType、目标类型、formUuid/navUuid；详情另带 formInstId 的数据来源）。含 antd 控件先提取并合并 `canvas-theme`；跨页入口先提取 `canvas-navigation`，按 [动作与目标清单](../../yida-canvas-custom-page/references/navigation-and-entry-guide.md#先建立动作与目标清单) 实现。页面内 Tab 使用状态，不拼平台路由；暂缺资源的动作禁用，独立页面布局继续开发。完成后逐项核对 Tab/按钮/链接各交互状态的主题色及最终地址，不把编译通过当作换肤或跳转验收。

**编码前置条件（MUST）**：新建 Canvas 页面或调整视觉时，执行页面开发的模型必须先完整读取 [canvas-style-implementation-guide.md](../../yida-canvas-custom-page/references/canvas-style-implementation-guide.md)，按 [编码前必读](../../yida-canvas-custom-page/SKILL.md#编码前必读must) 记录适用规则与落点，再写源码。派发页面任务时必须带上这个文件路径和读取要求；不能只传递设计摘要或认为主流程读过就等于页面实现者读过。

先读取 `constraints.prohibitedActions`。命中 `page-source` 时，本步骤只能做 Read、编译/静态检查等只读诊断，不得 Write/Edit/Create 页面源码，也不得用脚本、格式化器或生成器间接改写；内部记录源码未修改，对用户说明“本轮按要求保留原页面”，并跳过依赖源码变更的发布。未命中时才执行下列源码实现动作。

当前页需要图片时，先查看已有素材任务状态，同时编写布局、文字、真实数据绑定和交互。尚未启动时，按 [后台启动与接收](../../yida-image-assets/SKILL.md#后台启动与接收) 派发 `yida-image-assets`，随后继续页面开发。布局、文字和交互就绪即按已有发布授权提供首版预览，缺图使用设计允许的明确状态；预览后再汇合素材，已验证图片仅更新绑定，不重新生成页面。Fast 使用带 assetStrategy 的素材草稿 `--input <绝对草稿路径> --page-id <pageId>`；Plan/已有文档使用 `--design design.md --page-id <pageId>` 核对当前页槽位并发检查图片，允许外链就直接使用；上传时追加 `--app-type <真实appType>`。结果写入独立的 `asset-manifests/<pageId>.json`，上传失败时保留已验证且允许外链的原地址。读取 manifest 中当前页 `pages[].materialStatus`；该页为 `final` 时只使用 `assets[].materialStatus=final` 的图片。必需槽位缺口只阻塞最终图片验收，不阻塞页面实现或首版预览；遵守 `publish` 等禁止项，总状态 `draft` 不阻塞其他已就绪页面。

1. 自定义页面开发执行 `use_skill("yida-canvas-custom-page", "生成当前页面源码")`。根据 PRD 和 `design.md` 直接编写 `.canvas.jsx` / `.canvas.tsx`；允许从空文件实现完整 UI。内置整页示例按需用于理解数据接入和导航；表单抽屉片段必须按第 9 条整体合并，不要求复制整页，也不能用示例默认外观替代已确认的设计。已有符合设计的页面可继续迭代。
2. 按 PRD 的主任务和 scene 选用专项技能：经营分析或投屏监控页执行 `use_skill("yida-dashboard", "实现已规划的指标分析与监控")`；工作台、门户、操作队列继续使用 `yida-canvas-custom-page`，按 [首页按任务选择](../../yida-requirement-analysis/references/experience-groups.md#首页按任务选择) 落实办理路径。工作台按 PRD 落实管理、分析、洞察与快捷操作；区块内常规图表使用 `yida-rechart`，不因包含图表而触发整页看板流程。
3. 页面读取任一表单数据时，必须执行 `use_skill("yida-canvas-data-binding", "为页面接入真实表单数据")`；不得以“页面已经能发布”为由跳过。
4. 页面结构已明确且适合生成器时，从 PRD + `design.md` 派生当前业务自己的 `page-spec.json`。
5. `page-spec.json` 写 `sourceOfTruth`、`prdFile`、`designFile`、`designRefs` 和 `conflictPolicy: "prd-design-win"`。
6. 列表、看板、详情页按目标选择普通表单 `dataBinding.mode=form` 或流程 `dataBinding.mode=process`，提供真实 `appType/formUuid/fieldId` 和字段映射；禁止静态 0 或 mock 数据作为交付值。
7. 页面代码默认消费发布层自动注入的 `window.__OPENYIDA_YIDA_API__` 和 `window.__OPENYIDA_UTILS__`：表单/流程/表单设计 API 走 yida API 桥，`toast/dialog/openPage/router.push/isMobile` 走 utils 桥；`YidaComp` 内不得直接调用 `this.utils.yida.*` 或 `this.utils.*`。
8. 表单、流程、任务、成员等分页查询一般显式写 `pageSize: 50` 或 `pageSize: '50'`，除非用户明确要求其他页大小。
9. **MUST**：含普通表单新增/提交/详情入口的 Canvas 页面，先执行 `openyida sample openyida-page-template form-open-container --output .cache/samples/form-open-container.jsx`，整体合并 `CanvasDrawer` / `FormOpenContainer` / `useYidaFormOpen` 及其 import、辅助函数。必须调用 `openForm` 并渲染 `formOpenContainer`，不能只复制定义或类名；PC 端使用提供的 iframe 抽屉，移动端由模板处理。禁止自绘 fixed 遮罩、替代弹窗或普通链接；详情从真实行解析 `formInstId`，缺失时禁用或提示。应用级办理导航已明确在主内容区嵌入原生页时仍按导航规范处理；搜索筛选和专用表格批量录入不套普通表单提交规则。
10. 页面源码默认不自绘应用级侧边导航、顶部应用导航或同级模块菜单；PRD 的导航顺序交给 Step 8 的平台导航排序处理。PRD 导航类型为自定义导航，或用户显式要求在自定义页面内实现自己的应用级导航、隐藏应用导航或独立全屏应用壳时，执行 `use_skill("yida-nav-shell")`。
11. 没有真实数据时，页面展示空态、表单入口、刷新或登记按钮。
12. 页面源码用 `.canvas.jsx` / `.canvas.tsx`、`YidaComp`、页面生成器或本地快检。
13. 发布前必须删除 `@openyida-page-template-base`、`SAMPLE_ROWS`、`{{APP_TYPE}}` / `{{FORM_UUID}}`、示例数据和占位文案；内部模板名不得出现在页面 UI 或面向用户的 final 中。

## 事实源修正

| 问题类型 | 修改位置 |
| --- | --- |
| 页面目标、业务对象、指标口径、主操作、表单入口、数据来源、空/载/错业务语义不足或错误 | 回写 `prd.md`，再重新派生 `page-spec.json` |
| 主题关系、token、视觉结构、背景、材质、圆角、密度、组件、状态或响应式规则不足或错误 | 回写 `design.md`，再重新派生 `page-spec.json` 或重读 `design.md` 实现 |
| `page-spec.json` 缺少 sourceOfTruth、design 指针、dataBinding，或与 PRD/design.md 不一致 | 丢弃并从最新 PRD + `design.md` 重生成 |
| PRD、design.md 和 spec 都完整，但源码有 className、布局比例、字段映射、响应式、loading/empty/error 或编译错误 | 小范围 patch 源码 |

Plan 模式下，业务方案或视觉方案变化时，由对应技能更新 `build-plan.json` 源事实，再物化并确认变更。素材采集结果按 [素材交接](../../yida-image-assets/SKILL.md#6-交给页面使用) 更新后直接继续，沿用已有方案确认。主题 token 变化时，Plan 重新物化并使用 `outputs.theme`，Fast 按主题/主色更新 `sample yida-app fast-theme`，使用新的 CSS 输出路径；随后重新上传主题。按 [共用主题规则](../../yida-design/references/application-theme-consistency.md) 核对页面引用，不只修改页面中的固定色值。

## 产出

- 本轮修改过的页面源码路径；
- `page-spec.json` 或直接手写实现说明；
- 本地校验结果；
- dataBinding 状态。

## Checklist

- [ ] 独立前台需要管理员入口时，已用 canvas-admin-entry 对接当前应用访问者身份与真实业务工作台；普通/匿名/未知身份隐藏，未复制 CLI 管理员名单或跳转开发后台；
- [ ] 页面实现已读取 PRD 和 `design.md`；
- [ ] 需要图片时只使用 manifest 中已验证的素材；
- [ ] 新建页面或调整视觉前，实际实现者已完整读取 `canvas-style-implementation-guide.md`；检查记录包含文件路径、适用章节和页面落点，工具读取结果未遗漏截断部分；仅改数据逻辑时说明不适用原因；
- [ ] 后台平台导航页面只绘业务内容；独立前台按本轮入口规划实现自己的导航组件并加载 `yida-nav-shell`，不要求用户再次明确“自绘导航”；单步或明确无菜单的入口按原计划；
- [ ] 自定义导航已提取 `canvas-nav-content` 并合并 `CanvasNavigationContent`；业务工作区使用 workspace，实际测量内容撑满剩余空间、iframe 与视口等高；连续展示页使用 document，背景覆盖导航背后、内容留实测安全区、沿用页面滚动；源码和 DOM 存在 `.openyida-nav-layout`、`.openyida-nav-content`，只加类名不算通过；
- [ ] 自定义应用导航默认只切主内容区；原生提交/管理入口嵌入 iframe，整页跳转仅用于已确认保留同一导航壳的目标，不直接离开到无导航的原生页面；
- [ ] 自定义导航页已明确画布、导航与卡片搭配；沉浸首屏与导航共同构图，首屏、第二屏和移动菜单的文字均可读；局部背景未修改平台宿主或全局变量；
- [ ] 已按 [页面与导航连续性](../../yida-design/references/page-continuity.md) 实现锚点、tab、菜单和列表详情往返：壳保持挂载，URL/选中态/内容一致，加载失败不清空整页，快速切换不串数据，返回状态与未保存内容按设计处理；
- [ ] 页面数据优先接真实表单；
- [ ] 经营分析或监控页已加载 `yida-dashboard`；工作台已验证从待办或队列进入实际办理、完成后更新状态；读取表单数据时已加载 `yida-canvas-data-binding`；
- [ ] Canvas 页面消费 `window.__OPENYIDA_YIDA_API__` / `window.__OPENYIDA_UTILS__`，没有直接调用 `this.utils.*`；
- [ ] 含页面内表单打开入口时，已成功执行 `openyida sample openyida-page-template form-open-container --output .cache/samples/form-open-container.jsx` 并记录输出路径；没有此类入口时明确标记不适用；
- [ ] 已整体合并 `CanvasDrawer` / `FormOpenContainer` / `useYidaFormOpen`、import 和辅助函数，各保留一份定义；源码搜索命中 `openyida-form-drawer`，入口实际调用 `openForm` 并渲染 `formOpenContainer`，未自绘 fixed 遮罩 + iframe 外壳；
- [ ] 表单容器搜索命中 `contentMode="iframe"`、`oy-drawer-frame`、`oy-drawer-resize`，保留自适应高度和拖拽调宽；header 保留 `ExternalLink`、`Maximize2` / `Minimize2`、`X` 图标及可访问名称；
- [ ] 详情入口不打开空 `formInstId`，关闭后刷新、移动端打开路径已接入；
- [ ] 页面源码没有 emoji 和裸中文 JSX 表达式；
- [ ] 页面视觉符合 `design.md`，未把示例默认外观当成设计结论；使用示例时已删除标记、示例数据、模板变量和占位文案；
- [ ] Canvas 本地校验不存在未绑定标识符；辅助函数、Ref、状态和局部变量的声明与全部引用同名；非标准运行时能力通过 `window.<name>` / `parentWindow.<name>` 显式访问并先检查属性是否存在；
- [ ] 白色或近白背景上的白卡已有主题细边框或清晰投影；浅灰、浅彩背景上的白卡默认无边框并有足够底色对比；方案在 `design.md` 中明确，未给表单 iframe 外层加卡片；
- [ ] 本地校验通过，或已有明确错误和修复动作；若禁止 `page-source`，修复动作只作为建议，未实际改写源码。

上述搜索用于检查必要标记，不证明接入或交互正确。可执行 `rg -n 'openyida-form-drawer|CanvasDrawer|FormOpenContainer|useYidaFormOpen|openForm|formOpenContainer|oy-drawer-frame|oy-drawer-resize|contentMode|ExternalLink|Maximize2|Minimize2' <页面源码>` 辅助核对；注释、未使用的定义或仅类名命中不能勾选通过。发布后的 DOM 与按钮行为由 Step 8 验证。

## 下一步

→ [Step 8：发布页面并排序导航](step-8-publish-navigation.md)

不同页面的源码和本地检查按 [并行执行](parallel-work.md) 分配独立文件与输出目录，共享导航与组件由主流程维护。
