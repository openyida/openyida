# 读取与保存报表绑定

## 读取当前源报表

从用户提供的报表入口取得 appType 和 REPORT 标识。已有绑定从原页面源码或项目记录读取，先确认是否仍属于用户指定的报表。执行：

```bash
openyida report inspect <appType> <reportId> --json
openyida get-schema <appType> <reportId> --json
```

inspect 提供组件、数据集、字段、筛选 key、prdId 和查询核验结果；完整 Schema 提供具体筛选映射、格式和公式。缺少绑定信息时继续核对当前报表的读取结果，不能从示例、其他应用或数组位置猜测。报表入口使用读取结果返回的 workbenchUrl。

## 逐组件记录

| 内容 | 读取与使用方式 |
| --- | --- |
| appType、reportId、prdId | 当前源报表的真实身份；请求 pageId 使用 reportId，pageName 使用 report |
| cid | 优先用 inspect 返回值，与目标节点 props.cid/id 核对；fieldId 是设计器字段标识，不代替 cid |
| componentClassName | 节点的真实 componentName，不按新页面选择的图表库替换 |
| dataSetKey | 从该组件 dataSetModelMap 选择实际使用的数据集；一个组件有多个数据集时分别确认，不能默认取第一个 |
| 字段与公式 | 记录输出 alias、名称、类型、聚合、时间粒度、单位和格式；按实际响应元数据映射到新图形 |
| 筛选 | 按各数据集实际 filterList 记录 filterKey、paramId、字段及值类型；页面控件映射到明确关联的组件 |
| 版本 | 保留读取到的 Schema revision，后续结构变更时重新核对 |

递归遍历 pages[].componentsTree[].children，不依赖固定层级。页面标题、布局和筛选容器不当作统计图表；只有实际绑定了查询数据集的目标才进入查询映射。指标、表格和图表的数据集名称以 Schema 为准。

同一个筛选控件可作用多个组件，各组件使用其配置的 filterKey；同一个 key 是否复用以真实绑定为准。查询 filterValueMap 使用这些 key，值结构与原控件输出一致，不改成字段 ID 或把一个数据集的条件套到另一数据集。

## 绑定记录

将绑定保存到 `<projectRoot>/.cache/openyida/<任务名>/report-binding.json`，使用结构化文件工具写入。记录源应用、报表、revision、目标页面及每个业务区块对应的 cid、componentClassName、dataSetKey、输出字段和筛选映射。只保存资源与查询配置，不保存令牌或登录凭据。

布局重排、卡片增减或 Tab 调整时按业务区块的稳定标识使用绑定。源报表组件被删、数据集更换或输出字段变化时，保留原页面与配置，重新核对受影响部分；不能把相邻组件自动当作替代目标。

目标页面和源报表位于不同应用时，先核实用户指定的来源及当前访问者对源应用的权限；请求中的应用上下文与源报表保持一致，不把源报表标识移植到目标应用。无法确认时停止相关接入并说明所需信息或权限。
