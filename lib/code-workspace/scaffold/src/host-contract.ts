import type { CodeAppReportAdapter } from './report-contract';
/** Shared with the generated CodeApp source; not a separately published SDK. */
export const CODE_APP_ABI = 'yida-code-app/react19-iife-v1';
export const CODE_APP_REACT_VERSION = '19.2.7';

export interface CodeAppContext {
  readonly codeAppType: string;
  readonly organization: Readonly<{ id: string; name: string }>;
  readonly user: Readonly<{ id: string; name: string }>;
  readonly locale: string;
  readonly environment: 'online' | 'test' | 'preview';
  readonly buildId: string;
}

export interface YidaQuery {
  appType: string;
  [parameter: string]: unknown;
}

export interface ConnectorBinding {
  connectorName: string;
  operationId: string;
  connectionId?: string;
}

export interface ConnectorInputs {
  path?: Record<string, unknown>;
  query?: Record<string, unknown>;
  header?: Record<string, unknown>;
  body?: Record<string, unknown>;
}

export interface CodeAppHostRuntime {
  readonly version: 1;
  readonly context: CodeAppContext;
  readonly platform: {
    /** Optional compatible extension: older hosts report a missing capability explicitly. */
    readonly report?: CodeAppReportAdapter;
    readonly yida: {
      searchFormDatas<T = unknown>(params: YidaQuery): Promise<T>;
      getFormDataById<T = unknown>(params: YidaQuery): Promise<T>;
      getProcessInstances<T = unknown>(params: YidaQuery): Promise<T>;
      getProcessInstanceById<T = unknown>(params: YidaQuery): Promise<T>;
    };
    readonly connector: {
      invoke<T = unknown>(binding: ConnectorBinding, inputs?: ConnectorInputs): Promise<T>;
    };
  };
}

/** Supplied by resolveApp after the viewer and selected build are authorized. */
export interface ViewerContext {
  codeAppType: string;
  organizationId: string;
  userId: string;
  userName: string;
  locale: string;
  environment: CodeAppContext['environment'];
}
