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
import { PersonSelect } from '@/components/PersonSelect'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps, deleteRowsWithUndo } from '@/components/grid/collection'
import { PersonCellEditor } from '@/components/grid/editors'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords, usePersonDirectory } from '@/db/hooks'
import { deleteRecord, updateRecord } from '@/db/repo'
import { RISK_IMPACT_OPTIONS, RISK_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { Risk, RiskStatus } from '@/types/models'

export default function RisksPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const risks = useLiveRecords('risks', projectId)
  const people = usePersonDirectory()
  const personMap = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'risks', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | RiskStatus>('all')
  const [editing, setEditing] = useState<Risk | null>(null)
  const [form, setForm] = useState({
    description: '',
    impact: 'medium' as Risk['impact'],
    measure: '',
    status: 'open' as RiskStatus,
    ownerId: null as string | null,
    dueDate: '',
  })
  const [deleting, setDeleting] = useState<Risk | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return risks.filter((risk) => {
      if (statusFilter !== 'all' && risk.status !== statusFilter) return false
      if (!keyword) return true
      return (
        `${risk.description} ${risk.measure}`.toLowerCase().includes(keyword) ||
        cf.matchesSearch(risk, keyword)
      )
    })
  }, [risks, search, statusFilter, cf])

  const openEdit = (risk: Risk) => {
    setEditing(risk)
    cfForm.start(risk)
    setForm({
      description: risk.description,
      impact: risk.impact,
      measure: risk.measure,
      status: risk.status,
      ownerId: risk.ownerId,
      dueDate: risk.dueDate,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.description.trim()) {
      toast.error('请填写风险描述')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    try {
      await updateRecord('risks', editing.id, {
        ...form,
        description: form.description.trim(),
        customValues: cfForm.build(editing),
      })
      toast.success('风险已更新')
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: SpreadsheetColumn<Risk>[] = [
    {
      id: 'description',
      header: '风险描述',
      width: 280,
      required: true,
      type: 'textarea',
      render: (value) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
      ),
    },
    {
      id: 'impact',
      header: '影响等级',
      width: 100,
      type: 'select',
      options: RISK_IMPACT_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(RISK_IMPACT_OPTIONS, value as Risk['impact'])}>
          {optionLabel(RISK_IMPACT_OPTIONS, value as string)}
        </Badge>
      ),
    },
    { id: 'measure', header: '应对措施', width: 260, type: 'textarea' },
    {
      id: 'ownerId',
      header: '负责人',
      width: 130,
      type: 'person',
      getValue: (row) => row.ownerId ?? '',
      applyPatch: (value) => ({ ownerId: value ? String(value) : null }),
      format: (value) => (value ? (personMap.get(String(value))?.name ?? '') : ''),
      parse: (text) => {
        const trimmed = text.trim()
        if (!trimmed) return ''
        const found = people.find(
          (person) =>
            person.id === trimmed ||
            person.name === trimmed ||
            `${person.name}（${person.organization}）` === trimmed,
        )
        if (!found) throw new Error(`未在资源中心 / 客户中心找到「${trimmed}」`)
        return found.id
      },
      editor: (ctx) => <PersonCellEditor ctx={ctx} source="both" allowCreate />,
      render: (value) => (value ? (personMap.get(String(value))?.name ?? '—') : ''),
    },
    { id: 'dueDate', header: '截止日期', width: 130, type: 'date' },
    {
      id: 'status',
      header: '状态',
      width: 100,
      type: 'select',
      options: RISK_STATUS_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(RISK_STATUS_OPTIONS, value as RiskStatus)}>
          {optionLabel(RISK_STATUS_OPTIONS, value as string)}
        </Badge>
      ),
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">风险管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            记录潜在风险、影响与应对措施；开放 / 应对中的风险会自动进入工作台
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索风险…" className="w-44" />
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'all' | RiskStatus)}
            className="w-24"
          >
            <option value="all">全部状态</option>
            {RISK_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            登记风险
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<Risk>
        tableId={`project:${projectId}:risks`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="风险管理"
        createDefaults={() => ({
          description: '',
          impact: 'medium',
          measure: '',
          status: 'open',
          ownerId: null,
          dueDate: '',
        })}
        normalizeCreate={(draft) => ({
          description: draft.description.trim(),
          impact: draft.impact,
          measure: draft.measure,
          status: draft.status,
          ownerId: draft.ownerId || null,
          dueDate: draft.dueDate,
          projectId,
        })}
        {...collectionGridProps('risks')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('risks', rows)}
        deleteConfirm={{
          title: '批量删除风险',
          description: (count) => `确认删除选中的 ${count} 条风险记录吗？删除后可在表格内按 Ctrl+Z 撤销。`,
        }}
        emptyText="还没有风险记录，点击下方“新增一行”开始登记"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑风险"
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
          <Field label="风险描述" required>
            <Textarea
              autoFocus
              rows={2}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="可能发生什么、会对项目造成什么影响"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="影响等级">
              <Select
                value={form.impact}
                onChange={(event) => setForm({ ...form, impact: event.target.value as Risk['impact'] })}
              >
                {RISK_IMPACT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="状态">
              <Select
                value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value as RiskStatus })}
              >
                {RISK_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="截止日期">
              <Input
                type="date"
                value={form.dueDate}
                onChange={(event) => setForm({ ...form, dueDate: event.target.value })}
              />
            </Field>
          </div>
          <Field label="负责人">
            <PersonSelect
              value={form.ownerId}
              onChange={(ownerId) => setForm({ ...form, ownerId })}
              source="both"
              allowCreate
            />
          </Field>
          <Field label="应对措施">
            <Textarea
              rows={3}
              value={form.measure}
              onChange={(event) => setForm({ ...form, measure: event.target.value })}
              placeholder="准备采取什么措施降低风险"
            />
          </Field>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除风险"
        description="确定删除这条风险记录吗？"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('risks', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
