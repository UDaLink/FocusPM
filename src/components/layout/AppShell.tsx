import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Bot,
  Building2,
  Cloud,
  CloudOff,
  FolderKanban,
  LayoutDashboard,
  Library,
  Loader2,
  Menu,
  Settings,
  Users,
  X,
} from 'lucide-react'
import { Button, Checkbox, Field, Input, Modal } from '@/components/ui'
import { useSettings } from '@/db/hooks'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { cn, fmtDateTime } from '@/lib/utils'
import { AiSidebar } from '@/features/ai/AiSidebar'

const MAIN_NAV = [
  { to: '/', label: '工作台', icon: LayoutDashboard, end: true },
  { to: '/projects', label: '项目中心', icon: FolderKanban, end: false },
  { to: '/resources', label: '资源中心', icon: Users, end: false },
  { to: '/customers', label: '客户中心', icon: Building2, end: false },
  {
    to: '/archive',
    label: '资料中心',
    icon: Library,
    end: false,
    matchPaths: ['/archive', '/templates'],
  },
]

function NavItem({
  to,
  label,
  icon: Icon,
  end,
  matchPaths,
  onNavigate,
}: {
  to: string
  label: string
  icon: typeof Users
  end?: boolean
  matchPaths?: string[]
  onNavigate?: () => void
}) {
  const { pathname } = useLocation()
  const matched = matchPaths?.some((path) => pathname === path || pathname.startsWith(`${path}/`))
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex h-8 items-center gap-2 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150',
          isActive || matched
            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100',
        )
      }
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{label}</span>
    </NavLink>
  )
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center gap-2 px-4">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-600 text-xs font-bold text-white">
          F
        </span>
        <span className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          FocusPM
        </span>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {MAIN_NAV.map((item) => (
          <NavItem key={item.to} {...item} onNavigate={onNavigate} />
        ))}
        <div className="my-2 border-t border-slate-200/70 dark:border-slate-800" />
        <NavItem to="/settings" label="系统管理" icon={Settings} onNavigate={onNavigate} />
      </nav>
      <div className="px-4 pb-3 text-[10px] leading-relaxed text-slate-400">
        <p>FocusPM v1.1.0 · MIT</p>
        <p className="mt-0.5">本地优先 · 端到端加密同步</p>
      </div>
    </div>
  )
}

function SyncStatusChip() {
  const navigate = useNavigate()
  const settings = useSettings()
  const status = useSyncStore((state) => state.status)
  const hasKey = useSyncStore((state) => Boolean(state.key))
  const keyReady = useSyncStore((state) => state.ready)
  const lastSyncAt = useSyncStore((state) => state.lastSyncAt)
  const error = useSyncStore((state) => state.error)
  const syncNow = useSyncStore((state) => state.syncNow)
  const openUnlockDialog = useUiStore((state) => state.openUnlockDialog)

  if (!settings || !keyReady) return null
  const configured = Boolean(
    settings.sync.davUrl.trim() &&
    settings.sync.username.trim() &&
    settings.sync.appPassword.trim(),
  )

  let label = '未配置同步'
  let tone = 'text-slate-400'
  let icon = <CloudOff className="h-3.5 w-3.5" />
  if (configured) {
    if (status === 'syncing') {
      label = '同步中…'
      tone = 'text-blue-600 dark:text-blue-400'
      icon = <Loader2 className="h-3.5 w-3.5 animate-spin" />
    } else if (status === 'error') {
      label = '同步失败'
      tone = 'text-red-600 dark:text-red-400'
      icon = <CloudOff className="h-3.5 w-3.5" />
    } else if (!hasKey) {
      label = '同步未解锁'
      tone = 'text-amber-600 dark:text-amber-400'
      icon = <CloudOff className="h-3.5 w-3.5" />
    } else if (lastSyncAt) {
      label = `已同步 ${fmtDateTime(lastSyncAt).slice(11)}`
      tone = 'text-emerald-600 dark:text-emerald-400'
      icon = <Cloud className="h-3.5 w-3.5" />
    } else {
      label = '等待同步'
      tone = 'text-slate-500'
      icon = <Cloud className="h-3.5 w-3.5" />
    }
  }

  const handleClick = () => {
    if (!configured) {
      navigate('/settings')
      return
    }
    if (!hasKey) {
      openUnlockDialog()
      return
    }
    if (status === 'syncing') return
    void syncNow()
      .then((summary) => {
        if (!summary) return
        toast.success(
          summary.skippedCollections > 0 &&
            summary.uploadedRecords === 0 &&
            summary.downloadedRecords === 0
            ? `已是最新（${(summary.durationMs / 1000).toFixed(1)}s）`
            : `同步完成：上传 ${summary.uploadedRecords} / 下载 ${summary.downloadedRecords} 条（${(summary.durationMs / 1000).toFixed(1)}s）`,
        )
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : '同步失败'))
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={error ?? label}
      className={cn(
        'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors hover:bg-slate-100 dark:hover:bg-slate-800',
        tone,
      )}
    >
      {icon}
      <span className="max-w-[140px] truncate">{label}</span>
    </button>
  )
}

function UnlockDialog() {
  const open = useUiStore((state) => state.unlockDialogOpen)
  const close = useUiStore((state) => state.closeUnlockDialog)
  const settings = useSettings()
  const unlock = useSyncStore((state) => state.unlock)
  const syncNow = useSyncStore((state) => state.syncNow)
  const [passphrase, setPassphrase] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    if (open) {
      setPassphrase('')
      setRemember(settings?.sync.rememberKey ?? true)
      setBusy(false)
    }
  }, [open, settings?.sync.rememberKey])

  const configured = Boolean(
    settings?.sync.davUrl.trim() &&
    settings?.sync.username.trim() &&
    settings?.sync.appPassword.trim(),
  )

  const handleUnlock = async () => {
    if (busy) return
    if (!passphrase.trim()) {
      toast.error('请输入同步口令')
      return
    }
    setBusy(true)
    try {
      await unlock(passphrase, remember)
      close()
      toast.success('同步已解锁，开始同步…')
      try {
        await syncNow()
        toast.success('同步完成')
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '同步失败')
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '解锁失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="解锁云同步"
      description="同步口令用于端到端加密，FocusPM 不会上传或保存它"
      size="sm"
      footer={
        <>
          <Button onClick={close}>取消</Button>
          <Button
            variant="primary"
            disabled={busy || !configured}
            onClick={() => void handleUnlock()}
          >
            {busy ? '解锁中…' : '解锁并同步'}
          </Button>
        </>
      }
    >
      {!configured ? (
        <div className="space-y-3 text-[13px] text-slate-600 dark:text-slate-300">
          <p>还没有填写 WebDAV 配置（坚果云地址、账号、应用密码）。</p>
          <Button
            variant="primary"
            onClick={() => {
              close()
              navigate('/settings')
            }}
          >
            去填写云同步配置
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Field
            label="同步口令"
            required
            hint="首次使用时会用该口令创建加密保险库；换设备请输入同一个口令"
          >
            <Input
              type="password"
              autoFocus
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void handleUnlock()
              }}
              placeholder="输入同步口令"
            />
          </Field>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Checkbox checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            记住此设备（免去每次打开浏览器重新输入）
          </label>
        </div>
      )}
    </Modal>
  )
}

export function AppShell() {
  const aiOpen = useUiStore((state) => state.aiOpen)
  const toggleAi = useUiStore((state) => state.toggleAi)
  const mobileNavOpen = useUiStore((state) => state.mobileNavOpen)
  const setMobileNavOpen = useUiStore((state) => state.setMobileNavOpen)

  return (
    <div className="flex h-full w-full overflow-hidden bg-white dark:bg-slate-950">
      {/* 桌面端左侧导航 */}
      <aside className="hidden w-[200px] shrink-0 border-r border-slate-200 bg-slate-50/60 md:block dark:border-slate-800 dark:bg-slate-900/40">
        <SidebarContent />
      </aside>

      {/* 移动端左侧导航抽屉 */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="animate-fade-in absolute inset-0 bg-slate-900/35"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="animate-fade-in absolute inset-y-0 left-0 w-[240px] border-r border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              aria-label="关闭导航"
              onClick={() => setMobileNavOpen(false)}
              className="absolute top-3 right-3 cursor-pointer rounded p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarContent onNavigate={() => setMobileNavOpen(false)} />
          </aside>
        </div>
      )}

      {/* 中间内容区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-3 backdrop-blur sm:px-4 dark:border-slate-800 dark:bg-slate-950/90">
          <div className="flex min-w-0 items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon-sm"
              className="md:hidden"
              aria-label="打开导航"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>
            <SyncStatusChip />
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant={aiOpen ? 'primary' : 'secondary'}
              size="sm"
              onClick={toggleAi}
              title="打开 / 收起 AI 助手侧边栏"
            >
              <Bot className="h-3.5 w-3.5" />
              AI 助手
            </Button>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6">
            <Suspense
              fallback={
                <div className="flex h-64 items-center justify-center text-slate-400">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      {/* 右侧推拉式 AI 侧边栏 */}
      <AiSidebar />
      <UnlockDialog />
    </div>
  )
}
