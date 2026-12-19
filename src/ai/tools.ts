import { db } from '@/db/db'
import {
  COLLECTION_ENTITY_LABELS,
  type ChangeItem,
  type ChangeSet,
  type SyncCollection,
} from '@/types/models'
import { todayISO, uid } from '@/lib/utils'
import type { AIContextInfo } from './prompt'

export const AI_ENTITIES = [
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
] as const

export type AIEntity = (typeof AI_ENTITIES)[number]

export const PROJECT_SCOPED_ENTITIES: AIEntity[] = [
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
]

const FIELD_WHITELIST: Record<AIEntity, string[]> = {
  projects: ['name', 'description', 'status', 'startDate', 'endDate', 'pinned'],
  scopeNodes: [
    'projectId',
    'parentId',
    'order',
    'name',
    'description',
    'priority',
    'status',
    'ownerId',
    'deliverableId',
  ],
  scheduleItems: [
    'projectId',
    'planType',
    'parentId',
    'order',
    'name',
    'startDate',
    'endDate',
    'status',
    'progress',
    'ownerId',
    'dependencies',
    'linkId',
  ],
  teamMembers: ['projectId', 'personId', 'role', 'duty', 'note'],
  stakeholders: ['projectId', 'personId', 'identity', 'matters', 'notes'],
  meetings: ['projectId', 'title', 'date', 'attendeeIds', 'minutes', 'actionItems'],
  risks: ['projectId', 'description', 'impact', 'measure', 'status', 'ownerId', 'dueDate'],
  issues: ['projectId', 'description', 'ownerId', 'dueDate', 'solution', 'status'],
  deliverables: [
    'projectId',
    'name',
    'stage',
    'acceptanceCriteria',
    'plannedDate',
    'actualDate',
    'status',
    'resourceId',
  ],
  projectResources: [
    'projectId',
    'type',
    'name',
    'username',
    'password',
    'url',
    'note',
    'deliverableId',
  ],
  retrospectives: ['projectId', 'good', 'bad', 'improvements', 'reusable'],
  resources: ['name', 'organization', 'title', 'phone', 'email', 'note'],
  customers: ['name', 'organization', 'title', 'phone', 'email', 'note'],
  archiveItems: [
    'projectId',
    'type',
    'name',
    'link',
    'note',
    'tags',
    'fileName',
    'fileMime',
    'fileSize',
  ],
  templates: ['name', 'category', 'content'],
  personalTodos: ['title', 'done', 'dueDate', 'priority', 'note'],
  manualEvents: ['title', 'date', 'startTime', 'endTime', 'note'],
}

function pickFields(entity: AIEntity, data: Record<string, unknown>): Record<string, unknown> {
  const allowed = FIELD_WHITELIST[entity]
  const result: Record<string, unknown> = {}
  for (const key of allowed) {
    if (data[key] !== undefined) result[key] = data[key]
  }
  return result
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string'
    ? value
    : value === undefined || value === null
      ? fallback
      : String(value)
}

export function recordTitle(
  entity: AIEntity | SyncCollection,
  record: Record<string, unknown> | null | undefined,
): string {
  if (!record) return ''
  const candidates = ['name', 'title', 'description', 'content']
  for (const key of candidates) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 40)
  }
  return COLLECTION_ENTITY_LABELS[entity as SyncCollection] ?? '记录'
}

const ENTITY_ENUM = [...AI_ENTITIES] as unknown as string[]

export const AI_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'query_data',
      description:
        '查询 FocusPM 中的数据（自动排除已删除记录）。可按 id、projectId、关键词过滤，返回 JSON 数组。',
      parameters: {
        type: 'object',
        properties: {
          entity: { type: 'string', enum: ENTITY_ENUM, description: '数据集合名称' },
          id: { type: 'string', description: '按记录 id 精确查询（可选）' },
          projectId: { type: 'string', description: '按项目 id 过滤（可选）' },
          keyword: { type: 'string', description: '关键词模糊过滤（可选）' },
          limit: { type: 'number', description: '最多返回条数，默认 50，最大 200' },
        },
        required: ['entity'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_record',
      description:
        '新增一条记录并加入待确认变更集。只传要填写的字段；返回新记录的 id（可用于同一轮后续关联）。',
      parameters: {
        type: 'object',
        properties: {
          entity: { type: 'string', enum: ENTITY_ENUM },
          data: {
            type: 'object',
            description: '字段键值对，字段名必须严格遵守系统提示中的定义',
            additionalProperties: true,
          },
        },
        required: ['entity', 'data'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_record',
      description:
        '修改一条已有记录（或同一轮中刚创建待确认的记录），只传要变更的字段，加入待确认变更集。',
      parameters: {
        type: 'object',
        properties: {
          entity: { type: 'string', enum: ENTITY_ENUM },
          id: { type: 'string', description: '要修改的记录 id' },
          data: { type: 'object', description: '要修改的字段', additionalProperties: true },
        },
        required: ['entity', 'id', 'data'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_record',
      description: '删除一条记录（加入待确认变更集，在用户确认前不会真正删除）。',
      parameters: {
        type: 'object',
        properties: {
          entity: { type: 'string', enum: ENTITY_ENUM },
          id: { type: 'string', description: '要删除的记录 id' },
        },
        required: ['entity', 'id'],
      },
    },
  },
]

export class ChangeSetBuilder {
  items: ChangeItem[] = []

  private findPendingCreate(entity: AIEntity, id: string): ChangeItem | undefined {
    return this.items.find(
      (item) => item.collection === entity && item.recordId === id && item.kind === 'create',
    )
  }

  private findPendingUpdate(entity: AIEntity, id: string): ChangeItem | undefined {
    return this.items.find(
      (item) => item.collection === entity && item.recordId === id && item.kind === 'update',
    )
  }

  private async existsPendingOrLive(entity: AIEntity, id: string): Promise<boolean> {
    if (this.findPendingCreate(entity, id)) return true
    const row = await db.table(entity).get(id)
    return Boolean(row && !(row as { deleted?: boolean }).deleted)
  }

  async addCreate(
    entity: AIEntity,
    rawData: Record<string, unknown>,
    context: AIContextInfo,
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const data = pickFields(entity, rawData)
    const now = Date.now()

    // 项目内实体补齐 projectId 并校验
    if (PROJECT_SCOPED_ENTITIES.includes(entity)) {
      const projectId = asString(data.projectId) || context.currentProjectId || ''
      if (!projectId)
        return {
          ok: false,
          error: `创建${COLLECTION_ENTITY_LABELS[entity]}需要 projectId（当前不在具体项目页面）`,
        }
      if (!(await this.existsPendingOrLive('projects', projectId))) {
        return { ok: false, error: `项目不存在：${projectId}` }
      }
      data.projectId = projectId
    }

    switch (entity) {
      case 'projects':
        if (!asString(data.name).trim()) return { ok: false, error: '项目名称 name 不能为空' }
        data.name = asString(data.name).trim()
        data.description = asString(data.description)
        data.status = pickEnum(data.status, ['active', 'completed', 'paused'], 'active')
        data.startDate = asString(data.startDate) || todayISO()
        data.endDate = asString(data.endDate) || data.startDate
        data.pinned = Boolean(data.pinned)
        break
      case 'scopeNodes':
        if (!asString(data.name).trim()) return { ok: false, error: '范围节点名称 name 不能为空' }
        data.name = asString(data.name).trim()
        data.description = asString(data.description)
        data.parentId = asString(data.parentId) || null
        data.priority = pickEnum(data.priority, ['high', 'medium', 'low'], 'medium')
        data.status = pickEnum(data.status, ['todo', 'doing', 'done'], 'todo')
        data.ownerId = asString(data.ownerId) || null
        data.deliverableId = asString(data.deliverableId) || null
        data.order = typeof data.order === 'number' ? data.order : now % 100000
        break
      case 'scheduleItems':
        if (!asString(data.name).trim()) return { ok: false, error: '任务名称 name 不能为空' }
        data.name = asString(data.name).trim()
        data.planType = pickEnum(data.planType, ['milestone', 'project', 'dev'], 'project')
        data.parentId = asString(data.parentId) || null
        data.startDate = asString(data.startDate) || todayISO()
        data.endDate = asString(data.endDate) || data.startDate
        data.status = pickEnum(data.status, ['todo', 'doing', 'done'], 'todo')
        data.progress =
          typeof data.progress === 'number'
            ? Math.min(100, Math.max(0, Math.round(data.progress)))
            : 0
        data.ownerId = asString(data.ownerId) || null
        data.dependencies = Array.isArray(data.dependencies) ? data.dependencies.map(String) : []
        data.linkId = asString(data.linkId) || null
        data.order = typeof data.order === 'number' ? data.order : now % 100000
        break
      case 'teamMembers':
        if (!asString(data.personId))
          return { ok: false, error: '团队成员需要 personId（请先查询或创建资源档案 resources）' }
        if (!(await this.existsPendingOrLive('resources', asString(data.personId)))) {
          return { ok: false, error: `资源档案不存在：${String(data.personId)}` }
        }
        data.role = asString(data.role)
        data.duty = asString(data.duty)
        data.note = asString(data.note)
        break
      case 'stakeholders':
        if (!asString(data.personId))
          return { ok: false, error: '相关方需要 personId（请先查询或创建客户档案 customers）' }
        if (!(await this.existsPendingOrLive('customers', asString(data.personId)))) {
          return { ok: false, error: `客户档案不存在：${String(data.personId)}` }
        }
        data.identity = pickEnum(
          data.identity,
          ['client', 'supplier', 'partner', 'other'],
          'client',
        )
        data.matters = asString(data.matters)
        data.notes = asString(data.notes)
        break
      case 'meetings':
        if (!asString(data.title).trim()) return { ok: false, error: '会议主题 title 不能为空' }
        data.title = asString(data.title).trim()
        data.date = asString(data.date) || `${todayISO()}T09:00`
        data.attendeeIds = Array.isArray(data.attendeeIds) ? data.attendeeIds.map(String) : []
        data.minutes = asString(data.minutes)
        data.actionItems = Array.isArray(data.actionItems)
          ? (data.actionItems as Array<Record<string, unknown>>).map((item) => ({
              id: asString(item.id) || uid(),
              content: asString(item.content),
              ownerId: asString(item.ownerId) || null,
              dueDate: asString(item.dueDate),
              status: pickEnum(item.status, ['todo', 'doing', 'done'], 'todo'),
              note: asString(item.note),
            }))
          : []
        break
      case 'risks':
        if (!asString(data.description).trim())
          return { ok: false, error: '风险描述 description 不能为空' }
        data.description = asString(data.description).trim()
        data.impact = pickEnum(data.impact, ['high', 'medium', 'low'], 'medium')
        data.measure = asString(data.measure)
        data.status = pickEnum(data.status, ['open', 'mitigating', 'closed'], 'open')
        data.ownerId = asString(data.ownerId) || null
        data.dueDate = asString(data.dueDate)
        break
      case 'issues':
        if (!asString(data.description).trim())
          return { ok: false, error: '问题描述 description 不能为空' }
        data.description = asString(data.description).trim()
        data.ownerId = asString(data.ownerId) || null
        data.dueDate = asString(data.dueDate)
        data.solution = asString(data.solution)
        data.status = pickEnum(data.status, ['open', 'in_progress', 'resolved', 'closed'], 'open')
        break
      case 'deliverables':
        if (!asString(data.name).trim()) return { ok: false, error: '交付物名称 name 不能为空' }
        data.name = asString(data.name).trim()
        data.stage = asString(data.stage)
        data.acceptanceCriteria = asString(data.acceptanceCriteria)
        data.plannedDate = asString(data.plannedDate)
        data.actualDate = asString(data.actualDate)
        data.status = pickEnum(data.status, ['todo', 'doing', 'accepting', 'accepted'], 'todo')
        data.resourceId = asString(data.resourceId) || null
        break
      case 'projectResources':
        if (!asString(data.name).trim()) return { ok: false, error: '项目资料名称 name 不能为空' }
        data.name = asString(data.name).trim()
        data.type = pickEnum(data.type, ['account', 'link', 'note'], 'link')
        data.username = asString(data.username)
        data.password = asString(data.password)
        data.url = asString(data.url)
        data.note = asString(data.note)
        data.deliverableId = asString(data.deliverableId) || null
        break
      case 'retrospectives': {
        const existing = (
          await db.retrospectives.where('projectId').equals(asString(data.projectId)).toArray()
        ).find((item) => !item.deleted)
        if (existing) {
          return {
            ok: false,
            error: `该项目已存在复盘记录（id: ${existing.id}），请改用 update_record 修改`,
          }
        }
        data.good = asString(data.good)
        data.bad = asString(data.bad)
        data.improvements = asString(data.improvements)
        data.reusable = asString(data.reusable)
        break
      }
      case 'resources':
      case 'customers': {
        const label = COLLECTION_ENTITY_LABELS[entity]
        if (!asString(data.name).trim()) return { ok: false, error: `${label}姓名 name 不能为空` }
        data.name = asString(data.name).trim()
        data.organization = asString(data.organization)
        data.title = asString(data.title)
        data.phone = asString(data.phone)
        data.email = asString(data.email)
        data.note = asString(data.note)
        break
      }
      case 'archiveItems':
        if (asString(data.type) === 'file') {
          return {
            ok: false,
            error: 'AI 不能创建文件类型归档资料（原件由用户手动上传），请使用 type: link',
          }
        }
        if (!asString(data.name).trim()) return { ok: false, error: '归档资料名称 name 不能为空' }
        data.type = 'link'
        data.name = asString(data.name).trim()
        data.link = asString(data.link)
        data.note = asString(data.note)
        data.tags = Array.isArray(data.tags) ? data.tags.map(String) : []
        data.projectId = asString(data.projectId) || null
        data.fileName = ''
        data.fileMime = ''
        data.fileSize = 0
        break
      case 'templates':
        if (!asString(data.name).trim()) return { ok: false, error: '模板名称 name 不能为空' }
        data.name = asString(data.name).trim()
        data.category = pickEnum(
          data.category,
          ['meeting', 'retrospective', 'acceptance', 'risk', 'other'],
          'other',
        )
        data.content = asString(data.content)
        break
      case 'personalTodos':
        if (!asString(data.title).trim()) return { ok: false, error: '待办标题 title 不能为空' }
        data.title = asString(data.title).trim()
        data.done = Boolean(data.done)
        data.dueDate = asString(data.dueDate)
        data.priority = pickEnum(data.priority, ['high', 'medium', 'low'], 'medium')
        data.note = asString(data.note)
        break
      case 'manualEvents':
        if (!asString(data.title).trim()) return { ok: false, error: '日程标题 title 不能为空' }
        data.title = asString(data.title).trim()
        data.date = asString(data.date) || todayISO()
        data.startTime = asString(data.startTime)
        data.endTime = asString(data.endTime)
        data.note = asString(data.note)
        break
    }

    const id = uid()
    const after = { ...data, id, createdAt: now, updatedAt: now, deleted: false }
    const item: ChangeItem = {
      id: uid(),
      kind: 'create',
      collection: entity,
      recordId: id,
      label: `${COLLECTION_ENTITY_LABELS[entity]}「${recordTitle(entity, after)}」`,
      before: null,
      after,
      selected: true,
    }
    this.items.push(item)
    return { ok: true, id }
  }

  async addUpdate(
    entity: AIEntity,
    id: string,
    rawData: Record<string, unknown>,
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    if (!id) return { ok: false, error: 'update_record 需要 id' }
    const patch = pickFields(entity, rawData)
    if (Object.keys(patch).length === 0) return { ok: false, error: '没有可修改的字段' }

    const pendingCreate = this.findPendingCreate(entity, id)
    if (pendingCreate && pendingCreate.after) {
      pendingCreate.after = { ...pendingCreate.after, ...patch }
      pendingCreate.label = `${COLLECTION_ENTITY_LABELS[entity]}「${recordTitle(entity, pendingCreate.after)}」`
      return { ok: true, id }
    }

    const pendingUpdate = this.findPendingUpdate(entity, id)
    if (pendingUpdate && pendingUpdate.after) {
      pendingUpdate.after = { ...pendingUpdate.after, ...patch }
      pendingUpdate.label = `${COLLECTION_ENTITY_LABELS[entity]}「${recordTitle(entity, pendingUpdate.after)}」`
      return { ok: true, id }
    }

    const existing = (await db.table(entity).get(id)) as Record<string, unknown> | undefined
    if (!existing || existing.deleted)
      return { ok: false, error: `${COLLECTION_ENTITY_LABELS[entity]}不存在：${id}` }
    const now = Date.now()
    const after = { ...existing, ...patch, id, updatedAt: now }
    const item: ChangeItem = {
      id: uid(),
      kind: 'update',
      collection: entity,
      recordId: id,
      label: `${COLLECTION_ENTITY_LABELS[entity]}「${recordTitle(entity, after)}」`,
      before: existing,
      after,
      selected: true,
    }
    this.items.push(item)
    return { ok: true, id }
  }

  async addDelete(
    entity: AIEntity,
    id: string,
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    if (!id) return { ok: false, error: 'delete_record 需要 id' }
    const pendingCreateIndex = this.items.findIndex(
      (item) => item.collection === entity && item.recordId === id && item.kind === 'create',
    )
    if (pendingCreateIndex >= 0) {
      this.items.splice(pendingCreateIndex, 1)
      return { ok: true, id }
    }
    const pendingDelete = this.items.find(
      (item) => item.collection === entity && item.recordId === id && item.kind === 'delete',
    )
    if (pendingDelete) return { ok: true, id }

    const pendingUpdateIndex = this.items.findIndex(
      (item) => item.collection === entity && item.recordId === id && item.kind === 'update',
    )
    if (pendingUpdateIndex >= 0) {
      const before = this.items[pendingUpdateIndex].before
      this.items.splice(pendingUpdateIndex, 1)
      this.items.push({
        id: uid(),
        kind: 'delete',
        collection: entity,
        recordId: id,
        label: `${COLLECTION_ENTITY_LABELS[entity]}「${recordTitle(entity, before)}」`,
        before,
        after: null,
        selected: true,
      })
      return { ok: true, id }
    }

    const existing = (await db.table(entity).get(id)) as Record<string, unknown> | undefined
    if (!existing || existing.deleted)
      return { ok: false, error: `${COLLECTION_ENTITY_LABELS[entity]}不存在：${id}` }
    this.items.push({
      id: uid(),
      kind: 'delete',
      collection: entity,
      recordId: id,
      label: `${COLLECTION_ENTITY_LABELS[entity]}「${recordTitle(entity, existing)}」`,
      before: existing,
      after: null,
      selected: true,
    })
    return { ok: true, id }
  }

  build(summary: string): ChangeSet | null {
    if (this.items.length === 0) return null
    return {
      id: uid(),
      summary: summary || 'AI 生成的变更',
      items: this.items,
      status: 'pending',
    }
  }
}

async function queryData(args: Record<string, unknown>): Promise<string> {
  const entity = String(args.entity ?? '') as AIEntity
  if (!(AI_ENTITIES as readonly string[]).includes(entity)) {
    return JSON.stringify({ error: `不支持的 entity：${entity}` })
  }
  const limit = Math.min(200, Math.max(1, typeof args.limit === 'number' ? args.limit : 50))
  let rows = (await db.table(entity).toArray()) as Array<Record<string, unknown>>
  rows = rows.filter((row) => !row.deleted)
  if (typeof args.id === 'string' && args.id) {
    rows = rows.filter((row) => row.id === args.id)
  }
  if (typeof args.projectId === 'string' && args.projectId) {
    if (entity === 'projects') rows = rows.filter((row) => row.id === args.projectId)
    else rows = rows.filter((row) => row.projectId === args.projectId)
  }
  if (typeof args.keyword === 'string' && args.keyword.trim()) {
    const keyword = args.keyword.trim().toLowerCase()
    rows = rows.filter((row) => JSON.stringify(row).toLowerCase().includes(keyword))
  }
  rows.sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))
  return JSON.stringify({ count: rows.length, records: rows.slice(0, limit) })
}

export async function executeTool(
  name: string,
  rawArgs: string,
  builder: ChangeSetBuilder,
  context: AIContextInfo,
): Promise<string> {
  let args: Record<string, unknown>
  try {
    args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {}
  } catch {
    return JSON.stringify({ ok: false, error: '工具参数不是合法 JSON' })
  }

  if (name === 'query_data') return queryData(args)

  const entity = String(args.entity ?? '') as AIEntity
  if (!(AI_ENTITIES as readonly string[]).includes(entity)) {
    return JSON.stringify({ ok: false, error: `不支持的 entity：${entity}` })
  }

  if (name === 'create_record') {
    const data = (args.data ?? {}) as Record<string, unknown>
    const result = await builder.addCreate(entity, data, context)
    return JSON.stringify(
      result.ok ? { ...result, queued: true, message: '已加入待确认变更集' } : result,
    )
  }
  if (name === 'update_record') {
    const result = await builder.addUpdate(
      entity,
      String(args.id ?? ''),
      (args.data ?? {}) as Record<string, unknown>,
    )
    return JSON.stringify(
      result.ok ? { ...result, queued: true, message: '已加入待确认变更集' } : result,
    )
  }
  if (name === 'delete_record') {
    const result = await builder.addDelete(entity, String(args.id ?? ''))
    return JSON.stringify(
      result.ok ? { ...result, queued: true, message: '已加入待确认变更集' } : result,
    )
  }
  return JSON.stringify({ ok: false, error: `未知工具：${name}` })
}
