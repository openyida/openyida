---
name: yida-chart-colors
description: 按主色生成图表配色，支持近似色、对比套色和连续色阶，供卡片、ECharts、Recharts 和应用主题使用。优先保留已有配色，仅在缺少配色或用户要求重新配色时生成；生成结果不自动修改主题或卡片。
---

# 图表配色

先读取当前卡片显式颜色及应用主题的 `--pod-chart-colors`、`--color-group`、`--pod-chart-sequential-colors`。已有套色符合需求时直接复用，不因平台更新或主色相同而重新生成。设计师模板中的现有 token 保持原值。

## 生成

使用已确定的目标 appType 和现有登录态；需要登录时按 `yida-login` 处理。主色取用户要求或项目实际主题色，背景取图表所在表面。传入已解析的 HEX/RGB/RGBA 字面值，不能把 `var(...)`、颜色名称或 HSL 交给接口。

```bash
openyida chart-colors APP_XXX --primary-color '#00A532' --mode contrast --count 6 --background-color '#FFFFFF' --output .cache/chart-palette.json --json
```

- `analogous`：近似分类套色，默认模式；`contrast`：对比分类套色。分类色首色保留主色，透明主色先与背景合成。
- `sequential`：从浅到深的连续色阶，用于热力、强度等有序数值，不当作普通类别色循环。
- 数量 1–12，默认 6；默认背景白色，背景必须不透明。深色卡片传实际深色背景。
- 输出含 `colors`、`mode`、`count`、`algorithmVersion`，以及 `echarts`、`recipe`、`themeTokens` 用法。`--output` 可省略；指定时只创建新 JSON 文件，已有文件或符号链接会被拒绝。

命令通过现有认证链路 POST `/alibaba/web/{appType}/query/chartColor/generate.json`，使用表单编码。接口只计算颜色；命令不保存应用主题、修改卡片或发布页面。接口失败时保留错误，不改用本地算法伪装服务端成功。

## 接入卡片

生成一次后将真实结果作为项目源码中的常量复用，不在每次渲染或每次取数时调用接口。

```js
// palette 是本轮 CLI 返回的完整 JSON，实际源码使用其真实色值。
const option = analysisChartOption('bar', rows, palette.recipe);
// 普通 ECharts 分类图使用 palette.echarts.color。
// 顺序色阶配方使用 palette.recipe.sequentialColors；热力图对应 visualMap.inRange.color。
```

按卡片宿主选择 CLI 内容模板：独立卡片使用 `analysis-card-content`，原生报表使用 `analysis-card-report-content`；探索内容分别使用 `analysis-card-explorer` 和 `analysis-card-report-explorer`。优先在已有源码中仅修改配色，不为换色重新创建卡片或覆盖已有链接交互。基础内容将返回的分类色数组用于 `option.color`；Recharts 将相同数组用于各系列/Cell 的 fill、stroke，按稳定类别映射，保持图形、图例及选中态一致。保留已有阈值色、状态色和调用方显式颜色。

单卡请求仅修改该卡片源码。需要应用级新套色时，将 `themeTokens` 中对应的缺失项写入项目设计源，再按主题流程生成 CSS；已有设计 token 只有在用户明确要求该项目重新配色时才修改，不反写设计师模板。分类与连续 token 分开处理，不能互相覆盖。

完成时核对实际生效的颜色、零值和图例/下钻，文字与背景对比度另行验收。区分“接口计算成功”“已写入项目源码”“保存/发布回读”“浏览器已生效”，不把前一项说成后一项。
