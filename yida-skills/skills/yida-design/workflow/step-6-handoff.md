# 写入与校验 design.md

显式要求或已有设计文档的任务维护 `prd/<项目名>/design.md`，Plan 更新计划事实后由 CLI 派生；单页改造只补当前页面并保留已有业务契约。完整应用的业务与基础视觉可并行，页面事实齐备后再补逐页应用，不覆盖 `yida-prd` 的业务文档。

## 写入

已有设计文件只修改相关内容。Plan 按 [局部调整](../../yida-app/workflow/plan/step-4-deliver.md#4-处理调整) 更新；局部修改保留未改的章节和 token。下面的结构用于首版编写与完整性核对，不要求每次重写五章。

1. 读取 [唯一输出契约](output-design.md)，按 frontmatter、H1、五章正文组织项目文件。
2. 保留选中主题的基础语言和完整变量，按 [整体主题规则](../references/application-theme-consistency.md#导航与应用框架) 合入导航、应用框架、表单、记录详情和自定义页面设计，清除模板身份和编写说明。
3. frontmatter 仅维护机器数据与 anchor 索引，完整规则只写在正文一次。每个实际自定义页覆盖输出契约的八项要点，场景和页面标识与共享需求/计划一致。
4. 检查 [页面质量门禁](../references/page-quality-gates.md)，确认数据、动作、导航、权限与业务事实一致；主题、状态、素材和响应式均可实现。

## 校验

设计文档按 [短输入生成](../references/fast-design-spec.md) 时 CLI 已完成单文件检查，不再重复执行；必要时手写的文档完成后执行 `openyida check-design prd/<项目名>/design.md --json`。PRD 就绪时由 `yida-app` 添加 `--prd prd/<项目名>/prd.md` 完成一次关联检查；业务仍并行生成时继续独立工作。Plan 由物化流程调用同一校验，失败则修正源事实后重新生成。

完成条件：文件非空、公共校验通过、每个真实页面与 PRD 引用均能定位到正文、页面设计具体且无重复规则副本。设计步骤不写页面源码或编造真实资源 ID。

跨文档检查会核对 PRD 的 `designFile` 是否指向当前设计文件。默认从项目工作目录执行；从其他目录检查时用 `--base-dir <项目根目录>` 解析 PRD 中的相对引用，命令输入文件的路径仍相对当前工作目录。导出包按同一规则检查，不能忽略路径不一致错误。

主题 CSS 生成与上传沿用 [输出契约](output-design.md#应用主题-css-的职责)。CLI 会检查括号、字符串及注释闭合，报错时先修复源文件；`check-design` 通过不代表 CSS 已校验或页面视觉已验收。

主题 CSS 交付前必须完成实例化：模板中的 `{{PRIMARY_COLOR}}` 和 `<生成实际色值：…>` 不可上传，不能只替换主色。完成 design.md 后执行 `openyida sample yida-design app-theme --design-file <design.md> --output <app-theme.css>`；遇到 `THEME_CSS_UNRESOLVED_TOKEN` 按返回的 token 修复设计源并重新生成。


应用级主题上传仅在运行态确认主题能力生效时自动执行。旧主题或能力未知时，先按 [旧主题注入与停用规则](../references/application-style-library.md#旧主题应用的样式作用域与确认) 设计页面局部样式；应用层注入必须取得目标应用的明确用户确认，不得自动追加确认参数。用户要求去掉应用中的 appCustomTheme 时使用 `update-app --disable-custom-theme`，保留资源配置和品牌色并回读核验布尔值 false。
