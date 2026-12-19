import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CircleAlert, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { ISSUE_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import { fmtDate } from '@/lib/utils'
import type { Issue, IssueStatus } from '@/types/models'

const EMPTY = {
  description: '',
  ownerId: null as string | null,
  dueDate: '',
  solution: '',
  status: 'open' as IssueStatus,
}

export default function IssuesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const issues = useLiveRecords('issues', projectId)
  const people = usePersonDirectory()
  const personMap = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | IssueStatus>('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Issue | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [deleting, setDeleting] = useState<Issue | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return issues.filter((issue) => {
      if (statusFilter !== 'all' && issue.status !== statusFilter) return false
      if (!keyword) return true
      return `${issue.description} ${issue.solution}`.toLowerCase().includes(keyword)
    })
  }, [issues, search, statusFilter])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY)
    setModalOpen(true)
  }

  const openEdit = (issue: Issue) => {
    setEditing(issue)
    setForm({
      description: issue.description,
      ownerId: issue.ownerId,
      dueDate: issue.dueDate,
      solution: issue.solution,
      status: issue.status,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.description.trim()) {
      toast.error('请填写问题描述')
      return
    }
    try {
      if (editing) {
        await updateRecord('issues', editing.id, form)
        toast.success('问题已更新')
      } else {
        await createRecord('issues', { ...form, projectId })
        toast.success('问题已记录')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: Column<Issue>[] = [
    {
      key: 'description',
      header: '问题描述',
      width: 'minmax(200px,1.6fr)',
      sortValue: (row) => row.description,
      render: (row) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">{row.description}</span>
      ),
    },
    {
      key: 'owner',
      header: '责任人',
      width: 100,
      render: (row) => (row.ownerId ? (personMap.get(row.ownerId)?.name ?? '—') : '—'),
    },
    {
      key: 'dueDate',
      header: '截止时间',
      width: 106,
      sortValue: (row) => row.dueDate,
      render: (row) => fmtDate(row.dueDate),
    },
    {
      key: 'solution',
      header: '解决方案',
      width: 'minmax(160px,1.2fr)',
      render: (row) => <span className="truncate">{row.solution || '—'}</span>,
    },
    {
      key: 'status',
      header: '状态',
      width: 90,
      sortValue: (row) => row.status,
      render: (row) => (
        <Badge tone={optionTone(ISSUE_STATUS_OPTIONS, row.status)}>
          {optionLabel(ISSUE_STATUS_OPTIONS, row.status)}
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">问题管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            跟踪已经发生的问题、责任人与闭环进展；待处理 / 处理中的问题会自动进入工作台
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索问题…"
            className="w-44"
          />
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
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            记录问题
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
            icon={<CircleAlert className="h-5 w-5" />}
            title={issues.length === 0 ? '还没有问题记录' : '没有匹配的问题'}
            description="记录突发问题与整改项，避免东一个西一个记不住。"
            action={
              issues.length === 0 ? (
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" />
                  记录问题
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑问题' : '记录问题'}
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
          <Field label="问题描述" required>
            <Textarea
              autoFocus
              rows={2}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="发生了什么问题、影响范围是什么"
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
                  onChange={(event) =>
                    setForm({ ...form, status: event.target.value as IssueStatus })
                  }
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
              placeholder="解决思路、已采取的动作、闭环结论"
            />
          </Field>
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
