import { useCallback, useMemo, useState } from 'react'
import { useLiveRecords, usePersonDirectory } from '@/db/hooks'
import type { TableField } from '@/types/models'
import {
  getApplicableFields,
  isProjectScopedFamily,
  matchesCustomSearch,
  mergeCustomValuesForFields,
  pickCustomValues,
  validateCustomValues,
  type PersonLite,
} from './customFieldModel'

export interface CustomColumnsBinding {
  family: string
  projectId: string | null
  fields: TableField[]
  people: PersonLite[]
}

/** 读取某张表格当前生效的自定义列（全站系统列 + 全站共享列 + 项目私有列） */
export function useCustomFields({
  family,
  projectId,
}: {
  family: string
  projectId?: string | null
}) {
  const allFields = useLiveRecords('tableFields')
  const directory = usePersonDirectory()
  const resolvedProjectId = isProjectScopedFamily(family) ? (projectId ?? null) : null
  const fields = useMemo(
    () => getApplicableFields(allFields, family, resolvedProjectId),
    [allFields, family, resolvedProjectId],
  )
  const people = useMemo<PersonLite[]>(
    () =>
      directory.map((person) => ({
        id: person.id,
        name: person.name,
        organization: person.organization,
        source: person.source,
      })),
    [directory],
  )
  const peopleById = useMemo(
    () => new Map(people.map((person) => [person.id, person])),
    [people],
  )
  const binding = useMemo<CustomColumnsBinding>(
    () => ({ family, projectId: resolvedProjectId, fields, people }),
    [family, resolvedProjectId, fields, people],
  )
  const matchesSearch = useCallback(
    (row: { customValues?: Record<string, unknown> }, keyword: string) =>
      matchesCustomSearch(row, fields, keyword, peopleById),
    [fields, peopleById],
  )
  return {
    fields,
    people,
    peopleById,
    binding,
    matchesSearch,
    projectScoped: isProjectScopedFamily(family),
    resolvedProjectId,
  }
}

/** 详情弹窗里的自定义字段表单状态：载入、校验、保存时合并旧值 */
export function useCustomFieldForm(fields: TableField[]) {
  const [values, setValues] = useState<Record<string, unknown>>({})

  const start = useCallback(
    (row?: { customValues?: Record<string, unknown> }) => {
      setValues(pickCustomValues(row, fields))
    },
    [fields],
  )

  const reset = useCallback(() => {
    setValues(pickCustomValues(undefined, fields))
  }, [fields])

  const setValue = useCallback((fieldId: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [fieldId]: value }))
  }, [])

  const validate = useCallback(() => validateCustomValues(fields, values), [fields, values])

  const build = useCallback(
    (existing?: { customValues?: Record<string, unknown> }) =>
      mergeCustomValuesForFields(existing?.customValues, fields, values),
    [fields, values],
  )

  return { values, setValues, setValue, start, reset, validate, build }
}