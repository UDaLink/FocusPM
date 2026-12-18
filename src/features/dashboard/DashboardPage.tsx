import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { format } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { toast } from 'sonner'
import {
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock,
  FolderKanban,
  ListTodo,
  Pin,
  Plus,
  Trash2,
} from 'lucide-react'
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, SegmentedControl, Select } from '@/components/ui'
import { useAllSyncedData, useLiveRecords, useProjects } from '@/db/hooks'
import {
  buildAutoTodos,
  buildScheduleEvents,
  getWeekDates,
  parseISODate,
  type AutoTodo,
  type ScheduleEvent,
} from '@/db/aggregate'
import { addManualTodo, createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { db } from '@/db/db'
import { PRIORITY_OPTIONS, PROJECT_STATUS_OPTIONS, computeProjectProgress, optionLabel, optionTone } from '@/lib/constants'
import { cn, diffDays, fmtDate, todayISO } from '@/lib/utils'
import type { Priority } from '@/types/models'

const EVENT_TONE: Record<ScheduleEvent['kind'], string> = {
  manual: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200',
  meeting: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300',
  task_start: 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300',
  task_end: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300',
  milestone: 'border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-900 dark:bg-cyan-950/50 dark:text-cyan-300',
  deliverable: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300',
}

export default function DashboardPage() {
  const navigate = useNavigate()
  const today = todayISO()
  const all = useAllSyncedData()
  const projects = useProjects()
  const manualTodos = useLiveRecords('personalTodos')

  const [todoInput, setTodoInput] = useState('')
  const [todoDate, setTodoDate] = useState('')
  const [todoPriority, setTodoPriority] = useState<Priority>('medium')
  const [scheduleView, setScheduleView] = useState<'day' | 'week'>('week')
  const [anchorDate, setAnchorDate] = useState(today)
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [eventForm, setEventForm] = useState({ title: '', date: today, startTime: '', endTime: '' })

  const autoTodos = useMemo(() => {
    if (!all) return []
    return buildAutoTodos({ today, ...all })
  }, [all, today])

  const events = useMemo(() => {
    if (!all) return []
    return buildScheduleEvents(all)
  }, [all])

  const eventsByDate = useMemo(() => {
    const map = new Map<string, ScheduleEvent[]>()
    for (const event of events) {
      const list = map.get(event.date) ?? []
      list.push(event)
      map.set(event.date, list)
    }
    return map
  }, [events])

  const weekDates = useMemo(() => getWeekDates(anchorDate), [anchorDate])
  const activeManualTodos = manualTodos.filter((todo) => !todo.done)
  const completedManualTodos = manualTodos.filter((todo) => todo.done)

  const scheduleItemsByProject = useMemo(() => {
    const map = new Map<string, number[]>()
    for (const item of all?.scheduleItems ?? []) {
      if (item.planType === 'milestone') continue
      const list = map.get(item.projectId) ?? []
      list.push(item.progress)
      map.set(item.projectId, list)
    }
    return map
  }, [all])

  const handleAddTodo = async () => {
    if (!todoInput.trim()) return
    await addManualTodo(todoInput, todoDate, todoPriority)
    setTodoInput('')
    setTodoDate('')
    setTodoPriority('medium')
  }

  const completeAutoTodo = async (todo: AutoTodo) => {
    try {
      if (todo.kind === 'meeting' && todo.subId) {
        const meeting = await db.meetings.get(todo.sourceId)
        if (!meeting) return
        await updateRecord('meetings', meeting.id, {
          actionItems: meeting.actionItems.map((item) =>
            item.id === todo.subId ? { ...item, status: 'done' as const } : item,
          ),
        })
      } else if (todo.kind === 'issue') {
        await updateRecord('issues', todo.sourceId, { status: 'resolved' })
      } else if (todo.kind === 'risk') {
        await updateRecord('risks', todo.sourceId, { status: 'closed' })
      } else if (todo.kind === 'deliverable') {
        await updateRecord('deliverables', todo.sourceId, { status: 'accepted', actualDate: today })
      } else if (todo.kind === 'task') {
        await updateRecord('scheduleItems', todo.sourceId, { status: 'done', progress: 100 })
      }
      toast.success('已完成，并同步回源记录')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败')
    }
  }

  const handleAddEvent = async () => {
    if (!eventForm.title.trim() || !eventForm.date) return
    await createRecord('manualEvents', {
      title: eventForm.title.trim(),
      date: eventForm.date,
      startTime: eventForm.startTime,
      endTime: eventForm.endTime,
      note: '',
    })
    setEventModalOpen(false)
    setEventForm({ title: '', date: today, startTime: '', endTime: '' })
    toast.success('已添加日程')
  }

  const activeProjects = projects.filter((p) => p.status === 'active')
  const weekEventCount = events.filter((event) => event.date >= weekDates[0] && event.date <= weekDates[6]).length
  const dateLabel = format(parseISODate(today) ?? new Date(), 'yyyy年M月d日 EEEE', { locale: zhCN })

  return (
    <div className="space-y-5">
      <PageHeader
        title="个人工作台"
        description={`${dateLabel} · 在管项目 ${activeProjects.length} 个 · 本周日程 ${weekEventCount} 项 · 待跟进 ${autoTodos.length + activeManualTodos.length} 项`}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
        {/* 个人待办 */}
        <Card className="xl:col-span-3">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ListTodo className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">个人待办</h2>
              <span className="text-xs text-slate-400">自动汇总 {autoTodos.length} 项 · 手动 {activeManualTodos.length} 项</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <Input
              value={todoInput}
              onChange={(event) => setTodoInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) void handleAddTodo()
              }}
              placeholder="添加一条手动待办，回车保存…"
              className="min-w-[180px] flex-1"
            />
            <Input
              type="date"
              value={todoDate}
              onChange={(event) => setTodoDate(event.target.value)}
              className="w-[132px]"
              title="截止日期（可选）"
            />
            <Select
              value={todoPriority}
              onChange={(event) => setTodoPriority(event.target.value as Priority)}
              className="w-[74px]"
              title="优先级"
            >
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <Button variant="primary" onClick={() => void handleAddTodo()} disabled={!todoInput.trim()}>
              <Plus className="h-3.5 w-3.5" />
              添加
            </Button>
          </div>

          <div className="max-h-[460px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/70">
            {autoTodos.length === 0 && activeManualTodos.length === 0 && completedManualTodos.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 className="h-5 w-5" />}
                title="暂无待办"
                description="会议待办、未闭环问题、风险、临近交付物与任务会自动汇总到这里，也可以手动添加。"
                className="m-4 border-0"
              />
            ) : (
              <>
                {autoTodos.map((todo) => {
                  const overdue = todo.dueDate && todo.dueDate < today
                  return (
                    <div key={todo.key} className="group flex items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <button
                        type="button"
                        title="标记完成（同步回源记录）"
                        onClick={() => void completeAutoTodo(todo)}
                        className="mt-0.5 cursor-pointer text-slate-300 transition-colors hover:text-emerald-500 dark:text-slate-600"
                      >
                        <Circle className="h-4 w-4" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] text-slate-800 dark:text-slate-100">{todo.title}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                          <Link to={`/projects/${todo.projectId}/overview`} className="text-blue-600 hover:underline dark:text-blue-400">
                            {todo.projectName}
                          </Link>
                          {todo.dueDate && (
                            <span className={cn(overdue && 'font-medium text-red-500')}>
                              {overdue ? `已逾期 ${Math.abs(diffDays(today, todo.dueDate))} 天` : fmtDate(todo.dueDate)}
                            </span>
                          )}
                        </div>
                      </div>
                      <Badge tone={optionTone(PRIORITY_OPTIONS, todo.priority)}>
                        {optionLabel(PRIORITY_OPTIONS, todo.priority)}
                      </Badge>
                    </div>
                  )
                })}

                {activeManualTodos.map((todo) => (
                  <div key={todo.id} className="group flex items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <button
                      type="button"
                      title="标记完成"
                      onClick={() => void updateRecord('personalTodos', todo.id, { done: true })}
                      className="mt-0.5 cursor-pointer text-slate-300 transition-colors hover:text-emerald-500 dark:text-slate-600"
                    >
                      <Circle className="h-4 w-4" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-slate-800 dark:text-slate-100">{todo.title}</p>
                      {todo.dueDate && (
                        <p className={cn('mt-0.5 text-[11px]', todo.dueDate < today ? 'font-medium text-red-500' : 'text-slate-400')}>
                          {fmtDate(todo.dueDate)}
                        </p>
                      )}
                    </div>
                    <Badge tone={optionTone(PRIORITY_OPTIONS, todo.priority)}>
                      {optionLabel(PRIORITY_OPTIONS, todo.priority)}
                    </Badge>
                    <button
                      type="button"
                      title="删除待办"
                      aria-label="删除待办"
                      className="mt-0.5 hidden cursor-pointer rounded p-0.5 text-slate-300 hover:text-red-500 group-hover:block"
                      onClick={() => void deleteRecord('personalTodos', todo.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                {completedManualTodos.length > 0 && (
                  <div className="px-4 py-2.5">
                    <p className="mb-1 text-[11px] font-medium text-slate-400">已完成（{completedManualTodos.length}）</p>
                    {completedManualTodos.map((todo) => (
                      <div key={todo.id} className="group flex items-center gap-2 py-1 text-xs text-slate-400">
                        <button
                          type="button"
                          title="恢复为未完成"
                          onClick={() => void updateRecord('personalTodos', todo.id, { done: false })}
                          className="cursor-pointer text-emerald-500"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                        </button>
                        <span className="flex-1 line-through">{todo.title}</span>
                        <button
                          type="button"
                          title="删除待办"
                          aria-label="删除待办"
                          className="hidden cursor-pointer rounded p-0.5 text-slate-300 hover:text-red-500 group-hover:block"
                          onClick={() => void deleteRecord('personalTodos', todo.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </Card>

        {/* 日程安排 */}
        <Card className="xl:col-span-2">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">日程安排</h2>
            </div>
            <div className="flex items-center gap-1.5">
              <SegmentedControl
                value={scheduleView}
                onChange={setScheduleView}
                options={[
                  { value: 'day', label: '日' },
                  { value: 'week', label: '周' },
                ]}
              />
              <Button size="sm" variant="secondary" onClick={() => setEventModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                日程
              </Button>
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="mb-3 flex items-center justify-between gap-2">
              <input
                type="date"
                value={anchorDate}
                onChange={(event) => setAnchorDate(event.target.value || today)}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              {scheduleView === 'week' && (
                <span className="text-[11px] text-slate-400">
                  {weekDates[0].slice(5)} ~ {weekDates[6].slice(5)}
                </span>
              )}
              {scheduleView === 'day' && (
                <span className="text-[11px] text-slate-400">共 {(eventsByDate.get(anchorDate) ?? []).length} 项日程</span>
              )}
            </div>

            {scheduleView === 'day' ? (
              <div className="min-h-[220px] space-y-1.5">
                {(eventsByDate.get(anchorDate) ?? []).length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">这一天没有日程</p>
                ) : (
                  (eventsByDate.get(anchorDate) ?? []).map((event) => (
                    <EventRow key={event.id} event={event} onDeleteManual={(id) => void deleteRecord('manualEvents', id)} />
                  ))
                )}
              </div>
            ) : (
              <div className="grid grid-cols-7 gap-1.5">
                {weekDates.map((date) => {
                  const dayEvents = eventsByDate.get(date) ?? []
                  const isToday = date === today
                  return (
                    <div key={date} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setAnchorDate(date)
                          setScheduleView('day')
                        }}
                        className={cn(
                          'mb-1.5 flex w-full cursor-pointer flex-col items-center rounded-md py-1 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800',
                          isToday && 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
                        )}
                      >
                        <span className="text-[10px] text-slate-400">
                          {format(parseISODate(date) ?? new Date(), 'EEE', { locale: zhCN })}
                        </span>
                        <span className="text-xs font-semibold">{date.slice(8)}</span>
                      </button>
                      <div className="flex min-h-[140px] flex-col gap-1 rounded-md bg-slate-50/70 p-1 dark:bg-slate-800/30">
                        {dayEvents.slice(0, 6).map((event) => (
                          <button
                            key={event.id}
                            type="button"
                            onClick={() => navigate(event.projectId ? `/projects/${event.projectId}/overview` : '#')}
                            title={`${event.title}${event.projectName ? ` · ${event.projectName}` : ''}`}
                            className={cn(
                              'w-full cursor-pointer truncate rounded border px-1 py-0.5 text-left text-[10px] leading-tight',
                              EVENT_TONE[event.kind],
                            )}
                          >
                            {event.startTime ? `${event.startTime} ` : ''}
                            {event.title.replace(/^(会议|里程碑|交付|开始|截止)：/, '')}
                          </button>
                        ))}
                        {dayEvents.length > 6 && (
                          <span className="px-1 text-[10px] text-slate-400">+{dayEvents.length - 6} 项</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* 最近项目 */}
      <section>
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <FolderKanban className="h-4 w-4 text-blue-600" />
            最近项目
          </h2>
          <Link to="/projects" className="text-xs text-blue-600 hover:underline dark:text-blue-400">
            查看全部项目 →
          </Link>
        </div>
        {projects.length === 0 ? (
          <EmptyState
            title="还没有项目"
            description="在「项目中心」创建第一个项目，开始管理范围、进度、风险与交付物。"
            action={
              <Button variant="primary" onClick={() => navigate('/projects')}>
                <Plus className="h-3.5 w-3.5" />
                去项目中心
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {projects.slice(0, 6).map((project) => {
              const progress = computeProjectProgress(scheduleItemsByProject.get(project.id) ?? [])
              const issueCount = (all?.issues ?? []).filter(
                (issue) => issue.projectId === project.id && issue.status !== 'resolved' && issue.status !== 'closed',
              ).length
              const riskCount = (all?.risks ?? []).filter(
                (risk) => risk.projectId === project.id && risk.status !== 'closed',
              ).length
              return (
                <Link
                  key={project.id}
                  to={`/projects/${project.id}/overview`}
                  className="group rounded-lg border border-slate-200 bg-white p-4 transition-all duration-150 hover:border-blue-300 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-800"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {project.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                      <span className="truncate text-sm font-semibold text-slate-800 group-hover:text-blue-700 dark:text-slate-100 dark:group-hover:text-blue-300">
                        {project.name}
                      </span>
                    </div>
                    <Badge tone={optionTone(PROJECT_STATUS_OPTIONS, project.status)}>
                      {optionLabel(PROJECT_STATUS_OPTIONS, project.status)}
                    </Badge>
                  </div>
                  <p className="mt-1 line-clamp-1 text-xs text-slate-400">{project.description || '暂无项目目标描述'}</p>
                  <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
                    <span>进度 {progress}%</span>
                    <span>
                      问题 {issueCount} · 风险 {riskCount}
                    </span>
                  </div>
                  <ProgressBar value={progress} className="mt-1.5" />
                  <p className="mt-2 flex items-center gap-1 text-[11px] text-slate-400">
                    <Clock className="h-3 w-3" />
                    {fmtDate(project.startDate)} ~ {fmtDate(project.endDate)}
                  </p>
                </Link>
              )
            })}
          </div>
        )}
      </section>

      <Modal
        open={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title="添加日程"
        size="sm"
        footer={
          <>
            <Button onClick={() => setEventModalOpen(false)}>取消</Button>
            <Button variant="primary" disabled={!eventForm.title.trim() || !eventForm.date} onClick={() => void handleAddEvent()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="标题" required>
            <Input
              autoFocus
              value={eventForm.title}
              onChange={(event) => setEventForm({ ...eventForm, title: event.target.value })}
              placeholder="例如：客户周会 / 提交验收材料"
            />
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="日期" required>
              <Input
                type="date"
                value={eventForm.date}
                onChange={(event) => setEventForm({ ...eventForm, date: event.target.value })}
              />
            </Field>
            <Field label="开始时间">
              <Input
                type="time"
                value={eventForm.startTime}
                onChange={(event) => setEventForm({ ...eventForm, startTime: event.target.value })}
              />
            </Field>
            <Field label="结束时间">
              <Input
                type="time"
                value={eventForm.endTime}
                onChange={(event) => setEventForm({ ...eventForm, endTime: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  )
}

function EventRow({ event, onDeleteManual }: { event: ScheduleEvent; onDeleteManual: (id: string) => void }) {
  return (
    <div className={cn('flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-xs', EVENT_TONE[event.kind])}>
      <div className="min-w-0">
        <p className="font-medium">{event.title}</p>
        <p className="mt-0.5 opacity-70">
          {event.startTime && `${event.startTime}${event.endTime ? `-${event.endTime}` : ''} · `}
          {event.projectName ?? '手动日程'}
        </p>
      </div>
      {event.kind === 'manual' && (
        <button
          type="button"
          aria-label="删除日程"
          className="cursor-pointer rounded p-0.5 opacity-60 hover:opacity-100"
          onClick={() => onDeleteManual(event.id.replace(/^manual:/, ''))}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}