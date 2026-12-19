import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { clearAllData, exportBackup, importBackup, isValidBackup } from '@/db/backup'
import { createRecord, ensureSeeded } from '@/db/repo'

beforeEach(async () => {
  for (const table of db.tables) {
    await table.clear()
  }
})

describe('数据备份与恢复', () => {
  it('导出 → 清空 → 导入后数据完整恢复', async () => {
    await ensureSeeded()
    await createRecord('projects', {
      name: '备份项目',
      description: '说明',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      pinned: false,
    })
    await createRecord('resources', {
      name: '张三',
      organization: '乙方',
      title: '',
      phone: '',
      email: '',
      note: '',
    })
    await createRecord('customers', {
      name: '李四',
      organization: '甲方',
      title: '',
      phone: '',
      email: '',
      note: '',
    })

    const backup = await exportBackup()
    expect(backup.app).toBe('FocusPM')
    expect(backup.version).toBe(1)
    expect(backup.collections.projects).toHaveLength(1)
    expect(backup.collections.resources).toHaveLength(1)
    expect(backup.collections.customers).toHaveLength(1)
    expect(backup.collections.templates).toHaveLength(4)

    await clearAllData()
    expect(await db.projects.count()).toBe(0)
    expect(await db.resources.count()).toBe(0)
    expect(await db.customers.count()).toBe(0)
    // 清空后自动重新写入默认模板
    expect(await db.templates.count()).toBe(4)

    const result = await importBackup(backup)
    expect(result.imported).toBeGreaterThan(0)
    const projects = await db.projects.toArray()
    expect(projects).toHaveLength(1)
    expect(projects[0]?.name).toBe('备份项目')
    expect(await db.resources.toArray()).toHaveLength(1)
    expect(await db.customers.toArray()).toHaveLength(1)
    expect(await db.templates.count()).toBe(4)
  })

  it('非法备份文件会被拒绝', () => {
    expect(isValidBackup(null)).toBe(false)
    expect(isValidBackup({ app: 'Other', version: 1, collections: {} })).toBe(false)
    expect(isValidBackup({ app: 'FocusPM', version: 2, collections: {} })).toBe(false)
    expect(isValidBackup({ app: 'FocusPM', version: 1, collections: {} })).toBe(true)
  })

  it('导入会覆盖同名集合中的旧数据', async () => {
    const backup = await exportBackup()
    await createRecord('projects', {
      name: '导入前项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      pinned: false,
    })
    await importBackup(backup)
    expect(await db.projects.count()).toBe(0)
  })
})
