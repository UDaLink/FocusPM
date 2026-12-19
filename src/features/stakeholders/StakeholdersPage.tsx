import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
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
import { useLiveRecords } from '@/db/hooks'
import { deleteRecord, updateRecord } from '@/db/repo'
import { STAKEHOLDER_TYPE_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { Stakeholder, StakeholderType } from '@/types/models'

export default function StakeholdersPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const stakeholders = useLiveRecords('stakeholders', projectId)
  const customers = useLiveRecords('customers')
  const personMap = useMemo(() => new Map(customers.map((person) => [person.id, person])), [customers])
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'stakeholders', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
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
      return (
        `${person?.name ?? ''} ${person?.organization ?? ''} ${item.matters} ${item.notes}`
          .toLowerCase()
          .includes(keyword) || cf.matchesSearch(item, keyword)
      )
    })
  }, [stakeholders, personMap, search, cf])

  const openEdit = (item: Stakeholder) => {
    setEditing(item)
    cfForm.start(item)
    setForm({ personId: item.personId, identity: item.identity, matters: item.matters, notes: item.notes })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.personId) {
      toast.error('请选择或新建客户档案')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    await updateRecord('stakeholders', editing.id, {
      ...form,
      personId: form.personId,
      customValues: cfForm.build(editing),
    })
    toast.success('相关方已更新')
    setEditing(null)
  }

  const columns: SpreadsheetColumn<Stakeholder>[] = [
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
        const found = customers.find(
          (person) => person.id === trimmed || person.name === trimmed || `${person.name}（${person.organization}）` === trimmed,
        )
        if (!found) throw new Error(trimmed ? `客户中心未找到「${trimmed}」` : '请选择客户档案')
        return found.id
      },
      editor: (ctx) => <PersonCellEditor ctx={ctx} source="customer" allowCreate />,
      render: (value) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">
          {personMap.get(String(value))?.name ?? '（客户档案已删除）'}
        </span>
      ),
    },
    {
      id: 'company',
      header: '单位 / 岗位',
      width: 190,
      readOnly: true,
      getValue: (row) => {
        const person = personMap.get(row.personId)
        return person ? `${person.organization || '—'}${person.title ? ` · ${person.title}` : ''}` : '—'
      },
    },
    {
      id: 'identity',
      header: '身份',
      width: 100,
      type: 'select',
      options: STAKEHOLDER_TYPE_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(STAKEHOLDER_TYPE_OPTIONS, value as StakeholderType)}>
          {optionLabel(STAKEHOLDER_TYPE_OPTIONS, value as string)}
        </Badge>
      ),
    },
    { id: 'matters', header: '对接事项', width: 240, type: 'textarea' },
    { id: 'notes', header: '核心诉求 / 沟通注意事项', width: 280, type: 'textarea' },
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">相关方管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">记录客户及外部干系人的对接事项、诉求与沟通注意事项</p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索相关方…" className="w-48" />
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            添加相关方
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<Stakeholder>
        tableId={`project:${projectId}:stakeholders`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="相关方管理"
        createDefaults={() => ({ personId: '', identity: 'client', matters: '', notes: '' })}
        normalizeCreate={(draft) => ({
          personId: draft.personId,
          identity: draft.identity,
          matters: draft.matters,
          notes: draft.notes,
          projectId,
        })}
        {...collectionGridProps('stakeholders')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('stakeholders', rows)}
        deleteConfirm={{
          title: '批量移除相关方',
          description: (count) => `确认从本项目移除选中的 ${count} 条相关方吗？不会删除客户中心档案，移除后可在表格内按 Ctrl+Z 撤销。`,
          confirmText: '移除',
        }}
        emptyText="还没有相关方，点击下方“新增一行”添加"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑相关方"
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
              onChange={(event) => setForm({ ...form, identity: event.target.value as StakeholderType })}
            >
              {STAKEHOLDER_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="对接事项">
            <Textarea rows={2} value={form.matters} onChange={(event) => setForm({ ...form, matters: event.target.value })} />
          </Field>
          <Field label="核心诉求 / 沟通注意事项">
            <Textarea rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
          </Field>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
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
