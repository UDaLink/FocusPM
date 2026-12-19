import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { applyChangeSet, undoOperationLog } from '@/ai/changeset'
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
})
