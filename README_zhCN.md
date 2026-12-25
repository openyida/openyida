<div align="center">

![OpenYida × 千问办公](https://img.alicdn.com/imgextra/i2/O1CN01MLl4b5ayZyG3OTaP_!!6000000007688-2-tps-1672-941.png)

# OpenYida

**面向 AI 编程工具的 AI 宜搭 CLI。**

OpenYida 把 Codex、Claude Code、Cursor、QwenWork（千问办公）、Qoder 等 AI 编程助手连接到 AI 宜搭，让开发者可以通过自然语言和命令行完成应用创建、表单建模、流程审批、自定义页面、报表、连接器和发布配置。

[快速开始](#快速开始) · [帮助网站&文档](https://demo.aliwork.com/o/openyida/helpCenter) · [核心能力](#核心能力) · [完整功能列表](https://demo.aliwork.com/o/openyida/helpCenter?openyidaPath=capabilities) · [案例展示](https://demo.aliwork.com/o/openyida/helpCenter?openyidaRoute=showcase) · [自定义页面开发](#自定义页面开发) · [常用命令](https://demo.aliwork.com/o/openyida/helpCenter?openyidaPath=features/skills) · [开发与校验](#开发与校验) · [搭建效果](#搭建效果) · [贡献](./CONTRIBUTING.md)

[![npm version](https://img.shields.io/npm/v/openyida?color=brightgreen&label=npm)](https://www.npmjs.com/package/openyida)
[![npm downloads](https://img.shields.io/npm/dm/openyida?color=blue)](https://www.npmjs.com/package/openyida)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node.js >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org)

[English README](./README.md) · [简体中文 README](./README_zhCN.md)
</div>

---

## OpenYida 是什么

OpenYida 是 AI 编程工具和宜搭之间的桥接层。AI Agent 不需要直接猜测宜搭接口或页面运行时细节，而是通过稳定的 `openyida` CLI 完成资源创建、Schema 查询、源码生成、编译发布和诊断。

最终产物仍是原生宜搭应用：团队可以继续在宜搭设计器中编辑，沿用组织权限、安全和部署体系。

普通搭建、查询、保存和发布不会因宿主会话 ID 或 `--session-id` 自动进入测试编辑态。草稿检查点与版本动作仅在用户明确要求时执行，不自动开启应用测试环境。

## 搭建效果

以下是主题的示例搭建效果，点击图片可查看大图。示例内容不代表一键安装的业务成品；实际页面、数据、品牌色和布局会按你的需求设计。

<table>
  <tr>
    <td width="50%" align="center"><strong>深色侧栏 · 白底细线</strong><br><a href="https://img.alicdn.com/imgextra/i1/O1CN01oFp7XMYEjSI5r31K_!!6000000006946-2-tps-2884-1794.png"><img src="https://img.alicdn.com/imgextra/i1/O1CN01oFp7XMYEjSI5r31K_!!6000000006946-2-tps-2884-1794.png" alt="深色侧栏 · 白底细线搭建效果示例" width="100%"></a></td>
    <td width="50%" align="center"><strong>柔灰嵌白</strong><br><a href="https://img.alicdn.com/imgextra/i3/O1CN01UEEmuLlMF3I5pHky_!!6000000006290-2-tps-2870-1798.png"><img src="https://img.alicdn.com/imgextra/i3/O1CN01UEEmuLlMF3I5pHky_!!6000000006290-2-tps-2870-1798.png" alt="柔灰嵌白搭建效果示例" width="100%"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><strong>自然绿意</strong><br><a href="https://img.alicdn.com/imgextra/i1/O1CN01NiHI4pBsbOK5qIC4_!!6000000007377-2-tps-2878-1798.png"><img src="https://img.alicdn.com/imgextra/i1/O1CN01NiHI4pBsbOK5qIC4_!!6000000007377-2-tps-2878-1798.png" alt="自然绿意搭建效果示例" width="100%"></a></td>
    <td width="50%" align="center"><strong>青绿协作</strong><br><a href="https://img.alicdn.com/imgextra/i2/O1CN01hLAdOTwuEWF5qXno_!!6000000004848-2-tps-2880-1796.png"><img src="https://img.alicdn.com/imgextra/i2/O1CN01hLAdOTwuEWF5qXno_!!6000000004848-2-tps-2880-1796.png" alt="青绿协作搭建效果示例" width="100%"></a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><strong>终端像素</strong><br><a href="https://img.alicdn.com/imgextra/i3/O1CN01PPHEYDv6nMB5qXnq_!!6000000004777-2-tps-2880-1798.png"><img src="https://img.alicdn.com/imgextra/i3/O1CN01PPHEYDv6nMB5qXnq_!!6000000004777-2-tps-2880-1798.png" alt="终端像素搭建效果示例" width="100%"></a></td>
    <td width="50%" align="center"><strong>铂金商务</strong><br><a href="https://img.alicdn.com/imgextra/i2/O1CN01eDGhh1WCtFI5soHi_!!6000000007333-2-tps-2898-1792.png"><img src="https://img.alicdn.com/imgextra/i2/O1CN01eDGhh1WCtFI5soHi_!!6000000007333-2-tps-2898-1792.png" alt="铂金商务搭建效果示例" width="100%"></a></td>
  </tr>
</table>

支持**应用主题选择和自由创意**。你可以描述喜欢的风格，也可以提供参考网站或设计图，定制应用外观。[查看更多应用案例](https://demo.aliwork.com/o/openyida/helpCenter?openyidaRoute=showcase)。

## 业务案例

从业务工作台、数据分析到自定义体验，以下原图来自[宜搭官网](https://www.aliwork.com/)和 [OpenYida 演示案例](https://demo.aliwork.com/o/openyida/helpCenter?openyidaRoute=docs&openyidaPath=introduction%2Fdemo)。点击图片可查看原图。

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://g.alicdn.com/yida-apps/home/0.0.69/assets/b526c08b4493837dbf265d43de647c36.jpg"><img src="https://g.alicdn.com/yida-apps/home/0.0.69/assets/b526c08b4493837dbf265d43de647c36.jpg" alt="采购工作台：采购指标、待办任务和风险预警" width="100%"></a>
      <br><strong>采购协同 · 日常工作台</strong>
      <p>集中呈现采购指标、待办任务、供应商管理和风险预警。</p>
    </td>
    <td width="50%" valign="top">
      <a href="https://g.alicdn.com/yida-apps/home/0.0.69/assets/1319ffb8111f713fa7fef9e79f38d147.jpg"><img src="https://g.alicdn.com/yida-apps/home/0.0.69/assets/1319ffb8111f713fa7fef9e79f38d147.jpg" alt="设备巡检管理看板：任务完成率和设备状态分布" width="100%"></a>
      <br><strong>设备巡检 · 运行总览</strong>
      <p>一屏查看设备状态、巡检进度和维修工单。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/574f59a1-2686-46f9-b315-1f03a53c560d.png"><img src="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/574f59a1-2686-46f9-b315-1f03a53c560d.png?x-oss-process=image/resize,w_1200/format,webp" alt="深色差旅费用驾驶舱：部门费用对比和支出结构" width="100%"></a>
      <br><strong>差旅费用 · 数据驾驶舱</strong>
      <p>用深色看板展示费用总览、部门对比和支出结构。</p>
    </td>
    <td width="50%" valign="top">
      <a href="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/51c8a74f-559e-4fc0-b30d-324fe2400539.png"><img src="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/51c8a74f-559e-4fc0-b30d-324fe2400539.png?x-oss-process=image/resize,w_1200/format,webp" alt="AI 学堂课程中心：课程卡片、分类筛选和报名状态" width="100%"></a>
      <br><strong>AI 学堂 · 课程中心</strong>
      <p>以清晰的课程卡片组织分类筛选、课程详情和报名状态。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/533f0e59-2bdb-45ef-b8c8-d67ce2ded305.png"><img src="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/533f0e59-2bdb-45ef-b8c8-d67ce2ded305.png?x-oss-process=image/resize,w_1200/format,webp" alt="实验仪器借用看板：在借、已归还和待校准分组" width="100%"></a>
      <br><strong>借用管理 · 状态看板</strong>
      <p>用白底细线和分组卡片区分在借、已归还与待校准设备。</p>
    </td>
    <td width="50%" valign="top">
      <a href="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/3549a777-7057-41a4-b631-dc4a6278c4ea.png"><img src="https://tianshu-vpc.oss-cn-shanghai.aliyuncs.com/3549a777-7057-41a4-b631-dc4a6278c4ea.png?x-oss-process=image/resize,w_1200/format,webp" alt="焚烧发电数字孪生演示：三维厂区、设备和环保指标" width="100%"></a>
      <br><strong>焚烧发电 · 数字孪生</strong>
      <p>结合三维厂区、设备与环保指标展示运行态势，图中使用演示数据。</p>
    </td>
  </tr>
</table>

搭建时可以把这些界面作为视觉参考，向 OpenYida 说明业务、使用者、数据和设计偏好。这些是效果示例，实际应用会按你的需求创建。

[查看更多应用案例 →](https://demo.aliwork.com/o/openyida/helpCenter?openyidaRoute=showcase)

## 核心能力

| 领域 | 能力 |
|------|------|
| 应用交付 | 创建、更新、导出、导入宜搭应用 |
| 表单建模 | 创建表单、更新字段、查询 Schema、配置权限 |
| 自定义页面 | 生成 Code Canvas / 普通 JSX 页面、检查、编译、发布 |
| 流程自动化 | 创建流程表单、配置审批流、预览流程实例 |
| 数据管理 | 查询/新增/更新表单、流程、任务、子表数据 |
| 连接器与集成 | 管理 HTTP 连接器、鉴权账号、连接器动作和集成自动化 |
| 运营与诊断 | 登录态、组织上下文、环境诊断、页面分享、CDN 素材上传 |

## 从需求到交付

1. **说明目标**：告诉 AI 谁会使用、要处理什么业务，以及已有应用或参考材料。
2. **说明需求与偏好**：补充必要的业务信息和外观要求；有喜欢的配色、网站或设计图，可以一起提供。
3. **选择搭建方式**：Fast 适合范围清楚、希望直接推进的任务；Plan 先生成可查看的完整方案，经你确认后再创建资源。
4. **检查并继续完善**：交付后查看应用和常用操作，继续提出页面、字段或流程调整。风格选定后会沿用，只有你主动要求更换才重新选型。

美化已有应用同样先确认方案，再按范围备份和实施。不满意时按备份恢复；页面和主题需分别备份，恢复范围会在实施前说明。

## 最近更新

**2026.10.14-1** 改善应用外观定制体验，更好地结合风格描述、参考网站和设计图完成应用设计。[查看完整更新日志](./CHANGELOG.md#20261014-1---2026-10-14)。

## 快速开始

### 1. 安装

```bash
npm install -g openyida
```

OpenYida 要求 Node.js 18 或更高版本。安装后会提供 `openyida` 和 `yida` 两个命令。

通过 npm 全局安装后，OpenYida 至多每天检查一次新版本并自动更新。也可以运行 `openyida update` 手动更新；需要固定版本时，设置 `OPENYIDA_NO_AUTO_UPDATE=1` 关闭自动更新。

<details>
<summary>自动更新的环境与开发配置</summary>

本地终端和 AI 工具使用相同策略；托管云端 Agent 跳过自动更新。开发和测试可使用 `OPENYIDA_AUTO_UPDATE_SECS` 调整检查间隔。

</details>

如果本机已安装 Codex，OpenYida 会在安装后尝试导入本地 Codex 插件。重启 Codex 后，在输入框中输入 `@宜搭` 或 `@openyida` 即可挂载 OpenYida 上下文。

使用支持手动导入技能的客户端时，从 [GitHub Release 附件](https://github.com/openyida/openyida/releases/latest)下载 `yida-skills.zip` 并导入。在 Agent 实际执行命令的环境中另行安装同版本的 `openyida` CLI。

<details>
<summary>可选：安装钉钉 Workspace CLI（dws）</summary>

需要钉钉数字员工接入、A2UI 卡片编写、校验或消息操作时，可独立安装官方 [DingTalk Workspace CLI](https://github.com/DingTalk-Real-AI/dingtalk-workspace-cli#installation)：

```bash
npm install -g dingtalk-workspace-cli
dws version
```

安装完成后，直接运行 `dws <command> [args]`。各项能力以 `dws --help` 和具体子命令帮助为准。

OpenYida 不内置或自动安装 dws，其版本、升级和登录由 dws 独立管理。需要访问钉钉业务时使用 `dws auth login`，并核对目标组织与账号。宜搭原生酷卡片的创建、读取和编辑器链接无需安装 dws；dws 当前的聊天卡片更新能力不等同于宜搭模板保存。其他平台安装方式见上述官方说明，具体卡片命令以已安装版本的 `--help` 为准。

[数字员工审批技能](yida-skills/skills/yida-digital-employee-approval/SKILL.md)支持把钉钉数字员工接入宜搭流程，按确认规则预审材料、补件，并按需汇总跨应用受理进度。可以直接告诉 Agent：“把数字员工接到已有采购流程，材料齐全后交主管终审，并提供审批跟进工作台。”新建完整应用仍由应用技能统一编排。

使用时核对目标组织、数字员工能力、数据权限与预审节点授权，先在测试流程验证；源流程状态与助理状态分别展示。消息连接和定时执行依赖所选运行环境的实际能力，本地连接不能在电脑休眠期间处理任务。公开示例使用占位符，实际身份和资源映射留在用户环境。

</details>

### 2. 检查环境

在 AI 编程工作区中运行：

```bash
openyida agent-capabilities --summary-json
```

该命令会返回紧凑的 OpenYida 版本、登录态、工作区和命令清单摘要。需要完整诊断时再使用 `openyida agent-capabilities --json`；旧版本也可以降级使用：

```bash
openyida env --json
openyida login --check-only --json
```

### 3. 登录

```bash
openyida login
```

OpenYida 默认使用 OAuth token 模式：打开钉钉 OAuth 授权页，通过本地 loopback 回调接收授权码，再由宜搭服务换取并缓存 `access_token` / `refresh_token`。Agent 不需要提取浏览器 Cookie，也不需要手写 `.cache/cookies.json`。

无法在运行环境打开授权页或接收本地回调时，执行以下命令，在自己的电脑或手机打开输出的完整登录链接：

```bash
openyida login --device
```

完整登录链接直接进入钉钉，授权后返回 OpenYida 结果页；普通验证地址仍支持手动输入配对码。

需要分两次调用时，先运行 `openyida login --device --request-only`，在浏览器授权后再运行 `openyida login --device --poll`。两次调用须使用相同的目标环境和客户端 ID；第二次若传入 `--env-hint`，也须与申请时一致。轮询遵守 `OPENYIDA_OAUTH_TIMEOUT_MS`，且不会延长设备码有效期。

AI 工具中建议登录后用下面任一命令确认 token session 可用：

```bash
openyida login --check-only --json
openyida auth status
```

在千问办公网页态中，`openyida login --qwenwork --json`（或普通 `login`）复用沙箱身份登录宜搭。免登认证失败后，同一命令回退普通 OAuth；按输出的授权链接完成授权并等待命令结束。桌面与其他宿主保持各自登录路径。

免登支持钉钉组织、千问办公组织、ODS 和个人空间，会话保留服务端身份分类、业务域名及刷新凭据；历史会话默认按钉钉组织处理。JSON 错误提供有界诊断，不输出凭据或完整响应正文。

云端宿主身份诊断使用 `openyida auth qwenwork user-info --json`。该命令沿用旧协议，仅输出身份与 scope，不打印或保存凭据，不生成或验证宜搭登录态；千问组织 ID 不能直接作为宜搭 `corpId`。请用 `openyida login --check-only --json` 检查宜搭会话，认证行为见[千问登录指引](yida-skills/references/qwenwork-cloud-login.md)。

如果当前项目要复用已有共享登录 profile，先切换已有 profile，不要直接发起新的 OAuth 登录：

```bash
openyida auth profiles
openyida auth profile switch <auth_profile>
```

目标 profile 不在列表中时，再执行 `openyida login` 新增登录态，随后切到新增 profile。

如果用户给出明确的宜搭入口 URL，需要把 URL 传给登录命令：

```bash
openyida login https://<your-yida-entry-url>/
openyida login --alibaba
```

海外 / Global YiDA 场景使用：

```bash
openyida login --intl
```

`--intl` 直接选择宜搭海外站 `https://www.yidaapps.com`。交互终端会提供「钉钉国内版（宜搭海外，默认）」和「钉钉国际版（宜搭海外）」两项；直接回车使用国内版 `.com`，只有选择国际版才使用 `.io`。非交互调用默认国内版，也可显式传入 `--dingtalk domestic` 或 `--dingtalk intl`。

### 4. 让 AI Agent 构建应用

可以直接向 AI 编程助手提出业务目标：

```text
帮我创建一个 CRM 应用，包含客户、联系人、商机、跟进记录表单和首页看板。
帮我用 Plan 模式搭建采购管理应用，包含采购申请、审批和看板，先给我看方案。
帮我搭建乌龙茶品牌前台和订单管理后台，用导航分组区分业务入口。
美化这个已有应用，先给我看方案，只改 UI，保留业务逻辑，修改前做好备份。
```

Agent 会读取 `yida-skills/` 中的技能说明，调用 OpenYida CLI 创建应用、表单、页面、流程和报表，并返回最终访问链接。

## 示例数据与关联记录

普通表单使用 `openyida data seed form <appType> <formUuid> --expect-form-name <名称> --records-file <绝对路径>/records.json --json`，一次写入 1–30 条记录并逐条回读。日期字符串由 CLI 转换，模型只准备业务数据数组。

当前 `create-form` 默认创建的 18 种可写业务组件均支持 seed，包含关联、子表、国家、国内地址、附件和图片；流水号由平台生成。地址限默认国内 `ADDRESS`，定位、国际模式及未知组件按 CLI 返回处理：明确可选且无校验的字段省略并列入 `skippedFields`，`requestedFieldsVerified=false`；全部省略返回 `skipped=true`，不创建空记录。省略后仍可能有平台默认值。必填或无法确认可选的未适配字段在写前失败；受支持类型的坏值仍拒绝。pending/未知写入按回执恢复，不切换命令重复创建。详见[支持范围与异常处理](yida-skills/skills/yida-data-management/SKILL.md#组件支持与未适配配置)。

完整保留 JSON 回执；成功且 `readbackVerified=true` 后，按 `items[].recordIndex`（输入数组从 0 开始的索引）取得 verified 条目的 `formInstId`，直接用于后续关联字段。先写被关联表，再写依赖表；不要用 tail/head/grep 截断回执，不为提取已返回 ID 重查列表。仍需使用 `data query form <appType> <formUuid> --inst-id <已核验ID> --json` 做业务抽查。输出截断或失败恢复见[回执规则](yida-skills/skills/yida-data-management/SKILL.md#直接消费回执与关联-id)；check、pending 和候选 ID 不作为成功依据。

## 聚合表数据

构建成功后，用 `openyida aggregate-table query APP_XXX FORM_XXX --page 1 --size 100 --json` 读取已发布结果。若有草稿或读取期间版本变化，命令停止。表单带出库存、提交校验与报表取数见[聚合表用法](yida-skills/skills/yida-aggregate-table/SKILL.md)。

## 语言包

CLI 默认内置 `zh` 和 `en` 两个核心语言包，以中文为主、英文兜底。其他语言包按需启用：将 `ja.js`、`fr.js` 等文件放到一个外部目录，设置 `OPENYIDA_LOCALE_DIR` 指向该目录，再设置 `OPENYIDA_LANG=ja`。如果目标语言包不可用，OpenYida 会按 `en -> zh` 回退，不影响命令执行。

## 项目结构

```text
openyida/
├── bin/yida.js          # CLI 入口和命令路由
├── lib/                 # 应用、表单、登录、连接器、流程、报表等实现
├── project/             # 默认宜搭项目工作目录模板
├── yida-skills/         # Agent 技能源码和宜搭 API 参考
├── docs/                # 能力说明和补充文档
└── scripts/             # CI、技能打包、E2E 和 eval 工具
```

## 自定义页面开发

OpenYida 当前有两条自定义页面链路，先选链路再写页面：

| 场景 | 推荐链路 |
|------|---------|
| 现代 React、hooks、可视化、官网、看板、工作台、列表、详情、AI 首次生成页面 | Code Canvas，使用 `.canvas.jsx` |
| 明确要求普通自定义页面 JSX/Jsx 组件链路 | 普通 JSX，使用 `.oyd.jsx` |
| 页面强依赖 `this.$(fieldId)`、`this.utils.yida.*`、`this.dataSourceMap`、表单提交或字段双向绑定 | 普通 JSX，使用 `.oyd.jsx` |
| 已有普通 `.oyd.jsx` 页面需要升级 | `yida-canvas-upgrade` |

### Code Canvas 默认链路

```bash
openyida create-page APP_XXX "首页看板" --mode dashboard
openyida check-page pages/src/dashboard.canvas.jsx --json
openyida compile pages/src/dashboard.canvas.jsx
openyida publish pages/src/dashboard.canvas.jsx APP_XXX FORM_XXX
```

页面源码直接基于 PRD 和 design.md 编写。默认使用 Code Canvas 的 `.canvas.jsx`；只有明确需要普通自定义页面 JSX/Jsx 组件链路时才使用 `.oyd.jsx`。


### 成员 / 部门 / 上传组件怎么用

需要成员、部门、附件上传、图片上传时，先确认当前页面链路：

支持清单：[AI 自定义页面支持的宜搭原生组件](https://demo.aliwork.com/o/openyida/sample/canvas-native-components)。

| 页面链路 | 做法 |
|----------|------|
| Code Canvas | 使用 `yida-canvas-custom-page`，按 `native-components-bridge.md` 做运行态组件探测、fallback 和值归一化 |
| 普通 JSX / Jsx 组件链路 | 使用 `yida-custom-page`，读取 `references/component-jsx-guide.md`；涉及上传时同时读取 `references/attachment-upload-guide.md` |

使用原则：

- 先验证运行态是否存在 `EmployeeField`、`DepartmentSelectField`、`AttachmentField`、`ImageField` 等组件。
- 原生组件只负责交互输入；业务状态保存归一化后的成员、部门、文件结构。
- 组件不可用时提供 fallback，页面不能白屏。
- 上传类能力需要验证 OSS 签名、权限、预览、删除和失败提示。

普通 JSX 链路：

```bash
openyida check-page pages/src/employee-upload.oyd.jsx
openyida compile pages/src/employee-upload.oyd.jsx
openyida publish pages/src/employee-upload.oyd.jsx APP_XXX FORM_XXX
```

## 表单、流程、数据与报表

### 表单建模

```bash
openyida sample yida-design app-theme --output .cache/openyida/crm/app-theme.css
openyida create-form create APP_XXX "客户表" .cache/openyida/forms/customer-fields.json
openyida create-form update APP_XXX FORM_XXX .cache/openyida/forms/customer-changes.json
openyida sample openyida-page-template form-fields --output .cache/openyida/forms/customer-fields.json
openyida sample openyida-page-template canvas-form-drawer --output project/pages/src/customer-entry.canvas.jsx --var APP_TYPE=APP_XXX --var FORM_UUID=FORM_XXX
openyida get-schema APP_XXX FORM_XXX
```

表单采用组件树：业务字段负责数据采集，Tab 负责内容切换，操作按钮组执行业务动作，图片建立视觉焦点，状态区提供反馈，`Divider` 和 `ColumnContainer` 组织层级与分栏。`create-form` 字段定义可创建 20 种业务字段，包括可填写的原生富文本 `EditorField`，也支持 `Divider` 和 `ColumnContainer`。更新表单时保留其他已有组件。

### 流程审批

`create-process` 直接创建流程表单，再保存字段和发布流程。转换已有普通表单时传入 `--formUuid`，沿用原表单。

```bash
openyida create-process APP_XXX "采购申请" .cache/openyida/process/fields.json .cache/openyida/process/process.json
openyida configure-process APP_XXX FORM_XXX .cache/openyida/process/process.json
openyida process preview APP_XXX PROC_INST_XXX --output .cache/openyida/process/process.html
```

加签、转交通过流程定义的 `nodes[].actions.normalActions/appendActions` 配置，`create-process` 和 `configure-process` 共用编译器，生成一致的设计器和运行配置。完整 JSON 示例、默认值及验收边界见 [操作权限配置](yida-skills/skills/yida-flow-node-config/references/actions.md)。

`configure-process` 在发现已有已发布流程或已保存草稿时要求显式传入 `--replace`；如果无法证明目标流程属于指定表单，则不会执行任何写入。草稿创建、保存和发布均按 one-shot 执行，认证或网络异常导致结果未知时不会自动重试。

发布成功后，CLI 会精确回读 `PUBLISHED` 版本及 `getProcessById` 的平台可见视图，校验节点、组件、名称、顺序、审批模式及按钮权限和加签参数。只有完整通过才返回 `PLATFORM_VIEW_VERIFIED`；无法完整验证时返回 `PUBLISHED_UNVERIFIED`，不得把本地 `processJson` 当作平台已验证结果。

### 数据管理

```bash
openyida data query form APP_XXX FORM_XXX --page 1 --size 20
openyida data query process APP_XXX FORM_XXX --current-approver USER_ID --count
openyida data create form APP_XXX FORM_XXX --data-file .cache/openyida/data-import/record.json --expect-form-name "客户" --expect-form-type receipt
openyida data query subform APP_XXX FORM_XXX --inst-id FORM_INST_XXX --table-field-id tableField_xxx
```

`--current-approver` 传真实 userId，不按显示名匹配。命令完整分页查询运行中的实例及当前 TODO 记录，每条流程只计数一次；去掉 `--count` 可返回匹配实例数据。查询沿用当前登录人的平台数据权限，不额外要求管理员角色；结果仅代表当前账号可见范围。分页不完整或权限失败会报错，不能当作 0 条或全应用统计。

录入或更新数据前先用 `openyida get-schema` 获取真实 fieldId。`DateField` / `CascadeDateField` 使用 13 位毫秒时间戳，例如 `1719705600000`。

历史普通表单记录默认不请求升级。需要写入后来新增的字段时，显式传入 `--use-latest-version y`；该选择会强制回读提交字段及实例版本，升级未生效会返回非零且不自动重写。详见[历史记录版本更新](docs/guides/form-version-update.md)。

### 报表和 ECharts

```bash
openyida create-report APP_XXX "销售统计报表" .cache/openyida/reports/charts.json
openyida append-chart APP_XXX REPORT_XXX .cache/openyida/reports/chart.json
```

原生报表可组合日期区间 `dateRange` 和下拉筛选 `select`。用 `linkTo` 指定目标图表的零基下标或唯一标题。在饼图或交互分析卡上配置 `clickLinkTo`，点击图形即可筛选指定图表。柱形联动示例和重置验收见[报表指南](yida-skills/skills/yida-report/SKILL.md)。

自定义页面中的指标、趋势和分组统计通过可编程数据卡片查询 API 在服务端计算，图表默认使用 Recharts，明确需要 ECharts 时使用 `yida-chart`。用户选择宜搭原生报表页面时，由 `yida-report` 创建和配置该资源。

## 连接器与集成

```bash
openyida connector smart-create --curl "curl https://api.example.com/users"
openyida connector list
openyida integration create APP_XXX FORM_XXX "同步客户数据"
openyida integration update APP_XXX FORM_XXX LPROC_XXX --remote --dry-run
openyida integration update APP_XXX FORM_XXX LPROC_XXX --remote --patch edits.json --dry-run
openyida integration enable APP_XXX FORM_XXX PROC_CODE
```

连接器鉴权信息通过宜搭连接器配置管理，不写入页面源码。`--operations`、`--action`、`--spec` 等 JSON 文件放到 `.cache/openyida/<项目名或任务名>/` 下。

自动化 spec 的 `sendMessage` 节点支持 `toRoles: [{"roleCode":"真实角色ID","roleName":"财务"}]`，可与成员、成员字段共同接收 NORMAL 消息。流程的审批、办理、抄送也可指定角色；“指定角色”与“按条件选择不同审批人”分别配置，后者当前尚无完整的 CLI 简化配置。共用配置说明见 `yida-flow-node-config` 技能。

已有动作的 Query 默认值必须通过窄命令安全更新：`openyida connector update-action --connector-id <id> --action <operationId> --query-json '{"currentPage":"1"}' --confirm`。命令先完整回读连接器和全部动作，只修改 `inputs` / `parameters` 中唯一且已声明的同名 Query 默认值，再一次性提交完整动作集合；回读必须证明连接器 fingerprint、动作数量、非目标动作和稳定 ID 均未变化。参数缺失、空值、未知参数、重复 ID、平台详情不完整或写入结果未知都会 fail-closed，且不会自动重试。`add-action` 不再覆盖既有动作 ID。

真实回归入口为 `OPENYIDA_E2E=1 OPENYIDA_E2E_CONNECTOR_ACTION_UPDATE=1 node scripts/e2e-real/connector/action-update-runner.js`。它只创建一个 owned、NONE-auth 测试连接器（含目标动作和 preservation sentinel），逐项验证 `currentPage`、`pageSize`、`userLanguage`、`searchFieldJson`、动态 `_stamp` 并恢复 baseline；证据仅记录响应结构、数量和 SHA-256，不保存真实响应行值、Cookie/token/profile/corpId。由于没有已证明的删除 API，连接器保留为 `cleanup_blocked` residual。

`integration create --process-code` 是整图替换，必须显式传 `--replace`，不能当作安全更新。通过 `integration update --remote` 预览触发条件、分支、补货数据映射、通知人和节点增删调序。应用前先停用，再预览并传 `--confirm --expect <preview>`。发布时两次都带 `--publish`。需要本地 Playwright 和 Chromium，详见[自动化维护](yida-skills/skills/yida-integration/references/operations.md)。

`integration update` 支持基于可信本地基线，预览并修改已停用自动化的节点名称、描述和消息标题／正文；保存前检查远端版本并备份，保存后核对结果。缺少可信基线或补丁超出支持范围时，在写入前返回 `INTEGRATION_BASELINE_UNSAFE`。若已尝试写入后保存或回读失败，应核对 `remoteWrites`、`retrySafe` 和操作日志，不得自动重试。预览、指纹及发布示例见[维护指引](yida-skills/skills/yida-integration/references/operations.md)。

## CLI 命令参考

运行 `openyida --help` 或 `openyida <command> --help` 查看详细用法。

### 遇到问题与贡献修复

告诉 Agent 遇到的问题，它会展示受影响的应用或页面、问题描述和所选附件。遇到界面问题，你可以补截图，也可以按当前清单直接提交。诊断日志可在确认前移除。Agent 使用当前宜搭账号提交后会返回反馈编号。无法登录时，运行 `openyida feedback url` 可打开免登的登录问题反馈表。[反馈技能](yida-skills/skills/yida-feedback/SKILL.md)

需要离线草稿时可用以下命令。

```bash
openyida feedback report --input summary.json --output-dir feedback-draft-001
```

报告摘要由 AI 根据当前证据整理，也可加入用户明确选择的复现截图；PR 附修复前后测试对比。提交前会展示最终正文和图片，确认有无敏感信息或不想公开的内容，允许删改后再提交。输入格式见 [反馈报告说明](yida-skills/skills/yida-feedback/references/report-input.md)。分享前请检查业务信息。有 GitHub 账号时，可授权 AI 帮助提交 Issue；修复公开 OpenYida 代码或技能时，通过你自己的 Fork 提交 PR。没有 GitHub 账号时使用上面的宜搭反馈链路。

需要配置提交工具时，AI 可先执行 `openyida feedback github setup --json`，检测 gh 和当前账号；用户同意安装计划后再执行 `openyida feedback github setup --install --confirm --json`。macOS/Linux 复用已有 Homebrew，Windows 复用已有 WinGet；没有支持的包管理器时提供官方说明或网页方式。安装后单独引导用户在浏览器授权，不自动登录、不获取密码或 Token，安装同意也不代替公开内容确认。工具就绪后继续原草稿，详见[账号与工具准备](yida-skills/skills/yida-feedback/references/github-setup.md)。

准备 PR 需核实个人 Fork，或用户主动询问支持项目时，反馈 Skill 可通过 `openyida feedback github status --json` 检查当前账号的 Star 和个人 Fork 状态。Star/Fork 均为可选项，明确选择后才执行 `feedback github star --confirm` 或 `feedback github fork --confirm`，已有操作直接复用。检查不在安装或自动更新中触发，两项操作都不是提交 Issue 的前提。

<!-- OPENYIDA_COMMANDS_START -->
<!-- 本节由 `npm run docs:commands` 自动生成，请勿手动编辑命令行。 -->

### 可编程数据分析

| 命令 | 说明 |
|------|------|
| `openyida analysis capabilities <appType> [--json]` | 查询聚合服务支持的能力与限制 |
| `openyida analysis sources <appType> [--search <text>] [--page N] [--size 1..100] [--json]` | 搜索和列出表单数据源 |
| `openyida analysis fields <appType> --cube-code <cubeCode> [--json]` | 读取查询元数据及可用物理字段 |
| `openyida analysis validate <appType> --config <query.json> [--json]` | 校验 V2 查询配置和字段访问权限 |
| `openyida analysis query <appType> --config <query.json> [--json]` | 查询一页服务端聚合结果 |
| `openyida analysis start <appType> --config <query.json> [--wait [--timeout 1..300]] [--json]` | 发起异步聚合查询 |
| `openyida analysis poll <appType> <taskId> [--wait [--timeout 1..300]] [--json]` | 读取或等待聚合查询任务 |
| `openyida analysis export <appType> --config <query.json> --output <new.csv> [--json]` | 将筛选范围内的聚合结果导出为新 CSV |

### 环境 & 认证

| 命令 | 说明 |
|------|------|
| `openyida login [--qwenwork] [target-url] [--env <name>\|--intl\|--overseas\|--global\|--yidaapps\|--alibaba] [--dingtalk <domestic\|intl>] [--client-id <clientId>] [--endpoint <url>] [--corp-id <corpId>] [--user-id <userId>] [--no-browser] [--device [--request-only\|--poll]] [--env-hint <name>]` | 登录（OAuth token 模式） |
| `openyida logout` | 退出登录 / 解绑当前项目登录态 |
| `openyida auth <status\|login\|refresh\|logout\|profiles\|profile switch\|qwenwork user-info> [--json]` | token 登录态与 profile 管理 |
| `openyida org <list\|switch> [--json] [--corp-id <corpId>] [--endpoint <url>] [--client-id <clientId>] [--profile <profile>] [--user-id <userId>] [--env-hint <name>] [--no-browser]` | 组织管理（列表 / 优先按已有 profile 切换） |
| `openyida env [--json\|setup\|list\|show\|switch\|add\|remove] [options]` | 检测 AI 工具环境和 token 登录态 |

### 应用管理

| 命令 | 说明 |
|------|------|
| `openyida code-workspace capabilities <appType> [<directory>] [--json]` | 管理应用的多文件代码和公共组件，支持本地构建、预览、保存与发布 |
| `openyida code-workspace limits <appType> [<directory>] [--json]` |  |
| `openyida code-workspace current <appType> [<directory>] [--json]` |  |
| `openyida code-workspace modules <appType> [<directory>] [--json]` |  |
| `openyida code-workspace module-source <appType> <directory> --module-id <module-id> [--json]` |  |
| `openyida code-workspace prepare <appType> <directory> [--json]` |  |
| `openyida code-workspace prepare-status <appType> <directory> [--json]` |  |
| `openyida code-workspace pull <appType> <directory> [--snapshot <snapshot>] [--init-if-empty] [--json]` |  |
| `openyida code-workspace check <appType> <directory> [--json]` |  |
| `openyida code-workspace push <appType> <directory> [--expected-revision <expected-revision>] [--module-changes <module-changes>] [--json]` |  |
| `openyida code-workspace register <appType> <directory> --build-dir <build-dir> [--json]` |  |
| `openyida code-workspace save-test <appType> <directory> --draft-version <draft-version> --publish-id <publish-id> [--json]` |  |
| `openyida code-workspace publish-tested <appType> [<directory>] --draft-version <draft-version> --publish-id <publish-id> --build-id <build-id> --confirmation-token-file <confirmation-token-file> [--json]` |  |
| `openyida code-workspace save-test-draft <appType> <directory> --draft-version <draft-version> --publish-id <publish-id> [--json]` |  |
| `openyida code-workspace publish <appType> <directory> --draft-version <draft-version> --publish-id <publish-id> [--json]` |  |
| `openyida code-workspace restore <appType> <directory> [--expected-revision <expected-revision>] --snapshot <snapshot> [--json]` |  |
| `openyida code-workspace bind <appType> <directory> --form-uuid <form-uuid> [--canvas-node-id <canvas-node-id>] --entry <entry> [--create-canvas] [--json]` |  |
| `openyida code-workspace start-test <appType> [<directory>] [--code-app] [--json]` |  |
| `openyida code-workspace sync-test <appType> <directory> [--expected-revision <expected-revision>] [--module-changes <module-changes>] [--json]` |  |
| `openyida code-workspace migrate <appType> <directory> --template <template> [--json]` |  |
| `openyida code-workspace migrate-bind <appType> <directory> [--jsx-review <jsx-review>] [--json]` |  |
| `openyida code-workspace init <appType> <directory> [--json]` |  |
| `openyida code-workspace build <appType> <directory> [--build-dir <build-dir>] [--build-location <build-location>] [--json]` |  |
| `openyida code-workspace preview <appType> <directory> [--build-dir <build-dir>] [--entry <entry>] [--port <port>] [--json]` |  |
| `openyida code-workspace guide <appType> [<directory>] [--json]` |  |
| `openyida code-workspace lint <appType> <directory> [--json]` |  |
| `openyida code-workspace app-preview <appType> <directory> [--build-dir <build-dir>] [--base-version <base-version>] [--bindings <bindings>] [--schema-patches <schema-patches>] [--json]` |  |
| `openyida code-workspace confirm-preview <appType> <directory> --preview-id <preview-id> --source-digest <source-digest> [--json]` |  |
| `openyida code-workspace save-preview <appType> <directory> [--build-dir <build-dir>] --preview-id <preview-id> --source-digest <source-digest> [--json]` |  |
| `openyida code-workspace publish-application <appType> [<directory>] [--json]` |  |
| `openyida code-workspace doctor <appType> [<directory>] [--form-uuid <form-uuid>] [--host-report <host-report>] [--json]` |  |
| `openyida code-workspace status <appType> [<directory>] [--form-uuid <form-uuid>] [--host-report <host-report>] [--json]` |  |
| `openyida code-workspace verify <appType> [<directory>] --form-uuid <form-uuid> --canvas-node-id <canvas-node-id> [--json]` |  |
| `openyida code-workspace diff <appType> <directory> [--json]` |  |
| `openyida code-workspace sync <appType> <directory> --output <output> [--json]` |  |
| `openyida code-workspace resolve-selection <appType> <directory> --reference-file <reference-file> [--json]` |  |
| `openyida app-settings <appType> [--section theme\|basic\|data-card\|cool-card] [--json]` | 获取主题、业务前后台、原生数据卡片和酷卡片管理入口 |
| `openyida form-layout-upgrade <prepare\|apply> <appType> <formUuid> --output-dir <new-dir> [--divider-type <type> \| --plan <plan.json> --plan-hash <sha256> --confirm] [--json]` | 准备或执行历史表单分割线与字段权限迁移 |
| `openyida chart-colors <appType> --primary-color <color> [--mode analogous\|contrast\|sequential] [--count 1-12] [--background-color <color>] [--output <file>] [--json]` | 通过服务端生成图表套色或连续色阶 |
| `openyida cool-card <list\|templates\|create\|get> <appType> [cardPageCode] [--type im\|onebox] [--name <title>] [--page <n>] [--size <n>] [--search <text>] [--out <file>] [--json]` | 创建和读取宜搭原生酷卡片（交互卡片与置顶卡片） |
| `openyida data-card <list\|create\|get\|save\|publish\|probe\|release-get\|release-save\|release-check\|release-test\|refs> <appType> [cardCode] [--name <title>] [--description <text>] [--schema <file>\|--config <file>] [--expected-hash <hash>] [--backup <file>] [--out <file>] [--published\|--version <version>] [--page <n>] [--size <n>] [--search <text>] [--allow-send] [--json]` | 创建、配置、发布原生数据卡片并管理投放播报 |
| `openyida plugin <dev-list\|get\|version-list\|version-get\|extensions\|installed-list\|installed-get\|runtime-list\|probe\|create\|create-version\|save-dev\|configure\|enable\|disable\|upgrade\|uninstall> [pluginId] [version] [options]` | 管理宜搭平台插件开发版本、安装状态与运行时注册 |
| `openyida app-entry get <appType> [--json]` | 读取应用前台和业务工作台入口 |
| `openyida app-entry set <appType> [--frontend <url>\|--frontend-page <formUuid>] [--management <url>\|--management-page <formUuid>] [--clear-frontend] [--clear-management] [--json]` | 登记应用访问入口（局部更新并回读） |
| `openyida app-list [--type managed\|created] [--page N] [--size N] [--keyword <text>] [--json]` | 分页查询我管理的或我创建的应用 |
| `openyida solution-template <search\|detail\|prepare\|ai-build\|enable\|status> [templateId\|requestId] [options] [--json]` | 独立本地 Agent 的方案模板查询、云端 AI 搭建入口与直接启用 |
| `openyida ask capabilities [operation] [--json]` | 宜搭问办：查询、分析、流程解释与经预览确认的业务动作 |
| `openyida ask question "<question>" --app <appType> [--session <id>] [--progress] [--json]` |  |
| `openyida ask reply --session <id> --interrupt <id> (--answer <text>\|--approve\|--reject) [--progress] [--json]` |  |
| `openyida ask status --session <id> --run <id> [--json]` |  |
| `openyida ask result --session <id> --run <id> [--json]` |  |
| `openyida ask cancel --session <id> --run <id> [--json]` |  |
| `openyida ask upload --file <path> [--session <id>] [--json]` |  |
| `openyida ask report-link --resource <id> [--json]` |  |
| `openyida ask question "<question>" --session <id> [--progress] [--json]` |  |
| `openyida ask get-yida-monitor-capabilities [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask prepare-yida-monitor [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask get-yida-monitor-draft [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask register-yida-monitor [--input <file.json>\|--data <json>] --confirm [--json]` |  |
| `openyida ask list-yida-monitors [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask get-yida-monitor [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask pause-yida-monitor [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask resume-yida-monitor [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask stop-yida-monitor [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask delete-yida-monitor [--input <file.json>\|--data <json>] --confirm [--json]` |  |
| `openyida ask prepare-yida-monitor-edit [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask confirm-yida-monitor-edit [--input <file.json>\|--data <json>] --confirm [--json]` |  |
| `openyida ask list-yida-monitor-runs [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask get-yida-monitor-report [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask get-yida-ask-initialization-status [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask initialize-yida-app [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask notify-yida-ask-initialization-admin [--input <file.json>\|--data <json>] --confirm [--json]` |  |
| `openyida ask search-yida-platform-objects [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask describe-yida-platform-object [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-form-data [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-aibi-data [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-subtable-data [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-organization-directory [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-yida-person-instances [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-yida-department-instances [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-graph-context [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-business-relationships [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask trace-business-lineage [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask describe-process-definition [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask describe-automation-definition [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask describe-process-instance-approval-track [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask explain-approver-reason [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask query-app-managers [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask my-tasks [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask search-contacts [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask calc-form-permission-tool [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask analyze-process-performance [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask search-actions [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask get-action [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask prepare-action [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask execute-action [--input <file.json>\|--data <json>] --confirm [--json]` |  |
| `openyida ask check-yida-use-and-app-create [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida ask request-yida-use-or-app-create [--input <file.json>\|--data <json>] --confirm [--json]` |  |
| `openyida ask check-yida-request-status [--input <file.json>\|--data <json>] [--json]` |  |
| `openyida monitor capabilities [--data <json>\|--input <file.json>] [--json]` | 宜搭主动监控：准备规则、注册任务、查询及控制监控 |
| `openyida monitor prepare [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor draft [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor register [--data <json>\|--input <file.json>] --confirm [--json]` |  |
| `openyida monitor list [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor get [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor pause [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor resume [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor stop [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor runs [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida monitor report [--data <json>\|--input <file.json>] [--json]` |  |
| `openyida corp-efficiency [overview\|details\|detail\|groups\|notify] [options] [--open\|--no-open]` | 查询企业效能概览和明细报表 |
| `openyida create-app "<name>" [--code-app] [--i18n-file <translations.json>] [--locale zh_CN\|en_US\|ja_JP] [--open\|--no-open] [--json]` | 创建宜搭应用 |
| `openyida create-app --name <name> [--code-app] [--i18n-file <translations.json>] [--locale zh_CN\|en_US\|ja_JP] [--open\|--no-open] [--json]` |  |
| `openyida design-plan catalog [--compact] [--json]` | 查询规划可用的主题与页面模式 |
| `openyida design-plan init <requirement-brief.json> [--theme-id <id>] [--output-dir <dir>] [--json]` | 从已确认需求初始化计划草稿 |
| `openyida design-plan preview <build-plan.json> --part-file <module.json> [--json]` | 按模块更新方案草稿 |
| `openyida design-plan materialize <build-plan.json> [--from-preview \| --business-file <json> --visual-file <json>] [--output-dir <dir>] [--rebase-parts] [--check] [--json]` | 生成或更新方案文档和主题，并校验一致性 |
| `openyida design-plan patch <build-plan.json> --set <path=value> [--set <path=value> ...] [--materialize] [--output-dir <dir>] [--json]` | 按字段修改方案，按需同步文档和主题 |
| `openyida update-app <appType> [--name "..."] [--desc "..."] [--icon <name>] [--icon-color <color>] [--colour <key>] [--theme-color <color>] [--theme-file <css>] [--confirm-legacy-app-style] [--disable-custom-theme] [--nav-theme light\|dark\|white\|gray] [--logo-source appIcon\|customImage] [--layout side\|top\|l_shape] [--hide-app-nav\|--show-app-nav]` | 更新应用信息 |
| `openyida data-manage-style guide [--json]` | 查询数据管理 UI 改造方向、token 与 CSS 定位方法 |
| `openyida data-manage-style list [--json]` | 列出可选的数据管理样式配方参考 |
| `openyida data-manage-style generate --app <appType> --form <formUuid> --style <id> --base-css <theme.css> --output <new.css> [--focus balanced\|actions] [--field-id <actualId>]... [--emphasize-field <actualId>]... [--tag-field <selectFieldId>]... [--follow-shell] [--json]` | 按可选配方生成数据管理 CSS（仅本地） |
| `openyida app-theme runtime <appType> [--json]` | 查询应用实际生效的主题上下文（只读） |
| `openyida app-theme snapshot <appType> --output-dir <new-dir> [--json]` | 保存应用主题配置与 CSS 快照（只读） |
| `openyida app-theme restore <appType> --snapshot <before.json> --expected-current <after.json> [--check \| --confirm --output-dir <new-dir>] [--json]` | 检查或恢复应用主题快照（仅支持可精确恢复的配置） |
| `openyida upgrade-app-theme <appType> --explicit-request [--confirm \| --prepare --output-dir <dir>] [--json]` | AI 老应用升级新版主题（明确要求并经 ask_human 确认） |
| `openyida app-online <appType> [--to-ding-app-center] [--show-app-center]` | 启用宜搭应用 |
| `openyida app-offline <appType> [--to-ding-app-center] [--show-app-center]` | 停用宜搭应用 |
| `openyida app-version create <appType> [--description <desc>] [--json]` | 管理应用草稿版本（创建 / 查询 / 回滚 / 发布） |
| `openyida app-version list <appType> [--json]` |  |
| `openyida app-version rollback <appType> <version> [--json]` |  |
| `openyida app-version publish <appType> [--json]` |  |
| `openyida nav-group <list\|create\|rename\|delete\|move\|order\|auto-order\|hide\|show> <appType> ...` | 管理应用左侧导航分组 |
| `openyida app-permission <get\|set\|add\|remove\|search-user> ...` | 管理应用主管理员、数据管理员和开发成员 |
| `openyida i18n overview <appType>` | 管理应用多语言文案和语言配置 |
| `openyida i18n config get <appType>` |  |
| `openyida i18n config set <appType> [--default <locale>] [--languages <locale1,locale2>] [--enable <locales>] [--disable <locales>]` |  |
| `openyida i18n languages <appType> [--extend]` |  |
| `openyida i18n list <appType> [--keyword <text>] [--page N] [--size N] [--form-uuid <formUuid>] [--target-type page\|flow\|views\|other\|ALL] [--language-tag <locale>] [--text-format <format>] [--catalog2 <id>] [--catalog3 <id>]` |  |
| `openyida i18n get <appType> <i18nKey>` |  |
| `openyida i18n upsert <appType> <i18nKey> --<locale> <text> [--<locale> <text>] [--bind <formUuid>] [--target-type page]` |  |
| `openyida i18n batch-upsert <appType> --file <items.json>` |  |
| `openyida i18n bind <appType> --bind <formUuid> --keys <key1,key2> [--target-type page]` |  |
| `openyida i18n delete <appType> <i18nKey> --confirm` |  |
| `openyida i18n translate <appType> --text <text> --targets <locale1,locale2> [--source <locale>]` |  |
| `openyida i18n translate-all <appType> --targets <locale1,locale2> --confirm [--wait] [--timeout <seconds>] [--interval <seconds>]` |  |
| `openyida i18n status <appType> [--targets <locales>] [--wait] [--timeout <seconds>] [--interval <seconds>]` |  |
| `openyida i18n scan <appType> [--form-uuid <formUuid>] [--resources pages\|app,buttons,messages,cards,flows\|all] [--write-locale <locale>] [--legacy] [--out <plan.json>]` |  |
| `openyida i18n source-scan <appType> --source <page.jsx\|page.tsx> --out <plan.json>` |  |
| `openyida i18n source-apply <appType> --file <plan.json> --confirm [--out <page.jsx\|page.tsx>]` |  |
| `openyida i18n apply <appType> --file <plan.json> --confirm` |  |
| `openyida i18n migrate <appType> --file <plan.json> --confirm` |  |
| `openyida i18n upgrade <appType> --confirm` |  |
| `openyida export <appType> [output] [--with-workspace]` | 导出应用（生成迁移包） |
| `openyida import <file> [name] --theme-mode modern\|legacy [--json]` | 导入迁移包，重建应用 |

### 表单 & 页面

| 命令 | 说明 |
|------|------|
| `openyida create-form batch <appType> <plan.json> [--concurrency 1..4] [--check] [--json]` | 按依赖并行创建表单 |
| `openyida create-form create <appType> "<formTitle>" <fieldsJsonFile> [--layout single\|double] [--theme default\|compact\|comfortable] [--label-align top\|left\|right] [--icon auto\|<iconName>] [--locale zh_CN\|en_US\|ja_JP] [--open\|--no-open] [--json]` | 创建表单页面 |
| `openyida create-form icons [--json]` | 列出可用的表单导航图标 |
| `openyida create-form draft --draft-file <canvas.json> --data-file <changesJsonOrFile> [--mode update\|rule\|validation\|patch] [--output <file>]` | 读取表单草稿和变更，输出完整候选 JSON |
| `openyida create-form draft [--draft-file <canvas.json>] (--index\|--inspect <fieldIds>)` |  |
| `openyida create-form validate-fields <fieldsJsonOrFile> [--json]` | 本地校验表单字段 JSON |
| `openyida create-form update <appType> <formUuid> (<changesJsonOrFile> \| --data-file <changesJsonOrFile>) [--force] [--locale zh_CN\|en_US\|ja_JP] [--open\|--no-open]` | 更新表单页面 |
| `openyida create-form resume <appType> <formUuid> <fieldsJsonOrFile> [--require-saved-schema] [--json]` | 更新表单页面 |
| `openyida create-form patch <appType> <formUuid> <patchJsonOrFile> [--force] [--open\|--no-open]` | 修改表单配置，绑定加载和提交动作 |
| `openyida create-form rule <appType> <formUuid> <rulesJsonOrFile> [--open\|--no-open]` | 更新表单页面 |
| `openyida create-form validation <appType> <formUuid> <validationsJsonOrFile> [--open\|--no-open]` | 更新表单页面 |
| `openyida add-validation <appType> <formUuid> --field <labelOrId> --type <phone\|regex\|idCard\|email\|...> [--message <text>]` | 更新表单页面 |
| `openyida create-form bind-datasource <appType> <formUuid> <fieldLabelOrId> <dataSourceJsonOrFile> [--open\|--no-open]` | 更新表单页面 |
| `openyida create-form add-option <appType> <formUuid> <fieldLabel> <option1> [option2] ...` | 更新表单页面 |
| `openyida list-forms <appType> [--keyword <text>]` | 列出应用下的表单/页面 |
| `openyida aggregate-table <list\|create-empty\|inspect\|preview\|save\|publish\|status\|query> <appType> ...` | 管理聚合表（virtualView） |
| `openyida print-template <list\|inspect\|fields\|build\|create\|copy\|save\|restore\|settings\|status\|order\|render\|files> <appType> <formUuid> [templateId] [--config <file>] [--scene <order\|quotation\|delivery\|receipt\|approval\|codes>] [--bindings <file>] [--name <title>] [--expected-hash <hash>] [--backup <file>] [--out <file>] [--status START\|STOP] [--instance <id>] [--page <n>] [--size <n>] [--allow-permission-change] [--json] \| print-template <list\|render> --detail-url <url> [--template-id <id>] [--json]` | 管理宜搭原生打印模板、按字段生成多种单据、备份恢复与生成PDF |
| `openyida form-view <list\|inspect\|save\|create\|order\|rename\|add-button> <appType> <formUuid> [viewUuid] [--config <file>] [--name <title>] [--button <buttonUuid>] [--with-config] [--expected-hash <hash>] [--backup <file>] [--replace] [--json]` | 原生表单视图：查询、检查并配置显示列、列宽、冻结列和筛选 |
| `openyida form-detail <inspect\|layout\|publish\|enable\|disable\|relations\|verify> <appType> <formUuid> [--config <file>] [--instance <id>] [--dry-run \| --apply <fingerprint>] [--json]` | 管理原生表单详情模板及关联列表 |
| `openyida custom-button <list\|inspect\|options\|create\|update\|delete> <appType> <formUuid> [buttonUuid] [--config <file>] [--expected-hash <hash>] [--backup <file>] [--yes] [--json]` | 原生自定义按钮：查询、配置填写表单、自动化流及页面跳转 |
| `openyida form-message <list\|inspect\|options\|create\|update\|delete> <appType> <formUuid> [messageId] [--config <file>] [--expected-hash <hash>] [--backup <file>] [--yes] [--json]` | 原生表单消息通知：查询触发、接收对象与模板并安全维护配置 |
| `openyida get-schema <appType> (<formUuid>\|--all) [--compact] [--resolve-fields <labelsOrIds>] [--summary-json\|--field-map-json\|--analysis-json] [--canvas-source-dir <dir>] [--output-dir <dir>] [--keyword <text>] [--concurrency N] [--retries N] [--json]` | 获取单个或全部表单 Schema |
| `openyida get-schema <appType> --resolve-forms <requestsJson> [--concurrency N] [--retries N]` |  |
| `openyida check-prd-completeness (<prd.md> [--build-manifest <file>] \| --build-spec <build-context.json> [--build-manifest <file>] \| --manifest-only --build-manifest <file>) --app-type <appType> [--json]` | 检查资源、导航显隐及应用主题 |
| `openyida check-design <design.md> [--prd <prd.md>] [--base-dir <dir>] [--json]` | 检查设计文档、主题变量与 PRD 交接 |
| `openyida er <appType> [--format mermaid\|json] [--output file] [--include-system] [--include-pages]` | 导出应用实体关系图 |
| `openyida create-page <appType> "<name>" [--mode dashboard] [--hide-nav] [--locale zh_CN\|en_US\|ja_JP] [--open\|--no-open]` | 创建自定义页面 |
| `openyida create-portal <appType> "<name>" [--locale zh_CN\|en_US\|ja_JP] [--open\|--no-open]` | 创建宜搭原生门户 |
| `openyida datav templates <appType> [--page <value>] [--page-size <value>] [--json]` | 查询原生大屏模板 |
| `openyida datav create <appType> <name> [--template <value>] [--locale <value>] [--wait-seconds <value>] [--json]` | 创建宜搭原生大屏 |
| `openyida datav inspect <appType> <formUuid> [--json]` | 回读原生大屏状态与入口 |
| `openyida datav components <appType> <formUuid> [--component <value>] [--category <value>] [--search <value>] [--json]` | 查询大屏组件目录与参数定义 |
| `openyida datav config <appType> <formUuid> [--component <value>] [--json]` | 读取大屏画布与图层配置 |
| `openyida datav data <appType> <formUuid> --component <value> [--json]` | 读取大屏宜搭数据查询与配置哈希 |
| `openyida datav configure-data <appType> <formUuid> --component <value> --query-file <value> --expected-hash <value> [--json]` | 更新已有大屏图层的宜搭数据查询 |
| `openyida datav copy <appType> <formUuid> <name> [--locale <value>] [--wait-seconds <value>] [--json]` | 复制宜搭原生大屏 |
| `openyida datav rename <appType> <formUuid> <name> [--locale <value>] [--json]` | 修改原生大屏名称 |
| `openyida datav publish <appType> <formUuid> --confirm [--json]` | 发布并启用原生 DataV 大屏 |
| `openyida portal catalog [componentName] [--json]` | 查看原生门户可配置的组件和主题 |
| `openyida portal inspect <appType> <formUuid> [--editable] [--json]` | 查看原生门户磁贴与版本 |
| `openyida portal configure <appType> <formUuid> <file> [--expected-revision <revision>] [--dry-run] [--json]` | 配置原生门户磁贴与布局 |
| `openyida build-page <sourceFile> [--output file\|--write]` | 构建宜搭兼容页面源码 |
| `openyida check-page <src> [--compat] [--json]` | 检查自定义页面规范 |
| `openyida compile <src> [--canvas] [--compat] [--skip-lint] [--strict-theme\|--allow-fixed-brand] [--json]` | 本地编译自定义页面 |
| `openyida publish <src> <appType> <formUuid> [--health-check] [--force] [--canvas] [--compat] [--skip-lint] [--fix-theme] [--strict-theme] [--allow-fixed-brand] [--auto-nav-order] [--open\|--no-open] [--json]` | 编译并发布自定义页面 |
| `openyida update-form-config <appType> <formUuid> <true\|false\|keep> "<title>" [--locale zh_CN\|en_US\|ja_JP]` | 更新表单配置 |
| `openyida get-form-config <appType> <formUuid> [--json]` | 查询表单配置 |

### 数据 & 权限

| 命令 | 说明 |
|------|------|
| `openyida data batch-create form <appType> <formUuid> --expect-form-name <name> --expect-form-type receipt --batch-file <batch.json> [--resolve-aliases] [--plan <sha256> (--status\|--confirm-count N [--resume])] [--json]` | 统一数据管理（表单/流程/任务/子表单） |
| `openyida data batch-update form <appType> <formUuid> --expect-form-name <name> --expect-form-type receipt --batch-file <batch.json> [--resolve-aliases] [--execution native\|per-record] [--plan <sha256> (--status\|--confirm-upload N\|--confirm-count N --confirm-batch-update N [--resume])] [--json]` |  |
| `openyida data batch-delete form <appType> <formUuid> --expect-form-name <name> --expect-form-type receipt --batch-file <batch.json> [--resolve-aliases] [--plan <sha256> (--status\|--confirm-count N --confirm-batch-delete --confirm-delete-count N [--resume])] [--json]` |  |
| `openyida data query form <appType> <formUuid> [--page N] [--size N] [--all] [--max-pages N] [--search-json JSON\|--search-file .cache/openyida/search.json] [--dynamic-order '{"fieldId":"+"}'] [--resolve-aliases] [--inst-id ID] [--no-hydrate-subforms]` |  |
| `openyida data get form <appType> --inst-id <formInstId> [--form-uuid <formUuid>] [--no-hydrate-subforms]` |  |
| `openyida data import form <appType> <formUuid> --file <file.xlsx> --mapping-file <mapping.json> --expect-form-name <name> [--check] [--remark <text>] [--execute-expressions] [--execute-page-expressions] [--json]` |  |
| `openyida data export form <appType> <formUuid> --columns <fieldId,fieldId> [--search-json JSON\|--search-file <conditions.json>] [--resolve-aliases] [--json]` |  |
| `openyida data query form-history <appType> <formUuid> --inst-id <formInstId> [--page N] [--size N] [--json]` |  |
| `openyida data query modify-task <appType> <formUuid> [--page N] [--size N] [--record-uuid <uuid> --detail-status SUCCESS\|FAIL [--detail-page N]] [--json]` |  |
| `openyida data query import-task <appType> <formUuid> [--sequence <sequence>\|--remark <text>] [--page N] [--size N] [--json]` |  |
| `openyida data query export-task <appType> <formUuid> [--sequence <sequence>] [--page N] [--size N] [--json]` |  |
| `openyida data download export-task <appType> <formUuid> --sequence <sequence> --output <file.xlsx> [--page N] [--size N] [--json]` |  |
| `openyida data create form <appType> <formUuid> (--data-json <JSON>\|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type receipt [--dept-id ID] [--resolve-aliases] [--verify-write]` |  |
| `openyida data seed form <appType> <formUuid> --expect-form-name <name> --records-file <JSON-array-file> [--timezone +08:00] [--resolve-aliases] [--check] [--json]` |  |
| `openyida data seed process <appType> <formUuid> --process-code <code> --expect-form-name <name> --records-file <JSON-array-file> [--timezone +08:00] [--resolve-aliases] [--check] [--json]` |  |
| `openyida data update form <appType> --inst-id <formInstId> --form-uuid <formUuid> (--data-json <JSON>\|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type receipt [--use-latest-version y] [--resolve-aliases] [--verify-write]` |  |
| `openyida data delete form <appType> <formUuid> --inst-id <formInstId> --expect-form-name <name> --expect-form-type receipt --confirm [--json]` |  |
| `openyida data query subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId\|alias> [--page N] [--size N] [--resolve-aliases]` |  |
| `openyida data query subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId\|alias> --complete [--resolve-aliases]` |  |
| `openyida data update subform <appType> <formUuid> --inst-id <formInstId> --table-field-id <fieldId\|alias> --expect-form-name <name> --expect-form-type receipt --data-file .cache/openyida/patch.json [--resolve-aliases] [--confirm-plan <hash>] [--confirm-delete <rowIds>]` |  |
| `openyida data query process <appType> <formUuid> [--page N] [--size N] [--search-json JSON\|--search-file .cache/openyida/search.json] [--resolve-aliases] [--task-id ID] [--instance-status STATUS] [--approved-result RESULT]` |  |
| `openyida data query process <appType> <formUuid> --current-approver <userId> [--count] [--size 100] [--max-pages 1000] [--search-json JSON\|--search-file PATH] [--resolve-aliases]` |  |
| `openyida data get process <appType> --process-inst-id <processInstanceId>` |  |
| `openyida data create process <appType> <formUuid> --process-code <processCode> (--data-json <JSON>\|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type process [--dept-id ID] [--resolve-aliases] [--verify-write]` |  |
| `openyida data update process <appType> --process-inst-id <processInstanceId> --form-uuid <formUuid> (--data-json <JSON>\|--data-file .cache/openyida/data.json) --expect-form-name <name> --expect-form-type process [--resolve-aliases] [--verify-write]` |  |
| `openyida data query operation-records <appType> --process-inst-id <processInstanceId>` |  |
| `openyida data query process-tasks <appType> --process-inst-id <processInstanceId> [--json]` |  |
| `openyida data transfer task <appType> --process-inst-id <processInstanceId> --form-uuid <formUuid> --to-user-id <userId> --expect-form-name <name> --expect-form-type process [--remark <text>] [--task-id <taskId>] [--dry-run \| --apply <fingerprint> --confirm] [--json]` |  |
| `openyida data execute task <appType> --task-id <taskId> --process-inst-id <processInstanceId> --form-uuid <formUuid> --expect-form-name <name> --expect-form-type process --out-result <AGREE\|DISAGREE> --remark <text> [--data-json JSON\|--data-file .cache/openyida/data.json] [--resolve-aliases] [--no-execute-expressions y]` |  |
| `openyida data query tasks <appType> --type <todo\|created\|done\|submitted\|cc> [--transport app-v1\|app-query] [--page N] [--size N] [--keyword TEXT] [--normalized] [--process-codes JSON] [--instance-status STATUS]` |  |
| `openyida data query tasks <appType> --type todo --transport app-query [--originators JSON] [--instance-create-from MS] [--instance-create-to MS] [--task-create-from MS] [--task-create-to MS]` |  |
| `openyida task-center <todo\|created\|done\|cc\|proxy\|capabilities\|link\|scaffold\|options\|inspect\|count> [--spec <file.json> --output <file.canvas.jsx>] [options]` | 全局任务中心（待办/已处理/抄送等） |
| `openyida basic-info <overview\|commodity\|grant\|capacity\|quota\|abs-path\|dataflow\|i18n\|domain>` | 查询组织基本信息、容量、额度和域名设置 |
| `openyida read-dingtalk-doc <docUrl> [--output <file>] [--json]` | 获取钉钉文档的 Markdown 内容 |
| `openyida read-dingtalk-tingji <taskUuid> [--json]` | 按任务 UUID 获取钉钉听记详情 |
| `openyida get-permission <appType> <formUuid> [--package-uuid <packageUuid>] [--package-type <FORM_PACKAGE_VIEW\|FORM_PACKAGE_START>] [--check-matrix] [--json]` | 查询表单权限配置 |
| `openyida save-permission <appType> <formUuid> [--package-type <FORM_PACKAGE_VIEW\|FORM_PACKAGE_START>] [--package-uuid <packageUuid>\|--create --name <name>] [--data-permission <json>] [--action-permission <json>] [--field-permission <json>] [--members <userIds>\|--roles <roleIds>\|--all-members\|--matrix <json>] [--confirm-member-replace] [--conditions-file <conditions.json>] [--owner-field <fieldId>] [--field-access <fieldId:view\|edit\|hidden\|encrypt>] [--field-default <access>] [--dry-run]` | 保存表单权限配置 |
| `openyida permission-verify <appType> --plan <file> [--subject <alias> \| --compare <receipt1> <receipt2> ...] [--json]` | 按授权成员实测页面、数据和操作权限 |
| `openyida permission-manage <copy\|rename\|delete> <appType> <formUuid> <packageUuid> [--name <name>] [--package-type <type>] [--dry-run] [--confirm]` | 复制、重命名或删除权限组 |
| `openyida matrix <list\|detail\|references\|rows\|create\|update\|delete\|upsert-rows\|delete-rows> [matrixId] [--file config.json] [--page 1] [--limit 20] [--expect hash] [--dry-run] [--confirm]` | 管理权限矩阵定义、引用及数据行 |
| `openyida corp-manager <search-user\|list\|add\|remove\|address-book> ...` | 管理平台管理员与通讯录权限 |
| `openyida agent-center <list\|create\|update\|cancel\|range\|search-user> ...` | 管理流程代理和离职代理 |

### 流程

| 命令 | 说明 |
|------|------|
| `openyida configure-process <appType> <formUuid> <definition> [processCode] [--replace] [--json]` | 配置并发布流程规则; 支持加签/转交，配置位于 JSON nodes[].actions.normalActions/appendActions |
| `openyida process draft --draft-file <canvas.json> --data-file <changesJsonOrFile> --kind <approval_flow\|logic_flow> [--app-type <appType>] [--selected <nodeIds>] [--output <file>] [--summary-only]` | 离线编译审批流程或集成自动化设计器的草稿修改 |
| `openyida process draft [--draft-file <canvas.json>] [--kind <approval_flow\|logic_flow>] (--outline\|--index\|--inspect <nodeIds>)` |  |
| `openyida process draft` |  |
| `openyida create-process <appType> <formTitle> <fieldsJsonFile> <processDefinitionFile> [--replace] [--json] \| create-process <appType> --formUuid <formUuid> <processDefinitionFile> [--replace] [--json] \| create-process <appType> <formTitle> <fieldsJsonFile> --seed-template [--json] \| create-process <appType> --formUuid <formUuid> --seed-template [--json]` | 创建流程表单（一体化）; 支持加签/转交，配置位于 JSON nodes[].actions.normalActions/appendActions |
| `openyida ai-form-setting <get\|fields\|models\|enable\|disable\|save> <appType> ...` | 管理流程表单 AI 审批提示 |
| `openyida process preview <appType> ...` | 预览流程实例（可视化流程图） |
| `openyida process fields <appType> <formUuid> [--json]` | 检查流程设计器字段加载和子表字段路径 |
| `openyida process action <appType> <formUuid> <processInstId> [options]` | 预览撤回、转交、退回或加签，确认后单次执行并回读 |
| `openyida process edit <appType> <formUuid> [--patch-file <path>] [options]` | 局部编辑审批节点、抄送对象和分支条件 |
| `openyida process change-approver <appType> <formUuid> <nodeId> --from <userId> --to <userId> [options]` | 预览、保存或发布固定审批人替换 |

### 页面配置 & 分享

| 命令 | 说明 |
|------|------|
| `openyida verify-short-url <appType> <formUuid> </o/path\|/s/path>` | 验证短链接 URL |
| `openyida save-share-config <appType> <formUuid> </o/path\|/s/path> <y\|n> [openAuth]` | 保存公开访问 / 分享配置 |
| `openyida get-page-config <appType> <formUuid>` | 查询页面公开访问配置 |
| `openyida externalize-form <appType> <formUuid> [--schema-file file]` | 生成外部开放安全评估和镜像字段方案 |

### 报表

| 命令 | 说明 |
|------|------|
| `openyida create-report <appType> "<name>" <configJsonOrFile> [--check] [--json] [--open\|--no-open]` | 创建宜搭报表 |
| `openyida append-chart <appType> <reportId> <chartsJsonOrFile> [--json] [--open\|--no-open]` | 向已有报表追加图表 |
| `openyida report inspect <appType> <reportId> [--json]` | 只读检查报表运行时绑定摘要 |
| `openyida report datasets <appType> [--keyword <text>] [--page <n>] [--page-size <n>] [--json]` | 分页读取源应用可用的表单数据集 |
| `openyida report fields <appType> <cubeCode> [--json]` | 读取已核实数据集的报表物理字段与日期粒度 |
| `openyida report edit <appType> <reportId> --file <changes.json> [--dry-run] [--confirm-remove <cid,cid>] [--json]` | 按 cid 预览、修改、重排或删除已有原生图表 |
| `openyida report configure <appType> <reportId> <cid> --hide-zero-values <true\|false> [--hide-zero-categories <true\|false>] [--hide-zero-legends <true\|false>] [--dry-run] [--json]` | 配置原生柱状图动态隐藏零值（需显式开启） |

### 连接器

| 命令 | 说明 |
|------|------|
| `openyida connector list` | 列出 HTTP 连接器 |
| `openyida connector create "name" "domain" ...` | 创建连接器 |
| `openyida connector detail <id>` | 查看连接器详情 |
| `openyida connector delete <id> [--force]` | 显示平台手工删除指引（CLI 不执行删除） |
| `openyida connector add-action --operations <file> --connector-id <id>` | 添加执行动作 |
| `openyida connector update-action --connector-id <id> --action <operationId> --query-json JSON --confirm` | 安全更新动作 Query 默认值 |
| `openyida connector list-actions <id>` | 列出执行动作 |
| `openyida connector delete-action <id> <operation-id>` | 删除执行动作 |
| `openyida connector test --connector-id <id> --action <actionId> [--path-json JSON] [--query-json JSON] [--header-json JSON] [--body-json JSON] [--account-id <id>] [--system-token-app <appType>] [--ignore-defaults]` | 测试执行动作 |
| `openyida connector list-connections <id>` | 列出鉴权账号 |
| `openyida connector connection <detail\|update> <connector-id> <connection-id> [--name <name>] [--confirm --interactive] [--json]` | 读取鉴权账号元数据，或通过终端隐藏输入完整替换凭据。 |
| `openyida connector create-connection <id> <name> [--interactive] [--repair-api-key-scheme]` | 创建鉴权账号 |
| `openyida connector smart-create --curl "..."` | 从 cURL 生成脱敏动作草稿（不创建远端资源） |
| `openyida connector parse-api [options]` | 解析接口信息 |
| `openyida connector gen-template [output]` | 生成接口文档模板 |

### 集成 & 钉钉

| 命令 | 说明 |
|------|------|
| `openyida integration create <appType> <formUuid> <flowName> [--spec file.json] [--publish] [--connector-system-token-app <appType>]` | 创建集成自动化逻辑流 |
| `openyida integration update <appType> <formUuid> <processCode> [--remote] [--patch <patch.json>] [--dry-run] [--expect <fingerprint>] [--confirm] [--publish]` | 通过远端原生编译或本地基线局部修改自动化 |
| `openyida integration copy <appType> <formUuid> <processCode> --name <name> [--dry-run]` | 复制自动化，默认停用 |
| `openyida integration rename <appType> <formUuid> <processCode> --name <name> [--dry-run]` | 重命名自动化 |
| `openyida integration delete <appType> <formUuid> <processCode> --confirm [--dry-run]` | 删除已停用的自动化 |
| `openyida integration monitor <appType> [--file monitor.json] [--dry-run] [--json]` | 查询或保存自动化异常监听 |
| `openyida integration list <appType> [--flow-types 1,2,3,5,6] [--form-uuid <uuid>] [--status y\|n] [--json]` | 列出集成自动化逻辑流 |
| `openyida integration enable <appType> <formUuid> <processCode>` | 启用集成自动化逻辑流 |
| `openyida integration disable <appType> <formUuid> <processCode>` | 停用集成自动化逻辑流 |
| `openyida integration check <appType...>` | 检查集成自动化异常运行日志 |
| `openyida integration detail-log <appType> <procInstId> [--json] [--include-params]` | 查看集成自动化运行日志详情 |
| `openyida integration ai-options <appType> [--scope all\|models\|agents] [--agent-ref <ref>] [--json]` | 查询集成自动化 AI 节点可用的模型与智能体目录 |
| `openyida integration verify <appType> <formUuid> <processCode> --source <formInstId> --expect <file> [--run <procInstId>] [--json]` | 核验自动化运行与业务结果 |
| `openyida integration recover <appType> <formUuid> <processCode> --source <formInstId> --expect <file> (--dry-run \| --apply <fingerprint>) [--json]` | 预览或确认恢复失败的自动化 |
| `openyida integration diagnose (--text <text>\|--file <path>\|--rules) [--json]` | 诊断集成自动化故障文本和常见配置坑 |
| `openyida dingtalk-link <url> [--target fullScreen] [--legacy-scheme] [--json]` | 生成钉钉 AppLink / 兼容 dingtalk:// 跳转链接 |

### 工具

| 命令 | 说明 |
|------|------|
| `openyida commands [--json]` | 输出机器可读命令清单 |
| `openyida agent-capabilities [--json] [--summary-json\|--compact]` | 输出 Agent 一次性能力快照 |
| `openyida agent <doctor\|diagnose\|status\|connect\|run\|disconnect\|logout\|logs\|ask-human> [options]` | 连接本地 Agent（Go runtime，开发预览） |
| `openyida copy [--force]` | 复制 project 工作目录 |
| `openyida sample --list [--json]` | 输出代码模板 |
| `openyida sample <skill> <name> [--output <file>] [--var KEY=VALUE ...] [--json]` |  |
| `openyida sample yida-design app-theme [--design-file <file>] [--output <file>] [--json]` |  |
| `openyida sample yida-design application-style --style-id <themeId> [--output <directory>] [--json]` |  |
| `openyida sample yida-design document --spec-file <file> [--output <file>] [--json]` |  |
| `openyida sample yida-app fast-theme-input [--output <file>] [--json]` |  |
| `openyida sample yida-app fast-theme --style-id <themeId> [--primary-color <color>] [--output <file>] [--tokens-file <file>] [--nav-theme light\|dark] [--pop-art-context explicit-request\|showcase] [--check] [--json]` |  |
| `openyida sample yida-app fast-build --spec-file <file> [--output <directory>] [--check] [--json]` |  |
| `openyida sample yida-design theme-preview --theme-ids <ids> --output <file> [--pop-art-context explicit-request\|showcase] [--json]` |  |
| `openyida sample yida-design theme-selector [--json]` |  |
| `openyida doctor [--fix\|--repair] [--production --app <appType>] [--monitor] [--report markdown\|json\|html]` | 环境诊断与自动修复 |
| `openyida doctor --auth [--json] [--probe-auth-store]` |  |
| `openyida db-seq-fix [--fix]` | PostgreSQL Sequence 漂移检测与修复 |
| `openyida formula evaluate <formula\|file> [--schema file] [--contract field-value\|validation-rule\|business-action\|node-expression] [--context form\|validation\|automation\|business] [--target-type NumberField] [--metadata file] [--strict] [--json]` | 静态检查宜搭公式语法和字段引用 |
| `openyida formula check <formula\|file> [--schema file] [--contract field-value\|validation-rule\|business-action\|node-expression] [--context form\|validation\|automation\|business] [--target-type NumberField] [--metadata file] [--strict] [--json]` | 检查公式的写法、字段、参数和类型 |
| `openyida formula contracts [--json]` | 查看公式保存方式和检查范围 |
| `openyida formula functions <appType> [--name IF] [--context form\|validation\|automation\|business] [--output file] [--json]` | 查询宜搭公式函数及参数说明 |
| `openyida formula types <appType> [--component NumberField] [--json]` | 查询公式组件支持的值类型 |
| `openyida formula inspect <appType> <formUuid> [--field fieldId] [--json]` | 查看表单字段已配置的公式 |
| `openyida formula test <appType> <formUuid> [formula\|file] [--data-file file \| --cases file] [--field fieldId] [--timezone-offset minutes] [--context form\|validation] [--binding platform\|numeric-literals] [--expect JSON] [--json]` | 带入数据在宜搭试算公式并核对结果 |
| `openyida update` | 检查并更新到最新版本 |
| `openyida export-conversation [options]` | 导出 AI 对话记录 |
| `openyida feedback <report\|github\|url\|logs\|submit\|dismiss\|status> [options]` | 提交体验反馈、整理本地问题报告及管理提醒 |
| `openyida batch <file>\|--commands "cmd1 ; cmd2" [--concurrency 1..4] [--stop-on-error] [--quiet] [--json]` | 批量执行 OpenYida 命令 |
| `openyida ai <text\|image> [options]` | 调用 AI 文生文和识图能力 |
| `openyida asset <status\|resolve\|sources> [options]` | 检测素材能力 / 解析回填素材 |
| `openyida cdn-config [options]` | 配置 CDN / OSS 上传 |
| `openyida cdn-upload <image-path>` | 上传图片到 CDN |
| `openyida cdn-refresh [options]` | 刷新 CDN 缓存 |

<!-- OPENYIDA_COMMANDS_END -->

### 核验表单权限

`openyida permission-verify` 中的 `hidden` 核对详情页和列表中的字段是否隐藏。要检查加载响应和数据接口是否返回字段值，请在[核验计划](yida-skills/skills/yida-form-permission/references/verify.md)中分别指定预期。

### 个人任务与流程进度

通过 `openyida data query tasks <appType> --type todo --normalized` 查询应用内个人待办；`created`、`done`、`cc` 分别查询我创建的、我已处理和抄送我的。执行 `openyida task-center capabilities --json` 查看支持的筛选和页面配置示例。

默认 `app-v1` 保留原查询行为。显式选择 `--transport app-query` 可使用更多服务端筛选，查询始终限定目标应用：`--originators '["USER_ID"]'` 支持一位发起人，`--process-codes '["PROCESS_CODE"]'` 选择流程，日期端点使用毫秒时间戳。各任务类别可用字段以能力查询为准，不支持的字段在请求前报错。通过 `openyida task-center options <appType> --type originators|processes|forms --keyword 关键词 --json` 查询可读候选项，不会静默退回无筛选查询。

明确选择自定义待办页面后，执行 `openyida task-center scaffold --spec <配置.json> --output <新文件.canvas.jsx>`。配置需要记录该选择并引用应用现有设计文件。生成页面沿用应用主题，读取当前访问者的任务，办理时打开原生页面；`embedded` 模式可作为既有工作台中的任务区块。生成后按常规流程编译和发布。

页面配置可显式设置 `transport: "app-query"` 与分类初始筛选，如 `filters: { "todo": { "originators": ["USER_ID"] } }`。生成页面包含与 CLI 相同的 `filterSchema`、`normalizeFilters`、任务加载及候选项查询辅助函数。

`task-center count <appType> --type todo --transport app-query --filters-json '{"keyword":"采购"}' --json` 只读取一页一条及匹配条件的服务端总数，未知总数保留为 `null`。`task-center inspect <appType> --process-inst-id <id> [--form-uuid <id>] [--history] [--task-id <id>] --json` 读取有权查看的关联流程及可选历史，区分本人处理、指定任务及流程最终结果。只读命令不创建自定义页面，也不要求选择自定义实现。

装配只选择所需任务类别、`fields` 和 `filterFields`，默认单个待办列表；`view: "progress", mode: "embedded"` 提供既有业务详情的审批进度组件，传入真实关联 `processInstanceId`。审批历史和行展开按需启用，配置与接入示例见[流程任务能力](yida-skills/skills/yida-canvas-data-binding/references/workflow-capabilities.md)。

### 连接本地 Agent

在宜搭网页中使用本机已安装的 Qoder 或 Codex CLI 执行任务。目前支持 macOS 和 Windows；普通 OpenYida CLI 仍支持 Linux。

先检查本机环境，再按宜搭网页提示完成连接：

```bash
openyida agent doctor --json
```

连接成功后服务会在后台运行，可通过 `openyida agent status` 查看状态、`openyida agent logs` 查看日志，使用 `openyida agent disconnect` 断开连接。电脑重启后，执行 `openyida agent run` 重新上线。

## Agent Skills

`yida-skills/` 是 OpenYida 的 Agent 技能源码目录：

| 路径 | 说明 |
|------|------|
| `yida-skills/SKILL.md` | 技能入口和路由索引 |
| `yida-skills/skills/<skill-name>/SKILL.md` | 每个子技能的独立说明 |
| `yida-skills/references/` | 跨技能共享参考文档 |

QwenWork（千问办公）使用用户级全局 skill 目录：`~/.qwenworkcn/skills/yida-skills/`；未检测到 `~/.qwenworkcn` 时跳过。

新 Qoder 与 Qoder IDE 共享用户级 `~/.qoder/skills/yida-skills/` 目录；QoderWork 是独立产品，继续使用 `~/.qoderwork/skills/yida-skills/`。

## 开发与校验

首次运行全量测试或 CodeApp 测试前，执行 `npm run setup:code-app` 安装脚手架的依赖。脚手架锁文件变化后重新执行。单独测试其他 CLI 功能时可以跳过这一步。

```bash
npm test
npm run check:skills
npm run check:ci
```

真实环境 E2E 需要明确打开：

```bash
OPENYIDA_E2E=1 npm run test:e2e:real
OPENYIDA_E2E=1 npm run test:e2e:real:full
```

Skill 路由和生成质量评测：

```bash
npm run eval:routing
OPENYIDA_E2E=1 npm run eval:e2e -- --skill yida-dashboard --screenshot
OPENYIDA_E2E=1 npm run eval:generate -- --screenshot
npm run eval:replay -- --report <generation-report.json> --scenario <scenario.json> --app-type APP_XXX
npm run eval:dashboard
```

## 完整问办会话

先复用已确认的应用 ID；只有名称时使用 `openyida app-list --keyword "<名称>" --size 100 --json` 定位应用，多候选先请用户选择。执行 `openyida ask initialize-yida-app --data '{"app_type":"APP_EXAMPLE"}' --json` 并确认就绪后，使用 `openyida ask question "<原始问题>" --app APP_EXAMPLE --progress --json`。连续追问携带 `--session`。

`ask status/result/cancel` 管理已有运行；`ask reply` 回复澄清或明确同意、拒绝业务提案；`ask upload --file` 上传附件（最大 12 MiB）；`ask report-link --resource` 获取 HTML 报告授权链接。公开回复进度输出到 stderr，最终 JSON 输出到 stdout。已返回可用完成结果时直接交付；超时或断线时恢复原会话，不重复提交问题或办理动作。原子操作与参数使用 `ask capabilities` 查询。

## 贡献

新增 CLI 命令时，同步更新命令路由、README 命令说明和相关 skill。修改技能结构后运行：

```bash
npm run check:skills
```

更多说明见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 许可证

[MIT](./LICENSE)
