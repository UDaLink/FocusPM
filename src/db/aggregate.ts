import { addDays, format, parseISO, startOfWeek } from 'date-fns'
import type {
  Deliverable,
  Issue,
  ManualEvent,
  Meeting,
  Priority,
  Project,
  Risk,
  ScheduleItem,
  SyncRecord,
} from '@/types/models'
import { diffDays, parseDateSafe } from '@/lib/utils'

export interface AutoTodo {
  key: string
  title: string
  projectId: string
  projectName: string
  kind: 'meeting' | 'issue' | 'risk' | 'deliverable' | 'task'
  sourceId: string
  subId?: string
  dueDate: string
  priority: Priority
}

export interface AutoTodoInput {
  today: string
  projects: Project[]
  meetings: Meeting[]
  issues: Issue[]
  risks: Risk[]
  deliverables: Deliverable[]
  scheduleItems: ScheduleItem[]
}

const PRIORITY_WEIGHT: Record<Priority, number> = { high: 0, medium: 1, low: 2 }

function isLive(record: SyncRecord): boolean {
  return !record.deleted
}

/**
 * 自动待办汇总规则：
 * - 会议未完成待办事项、未闭环问题、开放/应对中的风险：全部进入
 * - 交付物：未验收且计划交付日期在 7 天内或已逾期
 * - 进度任务：未完成且截止日期在 7 天内或已逾期
 */
export function buildAutoTodos(input: AutoTodoInput): AutoTodo[] {
  const projectMap = new Map(
    input.projects.filter((p) => isLive(p) && p.status === 'active').map((p) => [p.id, p]),
  )
  const todos: AutoTodo[] = []

  for (const meeting of input.meetings) {
    if (!isLive(meeting) || !projectMap.has(meeting.projectId)) continue
    const project = projectMap.get(meeting.projectId)!
    for (const item of meeting.actionItems ?? []) {
      if (item.status === 'done') continue
      todos.push({
        key: `meeting:${meeting.id}:${item.id}`,
        title: `会议待办：${item.content || '未填写内容'}`,
        projectId: project.id,
        projectName: project.name,
        kind: 'meeting',
        sourceId: meeting.id,
        subId: item.id,
        dueDate: item.dueDate ?? '',
        priority: 'medium',
      })
    }
  }

  for (const issue of input.issues) {
    if (!isLive(issue) || !projectMap.has(issue.projectId)) continue
    if (issue.status !== 'open' && issue.status !== 'in_progress') continue
    const project = projectMap.get(issue.projectId)!
    todos.push({
      key: `issue:${issue.id}`,
      title: `问题：${issue.description || '未填写描述'}`,
      projectId: project.id,
      projectName: project.name,
      kind: 'issue',
      sourceId: issue.id,
      dueDate: issue.dueDate ?? '',
      priority: 'high',
    })
  }

  for (const risk of input.risks) {
    if (!isLive(risk) || !projectMap.has(risk.projectId)) continue
    if (risk.status !== 'open' && risk.status !== 'mitigating') continue
    const project = projectMap.get(risk.projectId)!
    todos.push({
      key: `risk:${risk.id}`,
      title: `风险：${risk.description || '未填写描述'}`,
      projectId: project.id,
      projectName: project.name,
      kind: 'risk',
      sourceId: risk.id,
      dueDate: risk.dueDate ?? '',
      priority: risk.impact ?? 'medium',
    })
  }

  for (const deliverable of input.deliverables) {
    if (!isLive(deliverable) || !projectMap.has(deliverable.projectId)) continue
    if (deliverable.status === 'accepted' || !deliverable.plannedDate) continue
    const days = diffDays(input.today, deliverable.plannedDate)
    if (days > 7) continue
    const project = projectMap.get(deliverable.projectId)!
    todos.push({
      key: `deliverable:${deliverable.id}`,
      title: `交付物：${deliverable.name || '未命名交付物'}`,
      projectId: project.id,
      projectName: project.name,
      kind: 'deliverable',
      sourceId: deliverable.id,
      dueDate: deliverable.plannedDate,
      priority: days < 0 ? 'high' : 'medium',
    })
  }

  for (const task of input.scheduleItems) {
    if (!isLive(task) || !projectMap.has(task.projectId)) continue
    if (task.status === 'done' || !task.endDate) continue
    const days = diffDays(input.today, task.endDate)
    if (days > 7) continue
    const project = projectMap.get(task.projectId)!
    todos.push({
      key: `task:${task.id}`,
      title: `${task.planType === 'milestone' ? '里程碑' : '任务'}：${task.name || '未命名任务'}`,
      projectId: project.id,
      projectName: project.name,
      kind: 'task',
      sourceId: task.id,
      dueDate: task.endDate,
      priority: days < 0 ? 'high' : 'medium',
    })
  }

  return todos.sort((a, b) => {
    const aHas = Boolean(a.dueDate)
    const bHas = Boolean(b.dueDate)
    if (aHas !== bHas) return aHas ? -1 : 1
    if (aHas && bHas && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1
    return PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]
  })
}

export type ScheduleEventKind =
  | 'manual'
  | 'meeting'
  | 'task_start'
  | 'task_end'
  | 'milestone'
  | 'deliverable'

export interface ScheduleEvent {
  id: string
  date: string
  startTime: string
  endTime: string
  title: string
  kind: ScheduleEventKind
  projectId: string | null
  projectName?: string
}

export interface ScheduleEventInput {
  projects: Project[]
  scheduleItems: ScheduleItem[]
  meetings: Meeting[]
  deliverables: Deliverable[]
  manualEvents: ManualEvent[]
}

export function buildScheduleEvents(input: ScheduleEventInput): ScheduleEvent[] {
  const projectMap = new Map(
    input.projects
      .filter((p) => isLive(p) && p.status !== 'completed')
      .map((p) => [p.id, p]),
  )
  const events: ScheduleEvent[] = []

  for (const manual of input.manualEvents) {
    if (!isLive(manual) || !manual.date) continue
    events.push({
      id: `manual:${manual.id}`,
      date: manual.date,
      startTime: manual.startTime ?? '',
      endTime: manual.endTime ?? '',
      title: manual.title,
      kind: 'manual',
      projectId: null,
    })
  }

  for (const meeting of input.meetings) {
    if (!isLive(meeting) || !projectMap.has(meeting.projectId)) continue
    const project = projectMap.get(meeting.projectId)!
    const [date, time] = (meeting.date ?? '').split('T')
    if (!date) continue
    events.push({
      id: `meeting:${meeting.id}`,
      date,
      startTime: time?.slice(0, 5) ?? '',
      endTime: '',
      title: `会议：${meeting.title}`,
      kind: 'meeting',
      projectId: project.id,
      projectName: project.name,
    })
  }

  for (const task of input.scheduleItems) {
    if (!isLive(task) || !projectMap.has(task.projectId)) continue
    const project = projectMap.get(task.projectId)!
    if (task.planType === 'milestone') {
      if (task.startDate || task.endDate) {
        const date = task.startDate || task.endDate
        events.push({
          id: `milestone:${task.id}`,
          date,
          startTime: '',
          endTime: '',
          title: `里程碑：${task.name}`,
          kind: 'milestone',
          projectId: project.id,
          projectName: project.name,
        })
      }
      continue
    }
    if (task.startDate && task.endDate && task.startDate === task.endDate) {
      events.push({
        id: `task:${task.id}`,
        date: task.startDate,
        startTime: '',
        endTime: '',
        title: `任务：${task.name}`,
        kind: 'task_end',
        projectId: project.id,
        projectName: project.name,
      })
      continue
    }
    if (task.startDate) {
      events.push({
        id: `task-start:${task.id}`,
        date: task.startDate,
        startTime: '',
        endTime: '',
        title: `开始：${task.name}`,
        kind: 'task_start',
        projectId: project.id,
        projectName: project.name,
      })
    }
    if (task.endDate) {
      events.push({
        id: `task-end:${task.id}`,
        date: task.endDate,
        startTime: '',
        endTime: '',
        title: `截止：${task.name}`,
        kind: 'task_end',
        projectId: project.id,
        projectName: project.name,
      })
    }
  }

  for (const deliverable of input.deliverables) {
    if (!isLive(deliverable) || !projectMap.has(deliverable.projectId)) continue
    if (!deliverable.plannedDate || deliverable.status === 'accepted') continue
    const project = projectMap.get(deliverable.projectId)!
    events.push({
      id: `deliverable:${deliverable.id}`,
      date: deliverable.plannedDate,
      startTime: '',
      endTime: '',
      title: `交付：${deliverable.name}`,
      kind: 'deliverable',
      projectId: project.id,
      projectName: project.name,
    })
  }

  return events.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    return a.startTime.localeCompare(b.startTime)
  })
}

/** 以 anchor 所在自然周（周一开始）返回 7 天日期 */
export function getWeekDates(anchorISO: string): string[] {
  const base = parseDateSafe(anchorISO) ?? new Date()
  const monday = startOfWeek(base, { weekStartsOn: 1 })
  return Array.from({ length: 7 }, (_, index) => format(addDays(monday, index), 'yyyy-MM-dd'))
}

/* ------------------------------- 进度自动汇总 ------------------------------- */

export interface ProgressInfo {
  progress: number
  rolledUp: boolean
}

/**
 * 跨清单弱关联的进度汇总：
 * 里程碑 ← 项目计划任务（linkId 指向里程碑 id）
 * 项目计划任务 ← 开发计划任务（linkId 指向项目计划任务 id）
 * 有子项时进度 = 子项进度均值；无子项时使用自身 progress。
 */
export function computeScheduleProgress(items: ScheduleItem[]): Map<string, ProgressInfo> {
  const childrenMap = new Map<string, ScheduleItem[]>()
  for (const item of items) {
    for (const parentId of [item.linkId, item.parentId]) {
      if (!parentId || parentId === item.id) continue
      const list = childrenMap.get(parentId) ?? []
      if (!list.some((child) => child.id === item.id)) list.push(item)
      childrenMap.set(parentId, list)
    }
  }
  const memo = new Map<string, ProgressInfo>()
  const visiting = new Set<string>()

  const resolve = (item: ScheduleItem): ProgressInfo => {
    const cached = memo.get(item.id)
    if (cached) return cached
    if (visiting.has(item.id)) {
      return { progress: clampProgress(item.progress), rolledUp: false }
    }
    visiting.add(item.id)
    const children = childrenMap.get(item.id) ?? []
    let info: ProgressInfo
    if (children.length === 0) {
      info = { progress: clampProgress(item.progress), rolledUp: false }
    } else {
      const values = children.map((child) => resolve(child).progress)
      const average = Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
      info = { progress: average, rolledUp: true }
    }
    visiting.delete(item.id)
    memo.set(item.id, info)
    return info
  }

  for (const item of items) resolve(item)
  return memo
}

function clampProgress(value: number | undefined): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return 0
  return Math.min(100, Math.max(0, Math.round(value)))
}

/* ------------------------------- 树结构辅助 ------------------------------- */

export interface TreeNode<T> {
  item: T
  children: TreeNode<T>[]
}

export function buildTree<T extends { id: string; parentId: string | null; order: number }>(
  items: T[],
): TreeNode<T>[] {
  const nodes = new Map<string, TreeNode<T>>()
  const orderIndex = new Map(items.map((item, index) => [item.id, index]))
  for (const item of items) nodes.set(item.id, { item, children: [] })

  const sortNodes = (a: TreeNode<T>, b: TreeNode<T>) => {
    if (a.item.order !== b.item.order) return a.item.order - b.item.order
    return (orderIndex.get(a.item.id) ?? 0) - (orderIndex.get(b.item.id) ?? 0)
  }

  const roots: TreeNode<T>[] = []
  for (const item of items) {
    const node = nodes.get(item.id)!
    if (item.parentId && nodes.has(item.parentId) && item.parentId !== item.id) {
      nodes.get(item.parentId)!.children.push(node)
    } else {
      roots.push(node)
    }
  }
  const sortRecursive = (list: TreeNode<T>[]) => {
    list.sort(sortNodes)
    for (const node of list) sortRecursive(node.children)
  }
  sortRecursive(roots)
  return roots
}

/** 返回节点自身及所有后代的 id 集合 */
export function collectDescendantIds<T extends { id: string; parentId: string | null }>(
  items: T[],
  rootId: string,
): Set<string> {
  const result = new Set<string>([rootId])
  let changed = true
  while (changed) {
    changed = false
    for (const item of items) {
      if (item.parentId && result.has(item.parentId) && !result.has(item.id)) {
        result.add(item.id)
        changed = true
      }
    }
  }
  return result
}

export function parseISODate(value: string): Date | null {
  try {
    return parseISO(value)
  } catch {
    return null
  }
}