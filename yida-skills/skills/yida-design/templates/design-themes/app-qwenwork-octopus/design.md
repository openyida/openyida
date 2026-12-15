---
schemaVersion: "1.0"
name: "{{PROJECT_NAME}}"
description: "奶油白画布、薄荷绿圆润表面、轻柔底影与章鱼仔场景插画。图文双列与舒展表单结合，趣味集中在欢迎区、活动封面和空状态。适合创意活动、培训与员工服务。"
themeId: "app-qwenwork-octopus"
tokens:
  application-global:
    appearance:
      surfaces:
        "--pod-app-root-bg-color": "#F7F5EB"
        "--pod-app-root-bg-image": "none"
        "--pod-page-bg-color": "#F7F5EB"
        "--pod-card-bg-color": "#FFFEF8"
        "--pod-table-cell-color": "var(--pod-card-bg-color)"
      navigation:
        "--pod-nav-sub-divider-color": "#CFDCC7"
        "--pod-shell-theme-bg-color": "#EAF1E3"
        "--pod-nav-item-text-color": "#35503C"
        "--pod-nav-item-text-hover-color": "#35503C"
        "--pod-nav-item-text-selected-color": "#173F29"
        "--pod-nav-menu-bg-hover-color": "#E1F0DD"
        "--pod-nav-menu-bg-selected-color": "#C8E6CE"
        "--pod-nav-menu-item-height": "40px"
        "--pod-nav-menu-item-radius": "12px"
        "--pod-nav-menu-item-selected-font-weight": "600"
        "--pod-nav-menu-gap": "6px"
        "--pod-nav-popup-bg-color": "#EAF1E3"
      native-form:
        "--form-element-medium-corner": "20px"
        "--form-element-medium-height": "44px"
        "--form-element-medium-font-size": "14px"
        "--input-bg-color": "#FFFEF8"
        "--input-border-width": "1px"
        "--input-border-color": "#CFDCC7"
        "--input-hover-border-color": "#246B42"
        "--input-focus-border-color": "#246B42"
        "--input-hover-bg-color": "#FFFEF8"
        "--input-focus-bg-color": "#FFFEF8"
        "--pod-form-label-color": "#233C2D"
        "--form-top-label-margin-b": "8px"
        "--yida-divider-secondary-color": "var(--color-brand1-2)"
        "--yida-form-content-bgcolor": "#FFFEF8"
        "--pod-page-content-max-width": "1120px"
        "--pod-page-border-radius": "20px"
        "--pod-page-footer-bg-color": "#FFFEF8"
        "--pod-page-footer-border-radius": "20px"
        "--pod-sticky-footer-box-shadow": "none"
        "--pod-formView-stickyFooter-bg-color": "#F7F5EB"
        "--pod-formView-stickyFooter-box-shadow": "none"
        "--pod-formView-stickyFooter-border": "none"
        "--pod-formView-stickyFooter-border-top": "1px solid #CFDCC7"
        "--pod-formView-stickyFooter-height": "56px"
        "--pod-formView-stickyFooter-bottom": "8px"
        "--pod-field-preview-min-height": "32px"
        "--pod-field-preview-padding": "8px 12px"
        "--pod-field-preview-gap": "4px"
        "--pod-field-preview-bg-color": "#E1F0DD"
        "--pod-field-preview-border-radius": "20px"
        "--pod-field-preview-indicator-color": "var(--color-fill1-3)"
        "--pod-field-preview-shadow": "none"
        "--pod-field-preview-text-color": "#233C2D"
        "--pod-field-preview-line-height": "20px"
    colors:
      "--color-white": "var(--pod-card-bg-color)"
      "--color-brand1-1": "#246B42"
      "--color-brand1-2": "#E1F0DD"
      "--color-brand1-3": "#F7F5EB"
      "--color-brand1-5": "#246B42"
      "--color-brand1-6": "#246B42"
      "--color-brand1-9": "#124B2E"
      "--color-brand1-10": "#70D894"
      "--color-line1-1": "#CFDCC7"
      "--color-line1-2": "#CFDCC7"
      "--color-fill1-1": "#E1F0DD"
      "--color-fill1-2": "#E1F0DD"
      "--color-fill1-3": "#CFDCC7"
      "--color-fill1-5": "#FFFEF8"
      "--color-fill1-6": "var(--color-text1-3)" # 弱图标与辅助操作 glyph 前景色
      "--color-fill1-10": "#262626"
      "--color-text1-5": "#FFFFFF"
      "--color-text1-4": "#233C2D"
      "--color-text1-10": "#233C2D"
      "--color-text1-3": "#566652"
      "--color-text1-2": "#566652"
      "--color-text1-1": "#C6D0C8"
    typography:
      "--font-family-base": "Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
      "--font-size-subhead": "18px"
      "--font-weight-subhead": "500"
      "--font-lineheight-subhead": "1.3"
      "--font-size-body-2": "16px"
      "--font-weight-body-2": "500"
      "--font-lineheight-body-2": "1.45"
      "--font-size-body-1": "14px"
      "--font-weight-body-1": "400"
      "--font-lineheight-body-1": "1.5"
      "--font-size-table": "13px"
      "--font-weight-table": "400"
      "--font-lineheight-table": "1.45"
      "--font-size-caption": "12px"
      "--font-weight-caption": "400"
      "--font-lineheight-caption": "1.4"
    spacing:
      "--s-1": "4px"
      "--s-2": "8px"
      "--s-3": "12px"
      "--s-4": "16px"
      "--s-5": "20px"
      "--s-6": "24px"
      "--s-7": "28px"
      "--s-8": "32px"
      "--s-9": "36px"
      "--s-10": "40px"
    rounded:
      "--corner-zero": "0px"
      "--corner-1": "20px"
      "--corner-2": "20px"
      "--corner-3": "20px"
      "--corner-4": "20px"
      "--corner-5": "20px"
      "--corner-circle": "50%"
      "--corner-semicircle": "500px"
    shadow:
      "--shadow-1": "0px 2px 4px 0px rgba(0, 0, 0, 0.12)"
      "--shadow-2": "0px 4px 20px -1px rgba(0, 0, 0, 0.16)"
      "--shadow-3": "0px 10px 28px -2px rgba(0, 0, 0, 0.24)"
  custom-page:
    "--oyd-page-bg": "var(--pod-page-bg-color)"
    "--oyd-surface": "var(--pod-card-bg-color)"
    "--oyd-canvas-image": "var(--pod-app-root-bg-image)"
    "--oyd-ink": "var(--color-text1-4)"
    "--oyd-border": "var(--color-line1-1)"
    "--oyd-accent": "var(--color-brand1-6)"
    "--oyd-radius": "20px"
    "--oyd-content-width": "1280px"
    "--oyd-content-padding": "28px"
    "--oyd-field-gap": "28px"
    "--oyd-section-gap": "28px"
    "--oyd-heading-font": "Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    "--oyd-heading-size": "40px"
    "--oyd-rule-style": "solid"
    "--oyd-layout-columns": "minmax(0, 1fr) minmax(0, 1fr)"
    "--oyd-surface-shadow": "0 8px 24px rgba(36,107,66,0.06)"
    project-overrides:
      "--oyd-action-bg": "#246B42"
      "--oyd-action-ink": "#FFFFFF"
      "--oyd-action-radius": "20px"
      "--oyd-feature-bg": "#E1F0DD"
      "--oyd-feature-ink": "#233C2D"
      "--oyd-qwenwork-signal": "#70D894"
      "--oyd-qwenwork-deep": "#246B42"
      "--oyd-qwenwork-soft": "#E1F0DD"
      "--oyd-qwenwork-wash": "#F7F5EB"
applicationStyle:
  recipe: "application-style-v1"
  mode: "template"
themeProfile:
  name: "千问办公 · 章鱼仔灵感"
  themeColor: "#246B42"
  themeColorSource: "theme-default"
  contentTone: "light"
  navTheme: "light"
iconSystem:
  library: "lucide-react"
  mappings:
    customer: "UsersRound"
    organization: "Building2"
    application: "BriefcaseBusiness"
    product: "Boxes"
    riskLevel: "Gauge"
    compliance: "ShieldCheck"
    riskException: "ShieldAlert"
    amount: "CircleDollarSign"
    analytics: "BarChart3"
    schedule: "CalendarClock"
    refresh: "RefreshCw"
    empty: "Inbox"
  colorPairs:
    - name: "default"
      foreground: "var(--color-text1-3)"
      background: "var(--color-fill1-1)"
    - name: "brand"
      foreground: "var(--oyd-qwenwork-deep)"
      background: "var(--oyd-qwenwork-soft)"
---
# {{PROJECT_NAME}} design.md

## 1. 风格摘要

**千问办公 · 章鱼仔灵感**

奶油白画布、薄荷绿圆润表面、轻柔底影与章鱼仔场景插画。图文双列与舒展表单结合，趣味集中在欢迎区、活动封面和空状态。适合创意活动、培训与员工服务。

参考 [千问办公](https://qwenwork.cn/) 的视觉语言；业务文案、字段和图表按当前需求设计。默认主色 #246B42，亮绿 #70D894 为独立点缀，不映射为成功、错误或风险状态。没有明确品牌换色要求时沿用默认配色。

## 2. 页面视觉系统

### 2.1 表面、区块与层次

首页以6:6图文双列组织活动说明与章鱼仔场景图，内容卡20px圆角，留出自然留白；实际业务列表使用连续行。插画按需出现，不占据编辑表单和密集表格。

画布消费 --oyd-page-bg，内容面消费 --oyd-surface，正文消费 --oyd-ink，边界消费 --oyd-border。--oyd-qwenwork-signal 仅用于装饰强调；内容、输入框、表格和浮层保持可读的实色表面。背景网格需要 background-size: 32px 32px，页面可引用 --oyd-canvas-image。

### 2.2 应用导航

当前模板使用 contentTone: light、navTheme: light。

导航采用 light，内容为 light，导航底色 #EAF1E3；普通文字 #35503C，选中底 #C8E6CE 与文字 #173F29 配套。真实页面菜单沿用平台导航，菜单图标跟随文字状态。只通过主题 Token 表达状态，不为单项菜单加厚描边或大投影；折叠菜单和弹出菜单沿用同源颜色。横向与侧边导航均保留选中、悬停、搜索、键盘焦点及长名称空间。

### 2.3 页面标题与操作

章鱼仔保留绿色圆头、大白眼、深色瞳孔、微笑与触手轮廓。优先使用用户提供或官方原图；新装饰按角色参考图生成或选择透明兜底素材，保持比例与来源标识。禁止裁掉触手、拉伸、加滤镜改色或用通用章鱼emoji替代。仅装饰图片使用空alt，承担信息的图片有准确描述；无可用素材时收起装饰并继续正文布局。

标题使用 --oyd-heading-font 与 --oyd-heading-size。首页可使用 40–64px 标题；业务表单保持18–24px章节标题，正文14px起，不因首页视觉放大所有字段。主操作与真实任务相邻，次操作退到线框或文字层级。

### 2.4 布局和移动端

内容最大宽度 --oyd-content-width；桌面采用 6:6 主次列，布局以实际容器宽度为准。所有网格列使用 minmax(0, …)，子项 min-width: 0；容器小于960px改为单列，小于650px内距16px，按钮可换行。长文本、子表和附件独占整行；不使用固定高度裁切业务内容。

### 2.5 自定义页面设计

逐页记录页面任务、首屏焦点、布局、表面与组件、主操作、状态、响应式和验收。列表、表格、图表、详情抽屉和表单入口按真实业务出现。YidaCodeCanvas 页面复用主题变量，不重新定义另一套品牌色。

## 3. 基础组件表达

### 自定义页面组件与交互

页面标题、筛选、主操作、状态摘要、列表、表格、图表、详情抽屉和表单入口按真实任务组合。标题与操作保持清楚的主次和对齐；列表、表格与图表使用稳定容器高度或自然增长规则；详情抽屉保留上下文并提供明确返回路径。默认、hover、active、focus、loading、empty、error、disabled 和 selected 状态使用同一套表面、边界、文字与状态语义。

`YidaCodeCanvas` 页面在 `YidaComp` 内消费 --oyd-page-bg、--oyd-surface、--oyd-ink、--oyd-border、--oyd-accent、--oyd-radius、--oyd-content-width、--oyd-content-padding、--oyd-section-gap 和其他已声明 token。页面局部 CSS 只负责当前组件的布局和特色表达；应用全局样式统一作用于应用框架、表单、详情页和自定义页面等。

### 表单、表格与记录集合

单行控件 44px、圆角 20px，边框 1px；字段 labelAlign=top（标签在字段上方）。多行文本、附件、日期范围、子表按自身布局。详情页沿用相同章节顺序与表面；只读字段的数据框使用 --pod-field-preview-bg-color、--pod-field-preview-border-radius、--pod-field-preview-shadow、--pod-field-preview-indicator-color、--pod-field-preview-text-color、--form-element-medium-font-size、--pod-field-preview-gap、--pod-field-preview-line-height、--pod-field-preview-min-height 和 --pod-field-preview-padding，延续应用的色彩、形状、字体与密度。表格保持紧凑，按钮、输入、浮层和导航消费同源色彩与形状。

### 表单组件与版式结构

表单支持在顶部、左侧、主体、右侧和字段之间放置分栏、Divider、图片/图形、Tab/切换、按钮组/操作入口、状态区和字段。各组件分别承担导航、操作、视觉焦点、反馈、层级、节奏、装饰或采集作用。普通业务分组和章节分隔使用 Divider，横向字段组合使用 ColumnContainer。form-layout.json 提供 6:6 空字段列，columnGap=28px、rowGap=28px、display=VERTICAL；按任务与容器宽度补充组件并调整布局。不因主题名称自动套 3:9，不重复已有标题，不用空泛文案凑版式。

### 组件状态

默认/hover/focus 同时配置边界和表面；键盘焦点保持可见。错误、警告、禁用沿用平台独立语义，不能被通用强调色覆盖；不得以全局 input 或 .next-* 强制改所有控件。应用 CSS 配置表单、编辑和详情的视觉样式。

### 图表与图标

图表按信息关系选择不同表达，不连续堆叠同一种横向进度条。阶段推进优先使用流程轴或阶梯分布，客户层级适合环图或分段构成，风险等级适合从低到高的 100% 光谱带并同步展示等级、数量和占比。图例、标签和数值必须保留，不能只依赖颜色传达信息。

应用内统一使用 Lucide 线性图标，并按 frontmatter 的 `iconSystem.mappings` 复用。风险等级使用 `Gauge`，合规校验使用 `ShieldCheck`，仅真实异常使用 `ShieldAlert`；同一图标不跨越不同业务语义复用。图标前景与底盒分别取色，默认组合使用 `iconSystem.colorPairs`，并检查描边和相邻底色的对比度。

### 底栏与对齐

普通提交按钮区使用 --pod-page-footer-bg-color 与 --pod-sticky-footer-box-shadow；数据管理、抽屉详情外层使用 --pod-formView-stickyFooter-bg-color 与 --pod-formView-stickyFooter-box-shadow。本风格按钮区跟随内容面，外层跟随画布，不叠加双阴影。底栏与正文共同消费 --pod-page-content-max-width。导航、无导航、管理内嵌、抽屉、移动端分别检查，不能全局覆盖 stickyFooter 的宽度与定位。


## 4. 特色表达配方

### 材质与信息密度

首页以6:6图文双列组织活动说明与章鱼仔场景图，内容卡20px圆角，留出自然留白；实际业务列表使用连续行。插画按需出现，不占据编辑表单和密集表格。

章鱼仔保留绿色圆头、大白眼、深色瞳孔、微笑与触手轮廓。优先使用用户提供或官方原图；新装饰按角色参考图生成或选择透明兜底素材，保持比例与来源标识。禁止裁掉触手、拉伸、加滤镜改色或用通用章鱼emoji替代。仅装饰图片使用空alt，承担信息的图片有准确描述；无可用素材时收起装饰并继续正文布局。

插画只用于欢迎区、活动封面与空状态。用户或官方原图优先；需要新动作时由有生图能力的宿主按角色参考图生成，没有生图工具或现成图适配时使用六款透明兜底素材。生成图标记为示意图，保留触手和面部，不把整张宣传海报铺成全局背景。图文区保持独立图片槽，文字、按钮、表格和表单始终是真实可交互组件。按 [千问办公风格指南](../../../references/qwenwork-application-styles.md) 及其装饰素材清单选择场景。

## 5. 项目应用与调整规则

YAML Token 为数值源，配对CSS承接平台应用框架、导航、表单、编辑和详情，Canvas通过 --oyd-page-bg、--oyd-surface、--oyd-ink、--oyd-accent 单向桥接同一组颜色。显式更换主色时成组调整色阶并复核对比度，荧光点缀与品牌身份素材按设计单独确定。表单和详情沿用相同分组与字段顺序；普通表单可仅使用主题表面、控件与底栏，无需额外宣传插画。

{{PAGE_APPLICATIONS}}

### 验收

- [ ] 导航普通、悬停、选中与弹出菜单文字可读，键盘焦点清晰。
- [ ] 框架、首页、Canvas、提交/编辑与详情共用主题，底栏与正文对齐。
- [ ] 宽屏、960px内容区、窄屏与抽屉无横向溢出，表格可按需滚动。
- [ ] 章鱼仔比例、眼睛、微笑、触手和绿色身份完整，图片失败不阻塞操作。
- [ ] 加载、空、错误、无权限和禁用状态完整，图表保留单位、图例及数据来源。
