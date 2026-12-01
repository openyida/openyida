# 表单主题样式源码调查快照

本记录保留 2026-09-19 的调查依据，不代表当前分支或线上部署状态。应用使用指引见 `yida-skills/skills/yida-design/references/native-form-styles.md`。

## 源码快照

2026-09-19 拉取的 `origin/trunk-theme-gray`：`yc-common` 为 `5b1a7e0`，`yida-shell` 为 `ec03a98`，`vc-deep-yida` 为 `63d0d5977`。后续适配需重新核对分支，不将此快照视为永久契约。

- `yc-common/styles/_pod_common.scss`：Pod 变量定义；模板已覆盖该文件的变量名，不因默认颜色不同就批量替换主题设计值。
- `yida-shell/src/YidaShell/yida-app-theme.scss`：正文宽度、margin、padding 与无导航容器；`src/Basic/pc.scss`：旧 Shell 标签间距的局部变量。
- `vc-deep-yida/src/vc-form-container/view.less`：两类底栏；`src/vc-page-yida/form/view.less`：提交页底部占位；`src/vc-page-yida/detail/view.less`：详情按钮栏。
- `vc-deep-yida/src/components/deep-container/index.tsx`、`src/vc-page-yida/component/container/{appTheme,legacy}/page.jsx`：内容背景与变量来源；`src/components/deep-editor-field/main.scss`：富文本状态及硬编码边界。

## 工具源码修复与验证

开发 OpenYida CLI、模板或 Skill 时，按仓库开发指南完成相应 Jest、静态检查、Git 差异审阅及回归验证。修复报表绑定时，覆盖错误资源标识的回归检查。

通过安装包搭建应用时，按领域技能编译、发布、回读配置并验收实际页面；工具自身的源码修改与测试不作为普通搭建任务的前置步骤。
