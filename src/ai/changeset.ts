import { db } from '@/db/db'
import { emitDataChanged, PROJECT_COLLECTIONS, type CollectionName } from '@/db/repo'
import { removePersonFromMeeting } from '@/lib/personRefs'
import type { ChangeSet, OperationChange, OperationLog, SyncCollection } from '@/types/models'
import { uid } from '@/lib/utils'

type AnyRow = Record<string, any>

async function softDeleteChildren(
  collection: CollectionName,
  foreignKey: 'projectId' | 'personId',
  parentId: string,
  ts: number,
  changes: OperationChange[],
) {
  const table = db.table(collection)
  const children = (await table.where(foreignKey).equals(parentId).toArray()) as AnyRow[]
  for (const child of children) {
    if (child.deleted) continue
    const after = { ...child, deleted: true, updatedAt: ts }
    await table.put(after)
    changes.push({
      collection: collection as SyncCollection,
      recordId: child.id,
      kind: 'update',
      before: child,
      after,
    })
  }
}

async function clearPersonOwnerReferences(
  personId: string,
  ts: number,
  changes: OperationChange[],
) {
  const ownerCollections = ['scopeNodes', 'scheduleItems', 'risks', 'issues'] as const
  for (const collection of ownerCollections) {
    const table = db.table(collection)
    const rows = (await table.toArray()) as AnyRow[]
    for (const row of rows) {
      if (row.deleted || row.ownerId !== personId) continue
      const after = { ...row, ownerId: null, updatedAt: ts }
      await table.put(after)
      changes.push({
        collection,
        recordId: row.id,
        kind: 'update',
        before: row,
        after,
      })
    }
  }
  const meetings = await db.meetings.toArray()
  for (const meeting of meetings) {
    if (meeting.deleted) continue
    const next = removePersonFromMeeting(meeting, personId)
    if (!next) continue
    const after = { ...next, updatedAt: ts }
    await db.meetings.put(after)
    changes.push({
      collection: 'meetings',
      recordId: meeting.id,
      kind: 'update',
      before: { ...meeting },
      after: { ...after },
    })
  }
}

/** 应用 AI 变更集：写入数据并生成可撤销的操作日志 */
export async function applyChangeSet(changeSet: ChangeSet): Promise<OperationLog> {
  const selected = changeSet.items.filter((item) => item.selected)
  if (selected.length === 0) throw new Error('没有选中任何变更项')
  const ts = Date.now()
  const changes: OperationChange[] = []

  const log = await db.transaction('rw', db.tables, async () => {
    for (const item of selected) {
      const table = db.table(item.collection)
      if (item.kind === 'create') {
        if (!item.after) continue
        const existing = (await table.get(item.recordId)) as AnyRow | undefined
        const record: AnyRow = {
          ...(existing ?? {}),
          ...item.after,
          id: item.recordId,
          createdAt: item.after.createdAt ?? existing?.createdAt ?? ts,
          updatedAt: ts,
          deleted: false,
        }
        await table.put(record)
        changes.push({
          collection: item.collection,
          recordId: item.recordId,
          kind: existing ? 'update' : 'create',
          before: existing ?? null,
          after: record,
        })
      } else if (item.kind === 'update') {
        const existing = (await table.get(item.recordId)) as AnyRow | undefined
        if (!existing || existing.deleted) {
          throw new Error(`待修改的记录不存在：${item.label}`)
        }
        const merged: AnyRow = {
          ...existing,
          ...(item.after ?? {}),
          id: item.recordId,
          createdAt: existing.createdAt ?? ts,
          updatedAt: ts,
          deleted: false,
        }
        await table.put(merged)
        changes.push({
          collection: item.collection,
          recordId: item.recordId,
          kind: 'update',
          before: existing,
          after: merged,
        })
      } else {
        const existing = (await table.get(item.recordId)) as AnyRow | undefined
        if (!existing || existing.deleted) continue

        if (item.collection === 'projects') {
          for (const childCollection of PROJECT_COLLECTIONS) {
            await softDeleteChildren(childCollection, 'projectId', item.recordId, ts, changes)
          }
        } else if (item.collection === 'resources' || item.collection === 'customers') {
          await softDeleteChildren('teamMembers', 'personId', item.recordId, ts, changes)
          await softDeleteChildren('stakeholders', 'personId', item.recordId, ts, changes)
          await clearPersonOwnerReferences(item.recordId, ts, changes)
        }

        const after = { ...existing, deleted: true, updatedAt: ts }
        await table.put(after)
        changes.push({
          collection: item.collection,
          recordId: item.recordId,
          kind: 'delete',
          before: existing,
          after,
        })
      }
    }

    const record: OperationLog = {
      id: uid(),
      createdAt: ts,
      updatedAt: ts,
      deleted: false,
      source: 'ai',
      summary: changeSet.summary,
      changes,
      undone: false,
    }
    await db.operationLogs.put(record)
    return record
  })

  emitDataChanged()
  return log
}

/** 撤销一次 AI 操作：按日志逆序还原全部受影响记录 */
export async function undoOperationLog(logId: string): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    const log = await db.operationLogs.get(logId)
    if (!log) throw new Error('操作日志不存在')
    if (log.undone) throw new Error('该操作已经撤销过了')
    const ts = Date.now()
    const reversed = [...log.changes].reverse()
    for (const change of reversed) {
      if (!db.tables.some((table) => table.name === change.collection)) continue
      const table = db.table(change.collection)
      if (change.kind === 'create') {
        const existing = (await table.get(change.recordId)) as AnyRow | undefined
        if (existing) {
          await table.put({ ...existing, deleted: true, updatedAt: ts })
        }
      } else if (change.kind === 'update') {
        if (change.before) {
          await table.put({ ...change.before, updatedAt: ts })
        }
      } else {
        if (change.before) {
          await table.put({ ...change.before, deleted: false, updatedAt: ts })
        }
      }
    }
    await db.operationLogs.put({ ...log, undone: true, undoneAt: ts, updatedAt: ts })
  })
  emitDataChanged()
}
