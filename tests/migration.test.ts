import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { FocusPMDatabase, V1_STORES } from '@/db/db'

const created: FocusPMDatabase[] = []

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete()
  }
})

describe('Dexie v2 升级（资源中心 / 客户中心）', () => {
  it('移除 people 表，清空旧人员引用并保留墓碑同步信息', async () => {
    const name = `focuspm-migration-${Date.now()}-${Math.random()}`
    const v1 = new Dexie(name)
    v1.version(1).stores(V1_STORES)

    await v1.table('teamMembers').bulkAdd([
      {
        id: 'tm1',
        projectId: 'p1',
        personId: 'old1',
        role: '实施',
        deleted: false,
        createdAt: 1,
        updatedAt: 100,
      },
      {
        id: 'tm2',
        projectId: 'p1',
        personId: 'old2',
        role: '开发',
        deleted: true,
        createdAt: 1,
        updatedAt: 100,
      },
    ])
    await v1.table('stakeholders').add({
      id: 'sh1',
      projectId: 'p1',
      personId: 'old1',
      role: '客户',
      deleted: false,
      createdAt: 1,
      updatedAt: 100,
    })
    await v1.table('scopeNodes').add({
      id: 's1',
      projectId: 'p1',
      ownerId: 'old1',
      deleted: false,
      createdAt: 1,
      updatedAt: 100,
    })
    await v1.table('scheduleItems').add({
      id: 'sc1',
      projectId: 'p1',
      ownerId: 'old1',
      deleted: false,
      createdAt: 1,
      updatedAt: 100,
    })
    await v1.table('risks').add({
      id: 'r1',
      projectId: 'p1',
      ownerId: 'old1',
      deleted: false,
      createdAt: 1,
      updatedAt: 100,
    })
    await v1.table('issues').add({
      id: 'i1',
      projectId: 'p1',
      ownerId: 'old1',
      deleted: false,
      createdAt: 1,
      updatedAt: 100,
    })
    await v1.table('meetings').add({
      id: 'm1',
      projectId: 'p1',
      attendeeIds: ['old1'],
      actionItems: [
        { id: 'a1', content: '跟进', ownerId: 'old1' },
        { id: 'a2', content: '其他', ownerId: 'old2' },
      ],
      deleted: false,
      createdAt: 1,
      updatedAt: 100,
    })
    await v1.table('people').bulkAdd([
      { id: 'old1', name: '张三', deleted: false, updatedAt: 100 },
      { id: 'old2', name: '李四', deleted: false, updatedAt: 100 },
    ])
    v1.close()

    const upgraded = new FocusPMDatabase(name)
    created.push(upgraded)
    await upgraded.open()

    expect(upgraded.tables.map((table) => table.name)).not.toContain('people')
    expect(upgraded.tables.map((table) => table.name)).toEqual(
      expect.arrayContaining(['resources', 'customers']),
    )

    const teamMembers = await upgraded.table('teamMembers').toArray()
    expect(teamMembers.every((row) => row.deleted)).toBe(true)
    expect(teamMembers.find((row) => row.id === 'tm2')?.updatedAt).toBe(100)
    expect(teamMembers.find((row) => row.id === 'tm1')?.updatedAt).toBeGreaterThan(100)
    expect((await upgraded.table('stakeholders').toArray()).every((row) => row.deleted)).toBe(true)

    for (const table of ['scopeNodes', 'scheduleItems', 'risks', 'issues']) {
      const rows = await upgraded.table(table).toArray()
      expect(rows.every((row) => row.ownerId == null)).toBe(true)
    }

    const [meeting] = await upgraded.table('meetings').toArray()
    expect(meeting.attendeeIds).toEqual([])
    expect(meeting.actionItems.map((item: { ownerId: string | null }) => item.ownerId)).toEqual([
      null,
      null,
    ])

    expect(await upgraded.table('resources').count()).toBe(0)
    expect(await upgraded.table('customers').count()).toBe(0)
  })
})
