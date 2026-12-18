import type {
  ActionStatus,
  DeliverableStatus,
  IssueStatus,
  PlanType,
  Priority,
  ProjectStatus,
  ResourceType,
  RiskImpact,
  RiskStatus,
  ScopeStatus,
  StakeholderType,
  TemplateCategory,
} from '@/types/models'

export type Tone = 'gray' | 'blue' | 'green' | 'amber' | 'red'

export interface Option<T extends string> {
  value: T
  label: string
  tone?: Tone
}

export function optionLabel<T extends string>(options: Option<T>[], value: T | string | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return options.find((item) => item.value === value)?.label ?? String(value)
}

export function optionTone<T extends string>(options: Option<T>[], value: T | string | null | undefined): Tone {
  return options.find((item) => item.value === value)?.tone ?? 'gray'
}

export const PROJECT_STATUS_OPTIONS: Option<ProjectStatus>[] = [
  { value: 'active', label: '进行中', tone: 'blue' },
  { value: 'completed', label: '已完成', tone: 'green' },
  { value: 'paused', label: '暂停', tone: 'amber' },
]

export const PRIORITY_OPTIONS: Option<Priority>[] = [
  { value: 'high', label: '高', tone: 'red' },
  { value: 'medium', label: '中', tone: 'amber' },
  { value: 'low', label: '低', tone: 'blue' },
]

export const SCOPE_STATUS_OPTIONS: Option<ScopeStatus>[] = [
  { value: 'todo', label: '未开始', tone: 'gray' },
  { value: 'doing', label: '进行中', tone: 'blue' },
  { value: 'done', label: '已完成', tone: 'green' },
]

export const PLAN_TYPE_OPTIONS: Option<PlanType>[] = [
  { value: 'milestone', label: '里程碑计划', tone: 'blue' },
  { value: 'project', label: '项目计划', tone: 'blue' },
  { value: 'dev', label: '开发计划', tone: 'blue' },
]

export const SCHEDULE_STATUS_OPTIONS: Option<ScopeStatus>[] = [
  { value: 'todo', label: '未开始', tone: 'gray' },
  { value: 'doing', label: '进行中', tone: 'blue' },
  { value: 'done', label: '已完成', tone: 'green' },
]

export const ACTION_STATUS_OPTIONS: Option<ActionStatus>[] = [
  { value: 'todo', label: '未开始', tone: 'gray' },
  { value: 'doing', label: '进行中', tone: 'blue' },
  { value: 'done', label: '已完成', tone: 'green' },
]

export const RISK_IMPACT_OPTIONS: Option<RiskImpact>[] = [
  { value: 'high', label: '高', tone: 'red' },
  { value: 'medium', label: '中', tone: 'amber' },
  { value: 'low', label: '低', tone: 'blue' },
]

export const RISK_STATUS_OPTIONS: Option<RiskStatus>[] = [
  { value: 'open', label: '开放', tone: 'red' },
  { value: 'mitigating', label: '应对中', tone: 'amber' },
  { value: 'closed', label: '已关闭', tone: 'green' },
]

export const ISSUE_STATUS_OPTIONS: Option<IssueStatus>[] = [
  { value: 'open', label: '待处理', tone: 'red' },
  { value: 'in_progress', label: '处理中', tone: 'amber' },
  { value: 'resolved', label: '已解决', tone: 'green' },
  { value: 'closed', label: '已关闭', tone: 'gray' },
]

export const DELIVERABLE_STATUS_OPTIONS: Option<DeliverableStatus>[] = [
  { value: 'todo', label: '未开始', tone: 'gray' },
  { value: 'doing', label: '进行中', tone: 'blue' },
  { value: 'accepting', label: '待验收', tone: 'amber' },
  { value: 'accepted', label: '已验收', tone: 'green' },
]

export const RESOURCE_TYPE_OPTIONS: Option<ResourceType>[] = [
  { value: 'account', label: '账号密码', tone: 'amber' },
  { value: 'link', label: '文档链接', tone: 'blue' },
  { value: 'note', label: '备注', tone: 'gray' },
]

export const STAKEHOLDER_TYPE_OPTIONS: Option<StakeholderType>[] = [
  { value: 'client', label: '客户', tone: 'blue' },
  { value: 'supplier', label: '供应商', tone: 'amber' },
  { value: 'partner', label: '合作方', tone: 'green' },
  { value: 'other', label: '其他', tone: 'gray' },
]

export const TEMPLATE_CATEGORY_OPTIONS: Option<TemplateCategory>[] = [
  { value: 'meeting', label: '会议纪要', tone: 'blue' },
  { value: 'retrospective', label: '项目复盘', tone: 'green' },
  { value: 'acceptance', label: '验收清单', tone: 'amber' },
  { value: 'risk', label: '风险登记', tone: 'red' },
  { value: 'other', label: '其他', tone: 'gray' },
]

export const PROJECT_NAV_ITEMS = [
  { key: 'overview', label: '项目信息' },
  { key: 'scope', label: '范围管理' },
  { key: 'schedule', label: '进度管理' },
  { key: 'team', label: '团队管理' },
  { key: 'stakeholders', label: '相关方管理' },
  { key: 'meetings', label: '会议管理' },
  { key: 'risks', label: '风险管理' },
  { key: 'issues', label: '问题管理' },
  { key: 'deliverables', label: '交付物清单' },
  { key: 'resources', label: '项目资料' },
  { key: 'retrospective', label: '项目复盘' },
] as const

export type ProjectNavKey = (typeof PROJECT_NAV_ITEMS)[number]['key']

/** 项目进度（用于项目列表与工作台）：所有计划任务进度均值 */
export function computeProjectProgress(progressValues: number[]): number {
  if (progressValues.length === 0) return 0
  const sum = progressValues.reduce((acc, value) => acc + value, 0)
  return Math.round(sum / progressValues.length)
}