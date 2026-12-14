# 千问办公应用风格

用户要求千问办公、千问章鱼仔、千问办公大使、AI 生产力活动或深绿汇报风格时，从下面四套完整主题按任务选择。明确要某一种时直接沿用；只说“千问办公风格”的日常业务应用优先简洁工作台。用户已有应用主题时沿用当前设计。

| style-id | 应用风格 | 适合场景 | 构图与材质 |
| --- | --- | --- | --- |
| `app-qwenwork-office` | 简洁工作台 | 任务协作、客户经营、审批办公 | 白色工作区、近黑标题、绿色焦点，8:4 主辅区，12px 内容圆角 |
| `app-qwenwork-ambassador` | 大使网格 | 伙伴计划、社区、活动运营 | 炭黑导航、米白细网格、粗黑标题、亮绿选中，9:3 章节分区 |
| `app-qwenwork-octopus` | 章鱼仔灵感 | 培训、员工服务、创意活动 | 奶油白、薄荷绿、20px 圆角与轻底影，6:6 图文区 |
| `app-qwenwork-presentation` | 深绿汇报 | 经营复盘、项目汇报、成果展示 | 深绿导航和重点区、荧光绿短句、米白正文，8:4 结论与来源 |

每套包含 `design.md`、`app_theme.css`、`form-layout.json`，同时覆盖导航、应用框架、自定义页面、提交/编辑表单和记录详情。导出四套千问办公风格时还会得到 `qwenwork-mascot-assets.json`，包含六款透明章鱼仔装饰的场景、图片直链和生成提示词。它们是应用视觉风格，业务资源与页面按实际需求创建。

## 选择、导出和生成

```bash
openyida design-plan catalog --json
openyida sample yida-design application-style --style-id app-qwenwork-octopus --output prd/my-app/style-start
```

导出后在同一份 design.md 中补齐项目名与页面设计。Fast 与 Plan 均使用当前目录返回的 themeId 和 templatePath；生成、上传按 [主题文件生成与更新](../workflow/output-design.md) 执行。默认使用模板内的固定主色；用户指定换色时按同一主题显式调整，核对文字与背景对比度。亮绿点缀与品牌素材保持独立角色，不把所有浅底和正文按主色批量染色。

自定义页面在 YidaComp 内消费 `--oyd-*`、`--pod-*` 与平台颜色；全局 CSS 配套处理导航、字段和底栏。大使网格的自定义标题区消费 `--oyd-canvas-image`，配合 `background-size: 32px 32px`；表格、表单与浮层保持不透明内容面。深绿汇报的结论区可用 `--pod-shell-theme-bg-color` 和 `--oyd-qwenwork-signal`，正文保持米白底深字。普通字段保持14px以上，不将首页大标题尺度套到表单。

## 章鱼仔与品牌素材

自绘主操作消费 `--oyd-action-bg`、`--oyd-action-ink` 和 `--oyd-action-radius`，重点结论区消费 `--oyd-feature-bg` 与 `--oyd-feature-ink`。这些角色与普通输入控件分开，避免为胶囊主按钮把所有表单字段变成胶囊。

优先使用用户提供或已有官方原图。下面的公开素材入口可供选图，远程资源不可用时继续完成正文布局并替换为可访问的已确认素材。

- [千问办公官网](https://qwenwork.cn/)：简洁办公、活动与品牌视觉参考。
- [AI 生产力大赛](https://aiproductivity.qwenwork.host/)：[完整活动主视觉](https://aiproductivity.qwenwork.host/kv/hero-kv-master.jpg)，包含绿色章鱼仔、手部与活动标题，适合活动封面。使用整图，不裁成“透明章鱼仔”。
- [千问办公大使](https://ambassador.qwenwork.host/)：黑白网格、绿色强调、章节排版参考。

绿色圆头、大白眼、深色瞳孔、微笑与多条触手共同构成章鱼仔身份。保持原图比例与完整轮廓，使用 `object-fit: contain`；不拉伸、调色、用emoji代替，也不把品牌角色改造成通用业务图标。需要独立角色时选择完整透明原图、下方兜底素材或基于参考图生成的新装饰，不从宣传截图里随意裁切。

### 按场景生成与兜底

按 [章鱼仔装饰素材](qwenwork-mascot-assets.md) 执行。用户指定的素材优先；已有符合场景的官方原图直接复用。页面需要新的动作或道具且允许生成示意图时，检查宿主真实生图工具，以清单的角色参考图、`generation.identity` 和对应 `generationPrompt` 生成一张新图。不能生图、生成失败或已有兜底图适配时，从 [素材清单](../templates/design-themes/qwenwork-mascot-assets.json) 按场景选择。生成结果和兜底素材均为 `source=generated`、`isIllustrative=true`，不标记为官方原图。

| 场景 ID | 装饰用途 |
| --- | --- |
| `welcome` | 欢迎区、轻量引导 |
| `work` | 办公工作台、任务介绍 |
| `idea` | 灵感、创意、培训提示 |
| `collaboration` | 协作、知识共享、活动说明 |
| `celebrate` | 成果、活动完成、里程碑 |
| `empty` | 首次使用、尚无记录的友好空状态 |

装饰由当前页面选择，不给每条业务记录自动配图。没有固定图片位置时保留无图布局；空状态图仅在真实查询成功且记录为空时显示，加载中和查询失败分别显示对应状态。

插画放在欢迎区、活动封面、介绍侧栏或空状态，与按钮和文字分离。信息图片使用准确alt，纯装饰图片alt为空。图片加载失败时保留合理布局和说明，不覆盖关键操作；不把整幅宣传海报放进全局CSS背景，不依赖图片承载表单标签、按钮或真实数据。

## 布局与验收

表单支持顶部、左侧、主体、右侧和字段之间的分栏、图片、状态、操作与字段；普通业务分组和章节分隔使用 Divider，横向字段组合使用 ColumnContainer。模板布局是空字段起点，按业务补充真实字段，长文本、附件与子表整行，详情沿用同样分组。

在宽屏、960px内容区和移动端检查导航、图文区、输入焦点、只读详情与底栏；窄屏切单列、内距16px，按钮可换行。大使网格只出现在开放画布，章鱼仔不遮挡正文，深绿与荧光绿重点区保持清晰对比。静态主题检查和本地预览分别验收；发布后的真实应用仍需检查平台导航、表单和Canvas表现。
