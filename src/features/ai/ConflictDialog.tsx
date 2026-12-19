import { useEffect, useMemo, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import type { ConflictResolution, ConflictResolutionMap, FieldConflict } from '@/ai/changeset'
import { Badge, Button, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { useLiveRecords, usePersonDirectory } from '@/db/hooks'
import { formatCustomValue, type PersonLite } from '@/components/grid/customFieldModel'
import type { TableField } from '@/types/models'
import { FIELD_LABELS } from './ChangeSetCard'

const CUSTOM_PREFIX = 'customValues.'

function displayValue(
  field: string,
  value: unknown,
  customField?: TableField,
  peopleById?: Map<string, PersonLite>,
): string {
  if (customField) {
    const text = formatCustomValue(customField, value, peopleById)
    return text || '—'
  }
  if (field === '__record__') {
    if (value === null || value === undefined) return '删除这条记录'
    return '保留当前记录内容'
  }
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return value.length ? value.map((item) => typeof item === 'object' ? JSON.stringify(item) : String(item)).join('、') : '—'
  if (typeof value === 'object') return JSON.stringify(value)
  const text = String(value)
  return text.length > 160 ? `${text.slice(0, 160)}…` : text
}

export function ConflictDialog({
  open,
  title,
  description,
  conflicts,
  mode = 'apply',
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  description?: string
  conflicts: FieldConflict[]
  mode?: 'apply' | 'undo'
  busy?: boolean
  onCancel: () => void
  onConfirm: (resolutions: ConflictResolutionMap) => Promise<void> | void
}) {
  const [choices, setChoices] = useState<Record<string, ConflictResolution>>({})
  const tableFields = useLiveRecords('tableFields')
  const directory = usePersonDirectory()
  const fieldsById = useMemo(
    () => new Map(tableFields.map((field) => [field.id, field])),
    [tableFields],
  )
  const peopleById = useMemo(
    () =>
      new Map<string, PersonLite>(
        directory.map((person) => [
          person.id,
          { id: person.id, name: person.name, organization: person.organization, source: person.source },
        ]),
      ),
    [directory],
  )

  useEffect(() => {
    if (open) setChoices({})
  }, [open])

  const mineLabel = '保留我的修改'
  const aiLabel = mode === 'undo' ? '应用 AI 撤销' : '应用 AI 修改'

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      description={description ?? '以下字段在你修改后又被 AI 改动，或 AI 写入后又被你手工修改过。逐项选择要保留的内容；未涉及冲突的字段会自动合并。'}
      size="lg"
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => {
              const resolutions: ConflictResolutionMap = {}
              for (const conflict of conflicts) resolutions[conflict.id] = choices[conflict.id] ?? 'mine'
              void onConfirm(resolutions)
            }}
          >
            {busy ? '处理中…' : '确认应用'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {conflicts.length === 0 ? (
          <p className="text-xs text-slate-400">没有字段冲突</p>
        ) : (
          conflicts.map((conflict) => {
            const choice = choices[conflict.id] ?? 'mine'
            const customFieldId = conflict.field.startsWith(CUSTOM_PREFIX)
              ? conflict.field.slice(CUSTOM_PREFIX.length)
              : null
            const customField = customFieldId ? fieldsById.get(customFieldId) : undefined
            const fieldLabel =
              conflict.field === '__record__'
                ? '整条记录'
                : customField
                  ? `自定义·${customField.name}`
                  : (FIELD_LABELS[conflict.field] ?? conflict.field)
            return (
              <div
                key={conflict.id}
                className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"
              >
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <CircleAlert className="h-3.5 w-3.5 text-amber-500" />
                  <span className="text-[13px] font-medium text-slate-800 dark:text-slate-100">
                    {conflict.recordLabel || conflict.recordId}
                  </span>
                  <Badge tone="amber">{fieldLabel}</Badge>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setChoices((prev) => ({ ...prev, [conflict.id]: 'mine' }))}
                    className={cn(
                      'cursor-pointer rounded-md border p-2.5 text-left transition-colors',
                      choice === 'mine'
                        ? 'border-blue-500 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40'
                        : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{mineLabel}</span>
                      {choice === 'mine' && <Badge tone="blue">已选择</Badge>}
                    </div>
                    <p className="mt-1.5 max-h-24 overflow-auto break-words whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">
                      {displayValue(conflict.field, conflict.mine, customField, peopleById)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChoices((prev) => ({ ...prev, [conflict.id]: 'ai' }))}
                    className={cn(
                      'cursor-pointer rounded-md border p-2.5 text-left transition-colors',
                      choice === 'ai'
                        ? 'border-blue-500 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40'
                        : 'border-slate-200 hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{aiLabel}</span>
                      {choice === 'ai' && <Badge tone="blue">已选择</Badge>}
                    </div>
                    <p className="mt-1.5 max-h-24 overflow-auto break-words whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">
                      {displayValue(conflict.field, conflict.ai, customField, peopleById)}
                    </p>
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>
    </Modal>
  )
}
