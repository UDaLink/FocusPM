import { describe, expect, it } from 'vitest'
import {
  buildAutoTodos,
  buildTree,
  collectDescendantIds,
  computeScheduleProgress,
  getWeekDates,
} from '@/db/aggregate'
import type {
  Deliverable,
  Issue,
  Meeting,
  Project,
  Risk,
  ScheduleItem,
  SyncRecord,
} from '@/types/models'

const base: SyncRecord = { id: 'base', createdAt: 1, updatedAt: 1, deleted: false }

function project(overrides: Partial<Project> = {}): Project {
  return {
    ...base,
    id: 'p1',
    name: '项目一',
    description: '',
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    pinned: false,
    ...overrides,
  }
}

function schedule(overrides: Partial<ScheduleItem>): ScheduleItem {
  return {
    ...base,
    id: 's1',
    projectId: 'p1',
    planType: 'project',
    parentId: null,
    order: 0,
    name: '任务',
    startDate: '2026-01-01',
    endDate: '2026-01-10',
    status: 'doing',
    progress: 0,
    ownerId: null,
    dependencies: [],
    linkId: null,
    ...overrides,
  }
}

describe('个人工作台自动待办汇总', () => {
  const today = '2026-06-10'

  it('按规则汇总进行中项目的会议待办、问题、风险、交付物与临近任务', () => {
    const projects = [project(), project({ id: 'p2', name: '已暂停', status: 'paused' })]
    const meetings: Meeting[] = [
      {
        ...base,
        id: 'm1',
        projectId: 'p1',
        title: '周会',
        date: '2026-06-09T10:00',
        attendeeIds: [],
        minutes: '',
        actionItems: [
          { id: 'a1', content: '跟进合同', ownerId: null, dueDate: '2026-06-12', status: 'todo', note: '' },
          { id: 'a2', content: '已完成事项', ownerId: null, dueDate: '2026-06-12', status: 'done', note: '' },
        ],
      },
      {
        ...base,
        id: 'm2',
        projectId: 'p2',
        title: '暂停项目会议',
        date: '2026-06-09T10:00',
        attendeeIds: [],
        minutes: '',
        actionItems: [
          { id: 'a3', content: '不应出现', ownerId: null, dueDate: '2026-06-12', status: 'todo', note: '' },
        ],
      },
    ]
    const issues: Issue[] = [
      { ...base, id: 'i1', projectId: 'p1', description: '接口未就绪', ownerId: null, dueDate: '', solution: '', status: 'open' },
      { ...base, id: 'i2', projectId: 'p1', description: '已解决', ownerId: null, dueDate: '', solution: '', status: 'resolved' },
    ]
    const risks: Risk[] = [
      { ...base, id: 'r1', projectId: 'p1', description: '人员流失', impact: 'high', measure: '', ownerId: null, dueDate: '', status: 'mitigating' },
      { ...base, id: 'r2', projectId: 'p1', description: '已关闭', impact: 'low', measure: '', ownerId: null, dueDate: '', status: 'closed' },
    ]
    const deliverables: Deliverable[] = [
      { ...base, id: 'd1', projectId: 'p1', name: '验收报告', stage: '', acceptanceCriteria: '', plannedDate: '2026-06-15', actualDate: '', status: 'doing', resourceId: null },
      { ...base, id: 'd2', projectId: 'p1', name: '远期交付', stage: '', acceptanceCriteria: '', plannedDate: '2026-07-30', actualDate: '', status: 'todo', resourceId: null },
      { ...base, id: 'd3', projectId: 'p1', name: '已验收', stage: '', acceptanceCriteria: '', plannedDate: '2026-06-11', actualDate: '2026-06-01', status: 'accepted', resourceId: null },
    ]
    const scheduleItems: ScheduleItem[] = [
      schedule({ id: 't1', endDate: '2026-06-08', status: 'doing', name: '逾期任务' }),
      schedule({ id: 't2', endDate: '2026-06-30', status: 'doing', name: '远期任务' }),
      schedule({ id: 't3', endDate: '2026-06-12', status: 'done', name: '已完成任务' }),
      schedule({ id: 't4', planType: 'milestone', endDate: '2026-06-14', status: 'todo', name: '里程碑一' }),
    ]
    const todos = buildAutoTodos({
      today,
      projects,
      meetings,
      issues,
      risks,
      deliverables,
      scheduleItems,
    })
    const keys = todos.map((todo) => todo.key)
    expect(keys).toContain('meeting:m1:a1')
    expect(keys).not.toContain('meeting:m1:a2')
    expect(keys).not.toContain('meeting:m2:a3')
    expect(keys).toContain('issue:i1')
    expect(keys).not.toContain('issue:i2')
    expect(keys).toContain('risk:r1')
    expect(keys).not.toContain('risk:r2')
    expect(keys).toContain('deliverable:d1')
    expect(keys).not.toContain('deliverable:d2')
    expect(keys).not.toContain('deliverable:d3')
    expect(keys).toContain('task:t1')
    expect(keys).not.toContain('task:t2')
    expect(keys).not.toContain('task:t3')
    expect(keys).toContain('task:t4')
    // 逾期任务优先级提升为高
    expect(todos.find((todo) => todo.key === 'task:t1')?.priority).toBe('high')
    expect(todos.find((todo) => todo.key === 'task:t4')?.title).toBe('里程碑：里程碑一')
    // 有截止日期的排在没有截止日期的前面，并按日期升序
    const dated = todos.filter((todo) => todo.dueDate)
    const undated = todos.filter((todo) => !todo.dueDate)
    const firstUndatedIndex = todos.findIndex((todo) => !todo.dueDate)
    expect(firstUndatedIndex).toBe(dated.length)
    expect(undated.length).toBeGreaterThan(0)
    for (let i = 1; i < dated.length; i++) {
      expect(dated[i - 1]!.dueDate <= dated[i]!.dueDate).toBe(true)
    }
  })
})

describe('进度自动汇总 computeScheduleProgress', () => {
  it('无子项时返回自身进度且不标记自动汇总', () => {
    const map = computeScheduleProgress([schedule({ id: 'a', progress: 40 })])
    expect(map.get('a')).toEqual({ progress: 40, rolledUp: false })
  })

  it('通过 linkId 关联的子项会汇总到父项（取均值）', () => {
    const items = [
      schedule({ id: 'parent', progress: 0 }),
      schedule({ id: 'c1', progress: 20, linkId: 'parent' }),
      schedule({ id: 'c2', progress: 80, linkId: 'parent' }),
    ]
    const map = computeScheduleProgress(items)
    expect(map.get('parent')).toEqual({ progress: 50, rolledUp: true })
    expect(map.get('c1')).toEqual({ progress: 20, rolledUp: false })
  })

  it('通过 parentId 层级关联的子项同样参与汇总并支持多层递归', () => {
    const items = [
      schedule({ id: 'root', progress: 0 }),
      schedule({ id: 'mid', progress: 0, parentId: 'root' }),
      schedule({ id: 'leaf1', progress: 100, parentId: 'mid' }),
      schedule({ id: 'leaf2', progress: 50, parentId: 'mid' }),
    ]
    const map = computeScheduleProgress(items)
    expect(map.get('mid')).toEqual({ progress: 75, rolledUp: true })
    expect(map.get('root')).toEqual({ progress: 75, rolledUp: true })
  })

  it('进度值会被限制在 0–100 且取整', () => {
    const map = computeScheduleProgress([
      schedule({ id: 'over', progress: 150 }),
      schedule({ id: 'under', progress: -10 }),
      schedule({ id: 'round', progress: 33.6 }),
    ])
    expect(map.get('over')?.progress).toBe(100)
    expect(map.get('under')?.progress).toBe(0)
    expect(map.get('round')?.progress).toBe(34)
  })

  it('存在循环关联时不会死循环', () => {
    const items = [
      schedule({ id: 'a', progress: 10, linkId: 'b' }),
      schedule({ id: 'b', progress: 30, linkId: 'a' }),
    ]
    const map = computeScheduleProgress(items)
    expect(map.get('a')).toBeDefined()
    expect(map.get('b')).toBeDefined()
  })
})

describe('树结构辅助', () => {
  const nodes = [
    { id: 'b', parentId: null, order: 2 },
    { id: 'a', parentId: null, order: 1 },
    { id: 'a2', parentId: 'a', order: 2 },
    { id: 'a1', parentId: 'a', order: 1 },
    { id: 'orphan', parentId: 'missing', order: 0 },
  ]

  it('buildTree 按 order 排序并挂载子节点，父节点缺失时作为根节点', () => {
    const tree = buildTree(nodes)
    expect(tree.map((node) => node.item.id)).toEqual(['orphan', 'a', 'b'])
    expect(tree[1]!.children.map((node) => node.item.id)).toEqual(['a1', 'a2'])
  })

  it('collectDescendantIds 返回自身及全部后代', () => {
    const ids = collectDescendantIds(nodes, 'a')
    expect([...ids].sort()).toEqual(['a', 'a1', 'a2'])
  })

  it('getWeekDates 返回以周一开始的连续 7 天', () => {
    expect(getWeekDates('2026-06-10')).toEqual([
      '2026-06-08',
      '2026-06-09',
      '2026-06-10',
      '2026-06-11',
      '2026-06-12',
      '2026-06-13',
      '2026-06-14',
    ])
  })
})