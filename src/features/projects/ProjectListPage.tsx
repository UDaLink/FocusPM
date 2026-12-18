import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { FolderKanban, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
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
import { useAllSyncedData, useProjects } from '@/db/hooks'
import { createRecord, defaultProjectDates, deleteProjectCascade, updateRecord } from '@/db/repo'
import {
  PROJECT_STATUS_OPTIONS,
  computeProjectProgress,
  optionLabel,
  optionTone,
} from '@/lib/constants'
import { cn, fmtDate, todayISO } from '@/lib/utils'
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

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Project | null>(null)
  const [form, setForm] = useState<ProjectForm>(emptyForm())
  const [deleting, setDeleting] = useState<Project | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return projects.filter((project) => {
      if (statusFilter !== 'all' && project.status !== statusFilter) return false
      if (keyword && !`${project.name} ${project.description}`.toLowerCase().includes(keyword)) return false
      return true
    })
  }, [projects, search, statusFilter])

  const openCreate = () => {
    setEditing(null)
    setForm(emptyForm())
    setModalOpen(true)
  }

  const openEdit = (project: Project) => {
    setEditing(project)
    setForm({
      name: project.name,
      description: project.description,
      status: project.status,
      startDate: project.startDate,
      endDate: project.endDate,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('请填写项目名称')
      return
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      toast.error('结束日期不能早于开始日期')
      return
    }
    try {
      if (editing) {
        await updateRecord('projects', editing.id, { ...form, name: form.name.trim() })
        toast.success('项目已更新')
        setModalOpen(false)
      } else {
        const created = await createRecord('projects', {
          ...form,
          name: form.name.trim(),
          pinned: false,
          lastVisitedAt: Date.now(),
        })
        toast.success('项目已创建')
        setModalOpen(false)
        navigate(`/projects/${created.id}/overview`)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const progressByProject = (projectId: string) => {
    const values = (all?.scheduleItems ?? [])
      .filter((item) => item.projectId === projectId && item.planType !== 'milestone')
      .map((item) => item.progress)
    return computeProjectProgress(values)
  }

  return (
    <div>
      <PageHeader
        title="项目中心"
        description="管理你负责的所有项目，进入单项目空间查看范围、进度、风险与交付物"
        actions={
          <Button variant="primary" onClick={openCreate}>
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

      {filtered.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-5 w-5" />}
          title={projects.length === 0 ? '还没有项目' : '没有匹配的项目'}
          description={
            projects.length === 0
              ? '新建一个项目，开始管理范围、进度、团队、风险与交付物。'
              : '试试调整搜索关键词或状态筛选。'
          }
          action={
            projects.length === 0 ? (
              <Button variant="primary" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" />
                新建项目
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="hidden items-center gap-4 border-b border-slate-200 bg-slate-50/80 px-4 py-2 text-[11px] font-medium tracking-wide text-slate-400 lg:flex dark:border-slate-800 dark:bg-slate-900/60">
            <span className="min-w-0 flex-1">项目</span>
            <span className="w-40 shrink-0">周期</span>
            <span className="w-36 shrink-0">进度</span>
            <span className="w-60 shrink-0">待关注</span>
            <span className="w-[92px] shrink-0 text-right">操作</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((project) => {
              const progress = progressByProject(project.id)
              const issues = (all?.issues ?? []).filter(
                (item) => item.projectId === project.id && item.status !== 'resolved' && item.status !== 'closed',
              ).length
              const risks = (all?.risks ?? []).filter(
                (item) => item.projectId === project.id && item.status !== 'closed',
              ).length
              const deliverables = (all?.deliverables ?? []).filter(
                (item) => item.projectId === project.id && item.status !== 'accepted',
              ).length
              return (
                <div
                  key={project.id}
                  className="group flex cursor-pointer flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 lg:flex-row lg:items-center lg:gap-4"
                  onClick={() => navigate(`/projects/${project.id}/overview`)}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {project.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                        <span className="truncate text-[14px] font-semibold text-slate-900 group-hover:text-blue-700 dark:text-slate-50 dark:group-hover:text-blue-300">
                          {project.name}
                        </span>
                        <Badge tone={optionTone(PROJECT_STATUS_OPTIONS, project.status)}>
                          {optionLabel(PROJECT_STATUS_OPTIONS, project.status)}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {project.description || '暂无项目目标描述'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 lg:flex-nowrap lg:gap-4">
                    <span className="text-[11px] tabular-nums text-slate-400 lg:w-40 lg:shrink-0">
                      {fmtDate(project.startDate)} ~ {fmtDate(project.endDate)}
                    </span>

                    <div className="flex items-center gap-2 lg:w-36 lg:shrink-0">
                      <ProgressBar value={progress} className="w-24 flex-1" />
                      <span className="w-9 shrink-0 text-right text-[11px] font-medium text-slate-600 tabular-nums dark:text-slate-300">
                        {progress}%
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-slate-500 lg:w-60 lg:shrink-0 dark:text-slate-400">
                      <span className={cn('whitespace-nowrap', issues > 0 && 'font-medium text-amber-600 dark:text-amber-400')}>
                        未闭环问题 {issues}
                      </span>
                      <span className={cn('whitespace-nowrap', risks > 0 && 'font-medium text-red-600 dark:text-red-400')}>
                        未关闭风险 {risks}
                      </span>
                      <span className="whitespace-nowrap">待验收交付 {deliverables}</span>
                    </div>

                    <div className="flex items-center gap-0.5 lg:w-[92px] lg:shrink-0 lg:justify-end lg:opacity-0 lg:transition-opacity lg:group-hover:opacity-100">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title={project.pinned ? '取消置顶' : '置顶'}
                        aria-label={project.pinned ? '取消置顶' : '置顶'}
                        onClick={(event) => {
                          event.stopPropagation()
                          void updateRecord('projects', project.id, { pinned: !project.pinned })
                        }}
                      >
                        {project.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="编辑项目"
                        aria-label="编辑项目"
                        onClick={(event) => {
                          event.stopPropagation()
                          openEdit(project)
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="删除项目"
                        aria-label="删除项目"
                        onClick={(event) => {
                          event.stopPropagation()
                          setDeleting(project)
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑项目' : '新建项目'}
        size="md"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              {editing ? '保存修改' : '创建项目'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="项目名称" required>
            <Input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="例如：XX 客户实施交付项目"
            />
          </Field>
          <Field label="项目目标 / 描述">
            <Textarea
              rows={3}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="一句话说明项目要达成的核心目标与交付边界"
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
              <Input
                type="date"
                value={form.endDate}
                onChange={(event) => setForm({ ...form, endDate: event.target.value })}
              />
            </Field>
          </div>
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