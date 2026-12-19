import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { FolderOpen, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  SearchInput,
  Select,
  Tabs,
  Textarea,
} from '@/components/ui'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps } from '@/components/grid/collection'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { GridUndoAction, SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { db } from '@/db/db'
import { useAllSyncedData, useProjects } from '@/db/hooks'
import {
  PROJECT_COLLECTIONS,
  bulkRestoreRecords,
  defaultProjectDates,
  deleteProjectCascade,
  updateRecord,
} from '@/db/repo'
import {
  PROJECT_STATUS_OPTIONS,
  computeProjectProgress,
  optionLabel,
  optionTone,
} from '@/lib/constants'
import { cn, todayISO } from '@/lib/utils'
import type { Project, ProjectStatus } from '@/types/models'

interface ProjectForm {
  name: string
  description: string
  status: ProjectStatus
  startDate: string
  endDate: string
}

function emptyForm(): ProjectForm {
  const dates = defaultProjectDates()
  return { name: '', description: '', status: 'active', ...dates }
}

export default function ProjectListPage() {
  const navigate = useNavigate()
  const projects = useProjects()
  const all = useAllSyncedData()
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'projects' })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all')
  const [editing, setEditing] = useState<Project | null>(null)
  const [form, setForm] = useState<ProjectForm>(emptyForm())
  const [deleting, setDeleting] = useState<Project | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return projects.filter((project) => {
      if (statusFilter !== 'all' && project.status !== statusFilter) return false
      if (
        keyword &&
        !`${project.name} ${project.description}`.toLowerCase().includes(keyword) &&
        !cf.matchesSearch(project, keyword)
      )
        return false
      return true
    })
  }, [projects, search, statusFilter, cf])

  const statsMap = useMemo(() => {
    const map = new Map<
      string,
      { progress: number; issues: number; risks: number; deliverables: number }
    >()
    for (const project of projects) {
      const progress = computeProjectProgress(
        (all?.scheduleItems ?? [])
          .filter((item) => item.projectId === project.id && item.planType !== 'milestone')
          .map((item) => item.progress),
      )
      const issues = (all?.issues ?? []).filter(
        (item) => item.projectId === project.id && item.status !== 'resolved' && item.status !== 'closed',
      ).length
      const risks = (all?.risks ?? []).filter(
        (item) => item.projectId === project.id && item.status !== 'closed',
      ).length
      const deliverables = (all?.deliverables ?? []).filter(
        (item) => item.projectId === project.id && item.status !== 'accepted',
      ).length
      map.set(project.id, { progress, issues, risks, deliverables })
    }
    return map
  }, [projects, all])

  const openEdit = (project: Project) => {
    setEditing(project)
    cfForm.start(project)
    setForm({
      name: project.name,
      description: project.description,
      status: project.status,
      startDate: project.startDate,
      endDate: project.endDate,
    })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.name.trim()) {
      toast.error('请填写项目名称')
      return
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      toast.error('结束日期不能早于开始日期')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    await updateRecord('projects', editing.id, {
      ...form,
      name: form.name.trim(),
      customValues: cfForm.build(editing),
    })
    toast.success('项目已更新')
    setEditing(null)
  }

  /** 批量删除项目：快照项目及其全部子表记录，Ctrl+Z 可整包恢复 */
  const handleDeleteRows = async (selected: Project[]): Promise<GridUndoAction> => {
    const ids = selected.map((project) => project.id)
    const idSet = new Set(ids)
    const snapshots: Array<{ collection: string; rows: any[] }> = [
      { collection: 'projects', rows: selected.map((project) => ({ ...project })) },
    ]
    for (const name of PROJECT_COLLECTIONS) {
      const rows = ((await db.table(name).toArray()) as any[]).filter(
        (row) => !row.deleted && idSet.has(row.projectId),
      )
      if (rows.length > 0) snapshots.push({ collection: name, rows })
    }
    for (const id of ids) await deleteProjectCascade(id)
    return {
      label: `删除 ${ids.length} 个项目`,
      undo: async () => {
        for (const snap of snapshots) {
          await bulkRestoreRecords(snap.collection as never, snap.rows as never)
        }
      },
      redo: async () => {
        for (const id of ids) await deleteProjectCascade(id)
      },
    }
  }

  const columns: SpreadsheetColumn<Project>[] = [
    {
      id: 'name',
      header: '项目名称',
      width: 220,
      required: true,
      applyPatch: (value) => ({ name: String(value ?? '').trim() }),
      render: (value, row) => (
        <div className="flex min-w-0 items-center gap-1.5">
          {row.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
        </div>
      ),
    },
    {
      id: 'status',
      header: '状态',
      width: 100,
      type: 'select',
      options: PROJECT_STATUS_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(PROJECT_STATUS_OPTIONS, value as ProjectStatus)}>
          {optionLabel(PROJECT_STATUS_OPTIONS, value as string)}
        </Badge>
      ),
    },
    { id: 'description', header: '项目目标 / 描述', width: 260, type: 'textarea' },
    { id: 'startDate', header: '开始日期', width: 130, type: 'date' },
    { id: 'endDate', header: '结束日期', width: 130, type: 'date' },
    {
      id: 'progress',
      header: '进度',
      width: 150,
      readOnly: true,
      sortable: true,
      getValue: (row) => statsMap.get(row.id)?.progress ?? 0,
      format: (value) => `${Number(value ?? 0)}%`,
      render: (value) => (
        <div className="flex items-center gap-2">
          <ProgressBar value={Number(value ?? 0)} className="w-20 flex-1" />
          <span className="w-9 shrink-0 text-right text-[11px] font-medium text-slate-600 tabular-nums dark:text-slate-300">
            {Number(value ?? 0)}%
          </span>
        </div>
      ),
    },
    {
      id: 'attention',
      header: '待关注',
      width: 260,
      readOnly: true,
      sortable: false,
      getValue: (row) => {
        const stats = statsMap.get(row.id)
        return `${stats?.issues ?? 0}-${stats?.risks ?? 0}-${stats?.deliverables ?? 0}`
      },
      render: (_value, row) => {
        const stats = statsMap.get(row.id) ?? { issues: 0, risks: 0, deliverables: 0, progress: 0 }
        return (
          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className={cn('whitespace-nowrap', stats.issues > 0 && 'font-medium text-amber-600 dark:text-amber-400')}>
              未闭环问题 {stats.issues}
            </span>
            <span className={cn('whitespace-nowrap', stats.risks > 0 && 'font-medium text-red-600 dark:text-red-400')}>
              未关闭风险 {stats.risks}
            </span>
            <span className="whitespace-nowrap">待验收交付 {stats.deliverables}</span>
          </div>
        )
      },
    },
    {
      id: 'actions',
      header: '操作',
      width: 136,
      readOnly: true,
      sortable: false,
      hideable: false,
      render: (_value, row) => (
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            title="进入项目"
            aria-label="进入项目"
            onClick={() => navigate(`/projects/${row.id}/overview`)}
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title={row.pinned ? '取消置顶' : '置顶'}
            aria-label={row.pinned ? '取消置顶' : '置顶'}
            onClick={() => void updateRecord('projects', row.id, { pinned: !row.pinned })}
          >
            {row.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </Button>
          <Button variant="ghost" size="icon-sm" title="编辑项目" aria-label="编辑项目" onClick={() => openEdit(row)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="删除项目" aria-label="删除项目" onClick={() => setDeleting(row)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="项目中心"
        description="管理你负责的所有项目，进入单项目空间查看范围、进度、风险与交付物"
        actions={
          <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
            <Plus className="h-3.5 w-3.5" />
            新建项目
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={statusFilter}
          onChange={setStatusFilter}
          tabs={[
            { value: 'all', label: '全部', count: projects.length },
            { value: 'active', label: '进行中', count: projects.filter((p) => p.status === 'active').length },
            { value: 'paused', label: '暂停', count: projects.filter((p) => p.status === 'paused').length },
            { value: 'completed', label: '已完成', count: projects.filter((p) => p.status === 'completed').length },
          ]}
          className="border-b-0"
        />
        <SearchInput value={search} onChange={setSearch} placeholder="搜索项目名称或描述…" className="w-full sm:w-64" />
      </div>

      <SpreadsheetGrid<Project>
        tableId="projects:all"
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="项目中心"
        createDefaults={() => ({
          ...emptyForm(),
          pinned: false,
          lastVisitedAt: Date.now(),
        })}
        normalizeCreate={(draft) => ({
          ...draft,
          name: draft.name.trim(),
          pinned: false,
          lastVisitedAt: Date.now(),
        })}
        validateRow={(row) => {
          const errors: Record<string, string> = {}
          if (row.startDate && row.endDate && row.endDate < row.startDate) {
            errors.endDate = '结束日期不能早于开始日期'
          }
          return errors
        }}
        {...collectionGridProps('projects')}
        onDeleteRows={handleDeleteRows}
        deleteConfirm={{
          title: '批量删除项目',
          description: (count) =>
            `确认删除选中的 ${count} 个项目吗？项目的范围、进度、团队、相关方、会议、风险、问题、交付物、项目资料与复盘都会一并删除（不影响归档库文件、资源中心和客户中心档案），删除后可在表格内按 Ctrl+Z 撤销。`,
          confirmText: '删除项目',
        }}
        emptyText={projects.length === 0 ? '还没有项目，点击下方“新增一行”新建项目' : '没有匹配的项目'}
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑项目"
        size="md"
        footer={
          <>
            <Button onClick={() => setEditing(null)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存修改
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="项目名称" required>
            <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <Field label="项目目标 / 描述">
            <Textarea
              rows={3}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="项目状态">
              <Select
                value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value as ProjectStatus })}
              >
                {PROJECT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="开始日期">
              <Input
                type="date"
                value={form.startDate || todayISO()}
                onChange={(event) => setForm({ ...form, startDate: event.target.value })}
              />
            </Field>
            <Field label="结束日期">
              <Input type="date" value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })} />
            </Field>
          </div>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除项目"
        description={
          <span>
            确定删除项目「{deleting?.name}」吗？该项目的范围、进度、团队、相关方、会议、风险、问题、交付物、项目资料与复盘都会一并删除（归档库中的文件不受影响），同步后会从其他设备一并删除，无法恢复。
          </span>
        }
        confirmText="删除项目"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) {
            await deleteProjectCascade(deleting.id)
            toast.success('项目已删除')
          }
          setDeleting(null)
        }}
      />
    </div>
  )
}
