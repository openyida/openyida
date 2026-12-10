# 路由补充说明

## 用途

技能路由表保留在 `../SKILL.md`，供人工 fallback 和人审使用。`../skills-index.json` 是机器索引，供能读取索引的工具、构建、校验和评测使用。本文件说明二者如何对齐，并补充索引精排方法和没有独立子技能的 CLI。

## 主入口与机器索引

- `SKILL.md` 写人可读的执行步骤、技能路由表、高频分歧和核心规则。
- `skills-index.json` 写机器可读的 `route_groups`、技能 `category`、`tags`、`aliases`、信号和完成条件。
- 主入口不维护完整子技能清单；完整清单以 `skills-index.json` 为准。
- 两者只在大类目录、`route_groups[].name` 和技能归类上保持一致。

## 路由方法

能读取索引的工具优先按 `skills-index.json` 自动匹配；不能读取索引时，按主入口技能路由表人工 fallback。

先应用技能的显式触发边界，再做信号匹配：`yida-data-card` 只处理用户显式指定的宜搭原生数据卡片及其已明确的后续操作。泛称卡片、指标卡、看板或播报不触发；索引命中关键词不能替代用户选择。

同名卡片按配置归属分流：独立 CARD 资源与页面里的 Canvas/React 展示组件分别处理。页面存在 CARD 引用时，改页面外层仍选页面/UI 技能；只有明确修改源卡片才选 `yida-data-card`。FORM 也可能是原生卡片的数据源，ID 前缀本身不构成选择依据。

工具能读取索引时，按以下顺序选择：

1. 根据 `route_groups[].signals` 确定 `yida-skills/<area>` 任务分类。
2. 只在该 `category` 下，根据 `description`、`tags`、`aliases` 和 `positive_signals` 比较候选技能。与 `negative_signals` 冲突的候选不优先选择；有明确禁止条件时直接排除。
3. 对照主入口的“高频分歧”，确认实际修改对象和用户授权，再选定一个主技能。
4. 调用 `use_skill` 加载；没有该工具时，按索引中的技能 `path` 读取文档。

`command_ids` 说明技能可能使用的 CLI，不能代替技能加载；`done_when` 用于判断是否完成。`category` 是分类标识，不是文档路径，格式为 `yida-skills/<简名>`。

## 无独立子技能的 CLI

| 意图 | 直接执行 |
| --- | --- |
| 流程表单 AI 审批提示 | `openyida ai-form-setting` |
| 文生文 / 识图通用 AI 能力 | `openyida ai` |
| 批量顺序执行 OpenYida 命令 | `openyida batch` |
