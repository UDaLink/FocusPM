import { X } from 'lucide-react'
import { PersonSelect } from '@/components/PersonSelect'
import type { PersonSource } from '@/types/models'
import type { CellEditorContext } from './types'

/** 表格单元格里的单选人员编辑器（复用资源中心/客户中心模糊搜索） */
export function PersonCellEditor({
  ctx,
  source,
  allowCreate,
}: {
  ctx: CellEditorContext<Record<string, any>>
  source: PersonSource | 'both'
  allowCreate?: boolean
}) {
  return (
    <div className="flex h-full w-full min-w-[220px] items-center px-1" onMouseDown={(event) => event.stopPropagation()}>
      <PersonSelect
        value={typeof ctx.value === 'string' && ctx.value ? ctx.value : null}
        onChange={(personId) => {
          const next = personId ?? ''
          ctx.setValue(next)
          ctx.commit(next)
        }}
        source={source}
        allowCreate={allowCreate}
        className="w-full"
      />
    </div>
  )
}

/** 表格单元格里的多选人员编辑器（如会议参会人）：选中或移除后立即保存 */
export function PersonMultiCellEditor({
  ctx,
  source,
  people,
}: {
  ctx: CellEditorContext<Record<string, any>>
  source: PersonSource | 'both'
  people: Array<{ id: string; name: string }>
}) {
  const value = Array.isArray(ctx.value) ? (ctx.value as string[]) : []
  const map = new Map(people.map((person) => [person.id, person.name]))
  const update = (next: string[]) => {
    ctx.setValue(next)
    ctx.commit(next)
  }
  return (
    <div
      className="flex h-full w-full min-w-[280px] items-center gap-1 overflow-x-auto px-1"
      onMouseDown={(event) => event.stopPropagation()}
    >
      {value.map((id) => (
        <span
          key={id}
          className="inline-flex shrink-0 items-center gap-0.5 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
        >
          {map.get(id) ?? '未知人员'}
          <button
            type="button"
            aria-label="移除参会人"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation()
              update(value.filter((item) => item !== id))
            }}
            className="cursor-pointer rounded p-0.5 text-blue-400 hover:text-red-500"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}
      <PersonSelect
        value={null}
        onChange={(personId) => {
          if (personId && !value.includes(personId)) update([...value, personId])
        }}
        source={source}
        allowCreate
        placeholder="添加参会人…"
        className="min-w-[140px] flex-1"
      />
    </div>
  )
}
