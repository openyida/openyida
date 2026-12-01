# 应用主题模板维护

本文用于 OpenYida 源码维护。业务应用通过 `sample` 或 `fast-theme` 生成项目主题，不运行仓库构建脚本。

## 模板、构建与配色审查

每个主题目录的 `design.md` 与 `app_theme.css` 配对维护：设计文档记录 token 与视觉约束，配对 CSS 保留实际选择器规则。导航、应用框架、自定义页面、表单和详情的颜色、边框、hover、圆角、阴影、字体与密度在同一文件中定义。`form-layout.json` 维护表单结构，`app_theme.css` 的既有专属选择器是维护来源；也可在同目录 `theme-rules.css` 独立维护新增规则，构建时合入独立样式块；不另建导航配色库或应用风格配置覆盖它们。修改设计后运行 `node scripts/build-application-styles.js`，脚本保留现有配对 CSS 原文，不因设计 token 与 CSS 不同就覆盖声明；仅缺少配对 CSS 的新模板使用公共骨架。脚本不改写设计正文、Token、表单结构或索引。`npm run check:themes`（即 `node scripts/build-application-styles.js --check`）检查索引内配对 CSS 的同步及静态配色问题，已接入 `check:quick` 和 CI。仓库维护基线记录已确认模板的源码摘要和已知审计结果；原样模板的已知风险继续报告，新增风险、对比度恶化或风险模板源码变化仍阻断，不能自动更新基线消除失败。`node scripts/build-application-styles.js --check --strict-palette` 不使用基线，完整报告并阻断所有配色风险及未解析底面。基线仅用于仓库维护，不放宽项目设计或生成时的配色校验，也不代表浏览器验收通过。新增或恢复模板时添加三文件目录和索引项；未登记模板可保留在目录中，但不参与选型、导出、Plan 生成和默认 CSS 同步检查。已有 Plan 若引用已移出索引的主题，需要恢复该索引记录后才能继续物化；已生成的项目设计和 CSS 可继续使用。随后运行模板、Plan/Fast、原生布局测试及 `check:skills`。该脚本仅用于仓库维护，应用搭建使用上述 CLI。

## 项目生成与模板来源

项目调整时，把取值写回现有设计源。Fast 更新主题输入，已有设计文档维护 `design.md`，Plan 修改 `visualStyle.tokens`，然后按各自流程重新生成；模板维护保留 `design.md`、JSON 与 CSS 原文；检查脚本不根据设计默认值重写已有配对 CSS。模板变更另行确认范围，项目实例化不反写模板。边框、hover、圆角、阴影的能力仍保留，按组件角色决定是否使用。

## 关闭主题换肤的实现契约

用户要求“去掉应用中的 appCustomTheme / customThemeStyle / 应用级自定义 CSS”时，按宜搭界面关闭“启用主题换肤”的方式执行 `openyida update-app <appType> --disable-custom-theme`。先读取最新基础设置，解析原 customThemeStyle，保留 cssUrl、cssFileName 和其他资源字段，将 enabled 与 iframePropagation 改为布尔值 false，再 JSON.stringify 后以字符串提交到该应用的 query/app/updateApp.json；沿用登录态与 CSRF，其他基础设置取最新回读并保持原值。不能清空 URL，不能传空字符串、null、空对象/数组或只传 {"enabled":false}；原配置缺失或无法解析时停止写入并说明原因。该参数不与其他更新字段同传，不删除 CDN 文件，也不修改页面源码。
