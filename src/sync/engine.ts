import { db } from '@/db/db'
import { getLocalSettings, tableOf, type AnyRecord } from '@/db/repo'
import { SYNC_COLLECTIONS, type ArchiveItem } from '@/types/models'
import { uid } from '@/lib/utils'
import {
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  KDF_ITERATIONS,
  normalizeCryptoError,
  type VaultMeta,
} from './crypto'
import type { DavTransport } from './dav'
import { mergeRecords } from './merge'

export const REMOTE_ROOT = 'FocusPM'
export const REMOTE_META = 'FocusPM/meta.json'
export const REMOTE_DATA_DIR = 'FocusPM/data'
export const REMOTE_FILES_DIR = 'FocusPM/files'

const MAX_SNAPSHOTS = 3
/** 归档文件体积大，单独并发执行 */
const FILE_CONCURRENCY = 3
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface SyncSummary {
  at: number
  uploadedRecords: number
  downloadedRecords: number
  uploadedFiles: number
  downloadedFiles: number
  deletedFiles: number
  /** 本次跳过的集合数（远端 ETag 未变且本地无改动） */
  skippedCollections: number
  /** 本次同步耗时（毫秒） */
  durationMs: number
}

export interface SyncResult {
  summary: SyncSummary
  /** 各集合最新的远端 ETag，供下次同步判断是否跳过 */
  etags: Record<string, string>
  /** 本次读取时各集合的本地最大 updatedAt，下次据此判断本地是否有新改动 */
  versions: Record<string, number>
}

export async function fetchRemoteMeta(dav: DavTransport): Promise<VaultMeta | null> {
  const bytes = await dav.getFile(REMOTE_META)
  if (!bytes) return null
  let parsed: VaultMeta
  try {
    parsed = JSON.parse(decoder.decode(bytes)) as VaultMeta
  } catch {
    throw new Error('云端同步元数据格式不正确')
  }
  if (!parsed || parsed.v !== 1 || !parsed.salt || !parsed.iterations) {
    throw new Error('云端同步元数据格式不正确')
  }
  return parsed
}

export function createVaultMeta(saltBase64: string): VaultMeta {
  return {
    v: 1,
    salt: saltBase64,
    iterations: KDF_ITERATIONS,
    createdAt: Date.now(),
  }
}

/** 并行创建目录（MKCOL 对已存在目录返回 405，可安全重复调用） */
export async function ensureRemoteStructure(dav: DavTransport): Promise<void> {
  await dav.ensureDir(REMOTE_ROOT)
  await Promise.all([dav.ensureDir(REMOTE_DATA_DIR), dav.ensureDir(REMOTE_FILES_DIR)])
}

export async function putRemoteMeta(dav: DavTransport, meta: VaultMeta): Promise<void> {
  await dav.ensureDir(REMOTE_ROOT)
  await dav.putFile(REMOTE_META, JSON.stringify(meta))
}

async function saveSnapshot(merged: Record<string, unknown[]>): Promise<void> {
  const now = Date.now()
  await db.syncSnapshots.add({
    id: uid(),
    createdAt: now,
    data: JSON.stringify(merged),
  })
  const all = await db.syncSnapshots.orderBy('createdAt').reverse().toArray()
  if (all.length > MAX_SNAPSHOTS) {
    await db.syncSnapshots.bulkDelete(all.slice(MAX_SNAPSHOTS).map((item) => item.id))
  }
}

/** 有并发上限的批量执行 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++
      if (index >= items.length) return
      results[index] = await task(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

function maxUpdatedAt(rows: AnyRecord[]): number {
  let max = 0
  for (const row of rows) {
    if (typeof row.updatedAt === 'number' && row.updatedAt > max) max = row.updatedAt
  }
  return max
}

type CollectionName = (typeof SYNC_COLLECTIONS)[number]

/**
 * 全量同步（批量往返优化版）：
 * 1. 一次批量 PROPFIND 拿到 data / files 目录清单（含 ETag）；
 * 2. 远端 ETag 与上次一致且本地无改动 → 跳过该集合；其余集合一次批量 GET 下载；
 * 3. 本地解密合并后，一次批量 PUT 上传所有变化的集合；
 * 4. 本地写回合并进单个 IndexedDB 事务。
 * 稳态（无改动）只需 1 次浏览器往返，有改动时通常 3 次。
 */
export async function syncVault(dav: DavTransport, key: CryptoKey, _meta: VaultMeta): Promise<SyncResult> {
  const started = Date.now()
  const settings = await getLocalSettings()
  // 兼容旧版本：早期只记录 lastSyncAt，没有 per-collection 版本号
  const previousEtags = settings.syncETags ?? {}
  const previousVersions = settings.syncVersions ?? {}

  let downloadedRecords = 0
  let uploadedFiles = 0
  let downloadedFiles = 0
  let deletedFiles = 0
  const mergedSnapshot: Record<string, unknown[]> = {}

  // ---------- 阶段 1：目录探测 ----------
  let probes = await dav.probeDirs([REMOTE_DATA_DIR, REMOTE_FILES_DIR])
  let dataEntries = probes.get(REMOTE_DATA_DIR) ?? null
  let fileEntries = probes.get(REMOTE_FILES_DIR) ?? null
  if (dataEntries === null || fileEntries === null) {
    await ensureRemoteStructure(dav)
    probes = await dav.probeDirs([REMOTE_DATA_DIR, REMOTE_FILES_DIR])
    dataEntries = probes.get(REMOTE_DATA_DIR) ?? []
    fileEntries = probes.get(REMOTE_FILES_DIR) ?? []
  }

  const remoteIndex = new Map<string, { etag?: string; size?: number }>()
  for (const entry of dataEntries) {
    if (entry.isDir) continue
    remoteIndex.set(entry.name, { etag: entry.etag, size: entry.size })
  }

  // ---------- 阶段 2：读取本地数据并挑选需要下载的集合 ----------
  const locals = await Promise.all(
    SYNC_COLLECTIONS.map(async (collection) => ({
      collection,
      rows: (await tableOf(collection).toArray()) as unknown as AnyRecord[],
    })),
  )

  const plans = locals.map(({ collection, rows }) => {
    const fileName = `${collection}.enc`
    const remote = remoteIndex.get(fileName)
    const version = maxUpdatedAt(rows)
    const knownVersion = previousVersions[collection]
    // 本地记录在这之后没有任何写入，才认为「本地无改动」
    const unchangedLocally = typeof knownVersion === 'number' && version <= knownVersion
    const unchangedRemotely = Boolean(remote?.etag && previousEtags[collection] === remote.etag)
    const skip = Boolean(remote && unchangedRemotely && unchangedLocally)
    return { collection, rows, remote, fileName, version, skip }
  })

  const downloadPaths = plans
    .filter((plan) => plan.remote && !plan.skip)
    .map((plan) => `${REMOTE_DATA_DIR}/${plan.fileName}`)
  const downloads =
    downloadPaths.length > 0
      ? await dav.getFiles(downloadPaths)
      : new Map<string, Uint8Array | null>()

  // ---------- 阶段 3：解密 + 合并（纯本地 CPU） ----------
  const merged = new Map<string, AnyRecord[]>()
  const localDirty: Array<{ collection: CollectionName; rows: AnyRecord[] }> = []
  const pendingUploads: Array<{ path: string; collection: CollectionName; data: Uint8Array }> = []
  let skippedCollections = 0

  for (const plan of plans) {
    const { collection } = plan
    if (plan.skip) {
      merged.set(collection, plan.rows)
      skippedCollections++
      continue
    }
    // 云端还没有该集合、本地也没有数据：无需合并与上传
    if (!plan.remote && plan.rows.length === 0) {
      merged.set(collection, plan.rows)
      skippedCollections++
      continue
    }
    let remoteRows: AnyRecord[] = []
    const remoteBytes = downloads.get(`${REMOTE_DATA_DIR}/${plan.fileName}`) ?? null
    if (plan.remote && remoteBytes) {
      try {
        const parsed = await decryptJson<AnyRecord[]>(key, remoteBytes)
        if (!Array.isArray(parsed)) throw new Error('云端数据结构异常')
        remoteRows = parsed
      } catch (error) {
        throw normalizeCryptoError(error)
      }
    }
    const result = mergeRecords(plan.rows, remoteRows)
    merged.set(collection, result.merged)
    downloadedRecords += result.pulled
    if (result.localDirty.length > 0) localDirty.push({ collection, rows: result.localDirty })
    if (result.remoteChanged > 0) {
      pendingUploads.push({
        path: `${REMOTE_DATA_DIR}/${plan.fileName}`,
        collection,
        data: await encryptJson(key, result.merged),
      })
    }
  }

  // ---------- 阶段 4：批量上传 + 单事务写回本地 ----------
  const uploadedEtags =
    pendingUploads.length > 0
      ? await dav.putFiles(pendingUploads.map((item) => ({ path: item.path, data: item.data })))
      : new Map<string, string | undefined>()
  const uploadedRecords = pendingUploads.length

  if (localDirty.length > 0) {
    const tables = localDirty.map((item) => tableOf(item.collection))
    await db.transaction('rw', tables, async () => {
      for (const item of localDirty) {
        await tableOf(item.collection).bulkPut(item.rows as never)
      }
    })
  }

  for (const [collection, rows] of merged) mergedSnapshot[collection] = rows

  // ---------- 阶段 5：归档文件原件 ----------
  const archiveItems = (mergedSnapshot.archiveItems ?? []) as ArchiveItem[]
  const remoteFileIds = new Map<string, string>()
  for (const entry of fileEntries) {
    if (entry.isDir || !entry.name.endsWith('.enc')) continue
    remoteFileIds.set(entry.name.slice(0, -4), `${REMOTE_FILES_DIR}/${entry.name}`)
  }

  const fileItems = archiveItems.filter((item) => item.type === 'file')
  const toUpload: Array<{ path: string; data: Uint8Array }> = []
  const toDownload: Array<{ path: string; id: string; item: ArchiveItem }> = []
  const toDelete: string[] = []

  for (const item of fileItems) {
    const remotePath = remoteFileIds.get(item.id)
    if (item.deleted) {
      if (remotePath) toDelete.push(remotePath)
      await db.fileBlobs.delete(item.id)
      continue
    }
    const localBlob = await db.fileBlobs.get(item.id)
    if (localBlob && !remotePath) {
      const bytes = new Uint8Array(await localBlob.blob.arrayBuffer())
      toUpload.push({ path: `${REMOTE_FILES_DIR}/${item.id}.enc`, data: await encryptBytes(key, bytes) })
    } else if (!localBlob && remotePath) {
      toDownload.push({ path: remotePath, id: item.id, item })
    }
  }

  if (toUpload.length > 0 || toDownload.length > 0) {
    const [uploaded, downloaded] = await Promise.all([
      toUpload.length > 0 ? dav.putFiles(toUpload.map((item) => ({ path: item.path, data: item.data }))) : null,
      toDownload.length > 0 ? dav.getFiles(toDownload.map((item) => item.path)) : null,
    ])
    if (uploaded) uploadedFiles += toUpload.length
    for (const target of toDownload) {
      const encrypted = downloaded?.get(target.path) ?? null
      if (!encrypted) continue
      try {
        const bytes = await decryptBytes(key, encrypted)
        const blob = new Blob([bytes.slice().buffer as ArrayBuffer], {
          type: target.item.fileMime || 'application/octet-stream',
        })
        await db.fileBlobs.put({ id: target.id, blob, updatedAt: Date.now() })
        downloadedFiles++
      } catch (error) {
        throw normalizeCryptoError(error)
      }
    }
  }

  // 清理远端已无对应存活条目的孤立方件
  const liveFileIds = new Set(
    archiveItems.filter((item) => item.type === 'file' && !item.deleted).map((item) => item.id),
  )
  const orphans = [...remoteFileIds.entries()]
    .filter(([id]) => !liveFileIds.has(id))
    .map(([, path]) => path)
  const removals = [...toDelete, ...orphans]
  if (removals.length > 0) {
    await mapLimit(removals, FILE_CONCURRENCY, async (path) => {
      await dav.deleteFile(path)
      deletedFiles++
    })
  }

  // ---------- 阶段 6：整理 ETag ----------
  const versions: Record<string, number> = {}
  for (const plan of plans) versions[plan.collection] = plan.version

  const etags: Record<string, string> = {}
  for (const plan of plans) {
    const remoteEtag = plan.remote?.etag
    if (plan.skip && remoteEtag) etags[plan.collection] = remoteEtag
  }
  let needRefresh = false
  for (const upload of pendingUploads) {
    const etag = uploadedEtags.get(upload.path)
    if (etag) etags[upload.collection] = etag
    else needRefresh = true
  }
  if (needRefresh) {
    const refreshed = await dav.probeDir(REMOTE_DATA_DIR)
    for (const entry of refreshed ?? []) {
      if (!entry.name.endsWith('.enc') || !entry.etag) continue
      const collection = entry.name.slice(0, -4)
      if ((SYNC_COLLECTIONS as readonly string[]).includes(collection)) etags[collection] = entry.etag
    }
  }

  await saveSnapshot(mergedSnapshot)

  return {
    summary: {
      at: started,
      uploadedRecords,
      downloadedRecords,
      uploadedFiles,
      downloadedFiles,
      deletedFiles,
      skippedCollections,
      durationMs: Date.now() - started,
    },
    etags,
    versions,
  }
}

export function encodeMetaText(meta: VaultMeta): Uint8Array {
  return encoder.encode(JSON.stringify(meta))
}