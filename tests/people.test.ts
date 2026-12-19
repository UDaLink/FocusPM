import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { createRecord, deletePersonCascade, findOrCreatePerson } from '@/db/repo'

const PROJECT_INPUT = {
  name: '项目',
  description: '',
  status: 'active' as const,
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  pinned: false,
}

beforeEach(async () => {
  for (const table of db.tables) {
    await table.clear()
  }
})

describe('资源中心 / 客户中心：独立档案、自动去重与级联移除', () => {
  it('档案按中心独立去重，同一个人两边各存一条', async () => {
    const resource1 = await findOrCreatePerson('resource', {
      name: '张三',
      organization: '乙方',
      phone: '13800000000',
    })
    const resource2 = await findOrCreatePerson('resource', {
      name: '张三',
      organization: '乙方',
      phone: '13800000000',
    })
    expect(resource2.id).toBe(resource1.id)

    const resourceOtherOrg = await findOrCreatePerson('resource', {
      name: '张三',
      organization: '丙方',
    })
    expect(resourceOtherOrg.id).not.toBe(resource1.id)

    const customer = await findOrCreatePerson('customer', {
      name: '张三',
      organization: '乙方',
      phone: '13800000000',
    })
    expect(customer.id).not.toBe(resource1.id)
    expect(await db.resources.count()).toBe(2)
    expect(await db.customers.count()).toBe(1)
  })

  it('删除资源档案会清理团队成员、负责人、会议参会人与行动项引用', async () => {
    const person = await findOrCreatePerson('resource', { name: '李四' })
    const project = await createRecord('projects', PROJECT_INPUT)
    const member = await createRecord('teamMembers', {
      projectId: project.id,
      personId: person.id,
      role: '实施',
      duty: '',
      note: '',
    })
    const scope = await createRecord('scopeNodes', {
      projectId: project.id,
      parentId: null,
      order: 0,
      name: '范围',
      description: '',
      priority: 'medium',
      status: 'todo',
      ownerId: person.id,
      deliverableId: null,
    })
    const risk = await createRecord('risks', {
      projectId: project.id,
      description: '风险',
      impact: 'medium',
      measure: '',
      status: 'open',
      ownerId: person.id,
      dueDate: '',
    })
    const meeting = await createRecord('meetings', {
      projectId: project.id,
      title: '周会',
      date: '2026-01-01T09:00',
      attendeeIds: [person.id],
      minutes: '',
      actionItems: [
        { id: 'a1', content: '跟进', ownerId: person.id, dueDate: '', status: 'todo', note: '' },
        { id: 'a2', content: '其他人', ownerId: null, dueDate: '', status: 'todo', note: '' },
      ],
    })

    await deletePersonCascade('resource', person.id)
    expect((await db.resources.get(person.id))?.deleted).toBe(true)
    expect((await db.teamMembers.get(member.id))?.deleted).toBe(true)
    expect((await db.scopeNodes.get(scope.id))?.ownerId).toBeNull()
    expect((await db.risks.get(risk.id))?.ownerId).toBeNull()
    const nextMeeting = await db.meetings.get(meeting.id)
    expect(nextMeeting?.attendeeIds).toEqual([])
    expect(nextMeeting?.actionItems.map((item) => item.ownerId)).toEqual([null, null])
  })

  it('删除客户档案会清理相关方、负责人、会议参会人与行动项引用', async () => {
    const person = await findOrCreatePerson('customer', { name: '王五' })
    const project = await createRecord('projects', PROJECT_INPUT)
    const stakeholder = await createRecord('stakeholders', {
      projectId: project.id,
      personId: person.id,
      identity: 'client',
      matters: '',
      notes: '',
    })
    const issue = await createRecord('issues', {
      projectId: project.id,
      description: '问题',
      ownerId: person.id,
      dueDate: '',
      solution: '',
      status: 'open',
    })
    const meeting = await createRecord('meetings', {
      projectId: project.id,
      title: '评审会',
      date: '2026-01-02T09:00',
      attendeeIds: [person.id],
      minutes: '',
      actionItems: [
        {
          id: 'a1',
          content: '确认资料',
          ownerId: person.id,
          dueDate: '',
          status: 'todo',
          note: '',
        },
      ],
    })

    await deletePersonCascade('customer', person.id)
    expect((await db.customers.get(person.id))?.deleted).toBe(true)
    expect((await db.stakeholders.get(stakeholder.id))?.deleted).toBe(true)
    expect((await db.issues.get(issue.id))?.ownerId).toBeNull()
    const nextMeeting = await db.meetings.get(meeting.id)
    expect(nextMeeting?.attendeeIds).toEqual([])
    expect(nextMeeting?.actionItems[0]?.ownerId).toBeNull()
  })
})
