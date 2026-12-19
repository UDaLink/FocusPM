import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CalendarClock, Pencil, Plus, Trash2, X } from 'lucide-react'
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
import { ACTION_STATUS_OPTIONS } from '@/lib/constants'
import { PERSON_SOURCE_SHORT_LABELS } from '@/lib/personRefs'
import { fmtDateTime, uid } from '@/lib/utils'
import type { ActionStatus, Meeting, MeetingActionItem } from '@/types/models'

interface MeetingForm {
  title: string
  date: string
  attendeeIds: string[]
  minutes: string
  actionItems: MeetingActionItem[]
}

const EMPTY: MeetingForm = {
  title: '',
  date: '',
  attendeeIds: [],
  minutes: '',
  actionItems: [],
}

function defaultMeetingDate(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`
}

export default function MeetingsPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const meetings = useLiveRecords('meetings', projectId)
  const people = usePersonDirectory()
  const templates = useLiveRecords('templates')
  const meetingTemplates = templates.filter((template) => template.category === 'meeting')
  const personMap = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])

  const addAttendee = (personId: string | null) => {
    if (!personId) return
    if (form.attendeeIds.includes(personId)) {
      toast.info('该参会人已在列表中')
      return
    }
    setForm((prev) => ({ ...prev, attendeeIds: [...prev.attendeeIds, personId] }))
  }

  const removeAttendee = (personId: string) => {
    setForm((prev) => ({ ...prev, attendeeIds: prev.attendeeIds.filter((id) => id !== personId) }))
  }

  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Meeting | null>(null)
  const [form, setForm] = useState<MeetingForm>(EMPTY)
  const [templateId, setTemplateId] = useState('')
  const [deleting, setDeleting] = useState<Meeting | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const rows = !keyword
      ? meetings
      : meetings.filter((meeting) =>
          `${meeting.title} ${meeting.minutes}`.toLowerCase().includes(keyword),
        )
    return [...rows].sort((a, b) => (b.date || '').localeCompare(a.date || ''))
  }, [meetings, search])

  const openCreate = () => {
    setEditing(null)
    setForm({ ...EMPTY, date: defaultMeetingDate() })
    setTemplateId('')
    setModalOpen(true)
  }

  const openEdit = (meeting: Meeting) => {
    setEditing(meeting)
    setForm({
      title: meeting.title,
      date: meeting.date,
      attendeeIds: [...meeting.attendeeIds],
      minutes: meeting.minutes,
      actionItems: meeting.actionItems.map((item) => ({ ...item })),
    })
    setTemplateId('')
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.title.trim()) {
      toast.error('请填写会议主题')
      return
    }
    try {
      const payload = {
        ...form,
        title: form.title.trim(),
        actionItems: form.actionItems.filter((item) => item.content.trim()),
      }
      if (editing) {
        await updateRecord('meetings', editing.id, payload)
        toast.success('会议已更新')
      } else {
        await createRecord('meetings', { ...payload, projectId })
        toast.success('会议纪要已保存')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const applyTemplate = (id: string) => {
    setTemplateId(id)
    const template = meetingTemplates.find((item) => item.id === id)
    if (!template) return
    setForm((prev) => ({
      ...prev,
      minutes: prev.minutes.trim() ? `${prev.minutes}\n\n${template.content}` : template.content,
    }))
  }

  const updateAction = (index: number, patch: Partial<MeetingActionItem>) => {
    setForm((prev) => ({
      ...prev,
      actionItems: prev.actionItems.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }))
  }

  const columns: Column<Meeting>[] = [
    {
      key: 'title',
      header: '会议主题',
      width: 'minmax(160px,1.4fr)',
      sortValue: (row) => row.title,
      render: (row) => (
        <span className="font-medium text-slate-800 dark:text-slate-100">{row.title}</span>
      ),
    },
    {
      key: 'date',
      header: '会议时间',
      width: 150,
      sortValue: (row) => row.date,
      render: (row) => fmtDateTime(row.date),
    },
    {
      key: 'attendees',
      header: '参会人',
      width: 150,
      render: (row) => (
        <span className="truncate">
          {row.attendeeIds.length
            ? row.attendeeIds.map((id) => personMap.get(id)?.name ?? '?').join('、')
            : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '待办事项',
      width: 150,
      render: (row) => {
        const total = row.actionItems.length
        const pending = row.actionItems.filter((item) => item.status !== 'done').length
        if (total === 0) return <span className="text-slate-400">—</span>
        return (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-500">
              {total} 项{pending > 0 ? `，${pending} 项未完成` : '，全部完成'}
            </span>
            {pending > 0 && <Badge tone="amber">{pending}</Badge>}
          </div>
        )
      },
    },
    {
      key: 'rowActions',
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">会议管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            只记录「会议主题、会议纪要、待办事项、跟进状态」；未完成的待办会自动进入工作台
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索会议…"
            className="w-48"
          />
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            记录会议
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
            icon={<CalendarClock className="h-5 w-5" />}
            title={meetings.length === 0 ? '还没有会议记录' : '没有匹配的会议'}
            description="开完会花两分钟记下纪要和待办事项，结论不丢失。"
            action={
              meetings.length === 0 ? (
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" />
                  记录会议
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑会议' : '记录会议'}
        size="lg"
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="会议主题" required className="sm:col-span-2">
              <Input
                autoFocus
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                placeholder="例如：需求评审会 / 周例会"
              />
            </Field>
            <Field label="会议时间">
              <Input
                type="datetime-local"
                value={form.date}
                onChange={(event) => setForm({ ...form, date: event.target.value })}
              />
            </Field>
          </div>

          <Field label="参会人（可选）">
            <div className="space-y-2">
              <PersonSelect
                value={null}
                onChange={addAttendee}
                source="both"
                allowCreate
                placeholder="搜索资源中心 / 客户中心并添加参会人"
              />
              {form.attendeeIds.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 rounded-md border border-slate-200 p-2 dark:border-slate-700">
                  {form.attendeeIds.map((id) => {
                    const person = personMap.get(id)
                    if (!person) return null
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <span>{person.name}</span>
                        <span className="text-[10px] text-slate-400">
                          {PERSON_SOURCE_SHORT_LABELS[person.source]}
                        </span>
                        <button
                          type="button"
                          title="移除参会人"
                          aria-label={`移除参会人 ${person.name}`}
                          onClick={() => removeAttendee(id)}
                          className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  未选择参会人；可搜索资源中心 / 客户中心，或直接新建档案。
                </p>
              )}
            </div>
          </Field>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                会议纪要
              </span>
              {meetingTemplates.length > 0 && (
                <Select
                  value={templateId}
                  onChange={(event) => applyTemplate(event.target.value)}
                  className="h-7 w-44 text-xs"
                  title="套用会议纪要模板"
                >
                  <option value="">套用模板…</option>
                  {meetingTemplates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>
            <Textarea
              rows={6}
              value={form.minutes}
              onChange={(event) => setForm({ ...form, minutes: event.target.value })}
              placeholder="会议讨论要点、结论、决策事项（支持 Markdown）"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                待办事项（{form.actionItems.length}）
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    actionItems: [
                      ...prev.actionItems,
                      {
                        id: uid(),
                        content: '',
                        ownerId: null,
                        dueDate: '',
                        status: 'todo',
                        note: '',
                      },
                    ],
                  }))
                }
              >
                <Plus className="h-3.5 w-3.5" />
                添加待办
              </Button>
            </div>
            {form.actionItems.length === 0 ? (
              <p className="rounded-md border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-400 dark:border-slate-700">
                暂无待办事项，点击「添加待办」记录会议决定要跟进的事项
              </p>
            ) : (
              <div className="space-y-2">
                {form.actionItems.map((item, index) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-700 dark:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        value={item.content}
                        onChange={(event) => updateAction(index, { content: event.target.value })}
                        placeholder="待办内容"
                        className="h-7 flex-1 text-xs"
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="移除待办"
                        aria-label="移除待办"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            actionItems: prev.actionItems.filter((_, i) => i !== index),
                          }))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <PersonSelect
                        value={item.ownerId}
                        onChange={(ownerId) => updateAction(index, { ownerId })}
                        source="both"
                        allowCreate
                        placeholder="负责人"
                        className="min-w-0"
                      />
                      <Input
                        type="date"
                        value={item.dueDate}
                        onChange={(event) => updateAction(index, { dueDate: event.target.value })}
                        className="h-7 text-xs"
                        title="截止日期"
                      />
                      <Select
                        value={item.status}
                        onChange={(event) =>
                          updateAction(index, { status: event.target.value as ActionStatus })
                        }
                        className="h-7 text-xs"
                        title="跟进状态"
                      >
                        {ACTION_STATUS_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </Select>
                      <Input
                        value={item.note}
                        onChange={(event) => updateAction(index, { note: event.target.value })}
                        placeholder="跟进备注"
                        className="h-7 text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除会议"
        description="确定删除这条会议记录吗？其中的待办事项也会从工作台移除。"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('meetings', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
