import { createRecord, updateRecord } from '@/db/repo'
import { db } from '@/db/db'
import type { TablePreference } from '@/types/models'

export interface TableLayoutPayload {
  sizing: Record<string, number>
  visibility: Record<string, boolean>
  sorting: TablePreference['sorting']
  columnOrder?: string[]
}

/** 保存表格布局（列宽 / 显隐 / 排序）：写入可同步集合，随现有加密云同步跨设备一致 */
export async function saveTableLayout(
  tableId: string,
  layout: TableLayoutPayload,
): Promise<void> {
  const existing = await db.tablePreferences.get(tableId)
  if (existing) {
    await updateRecord('tablePreferences', tableId, { ...layout, deleted: false })
  } else {
    await createRecord('tablePreferences', { id: tableId, ...layout })
  }
}
