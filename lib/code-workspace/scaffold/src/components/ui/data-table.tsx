// Adapted from dingtalk-ai-app: the supplied rows are ONE server page, never locally re-sliced/sorted.
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from './pagination';
import { EmptyState } from './empty-state';
import { useUi } from '@/components/providers/ui-provider';
export interface DataTableProps<T> {
  columns: ColumnDef<T, any>[]; data: T[]; getRowId: (row: T) => string;
  currentPage: number; pageSize: number; totalCount: number;
  onPageChange: (page: number) => void;
  sorting?: SortingState; onSortingChange?: (sorting: SortingState) => void;
  loading?: boolean; error?: string; onRetry?: () => void; className?: string; label?: string;
}
export function DataTable<T>({ columns, data, getRowId, currentPage, pageSize, totalCount, onPageChange,
  sorting = [], onSortingChange, loading = false, error, onRetry, className, label }: DataTableProps<T>) {
  const zh = useUi().locale.startsWith('zh');
  const pageCount = Math.max(1, Math.ceil(totalCount / Math.max(1, pageSize)));
  const table = useReactTable({ data, columns, getRowId, getCoreRowModel: getCoreRowModel(),
    manualPagination: true, manualSorting: true, pageCount, autoResetPageIndex: false,
    state: { sorting, pagination: { pageIndex: currentPage - 1, pageSize } },
    enableSorting: Boolean(onSortingChange),
    onSortingChange: update => { onSortingChange?.(typeof update === 'function' ? update(sorting) : update); },
  });
  return <div className={className} aria-busy={loading}>
    <Table aria-label={label || (zh ? '数据列表' : 'Data table')}>
      <TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>
        {group.headers.map(header => { const sorted = header.column.getIsSorted();
          return <TableHead key={header.id} scope="col" aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}>
            {header.isPlaceholder ? null : header.column.getCanSort() ? <button type="button" disabled={loading}
              className="inline-flex items-center gap-1 text-left focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              onClick={header.column.getToggleSortingHandler()}>
              {flexRender(header.column.columnDef.header, header.getContext())}
              {sorted === 'asc' ? <ArrowUp className="size-3" /> : sorted === 'desc' ? <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3" />}
            </button> : flexRender(header.column.columnDef.header, header.getContext())}
          </TableHead>; })}</TableRow>)}</TableHeader>
      <TableBody>{loading || error || !data.length ? <TableRow><TableCell colSpan={Math.max(1, table.getAllLeafColumns().length)}>
        <EmptyState compact type={loading ? 'loading' : error ? 'error' : 'no-results'} description={error}
          action={!loading && error && onRetry ? <button type="button" className="underline" onClick={onRetry}>{zh ? '重试' : 'Retry'}</button> : undefined} />
      </TableCell></TableRow> : table.getRowModel().rows.map(row => <TableRow key={row.id}>
        {row.getVisibleCells().map(cell => <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>)}
      </TableRow>)}</TableBody>
    </Table>
    <div className="ca-table-footer">
      <span aria-live="polite">{loading ? (zh ? '正在读取记录…' : 'Loading records…') : error ?
        (zh ? '记录读取失败' : 'Records unavailable') : zh ? `共 ${totalCount} 条 · 第 ${currentPage} / ${pageCount} 页` : `${totalCount} items · ${currentPage} / ${pageCount}`}</span>
      <Pagination className="w-auto mx-0"><PaginationContent>
        <PaginationItem><PaginationPrevious disabled={loading || Boolean(error) || currentPage <= 1} onClick={() => onPageChange(currentPage - 1)} /></PaginationItem>
        <PaginationItem><PaginationNext disabled={loading || Boolean(error) || currentPage >= pageCount} onClick={() => onPageChange(currentPage + 1)} /></PaginationItem>
      </PaginationContent></Pagination>
    </div>
  </div>;
}
export type { ColumnDef, SortingState } from '@tanstack/react-table';
