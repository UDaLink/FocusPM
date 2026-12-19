import Dexie, { type Table } from 'dexie'
import type {
  AIConversation,
  ArchiveItem,
  Deliverable,
  FileBlob,
  Issue,
  LocalSettings,
  ManualEvent,
  Meeting,
  OperationLog,
  PersonProfile,
  PersonalTodo,
  Project,
  ProjectResource,
  Retrospective,
  Risk,
  ScheduleItem,
  ScopeNode,
  Stakeholder,
  TeamMember,
  TableField,
  TablePreference,
  Template,
} from '@/types/models'

export const V1_STORES = {
  projects: 'id, updatedAt, status, pinned',
  scopeNodes: 'id, projectId, parentId, updatedAt, deleted',
  scheduleItems: 'id, projectId, planType, updatedAt, deleted',
  teamMembers: 'id, projectId, personId, updatedAt, deleted',
  stakeholders: 'id, projectId, personId, updatedAt, deleted',
  meetings: 'id, projectId, updatedAt, deleted',
  risks: 'id, projectId, status, updatedAt, deleted',
  issues: 'id, projectId, status, updatedAt, deleted',
  deliverables: 'id, projectId, status, updatedAt, deleted',
  projectResources: 'id, projectId, type, updatedAt, deleted',
  retrospectives: 'id, projectId, updatedAt, deleted',
  people: 'id, updatedAt, deleted',
  archiveItems: 'id, projectId, updatedAt, deleted',
  templates: 'id, category, updatedAt, deleted',
  personalTodos: 'id, done, updatedAt, deleted',
  manualEvents: 'id, date, updatedAt, deleted',
  aiConversations: 'id, updatedAt, deleted',
  operationLogs: 'id, updatedAt, deleted',
  fileBlobs: 'id, updatedAt',
  syncSnapshots: 'id, createdAt',
  localSettings: 'key',
  tablePreferences: 'id, updatedAt, deleted',
}

type MigrationRow = { id: string; updatedAt?: number; deleted?: boolean } & Record<string, any>

/**
 * v2：人员库拆分为资源中心（resources）与客户中心（customers）两个独立档案库。
 * 按要求不迁移历史人员：旧档案随 people 表一起移除，并一次性清理所有项目里的人员引用。
 * 引用记录保留软删除墓碑 / 更新后的 updatedAt，确保清理结果能通过云同步覆盖其他设备。
 */
async function clearLegacyPersonReferences(tx: {
  table: (name: string) => {
    toArray: () => Promise<MigrationRow[]>
    bulkPut: (rows: MigrationRow[]) => Promise<unknown>
  }
}): Promise<void> {
  const ts = Date.now()
  const softDeleteAllLive = async (tableName: 'teamMembers' | 'stakeholders') => {
    const table = tx.table(tableName)
    const rows = await table.toArray()
    const live = rows.filter((row) => !row.deleted)
    if (live.length > 0) {
      await table.bulkPut(live.map((row) => ({ ...row, deleted: true, updatedAt: ts })))
    }
  }
  await softDeleteAllLive('teamMembers')
  await softDeleteAllLive('stakeholders')

  for (const tableName of ['scopeNodes', 'scheduleItems', 'risks', 'issues'] as const) {
    const table = tx.table(tableName)
    const rows = await table.toArray()
    const cleared = rows
      .filter((row) => !row.deleted && row.ownerId)
      .map((row) => ({ ...row, ownerId: null, updatedAt: ts }))
    if (cleared.length > 0) await table.bulkPut(cleared)
  }

  const meetingsTable = tx.table('meetings')
  const meetings = await meetingsTable.toArray()
  const clearedMeetings = meetings.flatMap((row) => {
    if (row.deleted) return []
    const attendeeIds = Array.isArray(row.attendeeIds) ? row.attendeeIds : []
    const actionItems = Array.isArray(row.actionItems) ? row.actionItems : []
    let changed = attendeeIds.length > 0
    const nextActionItems = actionItems.map((item: MigrationRow) => {
      if (!item || !item.ownerId) return item
      changed = true
      return { ...item, ownerId: null }
    })
    if (!changed) return []
    return [{ ...row, attendeeIds: [], actionItems: nextActionItems, updatedAt: ts }]
  })
  if (clearedMeetings.length > 0) await meetingsTable.bulkPut(clearedMeetings)
}

export class FocusPMDatabase extends Dexie {
  projects!: Table<Project, string>
  scopeNodes!: Table<ScopeNode, string>
  scheduleItems!: Table<ScheduleItem, string>
  teamMembers!: Table<TeamMember, string>
  stakeholders!: Table<Stakeholder, string>
  meetings!: Table<Meeting, string>
  risks!: Table<Risk, string>
  issues!: Table<Issue, string>
  deliverables!: Table<Deliverable, string>
  projectResources!: Table<ProjectResource, string>
  retrospectives!: Table<Retrospective, string>
  resources!: Table<PersonProfile, string>
  customers!: Table<PersonProfile, string>
  archiveItems!: Table<ArchiveItem, string>
  templates!: Table<Template, string>
  personalTodos!: Table<PersonalTodo, string>
  manualEvents!: Table<ManualEvent, string>
  aiConversations!: Table<AIConversation, string>
  operationLogs!: Table<OperationLog, string>
  tableFields!: Table<TableField, string>
  tablePreferences!: Table<TablePreference, string>
  fileBlobs!: Table<FileBlob, string>
  syncSnapshots!: Table<SyncSnapshot, string>
  localSettings!: Table<LocalSettings, string>

  constructor(name = 'focuspm') {
    super(name)
    this.version(1).stores(V1_STORES)
    this.version(2)
      .stores({
        ...V1_STORES,
        people: null,
        resources: 'id, updatedAt, deleted',
        customers: 'id, updatedAt, deleted',
      })
      .upgrade(async (tx) => {
        await clearLegacyPersonReferences(
          tx as unknown as {
            table: (name: string) => {
              toArray: () => Promise<MigrationRow[]>
              bulkPut: (rows: MigrationRow[]) => Promise<unknown>
            }
          },
        )
      })
    // v3：新增可同步的表格布局偏好（列宽、显隐、排序）
    this.version(3).stores({
      ...V1_STORES,
      people: null,
      resources: 'id, updatedAt, deleted',
      customers: 'id, updatedAt, deleted',
      tablePreferences: 'id, updatedAt, deleted',
    })
    // v4：新增可同步的自定义列定义（项目私有 / 全站共享 / 全站系统列）
    this.version(4).stores({
      ...V1_STORES,
      people: null,
      resources: 'id, updatedAt, deleted',
      customers: 'id, updatedAt, deleted',
      tableFields: 'id, tableFamily, projectId, updatedAt, deleted',
      tablePreferences: 'id, updatedAt, deleted',
    })
  }
}

export interface SyncSnapshot {
  id: string
  createdAt: number
  data: string
}

export const db = new FocusPMDatabase()
