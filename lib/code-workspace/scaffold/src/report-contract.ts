/** V2 programmable-card protocol. Queries and tasks always belong to an explicit source application. */
export interface ReportDimension {
  field: string;
  as: string;
  timeGrain?: 'YEAR' | 'MONTH' | 'DAY' | 'HOUR' | 'MINUTE' | 'SECOND';
}
export interface ReportFilter {
  field: string;
  op: 'eq' | 'ne' | 'in' | 'notIn' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'isNull' | 'isNotNull' | 'like';
  values: Array<string | number | boolean>;
}
export interface ReportFilterGroup {
  logicalOperator: 'AND' | 'OR';
  children: ReportFilterNode[];
}
export type ReportFilterNode = ReportFilter | ReportFilterGroup;
export type ReportMetric =
  | { field: string; as: string; aggregation: 'SUM' | 'COUNT' | 'COUNT_DISTINCT' | 'AVG' | 'MIN' | 'MAX' }
  | { as: string; expression: string };
export interface ReportConfig {
  version: 2;
  cubeCode: string;
  dimensions: ReportDimension[];
  metrics: ReportMetric[];
  filters?: ReportFilterNode[];
  orderBy?: Array<{ by: string; direction: 'ASC' | 'DESC' }>;
  limit?: number;
  offset?: number;
  enabledCache?: boolean;
}
export interface ReportBase {
  appType: string;
  signal?: AbortSignal;
}
export interface ReportRequest extends ReportBase {
  config: ReportConfig;
}
export interface ReportResult {
  rows: Record<string, unknown>[];
  offset: number;
  limit: number;
  totalCount?: number | null;
  columns?: unknown[];
  continuePolling?: false;
}
export interface ReportPending {
  continuePolling: true;
  taskId: string;
  retryAfterMs?: number;
}
export type ReportTask = ReportResult | ReportPending;
export interface ReportCapabilities {
  supportedVersions: number[];
  maxLimit?: number;
  maxOffset?: number;
  nativeQuery?: { startPath?: string; pollPath?: string; taskTtlSeconds?: number; timeGrains?: string[] };
  export?: { path?: string; maxRows?: number; maxCharacters?: number; scope?: string };
  details?: { queryPath?: string; maxLimit?: number };
}
export interface ReportDetailsRequest extends ReportBase {
  formUuid: string;
  viewUuid?: string;
  filters: ReportFilterNode[];
  page?: number;
  limit?: number;
}
export interface ReportDetailsResult {
  values: Record<string, unknown>[];
  totalCount?: number;
  total?: number;
  hasMore?: boolean;
}
export interface ReportExport {
  fileName: string;
  mimeType: string;
  content: string;
  rowCount: number;
  scope: 'filtered-result';
}
/** Fixed operations only; credentials, session handling and URL construction remain owned by the host. */
export interface CodeAppReportAdapter {
  capabilities(params: ReportBase): Promise<ReportCapabilities>;
  validate(params: ReportRequest): Promise<unknown>;
  queryResult(params: ReportRequest): Promise<ReportResult>;
  startQuery(params: ReportRequest): Promise<ReportTask>;
  poll(params: ReportBase & { taskId: string }): Promise<ReportTask>;
  export(params: ReportRequest): Promise<ReportExport>;
  queryDetails(params: ReportDetailsRequest): Promise<ReportDetailsResult>;
}
