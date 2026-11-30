import type { CodeAppHostRuntime, CodeApp, Feedback } from './types';
import { CodeAppError, type Lifetime } from './lifecycle';
import { createYida } from './yida';
import { createReport } from './report/client';
import { createConnector } from './connector';

export function createCodeApp(runtime: CodeAppHostRuntime, feedback: Feedback, lifetime: Lifetime): CodeApp {
  const source = runtime?.context;
  if (runtime?.version !== 1 || !source?.user?.id || !source.organization?.id || !source.codeAppType || !source.locale)
    throw new CodeAppError('应用上下文无效，请刷新页面', 'CODE_APP_CONTEXT_INVALID');
  const context = Object.freeze({ ...source, user: Object.freeze({ ...source.user }),
    organization: Object.freeze({ ...source.organization }) });
  return Object.freeze({ context, connector: createConnector(runtime, lifetime),
    utils: Object.freeze({
      getLoginUserId: () => context.user.id,
      getLoginUserName: () => context.user.name,
      getLocale: () => context.locale,
      yida: createYida(runtime, lifetime),
      report: createReport(runtime, lifetime),
      toast: feedback.toast,
      dialog: feedback.dialog,
    }),
  });
}
