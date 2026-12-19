import type { GridCellType } from './types'
import { todayISO } from '@/lib/utils'

export interface ExportableColumn<T> {
  header: string
  width?: number
  type?: GridCellType
  getValue: (row: T) => unknown
  format: (value: unknown, row: T) => string
}

function parseDateCell(raw: unknown, includeTime: boolean): Date | string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const match = includeTime
    ? text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
    : text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return text
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4] ?? 0)
  const minute = Number(match[5] ?? 0)
  const date = new Date(year, month - 1, day, hour, minute)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return text
  }
  return date
}

function cellForExport<T>(
  column: ExportableColumn<T>,
  raw: unknown,
  row: T,
): string | number | boolean | Date {
  if (raw === null || raw === undefined) return ''
  if (column.type === 'boolean' || typeof raw === 'boolean') {
    return Boolean(raw)
  }
  if (column.type === 'date' || column.type === 'datetime') {
    return parseDateCell(raw, column.type === 'datetime')
  }
  if (column.type === 'number' || typeof raw === 'number') {
    const num = Number(raw)
    return Number.isFinite(num) ? num : String(raw)
  }
  return column.format(raw, row)
}

export function buildExportFileName(name: string): string {
  const cleaned = name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-')
  return `${cleaned || 'FocusPM-表格'}-${todayISO()}.xlsx`
}

/** 把当前可见列和筛选后的行导出为 .xlsx；数字、日期、勾选保持单元格类型 */
export async function exportTableToXlsx<T>({
  fileName,
  columns,
  rows,
}: {
  fileName: string
  columns: ExportableColumn<T>[]
  rows: T[]
}): Promise<void> {
  const XLSX = await import('xlsx')
  const header = columns.map((column) => column.header)
  const data = rows.map((row) =>
    columns.map((column) => cellForExport(column, column.getValue(row), row)),
  )
  const worksheet = XLSX.utils.aoa_to_sheet([header, ...data], { cellDates: true })
  worksheet['!cols'] = columns.map((column) => ({
    wch: Math.max(8, Math.min(48, Math.round((column.width ?? 160) / 7))),
  }))
  if (rows.length > 0) {
    worksheet['!autofilter'] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: rows.length, c: Math.max(0, columns.length - 1) },
      }),
    }
  }
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, '数据')
  XLSX.writeFile(workbook, fileName, { cellDates: true })
}