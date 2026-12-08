import { Fragment, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  FileText,
  RotateCcw,
  Search,
} from 'lucide-react';

export type SortDirection = 'asc' | 'desc';
export type TableDensity = 'compact' | 'comfortable';

export interface DataTableFilterOption {
  label: string;
  value: string;
}

export interface DataTableFilter {
  id: string;
  label: string;
  value: string;
  options: DataTableFilterOption[];
  onChange: (value: string) => void;
}

export interface DataTableColumn<T> {
  id: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortKey?: string;
  sortAccessor?: (row: T) => string | number | null | undefined;
  headerClassName?: string;
  cellClassName?: string;
  render: (row: T) => ReactNode;
}

export interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  getRowId: (row: T) => string;
  storageKey?: string;
  loading?: boolean;
  manual?: boolean;

  // Search & Filters
  searchable?: boolean;
  searchValue?: string;
  onSearchChange?: (query: string) => void;
  searchPlaceholder?: string;
  searchAccessor?: (row: T) => string;
  filters?: DataTableFilter[];
  extraActiveFilterCount?: number;
  onResetFilters?: () => void;
  toolbarActions?: ReactNode;
  headerSlot?: ReactNode;

  // Sorting
  sortBy?: string;
  sortDir?: SortDirection;
  defaultSortBy?: string;
  defaultSortDir?: SortDirection;
  onSortChange?: (sortBy: string, sortDir: SortDirection) => void;

  // Pagination
  page?: number;
  pageSize?: number;
  defaultPageSize?: number;
  totalItems?: number;
  pageSizeOptions?: number[];
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;

  // Expandable Rows & Row Interaction
  expandedRowIds?: Set<string> | string[];
  onToggleExpand?: (row: T) => void;
  renderExpandedRow?: (row: T) => ReactNode;
  onRowClick?: (row: T) => void;
  getRowClassName?: (row: T) => string;
  getRowAriaLabel?: (row: T) => string;

  // Empty State
  emptyIcon?: ReactNode;
  emptyTitle?: string;
  emptySubtitle?: string;
}

const DEFAULT_PAGE_SIZES = [5, 10, 25, 50];

function readStorage<K extends string>(key: string | undefined, suffix: string): K | null {
  if (!key || typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(`recon-dt:${key}:${suffix}`) as K | null;
  } catch {
    return null;
  }
}

function writeStorage(key: string | undefined, suffix: string, value: string): void {
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`recon-dt:${key}:${suffix}`, value);
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

function getPageNumbers(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, currentPage - 1);
  const end = Math.min(totalPages - 1, currentPage + 1);
  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

export function DataTable<T>({
  data,
  columns,
  getRowId,
  storageKey,
  loading = false,
  manual = false,
  searchable = true,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search…',
  searchAccessor,
  filters = [],
  extraActiveFilterCount = 0,
  onResetFilters,
  toolbarActions,
  headerSlot,
  sortBy: controlledSortBy,
  sortDir: controlledSortDir,
  defaultSortBy,
  defaultSortDir = 'desc',
  onSortChange,
  page: controlledPage,
  pageSize: controlledPageSize,
  defaultPageSize = 10,
  totalItems: controlledTotalItems,
  pageSizeOptions = DEFAULT_PAGE_SIZES,
  onPageChange,
  onPageSizeChange,
  expandedRowIds,
  onToggleExpand,
  renderExpandedRow,
  onRowClick,
  getRowClassName,
  getRowAriaLabel,
  emptyIcon,
  emptyTitle = 'No matching records',
  emptySubtitle = 'Try adjusting your search or filter criteria.',
}: DataTableProps<T>) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Persisted density
  const [density, setDensity] = useState<TableDensity>(() => {
    const saved = readStorage<TableDensity>(storageKey, 'density');
    return saved === 'compact' || saved === 'comfortable' ? saved : 'comfortable';
  });

  // Internal search input & debounced value
  const isSearchControlled = searchValue !== undefined && onSearchChange !== undefined;
  const [rawSearch, setRawSearch] = useState<string>(searchValue ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState<string>(searchValue ?? '');

  useEffect(() => {
    if (isSearchControlled) {
      setRawSearch(searchValue ?? '');
    }
  }, [isSearchControlled, searchValue]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = rawSearch.trim();
      setDebouncedSearch(next);
      if (isSearchControlled && next !== (searchValue ?? '').trim()) {
        onSearchChange(next);
      }
      if (!manual) {
        setInternalPage(1);
      }
    }, 180);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawSearch]);

  // '/' keyboard shortcut focuses search
  useEffect(() => {
    if (!searchable) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (searchInputRef.current) {
        event.preventDefault();
        searchInputRef.current.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [searchable]);

  // Sorting state
  const [internalSortBy, setInternalSortBy] = useState<string | undefined>(defaultSortBy);
  const [internalSortDir, setInternalSortDir] = useState<SortDirection>(defaultSortDir);
  const activeSortBy = controlledSortBy ?? internalSortBy;
  const activeSortDir = controlledSortDir ?? internalSortDir;

  // Pagination state (persisted pageSize)
  const [internalPage, setInternalPage] = useState<number>(1);
  const [internalPageSize, setInternalPageSize] = useState<number>(() => {
    const saved = readStorage<string>(storageKey, 'pageSize');
    const parsed = saved ? parseInt(saved, 10) : NaN;
    return pageSizeOptions.includes(parsed) ? parsed : defaultPageSize;
  });

  const activePage = controlledPage ?? internalPage;
  const activePageSize = controlledPageSize ?? internalPageSize;

  // Sync persisted pageSize on mount for manual parents
  useEffect(() => {
    if (onPageSizeChange && controlledPageSize === undefined) {
      onPageSizeChange(internalPageSize);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDensityChange = (next: TableDensity) => {
    setDensity(next);
    writeStorage(storageKey, 'density', next);
  };

  const handlePageChange = (nextPage: number) => {
    if (onPageChange) {
      onPageChange(nextPage);
    } else {
      setInternalPage(nextPage);
    }
  };

  const handlePageSizeChange = (nextSize: number) => {
    writeStorage(storageKey, 'pageSize', String(nextSize));
    if (onPageSizeChange) {
      onPageSizeChange(nextSize);
    } else {
      setInternalPageSize(nextSize);
      setInternalPage(1);
    }
  };

  const handleSortClick = (column: DataTableColumn<T>) => {
    const key = column.sortKey ?? column.id;
    const nextDir: SortDirection =
      activeSortBy === key ? (activeSortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    if (onSortChange) {
      onSortChange(key, nextDir);
    } else {
      setInternalSortBy(key);
      setInternalSortDir(nextDir);
      setInternalPage(1);
    }
  };

  // Client-side filter + sort + slice
  const processedData = useMemo(() => {
    if (manual) return data;
    let rows = data;
    if (debouncedSearch && searchAccessor) {
      const q = debouncedSearch.toLowerCase();
      rows = rows.filter((row) => searchAccessor(row).toLowerCase().includes(q));
    }
    if (activeSortBy) {
      const sortCol = columns.find((c) => (c.sortKey ?? c.id) === activeSortBy);
      if (sortCol?.sortAccessor) {
        const accessor = sortCol.sortAccessor;
        rows = [...rows].sort((a, b) => {
          const av = accessor(a);
          const bv = accessor(b);
          if (av === bv) return 0;
          if (av === null || av === undefined) return 1;
          if (bv === null || bv === undefined) return -1;
          const cmp =
            typeof av === 'number' && typeof bv === 'number'
              ? av - bv
              : String(av).localeCompare(String(bv), undefined, { numeric: true });
          return activeSortDir === 'asc' ? cmp : -cmp;
        });
      }
    }
    return rows;
  }, [manual, data, debouncedSearch, searchAccessor, activeSortBy, activeSortDir, columns]);

  const totalItems = manual ? (controlledTotalItems ?? data.length) : processedData.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / activePageSize));
  const safePage = Math.min(Math.max(1, activePage), totalPages);

  useEffect(() => {
    if (!manual && internalPage > totalPages) {
      setInternalPage(totalPages);
    }
  }, [manual, internalPage, totalPages]);

  const visibleRows = useMemo(() => {
    if (manual) return data;
    const start = (safePage - 1) * activePageSize;
    return processedData.slice(start, start + activePageSize);
  }, [manual, data, processedData, safePage, activePageSize]);

  const activeFilterCount =
    (rawSearch.trim().length > 0 ? 1 : 0) +
    filters.filter((f) => f.value !== '').length +
    extraActiveFilterCount;

  const handleResetAll = () => {
    setRawSearch('');
    setDebouncedSearch('');
    if (isSearchControlled) {
      onSearchChange('');
    }
    for (const f of filters) {
      if (f.value !== '') f.onChange('');
    }
    if (onResetFilters) {
      onResetFilters();
    }
    handlePageChange(1);
  };

  const expandedSet = useMemo(() => {
    if (!expandedRowIds) return new Set<string>();
    return expandedRowIds instanceof Set ? expandedRowIds : new Set(expandedRowIds);
  }, [expandedRowIds]);

  const cellPadY = density === 'compact' ? 'py-2' : 'py-3.5';
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * activePageSize + 1;
  const endIdx = Math.min(totalItems, safePage * activePageSize);
  const colCount = columns.length + (renderExpandedRow ? 1 : 0);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      {headerSlot}

      {/* Toolbar */}
      {(searchable || filters.length > 0 || toolbarActions || storageKey) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            {searchable && (
              <div className="relative min-w-[200px] flex-1 max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="search"
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
                  value={rawSearch}
                  onChange={(e) => setRawSearch(e.target.value)}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
                {!rawSearch && (
                  <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-slate-200 bg-white px-1 font-mono text-[10px] text-slate-400 sm:inline-block">
                    /
                  </kbd>
                )}
              </div>
            )}

            {filters.map((filter) => (
              <select
                key={filter.id}
                aria-label={filter.label}
                value={filter.value}
                onChange={(e) => {
                  filter.onChange(e.target.value);
                  handlePageChange(1);
                }}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 py-0 text-xs font-medium text-slate-700 focus:border-slate-900 focus:outline-none"
              >
                {filter.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ))}

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <RotateCcw className="h-3 w-3 text-slate-500" />
                Reset
                <span className="rounded-full bg-slate-900 px-1.5 py-0.2 font-mono text-[10px] text-white">
                  {activeFilterCount}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {toolbarActions}

            <div
              role="group"
              aria-label="Row density"
              className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:inline-flex"
            >
              <button
                type="button"
                aria-pressed={density === 'compact'}
                onClick={() => handleDensityChange('compact')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  density === 'compact'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Compact
              </button>
              <button
                type="button"
                aria-pressed={density === 'comfortable'}
                onClick={() => handleDensityChange('comfortable')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  density === 'comfortable'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Comfortable
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Table Body / States */}
      {loading ? (
        <div className="space-y-2.5 p-5">
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-9 animate-pulse rounded-lg bg-slate-100" />
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-400">
            {emptyIcon ?? <FileText className="h-5 w-5" />}
          </div>
          <h3 className="mt-2.5 text-sm font-semibold text-slate-900">{emptyTitle}</h3>
          <p className="mt-1 max-w-md text-xs text-slate-500">{emptySubtitle}</p>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleResetAll}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                {renderExpandedRow && <th className="w-10 px-3 py-3" aria-label="Expand row" />}
                {columns.map((col) => {
                  const isSortable = Boolean(col.sortKey || col.sortAccessor);
                  const key = col.sortKey ?? col.id;
                  const isActive = activeSortBy === key;
                  const alignClass =
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left';

                  return (
                    <th
                      key={col.id}
                      aria-sort={
                        !isSortable
                          ? undefined
                          : isActive
                            ? activeSortDir === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                      }
                      className={`whitespace-nowrap px-4 py-3 ${alignClass} ${col.headerClassName ?? ''}`}
                    >
                      {isSortable ? (
                        <button
                          type="button"
                          onClick={() => handleSortClick(col)}
                          className={`inline-flex items-center gap-1 font-semibold uppercase tracking-wider transition hover:text-slate-900 ${
                            isActive ? 'text-slate-900' : 'text-slate-500'
                          } ${col.align === 'right' ? 'flex-row-reverse' : ''}`}
                        >
                          <span>{col.header}</span>
                          {isActive ? (
                            activeSortDir === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5 text-slate-900" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5 text-slate-900" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.map((row) => {
                const rowId = getRowId(row);
                const isExpanded = expandedSet.has(rowId);
                const customClass = getRowClassName ? getRowClassName(row) : 'bg-white';

                return (
                  <Fragment key={rowId}>
                    <tr
                      tabIndex={onRowClick && !renderExpandedRow ? 0 : undefined}
                      role={onRowClick && !renderExpandedRow ? 'button' : undefined}
                      aria-label={
                        onRowClick && !renderExpandedRow && getRowAriaLabel
                          ? getRowAriaLabel(row)
                          : undefined
                      }
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      onKeyDown={
                        onRowClick && !renderExpandedRow
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onRowClick(row);
                              }
                            }
                          : undefined
                      }
                      className={`transition hover:bg-slate-50 ${
                        onRowClick
                          ? 'cursor-pointer focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900'
                          : ''
                      } ${customClass}`}
                    >
                      {renderExpandedRow && (
                        <td className={`w-10 px-3 ${cellPadY}`}>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? 'Collapse row details' : 'Expand row details'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleExpand?.(row);
                            }}
                            className="flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>
                      )}

                      {columns.map((col) => {
                        const alignClass =
                          col.align === 'right'
                            ? 'text-right'
                            : col.align === 'center'
                              ? 'text-center'
                              : 'text-left';
                        return (
                          <td
                            key={col.id}
                            className={`px-4 ${cellPadY} ${alignClass} ${col.cellClassName ?? ''}`}
                          >
                            {col.render(row)}
                          </td>
                        );
                      })}
                    </tr>

                    {renderExpandedRow && isExpanded && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={colCount} className="border-t border-slate-100 px-5 py-4">
                          {renderExpandedRow(row)}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Footer — always visible when totalItems > 0 */}
      {totalItems > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/50 px-4 py-2.5 text-xs text-slate-600 sm:px-5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[11px] tabular-nums text-slate-600">
              Showing {startIdx}–{endIdx} of {totalItems} results
            </span>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <span>Rows per page</span>
              <select
                aria-label="Rows per page"
                value={activePageSize}
                onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                className="h-7 rounded-md border border-slate-200 bg-white px-1.5 font-mono text-[11px] text-slate-800 focus:border-slate-900 focus:outline-none"
              >
                {pageSizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="First page"
              disabled={safePage <= 1}
              onClick={() => handlePageChange(1)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronFirst className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Previous page"
              disabled={safePage <= 1}
              onClick={() => handlePageChange(Math.max(1, safePage - 1))}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>

            <div className="hidden items-center gap-1 sm:flex">
              {getPageNumbers(safePage, totalPages).map((p, idx) =>
                p === 'ellipsis' ? (
                  <span key={`e-${idx}`} className="px-1.5 text-[11px] text-slate-400">
                    …
                  </span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    aria-current={p === safePage ? 'page' : undefined}
                    onClick={() => handlePageChange(p)}
                    className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-md border px-2 font-mono text-[11px] font-medium transition ${
                      p === safePage
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {p}
                  </button>
                )
              )}
            </div>

            <button
              type="button"
              aria-label="Next page"
              disabled={safePage >= totalPages}
              onClick={() => handlePageChange(Math.min(totalPages, safePage + 1))}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Last page"
              disabled={safePage >= totalPages}
              onClick={() => handlePageChange(totalPages)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLast className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
