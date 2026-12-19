import type { MutableRefObject, ReactNode } from 'react'
import type { CustomColumnsBinding } from './useCustomFields'

export interface GridSelectOption {
  value: string
  label: string
}

export type GridCellType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'datetime'
  | 'select'
  | 'boolean'
  | 'tags'
  | 'person'
  | 'personMulti'
  | 'custom'

export interface CellEditorContext<T> {
  row: T
  value: unknown
  error?: string
  setValue: (value: unknown) => void
  commit: (value?: unknown) => void
  cancel: () => void
}

export interface SpreadsheetColumn<T> {
  id: string
  header: string
  /** 默认列宽（px） */
  width?: number
  minWidth?: number
  align?: 'left' | 'center' | 'right'
  required?: boolean
  sortable?: boolean
  hideable?: boolean
  defaultHidden?: boolean
  /** 只读列：跳过粘贴，不参与编辑 */
  readOnly?: boolean | ((row: T) => boolean)
  type?: GridCellType
  options?: GridSelectOption[]
  allowEmpty?: boolean
  placeholder?: string
  /** 取单元格值（默认取 row[id]） */
  getValue?: (row: T) => unknown
  /** 把编辑后的值转成记录补丁（默认 { [id]: value }） */
  applyPatch?: (value: unknown, row: T) => Record<string, unknown>
  /** 展示与 TSV 复制的文本 */
  format?: (value: unknown, row: T) => string
  /** 把粘贴的文本解析成值，校验失败时抛出 Error */
  parse?: (text: string, row: T) => unknown
  render?: (value: unknown, row: T) => ReactNode
  editor?: (ctx: CellEditorContext<T>) => ReactNode
  validate?: (value: unknown, row: T) => string | null
  cellClassName?: string
  /** 解析后先做默认校验（必填等），可覆盖 */
  parseFallback?: boolean
  /** 清空单元格时写入的值（默认按 type 推断） */
  emptyValue?: unknown
}

export interface GridRowMeta {
  readOnly?: boolean
  canDelete?: boolean
  indent?: number
  className?: string
}

export interface GridApplyResult {
  created?: Array<{ id: string; data: any }>
}

export type GridApplyBatch = (
  updates: Array<{ id: string; patch: Record<string, unknown> }>,
  creates: Array<Record<string, unknown>>,
) => Promise<GridApplyResult | void>

export interface GridUndoAction {
  label: string
  undo: () => Promise<void> | void
  redo: () => Promise<void> | void
}

export interface SpreadsheetGridHandle {
  addRow: () => void
  focus: () => void
}

export type GridRef = MutableRefObject<SpreadsheetGridHandle | null> | undefined

export interface SpreadsheetGridProps<T extends Record<string, any>> {
  /** 页面唯一 ID，用于保存/同步列宽、列显隐、排序 */
  tableId: string
  rows: T[]
  getRowId: (row: T) => string
  columns: SpreadsheetColumn<T>[]
  rowMeta?: (row: T) => GridRowMeta
  /** 新增草稿行的默认值；提供后显示“+ 新增一行” */
  createDefaults?: () => Partial<T>
  /** 把用户输入规范成创建记录所需的字段（默认直接使用草稿数据） */
  normalizeCreate?: (draft: T) => Record<string, unknown>
  onApplyBatch: GridApplyBatch
  /** 撤销新增时软删除；不提供则新增不进入撤销栈 */
  onDeleteIds?: (ids: string[]) => Promise<void>
  /** 重做新增时恢复记录 */
  onRestoreRows?: (rows: Array<Record<string, any>>) => Promise<void>
  /** 批量删除（网格确认后调用），返回可撤销动作 */
  onDeleteRows?: (rows: T[]) => Promise<GridUndoAction | void>
  deleteConfirm?: {
    title: string
    description: (count: number) => string
    confirmText?: string
  }
  /** 整行校验，返回 列ID -> 错误文案 */
  validateRow?: (draft: T, existing?: T) => Record<string, string>
  emptyText?: string
  gridRef?: GridRef
  /** 是否允许行多选（默认提供 onDeleteRows 时开启） */
  enableRowSelect?: boolean
  /** 是否允许列排序（树形表格可关闭） */
  enableSorting?: boolean
  /** 滚动区最大高度类名 */
  maxHeightClass?: string
  /** 自定义列绑定：传入后启用添加/编辑/共享/系统列与自定义筛选 */
  customColumns?: CustomColumnsBinding
  /** 导出 .xlsx 时使用的文件名（不含日期与扩展名） */
  exportName?: string
}
