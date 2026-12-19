import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge, Button, Checkbox, ConfirmDialog, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { PersonSelect } from '@/components/PersonSelect'
import { db } from '@/db/db'
import type { CustomFieldType, TableField } from '@/types/models'
import {
  CUSTOM_FIELD_TYPE_LABEL,
  CUSTOM_FIELD_TYPE_OPTIONS,
  coerceCustomValue,
  defaultFieldWidth,
  fieldGroup,
  fieldPersonSource,
  fieldSupportsOptions,
  filterOpsForField,
  isEmptyCustomValue,
  isProjectScopedFamily,
  type CustomFieldFilter,
  type CustomFieldFilterMap,
} from './customFieldModel'
import {
  countCustomFieldUsage,
  createCustomField,
  deleteCustomField,
  promoteFieldToShared,
  setFieldSystem,
  splitSharedFieldToProjects,
  updateCustomField,
} from './customFieldStore'
import type { CustomColumnsBinding } from './useCustomFields'

/* ---------------------------- 自定义字段输入控件 ---------------------------- */

export function CustomFieldControl({
  field,
  value,
  onChange,
  dense,
}: {
  field: TableField
  value: unknown
  onChange: (value: unknown) => void
  dense?: boolean
}) {
  const personSource = fieldPersonSource(field.type)
  if (personSource) {
    return (
      <PersonSelect
        value={typeof value === 'string' && value ? value : null}
        onChange={(personId) => onChange(personId ?? '')}
        source={personSource}
        allowCreate
        className={dense ? 'w-full' : undefined}
      />
    )
  }
  if (field.type === 'textarea') {
    return (
      <Textarea
        rows={dense ? 2 : 3}
        value={String(value ?? '')}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  }
  if (field.type === 'number') {
    return (
      <Input
        type="number"
        value={value === null || value === undefined ? '' : String(value)}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : Number(event.target.value))
        }
      />
    )
  }
  if (field.type === 'date') {
    return (
      <Input
        type="date"
        value={String(value ?? '')}
        onChange={(event) => onChange(event.target.value)}
      />
    )
  }
  if (field.type === 'select') {
    return (
      <Select value={String(value ?? '')} onChange={(event) => onChange(event.target.value)}>
        <option value="">—</option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </Select>
    )
  }
  if (field.type === 'multiSelect') {
    const selected = Array.isArray(value) ? value.map(String) : []
    return (
      <div className="flex flex-wrap gap-1.5">
        {(field.options ?? []).length === 0 ? (
          <span className="text-xs text-slate-400">未设置选项</span>
        ) : (
          (field.options ?? []).map((option) => {
            const active = selected.includes(option)
            return (
              <button
                key={option}
                type="button"
                onClick={() =>
                  onChange(
                    active ? selected.filter((item) => item !== option) : [...selected, option],
                  )
                }
                className={
                  active
                    ? 'cursor-pointer rounded-full border border-blue-500 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'cursor-pointer rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }
              >
                {option}
              </button>
            )
          })
        )}
      </div>
    )
  }
  if (field.type === 'boolean') {
    return (
      <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-slate-700 dark:text-slate-200">
        <Checkbox checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
        {value ? '是' : '否'}
      </label>
    )
  }
  return (
    <Input
      value={String(value ?? '')}
      onChange={(event) => onChange(event.target.value)}
      placeholder={field.name}
    />
  )
}

/** 详情弹窗里的动态自定义字段区域 */
export function CustomFieldsForm({
  fields,
  values,
  onChange,
}: {
  fields: TableField[]
  values: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
}) {
  if (fields.length === 0) return null
  return (
    <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">自定义字段</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <Field
            key={field.id}
            label={field.name}
            required={field.required}
            hint={CUSTOM_FIELD_TYPE_LABEL[field.type]}
            className={field.type === 'textarea' || field.type === 'multiSelect' ? 'sm:col-span-2' : undefined}
          >
            <CustomFieldControl
              field={field}
              value={values[field.id]}
              onChange={(value) => onChange(field.id, value)}
            />
          </Field>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------ 自定义列编辑弹窗 ------------------------------ */

function parseOptions(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

type PendingAction = 'delete' | 'split' | 'promote' | null

export function CustomFieldDialog({
  open,
  field,
  binding,
  reservedNames,
  onClose,
}: {
  open: boolean
  field?: TableField | null
  binding: CustomColumnsBinding
  reservedNames: string[]
  onClose: () => void
}) {
  const family = binding.family
  const projectScoped = isProjectScopedFamily(family)
  const editing = Boolean(field)
  const [name, setName] = useState('')
  const [type, setType] = useState<CustomFieldType>('text')
  const [optionsText, setOptionsText] = useState('')
  const [required, setRequired] = useState(false)
  const [defaultValue, setDefaultValue] = useState<unknown>('')
  const [shared, setShared] = useState(false)
  const [isSystem, setIsSystem] = useState(false)
  const [usage, setUsage] = useState<{ rows: number; projects: number }>({ rows: 0, projects: 0 })
  const [projectCount, setProjectCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)

  useEffect(() => {
    if (!open) return
    setName(field?.name ?? '')
    setType(field?.type ?? 'text')
    setOptionsText((field?.options ?? []).join('\n'))
    setRequired(field?.required ?? false)
    setDefaultValue(field?.defaultValue ?? '')
    setShared(false)
    setIsSystem(Boolean(field?.isSystem))
    setUsage({ rows: 0, projects: 0 })
    setPendingAction(null)
    if (field) {
      void countCustomFieldUsage(field.id).then(setUsage)
    }
    if (projectScoped) {
      void db.projects.toArray().then((projects) => {
        setProjectCount(projects.filter((project) => !project.deleted).length)
      })
    }
  }, [open, field, projectScoped])

  const options = useMemo(() => parseOptions(optionsText), [optionsText])
  const typeLocked = editing && usage.rows > 0
  const group = field ? fieldGroup(field, family) : null
  const showSharedScope = projectScoped && !editing
  const defaultField = useMemo<TableField>(
    () => ({
      id: 'default',
      tableFamily: family,
      projectId: binding.projectId,
      shared: true,
      isSystem: false,
      name: '默认值',
      type,
      options,
      required: false,
      order: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
    [family, binding.projectId, type, options],
  )

  const handleTypeChange = (next: CustomFieldType) => {
    setType(next)
    setDefaultValue(next === 'multiSelect' ? [] : next === 'boolean' ? false : next === 'number' ? null : '')
  }

  const handleSave = async () => {
    if (busy) return
    const trimmedName = name.trim()
    if (!trimmedName) {
      toast.error('请填写列名称')
      return
    }
    if (
      reservedNames.some((item) => item.trim().toLowerCase() === trimmedName.toLowerCase())
    ) {
      toast.error(`已存在同名列「${trimmedName}」`)
      return
    }
    if (fieldSupportsOptions(type) && options.length === 0) {
      toast.error('单选 / 多选列至少需要一个选项')
      return
    }
    let normalizedDefault: unknown = defaultValue
    let hasDefault = false
    if (!isEmptyCustomValue(defaultValue)) {
      try {
        normalizedDefault = coerceCustomValue(
          { ...defaultField, options, type },
          defaultValue,
          binding.people,
        )
        hasDefault = true
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '默认值格式不正确')
        return
      }
    }
    setBusy(true)
    try {
      if (field) {
        await updateCustomField(field.id, {
          name: trimmedName,
          type,
          options: fieldSupportsOptions(type) ? options : [],
          required,
          defaultValue: hasDefault ? normalizedDefault : undefined,
        })
        toast.success('自定义列已更新')
      } else {
        const effectiveSystem = isSystem
        const effectiveShared = projectScoped ? shared || effectiveSystem : true
        await createCustomField({
          tableFamily: family,
          projectId: binding.projectId,
          shared: effectiveShared,
          isSystem: effectiveSystem,
          name: trimmedName,
          type,
          options: fieldSupportsOptions(type) ? options : [],
          required,
          defaultValue: hasDefault ? normalizedDefault : undefined,
          width: defaultFieldWidth(type),
        })
        toast.success(effectiveSystem ? '已添加全站系统列' : effectiveShared ? '已添加自定义列' : '已添加项目私有列')
      }
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const handleScopeAction = async () => {
    if (!field || !pendingAction) return
    setBusy(true)
    try {
      if (pendingAction === 'promote') {
        await promoteFieldToShared(field.id)
        toast.success('已设为全站共享列，所有项目的同类表格都可以看到')
      } else if (pendingAction === 'split') {
        const result = await splitSharedFieldToProjects(field.id, binding.projectId)
        toast.success(`已拆分为 ${result.projects} 个项目的私有列，并保留各自数据`)
      } else if (pendingAction === 'delete') {
        await deleteCustomField(field.id)
        toast.success('自定义列已删除，历史数据已保留')
      }
      setPendingAction(null)
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  const handleSystemToggle = async () => {
    if (!field || busy) return
    setBusy(true)
    try {
      await setFieldSystem(field.id, !field.isSystem)
      toast.success(field.isSystem ? '已取消系统列，保留全站共享' : '已设为全站系统列')
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  const scopeBadge = field
    ? group === 'system'
      ? { label: '系统列', tone: 'blue' as const }
      : group === 'shared'
        ? { label: '全站共享', tone: 'amber' as const }
        : group === 'private'
          ? { label: '项目私有', tone: 'gray' as const }
          : { label: '全局自定义', tone: 'gray' as const }
    : null

  const confirmCopy: Record<Exclude<PendingAction, null>, { title: string; description: string; confirmText: string; danger: boolean }> = {
    promote: {
      title: '设为全站共享列',
      description: `「${field?.name ?? ''}」将出现在所有项目的同类表格中。当前项目已有数据保留，其他项目初始为空。`,
      confirmText: '设为全站共享',
      danger: false,
    },
    split: {
      title: '取消全站共享',
      description: `将把「${field?.name ?? ''}」自动拆分为 ${projectCount} 个项目的私有列，各项目保留自己的数据和表格布局，之后互不影响。`,
      confirmText: '拆分并取消共享',
      danger: false,
    },
    delete: {
      title: '删除自定义列',
      description:
        group === 'system' || group === 'shared'
          ? `「${field?.name ?? ''}」将从所有项目的同类表格中移除。历史单元格数据保留在记录中但不再显示。`
          : `「${field?.name ?? ''}」将不再显示。历史单元格数据保留在记录中但不再显示。`,
      confirmText: '删除列',
      danger: true,
    },
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={editing ? '编辑自定义列' : '添加自定义列'}
        description={
          projectScoped
            ? '默认只在当前项目生效，可按需设为全站共享或全站系统列'
            : '该表格为全站表格，自定义列在整张表格生效'
        }
        size="md"
        footer={
          <>
            {editing && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingAction('delete')}
                className="mr-auto cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                删除此列
              </button>
            )}
            <Button onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void handleSave()} disabled={busy}>
              {busy ? '处理中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="列名称" required>
              <Input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：客户编号、验收批次"
              />
            </Field>
            <Field
              label="字段类型"
              hint={typeLocked ? '该列已有数据，不能修改字段类型' : undefined}
            >
              <Select
                value={type}
                disabled={typeLocked}
                onChange={(event) => handleTypeChange(event.target.value as CustomFieldType)}
              >
                {CUSTOM_FIELD_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {fieldSupportsOptions(type) && (
            <Field label="选项" required hint="每行一个选项，保存后自动去重">
              <Textarea
                rows={4}
                value={optionsText}
                onChange={(event) => setOptionsText(event.target.value)}
                placeholder={'高\n中\n低'}
              />
            </Field>
          )}

          <Field label="默认值（新增行时自动带入，可选）">
            <CustomFieldControl
              field={defaultField}
              value={defaultValue}
              onChange={setDefaultValue}
            />
          </Field>

          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-slate-700 dark:text-slate-200">
            <Checkbox
              checked={required}
              onChange={(event) => setRequired(event.target.checked)}
            />
            必填列（新增行和编辑该列时必须填写）
          </label>

          {showSharedScope && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">生效范围</p>
              <label className="flex cursor-pointer items-start gap-2 text-[13px] text-slate-700 dark:text-slate-200">
                <Checkbox
                  className="mt-0.5"
                  checked={shared || isSystem}
                  disabled={isSystem}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setShared(checked)
                    if (!checked) setIsSystem(false)
                  }}
                />
                <span>
                  全站共享列
                  <span className="block text-[11px] text-slate-400">
                    所有项目的同类表格都显示这一列；各项目各自填写自己的数据
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 text-[13px] text-slate-700 dark:text-slate-200">
                <Checkbox
                  className="mt-0.5"
                  checked={isSystem}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setIsSystem(checked)
                    if (checked) setShared(true)
                  }}
                />
                <span>
                  设为全站系统列
                  <span className="block text-[11px] text-slate-400">
                    排在系统列区域，与内置系统列一样参与编辑、AI、导出和筛选
                  </span>
                </span>
              </label>
            </div>
          )}

          {editing && field && (
            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">列属性</span>
                {scopeBadge && <Badge tone={scopeBadge.tone}>{scopeBadge.label}</Badge>}
                {usage.rows > 0 && (
                  <span className="text-[11px] text-slate-400">
                    已有 {usage.rows} 行数据{projectScoped ? `，涉及 ${usage.projects} 个项目` : ''}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {group === 'private' && projectScoped && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPendingAction('promote')}>
                    设为全站共享
                  </Button>
                )}
                {(group === 'shared' || group === 'global') && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleSystemToggle()}>
                    设为全站系统列
                  </Button>
                )}
                {group === 'system' && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleSystemToggle()}>
                    取消系统列
                  </Button>
                )}
                {group === 'shared' && projectScoped && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPendingAction('split')}>
                    取消全站共享
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {pendingAction && (
        <ConfirmDialog
          open
          title={confirmCopy[pendingAction].title}
          description={confirmCopy[pendingAction].description}
          confirmText={confirmCopy[pendingAction].confirmText}
          danger={confirmCopy[pendingAction].danger}
          onClose={() => setPendingAction(null)}
          onConfirm={handleScopeAction}
        />
      )}
    </>
  )
}

/* ------------------------------ 自定义列筛选面板 ------------------------------ */

export function CustomFieldFilterPanel({
  fields,
  filters,
  onChange,
  onClear,
}: {
  fields: TableField[]
  filters: CustomFieldFilterMap
  onChange: (fieldId: string, filter: CustomFieldFilter | undefined) => void
  onClear: () => void
}) {
  if (fields.length === 0) {
    return <p className="px-1 py-2 text-xs text-slate-400">当前表格还没有自定义列</p>
  }
  const activeCount = Object.values(filters).filter(Boolean).length
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <p className="text-[11px] font-medium text-slate-500">按自定义列筛选</p>
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="cursor-pointer text-[11px] text-blue-600 hover:underline dark:text-blue-400"
          >
            清空筛选
          </button>
        )}
      </div>
      <div className="max-h-72 space-y-2 overflow-y-auto">
        {fields.map((field) => {
          const filter = filters[field.id]
          const ops = filterOpsForField(field)
          const needsValue =
            filter &&
            (filter.op === 'contains' || filter.op === 'equals' || filter.op === 'has')
          return (
            <div key={field.id} className="rounded-md border border-slate-200 p-2 dark:border-slate-700">
              <p className="mb-1.5 truncate text-[12px] font-medium text-slate-700 dark:text-slate-200">
                {field.name}
              </p>
              <div className="flex items-center gap-1.5">
                <Select
                  className="h-7 min-w-0 flex-1 text-xs"
                  value={filter?.op ?? ''}
                  onChange={(event) => {
                    const op = event.target.value
                    if (!op) {
                      onChange(field.id, undefined)
                      return
                    }
                    const nextOp = op as CustomFieldFilter['op']
                    const takeValue =
                      nextOp === 'contains' || nextOp === 'equals' || nextOp === 'has'
                    onChange(field.id, {
                      op: nextOp,
                      value: takeValue ? (filter?.value ?? '') : undefined,
                    })
                  }}
                >
                  <option value="">不限</option>
                  {ops.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </Select>
                {needsValue && filter && (
                  <>
                    {field.type === 'select' || field.type === 'multiSelect' ? (
                      <Select
                        className="h-7 min-w-0 flex-1 text-xs"
                        value={filter.value ?? ''}
                        onChange={(event) =>
                          onChange(field.id, { ...filter, value: event.target.value })
                        }
                      >
                        <option value="">选择选项…</option>
                        {(field.options ?? []).map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        className="h-7 min-w-0 flex-1 text-xs"
                        value={filter.value ?? ''}
                        placeholder="输入筛选值…"
                        onChange={(event) =>
                          onChange(field.id, { ...filter, value: event.target.value })
                        }
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

