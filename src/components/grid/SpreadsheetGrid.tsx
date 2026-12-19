import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnOrderState,
  type ColumnSizingState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table'
import { toast } from 'sonner'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  Filter,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react'
import { Badge, Button, ConfirmDialog } from '@/components/ui'
import { useLiveRecords } from '@/db/hooks'
import { cn } from '@/lib/utils'
import { pushGridUndo, redoGridAction, undoGridAction, useGridUndoVersion, getGridUndoState } from './undo'
import { saveTableLayout, type TableLayoutPayload } from './preferences'
import { buildCustomColumns } from './customFieldColumns'
import { CustomFieldDialog, CustomFieldFilterPanel } from './CustomFieldControls'
import {
  customColumnId,
  fieldGroup,
  matchesCustomFilters,
  withCustomDefaults,
  type CustomFieldFilterMap,
  type PersonLite,
} from './customFieldModel'
import { buildExportFileName, exportTableToXlsx } from './tableExport'
import type { TableField } from '@/types/models'
import type {
  CellEditorContext,
  GridRowMeta,
  GridSelectOption,
  GridUndoAction,
  SpreadsheetColumn,
  SpreadsheetGridHandle,
  SpreadsheetGridProps,
} from './types'

const ROW_H = 40
const HEADER_H = 36
const CHECK_W = 40
const VIRTUAL_THRESHOLD = 80

interface Wrapper<T> {
  key: string
  data: T
  draft: boolean
  meta: GridRowMeta
}

interface Draft<T> {
  key: string
  data: T
}

interface CellPos {
  rowKey: string
  colId: string
}

type Selection = { anchor: CellPos; focus: CellPos }

function cloneValue<T>(value: T): T {
  if (value === undefined) return value
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'number') return Number.isNaN(value)
  return false
}

function getCellValue<T>(col: SpreadsheetColumn<T>, row: T): unknown {
  if (col.getValue) return col.getValue(row)
  return (row as Record<string, unknown>)[col.id]
}

function optionLabel(options: GridSelectOption[] | undefined, value: unknown): string {
  if (!options) return value === null || value === undefined ? '' : String(value)
  const found = options.find((option) => option.value === String(value))
  return found ? found.label : value === null || value === undefined ? '' : String(value)
}

function formatCell<T>(col: SpreadsheetColumn<T>, value: unknown, row: T): string {
  if (col.format) return col.format(value, row)
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (col.type === 'select') return optionLabel(col.options, value)
  if (Array.isArray(value)) return value.join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function parseByColumn<T>(col: SpreadsheetColumn<T>, text: string, row: T): unknown {
  if (col.parse) return col.parse(text, row)
  const trimmed = text.trim()
  switch (col.type) {
    case 'number': {
      if (trimmed === '') return col.required ? NaN : null
      const normalized = trimmed.replace(/%$/, '')
      const num = Number(normalized)
      if (Number.isNaN(num)) throw new Error(`「${col.header}」必须是数字`)
      return num
    }
    case 'select':
    case 'person': {
      if (trimmed === '') return ''
      if (col.type === 'person') throw new Error(`「${col.header}」请从下拉列表选择人员`)
      const options = col.options ?? []
      const byValue = options.find((option) => option.value === trimmed)
      if (byValue) return byValue.value
      const byLabel = options.find(
        (option) => option.label === trimmed || option.label.toLowerCase() === trimmed.toLowerCase(),
      )
      if (byLabel) return byLabel.value
      throw new Error(`「${col.header}」没有选项「${trimmed}」`)
    }
    case 'boolean': {
      if (trimmed === '') return false
      const lower = trimmed.toLowerCase()
      if (['true', '1', '是', 'yes', 'y'].includes(lower)) return true
      if (['false', '0', '否', 'no', 'n'].includes(lower)) return false
      throw new Error(`「${col.header}」请填写 是 / 否`)
    }
    case 'tags':
      return trimmed
        ? trimmed
            .split(/[,，、]/)
            .map((part) => part.trim())
            .filter(Boolean)
        : []
    default:
      return text
  }
}

function normalizeEditorValue<T>(col: SpreadsheetColumn<T>, raw: unknown): unknown {
  if (col.type === 'number' && typeof raw === 'string') {
    if (raw.trim() === '') return null
    const parsed = Number(raw.replace(/%$/, ''))
    return Number.isNaN(parsed) ? raw : parsed
  }
  if (col.type === 'tags' && typeof raw === 'string') {
    return raw
      .split(/[,，、]/)
      .map((part) => part.trim())
      .filter(Boolean)
  }
  if (col.type === 'boolean' && typeof raw === 'string') {
    return raw === 'true'
  }
  return raw
}

function validateCell<T>(col: SpreadsheetColumn<T>, value: unknown, row: T): string | null {
  if (col.required && isEmptyValue(value)) return `「${col.header}」不能为空`
  if (col.type === 'number' && typeof value === 'number' && Number.isNaN(value)) {
    return `「${col.header}」必须是数字`
  }
  if (col.validate) {
    const message = col.validate(value, row)
    if (message) return message
  }
  return null
}

function inputDisplay(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

function isColReadOnly<T>(col: SpreadsheetColumn<T>, row: T): boolean {
  return typeof col.readOnly === 'function' ? col.readOnly(row) : Boolean(col.readOnly)
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(max-width: 767px)')
    const onChange = () => setIsMobile(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return isMobile
}

export function SpreadsheetGrid<T extends Record<string, any>>({
  tableId,
  rows,
  getRowId,
  columns,
  rowMeta,
  createDefaults,
  normalizeCreate,
  onApplyBatch,
  onDeleteIds,
  onRestoreRows,
  onDeleteRows,
  deleteConfirm,
  validateRow,
  emptyText = '暂无数据',
  gridRef,
  enableRowSelect,
  enableSorting = true,
  maxHeightClass = 'max-h-[calc(100vh-270px)] min-h-[160px]',
  customColumns,
  exportName,
}: SpreadsheetGridProps<T>) {
  const isMobile = useIsMobile()
  const rowSelectionEnabled = enableRowSelect ?? Boolean(onDeleteRows)
  const allColumns = useMemo(() => {
    if (!customColumns) return columns
    const custom = buildCustomColumns<T>(customColumns.fields, customColumns.people)
    const actionIndex = columns.findIndex((col) => col.id === 'actions')
    if (actionIndex < 0) return [...columns, ...custom]
    return [...columns.slice(0, actionIndex), ...custom, ...columns.slice(actionIndex)]
  }, [columns, customColumns])
  const specMap = useMemo(() => new Map(allColumns.map((col) => [col.id, col])), [allColumns])
  const customFieldMap = useMemo(
    () => new Map((customColumns?.fields ?? []).map((field) => [customColumnId(field.id), field])),
    [customColumns?.fields],
  )
  const EMPTY_PEOPLE: PersonLite[] = useMemo(() => [], [])
  const customPeople = customColumns?.people ?? EMPTY_PEOPLE
  const customPeopleById = useMemo(
    () => new Map(customPeople.map((person) => [person.id, person])),
    [customPeople],
  )
  const applyDraftCustomDefaults = useCallback(
    (data: T): T =>
      customColumns ? withCustomDefaults(data, customColumns.fields, customColumns.people) : data,
    [customColumns],
  )
  const attachCustomValues = useCallback(
    (payload: Record<string, unknown>, data: T): Record<string, unknown> => {
      if (!customColumns) return payload
      const values = (data as { customValues?: Record<string, unknown> }).customValues
      return { ...payload, customValues: values ? { ...values } : {} }
    },
    [customColumns],
  )

  /* ------------------------------ 布局偏好 ------------------------------ */
  const prefs = useLiveRecords('tablePreferences')
  const stored = prefs.find((item) => item.id === tableId)
  const defaultVisibility = useMemo<VisibilityState>(() => {
    const result: VisibilityState = {}
    for (const col of allColumns) result[col.id] = !col.defaultHidden
    return result
  }, [allColumns])

  const [columnSizing, setColumnSizingState] = useState<ColumnSizingState>({})
  const [columnVisibility, setColumnVisibilityState] = useState<VisibilityState>(defaultVisibility)
  const [sorting, setSortingState] = useState<SortingState>([])
  const [columnOrder, setColumnOrderState] = useState<ColumnOrderState>([])
  const sizingRef = useRef(columnSizing)
  const visibilityRef = useRef(columnVisibility)
  const sortingRef = useRef(sorting)
  const columnOrderRef = useRef(columnOrder)

  const setColumnSizing = useCallback((value: ColumnSizingState | ((prev: ColumnSizingState) => ColumnSizingState)) => {
    const next = typeof value === 'function' ? value(sizingRef.current) : value
    sizingRef.current = next
    setColumnSizingState(next)
  }, [])
  const setColumnVisibility = useCallback((value: VisibilityState) => {
    visibilityRef.current = value
    setColumnVisibilityState(value)
  }, [])
  const setSorting = useCallback((value: SortingState) => {
    sortingRef.current = value
    setSortingState(value)
  }, [])
  const setColumnOrder = useCallback((value: ColumnOrderState) => {
    columnOrderRef.current = value
    setColumnOrderState(value)
  }, [])

  const lastHydratedRef = useRef('')
  useEffect(() => {
    const signature = `${tableId}:${stored ? stored.updatedAt : 'none'}`
    if (lastHydratedRef.current === signature) return
    lastHydratedRef.current = signature
    setColumnSizing(stored?.sizing ? { ...stored.sizing } : {})
    setColumnVisibility({ ...defaultVisibility, ...(stored?.visibility ?? {}) })
    setSorting(Array.isArray(stored?.sorting) ? [...stored.sorting] : [])
    setColumnOrder(Array.isArray(stored?.columnOrder) ? [...stored.columnOrder] : [])
  }, [tableId, stored, defaultVisibility, setColumnSizing, setColumnVisibility, setSorting, setColumnOrder])

  const persistLayout = useCallback(
    (patch: Partial<TableLayoutPayload>) => {
      const payload: TableLayoutPayload = {
        sizing: patch.sizing ?? sizingRef.current,
        visibility: patch.visibility ?? visibilityRef.current,
        sorting: patch.sorting ?? sortingRef.current,
        columnOrder: patch.columnOrder ?? columnOrderRef.current,
      }
      void saveTableLayout(tableId, payload).catch((error) => {
        console.error('保存表格布局失败', error)
      })
    },
    [tableId],
  )

  /* ------------------------------ 行数据与草稿 ------------------------------ */
  const [drafts, setDrafts] = useState<Draft<T>[]>([])
  const draftSeqRef = useRef(0)

  const [customFilters, setCustomFilters] = useState<CustomFieldFilterMap>({})
  const filteredRows = useMemo(
    () =>
      customColumns && customColumns.fields.length > 0
        ? rows.filter((row) =>
            matchesCustomFilters(row, customColumns.fields, customFilters, customPeopleById),
          )
        : rows,
    [rows, customColumns, customFilters, customPeopleById],
  )
  const existingWrappers = useMemo<Wrapper<T>[]>(
    () =>
      filteredRows.map((row) => ({
        key: getRowId(row),
        data: row,
        draft: false,
        meta: rowMeta ? rowMeta(row) : {},
      })),
    [filteredRows, getRowId, rowMeta],
  )
  const draftWrappers = useMemo<Wrapper<T>[]>(
    () =>
      drafts.map((draft) => ({
        key: draft.key,
        data: draft.data,
        draft: true,
        meta: {},
      })),
    [drafts],
  )

  const columnDefs = useMemo<ColumnDef<Wrapper<T>>[]>(() => {
    const defs: ColumnDef<Wrapper<T>>[] = []
    if (rowSelectionEnabled) {
      defs.push({
        id: '__select',
        header: '',
        size: CHECK_W,
        enableSorting: false,
        enableHiding: false,
        accessorFn: () => '',
      })
    }
    for (const col of allColumns) {
      defs.push({
        id: col.id,
        header: col.header,
        size: col.width ?? 170,
        minSize: col.minWidth ?? 64,
        enableSorting: enableSorting && col.sortable !== false && !col.readOnly,
        enableHiding: col.hideable !== false,
        accessorFn: (wrapper) => getCellValue(col, wrapper.data),
      })
    }
    return defs
  }, [allColumns, rowSelectionEnabled, enableSorting])

  const table = useReactTable({
    data: existingWrappers,
    columns: columnDefs,
    state: { columnSizing, columnVisibility, sorting, columnOrder },
    columnResizeMode: 'onChange',
    enableSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const visibleLeafColumns = table
    .getAllLeafColumns()
    .filter((column) => column.id !== '__select' && column.getIsVisible())
  const visibleCols = useMemo(
    () =>
      (void columnSizing, visibleLeafColumns)
        .map((column) => ({
          id: column.id,
          spec: specMap.get(column.id),
          size: column.getSize() || specMap.get(column.id)?.width || 170,
        }))
        .filter((item): item is { id: string; spec: SpreadsheetColumn<T>; size: number } => Boolean(item.spec)),
    [visibleLeafColumns, specMap, columnSizing],
  )

  const sortedExisting = table.getRowModel().rows.map((row) => row.original)
  const orderedRows = useMemo<Wrapper<T>[]>(
    () => [...sortedExisting, ...draftWrappers],
    [sortedExisting, draftWrappers],
  )

  const orderedRowsRef = useRef(orderedRows)
  orderedRowsRef.current = orderedRows
  const visibleColsRef = useRef(visibleCols)
  visibleColsRef.current = visibleCols

  const findRow = useCallback((rowKey: string) => {
    return orderedRowsRef.current.find((row) => row.key === rowKey)
  }, [])

  /* ------------------------------ 选中与编辑状态 ------------------------------ */
  const [selection, setSelection] = useState<Selection | null>(null)
  const selectionRef = useRef<Selection | null>(null)
  selectionRef.current = selection

  interface EditingState {
    rowKey: string
    colId: string
    session: number
  }
  const [editing, setEditingState] = useState<EditingState | null>(null)
  const editingRef = useRef<EditingState | null>(null)
  const editValueRef = useRef<unknown>('')
  const [editValue, setEditValueState] = useState<unknown>('')
  const [editError, setEditError] = useState<string | null>(null)
  const editSessionRef = useRef(0)

  const setEditing = useCallback((next: EditingState | null) => {
    editingRef.current = next
    setEditingState(next)
  }, [])
  const updateEditValue = useCallback((value: unknown) => {
    editValueRef.current = value
    setEditValueState(value)
  }, [])

  useEffect(() => {
    setDrafts([])
    setSelection(null)
    setEditing(null)
  }, [tableId, setEditing])

  const [cellErrors, setCellErrors] = useState<Record<string, string>>({})
  const cellErrorKey = (rowKey: string, colId: string) => `${rowKey}::${colId}`
  const clearCellError = useCallback((rowKey: string, colId: string) => {
    const key = `${rowKey}::${colId}`
    setCellErrors((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  /* ------------------------------ 行多选 / 批量删除 ------------------------------ */
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(() => new Set())
  const deletableRows = useMemo(
    () =>
      rowSelectionEnabled
        ? orderedRows.filter((row) => !row.draft && !row.meta.readOnly && row.meta.canDelete !== false)
        : [],
    [orderedRows, rowSelectionEnabled],
  )
  useEffect(() => {
    const valid = new Set(deletableRows.map((row) => row.key))
    setSelectedRowKeys((prev) => {
      let changed = false
      const next = new Set<string>()
      for (const key of prev) {
        if (valid.has(key)) next.add(key)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [deletableRows])

  const allDeletableSelected = deletableRows.length > 0 && deletableRows.every((row) => selectedRowKeys.has(row.key))
  const toggleRow = (key: string) => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const toggleAllRows = () => {
    if (allDeletableSelected) setSelectedRowKeys(new Set())
    else setSelectedRowKeys(new Set(deletableRows.map((row) => row.key)))
  }
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)

  /* ------------------------------ 撤销 / 重做 ------------------------------ */
  const undoVersion = useGridUndoVersion(tableId)
  void undoVersion
  const undoState = getGridUndoState(tableId)
  const runUndo = useCallback(async () => {
    try {
      const label = await undoGridAction(tableId)
      if (label) toast.success(`已撤销：${label}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '撤销失败')
    }
  }, [tableId])
  const runRedo = useCallback(async () => {
    try {
      const label = await redoGridAction(tableId)
      if (label) toast.success(`已重做：${label}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '重做失败')
    }
  }, [tableId])

  /* ------------------------------ 滚动与可视区域 ------------------------------ */
  const scrollRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 560 })
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setScroll((prev) => {
      const next = { top: el.scrollTop, height: el.clientHeight }
      return prev.top === next.top && prev.height === next.height ? prev : next
    })
    update()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update)
      observer.observe(el)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [tableId])

  const shouldWindow = orderedRows.length > VIRTUAL_THRESHOLD
  const windowRange = useMemo(() => {
    if (!shouldWindow) return { start: 0, end: orderedRows.length }
    const firstVisible = Math.floor((scroll.top - HEADER_H) / ROW_H)
    const lastVisible = Math.ceil((scroll.top + scroll.height - HEADER_H) / ROW_H)
    const start = Math.max(0, firstVisible - 8)
    const end = Math.min(orderedRows.length, lastVisible + 8)
    return { start, end }
  }, [shouldWindow, scroll, orderedRows.length])
  const renderedRows = shouldWindow
    ? orderedRows.slice(windowRange.start, windowRange.end)
    : orderedRows

  const totalWidth = useMemo(() => {
    const widths = visibleCols.reduce((sum, col) => sum + col.size, 0)
    return widths + (rowSelectionEnabled ? CHECK_W : 0)
  }, [visibleCols, rowSelectionEnabled])
  const gridTemplateColumns = useMemo(() => {
    const base = visibleCols.map((col) => `${col.size}px`)
    return (rowSelectionEnabled ? [`${CHECK_W}px`, ...base] : base).join(' ')
  }, [visibleCols, rowSelectionEnabled])

  const ensureCellVisible = useCallback(
    (rowIndex: number, colIndex: number) => {
      const el = scrollRef.current
      if (!el) return
      const y = rowIndex * ROW_H
      if (y < el.scrollTop) el.scrollTop = y
      else if (y + ROW_H > el.scrollTop + el.clientHeight - HEADER_H) {
        el.scrollTop = y + ROW_H - el.clientHeight + HEADER_H
      }
      let xBefore = rowSelectionEnabled ? CHECK_W : 0
      for (let i = 0; i < colIndex; i += 1) xBefore += visibleCols[i]?.size ?? 0
      const xAfter = xBefore + (visibleCols[colIndex]?.size ?? 0)
      if (xBefore < el.scrollLeft) el.scrollLeft = xBefore
      else if (xAfter > el.scrollLeft + el.clientWidth) el.scrollLeft = xAfter - el.clientWidth + 8
    },
    [visibleCols, rowSelectionEnabled],
  )

  const selectCell = useCallback((rowKey: string, colId: string, extend = false) => {
    setSelection((prev) =>
      extend && prev
        ? { ...prev, focus: { rowKey, colId } }
        : { anchor: { rowKey, colId }, focus: { rowKey, colId } },
    )
  }, [])

  const getRange = useCallback((sel: Selection | null): { r1: number; r2: number; c1: number; c2: number } | null => {
    if (!sel) return null
    const rowsNow = orderedRowsRef.current
    const colsNow = visibleColsRef.current
    const ar = rowsNow.findIndex((row) => row.key === sel.anchor.rowKey)
    const fr = rowsNow.findIndex((row) => row.key === sel.focus.rowKey)
    const ac = colsNow.findIndex((col) => col.id === sel.anchor.colId)
    const fc = colsNow.findIndex((col) => col.id === sel.focus.colId)
    if (ar < 0 || fr < 0 || ac < 0 || fc < 0) return null
    return {
      r1: Math.min(ar, fr),
      r2: Math.max(ar, fr),
      c1: Math.min(ac, fc),
      c2: Math.max(ac, fc),
    }
  }, [])

  // 选中的行/列消失时清理选区
  useEffect(() => {
    if (!selection) return
    if (!getRange(selection)) setSelection(null)
  }, [orderedRows, visibleCols, selection, getRange])

  /* ------------------------------ 编辑与提交 ------------------------------ */
  const startEdit = useCallback(
    (rowKey: string, colId: string, initialValue?: unknown) => {
      const wrapper = findRow(rowKey)
      const spec = specMap.get(colId)
      if (!wrapper || !spec) return
      if (wrapper.meta.readOnly || isColReadOnly(spec, wrapper.data)) return
      const session = (editSessionRef.current += 1)
      setEditing({ rowKey, colId, session })
      const raw = initialValue !== undefined ? initialValue : getCellValue(spec, wrapper.data)
      let editorValue: unknown = raw ?? ''
      if (spec.type === 'tags' && Array.isArray(raw)) editorValue = raw.join(', ')
      if (spec.type === 'boolean') editorValue = raw ? 'true' : 'false'
      if (spec.type === 'number' && raw !== null && raw !== undefined) editorValue = String(raw)
      if (spec.type === 'personMulti' && !Array.isArray(raw)) editorValue = []
      updateEditValue(editorValue)
      setEditError(null)
      clearCellError(rowKey, colId)
    },
    [findRow, specMap, setEditing, updateEditValue, clearCellError],
  )

  const cancelEditing = useCallback(() => {
    editSessionRef.current += 1
    setEditing(null)
    updateEditValue('')
    setEditError(null)
  }, [setEditing, updateEditValue])

  const validateDraftAll = useCallback(
    (data: T): Record<string, string> => {
      const errors: Record<string, string> = {}
      for (const col of allColumns) {
        if (col.id === 'actions' || col.readOnly === true) continue
        if (typeof col.readOnly === 'function' && col.readOnly(data) && !col.required) continue
        const value = getCellValue(col, data)
        const message = validateCell(col, value, data)
        if (message) errors[col.id] = message
      }
      if (validateRow) {
        const rowErrors = validateRow(data)
        for (const [key, message] of Object.entries(rowErrors)) {
          if (message) errors[key] = message
        }
      }
      return errors
    },
    [allColumns, validateRow],
  )

  const commitEditing = useCallback(
    async (session = editSessionRef.current, override?: unknown, opts?: { keepOnError?: boolean }): Promise<boolean> => {
      const current = editingRef.current
      if (!current || current.session !== session) return false
      const wrapper = findRow(current.rowKey)
      const spec = specMap.get(current.colId)
      if (!wrapper || !spec) {
        cancelEditing()
        return false
      }
      const raw = override !== undefined ? override : editValueRef.current
      const value = normalizeEditorValue(spec, raw)
      const fail = (message: string, rowKey = current.rowKey, colId = current.colId) => {
        setCellErrors((prev) => ({ ...prev, [cellErrorKey(rowKey, colId)]: message }))
        setEditError(message)
        toast.error(message)
        if (!opts?.keepOnError) cancelEditing()
        return false
      }

      if (wrapper.draft) {
        const patch = spec.applyPatch ? spec.applyPatch(value, wrapper.data) : { [spec.id]: value }
        const nextData = { ...wrapper.data, ...patch } as T
        setDrafts((prev) => prev.map((draft) => (draft.key === wrapper.key ? { ...draft, data: nextData } : draft)))
        const errors = validateDraftAll(nextData)
        if (Object.keys(errors).length > 0) {
          const firstKey = Object.keys(errors).find((key) => errors[key]) ?? spec.id
          const message = errors[firstKey] ?? '请检查必填项'
          setCellErrors((prev) => {
            const next = { ...prev }
            for (const [colId, err] of Object.entries(errors)) {
              if (err) next[cellErrorKey(wrapper.key, colId)] = err
            }
            return next
          })
          setEditError(message)
          if (!opts?.keepOnError) cancelEditing()
          return false
        }
        // 草稿校验通过：自动写入；成功后移除草稿并记录一步可撤销操作
        setEditing(null)
        updateEditValue('')
        setEditError(null)
        setCellErrors((prev) => {
          const next = { ...prev }
          for (const col of allColumns) delete next[cellErrorKey(wrapper.key, col.id)]
          return next
        })
        try {
          const rawPayload = normalizeCreate
            ? normalizeCreate(nextData)
            : (() => {
                const copy = { ...nextData } as Record<string, unknown>
                delete copy.id
                return copy
              })()
          const payload = attachCustomValues(rawPayload, nextData)
          const result = await onApplyBatch([], [payload])
          const created = result?.created ?? []
          if (created.length > 0 && onDeleteIds && onRestoreRows) {
            const action: GridUndoAction = {
              label: `新增${spec.header ? `「${formatCell(spec, value, nextData)}」` : '一行'}`,
              undo: () => onDeleteIds(created.map((item) => item.id)),
              redo: () => onRestoreRows(created.map((item) => item.data)),
            }
            pushGridUndo(tableId, action)
          }
          setDrafts((prev) => prev.filter((draft) => draft.key !== wrapper.key))
          return true
        } catch (error) {
          toast.error(error instanceof Error ? error.message : '新增失败')
          return false
        }
      }

      // 已有行：单格校验 + 整行校验
      const cellMessage = validateCell(spec, value, wrapper.data)
      if (cellMessage) return fail(cellMessage)
      const patch = spec.applyPatch ? spec.applyPatch(value, wrapper.data) : { [spec.id]: value }
      const merged = { ...wrapper.data, ...patch } as T
      if (validateRow) {
        const rowErrors = validateRow(merged, wrapper.data)
        const message = rowErrors[spec.id] ?? Object.values(rowErrors).find(Boolean)
        if (message) return fail(message)
      }
      const oldValue = getCellValue(spec, wrapper.data)
      if (JSON.stringify(oldValue ?? null) === JSON.stringify(value ?? null)) {
        cancelEditing()
        return true
      }
      const beforePatch: Record<string, unknown> = {}
      for (const key of Object.keys(patch)) beforePatch[key] = cloneValue((wrapper.data as Record<string, unknown>)[key])
      setEditing(null)
      updateEditValue('')
      setEditError(null)
      clearCellError(wrapper.key, spec.id)
      try {
        await onApplyBatch([{ id: wrapper.key, patch }], [])
        const id = wrapper.key
        pushGridUndo(tableId, {
          label: `修改「${spec.header}」`,
          undo: () => onApplyBatch([{ id, patch: beforePatch }], []).then(() => undefined),
          redo: () => onApplyBatch([{ id, patch }], []).then(() => undefined),
        })
        return true
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '保存失败')
        return false
      }
    },
    [
      findRow,
      specMap,
      cancelEditing,
      updateEditValue,
      validateDraftAll,
      setEditing,
      allColumns,
      normalizeCreate,
      attachCustomValues,
      onApplyBatch,
      onDeleteIds,
      onRestoreRows,
      tableId,
      validateRow,
      clearCellError,
    ],
  )

  const moveAfterCommit = useCallback(
    (rowKey: string, colId: string, dRow: number, dCol: number) => {
      const rowsNow = orderedRowsRef.current
      const colsNow = visibleColsRef.current
      const r = rowsNow.findIndex((row) => row.key === rowKey)
      const c = colsNow.findIndex((col) => col.id === colId)
      if (r < 0 || c < 0) return
      const tr = Math.min(rowsNow.length - 1, Math.max(0, r + dRow))
      const tc = Math.min(colsNow.length - 1, Math.max(0, c + dCol))
      const key = rowsNow[tr]?.key
      const col = colsNow[tc]?.id
      if (!key || !col) return
      setSelection({ anchor: { rowKey: key, colId: col }, focus: { rowKey: key, colId: col } })
      ensureCellVisible(tr, tc)
      rootRef.current?.focus({ preventScroll: true })
    },
    [ensureCellVisible],
  )

  /* ------------------------------ 复制 / 粘贴 ------------------------------ */
  const copySelection = useCallback(async () => {
    const range = getRange(selectionRef.current)
    if (!range) return
    const rowsNow = orderedRowsRef.current
    const colsNow = visibleColsRef.current
    const lines: string[] = []
    for (let r = range.r1; r <= range.r2; r += 1) {
      const wrapper = rowsNow[r]
      if (!wrapper) continue
      const cells: string[] = []
      for (let c = range.c1; c <= range.c2; c += 1) {
        const col = colsNow[c]?.spec
        if (!col) continue
        const text = formatCell(col, getCellValue(col, wrapper.data), wrapper.data)
        cells.push(text.replace(/[\t\r\n]+/g, ' '))
      }
      lines.push(cells.join('\t'))
    }
    const text = lines.join('\n')
    if (!text) return
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        throw new Error('clipboard unavailable')
      }
    } catch {
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
      } catch {
        toast.error('复制失败')
        return
      }
    }
    toast.success(`已复制 ${range.r2 - range.r1 + 1} 行 × ${range.c2 - range.c1 + 1} 列`)
  }, [getRange])

  const pasteText = useCallback(
    async (text: string) => {
      if (!text) return
      const range = getRange(selectionRef.current)
      if (!range) return
      const rowsNow = orderedRowsRef.current
      const colsNow = visibleColsRef.current
      const lines = text.replace(/\r/g, '').split('\n')
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
      if (lines.length === 0) return
      const matrix = lines.map((line) => line.split('\t'))
      const startRow = range.r1
      const startCol = range.c1
      const eligible = rowsNow.slice(startRow).filter((row) => !row.meta.readOnly)
      const errors: Record<string, string> = {}
      const updates: Array<{ row: Wrapper<T>; patch: Record<string, unknown>; before: Record<string, unknown> }> = []
      const newDrafts: Draft<T>[] = []
      const newCreates: Array<Record<string, unknown>> = []
      let needsCreate = false

      for (let i = 0; i < matrix.length; i += 1) {
        const cellsInput = matrix[i]
        const existingRow = eligible[i]
        if (!existingRow && !createDefaults) {
          errors[`__missing__::${i}`] = `表格末尾之外没有可追加行的入口`
          continue
        }
        let wrapper: Wrapper<T>
        let isNew = false
        if (existingRow) {
          wrapper = existingRow
        } else {
          needsCreate = true
          const key = `__draft__${Date.now()}-${(draftSeqRef.current += 1)}`
          wrapper = { key, data: applyDraftCustomDefaults({ ...createDefaults!() } as T), draft: true, meta: {} }
          newDrafts.push({ key, data: wrapper.data })
          isNew = true
        }
        const editableCols = colsNow
          .slice(startCol)
          .filter((col) => !isColReadOnly(col.spec, wrapper.data))
        const patch: Record<string, unknown> = {}
        const before: Record<string, unknown> = {}
        let nextData = { ...wrapper.data } as T
        const limit = Math.min(cellsInput.length, editableCols.length)
        for (let j = 0; j < limit; j += 1) {
          const target = editableCols[j]
          const raw = cellsInput[j] ?? ''
          let parsed: unknown
          try {
            parsed = parseByColumn(target.spec, raw, nextData)
          } catch (error) {
            errors[cellErrorKey(wrapper.key, target.id)] =
              error instanceof Error ? error.message : `「${target.spec.header}」格式不正确`
            continue
          }
          const cellMessage = validateCell(target.spec, parsed, nextData)
          if (cellMessage) {
            errors[cellErrorKey(wrapper.key, target.id)] = cellMessage
            continue
          }
          const cellPatch = target.spec.applyPatch
            ? target.spec.applyPatch(parsed, nextData)
            : { [target.id]: parsed }
          for (const [key, val] of Object.entries(cellPatch)) {
            if (!(key in patch) && !isNew) before[key] = cloneValue((wrapper.data as Record<string, unknown>)[key])
            patch[key] = val
            nextData = { ...nextData, [key]: val } as T
          }
        }
        if (isNew) {
          // 新行：整行校验（含默认值中的必填项）
          const rowErrors = validateDraftAll(nextData)
          for (const [colId, message] of Object.entries(rowErrors)) {
            if (message && !errors[cellErrorKey(wrapper.key, colId)]) {
              errors[cellErrorKey(wrapper.key, colId)] = message
            }
          }
          const draftItem = newDrafts[newDrafts.length - 1]
          if (draftItem) draftItem.data = nextData
          if (validateRow) {
            const rowErrors2 = validateRow(nextData)
            for (const [colId, message] of Object.entries(rowErrors2)) {
              if (message && !errors[cellErrorKey(wrapper.key, colId)]) {
                errors[cellErrorKey(wrapper.key, colId)] = message
              }
            }
          }
          const rawCreate = normalizeCreate
            ? normalizeCreate(nextData)
            : (() => {
                const copy = { ...nextData } as Record<string, unknown>
                delete copy.id
                return copy
              })()
          newCreates.push(attachCustomValues(rawCreate, nextData))
        } else {
          if (validateRow) {
            const rowErrors = validateRow(nextData, wrapper.data)
            for (const [colId, message] of Object.entries(rowErrors)) {
              if (message) errors[cellErrorKey(wrapper.key, colId)] = message
            }
          }
          if (Object.keys(patch).length > 0) updates.push({ row: wrapper, patch, before })
        }
      }

      const errorEntries = Object.entries(errors).filter(([, message]) => Boolean(message))
      if (errorEntries.length > 0) {
        setCellErrors((prev) => ({ ...prev, ...errors }))
        if (newDrafts.length > 0) setDrafts((prev) => [...prev, ...newDrafts])
        const first = errorEntries[0][1]
        toast.error(`粘贴失败：${first}${errorEntries.length > 1 ? `（共 ${errorEntries.length} 处）` : ''}，未写入任何数据`)
        return
      }

      try {
        const existingUpdates = updates.map((item) => ({ id: item.row.key, patch: item.patch }))
        const createsPayload = needsCreate ? newCreates : []
        const result = await onApplyBatch(existingUpdates, createsPayload)
        const created = result?.created ?? []
        setCellErrors((prev) => {
          const next = { ...prev }
          for (const key of Object.keys(next)) {
            const rowKey = key.slice(0, key.lastIndexOf('::'))
            if (rowsNow.some((row) => row.key === rowKey) || newDrafts.some((draft) => draft.key === rowKey)) {
              delete next[key]
            }
          }
          return next
        })
        const updateBack = updates.map((item) => ({ id: item.row.key, before: item.before }))
        const updateForward = updates.map((item) => ({ id: item.row.key, patch: item.patch }))
        if (updateBack.length > 0 || created.length > 0) {
          pushGridUndo(tableId, {
            label: `粘贴 ${matrix.length} 行 × ${Math.max(...matrix.map((line) => line.length))} 列`,
            undo: async () => {
              if (updateBack.length > 0) {
                await onApplyBatch(updateBack.map((item) => ({ id: item.id, patch: item.before })), [])
              }
              if (created.length > 0 && onDeleteIds) await onDeleteIds(created.map((item) => item.id))
            },
            redo: async () => {
              if (updateForward.length > 0) await onApplyBatch(updateForward, [])
              if (created.length > 0 && onRestoreRows) await onRestoreRows(created.map((item) => item.data))
            },
          })
        }
        toast.success('已粘贴并保存')
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '粘贴保存失败')
      }
    },
    [getRange, validateDraftAll, createDefaults, applyDraftCustomDefaults, normalizeCreate, attachCustomValues, validateRow, onApplyBatch, onDeleteIds, onRestoreRows, tableId],
  )

  const clearSelectionCells = useCallback(async () => {
    const range = getRange(selectionRef.current)
    if (!range) return
    const rowsNow = orderedRowsRef.current
    const colsNow = visibleColsRef.current
    const updates: Array<{ row: Wrapper<T>; patch: Record<string, unknown>; before: Record<string, unknown> }> = []
    const errors: Record<string, string> = {}
    for (let r = range.r1; r <= range.r2; r += 1) {
      const wrapper = rowsNow[r]
      if (!wrapper || wrapper.meta.readOnly || wrapper.draft) continue
      const patch: Record<string, unknown> = {}
      const before: Record<string, unknown> = {}
      for (let c = range.c1; c <= range.c2; c += 1) {
        const spec = colsNow[c]?.spec
        if (!spec || isColReadOnly(spec, wrapper.data) || spec.id === 'actions') continue
        let empty: unknown = ''
        if (spec.emptyValue !== undefined) empty = spec.emptyValue
        else {
          if (spec.type === 'tags') empty = []
          if (spec.type === 'personMulti') empty = []
          if (spec.type === 'person') empty = ''
          if (spec.type === 'boolean') empty = false
          if (spec.type === 'number') empty = null
        }
        const message = validateCell(spec, empty, wrapper.data)
        if (message) {
          errors[cellErrorKey(wrapper.key, spec.id)] = message
          continue
        }
        const cellPatch = spec.applyPatch ? spec.applyPatch(empty, wrapper.data) : { [spec.id]: empty }
        for (const [key, value] of Object.entries(cellPatch)) {
          before[key] = cloneValue((wrapper.data as Record<string, unknown>)[key])
          patch[key] = value
        }
      }
      if (Object.keys(patch).length > 0) updates.push({ row: wrapper, patch, before })
    }
    if (Object.keys(errors).length > 0) {
      setCellErrors((prev) => ({ ...prev, ...errors }))
      toast.error(Object.values(errors)[0] ?? '存在必填项，无法清空')
      return
    }
    if (updates.length === 0) return
    try {
      await onApplyBatch(updates.map((item) => ({ id: item.row.key, patch: item.patch })), [])
      pushGridUndo(tableId, {
        label: `清空 ${updates.length} 行`,
        undo: () => onApplyBatch(updates.map((item) => ({ id: item.row.key, patch: item.before })), []).then(() => undefined),
        redo: () => onApplyBatch(updates.map((item) => ({ id: item.row.key, patch: item.patch })), []).then(() => undefined),
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '清空失败')
    }
  }, [getRange, onApplyBatch, tableId])

  /* ------------------------------ 键盘导航 ------------------------------ */
  const onRootKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== rootRef.current) return
    if (editingRef.current) return
    const sel = selectionRef.current
    if (!sel) return
    const key = event.key
    const lower = key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey
    if (mod && lower === 'z') {
      event.preventDefault()
      if (event.shiftKey) void runRedo()
      else void runUndo()
      return
    }
    if (mod && lower === 'y') {
      event.preventDefault()
      void runRedo()
      return
    }
    if (mod && lower === 'c') {
      event.preventDefault()
      void copySelection()
      return
    }
    if (mod && lower === 'v') {
      event.preventDefault()
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        navigator.clipboard
          .readText()
          .then((text) => pasteText(text))
          .catch(() => toast.error('无法读取剪贴板，请重试或使用右键粘贴'))
      }
      return
    }
    if (mod && lower === 'a') {
      event.preventDefault()
      const firstRow = orderedRowsRef.current[0]
      const lastRow = orderedRowsRef.current[orderedRowsRef.current.length - 1]
      const firstCol = visibleColsRef.current[0]
      const lastCol = visibleColsRef.current[visibleColsRef.current.length - 1]
      if (firstRow && lastRow && firstCol && lastCol) {
        setSelection({
          anchor: { rowKey: firstRow.key, colId: firstCol.id },
          focus: { rowKey: lastRow.key, colId: lastCol.id },
        })
      }
      return
    }
    if (key === 'Escape') {
      setSelection(null)
      return
    }
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault()
      void clearSelectionCells()
      return
    }
    const rowsNow = orderedRowsRef.current
    const colsNow = visibleColsRef.current
    const r = rowsNow.findIndex((row) => row.key === sel.focus.rowKey)
    const c = colsNow.findIndex((col) => col.id === sel.focus.colId)
    if (r < 0 || c < 0) return
    if (key === 'F2') {
      event.preventDefault()
      startEdit(sel.focus.rowKey, sel.focus.colId)
      return
    }
    if (key === 'Enter') {
      event.preventDefault()
      if (event.shiftKey) {
        const tr = Math.max(0, r - 1)
        const target = rowsNow[tr]
        if (target) {
          setSelection({ anchor: { rowKey: target.key, colId: sel.focus.colId }, focus: { rowKey: target.key, colId: sel.focus.colId } })
          ensureCellVisible(tr, c)
        }
      } else {
        startEdit(sel.focus.rowKey, sel.focus.colId)
      }
      return
    }
    let dRow = 0
    let dCol = 0
    if (key === 'ArrowUp') dRow = -1
    else if (key === 'ArrowDown') dRow = 1
    else if (key === 'ArrowLeft') dCol = -1
    else if (key === 'ArrowRight') dCol = 1
    else if (key === 'Tab') dCol = event.shiftKey ? -1 : 1
    else if (key.length === 1 && !mod && !event.altKey) {
      const spec = colsNow[c]?.spec
      const wrapper = rowsNow[r]
      if (spec && wrapper && spec.type !== 'select' && spec.type !== 'boolean' && !spec.readOnly && !isColReadOnly(spec, wrapper.data)) {
        event.preventDefault()
        startEdit(wrapper.key, spec.id, spec.type === 'text' || !spec.type || spec.type === 'textarea' ? key : undefined)
      }
      return
    }
    if (dRow !== 0 || dCol !== 0) {
      event.preventDefault()
      const tr = Math.min(rowsNow.length - 1, Math.max(0, r + dRow))
      const tc = Math.min(colsNow.length - 1, Math.max(0, c + dCol))
      const targetRow = rowsNow[tr]
      const targetCol = colsNow[tc]
      if (!targetRow || !targetCol) return
      if (event.shiftKey && key.startsWith('Arrow')) {
        setSelection((prev) => (prev ? { ...prev, focus: { rowKey: targetRow.key, colId: targetCol.id } } : prev))
      } else {
        setSelection({ anchor: { rowKey: targetRow.key, colId: targetCol.id }, focus: { rowKey: targetRow.key, colId: targetCol.id } })
      }
      ensureCellVisible(tr, tc)
    }
  }

  /* ------------------------------ 新增草稿行 ------------------------------ */
  const addDraft = useCallback(() => {
    if (!createDefaults) return
    const key = `__draft__${Date.now()}-${(draftSeqRef.current += 1)}`
    const data = applyDraftCustomDefaults({ ...createDefaults() } as T)
    setDrafts((prev) => [...prev, { key, data }])
    // 下一帧聚焦到新行的第一个可编辑列
    window.setTimeout(() => {
      const firstEditable = visibleColsRef.current.find((col) => !col.spec.readOnly)
      if (firstEditable) {
        setSelection({
          anchor: { rowKey: key, colId: firstEditable.id },
          focus: { rowKey: key, colId: firstEditable.id },
        })
        const wrapper = orderedRowsRef.current.find((row) => row.key === key)
        if (wrapper) {
          const rowsNow = orderedRowsRef.current
          const idx = rowsNow.findIndex((row) => row.key === key)
          const colIdx = visibleColsRef.current.findIndex((col) => col.id === firstEditable.id)
          if (idx >= 0) ensureCellVisible(idx, Math.max(0, colIdx))
          startEdit(key, firstEditable.id)
          rootRef.current?.focus({ preventScroll: true })
        }
      }
    }, 30)
  }, [createDefaults, applyDraftCustomDefaults, ensureCellVisible, startEdit])

  useEffect(() => {
    if (!gridRef) return
    const handle: SpreadsheetGridHandle = { addRow: addDraft, focus: () => rootRef.current?.focus({ preventScroll: true }) }
    gridRef.current = handle
    return () => {
      if (gridRef.current === handle) gridRef.current = null
    }
  }, [gridRef, addDraft])

  /* ------------------------------ 列拖拽调整 ------------------------------ */
  const resizeRef = useRef<{
    colId: string
    startX: number
    startSize: number
    min: number
  } | null>(null)
  const beginResize = (
    event: ReactPointerEvent<HTMLDivElement> | ReactMouseEvent<HTMLDivElement>,
    colId: string,
    size: number,
    minWidth: number,
  ) => {
    event.preventDefault()
    event.stopPropagation()
    resizeRef.current = { colId, startX: event.clientX, startSize: size, min: minWidth }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (moveEvent: PointerEvent) => {
      const info = resizeRef.current
      if (!info) return
      const next = Math.max(info.min, Math.min(1400, Math.round(info.startSize + moveEvent.clientX - info.startX)))
      setColumnSizing((prev) => ({ ...prev, [info.colId]: next }))
    }
    const finish = () => {
      resizeRef.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      persistLayout({ sizing: sizingRef.current })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  /* ------------------------------ 列设置菜单 ------------------------------ */
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [columnsPos, setColumnsPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filtersPos, setFiltersPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const [fieldDialog, setFieldDialog] = useState<{ field: TableField | null } | null>(null)
  const [exporting, setExporting] = useState(false)
  const columnsMenuRef = useRef<HTMLDivElement>(null)
  const filtersMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!columnsOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (columnsMenuRef.current?.contains(event.target as Node)) return
      setColumnsOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [columnsOpen])
  useEffect(() => {
    if (!filtersOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (filtersMenuRef.current?.contains(event.target as Node)) return
      setFiltersOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [filtersOpen])
  useEffect(() => {
    if (!filtersOpen && !columnsOpen) return
    const close = () => {
      setFiltersOpen(false)
      setColumnsOpen(false)
    }
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close)
    return () => {
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close)
    }
  }, [filtersOpen, columnsOpen])

  const positionPopover = (rect: DOMRect) => {
    const width = Math.min(320, window.innerWidth - 16)
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const top = Math.max(8, Math.min(rect.bottom + 4, Math.max(8, window.innerHeight - 380)))
    return { top, left, width }
  }

  const toggleColumnVisible = (colId: string) => {
    const next = { ...visibilityRef.current, [colId]: !(visibilityRef.current[colId] !== false) }
    setColumnVisibility(next)
    persistLayout({ visibility: next })
  }
  const resetLayout = () => {
    setColumnSizing({})
    setColumnVisibility({ ...defaultVisibility })
    setSorting([])
    setColumnOrder([])
    persistLayout({ sizing: {}, visibility: { ...defaultVisibility }, sorting: [], columnOrder: [] })
    toast.success('已恢复默认列')
  }
  const toggleSort = (colId: string) => {
    if (!enableSorting) return
    const current = sortingRef.current[0]
    let next: SortingState
    if (!current || current.id !== colId) next = [{ id: colId, desc: false }]
    else if (!current.desc) next = [{ id: colId, desc: true }]
    else next = []
    setSorting(next)
    persistLayout({ sorting: next })
  }

  const reorderableColumns = useMemo(
    () => allColumns.filter((col) => col.hideable !== false),
    [allColumns],
  )
  const effectiveColumnOrder = useMemo(() => {
    const ids = reorderableColumns.map((col) => col.id)
    const saved = columnOrder.filter((id) => ids.includes(id))
    return [...saved, ...ids.filter((id) => !saved.includes(id))]
  }, [reorderableColumns, columnOrder])
  const moveColumn = (colId: string, delta: number) => {
    const order = [...effectiveColumnOrder]
    const index = order.indexOf(colId)
    const target = index + delta
    if (index < 0 || target < 0 || target >= order.length) return
    ;[order[index], order[target]] = [order[target], order[index]]
    setColumnOrder(order)
    persistLayout({ columnOrder: order })
  }

  const activeCustomFilterCount = customColumns
    ? customColumns.fields.filter((field) => customFilters[field.id]).length
    : 0

  const handleExport = async () => {
    if (exporting) return
    const exportCols = visibleCols
      .filter(({ spec }) => spec.id !== 'actions' && spec.id !== '__select')
      .map(({ spec, size }) => ({
        header: spec.header,
        width: size,
        type: spec.type,
        getValue: (row: T) => getCellValue(spec, row),
        format: (value: unknown, row: T) => formatCell(spec, value, row),
      }))
    const exportRows = orderedRows.filter((wrapper) => !wrapper.draft).map((wrapper) => wrapper.data)
    setExporting(true)
    try {
      await exportTableToXlsx({
        fileName: buildExportFileName(exportName ?? 'FocusPM-表格'),
        columns: exportCols,
        rows: exportRows,
      })
      toast.success(`已导出 ${exportRows.length} 行到 Excel`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }

  /* ------------------------------ 批量删除 ------------------------------ */
  const handleConfirmDelete = async () => {
    if (!onDeleteRows) return
    const targets = orderedRowsRef.current.filter((row) => selectedRowKeys.has(row.key) && !row.draft).map((row) => row.data)
    if (targets.length === 0) {
      setConfirmDeleteOpen(false)
      return
    }
    try {
      const action = await onDeleteRows(targets)
      if (action) pushGridUndo(tableId, action)
      setSelectedRowKeys(new Set())
      setConfirmDeleteOpen(false)
      toast.success(`已删除 ${targets.length} 条记录`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败')
      setConfirmDeleteOpen(false)
    }
  }

  /* ------------------------------ 拖拽框选 ------------------------------ */
  const draggingRef = useRef(false)
  useEffect(() => {
    const stop = () => {
      draggingRef.current = false
    }
    window.addEventListener('mouseup', stop)
    return () => window.removeEventListener('mouseup', stop)
  }, [])

  /* ------------------------------ 渲染编辑器 ------------------------------ */
  const renderEditorContent = (current: EditingState): ReactNode => {
    const wrapper = findRow(current.rowKey)
    const spec = specMap.get(current.colId)
    if (!wrapper || !spec) return null
    const ctx: CellEditorContext<T> = {
      row: wrapper.data,
      value: editValue,
      error: editError ?? undefined,
      setValue: (value) => updateEditValue(value),
      commit: (value) => {
        void commitEditing(current.session, value, { keepOnError: isMobile })
      },
      cancel: cancelEditing,
    }
    if (spec.editor) return spec.editor(ctx)

    const commitAndMaybeMove = async (dRow: number, dCol: number) => {
      const ok = await commitEditing(current.session, undefined, { keepOnError: false })
      if (ok) moveAfterCommit(current.rowKey, current.colId, dRow, dCol)
    }
    const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        cancelEditing()
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        void commitAndMaybeMove(0, event.shiftKey ? -1 : 1)
        return
      }
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        const isTextarea = spec.type === 'textarea'
        if (isTextarea && event.shiftKey) return
        event.preventDefault()
        event.stopPropagation()
        void commitAndMaybeMove(1, 0)
      }
    }
    const onBlur = () => {
      if (isMobile) return
      void commitEditing(current.session)
    }
    const editorClass =
      'h-full w-full min-w-0 bg-transparent px-2 text-[13px] text-slate-900 outline-none dark:text-slate-100'

    if (spec.type === 'textarea') {
      return (
        <textarea
          autoFocus
          rows={1}
          value={inputDisplay(editValue)}
          onChange={(event) => updateEditValue(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          onMouseDown={(event) => event.stopPropagation()}
          className={cn(editorClass, 'resize-none py-2 leading-snug')}
        />
      )
    }
    if (spec.type === 'select') {
      return (
        <select
          autoFocus
          value={inputDisplay(editValue)}
          onChange={(event) => updateEditValue(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          onMouseDown={(event) => event.stopPropagation()}
          className={cn(editorClass, 'cursor-pointer')}
        >
          <option value="">—</option>
          {(spec.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )
    }
    if (spec.type === 'boolean') {
      return (
        <select
          autoFocus
          value={editValue === true || editValue === 'true' ? 'true' : 'false'}
          onChange={(event) => updateEditValue(event.target.value === 'true')}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          onMouseDown={(event) => event.stopPropagation()}
          className={cn(editorClass, 'cursor-pointer')}
        >
          <option value="true">是</option>
          <option value="false">否</option>
        </select>
      )
    }
    const inputType =
      spec.type === 'number' ? 'number' : spec.type === 'date' ? 'date' : spec.type === 'datetime' ? 'datetime-local' : 'text'
    return (
      <input
        autoFocus
        type={inputType}
        inputMode={spec.type === 'number' ? 'decimal' : undefined}
        value={inputDisplay(editValue)}
        placeholder={spec.placeholder}
        onChange={(event) => updateEditValue(event.target.value)}
        onFocus={(event) => {
          if (inputType === 'text') event.currentTarget.select()
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        onMouseDown={(event) => event.stopPropagation()}
        className={editorClass}
      />
    )
  }

  /* ------------------------------ 渲染表头 ------------------------------ */
  const sortState = sorting[0]
  const renderHeader = () => (
    <div
      className="sticky top-0 z-20 grid border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900"
      style={{ gridTemplateColumns, height: HEADER_H, width: totalWidth }}
    >
      {rowSelectionEnabled && (
        <div className="flex items-center justify-center border-r border-slate-200 dark:border-slate-800" onMouseDown={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label="全选可删除行"
            checked={allDeletableSelected}
            onChange={toggleAllRows}
            disabled={deletableRows.length === 0}
            className="h-3.5 w-3.5 cursor-pointer accent-blue-600"
          />
        </div>
      )}
      {visibleCols.map(({ id, spec, size }) => {
        const sortable = enableSorting && spec.sortable !== false && !spec.readOnly
        const activeSort = sortState?.id === id ? sortState : null
        return (
          <div
            key={id}
            className="group relative flex min-w-0 items-center border-r border-slate-200 px-2 dark:border-slate-800"
            style={{ justifyContent: spec.align === 'right' ? 'flex-end' : spec.align === 'center' ? 'center' : 'flex-start' }}
            title={spec.header}
          >
            {sortable ? (
              <button
                type="button"
                onClick={() => toggleSort(id)}
                className="flex min-w-0 cursor-pointer items-center gap-1 truncate text-left hover:text-slate-800 dark:hover:text-slate-200"
              >
                <span className="truncate">{spec.header}</span>
                {activeSort ? (
                  activeSort.desc ? (
                    <ArrowDown className="h-3 w-3 shrink-0 text-blue-600" />
                  ) : (
                    <ArrowUp className="h-3 w-3 shrink-0 text-blue-600" />
                  )
                ) : (
                  <ArrowUpDown className="h-2.5 w-2.5 shrink-0 opacity-0 group-hover:opacity-40" />
                )}
              </button>
            ) : (
              <span className="truncate">{spec.header}</span>
            )}
            <div
              aria-hidden
              onPointerDown={(event) => beginResize(event, id, size, spec.minWidth ?? 64)}
              className="absolute top-0 right-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-blue-400/60"
            />
          </div>
        )
      })}
    </div>
  )

  /* ------------------------------ 渲染单元格行 ------------------------------ */
  const range = getRange(selection)

  const renderCell = (wrapper: Wrapper<T>, rowIndex: number, colIndex: number, spec: SpreadsheetColumn<T>, size: number) => {
    const value = getCellValue(spec, wrapper.data)
    const readOnly = Boolean(wrapper.meta.readOnly) || isColReadOnly(spec, wrapper.data)
    const formatted = formatCell(spec, value, wrapper.data)
    const errorKey = cellErrorKey(wrapper.key, spec.id)
    const error = cellErrors[errorKey]
    const active = selection?.focus.rowKey === wrapper.key && selection?.focus.colId === spec.id
    const inRange =
      Boolean(range) &&
      rowIndex >= (range?.r1 ?? 0) &&
      rowIndex <= (range?.r2 ?? -1) &&
      colIndex >= (range?.c1 ?? 0) &&
      colIndex <= (range?.c2 ?? -1)
    const isEditingCell = !isMobile && editing?.rowKey === wrapper.key && editing?.colId === spec.id
    const indent = colIndex === 0 ? (wrapper.meta.indent ?? 0) * 18 : 0
    const align = spec.align === 'right' ? 'right' : spec.align === 'center' ? 'center' : 'left'
    return (
      <div
        key={spec.id}
        data-cell-row={wrapper.key}
        data-cell-col={spec.id}
        title={error ?? (formatted || undefined)}
        onMouseDown={(event) => {
          if (event.button !== 0) return
          const target = event.target as HTMLElement
          if (target.closest('button,a,input,textarea,select,[data-no-cell]')) return
          const currentEditing = editingRef.current
          if (currentEditing && !(currentEditing.rowKey === wrapper.key && currentEditing.colId === spec.id)) {
            void commitEditing(currentEditing.session)
          }
          selectCell(wrapper.key, spec.id, event.shiftKey)
          draggingRef.current = true
          rootRef.current?.focus({ preventScroll: true })
        }}
        onMouseEnter={() => {
          if (!draggingRef.current) return
          setSelection((prev) => (prev ? { ...prev, focus: { rowKey: wrapper.key, colId: spec.id } } : prev))
        }}
        onClick={(event) => {
          if (isMobile) {
            const target = event.target as HTMLElement
            if (target.closest('button,a,input,textarea,select')) return
            if (!readOnly) startEdit(wrapper.key, spec.id)
          }
        }}
        onDoubleClick={(event) => {
          const target = event.target as HTMLElement
          if (target.closest('button,a,input,textarea,select')) return
          if (!isMobile && !readOnly) startEdit(wrapper.key, spec.id)
        }}
        className={cn(
          'relative flex min-w-0 items-center border-r border-b border-slate-100 px-2 text-[13px] text-slate-700 select-none dark:border-slate-800 dark:text-slate-200',
          spec.cellClassName,
          wrapper.meta.className,
          wrapper.draft && 'bg-amber-50/40 dark:bg-amber-950/10',
          inRange && 'bg-blue-50/70 dark:bg-blue-950/30',
          active && 'bg-blue-50 dark:bg-blue-950/40',
          error && 'bg-red-50 ring-1 ring-inset ring-red-400 dark:bg-red-950/30',
          readOnly ? 'cursor-default' : 'cursor-cell',
        )}
        style={{
          paddingLeft: 8 + indent,
          width: size,
          justifyContent: align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start',
          textAlign: align,
        }}
      >
        {active && <span aria-hidden className="pointer-events-none absolute inset-0 z-10 border-2 border-blue-500" />}
        {error && <AlertCircle className="absolute top-1 right-1 z-20 h-3 w-3 text-red-500" />}
        {isEditingCell && editing ? (
          <div
            data-editing-cell="true"
            className="absolute inset-0 z-30 flex items-center bg-white dark:bg-slate-900"
            style={{ paddingLeft: indent }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="h-full min-w-0 flex-1">{renderEditorContent(editing)}</div>
          </div>
        ) : (
          <div
            className={cn(
              'min-w-0 w-full truncate',
              align === 'right' && 'text-right',
              align === 'center' && 'text-center',
              spec.id === 'actions' && 'flex items-center gap-1',
            )}
          >
            {spec.render ? (
              spec.render(value, wrapper.data)
            ) : formatted ? (
              <span className={cn(readOnly && 'text-slate-500 dark:text-slate-400')}>{formatted}</span>
            ) : wrapper.draft && colIndex === 0 ? (
              <span className="text-slate-300 dark:text-slate-600">点击填写…</span>
            ) : null}
          </div>
        )}
      </div>
    )
  }

  const renderRow = (wrapper: Wrapper<T>, rowIndex: number) => {
    const canSelect =
      rowSelectionEnabled && !wrapper.draft && !wrapper.meta.readOnly && wrapper.meta.canDelete !== false
    return (
      <div
        key={wrapper.key}
        data-row-key={wrapper.key}
        className={cn(
          'grid border-b border-slate-100 hover:bg-slate-50/50 dark:border-slate-800 dark:hover:bg-slate-800/30',
          wrapper.draft && 'bg-amber-50/30 dark:bg-amber-950/10',
        )}
        style={{ gridTemplateColumns, height: ROW_H, width: totalWidth }}
      >
        {rowSelectionEnabled && (
          <div
            className="flex items-center justify-center border-r border-b border-slate-100 dark:border-slate-800"
            data-no-cell
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            {canSelect ? (
              <input
                type="checkbox"
                aria-label="选择该行"
                checked={selectedRowKeys.has(wrapper.key)}
                onChange={() => toggleRow(wrapper.key)}
                className="h-3.5 w-3.5 cursor-pointer accent-blue-600"
              />
            ) : null}
          </div>
        )}
        {visibleCols.map(({ spec, size }, colIndex) => renderCell(wrapper, rowIndex, colIndex, spec, size))}
      </div>
    )
  }

  const currentEditingSpec = editing ? specMap.get(editing.colId) : undefined
  const selectedCount = selectedRowKeys.size
  const rangeSummary =
    range && (range.r2 > range.r1 || range.c2 > range.c1)
      ? `已选 ${range.r2 - range.r1 + 1} 行 × ${range.c2 - range.c1 + 1} 列`
      : null

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onRootKeyDown}
      onPaste={(event) => {
        if (event.target !== rootRef.current) return
        if (editingRef.current) return
        const text = event.clipboardData?.getData('text/plain') ?? ''
        if (!text) return
        event.preventDefault()
        void pasteText(text)
      }}
      className="outline-none"
    >
      <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* 工具栏 */}
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            {selectedCount > 0 ? (
              <>
                <span className="font-medium text-blue-600 dark:text-blue-400">已选 {selectedCount} 行</span>
                {onDeleteRows && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="cursor-pointer rounded-md border border-red-200 px-2 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
                  >
                    批量删除
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRowKeys(new Set())}
                  className="cursor-pointer text-[11px] text-slate-400 hover:text-slate-600"
                >
                  取消选择
                </button>
              </>
            ) : rangeSummary ? (
              <span>{rangeSummary}</span>
            ) : (
              <span className="truncate">
                {isMobile ? '点击单元格编辑，支持横向滑动' : '单击选中 · 双击编辑 · 支持 Excel 复制粘贴（Ctrl+C / Ctrl+V）'}
              </span>
            )}
            {drafts.length > 0 && (
              <span className="text-amber-600 dark:text-amber-400">· {drafts.length} 行草稿待完善</span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              title={undoState.undoLabel ? `撤销：${undoState.undoLabel}（Ctrl+Z）` : '无可撤销操作'}
              aria-label="撤销"
              disabled={!undoState.canUndo}
              onClick={() => void runUndo()}
              className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-slate-800"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={undoState.redoLabel ? `重做：${undoState.redoLabel}（Ctrl+Y）` : '无可重做操作'}
              aria-label="重做"
              disabled={!undoState.canRedo}
              onClick={() => void runRedo()}
              className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-slate-800"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            {customColumns && customColumns.fields.length > 0 && (
              <div className="relative" ref={filtersMenuRef}>
                <button
                  type="button"
                  onClick={(event) => {
                    if (filtersOpen) {
                      setFiltersOpen(false)
                      return
                    }
                    setFiltersPos(positionPopover(event.currentTarget.getBoundingClientRect()))
                    setFiltersOpen(true)
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  title="筛选自定义列"
                >
                  <Filter className="h-3.5 w-3.5" />
                  筛选
                  {activeCustomFilterCount > 0 && (
                    <span className="rounded-full bg-blue-600 px-1.5 text-[10px] leading-4 text-white">
                      {activeCustomFilterCount}
                    </span>
                  )}
                </button>
                {filtersOpen && filtersPos && (
                  <div
                    style={{ top: filtersPos.top, left: filtersPos.left, width: filtersPos.width }}
                    className="fixed z-50 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900"
                  >
                    <CustomFieldFilterPanel
                      fields={customColumns.fields}
                      filters={customFilters}
                      onChange={(fieldId, filter) =>
                        setCustomFilters((prev) => {
                          const next = { ...prev }
                          if (filter) next[fieldId] = filter
                          else delete next[fieldId]
                          return next
                        })
                      }
                      onClear={() => setCustomFilters({})}
                    />
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={exporting}
              title="导出当前可见列和筛选结果为 Excel"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {exporting ? '导出中…' : '导出'}
            </button>
            <span className="mx-0.5 h-3.5 w-px bg-slate-200 dark:bg-slate-700" />
            <div className="relative" ref={columnsMenuRef}>
              <button
                type="button"
                onClick={(event) => {
                  if (columnsOpen) {
                    setColumnsOpen(false)
                    return
                  }
                  setColumnsPos(positionPopover(event.currentTarget.getBoundingClientRect()))
                  setColumnsOpen(true)
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="列设置"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                列设置
              </button>
              {columnsOpen && columnsPos && (
                <div
                  style={{ top: columnsPos.top, left: columnsPos.left, width: columnsPos.width }}
                  className="fixed z-50 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900"
                >
                  <p className="px-1 pb-1.5 text-[11px] font-medium text-slate-500">显示列与顺序</p>
                  <div className="max-h-72 space-y-0.5 overflow-y-auto">
                    {effectiveColumnOrder.map((colId, index) => {
                      const col = specMap.get(colId)
                      if (!col) return null
                      const field = customFieldMap.get(colId)
                      const group = field && customColumns ? fieldGroup(field, customColumns.family) : null
                      const visible = columnVisibility[col.id] !== false
                      const badgeLabel =
                        group === 'system'
                          ? '系统'
                          : group === 'shared'
                            ? '共享'
                            : group === 'private'
                              ? '项目'
                              : group === 'global'
                                ? '全局'
                                : null
                      const badgeTone = group === 'system' ? 'blue' : group === 'shared' ? 'amber' : 'gray'
                      return (
                        <div
                          key={col.id}
                          className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-0.5 text-xs text-slate-700 dark:text-slate-200">
                            <input
                              type="checkbox"
                              checked={visible}
                              onChange={() => toggleColumnVisible(col.id)}
                              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-blue-600"
                            />
                            <span className="truncate">{col.header}</span>
                            {badgeLabel && (
                              <Badge tone={badgeTone} className="shrink-0 px-1 py-0 text-[9px] leading-4">
                                {badgeLabel}
                              </Badge>
                            )}
                          </label>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              aria-label={`上移 ${col.header}`}
                              title="上移"
                              disabled={index === 0}
                              onClick={() => moveColumn(colId, -1)}
                              className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-25 dark:hover:bg-slate-700"
                            >
                              <ChevronUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label={`下移 ${col.header}`}
                              title="下移"
                              disabled={index === effectiveColumnOrder.length - 1}
                              onClick={() => moveColumn(colId, 1)}
                              className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-25 dark:hover:bg-slate-700"
                            >
                              <ChevronDown className="h-3 w-3" />
                            </button>
                            {field && customColumns && (
                              <button
                                type="button"
                                aria-label={`编辑列 ${col.header}`}
                                title="编辑自定义列"
                                onClick={() => {
                                  setColumnsOpen(false)
                                  setFieldDialog({ field })
                                }}
                                className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-700"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                    {customColumns && (
                      <button
                        type="button"
                        onClick={() => {
                          setColumnsOpen(false)
                          setFieldDialog({ field: null })
                        }}
                        className="inline-flex w-full cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                      >
                        <Plus className="h-3 w-3" />
                        添加自定义列
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resetLayout}
                      className="inline-flex w-full cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复默认列
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 表格滚动区域 */}
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const el = event.currentTarget
            setScroll((prev) => {
              const next = { top: el.scrollTop, height: el.clientHeight }
              return prev.top === next.top && prev.height === next.height ? prev : next
            })
          }}
          className={cn('overflow-auto overscroll-contain', maxHeightClass)}
        >
          <div style={{ width: totalWidth, minWidth: '100%' }}>
            {renderHeader()}
            {orderedRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1 px-4 py-10 text-center text-xs text-slate-400" style={{ width: totalWidth }}>
                <span>{emptyText}</span>
              </div>
            ) : (
              <>
                {shouldWindow && windowRange.start > 0 && (
                  <div style={{ height: windowRange.start * ROW_H }} />
                )}
                {renderedRows.map((row) => {
                  const rowIndex = orderedRows.findIndex((item) => item.key === row.key)
                  return renderRow(row, rowIndex)
                })}
                {shouldWindow && windowRange.end < orderedRows.length && (
                  <div style={{ height: (orderedRows.length - windowRange.end) * ROW_H }} />
                )}
              </>
            )}
          </div>
        </div>

        {/* 底部新增行 */}
        {createDefaults && (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/60 px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900/60">
            <button
              type="button"
              onClick={addDraft}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
            >
              <Plus className="h-3.5 w-3.5" />
              新增一行
            </button>
            <span className="text-[11px] text-slate-400">填写必填项后自动保存</span>
          </div>
        )}
      </div>

      {/* 移动端底部编辑面板 */}
      {isMobile && editing && currentEditingSpec && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-slate-900/35"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) cancelEditing()
          }}
        >
          <div className="w-full rounded-t-2xl border-t border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {currentEditingSpec.header}
              </span>
              <button
                type="button"
                aria-label="关闭编辑面板"
                onClick={cancelEditing}
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className={cn('relative flex min-h-10 items-center rounded-lg border bg-white dark:bg-slate-950', editError ? 'border-red-400' : 'border-slate-300 dark:border-slate-700')}>
              <div className="min-h-10 w-full">{renderEditorContent(editing)}</div>
            </div>
            {editError && <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">{editError}</p>}
            <div className="mt-3 flex items-center justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={cancelEditing}>
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void commitEditing(editing.session, undefined, { keepOnError: true })}
              >
                <Check className="h-3.5 w-3.5" />
                保存
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={deleteConfirm?.title ?? '批量删除'}
        description={deleteConfirm?.description(selectedCount) ?? `确认删除选中的 ${selectedCount} 条记录？可以在表格内按 Ctrl+Z 撤销。`}
        confirmText={deleteConfirm?.confirmText ?? `删除 ${selectedCount} 条`}
        danger
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
      />

      {customColumns && fieldDialog && (
        <CustomFieldDialog
          open
          field={fieldDialog.field}
          binding={customColumns}
          reservedNames={allColumns
            .filter(
              (col) =>
                col.id !== 'actions' &&
                col.id !==
                  (fieldDialog.field ? customColumnId(fieldDialog.field.id) : '__none__'),
            )
            .map((col) => col.header)}
          onClose={() => setFieldDialog(null)}
        />
      )}
    </div>
  )
}

export default SpreadsheetGrid
