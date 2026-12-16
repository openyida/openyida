# 章鱼仔装饰素材

千问办公四套应用风格共用 [素材清单](../templates/design-themes/qwenwork-mascot-assets.json)。清单中的六款透明 PNG 是生成示意图，适合作为应用装饰；用户指定的官方原图继续按原用途使用。

## 选择与生成

1. 确认本页有欢迎区、介绍侧栏或空状态等固定图片位置，记录用途、显示尺寸及是否允许生成。真实员工、客户、商品和业务记录图片继续绑定真实字段。
2. 已有适配的用户图片或官方原图时直接复用。需要新的动作、道具或构图且允许示意图时，查看实际宿主工具清单，不能只凭 Agent 名称推断能生图。
3. 有生图工具时先查看 `generation.referenceAssetId` 对应图片，用它锁定角色身份；组合 `generation.identity`、`generation.constraints` 与对应场景的 `generationPrompt`。每个位置生成一张完整角色图，不把多款拼成一张图再裁切。
4. 没有生图工具、生成失败或场景已适配时，按 `id` 或 `scenes` 选择兜底图。无法使用的图片沿用图片准备流程的轮次与降级规则，继续正文、数据和交互。
5. 看图核对角色、动作、留白和透明边缘。生成透明装饰时要求真实 alpha，不能用白底或棋盘格冒充透明；保留完整头部、眼睛、微笑和触手，不增加人类手指。道具不承载真实文字或指标。

清单记录原始尺寸，`fit=contain` 供页面保持比例。欢迎/办公/灵感等装饰通常显示为 160–320px，移动端缩小或移至正文下方。每个开放内容区保留一个视觉焦点，主按钮、字段、报表和真实数据由页面组件呈现。

## 上传与验证

用户指定内容平台时，在 [图片上传](https://content.alibaba-inc.com/work/internal-media-management/pic/upload?iframe=3) 使用现有登录态上传实际成图；选择原图质量并保留透明 PNG。等待页面出现本次文件，点击该文件的 **PC链接**，读取真实返回链接。上传完成前不猜 CDN 路径，也不把上传管理页、预览页面或本地路径当成图片直链。上传失败先核对记录，避免重复上传；权限或检测阻塞时保留本地成图与缺口，不自动关闭检测。

宿主不能操作该平台时，已授权的宜搭应用可使用 [图片准备](../../yida-image-assets/SKILL.md) 的 `asset resolve --app-type <真实appType>` 上传链路。已取得允许外链的 PC 链接时，用它作为 `input`、显式设置 `hotlinkAllowed=true`，交给 `asset resolve` 验证格式与尺寸，无需重复上传。图片来源保持 `source=generated`、`isIllustrative=true`，上传位置不改变来源分类。

```json
{
  "assets": [{
    "slotId": "home.welcome",
    "usage": "decoration",
    "input": "<素材清单中选中图的真实url>",
    "source": "generated",
    "isIllustrative": true,
    "hotlinkAllowed": true,
    "alt": "挥手欢迎的绿色章鱼仔生成示意图"
  }]
}
```

以上是独立位置的输入示例；清单的 `alt` 保留图片语义描述，最终页面中的纯装饰图片仍使用 `alt=""`。完整应用按 `yida-image-assets` 的实际页面策略补 `assetStrategy` 与尺寸要求。按清单验证后使用最终 `url`。生成图保存于项目素材目录，并保留提示词、参考来源、来源分类、实际尺寸和最终 URL；官方身份与授权信息没有依据时留空。

## 页面使用

纯装饰图片使用 `alt=""`，承担说明时提供准确描述。图片位与文字、操作分离，使用 `object-fit: contain`，不铺成表格、表单或全局背景。加载失败保留布局并收起装饰，不影响任务操作。新图和兜底图保持同一角色身份，不宣称生成图是官方发布素材。
