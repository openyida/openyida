# 图片识别与页面模型接入

## 命令行识图

先执行 `openyida login --check-only --json` 确认当前会话和组织。需要登录时按 [登录技能](../skills/yida-login/SKILL.md) 操作。

```bash
openyida ai image --image-url "https://example.com/plant.png" --json
openyida ai image --file ./plant.png --app-type APP_XXX --json
```

- 选择一种图片来源。已有可访问的图片链接时用 `--image-url`，直接调用识图连接器。使用 `--file` 会先上传本地图片，请确认目标应用和上传授权，并将 `APP_XXX` 换成真实应用标识。
- 默认连接器用于植物识别。用 `openyida ai image --help` 核对连接器、动作和连接账号选项。只需上传素材时按 [图片准备](../skills/yida-image-assets/SKILL.md) 操作。
- 使用 `--json` 时先检查退出状态和 `success`，再读取 `recognition` 中的名称和置信度。空结果不能作为识别成功的证据。

## 自定义页面运行时

浏览器页面不能执行 CLI。需要在用户操作时生成内容，先确认目标环境已有授权的服务或连接器动作，并核对输入、响应字段和权限。按 [连接器数据源技能](../skills/yida-data-source-connectors/SKILL.md) 创建或复用绑定，确认页面运行时可用后再调用。保留已有页面的调用契约。

仅传递业务所需字段，凭证由服务端管理。页面应展示加载、空结果和失败状态。没有可用服务时说明缺少的配置，不从浏览器全局变量读取凭证，也不把开发时生成的静态文本当作实时结果。
