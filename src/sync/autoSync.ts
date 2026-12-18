import { DATA_CHANGED_EVENT, getLocalSettings } from '@/db/repo'
import { useSyncStore } from '@/stores/sync'

const DEBOUNCE_MS = 5000
const RETRY_WHILE_SYNCING_MS = 2500

/**
 * 数据变更后防抖自动同步（需开启自动同步且同步已解锁）。
 * 防抖 5 秒，避免连续编辑时反复触发跨网同步；同步进行中则等它结束后补一次。
 */
export function startAutoSync(): () => void {
  if (typeof window === 'undefined') return () => undefined
  let timer: number | undefined
  let disposed = false

  const scheduleSync = (delay = DEBOUNCE_MS) => {
    if (disposed) return
    window.clearTimeout(timer)
    timer = window.setTimeout(async () => {
      const settings = await getLocalSettings()
      if (!settings.sync.autoSync) return
      if (!settings.sync.davUrl || !settings.sync.username || !settings.sync.appPassword) return
      const state = useSyncStore.getState()
      if (!state.key || !state.meta) return
      if (state.status === 'syncing') {
        // 上一次同步还没结束：等它完成后再补一次，避免这次改动被漏掉
        scheduleSync(RETRY_WHILE_SYNCING_MS)
        return
      }
      try {
        await state.syncNow()
      } catch {
        // 状态已在 store 中记录，顶栏与系统管理页会提示
      }
    }, delay)
  }

  const onDataChanged = () => scheduleSync()
  window.addEventListener(DATA_CHANGED_EVENT, onDataChanged)
  return () => {
    disposed = true
    window.removeEventListener(DATA_CHANGED_EVENT, onDataChanged)
    window.clearTimeout(timer)
  }
}
