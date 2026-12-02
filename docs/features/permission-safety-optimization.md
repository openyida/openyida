# 权限安全检查与回归记录

这份记录保留 2026 年 8 月的权限安全回归和一次真实表单权限验证。当前命令与配置用法见 [表单权限](../../yida-skills/skills/yida-form-permission/SKILL.md)、[应用管理员](../../yida-skills/skills/yida-app-permission/SKILL.md)、[平台权限](../../yida-skills/skills/yida-corp-manager/SKILL.md) 和 [页面设置](../../yida-skills/skills/yida-page-config/SKILL.md)。

## 权限检查

| 检查项 | 实现 |
|------|----------|
| 唯一权限组更新 | `lib/permission/save-permission.js`：限制 role 枚举；匹配数不是 1 或查询返回满 20 条时列出名称/UUID 并零写入 |
| 未知操作键保护 | 更新 action-permission 前解析目标组 `operatePermit`；存在白名单外键时拒绝该维度修改，其他维度原样保留 |
| 成员替换安全 | 解析完整 `roleData`；展示 before/after 与会丢失的角色类型；复合角色替换要求显式确认；未修改成员时原样透传 |
| 写前结构校验 | 校验操作集、数据 rule、CUSTOM_DEPARTMENT、FORMULA 和当前可验证的矩阵选择一致性 |
| 页面短链保留和验证 | `lib/page-config/save-share-config.js`：保存前查询，构建同时包含当前 `/o/`、`/s/` 状态的载荷，保存后重查并严格比对目标 URL |
| 应用/平台管理员验证 | `lib/app-permission/app-permission.js`、`lib/corp-manager/`：写前读取 before，写后读取 after；成员或通讯录开关不一致时失败关闭 |
| 权限事实修正 | 四份 `yida-*-permission/page-config` SKILL.md：修正接口模型、角色语义、字段权限、20 条查询边界、`/o/` `/s/` 与 openAuth 能力边界 |
| 统一技能流程 | 四份 SKILL.md 明确“查询 → before/after 差异预览 → 用户确认 → 写入 → 重查验证” |

## 读写行为

### 表单权限更新

`CLI 参数 → 静态校验 → 查询 FORM_PACKAGE_VIEW 前 20 个权限组 → 按 DEFAULT/MANAGER/MATRIX 匹配 → 要求恰好 1 个 → 生成 before/after → 危险成员替换确认校验 → 保存完整包 → Agent 重跑 get-permission 并按 packageUuid 验证目标维度`

新增权限组仍固定写入 `FORM_PACKAGE_VIEW`。更新时只修改用户指定的维度，其余服务端字段保持原始序列化值。

### 页面配置更新

`CLI 参数 → 格式校验 → 查询当前 share config → 合并目标 /o/ 或 /s/ 与另一类现有值 → 保存 → 再次查询 → 比对目标 URL 和开关 → 输出 before/after`

### 当时的真实权限测试

`runId/registry 落盘 → 读取冻结的 ownership 规则 → 扫描非 residual 目标 → 唯一权限组 exact readback → 保存 before 原始证据与脱敏 hash → 记录 owned change → CLI 单次 action-permission 变更 → packageUuid exact readback → 证明只变更 owned 维度 → 再读并证明 mutated ownership → 仅恢复 operatePermit → restore exact readback → manifest/registry 收口`

目标选择只使用现有应用/表单，不创建资源；显式排除流程 29 项和集成 6 项 residual 记录的 app/form/process/integration 标识。排除证据不完整或无候选时 fail-closed。

## 失败与恢复

- role 非法、目标为 0 个或多个：抛出可识别 CLI 错误，列出当前匹配候选名称/UUID，不调用保存接口。
- 查询返回满 20 条：无法证明下一页没有同 role 权限组，列出当前页名称/UUID 并零写入。
- action-permission 目标组包含未知操作键：拒绝 action 维度写入；用户可改为只修改其他维度，未知键保持原样。
- 成员替换会删除复合角色且缺少显式确认：输出会丢失的角色条目并零写入；用户确认后用同一命令加确认参数重试。
- 写前数据或矩阵校验失败：参数错误，零远端写入。
- 保存接口失败：保留查询到的 before 状态并报告失败，不宣称完成。
- 写后重查失败或实际值不匹配：返回验证失败，报告 expected/actual；不自动进行第二次写入。
- 修改 `/s/` 时若当前 `/o/` 的授权配置未随查询返回：无法证明完整保留，保存前失败关闭。
- 阶段 B 在目标唯一性、before 原值、非 owned 指纹或 residual 排除任一无法证明时：不执行真实写入。
- CLI 返回失败或写后验证失败：仍进行一次 readback 判定 owned mutation 是否已落盘；只有指纹精确匹配本轮 mutated 值才恢复。
- restore 前发现 owned 维度被第三方改动：禁止覆盖，标记 `restore_blocked`，保留脱敏证据交给人工处理。
- restore 请求或 restore readback 失败：主流程失败，registry/manifest 保留 owned 维度指纹与失败阶段；不触碰其他 E2E residual。

## 当时的验证结果

- 相关 Jest：9 个 suite、129 个 test 全部通过；阶段 B runner 共 9 个用例，新增覆盖 mutate 回调执行前 manifest 已存在且包含目标/样本/资源数/ownership 的 pre-write 状态，以及 runner-owned 元数据无法证明时 restore 零写入；其余覆盖 runId、deterministic residual 排除、缺失 `packageType` 的稳定查询语义、单键变更、exact readback、owned restore、before 漂移零写入和并发 ownership 丢失禁止覆盖。
- touched JS：逐文件 `node --check` 全部通过；`git diff --check` 通过。
- `npm run check:syntax`：使用统一 owner worktree 已安装的同版本依赖运行，355 个 JavaScript 文件全部通过。
- 目标文件 ESLint：`scripts/e2e-real/permission/runner.js`、冻结 `cleanup.js`、runner test 与 `save-permission.js` 零 warning/error。
- `check:structure`、`check:commands`、`check:docs`、`check:release-risks`：均通过；release risk 仅保留仓库既有 2 条跨端提醒，与本变更无关。
- `npm run check:skills` 通过。
- `npm run check:i18n`：棘轮校验通过；本次新增权限安全文案已补齐 zh/en，英文 key 无缺失，其余 10 种可选语言按现有“当前语言 → en → zh”链路 fallback，校验器保留 warning 但无新增棘轮失败。
- 真实 E2E registry：`project/.cache/e2e-real/permission/OY_PERM_20260825023934552_176f1c/registry.json`；manifest：同目录 `acceptance-manifest.json`。两者仅含目标 fingerprint、计数与证据路径，原始 before/mutated/restored 证据仅保留在 ignored 本地 artifact。
- 真实 E2E 结果：`created=0`、`mutated=1`、`restored=1`；mutation exact readback、restore exact readback、独立 restore readback 全部通过，owned residual `0`、unrelated residual touched `0`。
- residual/sensitive scan：流程 29 项、集成 6 项计数在运行后未变，11 个流程 registry 源与 1 个集成 registry 在本轮运行期间修改数为 0；manifest/registry 禁止敏感键命中数为 0。
