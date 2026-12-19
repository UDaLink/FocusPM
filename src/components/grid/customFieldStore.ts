import { db } from '@/db/db'
import { createRecord, emitDataChanged, tableOf, updateRecord, type AnyRecord } from '@/db/repo'
import { uid } from '@/lib/utils'
import type { CustomFieldType, TableField, TablePreference } from '@/types/models'
import {
  CUSTOM_COL_PREFIX,
  TABLE_FAMILIES,
  customColumnId,
  isEmptyCustomValue,
  isProjectScopedFamily,
  nextFieldOrder,
  tableIdForFamily,
} from './customFieldModel'

export interface CreateCustomFieldInput {
  tableFamily: string
  projectId?: string | null
  shared: boolean
  isSystem: boolean
  name: string
  type: CustomFieldType
  options: string[]
  required: boolean
  defaultValue?: unknown
  width?: number
}

function normalizeScope(
  family: string,
  projectId: string | null | undefined,
  shared: boolean,
  isSystem: boolean,
): { projectId: string | null; shared: boolean; isSystem: boolean } {
  const projectScoped = isProjectScopedFamily(family)
  if (!projectScoped) {
    return { projectId: null, shared: true, isSystem }
  }
  if (isSystem || shared) return { projectId: null, shared: true, isSystem }
  return { projectId: projectId ?? null, shared: false, isSystem: false }
}

export async function createCustomField(input: CreateCustomFieldInput): Promise<TableField> {
  const all = await db.tableFields.toArray()
  const live = all.filter((field) => !field.deleted)
  const scope = normalizeScope(
    input.tableFamily,
    input.projectId,
    input.shared,
    input.isSystem,
  )
  if (isProjectScopedFamily(input.tableFamily) && !scope.shared && !scope.projectId) {
    throw new Error('项目私有列必须指定所属项目')
  }
  const name = input.name.trim()
  if (!name) throw new Error('请填写列名称')
  const order = nextFieldOrder(live, input.tableFamily, scope.projectId, scope.shared)
  return createRecord('tableFields', {
    tableFamily: input.tableFamily,
    projectId: scope.projectId,
    shared: scope.shared,
    isSystem: scope.isSystem,
    name,
    type: input.type,
    options: input.options,
    required: input.required,
    defaultValue: input.defaultValue,
    order,
    width: input.width,
  })
}

export async function updateCustomField(
  fieldId: string,
  patch: Partial<Pick<TableField, 'name' | 'type' | 'options' | 'required' | 'defaultValue' | 'width'>>,
): Promise<void> {
  await updateRecord('tableFields', fieldId, patch)
}

/** 项目私有列 → 全站共享列（保留同一列 ID，当前项目数据不丢） */
export async function promoteFieldToShared(fieldId: string): Promise<void> {
  const field = await db.tableFields.get(fieldId)
  if (!field || field.deleted) throw new Error('列定义不存在')
  if (!isProjectScopedFamily(field.tableFamily)) {
    throw new Error('全站表格的自定义列本身就是全站生效的')
  }
  if (field.projectId == null && field.shared) return
  const live = (await db.tableFields.toArray()).filter((item) => !item.deleted)
  const order = nextFieldOrder(live, field.tableFamily, null, true)
  await updateRecord('tableFields', fieldId, {
    projectId: null,
    shared: true,
    isSystem: false,
    order,
  })
}

/** 设 / 取消全站系统列（仅影响展示层级，定义和数据不变） */
export async function setFieldSystem(fieldId: string, isSystem: boolean): Promise<void> {
  const field = await db.tableFields.get(fieldId)
  if (!field || field.deleted) throw new Error('列定义不存在')
  if (isSystem && isProjectScopedFamily(field.tableFamily) && !field.shared) {
    throw new Error('请先设为全站共享列，再设为全站系统列')
  }
  await updateRecord('tableFields', fieldId, {
    isSystem,
    ...(isSystem ? { projectId: null, shared: true } : {}),
  })
}

function remapColumnId(columnId: string, oldColumn: string, newColumn: string): string {
  return columnId === oldColumn ? newColumn : columnId
}

function remapPreference(
  pref: TablePreference,
  oldColumn: string,
  newColumn: string,
): TablePreference | null {
  let changed = false
  const sizing = { ...(pref.sizing ?? {}) }
  if (Object.prototype.hasOwnProperty.call(sizing, oldColumn)) {
    const value = sizing[oldColumn]
    delete sizing[oldColumn]
    if (value !== undefined && !Object.prototype.hasOwnProperty.call(sizing, newColumn)) {
      sizing[newColumn] = value
    }
    changed = true
  }
  const visibility = { ...(pref.visibility ?? {}) }
  if (Object.prototype.hasOwnProperty.call(visibility, oldColumn)) {
    const value = visibility[oldColumn]
    delete visibility[oldColumn]
    if (value !== undefined && !Object.prototype.hasOwnProperty.call(visibility, newColumn)) {
      visibility[newColumn] = value
    }
    changed = true
  }
  let sorting = pref.sorting ?? []
  if (sorting.some((rule) => rule.id === oldColumn)) {
    sorting = sorting.map((rule) =>
      rule.id === oldColumn ? { ...rule, id: newColumn } : rule,
    )
    changed = true
  }
  let columnOrder = pref.columnOrder ?? []
  if (columnOrder.includes(oldColumn)) {
    columnOrder = columnOrder.map((id) => remapColumnId(id, oldColumn, newColumn))
    changed = true
  }
  if (!changed) return null
  return { ...pref, sizing, visibility, sorting, columnOrder }
}

/**
 * 取消全站共享：自动拆成各项目的私有列，每个项目保留自己的数据和表格布局。
 * 原共享列定义为软删除，旧单元格值迁移到各自项目的新列 ID。
 */
export async function splitSharedFieldToProjects(
  fieldId: string,
  fallbackProjectId?: string | null,
): Promise<{ projects: number }> {
  const field = await db.tableFields.get(fieldId)
  if (!field || field.deleted) throw new Error('列定义不存在')
  if (!isProjectScopedFamily(field.tableFamily)) {
    throw new Error('全站表格的自定义列不能取消共享')
  }
  if (field.projectId != null || !field.shared) {
    throw new Error('该列不是全站共享列')
  }
  if (field.isSystem) {
    throw new Error('请先取消系统列，再取消全站共享')
  }
  const meta = TABLE_FAMILIES[field.tableFamily]
  if (!meta?.collection) throw new Error('未找到该列所属的业务表')
  const projects = (await db.projects.toArray()).filter((project) => !project.deleted)
  if (fallbackProjectId && !projects.some((project) => project.id === fallbackProjectId)) {
    const fallback = await db.projects.get(fallbackProjectId)
    if (fallback && !fallback.deleted) projects.push(fallback)
  }
  if (projects.length === 0) throw new Error('没有可用于拆分私有列的项目')

  const table = tableOf(meta.collection)
  const allFields = (await db.tableFields.toArray()).filter((item) => !item.deleted)
  const oldColumn = customColumnId(field.id)
  let created = 0

  await db.transaction('rw', [db.tableFields, table, db.tablePreferences], async () => {
    const ts = Date.now()
    for (const project of projects) {
      const newId = uid()
      const newColumn = customColumnId(newId)
      const privateOrder =
        allFields
          .filter(
            (item) =>
              !item.deleted &&
              item.tableFamily === field.tableFamily &&
              item.projectId === project.id &&
              !item.shared,
          )
          .reduce((max, item) => Math.max(max, item.order), -1) + 1
      const newField: TableField = {
        ...field,
        id: newId,
        projectId: project.id,
        shared: false,
        isSystem: false,
        order: privateOrder,
        createdAt: ts,
        updatedAt: ts,
        deleted: false,
      }
      await db.tableFields.put(newField)

      const rows = ((await table.toArray()) as AnyRecord[]).filter((row) => {
        if (meta.planType && row.planType !== meta.planType) return false
        return row.projectId === project.id
      })
      const updatedRows: AnyRecord[] = []
      for (const row of rows) {
        const values = row.customValues as Record<string, unknown> | undefined
        if (!values || !Object.prototype.hasOwnProperty.call(values, field.id)) continue
        const nextValues = { ...values, [newId]: values[field.id] }
        delete nextValues[field.id]
        updatedRows.push({ ...row, customValues: nextValues, updatedAt: ts })
      }
      if (updatedRows.length > 0) {
        await table.bulkPut(updatedRows as never[])
      }

      const tableId = tableIdForFamily(field.tableFamily, project.id)
      const pref = await db.tablePreferences.get(tableId)
      if (pref) {
        const remapped = remapPreference(pref, oldColumn, newColumn)
        if (remapped) {
          await db.tablePreferences.put({ ...remapped, updatedAt: ts })
        }
      }
      created += 1
    }
    await db.tableFields.put({ ...field, deleted: true, updatedAt: ts })
  })
  emitDataChanged()
  return { projects: created }
}

export async function deleteCustomField(fieldId: string): Promise<void> {
  await updateRecord('tableFields', fieldId, { deleted: true })
}

/** 统计某列当前已填写数据的行数及涉及项目数（用于修改类型限制、删除/拆分确认） */
export async function countCustomFieldUsage(
  fieldId: string,
): Promise<{ rows: number; projects: number }> {
  const field = await db.tableFields.get(fieldId)
  if (!field) return { rows: 0, projects: 0 }
  const meta = TABLE_FAMILIES[field.tableFamily]
  if (!meta?.collection) return { rows: 0, projects: 0 }
  const rows = ((await tableOf(meta.collection).toArray()) as AnyRecord[]).filter((row) => {
    if (row.deleted) return false
    if (meta.planType && row.planType !== meta.planType) return false
    if (meta.projectScoped) {
      if (field.projectId) return row.projectId === field.projectId
      if (field.shared) return true
    }
    return true
  })
  const projectIds = new Set<string>()
  let count = 0
  for (const row of rows) {
    const value = row.customValues?.[field.id]
    if (isEmptyCustomValue(value)) continue
    count += 1
    if (meta.projectScoped && typeof row.projectId === 'string') projectIds.add(row.projectId)
  }
  return { rows: count, projects: projectIds.size }
}

export { CUSTOM_COL_PREFIX }