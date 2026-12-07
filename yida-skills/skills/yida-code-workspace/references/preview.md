# 应用代码预览与保存

应用预览复用应用草稿、页面资源和原工作台 VM。预览链接只区分访问上下文，没有独立的预览文件存储、有效期或运行确认票据。代码预览沿用当前账号的应用权限和业务数据权限。

## 构建和预览

读取应用工作区并修改本地文件后：

```bash
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace app-preview APP_ID ./workspace --json
```

`build` 优先复用已校验产物，再选择本地或服务端构建。`app-preview` 保存当前源码草稿，登记同一份构建，将引用写入已有应用草稿，返回 `url`、逐页 `pageUrls`、`previewId` 和 `sourceDigest`。这一步不发布应用。向使用者展示可点击的预览链接即可，无需选择技术版本。

预览通过原工作台加载页面：有草稿资源时读取草稿 Schema 和构建，没有草稿覆盖时继续原加载流程。同应用的菜单、页面链接、前进后退、刷新和新窗口保持预览上下文。跨应用和外部链接沿用原地址。切页不重新构建。

历史 JSX 页面可用 `--bindings bindings.json` 指定页面到节点、入口的映射，例如 `{"FORM_ID":{"nodeId":"home"}}`。绑定通过原页面服务写入应用草稿。

新页面可用 `--schema-patches pages.json` 提供以 `FORM-PREVIEW-唯一后缀` 为键的 Schema；其中 Canvas 引用本工作区的已构建入口。原页面服务创建未发布资源，将页面、导航和代码引用放入同一应用草稿。页面 ID 和代码中的链接保持一致。同名被其他资源占用时停止。

## 检查和保存

打开受影响页面，检查布局、交互、主题和导航。共享模块修改后应检查相关页面。源码再次修改时重新预览；无需收集逐入口运行票据。

按用户授权保存预览中的代码：

```bash
openyida code-workspace save-preview APP_ID ./workspace --preview-id PREVIEW_ID --source-digest SOURCE_DIGEST --json
```

命令核对本地源码、当前草稿和已登记构建，直接复用预览时的引用，不重复保存源码、构建或上传预览文件。其他编辑覆盖了草稿时需重新预览。网络响应丢失时读取相同引用核实结果。

测试环境关闭时，保存后本次应用代码、页面和导航直接生效，并回读在线版本。测试环境开启时保留原测试草稿语义，再按用户要求发布：

```bash
openyida code-workspace publish-application APP_ID --json
```

发布读取已保存引用，不重新编译。不会自动开启测试开关。管理端同样采用“预览 → 保存”流程。

兼容命令 `confirm-preview` 只核对当前源码是否仍匹配草稿，不签发确认票据，也不是保存前置步骤。`preview` 仍为本地预览；单独使用 `push` 只保存源码，`register` 只登记构建。发布读回与真实页面运行验收分别记录。
