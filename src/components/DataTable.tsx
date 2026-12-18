import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface Column<T> {
  key: string
  header: string
  width?: number | string
  align?: 'left' | 'center' | 'right'
  sortValue?: (row: T) => string | number
  render: (row: T) => ReactNode
}

export interface DataTableProps<T> {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  empty?: ReactNode
  maxHeight?: number
  rowHeight?: number
  virtualizeThreshold?: number
  className?: string
}

type SortState = { key: string; direction: 'asc' | 'desc' } | null

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  empty,
  maxHeight = 560,
  rowHeight = 40,
  virtualizeThreshold = 80,
  className,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<SortState>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const sortedRows = useMemo(() => {
    if (!sort) return rows
    const column = columns.find((item) => item.key === sort.key)
    if (!column?.sortValue) return rows
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
      const va = column.sortValue!(a)
      const vb = column.sortValue!(b)
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor
      return String(va).localeCompare(String(vb), 'zh-CN') * factor
    })
  }, [rows, sort, columns])

  const virtualized = sortedRows.length > virtualizeThreshold
  const virtualizer = useVirtualizer({
    count: virtualized ? sortedRows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  })

  const gridTemplateColumns = columns
    .map((column) =>
      typeof column.width === 'number'
        ? `${column.width}px`
        : column.width
          ? column.width
          : 'minmax(120px, 1fr)',
    )
    .join(' ')

  const toggleSort = (column: Column<T>) => {
    if (!column.sortValue) return
    setSort((current) => {
      if (!current || current.key !== column.key) return { key: column.key, direction: 'asc' }
      if (current.direction === 'asc') return { key: column.key, direction: 'desc' }
      return null
    })
  }

  if (rows.length === 0 && empty) return <>{empty}</>

  const renderRow = (row: T, style?: React.CSSProperties) => (
    <div
      key={rowKey(row)}
      role="row"
      style={{ ...style, gridTemplateColumns }}
      onClick={onRowClick ? () => onRowClick(row) : undefined}
      className={cn(
        'grid items-center border-b border-slate-100 text-[13px] text-slate-700 transition-colors last:border-b-0 dark:border-slate-800/70 dark:text-slate-200',
        onRowClick && 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50',
      )}
    >
      {columns.map((column) => (
        <div
          key={column.key}
          role="cell"
          className={cn(
            'min-w-0 truncate px-3',
            column.align === 'right' && 'text-right',
            column.align === 'center' && 'text-center',
          )}
        >
          {column.render(row)}
        </div>
      ))}
    </div>
  )

  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900',
        className,
      )}
    >
      <div className="overflow-x-auto">
        <div style={{ minWidth: 640 }}>
          <div
            role="row"
            style={{ gridTemplateColumns }}
            className="grid items-center border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400"
          >
            {columns.map((column) => (
              <button
                key={column.key}
                type="button"
                onClick={() => toggleSort(column)}
                className={cn(
                  'flex h-9 min-w-0 items-center gap-1 px-3 text-left font-medium outline-none select-none',
                  column.align === 'right' && 'justify-end',
                  column.align === 'center' && 'justify-center',
                  column.sortValue ? 'cursor-pointer hover:text-slate-800 dark:hover:text-slate-200' : 'cursor-default',
                )}
              >
                <span className="truncate">{column.header}</span>
                {column.sortValue &&
                  (sort?.key === column.key ? (
                    sort.direction === 'asc' ? (
                      <ArrowUp className="h-3 w-3 shrink-0 text-blue-600" />
                    ) : (
                      <ArrowDown className="h-3 w-3 shrink-0 text-blue-600" />
                    )
                  ) : (
                    <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-40" />
                  ))}
              </button>
            ))}
          </div>

          <div ref={scrollRef} style={{ maxHeight }} className="overflow-y-auto">
            {virtualized ? (
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const row = sortedRows[virtualRow.index]
                  return renderRow(row, {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  })
                })}
              </div>
            ) : (
              sortedRows.map((row) => renderRow(row, { minHeight: rowHeight }))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}