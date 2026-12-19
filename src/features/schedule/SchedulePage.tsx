import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  CalendarRange,
  CornerDownRight,
  GanttChartSquare,
  ListTree,
  Network,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  ProgressBar,
  SegmentedControl,
  Select,
  Tabs,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { PersonSelect } from '@/components/PersonSelect'
import MindMap, {
  type MindMapHandle,
  type MindFlatNode,
  type MindMapItem,
  type MindNodeChange,
} from '@/components/MindMap'
import { GanttChart } from '@/components/GanttChart'
import { useLiveRecords, usePersonDirectory, useProject } from '@/db/hooks'
import { buildTree, collectDescendantIds, computeScheduleProgress } from '@/db/aggregate'
import {
  bulkDeleteRecords,
  bulkUpdateRecords,
  createRecord,
  deleteRecord,
  updateRecord,
} from '@/db/repo'
import {
  PLAN_TYPE_OPTIONS,
  SCHEDULE_STATUS_OPTIONS,
  optionLabel,
  optionTone,
} from '@/lib/constants'
import { fmtMonthDay, todayISO } from '@/lib/utils'
import type { PlanType, ScheduleItem, ScheduleStatus } from '@/types/models'

type ScheduleView = 'mindmap' | 'gantt' | 'table'

interface FlatRow {
  item: ScheduleItem
  depth: number
}

interface ScheduleForm {
  name: string
  startDate: string
  endDate: string
  status: ScheduleStatus
  progress: number
  ownerId: string | null
  parentId: string | null
  linkId: string | null
  dependencies: string[]
  order: number
}

const LINK_TARGET_PLAN: Partial<Record<PlanType, PlanType>> = {
  project: 'milestone',
  dev: 'project',
}

function emptyForm(): ScheduleForm {
  const today = todayISO()
  return {
    name: '',
    startDate: today,
    endDate: today,
    status: 'todo',
    progress: 0,
    ownerId: null,
    parentId: null,
    linkId: null,
    dependencies: [],
    order: 0,
  }
}

export default function SchedulePage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const project = useProject(projectId)
  const allItems = useLiveRecords('scheduleItems', projectId)
  const people = usePersonDirectory()

  const [planType, setPlanType] = useState<PlanType>('milestone')
  const [view, setView] = useState<ScheduleView>('gantt')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ScheduleItem | null>(null)
  const [form, setForm] = useState<ScheduleForm>(() => emptyForm())
  const [deleting, setDeleting] = useState<ScheduleItem | null>(null)
  const mindRef = useRef<MindMapHandle>(null)
  /** 思维导图内删除的任务快照：撤销删除时用于恢复完整字段 */
  const deletedSnapshots = useRef(new Map<string, ScheduleItem>())

  const personName = useMemo(() => {
    const map = new Map(people.map((person) => [person.id, person.name]))
    return (id: string | null) => (id ? (map.get(id) ?? '—') : '')
  }, [people])

  const progressMap = useMemo(() => computeScheduleProgress(allItems), [allItems])

  const planItems = useMemo(
    () => allItems.filter((item) => item.planType === planType),
    [allItems, planType],
  )

  const flatRows = useMemo<FlatRow[]>(() => {
    const tree = buildTree(planItems)
    const result: FlatRow[] = []
    const walk = (list: typeof tree, depth: number) => {
      for (const node of list) {
        result.push({ item: node.item, depth })
        walk(node.children, depth + 1)
      }
    }
    walk(tree, 0)
    return result
  }, [planItems])

  const mindRootLabel = `${project?.name || '未命名项目'} · ${optionLabel(PLAN_TYPE_OPTIONS, planType)}`

  const mindItems = useMemo<MindMapItem[]>(
    () =>
      planItems.map((item) => {
        const progress = progressMap.get(item.id)?.progress ?? item.progress ?? 0
        return {
          id: item.id,
          parentId: item.parentId,
          order: item.order,
          title: item.name,
          tags: [
            ...(item.ownerId ? [{ text: personName(item.ownerId), kind: 'owner' as const }] : []),
            { text: `进度 ${progress}%`, kind: 'progress' as const },
          ],
          tone: item.status === 'done' ? 'done' : item.status === 'doing' ? 'doing' : 'todo',
        }
      }),
    [planItems, personName, progressMap],
  )

  const ganttItems = useMemo(
    () =>
      planItems.map((item) => ({
        ...item,
        progress: progressMap.get(item.id)?.progress ?? item.progress,
      })),
    [planItems, progressMap],
  )

  const nextOrder = (parentId: string | null): number => {
    const siblings = planItems.filter((item) => item.parentId === parentId)
    return siblings.length === 0 ? 0 : Math.max(...siblings.map((item) => item.order)) + 1
  }

  /** 思维导图：新增节点（含撤销删除时恢复完整记录） */
  const handleMindCreate = async (created: MindFlatNode[]) => {
    for (const node of created) {
      const cached = deletedSnapshots.current.get(node.id)
      if (cached) {
        await updateRecord('scheduleItems', node.id, {
          ...cached,
          deleted: false,
          projectId,
          planType,
          name: node.name,
          parentId: node.parentId,
          order: node.order,
        })
        deletedSnapshots.current.delete(node.id)
      } else {
        await createRecord('scheduleItems', {
          ...emptyForm(),
          id: node.id,
          projectId,
          planType,
          name: node.name,
          parentId: node.parentId,
          order: node.order,
        })
      }
    }
  }

  const handleMindUpdate = async (changes: MindNodeChange[]) => {
    await bulkUpdateRecords(
      'scheduleItems',
      changes.map((change) => {
        const patch: Partial<ScheduleItem> = {}
        if (change.name !== undefined) patch.name = change.name
        if (change.parentId !== undefined) patch.parentId = change.parentId
        if (change.order !== undefined) patch.order = change.order
        return { id: change.id, patch }
      }),
    )
  }

  const handleMindDelete = async (ids: string[]) => {
    const removed = new Set(ids)
    for (const item of planItems) {
      if (removed.has(item.id)) deletedSnapshots.current.set(item.id, { ...item })
    }
    const patches: Array<{ id: string; patch: Partial<ScheduleItem> }> = []
    for (const other of allItems) {
      if (removed.has(other.id)) continue
      const patch: Partial<ScheduleItem> = {}
      let changed = false
      if (other.linkId && removed.has(other.linkId)) {
        patch.linkId = null
        changed = true
      }
      if ((other.dependencies ?? []).some((dep) => removed.has(dep))) {
        patch.dependencies = (other.dependencies ?? []).filter((dep) => !removed.has(dep))
        changed = true
      }
      if (changed) patches.push({ id: other.id, patch })
    }
    await bulkDeleteRecords('scheduleItems', ids)
    if (patches.length > 0) await bulkUpdateRecords('scheduleItems', patches)
    toast.success(
      patches.length > 0
        ? `已删除${ids.length > 1 ? ` ${ids.length} 个任务` : '任务'}并清理相关关联`
        : ids.length > 1
          ? `已删除 ${ids.length} 个任务`
          : '任务已删除',
    )
  }

  const handleMindEdit = (id: string) => {
    const item = planItems.find((it) => it.id === id)
    if (item) openEdit(item)
  }

  const openCreate = (parentId: string | null = null) => {
    setEditing(null)
    setForm({ ...emptyForm(), parentId, order: nextOrder(parentId) })
    setModalOpen(true)
  }

  const openEdit = (item: ScheduleItem) => {
    setEditing(item)
    setForm({
      name: item.name,
      startDate: item.startDate || todayISO(),
      endDate: item.endDate || item.startDate || todayISO(),
      status: item.status,
      progress: item.progress ?? 0,
      ownerId: item.ownerId,
      parentId: item.parentId,
      linkId: item.linkId,
      dependencies: [...(item.dependencies ?? [])],
      order: item.order,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('请填写任务名称')
      return
    }
    const startDate = form.startDate || todayISO()
    const endDate = form.endDate && form.endDate >= startDate ? form.endDate : startDate
    const progress = Math.min(100, Math.max(0, Math.round(Number(form.progress) || 0)))
    const payload = {
      planType,
      name: form.name.trim(),
      startDate,
      endDate,
      status: form.status,
      progress,
      ownerId: form.ownerId,
      parentId: form.parentId,
      linkId: LINK_TARGET_PLAN[planType] ? form.linkId : null,
      dependencies: form.dependencies,
      order: form.order,
    }
    try {
      if (editing) {
        await updateRecord('scheduleItems', editing.id, payload)
        toast.success('任务已更新')
      } else {
        await createRecord('scheduleItems', { ...payload, projectId })
        toast.success('任务已添加')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const handleQuickUpdate = (id: string, patch: Partial<ScheduleItem>) => {
    void updateRecord('scheduleItems', id, patch).catch((error) =>
      toast.error(error instanceof Error ? error.message : '更新失败'),
    )
  }

  const handleDelete = async (item: ScheduleItem) => {
    const descendants = collectDescendantIds(planItems, item.id)
    const affected = allItems.filter(
      (other) =>
        (other.parentId === item.id ||
          other.linkId === item.id ||
          (other.dependencies ?? []).includes(item.id)) &&
        other.id !== item.id,
    )
    for (const child of planItems) {
      if (child.parentId === item.id)
        await updateRecord('scheduleItems', child.id, { parentId: null })
      if (child.id !== item.id && (child.dependencies ?? []).includes(item.id)) {
        await updateRecord('scheduleItems', child.id, {
          dependencies: child.dependencies.filter((dep) => dep !== item.id),
        })
      }
    }
    for (const other of allItems) {
      if (other.id !== item.id && other.linkId === item.id) {
        await updateRecord('scheduleItems', other.id, { linkId: null })
      }
    }
    for (const id of descendants) {
      if (id !== item.id && planItems.some((it) => it.id === id)) {
        await deleteRecord('scheduleItems', id)
      }
    }
    await deleteRecord('scheduleItems', item.id)
    toast.success(affected.length > 0 ? '已删除任务并清理相关关联' : '任务已删除')
  }

  const rolledUp = editing ? Boolean(progressMap.get(editing.id)?.rolledUp) : false

  const linkTargetPlan = LINK_TARGET_PLAN[planType]
  const linkOptions = useMemo(
    () => (linkTargetPlan ? allItems.filter((item) => item.planType === linkTargetPlan) : []),
    [allItems, linkTargetPlan],
  )

  const parentOptions = useMemo(() => {
    if (!editing) return flatRows
    const excluded = collectDescendantIds(planItems, editing.id)
    return flatRows.filter((row) => !excluded.has(row.item.id))
  }, [editing, flatRows, planItems])

  const dependencyOptions = useMemo(
    () => planItems.filter((item) => item.id !== editing?.id),
    [planItems, editing],
  )

  const columns: Column<FlatRow>[] = [
    {
      key: 'name',
      header: '任务名称',
      width: 'minmax(200px,1.8fr)',
      render: ({ item, depth }) => (
        <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 18 }}>
          {depth > 0 && (
            <CornerDownRight className="h-3 w-3 shrink-0 text-slate-300 dark:text-slate-600" />
          )}
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">
            {item.name}
          </span>
        </div>
      ),
    },
    {
      key: 'startDate',
      header: '开始日期',
      width: 100,
      sortValue: (row) => row.item.startDate,
      render: ({ item }) => <span className="text-xs">{item.startDate || '—'}</span>,
    },
    {
      key: 'endDate',
      header: '结束日期',
      width: 100,
      sortValue: (row) => row.item.endDate,
      render: ({ item }) => <span className="text-xs">{item.endDate || '—'}</span>,
    },
    {
      key: 'status',
      header: '状态',
      width: 84,
      render: ({ item }) => (
        <Badge tone={optionTone(SCHEDULE_STATUS_OPTIONS, item.status)}>
          {optionLabel(SCHEDULE_STATUS_OPTIONS, item.status)}
        </Badge>
      ),
    },
    {
      key: 'progress',
      header: '进度',
      width: 124,
      render: ({ item }) => {
        const info = progressMap.get(item.id)
        const value = info?.progress ?? item.progress ?? 0
        return (
          <div
            className="flex items-center gap-2"
            title={info?.rolledUp ? '进度自动取子项均值' : undefined}
          >
            <ProgressBar value={value} className="w-14" tone={value >= 100 ? 'green' : 'blue'} />
            <span className="w-8 text-right text-xs tabular-nums">{value}%</span>
            {info?.rolledUp && <span className="text-[10px] text-slate-400">自动</span>}
          </div>
        )
      },
    },
    {
      key: 'owner',
      header: '负责人',
      width: 88,
      render: ({ item }) => personName(item.ownerId) || '—',
    },
    {
      key: 'deps',
      header: '前置依赖',
      width: 120,
      render: ({ item }) => {
        const names = (item.dependencies ?? [])
          .map((id) => planItems.find((it) => it.id === id)?.name)
          .filter(Boolean)
        return (
          <span className="truncate text-xs text-slate-500">
            {names.length ? names.join('、') : '—'}
          </span>
        )
      },
    },
    {
      key: 'actions',
      header: '操作',
      width: 112,
      align: 'right',
      render: ({ item }) => (
        <div
          className="flex items-center justify-end gap-0.5"
          onClick={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            title="添加子任务"
            aria-label="添加子任务"
            onClick={() => openCreate(item.id)}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="编辑"
            aria-label="编辑"
            onClick={() => openEdit(item)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="删除"
            aria-label="删除"
            onClick={() => setDeleting(item)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  const deleteCount = deleting ? collectDescendantIds(planItems, deleting.id).size : 0

  const emptyState = (
    <EmptyState
      icon={<CalendarRange className="h-5 w-5" />}
      title={`${optionLabel(PLAN_TYPE_OPTIONS, planType)}还没有任务`}
      description={
        planType === 'milestone'
          ? '先列出项目的关键里程碑节点和日期，再逐层拆解。'
          : '把计划拆成有开始/结束日期的任务，左侧任务可设前置依赖。'
      }
      action={
        <Button
          variant="primary"
          onClick={() => (view === 'mindmap' ? mindRef.current?.addTopLevel() : openCreate(null))}
        >
          <Plus className="h-3.5 w-3.5" />
          添加任务
        </Button>
      }
    />
  )

  return (
    <div>
      <div className="mb-3">
        <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">进度管理</h2>
        <p className="mt-0.5 text-xs text-slate-400">
          里程碑计划、项目计划、开发计划三份清单，各自支持思维导图 / 甘特图 /
          表格；子项关联父项后父项进度自动取均值
        </p>
      </div>

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Tabs
          value={planType}
          onChange={setPlanType}
          tabs={PLAN_TYPE_OPTIONS.map((option) => ({
            value: option.value,
            label: option.label,
            count: allItems.filter((item) => item.planType === option.value).length,
          }))}
          className="border-b-0"
        />
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={view}
            onChange={setView}
            options={[
              {
                value: 'mindmap',
                label: (
                  <>
                    <Network className="h-3.5 w-3.5" />
                    思维导图
                  </>
                ),
              },
              {
                value: 'gantt',
                label: (
                  <>
                    <GanttChartSquare className="h-3.5 w-3.5" />
                    甘特图
                  </>
                ),
              },
              {
                value: 'table',
                label: (
                  <>
                    <ListTree className="h-3.5 w-3.5" />
                    表格
                  </>
                ),
              },
            ]}
          />
          <Button
            variant="primary"
            onClick={() => (view === 'mindmap' ? mindRef.current?.addTopLevel() : openCreate(null))}
          >
            <Plus className="h-3.5 w-3.5" />
            添加任务
          </Button>
        </div>
      </div>

      {view === 'mindmap' && (
        <MindMap
          key={`mm-${planType}`}
          ref={mindRef}
          rootLabel={mindRootLabel}
          items={mindItems}
          newTopicName="新任务"
          height="calc(100vh - 270px)"
          onEdit={handleMindEdit}
          onCreate={handleMindCreate}
          onUpdate={handleMindUpdate}
          onDelete={handleMindDelete}
          onError={(message) => toast.error(message)}
          empty={emptyState}
        />
      )}

      {view === 'gantt' &&
        (planItems.length === 0 ? (
          emptyState
        ) : (
          <GanttChart
            items={ganttItems}
            onEdit={openEdit}
            onUpdate={handleQuickUpdate}
            height="calc(100vh - 300px)"
          />
        ))}

      {view === 'table' && (
        <DataTable
          rows={flatRows}
          columns={columns}
          rowKey={(row) => row.item.id}
          onRowClick={(row) => openEdit(row.item)}
          empty={emptyState}
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑任务' : `添加${optionLabel(PLAN_TYPE_OPTIONS, planType)}任务`}
        size="lg"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="任务名称" required>
            <Input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="如：完成需求调研 / 核心模块开发"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="开始日期" required>
              <Input
                type="date"
                value={form.startDate}
                onChange={(event) => setForm({ ...form, startDate: event.target.value })}
              />
            </Field>
            <Field label="结束日期" required>
              <Input
                type="date"
                value={form.endDate}
                min={form.startDate}
                onChange={(event) => setForm({ ...form, endDate: event.target.value })}
              />
            </Field>
            <Field label="状态">
              <Select
                value={form.status}
                onChange={(event) => {
                  const status = event.target.value as ScheduleStatus
                  setForm({ ...form, status, ...(status === 'done' ? { progress: 100 } : {}) })
                }}
              >
                {SCHEDULE_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="进度（%）" hint={rolledUp ? '已有子项，自动汇总为只读' : undefined}>
              <Input
                type="number"
                min={0}
                max={100}
                disabled={rolledUp}
                value={form.progress}
                onChange={(event) =>
                  setForm({
                    ...form,
                    progress: Math.min(100, Math.max(0, Number(event.target.value) || 0)),
                  })
                }
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="负责人">
              <PersonSelect
                value={form.ownerId}
                onChange={(ownerId) => setForm({ ...form, ownerId })}
                source="both"
                allowCreate
              />
            </Field>
            <Field label="同级排序" hint="数字越小越靠前">
              <Input
                type="number"
                value={form.order}
                onChange={(event) => setForm({ ...form, order: Number(event.target.value) || 0 })}
              />
            </Field>
            <Field label="父节点（同清单内）" hint="用于思维导图 / 表格的层级展示">
              <Select
                value={form.parentId ?? ''}
                onChange={(event) => setForm({ ...form, parentId: event.target.value || null })}
              >
                <option value="">无（顶层任务）</option>
                {parentOptions.map(({ item, depth }) => (
                  <option key={item.id} value={item.id}>
                    {'　'.repeat(depth)}
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            {linkTargetPlan ? (
              <Field
                label="跨清单关联"
                hint={
                  planType === 'project'
                    ? '关联里程碑；关联后里程碑进度自动取关联子项均值'
                    : '关联项目计划任务；关联后父项进度自动取关联子项均值'
                }
              >
                <Select
                  value={form.linkId ?? ''}
                  onChange={(event) => setForm({ ...form, linkId: event.target.value || null })}
                >
                  <option value="">不关联</option>
                  {linkOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}（{fmtMonthDay(item.startDate)} ~ {fmtMonthDay(item.endDate)}）
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <Field label="跨清单关联" hint="里程碑计划无需设置">
                <Input value="—" disabled />
              </Field>
            )}
          </div>

          <Field
            label="前置依赖（同清单内）"
            hint="按住 Ctrl / Cmd 可多选；甘特图中会绘制依赖连线（T+ —> T）"
          >
            {dependencyOptions.length === 0 ? (
              <p className="text-xs text-slate-400">同清单暂无其他任务可作为前置依赖</p>
            ) : (
              <select
                multiple
                value={form.dependencies}
                onChange={(event) =>
                  setForm({
                    ...form,
                    dependencies: Array.from(event.target.selectedOptions).map(
                      (option) => option.value,
                    ),
                  })
                }
                className="h-24 w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {dependencyOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除任务"
        description={
          deleteCount > 1
            ? `「${deleting?.name}」下还有 ${deleteCount - 1} 个子任务，删除将一并移除它们并清理相关依赖与关联，确定继续吗？`
            : `确定删除任务「${deleting?.name}」吗？相关的依赖与关联字段会被自动清理。`
        }
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await handleDelete(deleting)
          setDeleting(null)
        }}
      />
    </div>
  )
}
