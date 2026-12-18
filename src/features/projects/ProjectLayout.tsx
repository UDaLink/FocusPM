import { useEffect } from 'react'
import { Link, NavLink, Outlet, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, ChevronRight, Loader2 } from 'lucide-react'
import { db } from '@/db/db'
import { touchProject } from '@/db/repo'
import { Badge } from '@/components/ui'
import { PROJECT_NAV_ITEMS, PROJECT_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import { cn, fmtDate } from '@/lib/utils'

export default function ProjectLayout() {
  const { projectId } = useParams<{ projectId: string }>()
  const project = useLiveQuery(async () => {
    if (!projectId) return null
    const record = await db.projects.get(projectId)
    return record && !record.deleted ? record : null
  }, [projectId])

  useEffect(() => {
    if (projectId && project) void touchProject(projectId)
  }, [projectId, project?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (project === undefined) {
    return (
      <div className="flex h-64 items-center justify-center text-slate-400">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    )
  }

  if (project === null) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">项目不存在或已删除</p>
        <Link to="/projects" className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          返回项目中心
        </Link>
      </div>
    )
  }

  return (
    <div>
      <div className="mb-3">
        <div className="mb-2 flex items-center gap-1 text-xs text-slate-400">
          <Link to="/projects" className="inline-flex items-center gap-1 hover:text-blue-600">
            项目中心
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span className="truncate text-slate-500 dark:text-slate-400">{project.name}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50">{project.name}</h1>
          <Badge tone={optionTone(PROJECT_STATUS_OPTIONS, project.status)}>
            {optionLabel(PROJECT_STATUS_OPTIONS, project.status)}
          </Badge>
          <span className="text-xs text-slate-400">
            {fmtDate(project.startDate)} ~ {fmtDate(project.endDate)}
          </span>
        </div>
      </div>

      <nav className="-mx-4 mb-5 flex items-center gap-0.5 overflow-x-auto border-b border-slate-200 px-4 sm:-mx-6 sm:px-6 dark:border-slate-800">
        {PROJECT_NAV_ITEMS.map((item) => (
          <NavLink
            key={item.key}
            to={item.key}
            className={({ isActive }) =>
              cn(
                '-mb-px shrink-0 border-b-2 px-3 py-2 text-[13px] font-medium whitespace-nowrap transition-colors',
                isActive
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
              )
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  )
}