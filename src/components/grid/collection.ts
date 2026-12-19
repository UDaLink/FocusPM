import {
  bulkApplyRecords,
  bulkDeleteRecords,
  bulkRestoreRecords,
  type CollectionMap,
  type CollectionName,
} from '@/db/repo'
import { COLLECTION_LABELS } from '@/types/models'
import type { GridUndoAction } from './types'

/** 单集合表格的通用写入 / 删除 / 恢复回调，保证批量粘贴在一个事务内提交 */
export function collectionGridProps<K extends CollectionName>(collection: K) {
  return {
    onApplyBatch: (
      updates: Array<{ id: string; patch: Record<string, unknown> }>,
      creates: Array<Record<string, unknown>>,
    ) => bulkApplyRecords(collection, updates as never, creates),
    onDeleteIds: (ids: string[]) => bulkDeleteRecords(collection, ids),
    onRestoreRows: (rows: Array<Record<string, any>>) =>
      bulkRestoreRecords(collection, rows as never),
  }
}

/** 普通集合的批量软删除，返回可在网格内撤销/重做的动作 */
export async function deleteRowsWithUndo<K extends CollectionName>(
  collection: K,
  rows: Array<CollectionMap[K]>,
): Promise<GridUndoAction> {
  const snapshots = rows.map((row) => ({ ...row }))
  const ids = rows.map((row) => row.id)
  await bulkDeleteRecords(collection, ids)
  return {
    label: `删除 ${ids.length} 条${COLLECTION_LABELS[collection]}`,
    undo: async () => {
      await bulkRestoreRecords(collection, snapshots as never)
    },
    redo: async () => {
      await bulkDeleteRecords(collection, ids)
    },
  }
}
