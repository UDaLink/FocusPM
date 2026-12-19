/** 全局枚举与基础类型 */

export type Priority = 'high' | 'medium' | 'low'
export type ProjectStatus = 'active' | 'completed' | 'paused'
export type ScopeStatus = 'todo' | 'doing' | 'done'
export type PlanType = 'milestone' | 'project' | 'dev'
export type ScheduleStatus = 'todo' | 'doing' | 'done'
export type ActionStatus = 'todo' | 'doing' | 'done'
export type RiskImpact = 'high' | 'medium' | 'low'
export type RiskStatus = 'open' | 'mitigating' | 'closed'
export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed'
export type DeliverableStatus = 'todo' | 'doing' | 'accepting' | 'accepted'
export type ResourceType = 'account' | 'link' | 'note'
export type StakeholderType = 'client' | 'supplier' | 'partner' | 'other'
export type TemplateCategory = 'meeting' | 'retrospective' | 'acceptance' | 'risk' | 'other'

/** 所有参与同步的记录都带有的元字段；deleted 为软删除墓碑 */
export interface SyncRecord {
  id: string
  createdAt: number
  updatedAt: number
  deleted?: boolean
  /** 自定义列的值：列 ID -> 值；由表格列定义驱动，随行记录一起同步 */
  customValues?: Record<string, unknown>
}

export interface Project extends SyncRecord {
  name: string
  description: string
  status: ProjectStatus
  startDate: string
  endDate: string
  pinned?: boolean
  lastVisitedAt?: number
}

export interface ScopeNode extends SyncRecord {
  projectId: string
  parentId: string | null
  order: number
  name: string
  description: string
  priority: Priority
  status: ScopeStatus
  ownerId: string | null
  deliverableId: string | null
}

export interface ScheduleItem extends SyncRecord {
  projectId: string
  planType: PlanType
  parentId: string | null
  order: number
  name: string
  startDate: string
  endDate: string
  status: ScheduleStatus
  progress: number
  ownerId: string | null
  dependencies: string[]
  /** 跨清单弱关联：项目计划任务 → 里程碑；开发计划任务 → 项目计划任务 */
  linkId: string | null
}

export interface TeamMember extends SyncRecord {
  projectId: string
  personId: string
  role: string
  duty: string
  note: string
}

export interface Stakeholder extends SyncRecord {
  projectId: string
  personId: string
  identity: StakeholderType
  matters: string
  notes: string
}

export interface MeetingActionItem {
  id: string
  content: string
  ownerId: string | null
  dueDate: string
  status: ActionStatus
  note: string
}

export interface Meeting extends SyncRecord {
  projectId: string
  title: string
  date: string
  attendeeIds: string[]
  minutes: string
  actionItems: MeetingActionItem[]
}

export interface Risk extends SyncRecord {
  projectId: string
  description: string
  impact: RiskImpact
  measure: string
  status: RiskStatus
  ownerId: string | null
  dueDate: string
}

export interface Issue extends SyncRecord {
  projectId: string
  description: string
  ownerId: string | null
  dueDate: string
  solution: string
  status: IssueStatus
}

export interface Deliverable extends SyncRecord {
  projectId: string
  name: string
  stage: string
  acceptanceCriteria: string
  plannedDate: string
  actualDate: string
  status: DeliverableStatus
  resourceId: string | null
}

export interface ProjectResource extends SyncRecord {
  projectId: string
  type: ResourceType
  name: string
  username: string
  password: string
  url: string
  note: string
  deliverableId: string | null
}

export interface Retrospective extends SyncRecord {
  projectId: string
  good: string
  bad: string
  improvements: string
  reusable: string
}

export interface PersonProfile extends SyncRecord {
  name: string
  organization: string
  title: string
  phone: string
  email: string
  note: string
}

/** 资源中心 / 客户中心：两个独立档案库，同一个人两边都有时各存一条 */
export type PersonSource = 'resource' | 'customer'

export interface ArchiveItem extends SyncRecord {
  projectId: string | null
  type: 'file' | 'link'
  name: string
  link: string
  note: string
  tags: string[]
  fileName: string
  fileMime: string
  fileSize: number
}

export interface FileBlob {
  id: string
  blob: Blob
  updatedAt: number
}

export interface Template extends SyncRecord {
  name: string
  category: TemplateCategory
  content: string
}

export interface PersonalTodo extends SyncRecord {
  title: string
  done: boolean
  dueDate: string
  priority: Priority
  note: string
}

export interface ManualEvent extends SyncRecord {
  title: string
  date: string
  startTime: string
  endTime: string
  note: string
}

/* ------------------------------- AI 相关类型 ------------------------------- */

export interface ChangeItem {
  id: string
  kind: 'create' | 'update' | 'delete'
  collection: SyncCollection
  recordId: string
  label: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  selected: boolean
}

export interface ChangeSet {
  id: string
  summary: string
  items: ChangeItem[]
  status: 'pending' | 'applied' | 'discarded' | 'undone'
  logId?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  attachments?: { name: string; kind: string }[]
  changeSet?: ChangeSet
  error?: string
}

export interface AIConversation extends SyncRecord {
  title: string
  messages: ChatMessage[]
}

export interface OperationChange {
  collection: SyncCollection
  recordId: string
  kind: 'create' | 'update' | 'delete'
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}

export interface OperationLog extends SyncRecord {
  source: 'ai'
  summary: string
  changes: OperationChange[]
  undone: boolean
  undoneAt?: number
}

/* ------------------------------- 本地设置类型 ------------------------------- */

export interface AIConfig {
  baseUrl: string
  apiKey: string
  chatModel: string
  visionModel: string
}

export interface SyncConfig {
  davUrl: string
  username: string
  appPassword: string
  rememberKey: boolean
  autoSync: boolean
}

export interface LocalSettings {
  key: 'app'
  ai: AIConfig
  sync: SyncConfig
  /** 仅当开启“记住此设备”时保存，用于免输入同步口令 */
  syncKeyBase64?: string
  syncSalt?: string
  syncKdfIterations?: number
  theme: 'light' | 'dark' | 'system'
  seeded?: boolean
  lastSyncAt?: number
  lastSyncStatus?: 'success' | 'error' | 'syncing'
  lastSyncError?: string
  /** 上次同步成功时各集合的远端 ETag，用于跳过未变化的集合下载 */
  syncETags?: Record<string, string>
  /** 上次同步读取各集合时的本地最大 updatedAt，用于判断本地是否有新改动 */
  syncVersions?: Record<string, number>
  /** 服务端是否支持 If-Match 条件写入（首次同步探测一次），支持时本机改动可 1 次往返完成同步 */
  syncIfMatch?: boolean
}

export const DEFAULT_AI_CONFIG: AIConfig = {
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  chatModel: 'deepseek-chat',
  visionModel: '',
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  davUrl: 'https://dav.jianguoyun.com/dav/',
  username: '',
  appPassword: '',
  rememberKey: false,
  autoSync: true,
}

export const DEFAULT_SETTINGS: LocalSettings = {
  key: 'app',
  ai: DEFAULT_AI_CONFIG,
  sync: DEFAULT_SYNC_CONFIG,
  theme: 'system',
}

export interface TableSortRule {
  id: string
  desc: boolean
}

/** 表格布局偏好：列宽、列显隐、排序，按页面 ID 记录并随云同步跨设备一致 */
export interface TablePreference extends SyncRecord {
  sizing: Record<string, number>
  visibility: Record<string, boolean>
  sorting: TableSortRule[]
  /** 列顺序（仅包含可重排列的列 ID）；未出现的列按默认顺序接在后面 */
  columnOrder?: string[]
}

export type CustomFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'multiSelect'
  | 'boolean'
  | 'personResource'
  | 'personCustomer'
  | 'personAny'

/**
 * 表格自定义列定义。
 * - projectId 为 null 且 shared 为 true：全站共享列（或全局表格的自定义列）
 * - projectId 有值且 shared 为 false：项目私有列
 * - isSystem 为 true：全站系统列，排在系统列区域并拥有与系统列同级的通用能力
 */
export interface TableField extends SyncRecord {
  tableFamily: string
  projectId: string | null
  shared: boolean
  isSystem: boolean
  name: string
  type: CustomFieldType
  options: string[]
  required: boolean
  defaultValue?: unknown
  order: number
  width?: number
}

/* ----------------------------- 可同步集合定义 ----------------------------- */

export const SYNC_COLLECTIONS = [
  'projects',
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
  'resources',
  'customers',
  'archiveItems',
  'templates',
  'personalTodos',
  'manualEvents',
  'aiConversations',
  'operationLogs',
  'tableFields',
  'tablePreferences',
] as const

export type SyncCollection = (typeof SYNC_COLLECTIONS)[number]

export const COLLECTION_LABELS: Record<SyncCollection, string> = {
  projects: '项目',
  scopeNodes: '范围节点',
  scheduleItems: '进度任务',
  teamMembers: '团队成员',
  stakeholders: '相关方',
  meetings: '会议',
  risks: '风险',
  issues: '问题',
  deliverables: '交付物',
  projectResources: '项目资料',
  retrospectives: '项目复盘',
  resources: '资源档案',
  customers: '客户档案',
  archiveItems: '归档资料',
  templates: '模板',
  personalTodos: '个人待办',
  manualEvents: '手动日程',
  aiConversations: 'AI 对话',
  operationLogs: '操作日志',
  tableFields: '表格列定义',
  tablePreferences: '表格布局',
}

/** 实体中文标签（用于 AI 工具与界面文案） */
export const COLLECTION_ENTITY_LABELS: Record<SyncCollection, string> = {
  projects: '项目',
  scopeNodes: '范围节点',
  scheduleItems: '进度任务',
  teamMembers: '团队成员',
  stakeholders: '相关方',
  meetings: '会议',
  risks: '风险',
  issues: '问题',
  deliverables: '交付物',
  projectResources: '项目资料',
  retrospectives: '项目复盘',
  resources: '资源档案',
  customers: '客户档案',
  archiveItems: '归档资料',
  templates: '模板',
  personalTodos: '个人待办',
  manualEvents: '手动日程',
  aiConversations: 'AI 对话',
  operationLogs: '操作日志',
  tableFields: '表格列定义',
  tablePreferences: '表格布局',
}
