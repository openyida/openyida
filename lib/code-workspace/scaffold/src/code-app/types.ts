import type { CodeAppReportAdapter, ReportRequest } from '../report-contract';
export type * from '../report-contract';
import type { ReactNode } from 'react';
import type { CodeAppContext, ConnectorBinding, ConnectorInputs, YidaQuery } from '../host-contract';
export type { CodeAppHostRuntime, CodeAppContext, ConnectorBinding, ConnectorInputs } from '../host-contract';

export interface ListQuery extends YidaQuery {
  currentPage?: number;
  pageSize?: number;
  searchFieldJson?: string;
  dynamicOrder?: string;
  originatorId?: string;
  createFrom?: string;
  createTo?: string;
  modifiedFrom?: string;
  modifiedTo?: string;
}
export interface SearchFormDatasParams extends ListQuery { formUuid: string }
export interface GetFormDataByIdParams extends YidaQuery { formInstId: string }
export interface GetProcessInstancesParams extends ListQuery {
  formUuid?: string;
  taskId?: string;
  instanceStatus?: string;
  approvedResult?: string;
}
export interface GetProcessInstanceByIdParams extends YidaQuery { processInstanceId: string }

export interface ToastOptions {
  title: ReactNode;
  content?: ReactNode;
  type?: 'success' | 'warning' | 'error' | 'notice' | 'help' | 'loading';
  /** Milliseconds; zero means persistent. Loading is always persistent. */
  duration?: number;
  afterClose?: () => void;
}
export interface DialogOptions {
  type?: 'show' | 'alert' | 'confirm';
  method?: 'show' | 'alert' | 'confirm';
  title?: ReactNode;
  content?: ReactNode;
  footer?: ReactNode;
  okProps?: { children?: ReactNode; disabled?: boolean };
  cancelProps?: { children?: ReactNode; disabled?: boolean };
  onOk?: () => unknown | Promise<unknown>;
  onCancel?: () => unknown | Promise<unknown>;
  onClose?: () => void;
  afterClose?: () => void;
  callback?: (confirmed: boolean) => void;
  closeable?: boolean;
  closeOnEsc?: boolean;
  closeOnMaskClick?: boolean;
}
export interface DialogHandle { hide(): void; destroy(): void }
export interface Feedback {
  toast(options: string | ToastOptions, afterClose?: () => void): () => void;
  dialog(options?: DialogOptions, afterClose?: () => void): DialogHandle;
}
export interface CodeApp {
  readonly context: CodeAppContext;
  readonly utils: Feedback & {
    readonly report: CodeAppReportAdapter & { query(params: ReportRequest): Promise<Record<string, unknown>[]> };
    getLoginUserId(): string;
    getLoginUserName(): string;
    getLocale(): string;
    readonly yida: {
      searchFormDatas<T = unknown>(params: SearchFormDatasParams): Promise<T>;
      getFormDataById<T = unknown>(params: GetFormDataByIdParams): Promise<T>;
      getProcessInstances<T = unknown>(params: GetProcessInstancesParams): Promise<T>;
      getProcessInstanceById<T = unknown>(params: GetProcessInstanceByIdParams): Promise<T>;
    };
  };
  readonly connector: { invoke<T = unknown>(binding: ConnectorBinding, inputs?: ConnectorInputs): Promise<T> };
}
