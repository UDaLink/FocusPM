import { NavLink, Outlet } from 'react-router-dom'
import { Library, Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/ui'
import { cn } from '@/lib/utils'

const TABS = [
  { to: '/archive', label: '归档库', icon: Library },
  { to: '/templates', label: '模板库', icon: Sparkles },
]

export default function MaterialsCenterPage() {
  return (
    <div>
      <PageHeader
        title="资料中心"
        description="统一管理归档文件、文档链接与可复用文本模板；归档库会自动汇总各项目「项目资料」中登记的文档链接，原件保存在本地并随加密数据同步"
      />

      <nav
        aria-label="资料中心视图"
        className="mb-4 inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-900"
      >
        {TABS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors duration-150',
                isActive
                  ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-800 dark:text-blue-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200',
              )
            }
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  )
}
