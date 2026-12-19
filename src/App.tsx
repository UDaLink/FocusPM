import { lazy, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AppShell } from '@/components/layout/AppShell'
import { useSettings } from '@/db/hooks'
import { ensureSeeded } from '@/db/repo'
import { startAutoSync } from '@/sync/autoSync'
import { useSyncStore } from '@/stores/sync'

const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'))
const ProjectListPage = lazy(() => import('@/features/projects/ProjectListPage'))
const ProjectLayout = lazy(() => import('@/features/projects/ProjectLayout'))
const ProjectOverviewPage = lazy(() => import('@/features/projects/ProjectOverviewPage'))
const ScopePage = lazy(() => import('@/features/scope/ScopePage'))
const SchedulePage = lazy(() => import('@/features/schedule/SchedulePage'))
const TeamPage = lazy(() => import('@/features/team/TeamPage'))
const StakeholdersPage = lazy(() => import('@/features/stakeholders/StakeholdersPage'))
const MeetingsPage = lazy(() => import('@/features/meetings/MeetingsPage'))
const RisksPage = lazy(() => import('@/features/risks/RisksPage'))
const IssuesPage = lazy(() => import('@/features/issues/IssuesPage'))
const DeliverablesPage = lazy(() => import('@/features/deliverables/DeliverablesPage'))
const ResourcesPage = lazy(() => import('@/features/resources/ResourcesPage'))
const RetrospectivePage = lazy(() => import('@/features/retrospective/RetrospectivePage'))
const ResourceCenterPage = lazy(() => import('@/features/resource-center/ResourceCenterPage'))
const CustomerCenterPage = lazy(() => import('@/features/customer-center/CustomerCenterPage'))
const MaterialsCenterPage = lazy(() => import('@/features/materials/MaterialsCenterPage'))
const ArchivePage = lazy(() => import('@/features/archive/ArchivePage'))
const TemplatesPage = lazy(() => import('@/features/templates/TemplatesPage'))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'))

function ThemeManager() {
  const settings = useSettings()
  const theme = settings?.theme ?? 'system'

  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      root.classList.toggle('dark', dark)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  return null
}

function NotFound() {
  return (
    <div className="flex h-64 flex-col items-center justify-center text-center">
      <p className="text-3xl font-semibold text-slate-300 dark:text-slate-700">404</p>
      <p className="mt-2 text-sm text-slate-500">页面不存在</p>
      <a href="/" className="mt-3 text-xs text-blue-600 hover:underline">
        返回工作台
      </a>
    </div>
  )
}

export default function App() {
  useEffect(() => {
    void ensureSeeded()
    void useSyncStore.getState().init()
    const stopAutoSync = startAutoSync()
    return () => stopAutoSync()
  }, [])

  return (
    <BrowserRouter>
      <ThemeManager />
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="projects" element={<ProjectListPage />} />
          <Route path="projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="overview" element={<ProjectOverviewPage />} />
            <Route path="scope" element={<ScopePage />} />
            <Route path="schedule" element={<SchedulePage />} />
            <Route path="team" element={<TeamPage />} />
            <Route path="stakeholders" element={<StakeholdersPage />} />
            <Route path="meetings" element={<MeetingsPage />} />
            <Route path="risks" element={<RisksPage />} />
            <Route path="issues" element={<IssuesPage />} />
            <Route path="deliverables" element={<DeliverablesPage />} />
            <Route path="resources" element={<ResourcesPage />} />
            <Route path="retrospective" element={<RetrospectivePage />} />
          </Route>
          <Route path="resources" element={<ResourceCenterPage />} />
          <Route path="customers" element={<CustomerCenterPage />} />
          <Route path="people" element={<Navigate to="/resources" replace />} />
          <Route element={<MaterialsCenterPage />}>
            <Route path="archive" element={<ArchivePage />} />
            <Route path="templates" element={<TemplatesPage />} />
          </Route>
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      <Toaster position="top-center" richColors closeButton />
    </BrowserRouter>
  )
}
