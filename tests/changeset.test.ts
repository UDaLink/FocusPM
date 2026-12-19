import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { applyChangeSet, detectChangeSetConflicts, detectUndoConflicts, undoOperationLog } from '@/ai/changeset'
import type { ChangeItem, ChangeSet } from '@/types/models'

function changeSet(items: ChangeItem[], summary = '测试变更'): ChangeSet {
  return { id: `cs-${Math.random()}`, summary, status: 'pending', items }
}

function item(
  partial: Partial<ChangeItem> & Pick<ChangeItem, 'kind' | 'collection' | 'recordId'>,
): ChangeItem {
  return {
    id: `item-${Math.random()}`,
    label: partial.recordId,
    selected: true,
    ...partial,
  }
}

const projectAfter = {
  name: '测试项目',
  description: '',
  status: 'active',
  startDate: '2026-01-01',
  endDate: '2026-06-30',
  pinned: false,
}

beforeEach(async () => {
  for (const table of db.tables) {
    await table.clear()
  }
})

describe('AI 变更集：应用与撤销', () => {
  it('创建、修改并撤销', async () => {
    const createSet = changeSet([
      item({ kind: 'create', collection: 'projects', recordId: 'p1', after: { ...projectAfter } }),
    ])
    const log1 = await applyChangeSet(createSet)
    const created = await db.projects.get('p1')
    expect(created?.name).toBe('测试项目')
    expect(created?.deleted).toBe(false)
    expect(log1.changes).toHaveLength(1)
    expect(log1.changes[0]?.kind).toBe('create')

    const updateSet = changeSet([
      item({ kind: 'update', collection: 'projects', recordId: 'p1', after: { name: '改名后' } }),
    ])
    await applyChangeSet(updateSet)
    expect((await db.projects.get('p1'))?.name).toBe('改名后')

    // 撤销修改恢复旧名称
    const updateLog = await db.operationLogs.orderBy('updatedAt').last()
    expect(updateLog?.changes[0]?.kind).toBe('update')
    await undoOperationLog(updateLog!.id)
    expect((await db.projects.get('p1'))?.name).toBe('测试项目')

    // 撤销创建后记录被软删除
    await undoOperationLog(log1.id)
    const undone = await db.projects.get('p1')
    expect(undone?.deleted).toBe(true)
    await expect(undoOperationLog(log1.id)).rejects.toThrow('已经撤销过')
  })

  it('未勾选的变更项不会写入', async () => {
    const set = changeSet([
      item({
        kind: 'create',
        collection: 'resources',
        recordId: 'pe1',
        after: { name: '张三' },
        selected: true,
      }),
      item({
        kind: 'create',
        collection: 'resources',
        recordId: 'pe2',
        after: { name: '李四' },
        selected: false,
      }),
    ])
    const log = await applyChangeSet(set)
    expect(log.changes).toHaveLength(1)
    expect(await db.resources.get('pe1')).toBeDefined()
    expect(await db.resources.get('pe2')).toBeUndefined()
  })

  it('拒绝空选择与修改不存在的记录', async () => {
    await expect(
      applyChangeSet(
        changeSet([
          item({ kind: 'create', collection: 'resources', recordId: 'x', selected: false }),
        ]),
      ),
    ).rejects.toThrow('没有选中任何变更项')
    await expect(
      applyChangeSet(
        changeSet([
          item({
            kind: 'update',
            collection: 'resources',
            recordId: 'missing',
            after: { name: 'x' },
          }),
        ]),
      ),
    ).rejects.toThrow('待修改的记录不存在')
  })

  it('撤销修改时同时还原被级联影响的记录', async () => {
    const log = await applyChangeSet(
      changeSet([
        item({
          kind: 'create',
          collection: 'projects',
          recordId: 'p1',
          after: { ...projectAfter },
        }),
      ]),
    )
    const ts = Date.now()
    await db.scopeNodes.put({
      id: 'sn1',
      projectId: 'p1',
      parentId: null,
      order: 0,
      name: '范围项',
      description: '',
      priority: 'medium',
      status: 'todo',
      ownerId: null,
      deliverableId: null,
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    const deleteLog = await applyChangeSet(
      changeSet([item({ kind: 'delete', collection: 'projects', recordId: 'p1' })]),
    )
    expect((await db.projects.get('p1'))?.deleted).toBe(true)
    expect((await db.scopeNodes.get('sn1'))?.deleted).toBe(true)
    expect(
      deleteLog.changes.some(
        (change) => change.collection === 'scopeNodes' && change.kind === 'update',
      ),
    ).toBe(true)

    await undoOperationLog(deleteLog.id)
    expect((await db.projects.get('p1'))?.deleted).toBe(false)
    expect((await db.scopeNodes.get('sn1'))?.deleted).toBe(false)
    void log
  })

  it('删除资源档案时级联清理团队成员、负责人与会议引用，撤销可恢复', async () => {
    const ts = Date.now()
    await db.resources.put({
      id: 'pe1',
      name: '王五',
      organization: '乙方',
      title: '',
      phone: '',
      email: '',
      note: '',
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    await db.teamMembers.put({
      id: 'tm1',
      projectId: 'p1',
      personId: 'pe1',
      role: '实施',
      duty: '',
      note: '',
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    await db.scopeNodes.put({
      id: 'sn1',
      projectId: 'p1',
      parentId: null,
      order: 0,
      name: '范围项',
      description: '',
      priority: 'medium',
      status: 'todo',
      ownerId: 'pe1',
      deliverableId: null,
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    await db.meetings.put({
      id: 'mt1',
      projectId: 'p1',
      title: '周会',
      date: '2026-01-01T09:00',
      attendeeIds: ['pe1'],
      minutes: '',
      actionItems: [
        { id: 'a1', content: '跟进', ownerId: 'pe1', dueDate: '', status: 'todo', note: '' },
      ],
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    const log = await applyChangeSet(
      changeSet([item({ kind: 'delete', collection: 'resources', recordId: 'pe1' })]),
    )
    expect((await db.resources.get('pe1'))?.deleted).toBe(true)
    expect((await db.teamMembers.get('tm1'))?.deleted).toBe(true)
    expect((await db.scopeNodes.get('sn1'))?.ownerId).toBeNull()
    expect((await db.meetings.get('mt1'))?.attendeeIds).toEqual([])
    expect((await db.meetings.get('mt1'))?.actionItems[0]?.ownerId).toBeNull()
    expect(
      log.changes.some((change) => change.collection === 'scopeNodes' && change.kind === 'update'),
    ).toBe(true)

    await undoOperationLog(log.id)
    expect((await db.resources.get('pe1'))?.deleted).toBe(false)
    expect((await db.teamMembers.get('tm1'))?.deleted).toBe(false)
    expect((await db.scopeNodes.get('sn1'))?.ownerId).toBe('pe1')
    expect((await db.meetings.get('mt1'))?.attendeeIds).toEqual(['pe1'])
    expect((await db.meetings.get('mt1'))?.actionItems[0]?.ownerId).toBe('pe1')
  })

  it('字段级冲突：默认保留用户修改、不同字段自动合并，可选应用 AI 修改', async () => {
    const ts = Date.now()
    await db.projects.put({
      id: 'p9',
      name: '原名称',
      description: '原描述',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      pinned: false,
      lastVisitedAt: ts,
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    // AI 基于基线生成：改 name 和 description
    const set = changeSet([
      item({
        kind: 'update',
        collection: 'projects',
        recordId: 'p9',
        before: { name: '原名称', description: '原描述' },
        after: { name: 'AI 名称', description: 'AI 描述' },
      }),
    ])
    // 用户先把 name 改成自己的名称；description 没动
    await db.projects.put({ ...(await db.projects.get('p9'))!, name: '我的名称', updatedAt: Date.now() })
    const conflicts = await detectChangeSetConflicts(set)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ field: 'name', mine: '我的名称', ai: 'AI 名称' })

    // 默认 mine：保留用户 name，description 自动合并为 AI 值
    await applyChangeSet(set)
    expect((await db.projects.get('p9'))?.name).toBe('我的名称')
    expect((await db.projects.get('p9'))?.description).toBe('AI 描述')

    // 再应用一次并明确选择 ai：覆盖为 AI 名称
    await db.projects.put({ ...(await db.projects.get('p9'))!, name: '我的名称2', updatedAt: Date.now() })
    await applyChangeSet(set, { [conflicts[0].id]: 'ai' })
    expect((await db.projects.get('p9'))?.name).toBe('AI 名称')
  })

  it('撤销冲突：AI 写入后用户又改过的字段默认保留用户修改，可选按 AI 撤销', async () => {
    const ts = Date.now()
    await db.projects.put({
      id: 'p10',
      name: '原名称',
      description: '原描述',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      pinned: false,
      lastVisitedAt: ts,
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
    })
    const log = await applyChangeSet(
      changeSet([
        item({
          kind: 'update',
          collection: 'projects',
          recordId: 'p10',
          before: { name: '原名称', description: '原描述' },
          after: { name: 'AI 名称', description: 'AI 描述' },
        }),
      ]),
    )
    // 用户之后改了 name
    await db.projects.put({ ...(await db.projects.get('p10'))!, name: '我的名称', updatedAt: Date.now() })
    const conflicts = await detectUndoConflicts(log)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ field: 'name', mine: '我的名称', ai: '原名称' })

    // 默认 mine：保留我的名称，description 自动撤销回原描述
    await undoOperationLog(log.id)
    expect((await db.projects.get('p10'))?.name).toBe('我的名称')
    expect((await db.projects.get('p10'))?.description).toBe('原描述')
  })
})
