# 应用代码构建

`code-workspace build` 校验源码、依赖锁和构建配置，先复用输入及文件摘要匹配的已有产物；没有可复用产物时，使用当前环境的 Node 和编译器构建。只有环境问题才尝试匹配的服务端构建器，语法、入口和依赖配置错误直接返回。

```bash
openyida code-workspace build APP_ID ./workspace --json
openyida code-workspace build APP_ID ./workspace --build-location local --json
openyida code-workspace build APP_ID ./workspace --build-location server --json
```

`--build-location` 默认为 `auto`。`local` 限定本地构建；`server` 要求当前环境提供匹配的构建器、编译器版本和运行协议，不可用时返回明确错误。服务端编译使用临时输入与下载回执，其有效期以实际回执为准，不能将其作为应用预览链接或保存状态。

构建结果返回 `buildDirectory` 和 `registerable`。未保存到服务端的源码可以构建，但不能直接登记；明确执行 push/build/register 时，先确认本地文件与已保存源码完全一致，再登记同一份产物。依赖按锁文件安装，不执行工程安装脚本或构建脚本；服务端不接收工程的本地凭证配置。

构建不会保存源码、修改测试参与者或发布应用。应用预览复用原应用草稿、构建产物和工作台，不另建预览存储或预览过期机制；保存与发布沿用已核对的源码与构建。具体操作见[应用预览与源码保存](../../yida-skills/skills/yida-code-workspace/references/preview.md)和[工程工具](../../yida-skills/skills/yida-code-workspace/references/tools.md)。

编译成功与页面可用分别核验：打开受影响页面，检查主题、交互和跨页导航；正式生效按测试环境开关确认保存或发布结果。
