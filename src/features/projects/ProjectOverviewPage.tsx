import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, CheckSquare, CircleAlert, FileCheck2, ListTree, Pencil } from 'lucide-react'
import { Badge, Button, Card, Field, Input, Modal, ProgressBar, Select, Textarea } from '@/components/ui'
import { useLiveRecords, useProject } from '@/db/hooks'
import { computeScheduleProgress } from '@/db/aggregate'
import { updateRecord } from '@/db/repo'
import {
  PROJECT_NAV_ITEMS,
  PROJECT_STATUS_OPTIONS,
  computeProjectProgress,
  optionLabel,
  optionTone,
} from '@/lib/constants'
import { fmtDate, fmtDateTime } from '@/lib/utils'
import type { ProjectStatus } from '@/types/models'

export default function ProjectOverviewPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const project = useProject(projectId)
  const scopeNodes = useLiveRecords('scopeNodes', projectId)
  const scheduleItems = useLiveRecords('scheduleItems', projectId)
  const issues = useLiveRecords('issues', projectId)
  const risks = useLiveRecords('risks', projectId)
  const deliverables = useLiveRecords('deliverables', projectId)
  const meetings = useLiveRecords('meetings', projectId)

  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState({
    name: '',
    description: '',
    status: 'active' as ProjectStatus,
    startDate: '',
    endDate: '',
  })

  const progressInfo = useMemo(() => computeScheduleProgress(scheduleItems), [scheduleItems])
  const overallProgress = useMemo(() => {
    const values = scheduleItems
      .filter((item) => item.planType !== 'milestone')
      .map((item) => progressInfo.get(item.id)?.progress ?? item.progress)
    return computeProjectProgress(values)
  }, [scheduleItems, progressInfo])

  if (!project) return null

  const openIssues = issues.filter((item) => item.status !== 'resolved' && item.status !== 'closed').length
  const openRisks = risks.filter((item) => item.status !== 'closed').length
  const pendingDeliverables = deliverables.filter((item) => item.status !== 'accepted').length
  const doneMilestones = scheduleItems.filter(
    (item) => item.planType === 'milestone' && item.status === 'done',
  ).length
  const milestoneCount = scheduleItems.filter((item) => item.planType === 'milestone').length

  const openEdit = () => {
    setForm({
      name: project.name,
      description: project.description,
      status: project.status,
      startDate: project.startDate,
      endDate: project.endDate,
    })
    setEditOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('项目名称不能为空')
      return
    }
    try {
      await updateRecord('projects', project.id, { ...form, name: form.name.trim() })
      toast.success('项目信息已更新')
      setEditOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const metrics = [
    {
      label: '范围节点',
      value: scopeNodes.length,
      hint: `${scopeNodes.filter((item) => item.status === 'done').length} 个已完成`,
      icon: ListTree,
      to: 'scope',
      tone: 'text-blue-600 bg-blue-50 dark:bg-blue-950/60 dark:text-blue-400',
    },
    {
      label: '未闭环问题',
      value: openIssues,
      hint: `共 ${issues.length} 个问题`,
      icon: CircleAlert,
      to: 'issues',
      tone: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-400',
    },
    {
      label: '未关闭风险',
      value: openRisks,
      hint: `共 ${risks.length} 个风险`,
      icon: AlertTriangle,
      to: 'risks',
      tone: 'text-red-600 bg-red-50 dark:bg-red-950/60 dark:text-red-400',
    },
    {
      label: '待验收交付物',
      value: pendingDeliverables,
      hint: `共 ${deliverables.length} 个交付物`,
      icon: FileCheck2,
      to: 'deliverables',
      tone: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-400',
    },
    {
      label: '里程碑',
      value: `${doneMilestones}/${milestoneCount}`,
      hint: '已完成 / 总数',
      icon: CheckSquare,
      to: 'schedule',
      tone: 'text-cyan-600 bg-cyan-50 dark:bg-cyan-950/60 dark:text-cyan-400',
    },
    {
      label: '会议记录',
      value: meetings.length,
      hint: `${meetings.reduce((sum, item) => sum + item.actionItems.filter((action) => action.status !== 'done').length, 0)} 条未完成待办`,
      icon: CheckSquare,
      to: 'meetings',
      tone: 'text-slate-600 bg-slate-100 dark:bg-slate-800 dark:text-slate-300',
    },
  ]

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map((metric) => {
          const Icon = metric.icon
          return (
            <Link
              key={metric.label}
              to={metric.to}
              className="rounded-lg border border-slate-200 bg-white p-3.5 transition-all duration-150 hover:border-blue-300 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-800"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500 dark:text-slate-400">{metric.label}</span>
                <span className={`flex h-6 w-6 items-center justify-center rounded-md ${metric.tone}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-2 text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                {metric.value}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">{metric.hint}</p>
            </Link>
          )
        })}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">项目信息</h2>
              <p className="mt-0.5 text-xs text-slate-400">项目的基本情况与核心目标</p>
            </div>
            <Button size="sm" onClick={openEdit}>
              <Pencil className="h-3.5 w-3.5" />
              编辑
            </Button>
          </div>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-slate-400">项目名称</dt>
              <dd className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-100">{project.name}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">项目状态</dt>
              <dd className="mt-1">
                <Badge tone={optionTone(PROJECT_STATUS_OPTIONS, project.status)}>
                  {optionLabel(PROJECT_STATUS_OPTIONS, project.status)}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">开始日期</dt>
              <dd className="mt-1 text-sm text-slate-700 dark:text-slate-200">{fmtDate(project.startDate)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">结束日期</dt>
              <dd className="mt-1 text-sm text-slate-700 dark:text-slate-200">{fmtDate(project.endDate)}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-400">项目目标 / 描述</dt>
              <dd className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-slate-700 dark:text-slate-200">
                {project.description || '暂无描述'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">创建时间</dt>
              <dd className="mt-1 text-xs text-slate-500">{fmtDateTime(project.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">最近更新</dt>
              <dd className="mt-1 text-xs text-slate-500">{fmtDateTime(project.updatedAt)}</dd>
            </div>
          </dl>
        </Card>

        <Card className="flex flex-col p-5">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">整体进度</h2>
          <p className="mt-0.5 text-xs text-slate-400">按全部进度任务（不含里程碑）的当前进度计算</p>
          <div className="mt-5 flex items-end gap-2">
            <span className="text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {overallProgress}
            </span>
            <span className="pb-1 text-sm text-slate-400">%</span>
          </div>
          <ProgressBar value={overallProgress} className="mt-3 h-2" />
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
            <div>
              <p className="text-slate-400">进度任务</p>
              <p className="mt-0.5 font-medium text-slate-700 dark:text-slate-200">{scheduleItems.length} 项</p>
            </div>
            <div>
              <p className="text-slate-400">已完成任务</p>
              <p className="mt-0.5 font-medium text-slate-700 dark:text-slate-200">
                {scheduleItems.filter((item) => item.status === 'done').length} 项
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {PROJECT_NAV_ITEMS.slice(1, 7).map((item) => (
              <Link
                key={item.key}
                to={item.key}
                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-500 transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:text-slate-400 dark:hover:border-blue-800 dark:hover:text-blue-400"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </Card>
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑项目信息"
        size="md"
        footer={
          <>
            <Button onClick={() => setEditOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存修改
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="项目名称" required>
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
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
                value={form.startDate}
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
    </div>
  )
}