import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Handshake, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Modal,
  SearchInput,
  Select,
  Textarea,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { PersonSelect } from '@/components/PersonSelect'
import { useLiveRecords } from '@/db/hooks'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { STAKEHOLDER_TYPE_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { Stakeholder, StakeholderType } from '@/types/models'

export default function StakeholdersPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const stakeholders = useLiveRecords('stakeholders', projectId)
  const customers = useLiveRecords('customers')
  const personMap = useMemo(
    () => new Map(customers.map((person) => [person.id, person])),
    [customers],
  )

  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Stakeholder | null>(null)
  const [form, setForm] = useState({
    personId: null as string | null,
    identity: 'client' as StakeholderType,
    matters: '',
    notes: '',
  })
  const [deleting, setDeleting] = useState<Stakeholder | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return stakeholders
    return stakeholders.filter((item) => {
      const person = personMap.get(item.personId)
      return `${person?.name ?? ''} ${person?.organization ?? ''} ${item.matters} ${item.notes}`
        .toLowerCase()
        .includes(keyword)
    })
  }, [stakeholders, personMap, search])

  const openCreate = () => {
    setEditing(null)
    setForm({ personId: null, identity: 'client', matters: '', notes: '' })
    setModalOpen(true)
  }

  const openEdit = (item: Stakeholder) => {
    setEditing(item)
    setForm({
      personId: item.personId,
      identity: item.identity,
      matters: item.matters,
      notes: item.notes,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    const personId = form.personId
    if (!personId) {
      toast.error('请选择或新建客户档案')
      return
    }
    if (editing) {
      await updateRecord('stakeholders', editing.id, { ...form, personId })
      toast.success('相关方已更新')
    } else {
      await createRecord('stakeholders', { ...form, personId, projectId })
      toast.success('相关方已添加，档案已同步到客户中心')
    }
    setModalOpen(false)
  }

  const columns: Column<Stakeholder>[] = [
    {
      key: 'name',
      header: '姓名',
      width: 120,
      sortValue: (row) => personMap.get(row.personId)?.name ?? '',
      render: (row) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">
          {personMap.get(row.personId)?.name ?? '（客户档案已删除）'}
        </span>
      ),
    },
    {
      key: 'company',
      header: '单位 / 岗位',
      width: 180,
      render: (row) => {
        const person = personMap.get(row.personId)
        return person
          ? `${person.organization || '—'}${person.title ? ` · ${person.title}` : ''}`
          : '—'
      },
    },
    {
      key: 'identity',
      header: '身份',
      width: 90,
      sortValue: (row) => row.identity,
      render: (row) => (
        <Badge tone={optionTone(STAKEHOLDER_TYPE_OPTIONS, row.identity)}>
          {optionLabel(STAKEHOLDER_TYPE_OPTIONS, row.identity)}
        </Badge>
      ),
    },
    {
      key: 'matters',
      header: '对接事项',
      width: 200,
      render: (row) => <span className="truncate">{row.matters || '—'}</span>,
    },
    {
      key: 'notes',
      header: '核心诉求 / 沟通注意事项',
      render: (row) => <span className="truncate">{row.notes || '—'}</span>,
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
            title="移除"
            aria-label="移除"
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">
            相关方管理
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            记录客户及外部干系人的对接事项、诉求与沟通注意事项
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索相关方…"
            className="w-48"
          />
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            添加相关方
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
            icon={<Handshake className="h-5 w-5" />}
            title={stakeholders.length === 0 ? '还没有相关方' : '没有匹配的相关方'}
            description="登记客户、供应商、合作方等外部干系人，避免沟通时遗漏关键诉求。"
            action={
              stakeholders.length === 0 ? (
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" />
                  添加相关方
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑相关方' : '添加相关方'}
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
          <Field label="客户档案" required hint="从客户中心选择，或点击右侧 + 新建（自动去重）">
            <PersonSelect
              value={form.personId}
              onChange={(personId) => setForm({ ...form, personId })}
              source="customer"
              allowCreate
            />
          </Field>
          <Field label="身份">
            <Select
              value={form.identity}
              onChange={(event) =>
                setForm({ ...form, identity: event.target.value as StakeholderType })
              }
            >
              {STAKEHOLDER_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="对接事项">
            <Textarea
              rows={2}
              value={form.matters}
              onChange={(event) => setForm({ ...form, matters: event.target.value })}
              placeholder="对接的业务内容、负责的决策范围"
            />
          </Field>
          <Field label="核心诉求 / 沟通注意事项">
            <Textarea
              rows={3}
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
              placeholder="关键诉求、沟通偏好、避坑提醒"
            />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="移除相关方"
        description="从本项目的相关方管理中移除该条目（不会删除客户中心档案），是否继续？"
        confirmText="移除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('stakeholders', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
