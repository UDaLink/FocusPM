import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog, Field, Input, Modal, SearchInput, Textarea } from '@/components/ui'
import { PersonSelect } from '@/components/PersonSelect'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps, deleteRowsWithUndo } from '@/components/grid/collection'
import { PersonCellEditor } from '@/components/grid/editors'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords } from '@/db/hooks'
import { deleteRecord, updateRecord } from '@/db/repo'
import type { TeamMember } from '@/types/models'

export default function TeamPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const members = useLiveRecords('teamMembers', projectId)
  const resources = useLiveRecords('resources')
  const personMap = useMemo(() => new Map(resources.map((person) => [person.id, person])), [resources])
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'team', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<TeamMember | null>(null)
  const [form, setForm] = useState({ personId: null as string | null, role: '', duty: '', note: '' })
  const [deleting, setDeleting] = useState<TeamMember | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!keyword) return members
    return members.filter((member) => {
      const person = personMap.get(member.personId)
      return (
        `${person?.name ?? ''} ${person?.organization ?? ''} ${member.role} ${member.duty} ${member.note}`
          .toLowerCase()
          .includes(keyword) || cf.matchesSearch(member, keyword)
      )
    })
  }, [members, personMap, search, cf])

  const openEdit = (member: TeamMember) => {
    setEditing(member)
    cfForm.start(member)
    setForm({ personId: member.personId, role: member.role, duty: member.duty, note: member.note })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.personId) {
      toast.error('请选择或新建资源档案')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    await updateRecord('teamMembers', editing.id, {
      ...form,
      personId: form.personId,
      customValues: cfForm.build(editing),
    })
    toast.success('团队成员已更新')
    setEditing(null)
  }

  const columns: SpreadsheetColumn<TeamMember>[] = [
    {
      id: 'personId',
      header: '姓名',
      width: 140,
      required: true,
      type: 'person',
      getValue: (row) => row.personId,
      applyPatch: (value) => ({ personId: String(value ?? '') }),
      format: (value) => personMap.get(String(value))?.name ?? '',
      parse: (text) => {
        const trimmed = text.trim()
        const found = resources.find(
          (person) => person.id === trimmed || person.name === trimmed || `${person.name}（${person.organization}）` === trimmed,
        )
        if (!found) throw new Error(trimmed ? `资源中心未找到「${trimmed}」` : '请选择资源档案')
        return found.id
      },
      editor: (ctx) => <PersonCellEditor ctx={ctx} source="resource" allowCreate />,
      render: (value) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">
          {personMap.get(String(value))?.name ?? '（资源档案已删除）'}
        </span>
      ),
    },
    {
      id: 'organization',
      header: '单位 / 岗位',
      width: 190,
      readOnly: true,
      getValue: (row) => {
        const person = personMap.get(row.personId)
        return person ? `${person.organization || '—'}${person.title ? ` · ${person.title}` : ''}` : '—'
      },
    },
    { id: 'role', header: '角色', width: 140 },
    { id: 'duty', header: '分工', width: 240, type: 'textarea' },
    { id: 'note', header: '备注', width: 220, type: 'textarea' },
    {
      id: 'phone',
      header: '联系方式',
      width: 140,
      readOnly: true,
      getValue: (row) => personMap.get(row.personId)?.phone || '—',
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
          <Button variant="ghost" size="icon-sm" title="移除" aria-label="移除" onClick={() => setDeleting(row)}>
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
            记录本项目的实施团队成员（档案来自资源中心，可在此直接选择或新建）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索成员…" className="w-48" />
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            添加成员
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<TeamMember>
        tableId={`project:${projectId}:team`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="团队管理"
        createDefaults={() => ({ personId: '', role: '', duty: '', note: '' })}
        normalizeCreate={(draft) => ({
          personId: draft.personId,
          role: draft.role,
          duty: draft.duty,
          note: draft.note,
          projectId,
        })}
        {...collectionGridProps('teamMembers')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('teamMembers', rows)}
        deleteConfirm={{
          title: '批量移除团队成员',
          description: (count) => `确认从本项目移除选中的 ${count} 名成员吗？不会删除资源中心档案，移除后可在表格内按 Ctrl+Z 撤销。`,
          confirmText: '移除',
        }}
        emptyText="还没有团队成员，点击下方“新增一行”添加成员"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑团队成员"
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
              <Input value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })} />
            </Field>
            <Field label="分工">
              <Input value={form.duty} onChange={(event) => setForm({ ...form, duty: event.target.value })} />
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
