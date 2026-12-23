# CodeApp 送测、恢复与正式发布

## 保存与送测

在本轮已有源码目录调用 `openyida code-workspace sync-test APP_ID ./code-app --json`。它保存源码、编译上传、创建或复用测试版本、确认 DRAFT 并保存/回读构建绑定；成功回执中的 testUrl 是本轮入口。检查 sourceSnapshotId/revision、buildId、testReadbackVerified 与 testSource，不把 buildUploaded 单独当成已可运行。

同一源码已在测试或线上生效时可复用已有构建。testSource=online 表示该源码已正式发布；draft 表示测试候选。源码与公共组件目录同轮改动时支持 --module-changes，按新快照重新构建；React 19、依赖和上下文兼容需单独核实，defaultInstall 不是兼容性证明。组件目录操作详见 [源码工作区](../../yida-code-workspace/SKILL.md)。

## 失败与恢复

| 情况 | 下一步 |
| --- | --- |
| 类型、依赖或 ABI 校验失败 | 修同一工程，不改受控锁、降级 React 或另建应用；只使用已有能力 |
| 上传返回非 JSON 或安全检查拦截 | 按 stage 区分源码保存（saveDraft、savePatch）与构建登记（registerBuild）。用 current 核对源码快照，保留本地工程。报告已完成步骤、失败接口及可用的请求标识。若 retryable=false，停止本轮写入，不反复安装依赖、重建测试版本或切换构建方式。问题解除后在原目录执行 sync-test。 |
| 保存、上传或绑定失败 | 保留目录与回执，先核实已保存的快照/构建，再重跑同一轮；匹配产物可以复用 |
| 写入结果未知 | 回读服务端状态，不盲目重复创建模块或应用 |
| revision 冲突 | 保留全部本地修改，将当前快照拉到新目录再比较合并 |
| 缺宿主能力/服务端入口 | 明确停止该模块，保留导航/重试；不回退 mock 或改用不同权限的数据查询 |
| 已送测但挂载/交互失败 | 从实际 testUrl 查运行错误、布局和请求结果，修复后重新送测同一资源 |

本地模拟预览仅验证源码、布局和受控状态，不能证明当前组织权限、真实接口或服务端异步任务通过。浏览器不可用时报告未验证范围，不能把 CLI runtimeVerified=false 改写成已验证。

## 正式发布

testSource=draft 时向发布人展示测试版本、构建 ID 和发布标识，用 adminUrl 的管理页确认。需要代发布时，使用管理页针对同一候选签发的确认令牌，文件保存在源码目录外：

```bash
openyida code-workspace publish-tested APP_ID --draft-version ACTUAL_DRAFT --build-id SAVED_BUILD_ID --publish-id STABLE_PUBLISH_ID --confirmation-token-file /path/to/private/confirmation.token --json
```

三项标识取自本次 sync-test 回读；候选变化或令牌失效时重新展示并取得确认，不在发布时改代码或另编译一份产物。发布后用实际正式地址验证挂载。回滚在管理页选择历史正式版本，线上构建与源码一起恢复；之后将当前源码拉到新目录再开发，不用旧目录覆盖恢复头。
