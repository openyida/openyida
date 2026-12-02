# 应用各页面共用主题

平台默认圆角为 `--corner-1: 4px`，第 2–6 档按基础值倍增；页面、卡片、抽屉默认用 `--corner-5`，移动卡片用 `--corner-4`。已配置的主题圆角优先；全局调整改基础值，局部调整改语义变量。

Fast 直接生成主题 CSS，Plan 通过物化生成，已有设计文档使用配对模板。导航、框架、门户、自定义页、原生表单、详情、数据管理、报表和浮层共用基础色盘、字体与组件风格；各页负责业务布局与局部装饰。必须核实实际消费，上传成功不能证明全应用一致。

已选主色必须与最终 `--color-brand1-6` 一致。Plan 冲突返回 `DESIGN_PLAN_THEME_COLOR_MISMATCH`；已有文档核对 `themeProfile.themeColor`。换品牌时成组调整颜色角色和前景，不能右侧红色而导航仍是默认蓝色。`publish` 不会把页面常量转换成应用主题，`create-app` 也不代表主题配置完成。

已有应用整体美化按 [全应用覆盖与一致性](../sub_skill/ui-improve/references/application-coverage.md) 建立页面、抽屉和浮层清单，确认方案后实施。抽屉外壳与内部页面分别检查，报表保留指标语义，门户保留入口；未适配或未验区域应说明。

## 旧主题新增页的页面范围

先按 [单页风格范围](../sub_skill/page-design/SKILL.md#旧主题应用新增页面的风格范围) 确认选择。仅本页独立设计时使用局部样式，保留其他页面与导航，不同步应用主题。

## 整套主题是设计单位

模板 `design.md` 和配对 CSS 共同定义导航、框架、自定义页、表单与详情。`appearance.navigation`、`appearance.native-form`、`custom-page` 只是组织分组，不是可独立选择的风格包。目录不提供 `nav-xxx` 或独立导航风格 ID；原有 `--pod-nav-*`、`.nav-light` / `.nav-dark`、`--nav-theme` 是平台接入契约。Plan 的 `navigationStyle` 只记录布局和明暗。

先读完整模板，再确定项目差异。主色、辅助色、中性、材质与状态色可不同；统一指搭配和表达协调，不要求全部从主色派生。换色时成组设计背景、前景、三态和边界，不按相同色值全局替换或旋转全部色相。业务决定层级、密度与交互；视觉决定写入现有设计源，只有显式 `var(--token)` 才表示继承。

## 导航与应用框架

按 [导航决策](navigation-decision.md) 确定菜单、顺序、默认页及顶/侧/L 型布局，再筛选目录 `supportedNavigationLayouts` 兼容的主题。`navigationType` / `layoutDirection` 管布局，`navTheme` 管明暗，token 管颜色、边界、形状、文字与间距。导航与框架共同交代身份、当前位置和内容层次。

| 对象 | 必须确定 |
| --- | --- |
| 表面 | 导航、应用外衬、内容画布、卡片和表单的背景及交界边框、阴影 |
| 状态 | 默认、悬停、选中的文字、图标、背景和标记，另验焦点、禁用与展开 |
| 形状 | 圆角、边框、选中标记、分组线，与表单、详情及内容容器协调 |
| 密度 | 字体、字号、字重、行高、项高、内距与分组间距 |
| 交互 | 占位/叠加、滚动、折叠、窄屏菜单，遵守 [连续性规则](page-continuity.md) |

命名模板在 `tokens.application-global.appearance.navigation` 声明相对平台绑定的必要差异及 `navTheme`。搜索文字/背景/焦点、页头、Logo、分组等已有继承时不要复制全量变量；深导航配浅内容时保留匹配弹层底色与前景的例外。`free-creative` 同样只覆盖设计差异，不强制六个导航色或按 token 数量验收。未声明项继承平台；删除未手改的生成覆盖可恢复绑定，手写定制保留。

自由创意与历史公共骨架只有一套颜色：CLI 合并 `:root`、`.pod-premium.is-light`、`.pod-premium.is-dark` 和导航模式选择器，每个 token 只声明一次。更新旧 CSS 时合并全局和当前模式，保留其他选择器及条件样式；`navTheme` 不自动派生另一套配色。深导航配浅内容靠不同角色表达；运行时整套明暗切换须另行设计。命名模板保留配对 CSS 作用域和默认取值，按 [模板来源约束](application-style-library.md#模板来源与重复生成) 核对，不自动合并模式。

只有实际消费的 token 才改变外观。平台导航沿现有消费关系；自定义导航读取同套 token 并自行实现交互，见 `yida-nav-shell`。显隐、权限和页面范围沿用 PRD。

侧栏和 L 型展开层级线使用 `--pod-nav-sub-divider-color`，专属线色不得因平台有默认值而删除。菜单形状用 `--pod-nav-menu-item-radius`；普通、hover、选中边框依次用 `--pod-nav-menu-item-border`、`--pod-nav-menu-item-hover-border`、`--pod-nav-menu-item-selected-border`；选中阴影用 `--pod-nav-menu-item-selected-shadow`。边框填写完整 CSS 值（如 `none`、`1px solid #AAB7AE`），三态宽度一致。消费覆盖侧栏、L 型与顶栏，分别验收。

Fast 将覆盖写入 `fast-theme --tokens-file`；已有文档放正文及 frontmatter；Plan 放 `visualStyle.tokens`。随同一主题生成、上传和校验。

### 导航形状与密度的案例经验

以下只用于自由创意或尚未确定外观的项目，不能据此删去命名模板的边框、阴影和容器设计。

普通入口优先透明、无独立框和投影，hover 轻反馈，选中靠适量底色和字重定位；分组用留白、标题和缩进。不要把输入框、卡片和主按钮装饰复制给每个菜单。确需位置标记可用单侧细内线，避免粗框、外阴影和胶囊叠加。圆角、项高和间距按实际需求覆盖。

波普印刷可用方角淡纸底，北欧云白可用圆角与宽松密度，票据可用纸色棕墨，终端可用方角紧凑密度；这些是候选，不覆盖既定模板。自由创意和历史骨架仅为显式边框/选中阴影生成规则，省略不覆盖平台高度与间距，删除声明移除对应规则；显式 `none` 与省略不同，单独阴影不启用边框适配。

改动写回原设计源。先验访问态数据管理，再验自定义页、提交与详情：至少三个入口，加长标题、分组、折叠和窄容器，检查三态、键盘焦点、层级线与文字跳动。业务导航在访问态验收，`/admin` 是开发后台。

### 主题模板必须先实例化

PC 品牌色阶必须有 `--color-brand1-1/2/3/5/6/9/10` 七档，主色为第 6 档，没有第 4/7/8 档契约。它们必须在无条件顶层 `:root` 完整声明，局部或媒体查询不能替代。设计文档校验七档设计源，最终 CSS 校验跨端契约。

CLI 按声明顺序与 `!important` 提取最终主色。缺档为 `THEME_BRAND_SCALE_INCOMPLETE`；空值、无效颜色、缺引用或循环为 `THEME_BRAND_SCALE_INVALID`，details 指明 token。优先输出 HEX、rgb(a)、hsl(a)；辅助档支持 HEX alpha、根级 var 和矩形空间 color-mix；未支持的表达式先求实际色值。第 6 档须满足应用 themeColor 的直接颜色格式。

模板的 `{{PRIMARY_COLOR}}` 和 `<生成实际色值：…>` 不能上传；无效变量值会使消费属性失效，`var()` fallback 不能补救。显式配方 `<生成实际色值：在 --底色变量 上选择黑白对比度更高的文字色>` 根据不透明实际背景生成 HEX，只影响该模板的派生文字，不改项目显式覆盖。图片、渐变和未解析表面仍需页面核验。

先补完整设计源颜色，再执行 `openyida sample yida-design app-theme --design-file <design.md> --output <app-theme.css>`，最后 `update-app --theme-file`。生成及上传前均拒绝残留模板值（`THEME_CSS_UNRESOLVED_TOKEN`，带具体 token）。已上传错误资源须重新生成、绑定、在线核验，本地修改不会更新旧应用。

## 配色成对检查

先定画布、内容和导航表面，再配正文、辅助文字、操作与状态。大面积底色克制，强色用于重点；辅助文字不能借用禁用/水印色。导航三态前景随背景配套；搜索、L 型区域和浮层保持实际表面关系，深导航与浅内容的文字角色不能互换。链接与实心按钮分别设计；Canvas Provider 按对比选择前景并保留品牌填充，不能把 `--color-white` 当白字。

`check-design`、Plan 物化和完整 design.md 生成检查 26 组文字角色，包括页面、卡片、表格、输入、表单、详情、导航及搜索三态。解析引用并合成透明背景，正文至少 4.5:1；不把边框、装饰和禁用色当正文。已知不达标返回 `DESIGN_THEME_CONTRAST_LOW`，issues 含角色、token、ratio、minimum；回到设计源成对修正，不关闭校验或批量改色。

`paletteContrast.checks` 是可计算结果，`unresolved` 是不支持的表达式或缺少底层表面，不能当通过。图片、渐变、额外 opacity、局部 CSS 和浮层挂载需浏览器核验；静态通过也不代表视觉协调。维护模板运行 `npm run check:themes`，替换近黑、纯白、明黄、蓝、紫、青绿及示例主色回归。

## 平台基础变量是应用主题基础框架

保留平台变量名称、用途及必要桥接，为原生导航、表单、详情、表格和浮层提供主题；项目可扩展字体、材质、尺寸、动效和状态。只有跨页共享或随主题变化的值才需 token，不要求把每个 CSS 常量变量化，也不重复命名已有语义。

`--color-fill1-6` 由原生图标、弱操作和末尾按钮消费，应是可读弱前景；暗色内容可跟随 `--color-text1-3`，不依赖固定 fallback。

`application-global` 与 `custom-page` 都写入应用 `:root`，不是隔离作用域；扩展变量可跨组引用，但必须声明且无环。页面选择器内的局部变量不能充当全应用依赖；沿用现有分组，不另建文件或交接字段。

## 先把风格落到变量

“杂志风、暖纸、橙红”等文字不会自动变成 CSS；主色公式也不代表画布、字体和辅助色完成。设计者把实际差异补进原设计源，不留给各页临时配色。

| 决定 | 位置 |
| --- | --- |
| 主色 | Plan 的 `forUser.colorStrategy.primaryColor`；Fast 的品牌 token |
| 背景、文字、填充、边界、字体和圆角 | 现有平台语义 token |
| 导航与框架 | 必要覆盖及平台继承，见 [导航与应用框架](#导航与应用框架) |
| 原生表单和详情 | [原生表单变量、详情只读态与背景分层](native-form-styles.md) |
| 无平台语义的共享设计值 | 项目扩展 token，消费者显式引用 |
| 单页构图、分栏与纹理 | 页面代码，共享参数引用 token |

墨黑主色配奶油画布、暖白面板、橙红装饰的示例：Plan 放入 `visualStyle.tokens`，Fast 放入主题输入的 `tokens`；导航仍按整套设计配置。

```json
{
  "--magazine-surface-paper": "#F6F1E8",
  "--pod-app-root-bg-color": "var(--magazine-surface-paper)",
  "--pod-page-bg-color": "var(--magazine-surface-paper)",
  "--pod-card-bg-color": "#FFFCF6",
  "--color-text1-4": "#1B1B1B",
  "--color-fill1-1": "#FFFCF6",
  "--color-fill1-2": "#EFE7DA",
  "--color-line1-1": "#E5DCCD",
  "--oyd-editorial-accent": "#C1451D",
  "--oyd-editorial-heading-font": "Georgia, 'Songti SC', serif",
  "--magazine-cover-image": "linear-gradient(135deg, var(--magazine-surface-paper), #EFE7DA)",
  "--magazine-content-max-width": "1200px",
  "--magazine-panel-shadow": "0 6px 24px rgb(27 27 27 / 8%)",
  "--magazine-motion-duration": "180ms"
}
```

保留 `--color-white`、表格表面和移动品牌桥接；不能用品牌色阶代替页面底色。装饰不自动成为成功/错误或操作色，改用途须明确角色、状态与前景。

## 指标卡与按钮配色

结合画布、图片、导航的明暗、冷暖、饱和度和面积选择配色。品牌、邻近、对比及中性色都可用；不把所有对象染主色，也不默认近黑。保留用户确认的暗色、黑白或参考方向。

| 对象 | 配色 |
| --- | --- |
| 普通指标 | 卡片底与正文色，辅助说明弱化，同组一致，不按序号轮换彩底 |
| 重点指标 | 协调浅彩底或强调数字、图标、短色带；实色面板须配前景，不抢主操作 |
| 主按钮 | 易定位、可读且与整页协调，每组一个主要动作，不必同导航选中态 |
| 次按钮、工具 | 中性底、文字与边框，刷新/筛选/详情不自动成为主按钮；形状不决定颜色 |
| 状态、危险动作 | 使用对应语义色及文字，普通总数不自动算成功，待办不自动算警告 |

每种表面配套背景、文字、图标、边界；按钮补 hover、pressed、focus、disabled。文字至少 4.5:1，信息图标和必要边界至少 3:1；亮品牌不一定能用白字，不能只换底色或让图标与底盒同色。

配色理由写入现有组件规则和页面 `surface`、`primaryAction`，优先复用语义变量，缺失才补，不新增必填字段。跨页同角色一致，特殊背景成组定义；模板固定配色服从项目决定。旧主题缺变量时应适配角色，不能用黑色 fallback 掩盖。

## 分组标题与分割线

同应用普通与流程表单默认同一种分割线，按场景、密度、标题和移动使用从 [23 个可见样式](../../yida-create-form-page/references/form-field-properties.md#divider) 选择 `Divider.dividerType`。简线/圆点利于扫描，带条浅底利于分组，居中标签可用于专题；不是行业固定映射。

在现有 `design.md` 记录默认类型和理由，新建、并行、重试及增改复用；缺记录先查同应用设计与已有表单，再按任务选择。用户明确有效类型优先，例外记范围；局部修改保留未涉及样式，不擅自批量改写。

Fast 与 Plan 共享此决定。原生表单排除 `none`，无需分组可省略 Divider；Canvas 标题按层级设计，不假定能直接用平台组件。表格网格、卡片边框与章节线分别处理。

字体、间距、对齐和配色全应用协调。平台主题模式使用品牌主色、随内容明暗变化的品牌弱底及正文色；`dark-bar` 是实底条而非固定黑色。强色、长标题、窄屏检查可读性；复合标签分别验外条、标题表面和文字，见 [复合分割线](native-form-styles.md#内嵌标题与复合分割线)。

## 页面只引用设计值

普通 DOM 直接用 CSS 变量，无需强加 antd 或 Provider。局部别名引用主题：

```css
.editorial-shell {
  --ink: var(--color-text1-4, #1B1B1B);
  --canvas: var(--pod-page-bg-color, #F6F1E8);
  color: var(--ink);
  background-color: var(--canvas);
}
.editorial-panel { background-color: var(--pod-card-bg-color, #FFFCF6); box-shadow: var(--magazine-panel-shadow); }
.editorial-heading { font-family: var(--oyd-editorial-heading-font, Georgia, serif); }
.editorial-content { max-width: var(--magazine-content-max-width); margin-inline: auto; }
.editorial-cover { background-image: var(--magazine-cover-image); }
.editorial-action { transition: background-color var(--magazine-motion-duration) ease; }
@media (prefers-reduced-motion: reduce) { .editorial-action { transition: none; } }
```

fallback 只是未加载时兜底，不能证明主题生效。页面根不要固定基础色盘或重声明平台 token；插画、照片和局部装饰可保留独立颜色。antd 按 Canvas 技能使用 `CanvasThemeProvider` 读取根容器计算样式；它不替换硬编码 CSS，也不证明所有组件参数已适配。

全局决定缺变量时先补设计源：Plan 改 `visualStyle.tokens` 再物化，Fast 按 [独立主题流程](../../yida-app/workflow/fast-build.md#2-同时准备主题与独立页面)重生成，已有文档用带 `--design-file` 的 sample。上传生成的同一文件，不只改产物或复制色盘到各页。

## 验证主题是否真正一致

Plan 将 `applicationTheme` 写入 PRD，Fast 把回执同字段记入 build-manifest。`check-prd-completeness` 核对 colour=custom、主色、自定义 CSS 启用/URL、导航明暗；不符 fail，未知 needs_review，保留 `runtimeVerified=false`。历史 PRD 缺字段不算通过。

1. 对照设计与生成 token：导航、框架、主色、表面、文字、字体及强调一致，页面消费同角色。文件名不影响契约，以实际输出路径为准。
2. 按 [主题上传与绑定](../../../references/execution-rules.md#主题上传与绑定) 核对上传哈希、目标应用、资源和回读；复用须记录。
3. 按 [本地浏览器验收](../../../references/execution-rules.md#本地浏览器验收) 检查导航三态、框架、列表/表单/详情、自定义页、抽屉的资源与计算样式，iframe 单独查。变量缺失查加载/作用域，变量正确查硬编码/覆盖；能力不足标待验。
4. 原生页只共享组件实际支持的配色、字体、圆角，特色布局由页面实现；按 [完成总结](../../../references/user-facing-summary.md) 交付已验效果和缺口。

仅运行态确认应用主题能力生效时才自动上传；旧主题或能力未知按 [旧主题注入与停用规则](application-style-library.md#旧主题应用的样式作用域与确认) 使用局部样式。应用层注入需目标应用的明确确认，不自动追加确认参数。停用 appCustomTheme 用 `update-app --disable-custom-theme`，保留资源配置和品牌色，回读布尔 false。

## 跨端品牌主色

以 `--color-brand1-6` 为源，移动主色为 `--color-brand-3: var(--color-brand1-6)`。CLI 生成 `--color-brand-1/2/3/4` 四档桥接，最终 CSS 顶层 `:root` 必须完整提供；生成和上传同时验证 PC 七档、移动四档及无效引用/循环，design.md 不必重复自动桥接。保留局部配色。
