---
name: yida-form-layout-upgrade
description: 将历史普通表单的卡片或分组容器改为分割线布局，保留业务字段、校验和数据，并迁移隐藏权限。先查看方案再确认执行；涉及流程表单或动态引用时先专项核查。
---

# 老表单分组布局升级

用于调整老表单的分组布局，保留表单 ID、业务字段 ID、字段顺序、校验和数据。只转换分组容器，不重建全部字段控件。新建表单使用 `yida-create-form-page`，通过 Divider 组织章节。

## 准备

确定应用、表单及允许修改的环境。读取现有表单，选用与应用风格一致的分割线样式，运行：

```bash
openyida form-layout-upgrade prepare <appType> <formUuid> --output-dir <existing-parent/new-plan-dir> --divider-type light-left-bar --json
```

命令只读取远端配置，在新目录保存 `plan.json`，包含原始 Schema、权限、候选结果和 `planHash`。读取 `groups`、`permissionChanges`、`blockers` 和候选差异；没有分组时保持现状。

## 确认和迁移

向用户展示目标表单、拟替换的分组、分割线效果及权限变化。说明原有字段会从分组中移出；静态隐藏和设备限制会保留，权限组中的分组隐藏限制会同步到子字段。取得用户对这份方案的明确确认后，再执行：

```bash
openyida form-layout-upgrade apply <appType> <formUuid> --plan <plan-dir/plan.json> --plan-hash <返回的planHash> --confirm --output-dir <existing-parent/new-journal-dir> --json
```

通用美化授权不代替对分组替换的确认。已确认同一方案时继续执行；方案或目标变化后重新展示新增范围。`--confirm` 记录已取得的确认，不能凭参数自行推定用户回复。

命令重新读取组织、身份、Schema 版本、绑定和全部提交/查看权限组，拒绝被编辑的方案或变化的远端。先补齐受限子字段权限，再拆除分组，最后回读全部配置。成员、数据范围、操作权限及视图范围保持原配置；多个权限组叠加后的实际访问仍需验证。

迁移时安排无并发配置修改的窗口。Schema 使用版本保护，权限保存接口没有事务或版本锁；逐步重读和回读能发现部分冲突，不能保证多项保存原子完成。

有阻塞时保留分组并说明待处理项：动态显隐、事件或源码引用需要按业务意图改写；流程表单需通过 `use_skill` 加载 `yida-process-rule`，核对发起、每个节点和详情字段权限，保留流程节点、审批人和发布状态。当前命令拒绝自动保存这类表单，不能为了通过检查删除引用、忽略节点权限或把流程改为普通表单。先完成专项迁移，再重新准备可适用的方案。

## 验证

`readbackVerified` 只代表配置保存。使用实际业务角色检查提交、编辑、详情、隐藏字段、设备可见性和窄屏布局，再报告真实结果。失败时读取 `journal.json` 及当前配置；已保存权限可能更严格，不自动重试、放开权限或回滚整张表单。原备份与日志保留在本地。
