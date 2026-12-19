import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import type { TableField } from '@/types/models'
import { PersonCellEditor } from './editors'
import type { CellEditorContext, SpreadsheetColumn } from './types'
import {
  coerceCustomValue,
  customColumnId,
  defaultFieldWidth,
  emptyCustomValue,
  fieldPersonSource,
  formatCustomValue,
  isEmptyCustomValue,
  parseCustomText,
  validateCustomValue,
  type PersonLite,
} from './customFieldModel'

function MultiSelectCellEditor({
  ctx,
  options,
}: {
  ctx: CellEditorContext<Record<string, any>>
  options: string[]
}) {
  const value = Array.isArray(ctx.value) ? ctx.value.map(String) : []
  const update = (next: string[]) => {
    ctx.setValue(next)
    ctx.commit(next)
  }
  return (
    <div
      className="flex h-full w-full min-w-[260px] items-center gap-1 overflow-x-auto px-1"
      onMouseDown={(event) => event.stopPropagation()}
    >
      {options.map((option) => {
        const active = value.includes(option)
        return (
          <button
            key={option}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation()
              update(active ? value.filter((item) => item !== option) : [...value, option])
            }}
            className={
              active
                ? 'inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-blue-500 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:border-blue-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }
          >
            {active && <Check className="h-2.5 w-2.5" />}
            {option}
          </button>
        )
      })}
    </div>
  )
}

/** 把自定义列定义转成通用表格列（编辑 / 粘贴 / 校验 / 撤销 / 移动端均复用现有网格能力） */
export function buildCustomColumns<T extends Record<string, any>>(
  fields: TableField[],
  people: PersonLite[],
): SpreadsheetColumn<T>[] {
  const peopleById = new Map(people.map((person) => [person.id, person]))

  return fields.map((field) => {
    const personSource = fieldPersonSource(field.type)
    const options = (field.options ?? []).map((option) => ({ value: option, label: option }))
    const validate = (value: unknown): string | null => {
      const base = validateCustomValue(field, value)
      if (base) return base
      if (isEmptyCustomValue(value)) return null
      try {
        coerceCustomValue(field, value, people)
        return null
      } catch (error) {
        return error instanceof Error ? error.message : `「${field.name}」格式不正确`
      }
    }

    let editor: SpreadsheetColumn<T>['editor']
    if (personSource) {
      editor = (ctx) => (
        <PersonCellEditor
          ctx={ctx as CellEditorContext<Record<string, any>>}
          source={personSource}
          allowCreate
        />
      )
    } else if (field.type === 'multiSelect') {
      editor = (ctx) => (
        <MultiSelectCellEditor
          ctx={ctx as CellEditorContext<Record<string, any>>}
          options={field.options ?? []}
        />
      )
    }

    const render = (value: unknown): ReactNode => {
      const text = formatCustomValue(field, value, peopleById)
      if (!text) return null
      return <span className="truncate">{text}</span>
    }

    const gridType =
      field.type === 'select'
        ? 'select'
        : field.type === 'boolean'
          ? 'boolean'
          : field.type === 'number'
            ? 'number'
            : field.type === 'date'
              ? 'date'
              : field.type === 'textarea'
                ? 'textarea'
                : 'custom'

    return {
      id: customColumnId(field.id),
      header: field.name,
      width: field.width ?? defaultFieldWidth(field.type),
      type: gridType,
      options: field.type === 'select' ? options : undefined,
      required: field.required,
      emptyValue: emptyCustomValue(field.type),
      getValue: (row: T) => {
        const raw = (row as { customValues?: Record<string, unknown> }).customValues?.[field.id]
        if (raw === undefined || raw === null) return emptyCustomValue(field.type)
        return raw
      },
      applyPatch: (value: unknown, row: T) => {
        const existing = (row as { customValues?: Record<string, unknown> }).customValues ?? {}
        const next: Record<string, unknown> = { ...existing }
        const drop =
          isEmptyCustomValue(value) ||
          (field.type === 'boolean' && value === false && field.defaultValue !== true)
        if (drop) delete next[field.id]
        else next[field.id] = Array.isArray(value) ? [...value] : value
        return { customValues: next }
      },
      format: (value: unknown) => formatCustomValue(field, value, peopleById),
      parse: (text: string) => parseCustomText(field, text, people),
      validate,
      render,
      editor,
    } satisfies SpreadsheetColumn<T>
  })
}