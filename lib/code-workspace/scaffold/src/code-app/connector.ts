import type { CodeAppHostRuntime, CodeApp } from './types';
import { CodeAppError, type Lifetime } from './lifecycle';

export function createConnector(runtime: CodeAppHostRuntime, lifetime: Lifetime): CodeApp['connector'] {
  const api: CodeApp['connector'] = {
    invoke: (binding, inputs = {}) => lifetime.run(() => {
      if (!binding?.connectorName?.startsWith('Http_') || !binding.operationId)
        throw new CodeAppError('请使用真实连接器名称和动作标识', 'CODE_APP_CONNECTOR_BINDING_INVALID');
      for (const key of ['path', 'query', 'header', 'body'] as const) {
        const value = inputs[key];
        if (value !== undefined && (value === null || typeof value !== 'object' || Array.isArray(value)))
          throw new CodeAppError('连接器 ' + key + ' 参数须为对象', 'CODE_APP_CONNECTOR_INPUT_INVALID');
      }
      const adapter = runtime.platform?.connector;
      if (typeof adapter?.invoke !== 'function')
        throw new CodeAppError('当前应用未提供连接器能力', 'CODE_APP_CAPABILITY_UNAVAILABLE');
      return adapter.invoke(binding, inputs);
    }, 'connector.invoke'),
  };
  return Object.freeze(api);
}
