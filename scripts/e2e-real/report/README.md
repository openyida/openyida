# 原生报表分组回归

`npm run test:e2e:real:report` 默认只探测运行条件。用 `--groups` 在已获授权的测试应用中只读检查一个真实报表组件。

1. 用 `openyida login --check-only --json` 确认测试账号、环境和组织。
2. 用 `openyida report inspect <appType> <reportId> --json` 选取两列原生表格的 `cid`。第一列按名称分组，第二列金额求和，唯一关联的下拉筛选器按第一列筛选。准备单页内可以完整返回的样本（最多 100 组）。
3. 将测试应用、报表和组件 ID 及已知样本期望值写入本地 `groups.json`。示例中仅选 A，清空后应恢复 A、B 两组。

```json
{
  "appType": "APP_XXX",
  "reportId": "REPORT-XXX",
  "cid": "node_xxx",
  "groups": { "before": { "A": 1000, "B": 500 }, "filtered": { "A": 1000 } }
}
```

```sh
OPENYIDA_E2E=1 OPENYIDA_E2E_REPORT=1 OPENYIDA_E2E_REPORT_RUNTIME=1 \
  npm run test:e2e:real:report -- --groups groups.json
```

运行器先核对已保存的表格是否关联到同页唯一匹配的下拉组件，确认下拉取值字段和分组列使用同一数据源的同一字段。绑定失效时在查询前退出。校验通过后按初始、选中 `filtered` 中的分组、清空三个阶段分别调用原生图表数据接口，关闭缓存。仅在总数可核实、每组名称和数值都符合预期时输出 `groupsMatched` 与 `groupsRestored`。调用失败或数据不符时以非零状态退出。页面控件交互另行验收。
