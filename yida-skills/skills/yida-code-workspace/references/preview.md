# 应用代码预览与源码保存

已有应用修改代码时，先确认是否需要生成临时应用预览链接。预览使用固定基础版本的页面副本，不修改线上页面、源码草稿或应用测试版本。代码预览沿用当前账号的应用权限和业务数据权限。

## 构建和预览

先读取应用工作区，再修改本地文件。使用当前应用真实的固定版本号生成预览：

```bash
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace app-preview APP_ID ./workspace --base-version VERSION --json
```

`build` 优先复用已校验产物，再选择本地或服务端构建。`app-preview` 上传同一份源码与已编译字节，返回 `url`、逐页 `pageUrls`、`previewId`、`sourceDigest` 和有效期。向使用者展示可点击的应用预览链接即可。

预览有效期为 30 分钟。同应用的页面链接、菜单、刷新、新窗口和复制链接会继续使用相同预览。跨应用和外部链接沿用原地址。基础页面的数据源、事件和卡片配置保留。

历史 JSX 页面可通过 `--bindings bindings.json` 指定页面 ID 到节点 ID、入口 ID 的映射，例如 `{"FORM_ID":{"nodeId":"home"}}`。替换仅作用于预览副本。

新页面可通过 `--schema-patches pages.json` 提供临时 Schema。文件是以 `FORM-PREVIEW-名称` 为键的 Schema 对象；Schema 中的 Canvas 使用本工作区和已构建入口。临时页面不创建正式页面，保存源码也不持久化页面结构。正式建页、迁移和版本冲突仍走对应页面操作。

## 逐入口检查和保存

打开受影响页面，检查实际布局、交互、主题和导航。共享模块修改后，需要检查所有页面入口；当前一页成功不能代替其他入口。运行错误、超时、预览过期或源码再次修改都会阻止确认。

用户确认后，使用预览返回的源码摘要保存：

```bash
openyida code-workspace save-preview APP_ID ./workspace --preview-id PREVIEW_ID --source-digest SOURCE_DIGEST --json
```

此命令先核对当前源码、不可变构建和逐入口运行结果，再保存源码草稿，将同一份产物字节登记到新源码快照。它不重新编译，也不绑定应用测试 DRAFT 或发布应用。

管理端应用代码页同样提供独立预览和“保存源码草稿”。进入编辑、生成预览和保存源码不要求开启应用测试环境。提交应用版本和发布继续执行现有版本、权限和回读条件；源码已保存不代表应用版本已提交或已发布。

用户不选择实际预览时，可以构建和检查后按授权使用现有 `push`、`register` 保存源码与构建；应明确记录未进行页面运行验收。
