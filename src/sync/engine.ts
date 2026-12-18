import { db } from '@/db/db'
import { tableOf, type AnyRecord } from '@/db/repo'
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
import type { DavClient } from './dav'
import { mergeRecords } from './merge'

export const REMOTE_ROOT = 'FocusPM'
export const REMOTE_META = 'FocusPM/meta.json'
export const REMOTE_DATA_DIR = 'FocusPM/data'
export const REMOTE_FILES_DIR = 'FocusPM/files'

const MAX_SNAPSHOTS = 3
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface SyncSummary {
  at: number
  uploadedRecords: number
  downloadedRecords: number
  uploadedFiles: number
  downloadedFiles: number
  deletedFiles: number
}

export async function fetchRemoteMeta(dav: DavClient): Promise<VaultMeta | null> {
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

export async function ensureRemoteStructure(dav: DavClient): Promise<void> {
  await dav.ensureDir(REMOTE_ROOT)
  await dav.ensureDir(REMOTE_DATA_DIR)
  await dav.ensureDir(REMOTE_FILES_DIR)
}

export async function putRemoteMeta(dav: DavClient, meta: VaultMeta): Promise<void> {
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

/**
 * 全量同步：逐集合拉取 → 解密 → 记录级合并 → 写回本地 → 合并结果与远端不同时加密上传；
 * 然后同步归档文件原件；最后保留最近 3 份本地合并快照。
 */
export async function syncVault(dav: DavClient, key: CryptoKey, _meta: VaultMeta): Promise<SyncSummary> {
  let uploadedRecords = 0
  let downloadedRecords = 0
  let uploadedFiles = 0
  let downloadedFiles = 0
  let deletedFiles = 0
  const mergedSnapshot: Record<string, unknown[]> = {}

  await ensureRemoteStructure(dav)

  for (const collection of SYNC_COLLECTIONS) {
    const table = tableOf(collection)
    const localRows = (await table.toArray()) as unknown as AnyRecord[]
    const remoteBytes = await dav.getFile(`${REMOTE_DATA_DIR}/${collection}.enc`)
    let remoteRows: AnyRecord[] = []
    if (remoteBytes) {
      try {
        const parsed = await decryptJson<AnyRecord[]>(key, remoteBytes)
        if (!Array.isArray(parsed)) throw new Error('云端数据结构异常')
        remoteRows = parsed
      } catch (error) {
        throw normalizeCryptoError(error)
      }
    }

    const result = mergeRecords(localRows, remoteRows)
    mergedSnapshot[collection] = result.merged

    if (result.localChanged > 0) {
      await table.bulkPut(result.merged as any)
      downloadedRecords += result.pulled
    }
    if (result.remoteChanged > 0) {
      const encrypted = await encryptJson(key, result.merged)
      await dav.putFile(`${REMOTE_DATA_DIR}/${collection}.enc`, encrypted)
      uploadedRecords += result.remoteChanged
    }
  }

  // 归档文件原件同步
  const archiveItems = mergedSnapshot.archiveItems as ArchiveItem[]
  const remoteEntries = await dav.listDir(REMOTE_FILES_DIR)
  const remoteFileIds = new Map<string, string>()
  for (const entry of remoteEntries) {
    if (entry.isDir || !entry.name.endsWith('.enc')) continue
    remoteFileIds.set(entry.name.slice(0, -4), `${REMOTE_FILES_DIR}/${entry.name}`)
  }

  for (const item of archiveItems) {
    if (item.type !== 'file') continue
    const remotePath = remoteFileIds.get(item.id)
    if (item.deleted) {
      if (remotePath) {
        await dav.deleteFile(remotePath)
        deletedFiles++
      }
      await db.fileBlobs.delete(item.id)
      continue
    }
    const localBlob = await db.fileBlobs.get(item.id)
    if (localBlob && !remotePath) {
      const bytes = new Uint8Array(await localBlob.blob.arrayBuffer())
      const encrypted = await encryptBytes(key, bytes)
      await dav.putFile(`${REMOTE_FILES_DIR}/${item.id}.enc`, encrypted)
      await db.fileBlobs.put({ id: item.id, blob: localBlob.blob, updatedAt: Date.now() })
      uploadedFiles++
    } else if (!localBlob && remotePath) {
      const encrypted = await dav.getFile(remotePath)
      if (encrypted) {
        try {
          const bytes = await decryptBytes(key, encrypted)
          const blob = new Blob([bytes.slice().buffer as ArrayBuffer], {
            type: item.fileMime || 'application/octet-stream',
          })
          await db.fileBlobs.put({ id: item.id, blob, updatedAt: Date.now() })
          downloadedFiles++
        } catch (error) {
          throw normalizeCryptoError(error)
        }
      }
    } else if (localBlob && remotePath) {
      // 已在两端存在；本地二进制作为权威版本
    }
  }

  // 清理远端已无对应存活条目的孤立方件
  const liveFileIds = new Set(
    archiveItems.filter((item) => item.type === 'file' && !item.deleted).map((item) => item.id),
  )
  for (const [id, path] of remoteFileIds) {
    if (!liveFileIds.has(id)) {
      await dav.deleteFile(path)
      deletedFiles++
    }
  }

  await saveSnapshot(mergedSnapshot)

  return {
    at: Date.now(),
    uploadedRecords,
    downloadedRecords,
    uploadedFiles,
    downloadedFiles,
    deletedFiles,
  }
}

export function encodeMetaText(meta: VaultMeta): Uint8Array {
  return encoder.encode(JSON.stringify(meta))
}