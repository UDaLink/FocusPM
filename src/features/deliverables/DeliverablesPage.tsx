import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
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
import { DELIVERABLE_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { Deliverable, DeliverableStatus } from '@/types/models'

export default function DeliverablesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const deliverables = useLiveRecords('deliverables', projectId)
  const resources = useLiveRecords('projectResources', projectId)
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'deliverables', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | DeliverableStatus>('all')
  const [editing, setEditing] = useState<Deliverable | null>(null)
  const [form, setForm] = useState({
    name: '',
    stage: '',
    acceptanceCriteria: '',
    plannedDate: '',
    actualDate: '',
    status: 'todo' as DeliverableStatus,
    resourceId: null as string | null,
  })
  const [deleting, setDeleting] = useState<Deliverable | null>(null)

  const resourceMap = useMemo(() => new Map(resources.map((item) => [item.id, item])), [resources])
  const resourceOptions = useMemo(
    () => resources.map((item) => ({ value: item.id, label: item.name })),
    [resources],
  )
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return deliverables.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (!keyword) return true
      return (
        `${item.name} ${item.stage} ${item.acceptanceCriteria}`.toLowerCase().includes(keyword) ||
        cf.matchesSearch(item, keyword)
      )
    })
  }, [deliverables, search, statusFilter, cf])

  const openEdit = (item: Deliverable) => {
    setEditing(item)
    cfForm.start(item)
    setForm({
      name: item.name,
      stage: item.stage,
      acceptanceCriteria: item.acceptanceCriteria,
      plannedDate: item.plannedDate,
      actualDate: item.actualDate,
      status: item.status,
      resourceId: item.resourceId,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.name.trim()) {
      toast.error('请填写交付物名称')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    try {
      await updateRecord('deliverables', editing.id, {
        ...form,
        name: form.name.trim(),
        customValues: cfForm.build(editing),
      })
      toast.success('交付物已更新')
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: SpreadsheetColumn<Deliverable>[] = [
    {
      id: 'name',
      header: '交付物名称',
      width: 220,
      required: true,
      render: (value) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
      ),
    },
    { id: 'stage', header: '所属阶段', width: 130 },
    { id: 'acceptanceCriteria', header: '验收标准', width: 280, type: 'textarea' },
    { id: 'plannedDate', header: '计划交付', width: 130, type: 'date' },
    { id: 'actualDate', header: '实际交付', width: 130, type: 'date' },
    {
      id: 'status',
      header: '状态',
      width: 100,
      type: 'select',
      options: DELIVERABLE_STATUS_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(DELIVERABLE_STATUS_OPTIONS, value as DeliverableStatus)}>
          {optionLabel(DELIVERABLE_STATUS_OPTIONS, value as string)}
        </Badge>
      ),
    },
    {
      id: 'resourceId',
      header: '关联资料',
      width: 150,
      type: 'select',
      options: resourceOptions,
      allowEmpty: true,
      getValue: (row) => row.resourceId ?? '',
      applyPatch: (value) => ({ resourceId: value ? String(value) : null }),
      format: (value) => (value ? (resourceMap.get(String(value))?.name ?? '') : ''),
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">交付物清单</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            明确产出什么、验收标准是什么；临近（7 天内）或逾期未验收的交付物会自动进入工作台
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索交付物…" className="w-44" />
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'all' | DeliverableStatus)}
            className="w-24"
          >
            <option value="all">全部状态</option>
            {DELIVERABLE_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            添加交付物
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<Deliverable>
        tableId={`project:${projectId}:deliverables`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="交付物管理"
        createDefaults={() => ({
          name: '',
          stage: '',
          acceptanceCriteria: '',
          plannedDate: '',
          actualDate: '',
          status: 'todo',
          resourceId: null,
        })}
        normalizeCreate={(draft) => ({ ...draft, name: draft.name.trim(), resourceId: draft.resourceId || null, projectId })}
        {...collectionGridProps('deliverables')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('deliverables', rows)}
        deleteConfirm={{
          title: '批量删除交付物',
          description: (count) => `确认删除选中的 ${count} 个交付物吗？关联的范围节点与项目资料不会自动清空关联字段，删除后可撤销。`,
        }}
        emptyText="还没有交付物，点击下方“新增一行”开始添加"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑交付物"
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="交付物名称" required>
              <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
            <Field label="所属阶段">
              <Input value={form.stage} onChange={(event) => setForm({ ...form, stage: event.target.value })} />
            </Field>
          </div>
          <Field label="验收标准">
            <Textarea
              rows={3}
              value={form.acceptanceCriteria}
              onChange={(event) => setForm({ ...form, acceptanceCriteria: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="计划交付日期">
              <Input
                type="date"
                value={form.plannedDate}
                onChange={(event) => setForm({ ...form, plannedDate: event.target.value })}
              />
            </Field>
            <Field label="实际交付日期">
              <Input
                type="date"
                value={form.actualDate}
                onChange={(event) => setForm({ ...form, actualDate: event.target.value })}
              />
            </Field>
            <Field label="状态">
              <Select
                value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value as DeliverableStatus })}
              >
                {DELIVERABLE_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="关联资料">
              <Select
                value={form.resourceId ?? ''}
                onChange={(event) => setForm({ ...form, resourceId: event.target.value || null })}
              >
                <option value="">不关联</option>
                {resources.map((resource) => (
                  <option key={resource.id} value={resource.id}>
                    {resource.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除交付物"
        description="确定删除这个交付物吗？关联的范围节点与项目资料不会自动清空关联字段。"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('deliverables', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
