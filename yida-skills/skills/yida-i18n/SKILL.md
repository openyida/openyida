---
name: yida-i18n
description: 应用多语言管理。按平台权益配置语言，维护词条，提取和写回应用、页面、按钮、消息、卡片与流程文案；改造 JSX/TSX 文案，迁移旧词条，等待和核对翻译任务。译文可由当前 Agent 提供。
---

# 应用多语言

用户要给应用增加语言、翻译页面文案、调整默认语言或迁移旧词条时使用。先执行：

```bash
openyida i18n overview <appType>
```

读取平台返回的权益、语言配置、升级标记和翻译任务状态。无高级国际化权益时仍可使用平台允许的中英文基础配置。当前 Agent 可以翻译文案，再通过普通写入接口保存；额外原生语言启用和平台智能翻译继续要求平台权益。具体生成规则见[当前 Agent 翻译与 CodeCanvas 文案](references/local-translation.md)。

## 配置语言

```bash
openyida i18n config get <appType>
openyida i18n config set <appType> --default zh_CN --languages zh_CN,en_US
openyida i18n config set <appType> --enable ja_JP
openyida i18n config set <appType> --disable ja_JP
openyida i18n languages <appType> --extend
```

默认语言必须启用；能否作为默认语言、语种数量及可启用范围以平台检查为准。权限、试用到期和额度错误保留在输出详情中。保存后会回读实际配置。

## 提取、翻译和写回页面

```bash
openyida i18n scan <appType> --form-uuid <formUuid> --out .cache/openyida/i18n/page-plan.json
openyida i18n apply <appType> --file .cache/openyida/i18n/page-plan.json --confirm
```

不传 `--form-uuid` 时扫描应用导航下的页面。scan 不修改平台，会读取原生 Schema 内的国际化文案、页面标题和普通表单/流程的视图名称，并生成新的词条引用计划。

先检查计划中的页面、`skipped` 和 `manualSources`。只编辑每项 `i18nText`，由当前 Agent 补齐译文；其他目标、原值、key、版本及哈希保留。计划文件先用文件编辑工具保存，再 apply。已有同名文件不会被 scan 覆盖。

apply 核对应用、组织、环境和资源快照，保存前备份当前内容，依次写词条、绑定及页面引用，并回读结果。内容变化时重新扫描；结果不明时先查询现状和备份，不直接重放写入。报告中的 `translationReview` 提醒检查多个语言字段仍为相同原文的情况。

表单、自定义页面、门户及报表的 Schema 文案使用该流程；CodeCanvas 的代码位置交给当前 Agent 显式修改，按[代码文案规则](references/local-translation.md#codecanvas-自定义页面)处理。

应用信息、独立按钮、通知、卡片及流程按[资源文案改造](references/resource-translation.md)操作：

```bash
openyida i18n scan <appType> --resources all --write-locale en_US --out .cache/openyida/i18n/app-plan.json
```

默认 scan 仍扫描页面；`--resources` 可选择 `pages,app,buttons,messages,cards,flows`。通知等原生纯文本字段按 `--write-locale` 写入一种语言，输出 `nativeLanguageSwitch:false`；原生国际化对象保留各语种。流程只保存译文草稿，沿用源定义核对和发布边界。

## 改造自定义页面源码

```bash
openyida i18n source-scan <appType> --source pages/src/workspace.canvas.jsx --out .cache/openyida/i18n/source-plan.json
openyida i18n source-apply <appType> --file .cache/openyida/i18n/source-plan.json --confirm --out pages/src/workspace-i18n.canvas.jsx
```

Agent 检查提取位置并只编辑 `i18nText`。AST 提取 JSX 文本、展示属性、带变量的 JSX 模板及已识别展示配置，保留 URL、业务值和代码表达式。source-apply 检查源码和语言配置快照，写入文案访问函数和字典；省略 `--out` 时先备份再改原文件。完成后按页面技能编译、发布并切换语言验收；本地改造不会自动发布。

## 维护词条

```bash
openyida i18n list <appType> --keyword "欢迎" --page 1 --size 20
openyida i18n list <appType> --form-uuid <formUuid> --target-type page
openyida i18n get <appType> <i18nKey>
openyida i18n upsert <appType> welcome_title --zh-CN "欢迎" --en-US "Welcome"
openyida i18n upsert <appType> page_header --zh-CN "工作台" --en-US "Workbench" --bind <formUuid>
openyida i18n batch-upsert <appType> --file .cache/openyida/i18n/items.json
openyida i18n bind <appType> --bind <formUuid> --keys welcome_title
openyida i18n delete <appType> welcome_title --confirm
```

批量文件为 `[{"i18nKey":"welcome_title","i18nText":{"zh_CN":"欢迎","en_US":"Welcome"},"textFormat":"plain"}]`，最多 1000 项。保留未指定语言，逐项保存和回读，支持每项指定 textFormat。部分成功时，输出已完成的 key，先核对现有数据再处理剩余项。

list 可用 `--language-tag`、`--text-format`、`--catalog2`、`--catalog3` 限定查询；`--text-format all` 查询各种格式。bind 是追加绑定。词条写入和绑定不会自动修改任意页面代码。删除词条会影响已有引用，先说明范围并显式确认。

## 平台智能翻译

```bash
openyida i18n translate <appType> --text "欢迎" --source zh_CN --targets en_US,ja_JP
openyida i18n translate-all <appType> --targets en_US,ja_JP --confirm --wait --timeout 120
openyida i18n status <appType> --targets en_US,ja_JP --wait --timeout 120
```

translate 只返回译文。translate-all 会提交保存译文的异步任务；不传 `--wait` 只代表已受理。status 不重新提交翻译。等待超时后继续查 status，避免重复任务。

完成时回读所有格式的文案覆盖；`missingKeys` 表示缺少目标译文，`sameAsSourceKeys` 需要 Agent 判断翻译质量，`manualAssetKeys` 列出图片词条。平台批量翻译主要处理普通文案，可能跳过已有非空译文、超长或特殊内容；特殊格式可由 Agent 生成后写入。HTML 保留标签和属性，ASL 保留结构，图片提供对应语言的真实 HTTP(S) 地址，占位符保留。任务结束不代表所有文案都已翻译。

## 迁移旧词条

```bash
openyida i18n scan <appType> --legacy --out .cache/openyida/i18n/legacy-plan.json
openyida i18n migrate <appType> --file .cache/openyida/i18n/legacy-plan.json --confirm
```

迁移旧 `i18n-` key 时读取原词条并保留译文，逐页更新引用和绑定。中断后检查已保存页面；相同计划会识别已完成的引用，不重新保存该 Schema。只有全应用原生页面均处理完成、没有跳过项且复扫无旧引用后，才更新升级标记。

`openyida i18n upgrade <appType> --confirm` 单独执行时只设置平台升级标记，输出 `contentMigrated:false`，不能用它替代内容迁移。

配置、词条、绑定及升级标记的回读不代表访问态已验收。按实际语言切换检查页面及宿主内容。Global YiDA 使用已核实的国际站或客户域名登录态；域名本身不能代替平台权益结果。
