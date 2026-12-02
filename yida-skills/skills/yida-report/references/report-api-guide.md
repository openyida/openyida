# 原生报表查询与数据核对

原生报表运行时查询使用 `getDataAsync.json`，需要轮询时通过 `traceId` 调用 `getCacheData.json`。具体参数、查询上下文、权限和状态处理统一见[原生报表查询 API](../../yida-report-to-custom-page/references/query-api.md)。

调用前执行 `openyida report inspect <appType> <reportId> --json`，并按[报表绑定](../../yida-report-to-custom-page/references/binding.md)核对完整 Schema。组件 cid、componentClassName、dataSetKey、筛选 key 和输出字段分别取自当前报表的实际配置。

用户要求复用该报表数据、保留统计口径并重做自定义页面 UI 时，加载 `yida-report-to-custom-page`；原生报表资源的创建、追加和配置继续由 `yida-report` 负责。
