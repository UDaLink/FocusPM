import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  SearchInput,
  Select,
  Textarea,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { PersonSelect } from '@/components/PersonSelect'
import { useLiveRecords, usePersonDirectory } from '@/db/hooks'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { RISK_IMPACT_OPTIONS, RISK_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import { fmtDate } from '@/lib/utils'
import type { Risk, RiskImpact, RiskStatus } from '@/types/models'

const EMPTY = {
  description: '',
  impact: 'medium' as RiskImpact,
  measure: '',
  status: 'open' as RiskStatus,
  ownerId: null as string | null,
  dueDate: '',
}

export default function RisksPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const risks = useLiveRecords('risks', projectId)
  const people = usePersonDirectory()
  const personMap = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | RiskStatus>('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Risk | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [deleting, setDeleting] = useState<Risk | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return risks.filter((risk) => {
      if (statusFilter !== 'all' && risk.status !== statusFilter) return false
      if (!keyword) return true
      return `${risk.description} ${risk.measure}`.toLowerCase().includes(keyword)
    })
  }, [risks, search, statusFilter])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY)
    setModalOpen(true)
  }

  const openEdit = (risk: Risk) => {
    setEditing(risk)
    setForm({
      description: risk.description,
      impact: risk.impact,
      measure: risk.measure,
      status: risk.status,
      ownerId: risk.ownerId,
      dueDate: risk.dueDate,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.description.trim()) {
      toast.error('请填写风险描述')
      return
    }
    try {
      if (editing) {
        await updateRecord('risks', editing.id, form)
        toast.success('风险已更新')
      } else {
        await createRecord('risks', { ...form, projectId })
        toast.success('风险已登记')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: Column<Risk>[] = [
    {
      key: 'description',
      header: '风险描述',
      width: 'minmax(180px,1.5fr)',
      sortValue: (row) => row.description,
      render: (row) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">{row.description}</span>
      ),
    },
    {
      key: 'impact',
      header: '影响等级',
      width: 84,
      sortValue: (row) => ({ high: 0, medium: 1, low: 2 })[row.impact],
      render: (row) => (
        <Badge tone={optionTone(RISK_IMPACT_OPTIONS, row.impact)}>
          {optionLabel(RISK_IMPACT_OPTIONS, row.impact)}
        </Badge>
      ),
    },
    {
      key: 'measure',
      header: '应对措施',
      width: 'minmax(180px,1.5fr)',
      render: (row) => <span className="truncate">{row.measure || '—'}</span>,
    },
    {
      key: 'owner',
      header: '负责人',
      width: 100,
      render: (row) => (row.ownerId ? (personMap.get(row.ownerId)?.name ?? '—') : '—'),
    },
    {
      key: 'dueDate',
      header: '截止日期',
      width: 106,
      sortValue: (row) => row.dueDate,
      render: (row) => fmtDate(row.dueDate),
    },
    {
      key: 'status',
      header: '状态',
      width: 86,
      sortValue: (row) => row.status,
      render: (row) => (
        <Badge tone={optionTone(RISK_STATUS_OPTIONS, row.status)}>
          {optionLabel(RISK_STATUS_OPTIONS, row.status)}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      width: 84,
      align: 'right',
      render: (row) => (
        <div
          className="flex items-center justify-end gap-0.5"
          onClick={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            title="编辑"
            aria-label="编辑"
            onClick={() => openEdit(row)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="删除"
            aria-label="删除"
            onClick={() => setDeleting(row)}
          >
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
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索风险…"
            className="w-44"
          />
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
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            登记风险
          </Button>
        </div>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(row) => row.id}
        onRowClick={openEdit}
        empty={
          <EmptyState
            icon={<AlertTriangle className="h-5 w-5" />}
            title={risks.length === 0 ? '还没有风险记录' : '没有匹配的风险'}
            description="想到就记一笔：风险描述、影响等级、应对措施和状态。"
            action={
              risks.length === 0 ? (
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" />
                  登记风险
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑风险' : '登记风险'}
        size="md"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>取消</Button>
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
                onChange={(event) => setForm({ ...form, impact: event.target.value as RiskImpact })}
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
