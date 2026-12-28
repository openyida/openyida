# 预览应用，确认后再保存

只想在本机看效果，用 [preview](tools.md)。需要应用链接时，用下面的流程。预览沿用当前账号的应用权限和数据权限。

## 1. 准备工程

先查 `capabilities`。已有工程用 `prepare` 和 `prepare-status` 确认就绪。下文的 APP_ID 和 ./workspace 分别替换成实际应用编码和同一个工程目录。

- 已有工程只改源码文件时，直接构建。预览会自动保存变更，不必先执行一次 `push`。
- 用 `init` 新建的工程没有远端版本记录。确认远端确实没有源码后，先执行 `openyida code-workspace push APP_ID ./workspace --expected-revision 0 --json`，再构建。版本冲突时保留本地文件，拉到新目录比较。
- 新增、修改或删除公共组件目录项时，先按[组件保存步骤](../SKILL.md)用 `push --module-changes` 提交目录和源码，再构建。
- 测试环境已开启时，先执行 `openyida code-workspace start-test APP_ID --json`，让当前账号参与本轮测试。切换测试版本或退出测试后需要重新加入。测试环境关闭时跳过，不更改开关。

## 2. 生成应用链接

```bash
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace app-preview APP_ID ./workspace --json
```

`build` 优先复用校验通过的产物，需要时在本机或服务端编译。如果构建时指定了 `--build-dir`，预览时传同一个目录。`app-preview` 保存源码、登记构建，暂存当前操作者待确认的页面改动。它可以准备草稿基线，但不会把这些页面改动和构建绑定应用到待发布的草稿。

需要改页面时，把以下选项加到 `app-preview`。把参数文件放在源码目录外。

- 已有页面加 `--bindings ./bindings.json`。示例 `{"FORM_ID":{"NODE_ID":"home"}}`。替换成实际页面 ID、Canvas 或 Jsx 节点 ID 和构建入口。
- 新页面加 `--schema-patches ./pages.json`。键为 `FORM-PREVIEW-` 加 1 至 64 位字母、数字、下划线或短横线。值为包含 `pages` 数组的页面 Schema，Canvas 引用当前工作区的实际入口。保存沿用预览页面 ID。

在宜搭工作台优先通过平台预览入口展示效果，未核实右侧内容时，不得宣称右侧已更新。独立使用或用户需要链接时，向用户展示 `url` 和受影响页面的 `pageUrls`。检查主题、数据、交互和跨页导航。共享组件变更要检查所有引用页。预览沿用工作台，应用内跳转保留预览上下文，外部链接沿用原地址。

**用户只要预览时到此停止。** 此时 `sourceDraftSaved=true`、`applicationSaved=false`、`published=false`。取消预览不会撤销已保存的源码。保留这次返回的 `previewId`、`sourceDigest` 和 `buildId`。`previewId` 对应草稿版本，不能单独用它判断是哪次构建。

## 3. 按授权保存同一份预览

将下面两个参数替换为上一步同一次响应中的 `previewId` 和 `sourceDigest`。源码或页面映射改过就重新预览。兼容命令 `confirm-preview` 只检查源码，不执行保存，也无需先运行。

```bash
openyida code-workspace save-preview APP_ID ./workspace --preview-id PREVIEW_ID --source-digest SOURCE_DIGEST --json
```

核对 `applicationSaved=true`，源码快照和构建与预览一致。命令复用原构建，不重新上传。

| 测试环境 | 应看到的结果 | 接下来做什么 |
|---|---|---|
| 关闭 | `effective=true`，回读在线版本一致 | 保存立即生效，以普通身份核对正式页面，无需再发布 |
| 开启 | `TEST_SAVED`、`effective=false` | 只更新测试草稿。正式访问保持上一版，先验收测试页面 |

只有用户要求正式发布已保存的测试草稿时，才执行 `openyida code-workspace publish-application APP_ID --json`。该命令读取应用当前保存的引用。发布前核对草稿范围，发布后核对在线版本，退出测试并验证正式访问和跨页跳转。

## 4. 遇到异常

- 缺少测试身份时先确认测试开关。已开启才执行 `start-test`，再重试预览。
- 源码版本、草稿、开关或构建发生变化时保留本地工程，核对最新状态并重新预览。
- 保存响应丢失时，命令会尝试回读。结果仍不明或回执不符时停止写入，先核实应用版本和构建。不要重复保存或补发正式发布。
