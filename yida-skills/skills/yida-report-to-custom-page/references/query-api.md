# 原生报表查询 API

用于复用指定报表组件的数据配置。先按[报表绑定](binding.md)取得真实参数，在相同应用和当前访问者权限下调用。

## 请求与返回

`POST /alibaba/web/{appType}/visual/visualizationDataRpc/getDataAsync.json`

| 参数 | 内容 |
| --- | --- |
| pageName | report |
| pageId、prdId | 源 reportId 与实际 prdId |
| cid、cname、componentClassName | 目标组件身份、标题与实际组件类型 |
| dataSetKey | 目标组件的实际查询数据集 |
| queryContext | JSON 字符串，包含 filterValueMap、paging、orderByList、variableParams 等实际使用的查询条件 |
| timezone | 与源报表使用相同业务时区 |
| enabledCache | 是否使用原生报表缓存；主动刷新传 false |

返回 `continuePolling=true` 时，读取本次 `traceId`，串行调用 `POST /alibaba/web/{appType}/visual/visualizationDataRpc/getCacheData.json`，参数为 traceId，直到完成或达到页面设置的等待上限。这里使用 traceId；可编程卡片独立查询的 taskId 和 poll 不用于这条链路。

CodeCanvas 使用发布层注入的 `window.__OPENYIDA_YIDA_API__.request` 发起平台请求。桥尚未提供时显示可重试的加载或错误状态。已有平台 JSX 页面沿用其 `this.utils.yida.request`；两种页面的生命周期分别按页面技能实现，认证信息不写入源码。

下面函数可放入页面源码。binding 来自已经核对的绑定，request 传入当前页面的请求桥，queryContext 由真实筛选、排序和分页状态构造。`timeoutMs` 是页面的总等待上限，不改变服务端任务有效期。

<!-- native-report-reader:start -->
```js
async function readNativeReport(binding, queryContext, request, options = {}) {
  const { timeoutMs = 60000, pollingDelayMs = 3000, isCurrent = () => true } = options;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isFinite(pollingDelayMs) || pollingDelayMs <= 0) {
    throw new Error('查询等待时间必须是正数');
  }
  const deadline = Date.now() + timeoutMs;
  const check = () => {
    if (!isCurrent()) throw new Error('查询条件已变化');
    if (Date.now() >= deadline) throw new Error('报表查询等待超时，请重试');
  };
  const unwrap = response => {
    if (!response || response.success === false || response.__needLogin || response.__csrfExpired) {
      throw new Error(response?.errorMsg || '报表数据查询失败，请检查访问权限后重试');
    }
    return response.content ?? response;
  };
  const send = async (action, data) => {
    check();
    let timer;
    let response;
    try {
      response = await Promise.race([
        Promise.resolve().then(() => request({
          url: '/alibaba/web/' + encodeURIComponent(binding.appType) + '/visual/visualizationDataRpc/' + action + '.json',
          method: 'POST', data,
        })),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('报表查询等待超时，请重试')), deadline - Date.now());
        }),
      ]);
    } finally { clearTimeout(timer); }
    check();
    return unwrap(response);
  };
  let content = await send('getDataAsync', {
    timezone: binding.timezone,
    pageName: 'report', pageId: binding.reportId, prdId: binding.prdId,
    cid: binding.cid, cname: binding.cname, componentClassName: binding.componentClassName,
    dataSetKey: binding.dataSetKey, queryContext: JSON.stringify(queryContext),
    enabledCache: options.enabledCache === true ? 'true' : 'false',
    queryTimestamp: String(Date.now()), appendTraceId: 'true',
  });
  while (content?.continuePolling === true) {
    if (!content.traceId) throw new Error('报表查询缺少轮询标识，请重新查询');
    check();
    await new Promise(resolve => setTimeout(resolve, Math.min(pollingDelayMs, deadline - Date.now())));
    content = await send('getCacheData', { traceId: content.traceId });
  }
  return content;
}
```
<!-- native-report-reader:end -->

在 React effect 中为每次查询保留独立的有效标记，`isCurrent` 返回该标记。筛选变化或组件卸载时将旧标记设为 false；只让当前查询写入 rows、error 和 loading。失败显示错误，成功的空结果显示空态。停止页面等待不表示已取消服务端查询。

## 映射与交互

- 按实际返回的 meta、字段 alias、类型和数据结构映射结果；同一组件的字段变化后重新核对，不依赖“第一列就是维度、第二列就是金额”。数字 0、false 和 null 分别保留。
- 聚合、公式、日期粒度和权限继续由源报表执行。页面只绘图和处理交互；占比与合计注明当前查询范围，不能拉全量业务明细代替报表计算。
- filterValueMap 逐组件按真实 filterKey 构造。切换筛选后从首页查询；分页的 start、limit 和稳定排序沿用源报表契约，未知总数不能用当前页行数推断。
- 原生筛选、下钻和数据链接不是自定义页面天然继承的 UI。按原报表配置明确映射需要保留的行为；尚未接通的交互不显示可点击入口。
- 刷新重新发起当前配置的查询并关闭缓存。只导出已返回行时标为“导出当前结果”；原生报表结果和查询模型不能直接传给可编程卡片的 V2 export。

同一张图的筛选、单位、时间范围和分页与原报表一致时再对账。缓存结果、查询时点及业务数据变化可能影响比较，验收时固定相同条件。
