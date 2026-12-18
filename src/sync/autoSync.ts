import { DATA_CHANGED_EVENT, getLocalSettings } from '@/db/repo'
import { useSyncStore } from '@/stores/sync'

/** 数据变更后防抖 3 秒自动同步（需开启自动同步且同步已解锁） */
export function startAutoSync(): () => void {
  if (typeof window === 'undefined') return () => undefined
  let timer: number | undefined
  const scheduleSync = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(async () => {
      const settings = await getLocalSettings()
      const state = useSyncStore.getState()
      if (!settings.sync.autoSync) return
      if (!state.key || !state.meta || state.status === 'syncing') return
      if (!settings.sync.davUrl || !settings.sync.username || !settings.sync.appPassword) return
      try {
        await state.syncNow()
      } catch {
        // 状态已在 store 中记录，侧边栏/顶栏会提示
      }
    }, 3000)
  }
  window.addEventListener(DATA_CHANGED_EVENT, scheduleSync)
  return () => {
    window.removeEventListener(DATA_CHANGED_EVENT, scheduleSync)
    window.clearTimeout(timer)
  }
}