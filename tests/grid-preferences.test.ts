import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { saveTableLayout } from '@/components/grid/preferences'

beforeEach(async () => {
  for (const table of db.tables) await table.clear()
})

describe('表格布局偏好', () => {
  it('保存并按页面记忆列宽、显隐与排序，可再次更新', async () => {
    await saveTableLayout('projects:all', {
      sizing: { name: 220 },
      visibility: { note: false },
      sorting: [{ id: 'name', desc: true }],
      columnOrder: ['name', 'status', 'actions'],
    })
    const first = await db.tablePreferences.get('projects:all')
    expect(first?.sizing).toEqual({ name: 220 })
    expect(first?.visibility).toEqual({ note: false })
    expect(first?.sorting).toEqual([{ id: 'name', desc: true }])
    expect(first?.columnOrder).toEqual(['name', 'status', 'actions'])
    expect(first?.deleted).toBe(false)

    await saveTableLayout('projects:all', {
      sizing: { name: 260 },
      visibility: { note: true },
      sorting: [],
    })
    const second = await db.tablePreferences.get('projects:all')
    expect(second?.sizing).toEqual({ name: 260 })
    expect(second?.visibility).toEqual({ note: true })
    expect((await db.tablePreferences.toArray())).toHaveLength(1)
  })
})
