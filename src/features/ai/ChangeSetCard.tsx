import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  PencilLine,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import type { ChangeItem, ChangeSet, SyncCollection } from '@/types/models'
import { COLLECTION_ENTITY_LABELS } from '@/types/models'
import { Badge, Button, Checkbox, Input, Textarea } from '@/components/ui'
import { cn } from '@/lib/utils'

export const FIELD_LABELS: Record<string, string> = {
  name: '名称',
  description: '描述 / 目标',
  status: '状态',
  startDate: '开始日期',
  endDate: '结束日期',
  parentId: '父级',
  order: '排序',
  priority: '优先级',
  ownerId: '负责人',
  deliverableId: '关联交付物',
  planType: '计划类型',
  progress: '进度（%）',
  dependencies: '前置依赖',
  linkId: '跨清单关联',
  personId: '关联档案',
  role: '角色',
  duty: '分工',
  note: '备注',
  identity: '相关方身份',
  matters: '对接事项',
  notes: '沟通注意事项',
  title: '标题',
  date: '日期 / 时间',
  attendeeIds: '参会人',
  minutes: '会议纪要',
  actionItems: '待办事项',
  impact: '影响等级',
  measure: '应对措施',
  dueDate: '截止日期',
  solution: '解决方案',
  stage: '所属阶段',
  acceptanceCriteria: '验收标准',
  plannedDate: '计划交付日期',
  actualDate: '实际交付日期',
  resourceId: '关联资料',
  type: '类型',
  username: '账号',
  password: '密码',
  url: '链接',
  good: '做得好的',
  bad: '踩坑 / 不足',
  improvements: '改进措施',
  reusable: '可复用经验',
  organization: '单位 / 部门',
  phone: '电话',
  email: '邮箱',
  link: '链接',
  tags: '标签',
  category: '分类',
  content: '内容',
  done: '是否完成',
  startTime: '开始时间',
  endTime: '结束时间',
  projectId: '所属项目',
}

const META_KEYS = new Set(['id', 'createdAt', 'updatedAt', 'deleted'])
const LONG_TEXT_KEYS = new Set([
  'description',
  'minutes',
  'measure',
  'solution',
  'acceptanceCriteria',
  'good',
  'bad',
  'improvements',
  'reusable',
  'content',
  'note',
  'notes',
  'matters',
  'duty',
])

const KIND_META: Record<
  ChangeItem['kind'],
  { label: string; tone: 'green' | 'blue' | 'red'; icon: typeof Plus }
> = {
  create: { label: '新增', tone: 'green', icon: Plus },
  update: { label: '修改', tone: 'blue', icon: PencilLine },
  delete: { label: '删除', tone: 'red', icon: Trash2 },
}

const ENUM_DISPLAY: Record<string, Record<string, string>> = {
  status: {
    active: '进行中',
    completed: '已完成',
    paused: '暂停',
    todo: '未开始',
    doing: '进行中',
    done: '已完成',
    open: '开放',
    mitigating: '应对中',
    closed: '已关闭',
    in_progress: '处理中',
    resolved: '已解决',
    accepting: '待验收',
    accepted: '已验收',
  },
  priority: { high: '高', medium: '中', low: '低' },
  impact: { high: '高', medium: '中', low: '低' },
  planType: { milestone: '里程碑计划', project: '项目计划', dev: '开发计划' },
  identity: { client: '客户', supplier: '供应商', partner: '合作方', other: '其他' },
  type: { account: '账号密码', link: '文档链接', note: '备注' },
  category: {
    meeting: '会议纪要',
    retrospective: '项目复盘',
    acceptance: '验收清单',
    risk: '风险登记',
    other: '其他',
  },
}

function displayValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (Array.isArray(value)) return value.length ? JSON.stringify(value) : '—'
  if (typeof value === 'object') return JSON.stringify(value)
  const mapped = ENUM_DISPLAY[key]?.[String(value)]
  return mapped ?? String(value)
}

function editableKeys(item: ChangeItem): string[] {
  if (item.kind === 'delete') return []
  if (item.kind === 'update' && item.before && item.after) {
    return Object.keys(item.after).filter(
      (key) =>
        !META_KEYS.has(key) &&
        JSON.stringify(item.after?.[key]) !== JSON.stringify(item.before?.[key]),
    )
  }
  return Object.keys(item.after ?? {}).filter((key) => {
    if (META_KEYS.has(key) || key === 'projectId') return false
    const value = item.after?.[key]
    return (
      value !== '' &&
      value !== null &&
      value !== undefined &&
      !(Array.isArray(value) && value.length === 0)
    )
  })
}

function ValueEditor({
  fieldKey,
  value,
  onChange,
}: {
  fieldKey: string
  value: unknown
  onChange: (value: unknown) => void
}) {
  if (typeof value === 'boolean') {
    return (
      <select
        value={value ? 'true' : 'false'}
        onChange={(event) => onChange(event.target.value === 'true')}
        className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
      >
        <option value="true">是</option>
        <option value="false">否</option>
      </select>
    )
  }
  if (typeof value === 'number') {
    return (
      <Input
        type="number"
        value={value}
        className="h-7 text-xs"
        onChange={(event) => onChange(Number(event.target.value))}
      />
    )
  }
  if (Array.isArray(value)) {
    if (value.every((entry) => typeof entry === 'string' || typeof entry === 'number')) {
      return (
        <Input
          value={value.join(', ')}
          className="h-7 text-xs"
          placeholder="多个值用英文逗号分隔"
          onChange={(event) =>
            onChange(
              event.target.value
                .split(/[,，]/)
                .map((part) => part.trim())
                .filter(Boolean),
            )
          }
        />
      )
    }
    return (
      <pre className="max-h-32 overflow-auto rounded-md bg-slate-50 p-2 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
        {JSON.stringify(value, null, 2)}
      </pre>
    )
  }
  if (value !== null && typeof value === 'object') {
    return (
      <pre className="max-h-32 overflow-auto rounded-md bg-slate-50 p-2 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
        {JSON.stringify(value, null, 2)}
      </pre>
    )
  }
  if (LONG_TEXT_KEYS.has(fieldKey) || String(value ?? '').length > 40) {
    return (
      <Textarea
        rows={2}
        value={String(value ?? '')}
        className="text-xs"
        onChange={(event) => onChange(event.target.value)}
      />
    )
  }
  return (
    <Input
      value={String(value ?? '')}
      className="h-7 text-xs"
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

function ReadonlyFields({ item }: { item: ChangeItem }) {
  const keys = useMemo(() => {
    const source = item.kind === 'delete' ? item.before : item.after
    if (!source) return []
    return Object.keys(source).filter((key) => {
      if (META_KEYS.has(key) || key === 'projectId') return false
      const value = source[key]
      return (
        value !== '' &&
        value !== null &&
        value !== undefined &&
        !(Array.isArray(value) && value.length === 0)
      )
    })
  }, [item])

  if (keys.length === 0) return <p className="text-xs text-slate-400">无字段内容</p>
  return (
    <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
      {keys.map((key) => (
        <div key={key} className="contents">
          <dt className="truncate text-slate-400">{FIELD_LABELS[key] ?? key}</dt>
          <dd className="min-w-0 break-words whitespace-pre-wrap text-slate-700 dark:text-slate-200">
            {displayValue(key, (item.kind === 'delete' ? item.before : item.after)?.[key])}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function ChangeSetCard({
  changeSet,
  onConfirm,
  onDiscard,
  onUndo,
}: {
  changeSet: ChangeSet
  onConfirm: (edited: ChangeSet) => Promise<void> | void
  onDiscard: () => Promise<void> | void
  onUndo: (logId: string) => Promise<void> | void
}) {
  const [draft, setDraft] = useState<ChangeSet>(changeSet)
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {}
    changeSet.items.forEach((item, index) => {
      initial[item.id] = changeSet.items.length <= 6 ? true : index === 0
    })
    return initial
  })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setDraft(changeSet)
  }, [changeSet])

  const pending = changeSet.status === 'pending'
  const selectedCount = draft.items.filter((item) => item.selected).length

  const updateItem = (itemId: string, updater: (item: ChangeItem) => ChangeItem) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === itemId ? updater(item) : item)),
    }))
  }

  const setField = (itemId: string, fieldKey: string, value: unknown) => {
    updateItem(itemId, (item) => {
      if (item.kind === 'delete') return item
      return {
        ...item,
        after: { ...(item.after ?? {}), [fieldKey]: value },
      }
    })
  }

  const handleConfirm = async () => {
    if (selectedCount === 0 || busy) return
    setBusy(true)
    try {
      await onConfirm(draft)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-start gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/40">
        <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            变更预览
            <span className="ml-1.5 font-normal text-slate-400">
              {draft.items.length} 项{pending ? `，已勾选 ${selectedCount} 项` : ''}
            </span>
          </p>
          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            {draft.summary}
          </p>
        </div>
        {changeSet.status === 'applied' && <Badge tone="green">已写入</Badge>}
        {changeSet.status === 'discarded' && <Badge tone="gray">已放弃</Badge>}
        {changeSet.status === 'undone' && <Badge tone="amber">已撤销</Badge>}
      </div>

      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {draft.items.map((item) => {
          const meta = KIND_META[item.kind]
          const Icon = meta.icon
          const open = expanded[item.id] ?? false
          const keys = editableKeys(item)
          const source = item.kind === 'delete' ? item.before : item.after
          return (
            <div key={item.id} className={cn('px-3 py-2', !pending && 'opacity-80')}>
              <div className="flex items-center gap-2">
                {pending && (
                  <Checkbox
                    checked={item.selected}
                    aria-label={`选择 ${item.label}`}
                    onChange={(event) => {
                      const checked = event.target.checked
                      updateItem(item.id, (current) => ({ ...current, selected: checked }))
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setExpanded((prev) => ({ ...prev, [item.id]: !open }))}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                >
                  {open ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <Badge tone={meta.tone}>
                    <Icon className="mr-0.5 h-2.5 w-2.5" />
                    {meta.label}
                  </Badge>
                  <span className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                    {item.label}
                  </span>
                </button>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {COLLECTION_ENTITY_LABELS[item.collection as SyncCollection] ?? item.collection}
                </span>
              </div>

              {open && (
                <div className="mt-2 rounded-md bg-slate-50/80 p-2.5 dark:bg-slate-800/40">
                  {pending && item.kind !== 'delete' ? (
                    keys.length === 0 ? (
                      <p className="text-xs text-slate-400">无字段变更</p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {keys.map((key) => (
                          <div
                            key={key}
                            className="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-x-3 gap-y-1"
                          >
                            <span className="pt-1 text-[11px] text-slate-400">
                              {FIELD_LABELS[key] ?? key}
                            </span>
                            <div className="min-w-0">
                              <ValueEditor
                                fieldKey={key}
                                value={source?.[key]}
                                onChange={(value) => setField(item.id, key, value)}
                              />
                              {item.kind === 'update' && item.before && (
                                <p className="mt-0.5 truncate text-[10px] text-slate-400">
                                  原值：{displayValue(key, item.before[key])}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : (
                    <ReadonlyFields item={item} />
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/30">
        {pending ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                void onDiscard()
              }}
            >
              <X className="h-3.5 w-3.5" />
              放弃
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={busy || selectedCount === 0}
              onClick={() => {
                void handleConfirm()
              }}
            >
              <Check className="h-3.5 w-3.5" />
              {busy ? '写入中…' : `确认写入（${selectedCount}）`}
            </Button>
          </>
        ) : changeSet.status === 'applied' && changeSet.logId ? (
          <>
            <span className="text-[11px] text-slate-400">已记录操作日志，可随时撤销</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void onUndo(changeSet.logId as string)
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              撤销
            </Button>
          </>
        ) : (
          <span className="text-[11px] text-slate-400">
            {changeSet.status === 'undone' ? '此变更已撤销并还原数据' : '此变更未写入系统'}
          </span>
        )}
      </div>
    </div>
  )
}
