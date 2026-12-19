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
import { ISSUE_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { Issue, IssueStatus } from '@/types/models'

export default function IssuesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const issues = useLiveRecords('issues', projectId)
  const people = usePersonDirectory()
  const personMap = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'issues', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | IssueStatus>('all')
  const [editing, setEditing] = useState<Issue | null>(null)
  const [form, setForm] = useState({
    description: '',
    ownerId: null as string | null,
    dueDate: '',
    solution: '',
    status: 'open' as IssueStatus,
  })
  const [deleting, setDeleting] = useState<Issue | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return issues.filter((issue) => {
      if (statusFilter !== 'all' && issue.status !== statusFilter) return false
      if (!keyword) return true
      return (
        `${issue.description} ${issue.solution}`.toLowerCase().includes(keyword) ||
        cf.matchesSearch(issue, keyword)
      )
    })
  }, [issues, search, statusFilter, cf])

  const openEdit = (issue: Issue) => {
    setEditing(issue)
    cfForm.start(issue)
    setForm({
      description: issue.description,
      ownerId: issue.ownerId,
      dueDate: issue.dueDate,
      solution: issue.solution,
      status: issue.status,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.description.trim()) {
      toast.error('请填写问题描述')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    try {
      await updateRecord('issues', editing.id, {
        ...form,
        description: form.description.trim(),
        customValues: cfForm.build(editing),
      })
      toast.success('问题已更新')
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: SpreadsheetColumn<Issue>[] = [
    {
      id: 'description',
      header: '问题描述',
      width: 280,
      required: true,
      type: 'textarea',
      render: (value) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
      ),
    },
    {
      id: 'ownerId',
      header: '责任人',
      width: 130,
      type: 'person',
      getValue: (row) => row.ownerId ?? '',
      applyPatch: (value) => ({ ownerId: value ? String(value) : null }),
      format: (value) => (value ? (personMap.get(String(value))?.name ?? '') : ''),
      parse: (text) => {
        const trimmed = text.trim()
        if (!trimmed) return ''
        const found = people.find(
          (person) => person.id === trimmed || person.name === trimmed || `${person.name}（${person.organization}）` === trimmed,
        )
        if (!found) throw new Error(`未在资源中心 / 客户中心找到「${trimmed}」`)
        return found.id
      },
      editor: (ctx) => <PersonCellEditor ctx={ctx} source="both" allowCreate />,
      render: (value) => (value ? (personMap.get(String(value))?.name ?? '—') : ''),
    },
    { id: 'dueDate', header: '截止时间', width: 130, type: 'date' },
    { id: 'solution', header: '解决方案', width: 240, type: 'textarea' },
    {
      id: 'status',
      header: '状态',
      width: 100,
      type: 'select',
      options: ISSUE_STATUS_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(ISSUE_STATUS_OPTIONS, value as IssueStatus)}>
          {optionLabel(ISSUE_STATUS_OPTIONS, value as string)}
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">问题管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            跟踪已经发生的问题、责任人与闭环进展；待处理 / 处理中的问题会自动进入工作台
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索问题…" className="w-44" />
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'all' | IssueStatus)}
            className="w-24"
          >
            <option value="all">全部状态</option>
            {ISSUE_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            记录问题
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<Issue>
        tableId={`project:${projectId}:issues`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="问题管理"
        createDefaults={() => ({
          description: '',
          ownerId: null,
          dueDate: '',
          solution: '',
          status: 'open',
        })}
        normalizeCreate={(draft) => ({
          description: draft.description.trim(),
          ownerId: draft.ownerId || null,
          dueDate: draft.dueDate,
          solution: draft.solution,
          status: draft.status,
          projectId,
        })}
        {...collectionGridProps('issues')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('issues', rows)}
        deleteConfirm={{
          title: '批量删除问题',
          description: (count) => `确认删除选中的 ${count} 条问题记录吗？删除后可在表格内按 Ctrl+Z 撤销。`,
        }}
        emptyText="还没有问题记录，点击下方“新增一行”开始记录"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑问题"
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
          <Field label="问题描述" required>
            <Textarea
              autoFocus
              rows={2}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="责任人">
              <PersonSelect
                value={form.ownerId}
                onChange={(ownerId) => setForm({ ...form, ownerId })}
                source="both"
                allowCreate
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="截止时间">
                <Input
                  type="date"
                  value={form.dueDate}
                  onChange={(event) => setForm({ ...form, dueDate: event.target.value })}
                />
              </Field>
              <Field label="状态">
                <Select
                  value={form.status}
                  onChange={(event) => setForm({ ...form, status: event.target.value as IssueStatus })}
                >
                  {ISSUE_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
          <Field label="解决方案">
            <Textarea
              rows={3}
              value={form.solution}
              onChange={(event) => setForm({ ...form, solution: event.target.value })}
            />
          </Field>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除问题"
        description="确定删除这条问题记录吗？"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('issues', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
