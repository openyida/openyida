# 应用代码 Node 构建器

`code-workspace build` 先读取当前源码和冻结配方，校验已生成产物的输入身份及每个文件的摘要。有匹配产物时直接复用；否则探测当前 Node、编译器、临时文件写入和 npm 能力，就地构建。只有环境错误转到匹配的服务端构建器，一次失败直接返回，不在多个环境之间循环。

本地、云端 Agent 与服务端使用同一个 `lib/code-workspace/build.js`。构建身份包含全部源码文件、依赖锁、冻结配方、运行协议和构建器文件摘要。第三方包使用 package-lock.json 固定内容，执行 `npm ci --ignore-scripts`，平台库继续引用宿主运行时。服务端不接收工程 .npmrc 或本地凭证。

## 服务端接入

临时构建函数使用与 CLI 相同源码版本、esbuild 版本和 Node 运行条件。它需要当前 OpenYida 包以及 FC 的 `ali-oss` SDK 层。函数入口将事件交给 `require('openyida/lib/code-workspace/fc-build-handler').createBuildHandler()` 返回的异步处理函数，并将返回对象序列化为 JSON。

部署时将 `code.workspace.temporary-build.fc-function` 配为这个独立函数名。空配置返回不可用，不调用原来的历史恢复函数；账户、区域、调用角色与限定版本沿用现有 FC 路由配置。原 `recoverApproved` 的函数和批准产物恢复路径保持原状。

Tianshu 提供以下应用管理员接口：

- `buildCapabilities`：返回实际 worker 的协议、构建器摘要、编译器版本和运行协议。CLI 不匹配时停止，上传前就报错。
- `buildTemporary`：接收完整临时源码、冻结配方及输入摘要。源码写入独立临时前缀，委托仅允许读取本次输入、写入本次 ZIP 的 OSS 会话，再检查实际产物回执。
- `downloadTemporaryBuild`：按当前应用权限和有效期读取本次产物，并校验大小与摘要。

这些接口不调用 saveDraft、savePatch、registerBuild，不推进源码 revision 或应用测试版本。源码草稿和应用测试版本绑定继续使用各自现有接口。CLI 可将同一份已校验产物绑定到本地已保存源码，生成正式登记清单，产物字节不重新编译。

临时回执有效期为 30 分钟。部署环境应为临时对象配置清理策略；独立预览记录、previewId、页面入口和跨页导航由预览链路衔接。构建成功仅说明编译完成，页面运行仍需真实预览确认。

## 浏览器与 WebView

共享 SDK 的 `prepareTemporaryBuildInput`、`buildCapabilities`、`buildTemporary` 和 `downloadTemporaryBuild` 可在没有 Node 进程桥的宿主使用。它们冻结同一份输入并验证下载内容，不另外实现 npm 编译器。仅仅在机器上安装 Node 不代表页面可以启动它；接入进程桥的宿主仍需实际探测能力。
