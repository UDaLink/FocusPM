import { create } from 'zustand'
import { getLocalSettings, saveLocalSettings } from '@/db/repo'
import {
  bytesToBase64,
  decryptJson,
  deriveKey,
  exportKeyToBase64,
  generateSalt,
  importKeyFromBase64,
  KDF_ITERATIONS,
  normalizeCryptoError,
  type VaultMeta,
} from '@/sync/crypto'
import { DavClient } from '@/sync/dav'
import {
  createVaultMeta,
  parseRemoteMeta,
  putRemoteMeta,
  REMOTE_META,
  syncVault,
  type SyncSummary,
} from '@/sync/engine'

interface SyncState {
  ready: boolean
  key: CryptoKey | null
  meta: VaultMeta | null
  status: 'idle' | 'syncing' | 'success' | 'error'
  error: string | null
  lastSyncAt: number | null
  lastSummary: SyncSummary | null
  init: () => Promise<void>
  unlock: (passphrase: string, remember: boolean) => Promise<void>
  lock: () => Promise<void>
  syncNow: () => Promise<SyncSummary | null>
  /** 各集合上次同步成功时的远端 ETag，用于跳过未变化的集合 */
  lastEtags: Record<string, string> | null
}

async function buildDavClient(): Promise<DavClient> {
  const settings = await getLocalSettings()
  const { davUrl, username, appPassword } = settings.sync
  if (!davUrl.trim() || !username.trim() || !appPassword.trim()) {
    throw new Error('请先在「系统管理 → 云同步」填写 WebDAV 配置')
  }
  return new DavClient({ url: davUrl, username, appPassword })
}

export const useSyncStore = create<SyncState>((set, get) => ({
  ready: false,
  key: null,
  meta: null,
  status: 'idle',
  error: null,
  lastSyncAt: null,
  lastSummary: null,
  lastEtags: null,

  init: async () => {
    const settings = await getLocalSettings()
    let key: CryptoKey | null = null
    let meta: VaultMeta | null = null
    if (settings.sync.rememberKey && settings.syncKeyBase64 && settings.syncSalt) {
      try {
        key = await importKeyFromBase64(settings.syncKeyBase64)
        meta = {
          v: 1,
          salt: settings.syncSalt,
          iterations: settings.syncKdfIterations ?? KDF_ITERATIONS,
          createdAt: 0,
        }
      } catch {
        key = null
        meta = null
      }
    }
    set({
      ready: true,
      key,
      meta,
      status: settings.lastSyncStatus === 'error' ? 'error' : 'idle',
      error: settings.lastSyncError ?? null,
      lastSyncAt: settings.lastSyncAt ?? null,
      lastEtags: settings.syncETags ?? null,
    })
    if (key && meta && settings.sync.autoSync) {
      void get()
        .syncNow()
        .catch(() => undefined)
    }
  },

  unlock: async (passphrase: string, remember: boolean) => {
    if (!passphrase.trim()) throw new Error('同步口令不能为空')
    const dav = await buildDavClient()
    // 一次批量请求同时取元数据与项目集合：既判断是否已存在保险库，也顺带验证口令
    const bootstrap = await dav.getFiles([REMOTE_META, 'FocusPM/data/projects.enc'])
    let meta = parseRemoteMeta(bootstrap.get(REMOTE_META))
    const existing = bootstrap.get('FocusPM/data/projects.enc') ?? null
    if (!meta) {
      meta = createVaultMeta(bytesToBase64(generateSalt()))
      await putRemoteMeta(dav, meta)
    }
    const key = await deriveKey(passphrase, meta.salt, meta.iterations)

    // 如果云端已有数据，立即验证口令是否正确
    if (existing) {
      try {
        await decryptJson(key, existing)
      } catch (error) {
        throw normalizeCryptoError(error)
      }
    }

    const keyBase64 = remember ? await exportKeyToBase64(key) : undefined
    await saveLocalSettings({
      sync: { rememberKey: remember },
      syncKeyBase64: keyBase64,
      syncSalt: meta.salt,
      syncKdfIterations: meta.iterations,
      lastSyncStatus: undefined,
      lastSyncError: undefined,
    })
    set({ key, meta, status: 'idle', error: null })
  },

  lock: async () => {
    await saveLocalSettings({
      syncKeyBase64: undefined,
      syncSalt: undefined,
      syncKdfIterations: undefined,
      sync: { rememberKey: false },
    })
    set({ key: null, meta: null, status: 'idle', error: null })
  },

  syncNow: async () => {
    if (get().status === 'syncing') return null
    const { key, meta } = get()
    if (!key || !meta) throw new Error('同步尚未解锁：请先输入同步口令')
    const dav = await buildDavClient()
    set({ status: 'syncing', error: null })
    try {
      const { summary: rawSummary, etags, versions, ifMatch } = await syncVault(dav, key, meta)
      const summary: SyncSummary = { ...rawSummary, accelerated: dav.isLocalAccelerated() }
      set({
        status: 'success',
        error: null,
        lastSyncAt: summary.at,
        lastSummary: summary,
        lastEtags: etags,
      })
      await saveLocalSettings({
        lastSyncAt: summary.at,
        lastSyncStatus: 'success',
        lastSyncError: undefined,
        syncETags: etags,
        syncVersions: versions,
        syncIfMatch: ifMatch,
      })
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('focuspm:sync-finished'))
      }
      return summary
    } catch (error) {
      const normalized = normalizeCryptoError(error)
      const message = normalized.message || '同步失败'
      set({ status: 'error', error: message })
      await saveLocalSettings({ lastSyncStatus: 'error', lastSyncError: message })
      throw normalized
    }
  },
}))