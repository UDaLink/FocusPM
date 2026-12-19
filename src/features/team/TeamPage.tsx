import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2, UserRound } from 'lucide-react'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  SearchInput,
  Textarea,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { PersonSelect } from '@/components/PersonSelect'
import { useLiveRecords } from '@/db/hooks'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import type { TeamMember } from '@/types/models'

export default function TeamPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const members = useLiveRecords('teamMembers', projectId)
  const resources = useLiveRecords('resources')
  const personMap = useMemo(
    () => new Map(resources.map((person) => [person.id, person])),
    [resources],
  )

  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<TeamMember | null>(null)
  const [form, setForm] = useState({
    personId: null as string | null,
    role: '',
    duty: '',
    note: '',
  })
  const [deleting, setDeleting] = useState<TeamMember | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return members
    return members.filter((member) => {
      const person = personMap.get(member.personId)
      return `${person?.name ?? ''} ${person?.organization ?? ''} ${member.role} ${member.duty} ${member.note}`
        .toLowerCase()
        .includes(keyword)
    })
  }, [members, personMap, search])

  const openCreate = () => {
    setEditing(null)
    setForm({ personId: null, role: '', duty: '', note: '' })
    setModalOpen(true)
  }

  const openEdit = (member: TeamMember) => {
    setEditing(member)
    setForm({ personId: member.personId, role: member.role, duty: member.duty, note: member.note })
    setModalOpen(true)
  }

  const handleSave = async () => {
    const personId = form.personId
    if (!personId) {
      toast.error('请选择或新建资源档案')
      return
    }
    if (editing) {
      await updateRecord('teamMembers', editing.id, { ...form, personId })
      toast.success('团队成员已更新')
    } else {
      await createRecord('teamMembers', { ...form, personId, projectId })
      toast.success('团队成员已添加，档案已同步到资源中心')
    }
    setModalOpen(false)
  }

  const columns: Column<TeamMember>[] = [
    {
      key: 'name',
      header: '姓名',
      width: 130,
      sortValue: (row) => personMap.get(row.personId)?.name ?? '',
      render: (row) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">
          {personMap.get(row.personId)?.name ?? '（资源档案已删除）'}
        </span>
      ),
    },
    {
      key: 'organization',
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
      key: 'role',
      header: '角色',
      width: 120,
      sortValue: (row) => row.role,
      render: (row) => row.role || '—',
    },
    {
      key: 'duty',
      header: '分工',
      render: (row) => <span className="truncate">{row.duty || '—'}</span>,
    },
    {
      key: 'phone',
      header: '联系方式',
      width: 130,
      render: (row) => personMap.get(row.personId)?.phone || '—',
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">团队管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            记录本项目的实施团队成员（档案来自资源中心，可在此直接新建）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索成员…"
            className="w-48"
          />
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            添加成员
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
            icon={<UserRound className="h-5 w-5" />}
            title={members.length === 0 ? '还没有团队成员' : '没有匹配的成员'}
            description="添加实施团队成员，记录每个人在本项目中的角色与分工。"
            action={
              members.length === 0 ? (
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" />
                  添加成员
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑团队成员' : '添加团队成员'}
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
          <Field label="资源档案" required hint="从资源中心选择，或点击右侧 + 新建（自动去重）">
            <PersonSelect
              value={form.personId}
              onChange={(personId) => setForm({ ...form, personId })}
              source="resource"
              allowCreate
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="角色">
              <Input
                value={form.role}
                onChange={(event) => setForm({ ...form, role: event.target.value })}
                placeholder="如：开发 / 测试 / 实施 / 产品"
              />
            </Field>
            <Field label="分工">
              <Input
                value={form.duty}
                onChange={(event) => setForm({ ...form, duty: event.target.value })}
                placeholder="负责的范围或模块"
              />
            </Field>
          </div>
          <Field label="备注">
            <Textarea
              rows={2}
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
            />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="移除团队成员"
        description="从本项目的团队管理中移除该成员（不会删除资源中心档案），是否继续？"
        confirmText="移除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('teamMembers', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
