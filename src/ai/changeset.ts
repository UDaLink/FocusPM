import { db } from '@/db/db'
import { emitDataChanged, PROJECT_COLLECTIONS, type CollectionName } from '@/db/repo'
import { removePersonFromMeeting } from '@/lib/personRefs'
import type { ChangeSet, OperationChange, OperationLog, SyncCollection } from '@/types/models'
import { uid } from '@/lib/utils'

type AnyRow = Record<string, any>

const META_FIELDS = new Set(['id', 'createdAt', 'updatedAt', 'deleted'])

export type ConflictResolution = 'mine' | 'ai'
export type ConflictResolutionMap = Record<string, ConflictResolution>

/** 字段级冲突：AI 操作与用户之后的手工修改发生重叠，交由用户选择保留哪一边 */
export interface FieldConflict {
  /** 稳定键：`${collection}:${recordId}:${field}`，用于记录用户选择 */
  id: string
  collection: SyncCollection
  recordId: string
  recordLabel: string
  field: string
  /** 用户当前的值 */
  mine: unknown
  /** AI 想写入 / 撤销后的值 */
  ai: unknown
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

function changedFieldKeys(before: AnyRow | null | undefined, after: AnyRow | null | undefined): string[] {
  if (!after) return []
  if (!before) return Object.keys(after).filter((key) => !META_FIELDS.has(key))
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].filter((key) => !META_FIELDS.has(key) && !sameValue(before[key], after[key]))
}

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

/**
 * 检测 AI 变更集在「生成之后、写入之前」与用户手工修改的字段冲突。
 * 不同字段的用户改动不冲突（应用时会自动合并且不覆盖）；仅返回值确实会被改变且当前值已偏离基线的字段。
 */
export async function detectChangeSetConflicts(changeSet: ChangeSet): Promise<FieldConflict[]> {
  const conflicts: FieldConflict[] = []
  for (const item of changeSet.items) {
    if (!item.selected || item.kind !== 'update' || !item.before || !item.after) continue
    const table = db.table(item.collection)
    const current = (await table.get(item.recordId)) as AnyRow | undefined
    if (!current || current.deleted) continue
    for (const field of changedFieldKeys(item.before, item.after)) {
      const aiValue = item.after[field]
      if (sameValue(current[field], aiValue)) continue
      if (!sameValue(current[field], item.before[field])) {
        conflicts.push({
          id: `${item.collection}:${item.recordId}:${field}`,
          collection: item.collection,
          recordId: item.recordId,
          recordLabel: item.label,
          field,
          mine: current[field],
          ai: aiValue,
        })
      }
    }
  }
  return conflicts
}

/** 应用 AI 变更集：写入数据并生成可撤销的操作日志（支持字段级冲突选择与自动合并） */
export async function applyChangeSet(
  changeSet: ChangeSet,
  resolutions: ConflictResolutionMap = {},
): Promise<OperationLog> {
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
        const patch: AnyRow = {}
        const hasBaseline = Boolean(item.before)
        for (const field of changedFieldKeys(item.before, item.after)) {
          const aiValue = (item.after as AnyRow)[field]
          const beforeValue = (item.before as AnyRow | undefined)?.[field]
          const currentValue = existing[field]
          // 用户当前值已经等于 AI 目标值：无需重复写入
          if (sameValue(currentValue, aiValue)) continue
          if (hasBaseline) {
            const isConflict = !sameValue(currentValue, beforeValue)
            if (isConflict) {
              const choice = resolutions[`${item.collection}:${item.recordId}:${field}`] ?? 'mine'
              if (choice !== 'ai') continue
            }
          }
          patch[field] = aiValue
        }
        if (Object.keys(patch).length === 0) continue
        const merged: AnyRow = {
          ...existing,
          ...patch,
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

/**
 * 检测撤销 AI 操作时的冲突：AI 写入的字段之后又被用户手工改过。
 * 返回的冲突里 `mine` 为用户当前值，`ai` 为撤销后拟恢复的值。
 */
export async function detectUndoConflicts(log: OperationLog): Promise<FieldConflict[]> {
  if (!log || log.undone) return []
  const conflicts: FieldConflict[] = []
  const seen = new Set<string>()
  for (const change of log.changes) {
    if (!db.tables.some((table) => table.name === change.collection)) continue
    const table = db.table(change.collection)
    const current = (await table.get(change.recordId)) as AnyRow | undefined
    if (!current) continue
    if (change.kind === 'update' && change.before && change.after) {
      if (current.deleted) continue
      for (const field of changedFieldKeys(change.before, change.after)) {
        const key = `${change.collection}:${change.recordId}:${field}`
        if (seen.has(key)) continue
        const currentValue = current[field]
        const writtenValue = change.after[field]
        const originalValue = change.before[field]
        if (!sameValue(currentValue, writtenValue) && !sameValue(currentValue, originalValue)) {
          seen.add(key)
          conflicts.push({
            id: key,
            collection: change.collection,
            recordId: change.recordId,
            recordLabel: `${change.collection}/${change.recordId}`,
            field,
            mine: currentValue,
            ai: originalValue,
          })
        }
      }
    } else if (change.kind === 'create' && change.after && !current.deleted) {
      const changedSince = Object.keys(change.after)
        .filter((key) => !META_FIELDS.has(key))
        .some((key) => !sameValue(current[key], change.after?.[key]))
      if (changedSince) {
        const key = `${change.collection}:${change.recordId}:__record__`
        if (!seen.has(key)) {
          seen.add(key)
          conflicts.push({
            id: key,
            collection: change.collection,
            recordId: change.recordId,
            recordLabel: `${change.collection}/${change.recordId}`,
            field: '__record__',
            mine: current,
            ai: null,
          })
        }
      }
    }
  }
  return conflicts
}

/** 撤销一次 AI 操作：按日志逆序还原全部受影响记录（字段级冲突可逐个选择） */
export async function undoOperationLog(
  logId: string,
  resolutions: ConflictResolutionMap = {},
): Promise<void> {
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
        if (!existing || existing.deleted) continue
        const changedSince =
          change.after &&
          Object.keys(change.after)
            .filter((key) => !META_FIELDS.has(key))
            .some((key) => !sameValue(existing[key], change.after?.[key]))
        const key = `${change.collection}:${change.recordId}:__record__`
        if (changedSince && (resolutions[key] ?? 'mine') !== 'ai') continue
        await table.put({ ...existing, deleted: true, updatedAt: ts })
      } else if (change.kind === 'update') {
        const existing = (await table.get(change.recordId)) as AnyRow | undefined
        if (!existing || !change.before) continue
        const restored: AnyRow = { ...existing }
        let touched = false
        // 级联软删除也以 update 记录（deleted 字段变化），撤销时一并还原
        if (Boolean(existing.deleted) !== Boolean(change.before.deleted) &&
            Boolean(existing.deleted) === Boolean(change.after?.deleted)) {
          restored.deleted = Boolean(change.before.deleted)
          touched = true
        }
        if (existing.deleted && change.before.deleted) continue
        for (const field of changedFieldKeys(change.before, change.after)) {
          const currentValue = existing[field]
          const writtenValue = change.after?.[field]
          const originalValue = change.before[field]
          const isConflict =
            !sameValue(currentValue, writtenValue) && !sameValue(currentValue, originalValue)
          if (isConflict) {
            const key = `${change.collection}:${change.recordId}:${field}`
            if ((resolutions[key] ?? 'mine') !== 'ai') continue
          }
          if (!sameValue(currentValue, originalValue)) {
            restored[field] = originalValue
            touched = true
          }
        }
        if (touched) {
          restored.updatedAt = ts
          await table.put(restored)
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
