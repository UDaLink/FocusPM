import { db } from '@/db/db'
import { emitDataChanged, ensureSeeded, saveLocalSettings, tableOf } from '@/db/repo'
import { SYNC_COLLECTIONS } from '@/types/models'

export interface BackupFile {
  app: 'FocusPM'
  version: 1
  exportedAt: string
  collections: Record<string, unknown[]>
}

/** 导出全部可同步业务数据的明文备份（不包含本地 AI / WebDAV 配置与归档文件原件） */
export async function exportBackup(): Promise<BackupFile> {
  const collections: Record<string, unknown[]> = {}
  for (const name of SYNC_COLLECTIONS) {
    collections[name] = await tableOf(name).toArray()
  }
  return {
    app: 'FocusPM',
    version: 1,
    exportedAt: new Date().toISOString(),
    collections,
  }
}

export function isValidBackup(value: unknown): value is BackupFile {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<BackupFile>
  return candidate.app === 'FocusPM' && candidate.version === 1 && Boolean(candidate.collections && typeof candidate.collections === 'object')
}

/** 导入备份：用备份内容替换当前全部业务数据（本地设置与归档文件原件不受影响） */
export async function importBackup(backup: BackupFile): Promise<{ imported: number }> {
  if (!isValidBackup(backup)) {
    throw new Error('备份文件格式不正确：需要 FocusPM v1 导出的 JSON 文件')
  }
  let imported = 0
  await db.transaction('rw', SYNC_COLLECTIONS.map((name) => tableOf(name)), async () => {
    for (const name of SYNC_COLLECTIONS) {
      const table = tableOf(name)
      await table.clear()
      const rows = Array.isArray(backup.collections[name]) ? backup.collections[name] : []
      const valid = rows.filter(
        (row): row is Record<string, unknown> & { id: string } =>
          Boolean(row) && typeof row === 'object' && typeof (row as { id?: unknown }).id === 'string',
      )
      if (valid.length > 0) {
        // 各集合表结构不同，这里统一按主键批量写入
        await table.bulkPut(valid as never[])
        imported += valid.length
      }
    }
  })
  await ensureSeeded()
  // 备份内容与云端可能完全不同，清空同步指纹以触发一次完整比对
  await resetSyncFingerprint()
  emitDataChanged()
  return { imported }
}

/** 清空本地全部业务数据（保留本地设置：AI 模型、WebDAV 配置与外观），并重新写入默认模板 */
export async function clearAllData(): Promise<void> {
  await db.transaction(
    'rw',
    [...SYNC_COLLECTIONS.map((name) => tableOf(name)), db.fileBlobs, db.syncSnapshots],
    async () => {
      for (const name of SYNC_COLLECTIONS) {
        await tableOf(name).clear()
      }
      await db.fileBlobs.clear()
      await db.syncSnapshots.clear()
    },
  )
  await saveLocalSettings({ seeded: false })
  await ensureSeeded()
  await resetSyncFingerprint()
  emitDataChanged()
}

/** 清除同步指纹（ETag 与上次同步时间），下次同步会完整比对全部集合 */
async function resetSyncFingerprint(): Promise<void> {
  await saveLocalSettings({ lastSyncAt: undefined, syncETags: undefined, syncVersions: undefined, syncIfMatch: undefined })
}