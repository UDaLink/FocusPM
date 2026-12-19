import type {
  CustomFieldType,
  PersonSource,
  PlanType,
  SyncCollection,
  TableField,
} from '@/types/models'
import type { GridSelectOption } from './types'

export interface PersonLite {
  id: string
  name: string
  organization?: string
  source: PersonSource
}

export interface TableFamilyMeta {
  key: string
  label: string
  collection: SyncCollection | null
  projectScoped: boolean
  planType?: PlanType
}

export const TABLE_FAMILIES: Record<string, TableFamilyMeta> = {
  projects: { key: 'projects', label: '项目中心', collection: 'projects', projectScoped: false },
  resources: { key: 'resources', label: '资源中心', collection: 'resources', projectScoped: false },
  customers: { key: 'customers', label: '客户中心', collection: 'customers', projectScoped: false },
  archiveItems: { key: 'archiveItems', label: '资料中心 · 归档库', collection: 'archiveItems', projectScoped: false },
  templates: { key: 'templates', label: '资料中心 · 模板库', collection: 'templates', projectScoped: false },
  risks: { key: 'risks', label: '风险清单', collection: 'risks', projectScoped: true },
  issues: { key: 'issues', label: '问题清单', collection: 'issues', projectScoped: true },
  deliverables: { key: 'deliverables', label: '交付物清单', collection: 'deliverables', projectScoped: true },
  team: { key: 'team', label: '团队管理', collection: 'teamMembers', projectScoped: true },
  stakeholders: { key: 'stakeholders', label: '相关方管理', collection: 'stakeholders', projectScoped: true },
  meetings: { key: 'meetings', label: '会议纪要', collection: 'meetings', projectScoped: true },
  projectResources: { key: 'projectResources', label: '项目资料', collection: 'projectResources', projectScoped: true },
  retrospectives: { key: 'retrospectives', label: '项目复盘', collection: 'retrospectives', projectScoped: true },
  scope: { key: 'scope', label: '范围管理', collection: 'scopeNodes', projectScoped: true },
  'schedule:milestone': {
    key: 'schedule:milestone',
    label: '进度管理 · 里程碑计划',
    collection: 'scheduleItems',
    projectScoped: true,
    planType: 'milestone',
  },
  'schedule:project': {
    key: 'schedule:project',
    label: '进度管理 · 项目计划',
    collection: 'scheduleItems',
    projectScoped: true,
    planType: 'project',
  },
  'schedule:dev': {
    key: 'schedule:dev',
    label: '进度管理 · 开发计划',
    collection: 'scheduleItems',
    projectScoped: true,
    planType: 'dev',
  },
}

export function isKnownFamily(family: string): boolean {
  return Boolean(TABLE_FAMILIES[family])
}

export function isProjectScopedFamily(family: string): boolean {
  return Boolean(TABLE_FAMILIES[family]?.projectScoped)
}

export function tableIdForFamily(family: string, projectId?: string | null): string {
  switch (family) {
    case 'projects':
      return 'projects:all'
    case 'resources':
      return 'directory:resource'
    case 'customers':
      return 'directory:customer'
    case 'archiveItems':
      return 'archive:all'
    case 'templates':
      return 'templates:all'
    case 'risks':
    case 'issues':
    case 'deliverables':
    case 'stakeholders':
    case 'meetings':
    case 'projectResources':
    case 'retrospectives':
    case 'scope':
      return `project:${projectId ?? ''}:${family}`
    case 'team':
      return `project:${projectId ?? ''}:team`
    case 'schedule:milestone':
    case 'schedule:project':
    case 'schedule:dev':
      return `project:${projectId ?? ''}:schedule:${family.split(':')[1]}`
    default:
      return family
  }
}

/** AI 记录集合 -> 表格类型（进度任务需要根据 planType 确定） */
export function familyForEntity(
  entity: string,
  row?: { planType?: unknown; projectId?: unknown },
): string | null {
  switch (entity) {
    case 'projects':
      return 'projects'
    case 'resources':
      return 'resources'
    case 'customers':
      return 'customers'
    case 'archiveItems':
      return 'archiveItems'
    case 'templates':
      return 'templates'
    case 'risks':
      return 'risks'
    case 'issues':
      return 'issues'
    case 'deliverables':
      return 'deliverables'
    case 'teamMembers':
      return 'team'
    case 'stakeholders':
      return 'stakeholders'
    case 'meetings':
      return 'meetings'
    case 'projectResources':
      return 'projectResources'
    case 'retrospectives':
      return 'retrospectives'
    case 'scopeNodes':
      return 'scope'
    case 'scheduleItems': {
      const plan = row?.planType
      return plan === 'milestone' || plan === 'project' || plan === 'dev'
        ? `schedule:${plan}`
        : null
    }
    default:
      return null
  }
}

export const CUSTOM_COL_PREFIX = 'cf:'
export function customColumnId(fieldId: string): string {
  return `${CUSTOM_COL_PREFIX}${fieldId}`
}
export function fieldIdFromColumnId(colId: string): string | null {
  return colId.startsWith(CUSTOM_COL_PREFIX) ? colId.slice(CUSTOM_COL_PREFIX.length) : null
}

export const CUSTOM_FIELD_TYPE_OPTIONS: GridSelectOption[] = [
  { value: 'text', label: '单行文本' },
  { value: 'textarea', label: '多行文本' },
  { value: 'number', label: '数字' },
  { value: 'date', label: '日期' },
  { value: 'select', label: '单选' },
  { value: 'multiSelect', label: '多选' },
  { value: 'boolean', label: '勾选' },
  { value: 'personResource', label: '资源中心人员' },
  { value: 'personCustomer', label: '客户中心联系人' },
  { value: 'personAny', label: '任意人员（资源 / 客户）' },
]

export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = Object.fromEntries(
  CUSTOM_FIELD_TYPE_OPTIONS.map((option) => [option.value, option.label]),
) as Record<CustomFieldType, string>

export function fieldSupportsOptions(type: CustomFieldType): boolean {
  return type === 'select' || type === 'multiSelect'
}

export function fieldPersonSource(type: CustomFieldType): PersonSource | 'both' | null {
  if (type === 'personResource') return 'resource'
  if (type === 'personCustomer') return 'customer'
  if (type === 'personAny') return 'both'
  return null
}

export function defaultFieldWidth(type: CustomFieldType): number {
  switch (type) {
    case 'textarea':
      return 240
    case 'number':
      return 120
    case 'date':
      return 130
    case 'select':
      return 140
    case 'multiSelect':
      return 190
    case 'boolean':
      return 90
    case 'personResource':
    case 'personCustomer':
    case 'personAny':
      return 160
    default:
      return 170
  }
}

export function emptyCustomValue(type: CustomFieldType): unknown {
  switch (type) {
    case 'number':
      return null
    case 'multiSelect':
      return []
    case 'boolean':
      return false
    default:
      return ''
  }
}

export function isEmptyCustomValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'number') return Number.isNaN(value)
  return false
}

export type FieldScopeGroup = 'system' | 'shared' | 'private' | 'global'

export function fieldGroup(field: TableField, family: string): FieldScopeGroup {
  if (field.isSystem) return 'system'
  if (!isProjectScopedFamily(family)) return 'global'
  return field.shared ? 'shared' : 'private'
}

const GROUP_PRIORITY: Record<FieldScopeGroup, number> = {
  system: 0,
  global: 0,
  shared: 1,
  private: 2,
}

export function getApplicableFields(
  allFields: TableField[],
  family: string,
  projectId?: string | null,
): TableField[] {
  const projectScoped = isProjectScopedFamily(family)
  const live = allFields.filter((field) => !field.deleted && field.tableFamily === family)
  const applicable = projectScoped
    ? live.filter((field) =>
        field.projectId == null
          ? field.shared
          : Boolean(projectId) && field.projectId === projectId,
      )
    : live.filter((field) => field.projectId == null)
  return applicable.sort((a, b) => {
    const groupDiff = GROUP_PRIORITY[fieldGroup(a, family)] - GROUP_PRIORITY[fieldGroup(b, family)]
    if (groupDiff !== 0) return groupDiff
    if (a.order !== b.order) return a.order - b.order
    return a.createdAt - b.createdAt
  })
}

export function nextFieldOrder(
  allFields: TableField[],
  family: string,
  projectId: string | null,
  shared: boolean,
): number {
  const group = !isProjectScopedFamily(family) || shared ? 'shared' : 'private'
  const siblings = allFields.filter((field) => {
    if (field.deleted || field.tableFamily !== family) return false
    if (field.isSystem) return false
    if (!isProjectScopedFamily(family)) return field.projectId == null
    return group === 'shared' ? field.projectId == null && field.shared : field.projectId === projectId && !field.shared
  })
  return siblings.reduce((max, field) => Math.max(max, field.order), -1) + 1
}

function isValidDateText(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function normalizeOptions(field: TableField): string[] {
  return (field.options ?? []).map((option) => String(option).trim()).filter(Boolean)
}

function findOption(field: TableField, text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const options = normalizeOptions(field)
  const exact = options.find((option) => option === trimmed)
  if (exact) return exact
  const lower = trimmed.toLowerCase()
  return options.find((option) => option.toLowerCase() === lower) ?? null
}

function canonicalPersonValue(
  field: TableField,
  raw: unknown,
  people: PersonLite[],
): string {
  if (raw === null || raw === undefined) return ''
  const text = String(raw).trim()
  if (!text) return ''
  const personSource = fieldPersonSource(field.type)
  const candidates = people.filter((person) => {
    if (personSource === 'resource') return person.source === 'resource'
    if (personSource === 'customer') return person.source === 'customer'
    return true
  })
  const byId = candidates.find((person) => person.id === text)
  if (byId) return byId.id
  const lower = text.toLowerCase()
  const byName = candidates.filter((person) => person.name.trim().toLowerCase() === lower)
  if (byName.length === 1) return byName[0].id
  if (byName.length > 1) {
    throw new Error(`「${field.name}」存在多个同名人员「${text}」，请从下拉列表选择具体档案`)
  }
  const byNameAndOrg = candidates.filter((person) => {
    const org = person.organization?.trim() ?? ''
    const label = org ? `${person.name}（${org}）` : person.name
    const alt = org ? `${person.name}(${org})` : person.name
    return label.toLowerCase() === lower || alt.toLowerCase() === lower
  })
  if (byNameAndOrg.length === 1) return byNameAndOrg[0].id
  if (byNameAndOrg.length > 1) {
    throw new Error(`「${field.name}」存在多个同名人员「${text}」，请从下拉列表选择具体档案`)
  }
  throw new Error(`「${field.name}」未找到人员「${text}」`)
}

/**
 * 把输入值规范成字段类型的标准值；校验失败抛出带字段名的中文错误。
 * 适用于表格编辑、TSV 粘贴、AI 写入和详情表单。
 */
export function coerceCustomValue(
  field: TableField,
  raw: unknown,
  people: PersonLite[] = [],
): unknown {
  switch (field.type) {
    case 'text':
    case 'textarea': {
      if (raw === null || raw === undefined) return ''
      return typeof raw === 'string' ? raw : String(raw)
    }
    case 'number': {
      if (raw === null || raw === undefined) return null
      if (typeof raw === 'number') {
        if (Number.isNaN(raw)) throw new Error(`「${field.name}」必须是数字`)
        return raw
      }
      const text = String(raw).trim()
      if (!text) return null
      const num = Number(text.replace(/%$/, ''))
      if (Number.isNaN(num)) throw new Error(`「${field.name}」必须是数字`)
      return num
    }
    case 'date': {
      if (raw === null || raw === undefined) return ''
      const text = String(raw).trim()
      if (!text) return ''
      if (!isValidDateText(text)) throw new Error(`「${field.name}」日期格式应为 YYYY-MM-DD`)
      return text
    }
    case 'select': {
      if (raw === null || raw === undefined) return ''
      const text = String(raw).trim()
      if (!text) return ''
      const option = findOption(field, text)
      if (!option) throw new Error(`「${field.name}」没有选项「${text}」`)
      return option
    }
    case 'multiSelect': {
      let parts: string[]
      if (raw === null || raw === undefined) parts = []
      else if (Array.isArray(raw)) parts = raw.map((item) => String(item).trim()).filter(Boolean)
      else parts = String(raw).split(/[,，、]/).map((part) => part.trim()).filter(Boolean)
      const result: string[] = []
      for (const part of parts) {
        const option = findOption(field, part)
        if (!option) throw new Error(`「${field.name}」没有选项「${part}」`)
        if (!result.includes(option)) result.push(option)
      }
      return result
    }
    case 'boolean': {
      if (raw === null || raw === undefined || raw === '') return false
      if (typeof raw === 'boolean') return raw
      const lower = String(raw).trim().toLowerCase()
      if (['true', '1', '是', 'yes', 'y'].includes(lower)) return true
      if (['false', '0', '否', 'no', 'n'].includes(lower)) return false
      throw new Error(`「${field.name}」请填写 是 / 否`)
    }
    case 'personResource':
    case 'personCustomer':
    case 'personAny':
      return canonicalPersonValue(field, raw, people)
    default:
      return raw
  }
}

export function formatCustomValue(
  field: TableField,
  value: unknown,
  peopleById?: Map<string, PersonLite>,
): string {
  if (value === null || value === undefined) return ''
  if (field.type === 'boolean') return value ? '是' : '否'
  if (field.type === 'multiSelect') {
    return Array.isArray(value) ? value.map(String).join('、') : String(value)
  }
  if (
    field.type === 'personResource' ||
    field.type === 'personCustomer' ||
    field.type === 'personAny'
  ) {
    const id = String(value)
    if (!id) return ''
    const person = peopleById?.get(id)
    return person?.name ?? '未知人员'
  }
  return String(value)
}

export function validateCustomValue(field: TableField, value: unknown): string | null {
  if (field.required && isEmptyCustomValue(value)) return `「${field.name}」不能为空`
  if (field.type === 'number' && value !== null && value !== undefined && typeof value !== 'number') {
    return `「${field.name}」必须是数字`
  }
  return null
}

export function parseCustomText(
  field: TableField,
  text: string,
  people: PersonLite[] = [],
): unknown {
  return coerceCustomValue(field, text, people)
}

export function defaultCustomValue(field: TableField, people: PersonLite[] = []): unknown {
  if (field.defaultValue === undefined || field.defaultValue === null || field.defaultValue === '') {
    return emptyCustomValue(field.type)
  }
  try {
    return coerceCustomValue(field, field.defaultValue, people)
  } catch {
    return emptyCustomValue(field.type)
  }
}

/** 给新草稿/新记录补齐自定义列默认值（不覆盖已有值） */
export function withCustomDefaults<T extends Record<string, any>>(
  data: T,
  fields: TableField[],
  people: PersonLite[] = [],
): T {
  if (fields.length === 0) return data
  const next: Record<string, unknown> = { ...(data.customValues ?? {}) }
  let changed = false
  for (const field of fields) {
    if (field.defaultValue === undefined || field.defaultValue === null || field.defaultValue === '') continue
    if (Object.prototype.hasOwnProperty.call(next, field.id)) continue
    const value = defaultCustomValue(field, people)
    if (!isEmptyCustomValue(value)) {
      next[field.id] = value
      changed = true
    }
  }
  return changed ? ({ ...data, customValues: next } as T) : data
}

/** 保存详情表单时，用当前自定义列值合并原有值（保留已删除/已隐藏列的旧数据） */
export function mergeCustomValuesForFields(
  existing: Record<string, unknown> | undefined,
  fields: TableField[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(existing ?? {}) }
  for (const field of fields) {
    const value = values[field.id]
    const drop =
      isEmptyCustomValue(value) ||
      (field.type === 'boolean' && value === false && field.defaultValue !== true)
    if (drop) delete next[field.id]
    else next[field.id] = Array.isArray(value) ? [...value] : value
  }
  return next
}

export function pickCustomValues(
  row: { customValues?: Record<string, unknown> } | undefined,
  fields: TableField[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const field of fields) {
    const value = row?.customValues?.[field.id]
    if (value === undefined) result[field.id] = emptyCustomValue(field.type)
    else if (Array.isArray(value)) result[field.id] = [...value]
    else result[field.id] = value
  }
  return result
}

export function validateCustomValues(
  fields: TableField[],
  values: Record<string, unknown>,
): string | null {
  for (const field of fields) {
    const message = validateCustomValue(field, values[field.id])
    if (message) return message
  }
  return null
}

export function customSearchText(
  row: { customValues?: Record<string, unknown> },
  fields: TableField[],
  peopleById?: Map<string, PersonLite>,
): string {
  return fields
    .map((field) => formatCustomValue(field, row.customValues?.[field.id], peopleById))
    .filter(Boolean)
    .join(' ')
}

export function matchesCustomSearch(
  row: { customValues?: Record<string, unknown> },
  fields: TableField[],
  keyword: string,
  peopleById?: Map<string, PersonLite>,
): boolean {
  const query = keyword.trim().toLowerCase()
  if (!query) return true
  return customSearchText(row, fields, peopleById).toLowerCase().includes(query)
}

export type CustomFilterOp =
  | 'contains'
  | 'equals'
  | 'has'
  | 'empty'
  | 'notEmpty'
  | 'isTrue'
  | 'isFalse'

export interface CustomFieldFilter {
  op: CustomFilterOp
  value?: string
}

export type CustomFieldFilterMap = Record<string, CustomFieldFilter>

export function filterOpsForField(field: TableField): Array<{ value: CustomFilterOp; label: string }> {
  if (field.type === 'boolean') {
    return [
      { value: 'isTrue', label: '是' },
      { value: 'isFalse', label: '否' },
    ]
  }
  if (field.type === 'select') {
    return [
      { value: 'equals', label: '等于' },
      { value: 'empty', label: '为空' },
      { value: 'notEmpty', label: '不为空' },
    ]
  }
  if (field.type === 'multiSelect') {
    return [
      { value: 'has', label: '包含' },
      { value: 'empty', label: '为空' },
      { value: 'notEmpty', label: '不为空' },
    ]
  }
  return [
    { value: 'contains', label: '包含' },
    { value: 'equals', label: '等于' },
    { value: 'empty', label: '为空' },
    { value: 'notEmpty', label: '不为空' },
  ]
}

export function matchesCustomFilters(
  row: { customValues?: Record<string, unknown> },
  fields: TableField[],
  filters: CustomFieldFilterMap,
  peopleById?: Map<string, PersonLite>,
): boolean {
  for (const field of fields) {
    const filter = filters[field.id]
    if (!filter) continue
    const value = row.customValues?.[field.id]
    switch (filter.op) {
      case 'empty':
        if (!isEmptyCustomValue(value)) return false
        break
      case 'notEmpty':
        if (isEmptyCustomValue(value)) return false
        break
      case 'isTrue':
        if (value !== true && value !== 'true') return false
        break
      case 'isFalse':
        if (value === true || value === 'true') return false
        break
      case 'has': {
        const target = filter.value?.trim().toLowerCase() ?? ''
        if (!target) break
        const list = Array.isArray(value) ? value.map((item) => String(item).toLowerCase()) : []
        if (!list.includes(target)) return false
        break
      }
      case 'equals': {
        const target = filter.value?.trim().toLowerCase() ?? ''
        if (!target) break
        const text =
          field.type === 'select'
            ? String(value ?? '').toLowerCase()
            : formatCustomValue(field, value, peopleById).toLowerCase()
        if (text !== target) return false
        break
      }
      case 'contains': {
        const target = filter.value?.trim().toLowerCase() ?? ''
        if (!target) break
        const text = formatCustomValue(field, value, peopleById).toLowerCase()
        if (!text.includes(target)) return false
        break
      }
    }
  }
  return true
}