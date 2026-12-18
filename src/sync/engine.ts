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
import { DavError, type DavConditionalPut, type DavTransport } from './dav'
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
  /** 是否通过本机服务（127.0.0.1:8788）加速 */
  accelerated?: boolean
}

export interface SyncResult {
  summary: SyncSummary
  /** 各集合最新的远端 ETag，供下次同步判断是否跳过 */
  etags: Record<string, string>
  /** 本次读取时各集合的本地最大 updatedAt，下次据此判断本地是否有新改动 */
  versions: Record<string, number>
  /** 服务端是否支持 If-Match 条件写入（支持时仅本机改动的同步只需 1 次往返） */
  ifMatch: boolean
}

export function parseRemoteMeta(bytes: Uint8Array | null | undefined): VaultMeta | null {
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

export async function fetchRemoteMeta(dav: DavTransport): Promise<VaultMeta | null> {
  return parseRemoteMeta(await dav.getFile(REMOTE_META))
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

interface LocalCollection {
  collection: CollectionName
  rows: AnyRecord[]
  version: number
  unchangedLocally: boolean
  prevEtag?: string
  hasBaseline: boolean
}

/**
 * 快速路径：仅本机有改动，且远端基线 ETag 已知、服务端支持 If-Match。
 * 在一次批量请求里并发完成「目录探测 + 条件覆盖写入」：
 * - 任何集合的 If-Match 返回 412，或其它集合远端 ETag 有变化 → 返回 null 交给常规同步合并；
 * - 全部成功且其它集合未变 → 本次同步只花 1 次往返即可完成。
 */
async function tryFastLocalSync(
  dav: DavTransport,
  key: CryptoKey,
  locals: LocalCollection[],
  started: number,
): Promise<{ result: SyncResult | null; conflict: boolean }> {
  const dirty = locals.filter((item) => !item.unchangedLocally)
  if (dirty.length === 0) return { result: null, conflict: false }
  // 每个有本地改动的集合都必须有远端基线；archiveItems 可能伴随原件上传，走常规路径
  if (dirty.some((item) => !item.hasBaseline || !item.prevEtag || item.collection === 'archiveItems')) {
    return { result: null, conflict: false }
  }
  // 批量接口单次最多 32 条操作：2 个 PROPFIND + 上传数需留余量
  if (dirty.length > 24) return { result: null, conflict: false }

  const uploads: DavConditionalPut[] = []
  for (const item of dirty) {
    const rows = [...item.rows].sort((a, b) => {
      const left = String(a.id)
      const right = String(b.id)
      return left < right ? -1 : left > right ? 1 : 0
    })
    uploads.push({
      path: `${REMOTE_DATA_DIR}/${item.collection}.enc`,
      data: await encryptJson(key, rows),
      ifMatch: item.prevEtag!,
    })
  }

  const batch = await dav.probeAndConditionalPut([REMOTE_DATA_DIR, REMOTE_FILES_DIR], uploads)
  if (!batch) return { result: null, conflict: false }
  const dataEntries = batch.probes.get(REMOTE_DATA_DIR) ?? null
  if (dataEntries === null || !batch.probes.get(REMOTE_FILES_DIR)) return { result: null, conflict: false }

  let conflict = false
  for (const upload of uploads) {
    const outcome = batch.puts.get(upload.path)
    if (!outcome) return { result: null, conflict: false }
    if (outcome.status === 412) {
      conflict = true
      continue
    }
    // 目录不存在等可恢复情况交给常规同步处理；其余错误直接抛出
    if (outcome.status === 404 || outcome.status === 409) return { result: null, conflict: false }
    if (outcome.status >= 400) {
      throw new DavError(`上传 ${upload.path}失败（HTTP ${outcome.status}）`, outcome.status)
    }
  }
  if (conflict) return { result: null, conflict: true }

  // 其它集合（本机未改动）的远端 ETag 必须与上次同步一致，否则需要常规同步去拉取/合并
  const remoteIndex = new Map<string, string | undefined>()
  for (const entry of dataEntries) {
    if (!entry.isDir) remoteIndex.set(entry.name, entry.etag)
  }
  const dirtyNames = new Set(dirty.map((item) => item.collection))
  for (const item of locals) {
    if (dirtyNames.has(item.collection)) continue
    if ((remoteIndex.get(`${item.collection}.enc`) ?? '') !== (item.prevEtag ?? '')) {
      return { result: null, conflict: false }
    }
  }

  const etags: Record<string, string> = {}
  const missingEtag: string[] = []
  for (const item of locals) {
    if (!dirtyNames.has(item.collection)) {
      if (item.prevEtag) etags[item.collection] = item.prevEtag
      continue
    }
    const outcome = batch.puts.get(`${REMOTE_DATA_DIR}/${item.collection}.enc`)
    if (outcome?.etag) etags[item.collection] = outcome.etag
    else missingEtag.push(item.collection)
  }
  // 部分 WebDAV 服务的 PUT 响应不带 ETag：补一次目录探测拿到新 ETag（仍比常规路径少一次往返）
  if (missingEtag.length > 0) {
    const refreshed = await dav.probeDir(REMOTE_DATA_DIR)
    for (const entry of refreshed ?? []) {
      if (entry.isDir || !entry.name.endsWith('.enc') || !entry.etag) continue
      const collection = entry.name.slice(0, -4)
      if (missingEtag.includes(collection)) etags[collection] = entry.etag
    }
  }

  const versions: Record<string, number> = {}
  for (const item of locals) versions[item.collection] = item.version

  return {
    result: {
      summary: {
        at: started,
        uploadedRecords: dirty.length,
        downloadedRecords: 0,
        uploadedFiles: 0,
        downloadedFiles: 0,
        deletedFiles: 0,
        skippedCollections: locals.length - dirty.length,
        durationMs: Date.now() - started,
      },
      etags,
      versions,
      ifMatch: true,
    },
    conflict: false,
  }
}

/** 探测服务端是否真正执行 If-Match（用一个必定不匹配的 ETag 写 meta.json，返回 412 才算支持） */
async function detectIfMatchSupport(dav: DavTransport, meta: VaultMeta): Promise<boolean> {
  try {
    const root = await dav.probeDir(REMOTE_ROOT)
    const metaEntry = root?.find((entry) => entry.name === 'meta.json')
    if (!metaEntry?.etag) return false
    const outcomes = await dav.putFilesConditional([
      {
        path: REMOTE_META,
        data: encodeMetaText(meta),
        ifMatch: '"focuspm-if-match-probe-not-matching"',
      },
    ])
    // 支持校验 → 412；被忽略 → 2xx（只是把 meta.json 用等价内容重写了一遍，无副作用）
    return outcomes.get(REMOTE_META)?.status === 412
  } catch {
    return false
  }
}

/**
 * 全量同步（批量往返优化版）：
 * 1. 一次批量 PROPFIND 拿到 data / files 目录清单（含 ETag）；
 * 2. 远端 ETag 与上次一致且本地无改动 → 跳过该集合；
 *    只有远端 ETag 变化（或首次同步）的集合才批量 GET 下载；
 * 3. 本地解密合并后，一次批量 PUT 上传所有变化的集合；
 * 4. 本地写回合并进单个 IndexedDB 事务。
 * 稳态（无改动）只需 1 次浏览器往返；仅本机有改动 2 次（探测 + 上传）；
 * 仅远端有改动 2 次（探测 + 下载）；两端都有改动 3 次。
 */
export async function syncVault(dav: DavTransport, key: CryptoKey, meta: VaultMeta): Promise<SyncResult> {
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

  // ---------- 阶段 1：读取本地数据 ----------
  const tableRows = await Promise.all(
    SYNC_COLLECTIONS.map(async (collection) => ({
      collection,
      rows: (await tableOf(collection).toArray()) as unknown as AnyRecord[],
    })),
  )
  const locals: LocalCollection[] = tableRows.map(({ collection, rows }) => {
    const version = maxUpdatedAt(rows)
    const knownVersion = previousVersions[collection]
    const prevEtag = previousEtags[collection]
    // 本地记录在这之后没有任何写入，才认为「本地无改动」
    const unchangedLocally = typeof knownVersion === 'number' && version <= knownVersion
    // 没有本地版本记录（首次同步/旧版本升级）不算有可用基线，必须走常规下载合并
    const hasBaseline = typeof knownVersion === 'number' && Boolean(prevEtag)
    return { collection, rows, version, unchangedLocally, prevEtag, hasBaseline }
  })

  // ---------- 快速路径：仅本机有改动且服务端支持 If-Match（1 次往返） ----------
  let ifMatchDisabled = false
  if (settings.syncIfMatch === true) {
    const fast = await tryFastLocalSync(dav, key, locals, started)
    if (fast.result) return fast.result
    if (fast.conflict) ifMatchDisabled = true
  }

  // ---------- 阶段 2：目录探测 ----------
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

  const plans = locals.map((info) => {
    const fileName = `${info.collection}.enc`
    const remote = remoteIndex.get(fileName)
    const unchangedRemotely = Boolean(remote?.etag && info.prevEtag === remote.etag)
    const skip = Boolean(remote && unchangedRemotely && info.unchangedLocally)
    // 远端文件与上次同步时一致（只是本机有改动）：无需下载，直接用本地记录生成上传内容
    // 没有本地版本记录（首次同步/旧版本升级）时不能假设远端未变，必须下载后合并
    const needsDownload = Boolean(remote && (!unchangedRemotely || typeof previousVersions[info.collection] !== 'number'))
    return { ...info, remote, fileName, skip, unchangedRemotely, needsDownload }
  })

  const downloadPaths = plans
    .filter((plan) => plan.needsDownload)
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
    const remoteBytes = plan.needsDownload ? (downloads.get(`${REMOTE_DATA_DIR}/${plan.fileName}`) ?? null) : null
    if (plan.needsDownload && remoteBytes) {
      try {
        const parsed = await decryptJson<AnyRecord[]>(key, remoteBytes)
        if (!Array.isArray(parsed)) throw new Error('云端数据结构异常')
        remoteRows = parsed
      } catch (error) {
        throw normalizeCryptoError(error)
      }
    }
    // 远端未变化而本机有改动时 remoteRows 为空：合并结果即本地记录（含软删除墓碑），
    // remoteDirty 为全部本地记录，随后整集合加密上传覆盖远端；省去一次无意义的下载往返。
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

  // ---------- 阶段 6：整理 ETag 与本地版本 ----------
  // 版本号取「合并写回之后」的本地最大 updatedAt，否则拉取远端较新记录后下次同步会被误判为本地有改动
  const versions: Record<string, number> = {}
  for (const [collection, rows] of merged) versions[collection] = maxUpdatedAt(rows)

  const etags: Record<string, string> = {}
  const uploadedCollections = new Set<string>()
  for (const upload of pendingUploads) {
    uploadedCollections.add(upload.collection)
    const etag = uploadedEtags.get(upload.path)
    if (etag) etags[upload.collection] = etag
  }
  for (const plan of plans) {
    // 未上传的集合：远端 ETag 原样记录（包括「只下载未上传」的远端更新集合），下次才能命中跳过
    if (!uploadedCollections.has(plan.collection)) {
      if (plan.remote?.etag) etags[plan.collection] = plan.remote.etag
    }
  }
  const needRefresh = pendingUploads.some((upload) => !etags[upload.collection])
  if (needRefresh) {
    const refreshed = await dav.probeDir(REMOTE_DATA_DIR)
    for (const entry of refreshed ?? []) {
      if (!entry.name.endsWith('.enc') || !entry.etag) continue
      const collection = entry.name.slice(0, -4)
      if ((SYNC_COLLECTIONS as readonly string[]).includes(collection)) etags[collection] = entry.etag
    }
  }

  await saveSnapshot(mergedSnapshot)

  // 首次（或升级后）探测一次服务端是否支持 If-Match，供下次本机改动走 1 次往返快路径
  let ifMatch = settings.syncIfMatch
  if (ifMatchDisabled) ifMatch = false
  else if (ifMatch === undefined) ifMatch = await detectIfMatchSupport(dav, meta)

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
    ifMatch: Boolean(ifMatch),
  }
}

export function encodeMetaText(meta: VaultMeta): Uint8Array {
  return encoder.encode(JSON.stringify(meta))
}