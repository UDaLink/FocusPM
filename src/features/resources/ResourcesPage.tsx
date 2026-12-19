import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Copy, ExternalLink, Eye, EyeOff, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  SearchInput,
  Select,
  Textarea,
} from '@/components/ui'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps, deleteRowsWithUndo } from '@/components/grid/collection'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords } from '@/db/hooks'
import { deleteRecord, updateRecord } from '@/db/repo'
import { RESOURCE_TYPE_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { ProjectResource, ResourceType } from '@/types/models'

function copyText(text: string, label: string) {
  if (!text) return
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${label}已复制`))
    .catch(() => toast.error('复制失败，请手动复制'))
}

export default function ResourcesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const resources = useLiveRecords('projectResources', projectId)
  const deliverables = useLiveRecords('deliverables', projectId)
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'projectResources', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | ResourceType>('all')
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<ProjectResource | null>(null)
  const [form, setForm] = useState({
    type: 'link' as ResourceType,
    name: '',
    username: '',
    password: '',
    url: '',
    note: '',
    deliverableId: null as string | null,
  })
  const [deleting, setDeleting] = useState<ProjectResource | null>(null)

  const deliverableMap = useMemo(() => new Map(deliverables.map((item) => [item.id, item])), [deliverables])
  const deliverableOptions = useMemo(
    () => deliverables.map((item) => ({ value: item.id, label: item.name })),
    [deliverables],
  )
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return resources.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false
      if (!keyword) return true
      return (
        `${item.name} ${item.username} ${item.url} ${item.note}`.toLowerCase().includes(keyword) ||
        cf.matchesSearch(item, keyword)
      )
    })
  }, [resources, search, typeFilter, cf])

  const openEdit = (item: ProjectResource) => {
    setEditing(item)
    cfForm.start(item)
    setForm({
      type: item.type,
      name: item.name,
      username: item.username,
      password: item.password,
      url: item.url,
      note: item.note,
      deliverableId: item.deliverableId,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.name.trim()) {
      toast.error('请填写资料名称')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    await updateRecord('projectResources', editing.id, {
      ...form,
      name: form.name.trim(),
      customValues: cfForm.build(editing),
    })
    toast.success('项目资料已更新')
    setEditing(null)
  }

  const columns: SpreadsheetColumn<ProjectResource>[] = [
    {
      id: 'name',
      header: '名称',
      width: 200,
      required: true,
      render: (value, row) => (
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
          {row.type === 'account' && <KeyRound className="h-3 w-3 shrink-0 text-amber-500" />}
        </div>
      ),
    },
    {
      id: 'type',
      header: '类型',
      width: 110,
      type: 'select',
      options: RESOURCE_TYPE_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(RESOURCE_TYPE_OPTIONS, value as ResourceType)}>
          {optionLabel(RESOURCE_TYPE_OPTIONS, value as string)}
        </Badge>
      ),
    },
    {
      id: 'username',
      header: '账号',
      width: 170,
      render: (value) => {
        const text = String(value ?? '')
        if (!text) return null
        return (
          <div className="flex min-w-0 items-center gap-1">
            <span className="truncate">{text}</span>
            <button
              type="button"
              title="复制账号"
              aria-label="复制账号"
              data-no-cell
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                copyText(text, '账号')
              }}
              className="shrink-0 cursor-pointer rounded p-0.5 text-slate-400 hover:text-blue-600"
            >
              <Copy className="h-3 w-3" />
            </button>
          </div>
        )
      },
    },
    {
      id: 'password',
      header: '密码',
      width: 180,
      render: (value, row) => {
        const text = String(value ?? '')
        if (!text) return null
        return (
          <div className="flex min-w-0 items-center gap-1" data-no-cell>
            <span className="max-w-[90px] truncate font-mono text-xs">
              {revealed[row.id] ? text : '••••••••'}
            </span>
            <button
              type="button"
              title={revealed[row.id] ? '隐藏密码' : '显示密码'}
              aria-label={revealed[row.id] ? '隐藏密码' : '显示密码'}
              data-no-cell
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                setRevealed((prev) => ({ ...prev, [row.id]: !prev[row.id] }))
              }}
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              {revealed[row.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              title="复制密码"
              aria-label="复制密码"
              data-no-cell
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                copyText(text, '密码')
              }}
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        )
      },
    },
    {
      id: 'url',
      header: '链接',
      width: 240,
      render: (value) => {
        const text = String(value ?? '')
        if (!text) return null
        return (
          <a
            href={text}
            target="_blank"
            rel="noreferrer noopener"
            data-no-cell
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            className="inline-flex max-w-full items-center gap-1 truncate text-blue-600 hover:underline dark:text-blue-400"
          >
            <span className="truncate">{text.replace(/^https?:\/\//, '')}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )
      },
    },
    { id: 'note', header: '备注', width: 200, type: 'textarea' },
    {
      id: 'deliverableId',
      header: '关联交付物',
      width: 160,
      type: 'select',
      options: deliverableOptions,
      allowEmpty: true,
      getValue: (row) => row.deliverableId ?? '',
      applyPatch: (value) => ({ deliverableId: value ? String(value) : null }),
      format: (value) => (value ? (deliverableMap.get(String(value))?.name ?? '') : ''),
    },
    {
      id: 'actions',
      header: '操作',
      width: 84,
      readOnly: true,
      sortable: false,
      hideable: false,
      render: (_value, row) => (
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" title="详情编辑" aria-label="编辑" onClick={() => openEdit(row)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="删除" aria-label="删除" onClick={() => setDeleting(row)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">项目资料</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            统一记录项目账号密码、文档链接与备注；文档链接会自动汇总到「资料中心 → 归档库」
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索资料…" className="w-44" />
          <Select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as 'all' | ResourceType)}
            className="w-28"
          >
            <option value="all">全部类型</option>
            {RESOURCE_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            添加资料
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<ProjectResource>
        tableId={`project:${projectId}:projectResources`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="项目资料"
        createDefaults={() => ({
          type: 'link',
          name: '',
          username: '',
          password: '',
          url: '',
          note: '',
          deliverableId: null,
        })}
        normalizeCreate={(draft) => ({ ...draft, name: draft.name.trim(), deliverableId: draft.deliverableId || null, projectId })}
        {...collectionGridProps('projectResources')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('projectResources', rows)}
        deleteConfirm={{
          title: '批量删除项目资料',
          description: (count) => `确认删除选中的 ${count} 条项目资料吗？如为文档链接，归档库中的汇总条目也会同步移除，删除后可撤销。`,
        }}
        emptyText="还没有项目资料，点击下方“新增一行”添加"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑项目资料"
        size="md"
        footer={
          <>
            <Button onClick={() => setEditing(null)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="类型">
              <Select
                value={form.type}
                onChange={(event) => setForm({ ...form, type: event.target.value as ResourceType })}
              >
                {RESOURCE_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="名称" required className="sm:col-span-2">
              <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="账号">
              <Input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} autoComplete="off" />
            </Field>
            <Field label="密码">
              <Input
                type="text"
                value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })}
                autoComplete="off"
                className="font-mono"
              />
            </Field>
          </div>
          <Field label="链接">
            <Input value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://…" />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="关联交付物">
              <Select
                value={form.deliverableId ?? ''}
                onChange={(event) => setForm({ ...form, deliverableId: event.target.value || null })}
              >
                <option value="">不关联</option>
                {deliverables.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="备注">
              <Textarea rows={2} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
            </Field>
          </div>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除项目资料"
        description="确定删除这条项目资料吗？如为文档链接，归档库中的汇总条目也会同步移除。"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('projectResources', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
