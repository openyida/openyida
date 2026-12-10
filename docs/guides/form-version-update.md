# 历史普通表单记录与新增字段

发布新的表单 Schema 不代表历史记录已升级。普通更新默认保留历史版本；仅更新已有字段时，不必升级。CLI 不批量升级其他历史记录。

先确认新增字段已进入已发布表单。`create-form update` 或 `get-schema` 的设计结构中出现字段，不证明它已发布；`--use-latest-version y` 只请求升级指定实例，不会发布表单或应用草稿。新增字段仍在草稿时，原生编辑结构可能没有该字段，预检会以 `DATA_FORM_FIELDS_NOT_EDITABLE` / `unknown_or_misplaced_field` 停止，且 `mutationPerformed=false`。不要将该原因直接解释为账号字段权限不足，也不要绕过预检。

用 `get-form-config <appType> <formUuid> --json` 核对 `config.formStatus` 和已发布的 `config.version`，结合原生编辑结构及应用版本确认目标字段的发布状态。`ONLINE` 表单也可以存在尚未发布的设计改动，不能只看状态。需要发布时，另按[应用草稿版本管理](../../yida-skills/skills/yida-app-version/SKILL.md)确认整个应用的影响范围；未经授权不发布其他草稿。发布后再执行本次已获授权的单实例更新，并核对字段和版本回读。

需要给指定历史记录写入后来新增的字段时，由用户显式选择：

```sh
openyida data update form <appType> --form-uuid <formUuid> --inst-id <formInstId> \
  --expect-form-name <真实名称> --expect-form-type receipt \
  --data-file .cache/openyida/patch.json --use-latest-version y --json
```

`--use-latest-version` 只接受 `y` 或 `n`。不传或传 `n` 时，不请求升级；若可读的历史实例组件清单明确缺少本次提交的顶层字段或子表叶子字段，CLI 返回 `DATA_FORM_UPGRADE_CHOICE_REQUIRED`，在写入前要求明确选择。已有空字段按组件清单识别，不会仅凭 formData 缺值就认定为新字段。空子表可能在两种历史投影中都被省略：只有记录版本与原生编辑 Schema 版本一致时，才能按当前定义填写其已有字段；子表历史清单不可读且无法确认同版时，返回 `DATA_FORM_UPGRADE_CHOICE_UNVERIFIED`、保持零写入，由用户明确选择是否升级。

选择 `y` 后，CLI 自动开启写前 Schema 校验和写后回读，即使没有额外传 `--verify-write`。写前读取已发布版本，并与当前记录的原生编辑 Schema 版本核对；通过记录与字段权限检查后，用原生单记录编辑接口发送一次 POST，明确指定版本和 `gmtModified` 乐观锁，只传本次补丁。写后必须证明实例版本达到写前观察到的版本、提交字段真实持久化。回读不一致返回非零及 `READBACK_VERSION_MISMATCH` 或字段问题，保留原实例 ID、`mutationAccepted` 和不可自动重试状态。请求升级不等于平台已经升级成功。

原生 DataMap 转换器会跳过 `null`，因此升级补丁含明确 `null` 时，CLI 写前拒绝整次操作，避免把清空意图静默忽略；可按字段支持的格式使用空字符串、空数组，或使用原生编辑器。其他字段值仍须通过既有类型与权限检查。

旧版 `updateFormData` 的 `useLatestVersion=y` 在真实对照中曾出现外层成功但未升级；GET、`true` 或额外 `formUuid` 也不能作为通用修复。不升级的常规更新沿用旧接口；显式升级采用上述原生单实例契约。并发冲突或失败后不自动重发、不回退旧接口，不调用运维批量迁移接口。版本或数据无法确认时，应先只读核对原记录及表单版本，再决定后续恢复。

## 清空已有主表日期并保留原版本

```sh
openyida data update form <appType> --form-uuid <formUuid> --inst-id <formInstId> \
  --expect-form-name <真实名称> --expect-form-type receipt \
  --data-json '{"dateField_xxx":null}' --json
```

用真正的 JSON `null` 单独提交已有主表 `DateField`。CLI 验证记录和字段权限、非必填校验及可读原始组件清单，使用原生 `editFormData` 的单字段组件补丁，携带原 `version` 和 `gmtModified`，避免忽略空值或因全局 `ignoreEmpty=n` 影响未提交字段。

清空后必须回读日期为空、实例版本不变及其他返回的原生字段不变，即使未传 `--verify-write`。`readbackVerified=true` 才表示核验通过；`verification.scope=returned_native_fields`，`preservedFields` 列出实际比对的其他字段，不声称验证了隐藏或未返回的数据。服务端业务规则仍会执行，导致其他字段变化时返回不一致并保留实例 ID，不自动回滚或重复提交。

多个主表日期可一起清空；必填日期、子表日期、混合其他字段更新或同时升级版本会在写前拒绝。其他字段更新或升级需按用户授权独立处理，不删去清空字段后擅自继续原补丁。自定义页面的 SDK 是独立调用链，此 CLI 能力不改变 `this.utils.yida.updateFormData` 的服务端行为。
