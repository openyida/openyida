# 页面数据与连接器参数事实

本文件只描述各载体可共享的方法参数、标识与结果语义。调用入口和支持范围由当前载体技能确定：普通 JSX 的实例上下文、Canvas 发布桥、CodeApp 的本地能力对象分别装配，不复制另一载体的初始化代码。

## 宜搭只读数据

| 方法 | 业务必需标识 | 参数事实 |
| --- | --- | --- |
| searchFormDatas | formUuid | currentPage从1开始；pageSize不超过100；searchFieldJson为字段到值的JSON字符串；dynamicOrder使用真实字段ID与+/-方向 |
| getFormDataById | formInstId | 使用列表回执中的真实表单实例ID，不用表单定义ID或列表序号 |
| getProcessInstances | 按需求限定formUuid | currentPage/pageSize/searchFieldJson；可用taskId、instanceStatus、approvedResult、originatorId和创建/更新时间范围 |
| getProcessInstanceById | processInstanceId | 使用真实流程实例ID，不用表单实例或任务ID代替 |

源 appType 在普通页面可能由平台上下文提供；CodeApp所有调用必须显式指定源 appType，不默认等于当前CodeApp。方法保留服务端分页和原始结果；按实际返回映射列表、总数、详情和业务字段，不把所有列表统一猜为同一结构。元数据标题可能是多语言内容，按实际结构选择当前语言；缺失保留可理解的标识。原始参数详细定义见[宜搭API](yida-api.md)相应方法段落，本文不提供另一套调用示例。

字段ID从get-schema取得；日期筛选和排序使用实际字段类型/合同，不能将返回元数据gmtCreate当业务排序字段。条件变化回到第1页并取消/忽略旧请求；失败与无结果分开，0、false、null不按真假值丢弃。当前访问者、应用范围、行列权限由服务端处理；隐藏控件不是授权。

## 平台自定义连接器

binding包含 Http_* connectorName、operationId，以及动作需要时的connectionId；均来自真实管理回执。数字connectorId只用于CLI管理，不是页面运行标识。inputs.path/query/header/body使用对象，不自行JSON.stringify整个body；字段类型依动作inputSchema，不把0/false或空数组删除。

凭据、会话、CSRF及上游鉴权由平台处理，不将token/AK/SK写入页面。返回内容按真实动作输出Schema解释，HTTP成功与业务成功分别检查；调用失败保留错误，不静默换接口。connectionId只是平台连接标识，不构成越权授权。各载体运行桥与响应装配详见对应载体技能，不从共享参数推断未开放的方法。
