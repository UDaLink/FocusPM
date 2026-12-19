import type { Table } from 'dexie'
import { db } from './db'
import type {
  AIConfig,
  AIConversation,
  ArchiveItem,
  Deliverable,
  Issue,
  LocalSettings,
  ManualEvent,
  Meeting,
  OperationLog,
  PersonProfile,
  PersonSource,
  PersonalTodo,
  Project,
  ProjectResource,
  Retrospective,
  Risk,
  ScheduleItem,
  ScopeNode,
  Stakeholder,
  SyncConfig,
  TableField,
  TablePreference,
  TeamMember,
  Template,
} from '@/types/models'
import { DEFAULT_AI_CONFIG, DEFAULT_SETTINGS, DEFAULT_SYNC_CONFIG } from '@/types/models'
import { normalizeText, todayISO, uid } from '@/lib/utils'
import { removePersonFromMeeting } from '@/lib/personRefs'

export const DATA_CHANGED_EVENT = 'focuspm:data-changed'

export function emitDataChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT))
  }
}

export interface CollectionMap {
  projects: Project
  scopeNodes: ScopeNode
  scheduleItems: ScheduleItem
  teamMembers: TeamMember
  stakeholders: Stakeholder
  meetings: Meeting
  risks: Risk
  issues: Issue
  deliverables: Deliverable
  projectResources: ProjectResource
  retrospectives: Retrospective
  resources: PersonProfile
  customers: PersonProfile
  archiveItems: ArchiveItem
  templates: Template
  personalTodos: PersonalTodo
  manualEvents: ManualEvent
  aiConversations: AIConversation
  operationLogs: OperationLog
  tableFields: TableField
  tablePreferences: TablePreference
}

export type CollectionName = keyof CollectionMap
export type AnyRecord = { id: string; updatedAt: number; deleted?: boolean } & Record<string, any>

export function tableOf<K extends CollectionName>(name: K): Table<CollectionMap[K], string> {
  return db.table(name) as unknown as Table<CollectionMap[K], string>
}

/** 项目下的子表（删除项目 / 项目统计用） */
export const PROJECT_COLLECTIONS = [
  'scopeNodes',
  'scheduleItems',
  'teamMembers',
  'stakeholders',
  'meetings',
  'risks',
  'issues',
  'deliverables',
  'projectResources',
  'retrospectives',
  'tableFields',
] as const satisfies readonly CollectionName[]

export async function createRecord<K extends CollectionName>(
  collection: K,
  data: Partial<CollectionMap[K]> & Record<string, any>,
): Promise<CollectionMap[K]> {
  const ts = Date.now()
  const record = {
    ...data,
    id: data.id ?? uid(),
    createdAt: data.createdAt ?? ts,
    updatedAt: ts,
    deleted: false,
  } as CollectionMap[K]
  await tableOf(collection).put(record)
  emitDataChanged()
  return record
}

export async function updateRecord<K extends CollectionName>(
  collection: K,
  id: string,
  patch: Partial<CollectionMap[K]> & Record<string, any>,
): Promise<CollectionMap[K]> {
  const table = tableOf(collection)
  const existing = await table.get(id)
  if (!existing) throw new Error(`记录不存在：${collection}/${id}`)
  const record = {
    ...existing,
    ...patch,
    id,
    updatedAt: Date.now(),
  } as CollectionMap[K]
  await table.put(record)
  emitDataChanged()
  return record
}

export async function deleteRecord<K extends CollectionName>(
  collection: K,
  id: string,
): Promise<void> {
  const table = tableOf(collection)
  const existing = await table.get(id)
  if (!existing) return
  await table.put({ ...existing, deleted: true, updatedAt: Date.now() })
  emitDataChanged()
}

/** 批量更新（一次性事务、只触发一次数据变更通知，用于思维导图拖动排序等批量落库） */
export async function bulkUpdateRecords<K extends CollectionName>(
  collection: K,
  patches: Array<{ id: string; patch: Partial<CollectionMap[K]> & Record<string, any> }>,
): Promise<void> {
  if (patches.length === 0) return
  const table = tableOf(collection)
  const ts = Date.now()
  await db.transaction('rw', table, async () => {
    const ids = patches.map((item) => item.id)
    const existing = await table.bulkGet(ids)
    const next: CollectionMap[K][] = []
    patches.forEach((item, index) => {
      const current = existing[index]
      if (!current) return
      next.push({
        ...current,
        ...item.patch,
        id: item.id,
        updatedAt: ts,
      } as CollectionMap[K])
    })
    if (next.length > 0) await table.bulkPut(next)
  })
  emitDataChanged()
}

/** 批量软删除（一次性事务、只触发一次数据变更通知） */
export async function bulkDeleteRecords<K extends CollectionName>(
  collection: K,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return
  const table = tableOf(collection)
  const ts = Date.now()
  await db.transaction('rw', table, async () => {
    const existing = await table.bulkGet(ids)
    const next: Array<AnyRecord> = []
    for (const row of existing) {
      if (!row || row.deleted) continue
      next.push({ ...(row as AnyRecord), deleted: true, updatedAt: ts })
    }
    if (next.length > 0) await table.bulkPut(next as never)
  })
  emitDataChanged()
}

/** 批量恢复被软删除的记录（表格撤销 / 重做使用） */
export async function bulkRestoreRecords<K extends CollectionName>(
  collection: K,
  rows: Array<Partial<CollectionMap[K]> & Record<string, any>>,
): Promise<void> {
  if (rows.length === 0) return
  const table = tableOf(collection)
  const ts = Date.now()
  await db.transaction('rw', table, async () => {
    const next = rows.map((row) => ({
      ...(row as AnyRecord),
      id: String(row.id),
      deleted: false,
      updatedAt: ts,
    }))
    await table.bulkPut(next as never[])
  })
  emitDataChanged()
}

/**
 * 表格批量写入：同一事务内完成更新与新增记录，只触发一次变更通知。
 * 多格粘贴 / 批量编辑都通过这里落库，保证原子性；返回新建记录供撤销重做使用。
 */
export async function bulkApplyRecords<K extends CollectionName>(
  collection: K,
  updates: Array<{ id: string; patch: Partial<CollectionMap[K]> & Record<string, any> }>,
  creates: Array<Record<string, any>> = [],
): Promise<{ created: Array<{ id: string; data: CollectionMap[K] }> }> {
  if (updates.length === 0 && creates.length === 0) return { created: [] }
  const table = tableOf(collection)
  const ts = Date.now()
  const created: Array<{ id: string; data: CollectionMap[K] }> = []
  await db.transaction('rw', table, async () => {
    if (updates.length > 0) {
      const ids = updates.map((item) => item.id)
      const existing = await table.bulkGet(ids)
      const next: CollectionMap[K][] = []
      updates.forEach((item, index) => {
        const current = existing[index]
        if (!current) return
        next.push({
          ...current,
          ...item.patch,
          id: item.id,
          updatedAt: ts,
        } as CollectionMap[K])
      })
      if (next.length > 0) await table.bulkPut(next)
    }
    if (creates.length > 0) {
      const next = creates.map((data, index) => {
        const id = typeof data.id === 'string' && !data.id.startsWith('__draft__') && data.id
          ? data.id
          : `${ts.toString(36)}-${index}-${uid()}`
        const record = {
          ...data,
          id,
          createdAt: typeof data.createdAt === 'number' ? data.createdAt : ts,
          updatedAt: ts,
          deleted: false,
        } as CollectionMap[K]
        created.push({ id, data: record })
        return record
      })
      await table.bulkPut(next)
    }
  })
  emitDataChanged()
  return { created }
}

export async function touchProject(projectId: string): Promise<void> {
  const project = await db.projects.get(projectId)
  if (!project || project.deleted) return
  await db.projects.put({ ...project, lastVisitedAt: Date.now() })
  // 活跃时间变化不需要触发自动同步
}

export async function deleteProjectCascade(projectId: string): Promise<void> {
  const ts = Date.now()
  await db.transaction(
    'rw',
    [
      db.projects,
      db.scopeNodes,
      db.scheduleItems,
      db.teamMembers,
      db.stakeholders,
      db.meetings,
      db.risks,
      db.issues,
      db.deliverables,
      db.projectResources,
      db.retrospectives,
      db.tableFields,
    ],
    async () => {
      const project = await db.projects.get(projectId)
      if (project) await db.projects.put({ ...project, deleted: true, updatedAt: ts })
      for (const name of PROJECT_COLLECTIONS) {
        const table = db.table(name)
        const rows = (await table.where('projectId').equals(projectId).toArray()) as AnyRecord[]
        const live = rows.filter((row) => !row.deleted)
        if (live.length) {
          await table.bulkPut(live.map((row) => ({ ...row, deleted: true, updatedAt: ts })))
        }
      }
    },
  )
  emitDataChanged()
}

/* --------------------------- 资源中心 / 客户中心联动 --------------------------- */

export interface PersonInput {
  name: string
  organization?: string
  title?: string
  phone?: string
  email?: string
  note?: string
}

export function personCollection(source: PersonSource): 'resources' | 'customers' {
  return source === 'resource' ? 'resources' : 'customers'
}

export function findDuplicatePerson(
  people: PersonProfile[],
  input: PersonInput,
): PersonProfile | undefined {
  const name = normalizeText(input.name)
  if (!name) return undefined
  const phone = normalizeText(input.phone)
  const email = normalizeText(input.email)
  const org = normalizeText(input.organization)
  return people.find((person) => {
    if (person.deleted || normalizeText(person.name) !== name) return false
    if (phone && normalizeText(person.phone) === phone) return true
    if (email && normalizeText(person.email) === email) return true
    if (org && normalizeText(person.organization) === org) return true
    return false
  })
}

/** 在指定中心新建档案：若该中心已存在同名且单位/电话/邮箱一致的档案则复用 */
export async function findOrCreatePerson(
  source: PersonSource,
  input: PersonInput,
): Promise<PersonProfile> {
  const table = source === 'resource' ? db.resources : db.customers
  const people = (await table.toArray()).filter((p) => !p.deleted)
  const duplicate = findDuplicatePerson(people, input)
  if (duplicate) return duplicate
  return createRecord(personCollection(source), {
    name: input.name.trim(),
    organization: input.organization?.trim() ?? '',
    title: input.title?.trim() ?? '',
    phone: input.phone?.trim() ?? '',
    email: input.email?.trim() ?? '',
    note: input.note?.trim() ?? '',
  })
}

/** 删除档案并解除其在所有项目里的引用：团队成员 / 相关方、负责人、会议参会人与行动项负责人 */
export async function deletePersonCascade(source: PersonSource, personId: string): Promise<void> {
  const ts = Date.now()
  const profileTable = source === 'resource' ? db.resources : db.customers
  await db.transaction(
    'rw',
    [
      db.resources,
      db.customers,
      db.teamMembers,
      db.stakeholders,
      db.scopeNodes,
      db.scheduleItems,
      db.risks,
      db.issues,
      db.meetings,
    ],
    async () => {
      const person = await profileTable.get(personId)
      if (person) await profileTable.put({ ...person, deleted: true, updatedAt: ts })

      const liveTeam = (await db.teamMembers.where('personId').equals(personId).toArray()).filter(
        (row) => !row.deleted,
      )
      if (liveTeam.length) {
        await db.teamMembers.bulkPut(
          liveTeam.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
        )
      }
      const liveStakeholders = (
        await db.stakeholders.where('personId').equals(personId).toArray()
      ).filter((row) => !row.deleted)
      if (liveStakeholders.length) {
        await db.stakeholders.bulkPut(
          liveStakeholders.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
        )
      }

      const liveScope = (await db.scopeNodes.toArray()).filter(
        (row) => !row.deleted && row.ownerId === personId,
      )
      if (liveScope.length) {
        await db.scopeNodes.bulkPut(
          liveScope.map((row) => ({ ...row, ownerId: null, updatedAt: ts })),
        )
      }
      const liveSchedule = (await db.scheduleItems.toArray()).filter(
        (row) => !row.deleted && row.ownerId === personId,
      )
      if (liveSchedule.length) {
        await db.scheduleItems.bulkPut(
          liveSchedule.map((row) => ({ ...row, ownerId: null, updatedAt: ts })),
        )
      }
      const liveRisks = (await db.risks.toArray()).filter(
        (row) => !row.deleted && row.ownerId === personId,
      )
      if (liveRisks.length) {
        await db.risks.bulkPut(liveRisks.map((row) => ({ ...row, ownerId: null, updatedAt: ts })))
      }
      const liveIssues = (await db.issues.toArray()).filter(
        (row) => !row.deleted && row.ownerId === personId,
      )
      if (liveIssues.length) {
        await db.issues.bulkPut(liveIssues.map((row) => ({ ...row, ownerId: null, updatedAt: ts })))
      }

      const liveMeetings = (await db.meetings.toArray()).filter((row) => !row.deleted)
      const updatedMeetings = liveMeetings.flatMap((meeting) => {
        const next = removePersonFromMeeting(meeting, personId)
        return next ? [{ ...next, updatedAt: ts }] : []
      })
      if (updatedMeetings.length) await db.meetings.bulkPut(updatedMeetings)
    },
  )
  emitDataChanged()
}

/* ------------------------------- 本地设置 ------------------------------- */

export async function getLocalSettings(): Promise<LocalSettings> {
  const stored = await db.localSettings.get('app')
  if (!stored) return { ...DEFAULT_SETTINGS }
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    ai: { ...DEFAULT_AI_CONFIG, ...(stored.ai ?? {}) },
    sync: { ...DEFAULT_SYNC_CONFIG, ...(stored.sync ?? {}) },
  }
}

export async function saveLocalSettings(
  patch: Partial<Omit<LocalSettings, 'ai' | 'sync'>> & {
    ai?: Partial<AIConfig>
    sync?: Partial<SyncConfig>
  },
): Promise<LocalSettings> {
  const current = await getLocalSettings()
  const next: LocalSettings = {
    ...current,
    ...patch,
    key: 'app',
    ai: { ...current.ai, ...(patch.ai ?? {}) },
    sync: { ...current.sync, ...(patch.sync ?? {}) },
  }
  await db.localSettings.put(next)
  return next
}

/* ------------------------------- 初始模板 ------------------------------- */

export const DEFAULT_TEMPLATES: Array<Pick<Template, 'name' | 'category' | 'content'>> = [
  {
    name: '标准会议纪要',
    category: 'meeting',
    content: `## 会议主题

## 会议时间

## 参会人

## 会议纪要
1.
2.

## 待办事项
- [ ] 事项内容｜负责人｜截止日期
`,
  },
  {
    name: '项目复盘四问',
    category: 'retrospective',
    content: `## 做得好的地方
-

## 踩坑与不足
-

## 改进措施
-

## 可复用经验
-
`,
  },
  {
    name: '交付物验收清单',
    category: 'acceptance',
    content: `## 验收范围

## 验收检查项
- [ ] 功能完整性符合需求范围
- [ ] 文档齐全（部署文档 / 操作手册 / 接口文档）
- [ ] 关键流程演示通过
- [ ] 遗留问题与风险已确认
- [ ] 客户/相关方签字确认

## 验收结论
- 通过 / 有条件通过 / 不通过
`,
  },
  {
    name: '风险登记表',
    category: 'risk',
    content: `| 风险描述 | 影响等级 | 应对措施 | 负责人 | 状态 |
| --- | --- | --- | --- | --- |
|  | 高/中/低 |  |  | 开放 |
`,
  },
]

export async function ensureSeeded(): Promise<void> {
  const settings = await getLocalSettings()
  if (!settings.seeded) {
    const existing = await db.templates.count()
    if (existing === 0) {
      const ts = Date.now()
      await db.templates.bulkPut(
        DEFAULT_TEMPLATES.map((tpl, index) => ({
          ...tpl,
          id: uid(),
          createdAt: ts + index,
          updatedAt: ts + index,
          deleted: false,
        })),
      )
    }
    await saveLocalSettings({ seeded: true })
  }
}

/** 手动待办辅助：新增一条手动待办 */
export async function addManualTodo(
  title: string,
  dueDate = '',
  priority: PersonalTodo['priority'] = 'medium',
) {
  return createRecord('personalTodos', {
    title: title.trim(),
    done: false,
    dueDate,
    priority,
    note: '',
  })
}

/** 生成项目默认日期范围 */
export function defaultProjectDates(): { startDate: string; endDate: string } {
  const start = todayISO()
  const endDate = new Date()
  endDate.setDate(endDate.getDate() + 30)
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    startDate: start,
    endDate: `${endDate.getFullYear()}-${pad(endDate.getMonth() + 1)}-${pad(endDate.getDate())}`,
  }
}
