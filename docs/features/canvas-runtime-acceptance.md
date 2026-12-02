# Canvas 发布与运行时验收记录

这份记录保留 2026 年 8 月的 Canvas 发布核验。当前发布参数和用法见 [自定义页面发布技能](../../yida-skills/skills/yida-publish-page/SKILL.md)。

- `publish` 输出 `publishMode`。发布回读包含 `expectedPublishMode` 和页面摘要。
- 测试的 Canvas 发布显式使用 `--canvas`，并检查 health check 成功、回读含 `YidaCodeCanvas` 且 `runtimeCodeBytes > 0`。
- Canvas 编译拒绝无效的平台 JSX 实例 API。普通 `.jsx` 仍走原生 JSX 发布。
- 保存成功与运行时验收分别核对。运行时验收在已登录浏览器检查已知记录是否可见。

## 当时的验证结果

- 相关 5 个测试套件、111 个测试通过。
- `npm run check:i18n`、`npm run check:skills` 通过。
- `npm run check:ci` 通过。
- 失败样例会返回 `OPENYIDA_CANVAS_INSTANCE_API_UNAVAILABLE`。
- Qoder 原失败源码按 Canvas 本地编译后生成 14787 bytes runtimeCode。
- Codex、Qoder 真实搭建和已登录浏览器验收未在这份记录中完成。
