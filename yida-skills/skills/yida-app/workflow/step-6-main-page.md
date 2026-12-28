# Step 6：创建或复用主页面

Fast 按 [阶段输入映射](../references/fast-context.md) 直接使用已确认需求、真实回执和 app_theme.css，无创建前 JSON/方案门槛；下文 PRD/design.md 输入与相关文档检查只适用于 Plan/已有文档流程。Fast 不补写这些文件，业务实施与验收标准相同。


按 [访问态入口契约](../references/entry-navigation.md) 创建或复用 PRD 明确需要的 display 页面。管理端可以直接使用原生管理列表，无首页需求时跳过本步骤和无源码任务的 Step 7，不为凑齐流程创建首页。

## 输入

- 真实 `appType`；
- Step 1 解析出的 page context；
- PRD 中的主页面、首页、工作台或门户门面需求；
- 当前 auth snapshot 的 `corpId`。

## 操作

主入口叫“门户”“首页”或“工作台”时，默认按自定义页面处理。用户明确要求宜搭原生门户或明确排除用自定义页面做门户时，通过 `use_skill("yida-create-portal", "创建或复用宜搭原生门户")` 处理该页，并交付门户设计器与访问入口。以下自定义页面步骤用于 display 页面。

数字大屏、数据大屏、驾驶舱和投屏监控同样默认创建或复用 display 自定义页面，加载 `yida-dashboard` 组织分析内容。仅在用户明确要求宜搭原生大屏时加载 `yida-datav`，选择原生承载，并先核实平台能力与操作入口。

普通应用新建或修改自定义展示页时，取得 appType 后先加载 `yida-code-workspace`，执行 `openyida code-workspace capabilities APP_ID --json`，再决定源码结构。即使只做一个页面也要检查。返回 `enabled: true` 时，新页面默认使用多文件工作区，已有 V2 绑定继续使用工作区。仅明确返回 `CODE_WORKSPACE_DISABLED` 且无 V2 绑定时，新页面才走单文件。检查失败先处理原错误，已有 V2 页面禁止降级。

能力开放的新页面先用 `--schema-patches` 预览，确认保存取得真实页面后再配置导航，不提前执行创建或写入导航。已有页面复用真实 ID。

1. 已有页面 URL、`formUuid` 或已绑定 display 页面 → 直接作为主页面，不执行 `use_skill("yida-create-page")`。
2. PRD 明确需要自定义业务页面、该页缺失，能力明确未开放且 Step 1 允许创建 → 执行 `use_skill("yida-create-page", "创建主入口自定义页面")`。
3. 创建页面前核对 PRD/resource context 与 auth snapshot 的 `corpId`。
4. `corpId` 不一致 → 先确认重新登录到目标组织，或确认在当前组织继续。
5. 创建 display 页面后记录真实主页面 `formUuid`。
6. 已确定面向前台用户的自定义页面（如 `entryRecommendation.entries[].role=service`），默认作为独立页面交付，即使遗漏 `entryMode` 也按业务用途补齐为 `standalone`，不要求用户再选择开关。PRD 的应用工作区采用自定义导航，或该页已确定 `entryMode=standalone` / 页面隐藏导航时，取得真实 `formUuid` 后立即执行 `openyida update-form-config <appType> <formUuid> false "<页面标题>"` 并 `get-form-config --json` 回读 `renderNav=false`；已有页面按同样规则处理，配置已正确则不重复写入。该任务与 Step 7 的源码开发并行，不等待代码或发布完成。使用持久化配置，不在自定义页 URL 中追加 `isRenderNav=false`。用户明确要求保留平台导航、普通后台内容页和无关页面局部修改沿用其已有边界。
7. 将页面导航配置结果交给 Step 8 做发布后核对。其余自定义页面同样在各自创建/复用成功后配置，不只处理主页面。

同一 sceneKey 的前台业务视图共用一个自定义页面；将全部视图交给 Step 7 实现。

## 产出

- 主页面 display `formUuid`；
- 页面来源：显式页面、绑定页面、workspace cache、会话历史或本轮新建；
- `corpId` 核对结果。

## Checklist

- [ ] 已确认不会重复创建主页面；
- [ ] 已拿到本轮需要的真实 display `formUuid`；无需自定义页面时已记录跳过；
- [ ] 创建或发布前已核对 `corpId`；
- [ ] `corpId` 不一致时已等待用户确认。

## 下一步

→ [Step 7：编写或更新页面](step-7-page-code.md)
