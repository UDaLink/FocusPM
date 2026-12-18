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
  Person,
  PersonalTodo,
  Project,
  ProjectResource,
  Retrospective,
  Risk,
  ScheduleItem,
  ScopeNode,
  Stakeholder,
  TeamMember,
  Template,
} from '@/types/models'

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
  people!: Table<Person, string>
  archiveItems!: Table<ArchiveItem, string>
  templates!: Table<Template, string>
  personalTodos!: Table<PersonalTodo, string>
  manualEvents!: Table<ManualEvent, string>
  aiConversations!: Table<AIConversation, string>
  operationLogs!: Table<OperationLog, string>
  fileBlobs!: Table<FileBlob, string>
  syncSnapshots!: Table<SyncSnapshot, string>
  localSettings!: Table<LocalSettings, string>

  constructor(name = 'focuspm') {
    super(name)
    this.version(1).stores({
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
    })
  }
}

export interface SyncSnapshot {
  id: string
  createdAt: number
  data: string
}

export const db = new FocusPMDatabase()