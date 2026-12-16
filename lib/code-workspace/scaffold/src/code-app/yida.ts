import type { CodeAppHostRuntime, CodeApp } from './types';
import type { YidaQuery } from '../host-contract';
import { CodeAppError, type Lifetime } from './lifecycle';

export function createYida(runtime: CodeAppHostRuntime, lifetime: Lifetime): CodeApp['utils']['yida'] {
  function call<T>(method: keyof CodeApp['utils']['yida'], params: YidaQuery): Promise<T> {
    return lifetime.run(() => {
      if (!params?.appType?.startsWith('APP_'))
        throw new CodeAppError('请显式指定源应用 appType', 'CODE_APP_SOURCE_APP_REQUIRED');
      const adapter = runtime.platform?.yida;
      const action = adapter?.[method];
      if (typeof action !== 'function')
        throw new CodeAppError('当前应用未提供此能力：' + method, 'CODE_APP_CAPABILITY_UNAVAILABLE');
      // Preserve parameters, pagination, raw response and the original host error.
      return action.call(adapter, params) as Promise<T>;
    }, method);
  }
  const api: CodeApp['utils']['yida'] = {
    searchFormDatas: params => call('searchFormDatas', params),
    getFormDataById: params => call('getFormDataById', params),
    getProcessInstances: params => call('getProcessInstances', params),
    getProcessInstanceById: params => call('getProcessInstanceById', params),
  };
  return Object.freeze(api);
}
