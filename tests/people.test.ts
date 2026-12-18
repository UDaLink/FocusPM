import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { createRecord, deletePersonCascade, findOrCreatePerson } from '@/db/repo'

beforeEach(async () => {
  for (const table of db.tables) {
    await table.clear()
  }
})

describe('人员库：自动去重与级联移除', () => {
  it('同名且单位/电话/邮箱一致时复用已有人员', async () => {
    const first = await findOrCreatePerson({ name: '张三', organization: '甲方', phone: '13800000000' })
    const second = await findOrCreatePerson({ name: '张三', organization: '甲方', phone: '13800000000' })
    expect(second.id).toBe(first.id)
    expect(await db.people.count()).toBe(1)
  })

  it('同名但单位不同视为不同人员', async () => {
    const first = await findOrCreatePerson({ name: '张三', organization: '甲方' })
    const second = await findOrCreatePerson({ name: '张三', organization: '乙方' })
    expect(second.id).not.toBe(first.id)
    expect(await db.people.count()).toBe(2)
  })

  it('删除人员会级联软删除项目中的团队成员与相关方引用', async () => {
    const person = await findOrCreatePerson({ name: '李四' })
    const project = await createRecord('projects', {
      name: '项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      pinned: false,
    })
    const member = await createRecord('teamMembers', {
      projectId: project.id,
      personId: person.id,
      role: '实施',
      duty: '',
      note: '',
    })
    const stakeholder = await createRecord('stakeholders', {
      projectId: project.id,
      personId: person.id,
      identity: 'client',
      matters: '',
      notes: '',
    })

    await deletePersonCascade(person.id)
    expect((await db.people.get(person.id))?.deleted).toBe(true)
    expect((await db.teamMembers.get(member.id))?.deleted).toBe(true)
    expect((await db.stakeholders.get(stakeholder.id))?.deleted).toBe(true)
  })
})