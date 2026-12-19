import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Button,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  PageHeader,
  SearchInput,
  Textarea,
} from '@/components/ui'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps } from '@/components/grid/collection'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { GridUndoAction, SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords } from '@/db/hooks'
import {
  bulkRestoreRecords,
  deletePersonCascade,
  personCollection,
  updateRecord,
} from '@/db/repo'
import { fmtDateTime } from '@/lib/utils'
import type { PersonProfile, PersonSource } from '@/types/models'

const COPY: Record<
  PersonSource,
  {
    title: string
    description: string
    addLabel: string
    profileLabel: string
    emptyText: string
  }
> = {
  resource: {
    title: '资源中心',
    description:
      '所有项目的团队成员档案；可直接新增，在项目团队管理中新建也会进入这里；删除会同步清理所有项目引用',
    addLabel: '新增资源档案',
    profileLabel: '资源档案',
    emptyText: '还没有资源档案，点击下方“新增一行”添加',
  },
  customer: {
    title: '客户中心',
    description:
      '所有项目的客户及相关方档案；可直接新增，在项目相关方管理中新建也会进入这里；删除会同步清理所有项目引用',
    addLabel: '新增客户档案',
    profileLabel: '客户档案',
    emptyText: '还没有客户档案，点击下方“新增一行”添加',
  },
}

const EMPTY_FORM = { name: '', organization: '', title: '', phone: '', email: '', note: '' }

export function PersonDirectoryPage({ kind }: { kind: PersonSource }) {
  const copy = COPY[kind]
  const collection = personCollection(kind)
  const people = useLiveRecords(collection) as PersonProfile[]
  const teamMembers = useLiveRecords('teamMembers')
  const stakeholders = useLiveRecords('stakeholders')
  const scopeNodes = useLiveRecords('scopeNodes')
  const scheduleItems = useLiveRecords('scheduleItems')
  const risks = useLiveRecords('risks')
  const issues = useLiveRecords('issues')
  const meetings = useLiveRecords('meetings')
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: kind === 'resource' ? 'resources' : 'customers' })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<PersonProfile | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [deleting, setDeleting] = useState<PersonProfile | null>(null)

  const referenceCounts = useMemo(() => {
    const counts = new Map<string, number>()
    const bump = (personId: string | null | undefined) => {
      if (!personId) return
      counts.set(personId, (counts.get(personId) ?? 0) + 1)
    }
    for (const row of teamMembers) bump(row.personId)
    for (const row of stakeholders) bump(row.personId)
    for (const row of scopeNodes) bump(row.ownerId)
    for (const row of scheduleItems) bump(row.ownerId)
    for (const row of risks) bump(row.ownerId)
    for (const row of issues) bump(row.ownerId)
    for (const row of meetings) {
      for (const id of row.attendeeIds) bump(id)
      for (const item of row.actionItems) bump(item.ownerId)
    }
    return counts
  }, [teamMembers, stakeholders, scopeNodes, scheduleItems, risks, issues, meetings])

  const referenceCount = (personId: string) => referenceCounts.get(personId) ?? 0

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const rows = !keyword
      ? people
      : people.filter(
          (person) =>
            `${person.name} ${person.organization} ${person.title} ${person.phone} ${person.email} ${person.note}`
              .toLowerCase()
              .includes(keyword) || cf.matchesSearch(person, keyword),
        )
    return [...rows].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }, [people, search, cf])

  const openEdit = (person: PersonProfile) => {
    setEditing(person)
    cfForm.start(person)
    setForm({
      name: person.name,
      organization: person.organization,
      title: person.title,
      phone: person.phone,
      email: person.email,
      note: person.note,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.name.trim()) {
      toast.error('请填写姓名')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    await updateRecord(collection, editing.id, {
      ...form,
      name: form.name.trim(),
      customValues: cfForm.build(editing),
    })
    toast.success(`${copy.profileLabel}已更新（已同步到所有引用项目）`)
    setEditing(null)
  }

  /** 批量删除：快照被删档案及其全部项目引用，供 Ctrl+Z 完整恢复 */
  const handleDeleteRows = async (rows: PersonProfile[]): Promise<GridUndoAction | void> => {
    const ids = rows.map((row) => row.id)
    const idSet = new Set(ids)
    const snaps: Array<{ collection: 'resources' | 'customers' | 'teamMembers' | 'stakeholders' | 'scopeNodes' | 'scheduleItems' | 'risks' | 'issues' | 'meetings'; rows: any[] }> = []
    const profileSnap = rows.map((row) => ({ ...row }))
    snaps.push({ collection, rows: profileSnap })
    const live = <T extends { deleted?: boolean; id: string }>(list: T[]) => list.filter((row) => !row.deleted)
    const relatedTeam = live(teamMembers).filter((row) => idSet.has(row.personId ?? ''))
    if (relatedTeam.length) snaps.push({ collection: 'teamMembers', rows: relatedTeam.map((row) => ({ ...row })) })
    const relatedStakeholders = live(stakeholders).filter((row) => idSet.has(row.personId ?? ''))
    if (relatedStakeholders.length) snaps.push({ collection: 'stakeholders', rows: relatedStakeholders.map((row) => ({ ...row })) })
    const relatedScope = live(scopeNodes).filter((row) => row.ownerId && idSet.has(row.ownerId))
    if (relatedScope.length) snaps.push({ collection: 'scopeNodes', rows: relatedScope.map((row) => ({ ...row })) })
    const relatedSchedule = live(scheduleItems).filter((row) => row.ownerId && idSet.has(row.ownerId))
    if (relatedSchedule.length) snaps.push({ collection: 'scheduleItems', rows: relatedSchedule.map((row) => ({ ...row })) })
    const relatedRisks = live(risks).filter((row) => row.ownerId && idSet.has(row.ownerId))
    if (relatedRisks.length) snaps.push({ collection: 'risks', rows: relatedRisks.map((row) => ({ ...row })) })
    const relatedIssues = live(issues).filter((row) => row.ownerId && idSet.has(row.ownerId))
    if (relatedIssues.length) snaps.push({ collection: 'issues', rows: relatedIssues.map((row) => ({ ...row })) })
    const relatedMeetings = live(meetings).filter(
      (row) => row.attendeeIds.some((id) => idSet.has(id)) || row.actionItems.some((item) => item.ownerId && idSet.has(item.ownerId)),
    )
    if (relatedMeetings.length) snaps.push({ collection: 'meetings', rows: relatedMeetings.map((row) => ({ ...row })) })

    for (const id of ids) await deletePersonCascade(kind, id)
    return {
      label: `删除 ${ids.length} 条${copy.profileLabel}`,
      undo: async () => {
        for (const snap of snaps) {
          await bulkRestoreRecords(snap.collection, snap.rows as never[])
        }
      },
      redo: async () => {
        for (const id of ids) await deletePersonCascade(kind, id)
      },
    }
  }

  const columns: SpreadsheetColumn<PersonProfile>[] = [
    { id: 'name', header: '姓名', width: 130, required: true },
    { id: 'organization', header: '单位 / 部门', width: 180 },
    { id: 'title', header: '岗位', width: 130 },
    { id: 'phone', header: '电话', width: 140 },
    { id: 'email', header: '邮箱', width: 180 },
    { id: 'note', header: '备注', width: 200, type: 'textarea', defaultHidden: true },
    {
      id: 'refs',
      header: '项目引用',
      width: 96,
      readOnly: true,
      align: 'center',
      getValue: (row) => referenceCount(row.id),
      render: (value) => <span className="text-xs text-slate-500">{Number(value ?? 0)} 处</span>,
    },
    {
      id: 'updatedAt',
      header: '更新时间',
      width: 110,
      readOnly: true,
      getValue: (row) => row.updatedAt,
      format: (value) => fmtDateTime(value as number | string | null | undefined),
      render: (value) => (
        <span className="text-xs text-slate-400">{fmtDateTime(value as number | string | null | undefined)}</span>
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
      <PageHeader
        title={copy.title}
        description={copy.description}
        actions={
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            {copy.addLabel}
          </Button>
        }
      />

      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-xs text-slate-400">共 {people.length} 人</span>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="搜索姓名、单位、电话…"
          className="w-full sm:w-64"
        />
      </div>

      <SpreadsheetGrid<PersonProfile>
        tableId={`directory:${kind}`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName={copy.title}
        createDefaults={() => ({ name: '', organization: '', title: '', phone: '', email: '', note: '' })}
        normalizeCreate={(draft) => ({ ...draft, name: draft.name.trim() })}
        {...collectionGridProps(collection)}
        onDeleteRows={handleDeleteRows}
        deleteConfirm={{
          title: `批量删除${copy.profileLabel}`,
          description: (count) => `确认删除选中的 ${count} 条${copy.profileLabel}吗？会同步清理所有项目中的团队成员/相关方、负责人及会议引用，删除后可在表格内按 Ctrl+Z 撤销。`,
        }}
        emptyText={copy.emptyText}
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`编辑${copy.profileLabel}`}
        size="md"
        footer={
          <>
            <Button onClick={() => setEditing(null)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存修改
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
              <Input value={form.organization} onChange={(event) => setForm({ ...form, organization: event.target.value })} />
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
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`删除${copy.profileLabel}`}
        description={
          deleting && referenceCount(deleting.id) > 0 ? (
            <span>
              {copy.profileLabel}「{deleting.name}」被 {referenceCount(deleting.id)} 个项目条目引用。删除后将同时清理所有项目中的团队成员 /
              相关方、负责人及会议引用，是否继续？
            </span>
          ) : (
            <span>
              确定删除{copy.profileLabel}「{deleting?.name}」吗？
            </span>
          )
        }
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) {
            await deletePersonCascade(kind, deleting.id)
            toast.success(`${copy.profileLabel}已删除，相关项目引用已同步移除`)
          }
          setDeleting(null)
        }}
      />
    </div>
  )
}
