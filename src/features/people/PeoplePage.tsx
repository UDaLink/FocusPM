import {
  useMemo,
  useState } from 'react'
import { toast } from 'sonner'
import { Pencil,
  Plus,
  Trash2,
  Users } from 'lucide-react'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  SearchInput,
  Textarea,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { useLiveRecords } from '@/db/hooks'
import { createRecord, deletePersonCascade, updateRecord } from '@/db/repo'
import { fmtDate } from '@/lib/utils'
import type { Person } from '@/types/models'

const EMPTY_FORM = { name: '', organization: '', title: '', phone: '', email: '', note: '' }

export default function PeoplePage() {
  const people = useLiveRecords('people')
  const teamMembers = useLiveRecords('teamMembers')
  const stakeholders = useLiveRecords('stakeholders')

  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Person | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [deleting, setDeleting] = useState<Person | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const rows = !keyword
      ? people
      : people.filter((person) =>
          `${person.name} ${person.organization} ${person.title} ${person.phone} ${person.email} ${person.note}`
            .toLowerCase()
            .includes(keyword),
        )
    return [...rows].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }, [people, search])

  const referenceCount = (personId: string) =>
    teamMembers.filter((item) => item.personId === personId).length +
    stakeholders.filter((item) => item.personId === personId).length

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setModalOpen(true)
  }

  const openEdit = (person: Person) => {
    setEditing(person)
    setForm({
      name: person.name,
      organization: person.organization,
      title: person.title,
      phone: person.phone,
      email: person.email,
      note: person.note,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('请填写姓名')
      return
    }
    try {
      if (editing) {
        await updateRecord('people', editing.id, { ...form, name: form.name.trim() })
        toast.success('人员信息已更新（已同步到所有引用项目）')
      } else {
        await createRecord('people', { ...form, name: form.name.trim() })
        toast.success('人员已添加')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: Column<Person>[] = [
    {
      key: 'name',
      header: '姓名',
      width: 130,
      sortValue: (row) => row.name,
      render: (row) => <span className="font-medium text-slate-800 dark:text-slate-100">{row.name}</span>,
    },
    { key: 'organization', header: '单位 / 部门', width: 180, sortValue: (row) => row.organization, render: (row) => row.organization || '—' },
    { key: 'title', header: '岗位', width: 130, render: (row) => row.title || '—' },
    { key: 'phone', header: '电话', width: 140, render: (row) => row.phone || '—' },
    { key: 'email', header: '邮箱', width: 180, render: (row) => <span className="truncate">{row.email || '—'}</span> },
    {
      key: 'refs',
      header: '项目引用',
      width: 90,
      align: 'center',
      sortValue: (row) => referenceCount(row.id),
      render: (row) => <span className="text-xs text-slate-500">{referenceCount(row.id)} 处</span>,
    },
    {
      key: 'updatedAt',
      header: '更新时间',
      width: 110,
      sortValue: (row) => row.updatedAt,
      render: (row) => <span className="text-xs text-slate-400">{fmtDate(new Date(row.updatedAt).toISOString())}</span>,
    },
    {
      key: 'actions',
      header: '操作',
      width: 84,
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-0.5" onClick={(event) => event.stopPropagation()}>
          <Button variant="ghost" size="icon-sm" title="编辑" aria-label="编辑" onClick={() => openEdit(row)}>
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
      <PageHeader
        title="人员管理"
        description="所有登记过的人员档案（去重汇总）；在项目中新建人员会自动进入这里，这里修改会回写所有引用项目"
        actions={
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            新增人员
          </Button>
        }
      />

      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-xs text-slate-400">共 {people.length} 人</span>
        <SearchInput value={search} onChange={setSearch} placeholder="搜索姓名、单位、电话…" className="w-full sm:w-64" />
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(row) => row.id}
        onRowClick={openEdit}
        empty={
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title={people.length === 0 ? '还没有人员' : '没有匹配的人员'}
            description={people.length === 0 ? '在项目团队、相关方中登记人员，或直接在这里新增。' : '试试更换搜索关键词。'}
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑人员' : '新增人员'}
        size="md"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              {editing ? '保存修改' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="姓名" required>
              <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
            <Field label="单位 / 部门">
              <Input
                value={form.organization}
                onChange={(event) => setForm({ ...form, organization: event.target.value })}
              />
            </Field>
            <Field label="岗位">
              <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
            </Field>
            <Field label="电话">
              <Input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
            </Field>
            <Field label="邮箱" className="sm:col-span-2">
              <Input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
            </Field>
          </div>
          <Field label="备注">
            <Textarea rows={2} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除人员"
        description={
          deleting && referenceCount(deleting.id) > 0 ? (
            <span>
              人员「{deleting.name}」被 {referenceCount(deleting.id)} 个项目条目引用。删除后将同时从这些项目的团队管理 / 相关方管理中移除，是否继续？
            </span>
          ) : (
            <span>确定删除人员「{deleting?.name}」吗？</span>
          )
        }
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) {
            await deletePersonCascade(deleting.id)
            toast.success('人员已删除，相关项目引用已同步移除')
          }
          setDeleting(null)
        }}
      />
    </div>
  )
}