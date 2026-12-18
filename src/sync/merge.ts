/** 记录级合并：按 updatedAt 后写覆盖，软删除墓碑参与合并，不同记录互不影响 */

export interface Syncable {
  id: string
  updatedAt: number
  deleted?: boolean
  [key: string]: unknown
}

export interface MergeResult<T extends Syncable> {
  merged: T[]
  /** 合并结果与本地不同的记录（只需写回这些记录） */
  localDirty: T[]
  /** 合并结果与远端不同的记录（用于判断是否需要重新上传整个集合） */
  remoteDirty: T[]
  /** 合并结果与本地不同的记录数（需要写回本地） */
  localChanged: number
  /** 合并结果与远端不同的记录数（需要重新上传） */
  remoteChanged: number
  /** 采用远端版本的记录数（远端领先本地） */
  pulled: number
}

function canonical(record: Syncable): string {
  const keys = Object.keys(record).sort()
  return JSON.stringify(record, keys)
}

export function mergeRecords<T extends Syncable>(local: T[], remote: T[]): MergeResult<T> {
  const localMap = new Map(local.map((record) => [record.id, record]))
  const remoteMap = new Map(remote.map((record) => [record.id, record]))
  const ids = new Set<string>([...localMap.keys(), ...remoteMap.keys()])
  const localDirty: T[] = []
  const remoteDirty: T[] = []
  let pulled = 0
  const merged: T[] = []

  for (const id of ids) {
    const localRecord = localMap.get(id)
    const remoteRecord = remoteMap.get(id)
    let winner: T
    if (localRecord && remoteRecord) {
      if (remoteRecord.updatedAt > localRecord.updatedAt) {
        winner = remoteRecord
        pulled++
      } else {
        winner = localRecord
      }
    } else if (localRecord) {
      winner = localRecord
    } else {
      winner = remoteRecord as T
      pulled++
    }
    merged.push(winner)

    const localCanon = localRecord ? canonical(localRecord) : ''
    const remoteCanon = remoteRecord ? canonical(remoteRecord) : ''
    const winnerCanon = canonical(winner)
    if (winnerCanon !== localCanon) localDirty.push(winner)
    if (winnerCanon !== remoteCanon) remoteDirty.push(winner)
  }

  merged.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    merged,
    localDirty,
    remoteDirty,
    localChanged: localDirty.length,
    remoteChanged: remoteDirty.length,
    pulled,
  }
}