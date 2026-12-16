/** Fill only from verified CLI/resource/schema receipts in the target environment. No placeholder IDs. */
export interface ApplicationEntry { id: string; name: string; href: string }
export interface FormSource {
  appType: string;
  formUuid: string;
  titleField: string;
  pageSize?: number;
  filterField?: string;
  filterOptions?: string[];
}
export const resources: {
  title: string;
  applications: ApplicationEntry[];
  form?: FormSource;
  /** Optional real, authorized business save. Omit when no write capability was requested. */
  saveDraft?: (text: string) => Promise<void>;
} = { title: '业务协作', applications: [] };
