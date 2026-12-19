import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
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
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import { PersonMultiCellEditor } from '@/components/grid/editors'
import type { SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords, usePersonDirectory } from '@/db/hooks'
import { deleteRecord, updateRecord } from '@/db/repo'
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
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'meetings', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Meeting | null>(null)
  const [form, setForm] = useState<MeetingForm>(EMPTY)
  const [templateId, setTemplateId] = useState('')
  const [deleting, setDeleting] = useState<Meeting | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const rows = !keyword
      ? meetings
      : meetings.filter(
          (meeting) =>
            `${meeting.title} ${meeting.minutes}`.toLowerCase().includes(keyword) ||
            cf.matchesSearch(meeting, keyword),
        )
    return [...rows].sort((a, b) => (b.date || '').localeCompare(a.date || ''))
  }, [meetings, search, cf])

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

  const openEdit = (meeting: Meeting) => {
    setEditing(meeting)
    cfForm.start(meeting)
    setForm({
      title: meeting.title,
      date: meeting.date,
      attendeeIds: [...meeting.attendeeIds],
      minutes: meeting.minutes,
      actionItems: meeting.actionItems.map((item) => ({ ...item })),
    })
    setTemplateId('')
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.title.trim()) {
      toast.error('请填写会议主题')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    try {
      const payload = {
        ...form,
        title: form.title.trim(),
        actionItems: form.actionItems.filter((item) => item.content.trim()),
        customValues: cfForm.build(editing),
      }
      await updateRecord('meetings', editing.id, payload)
      toast.success('会议已更新')
      setEditing(null)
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

  const columns: SpreadsheetColumn<Meeting>[] = [
    {
      id: 'title',
      header: '会议主题',
      width: 220,
      required: true,
      render: (value) => (
        <span className="truncate font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
      ),
    },
    {
      id: 'date',
      header: '会议时间',
      width: 180,
      type: 'datetime',
      getValue: (row) => row.date,
      applyPatch: (value) => ({ date: String(value ?? '') }),
      format: (value) => fmtDateTime(String(value ?? '')),
    },
    {
      id: 'attendeeIds',
      header: '参会人',
      width: 220,
      type: 'personMulti',
      getValue: (row) => row.attendeeIds,
      applyPatch: (value) => ({ attendeeIds: Array.isArray(value) ? value : [] }),
      format: (value) =>
        Array.isArray(value) ? value.map((id) => personMap.get(String(id))?.name ?? '?').join('、') : '',
      parse: (text) => {
        const parts = text.split(/[,，、;；\n]/).map((part) => part.trim()).filter(Boolean)
        return parts.map((name) => {
          const found = people.find((person) => person.id === name || person.name === name)
          if (!found) throw new Error(`未找到参会人「${name}」`)
          return found.id
        })
      },
      editor: (ctx) => (
        <PersonMultiCellEditor ctx={ctx} source="both" people={people.map((person) => ({ id: person.id, name: person.name }))} />
      ),
      render: (value) => {
        const list = Array.isArray(value) ? (value as string[]) : []
        return (
          <div className="flex min-w-0 flex-wrap gap-1 overflow-hidden">
            {list.length === 0 ? null : list.map((id) => (
              <span key={id} className="max-w-full truncate rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                {personMap.get(id)?.name ?? '未知人员'}
              </span>
            ))}
          </div>
        )
      },
    },
    {
      id: 'minutes',
      header: '会议纪要',
      width: 340,
      type: 'textarea',
      defaultHidden: true,
    },
    {
      id: 'todos',
      header: '待办事项',
      width: 160,
      readOnly: true,
      getValue: (row) => row.actionItems.length,
      sortable: false,
      render: (_value, row) => {
        const total = row.actionItems?.length ?? 0
        const pending = (row.actionItems ?? []).filter((item) => item.status !== 'done').length
        if (total === 0) return null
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
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">会议管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            只记录「会议主题、会议纪要、待办事项、跟进状态」；未完成的待办会自动进入工作台
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="搜索会议…" className="w-48" />
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            记录会议
          </Button>
        </div>
      </div>

      <SpreadsheetGrid<Meeting>
        tableId={`project:${projectId}:meetings`}
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="会议纪要"
        createDefaults={() => ({
          title: '',
          date: defaultMeetingDate(),
          attendeeIds: [],
          minutes: '',
          actionItems: [],
        })}
        normalizeCreate={(draft) => ({
          title: draft.title.trim(),
          date: draft.date || defaultMeetingDate(),
          attendeeIds: draft.attendeeIds ?? [],
          minutes: draft.minutes ?? '',
          actionItems: draft.actionItems ?? [],
          projectId,
        })}
        {...collectionGridProps('meetings')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('meetings', rows)}
        deleteConfirm={{
          title: '批量删除会议记录',
          description: (count) => `确认删除选中的 ${count} 条会议记录吗？其中的待办事项也会从工作台移除，删除后可撤销。`,
        }}
        emptyText="还没有会议记录，点击下方“新增一行”记录会议"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑会议"
        size="lg"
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
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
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
