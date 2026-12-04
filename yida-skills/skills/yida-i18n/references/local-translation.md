# 使用当前 Agent 翻译文案

先运行 `openyida i18n overview <appType>`，读取当前应用的 `config` 和平台返回的 `ability.enabled`。译文由当前 Agent 根据用户需求生成；CLI 负责确定性的保存、绑定和回读。

## 按权益选择操作

- 未开通国际化权益时，使用平台允许的中英文基础配置。当前 Agent 可以翻译中英文、保存词条和回填页面引用；保存仍受应用管理权限、SaaS 试用和服务端规则约束。
- 平台 `translate` / `translate-all` 使用平台智能翻译，要求平台国际化权益。当前 Agent 已能翻译时，直接提供译文，无需调用该服务。
- 启用额外的原生语言切换前检查平台权益。翻译来源不会改变可启用的语言范围。可以先在本地准备其他语言草稿，开通后再写入和启用。
- 用户只需要一种外语的页面时，可直接用该语言编写自定义内容；说明页面实际语言，不把它表述为已启用平台原生多语言。平台导航、原生字段和系统提示仍按各自实际配置显示。

## 原生页面和表单

使用 `scan` 提取内联文案，编辑计划中每项的 `i18nText`，再 `apply`。保持简体中文、台湾繁体、香港繁体分别对应 `zh_CN`、`zh_TW`、`zh_HK`。翻译时保留占位符、业务术语和 HTML 结构；字段 ID、公式、数据值、URL、图片地址和代码不当作普通文案翻译。

生成新表单时，可以直接给字段 label、placeholder、tips 等文案提供国际化对象，例如：

```json
{"type":"TextField","label":{"type":"i18n","zh_CN":"客户名称","en_US":"Customer name"}}
```

同一原文复制到多个语言字段只表示回退文案。先检查 scan 的 `translationReview`，对重复原文作语义判断：产品名可保持一致，普通按钮、字段和提示需要真正翻译。

创建应用时可使用 `openyida create-app --name "客户管理" --desc "客户资料" --i18n-file .cache/openyida/app-texts.json --json`。文件为 `{"appName":{"zh_CN":"客户管理","en_US":"Customers"},"description":{"zh_CN":"客户资料","en_US":"Customer details"}}`。未提供的译文留空，平台可能自行回退原文；回退不计为翻译完成。额外语种仍检查组织权益。已有应用名称、描述通过资源文案计划修改。

## CodeCanvas 自定义页面

先输出可复用的文案访问函数：

```bash
openyida sample openyida-page-template canvas-i18n --output pages/src/page-i18n.jsx
```

将可见文案集中定义在 `PAGE_MESSAGES`，使用 `createPageTranslator(messages, appLanguageConfig)` 读取当前应用允许的有效语言和默认语言。`appLanguageConfig` 使用本次已读回的应用配置，或由页面初始化时读取同一应用的配置。不要将组织 ID、登录凭据写进源码。

用 `text('key', values)` 渲染页面文案，保留插值变量。跟随宿主有效 locale；用户偏好语言未被应用启用时回退应用默认语言，不仅凭浏览器 navigator.language 决定应用语言。`scan` 返回 `manualSources` 时，由 Agent 阅读相应 JSX/TSX 源码，显式调整文案字典及使用位置，再按自定义页面技能编译发布；不对代码做全局字符串替换。

已有 JSX/TSX 可先使用 `i18n source-scan/source-apply` 改造静态文案与 JSX 模板；由 Agent 检查提取位置和剩余动态文案，再按页面技能编译发布。源文件有并发修改或应用语言配置变化时重新扫描，不套用旧计划覆盖。

CodeCanvas 的文案字典只影响自定义内容；原生字段、导航、报表、系统消息分别按平台配置验收。发布后切换语言，检查按钮、空态、错误提示和日期/数字格式，不能只检查词条保存结果。
