import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { getLocalSettings, tableOf, type CollectionMap, type CollectionName } from './repo'
import type { LocalSettings, PersonProfile, PersonSource, Project } from '@/types/models'

export function useSettings(): LocalSettings | undefined {
  return useLiveQuery(() => getLocalSettings(), [], undefined)
}

export function useProjects(): Project[] {
  const result = useLiveQuery(async () => {
    const rows = (await db.projects.toArray()).filter((p) => !p.deleted)
    return rows.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
      const la = a.lastVisitedAt ?? 0
      const lb = b.lastVisitedAt ?? 0
      if (la !== lb) return lb - la
      return b.updatedAt - a.updatedAt
    })
  }, [])
  return result ?? []
}

export function useProject(projectId: string | undefined): Project | undefined {
  return useLiveQuery(async () => {
    if (!projectId) return undefined
    const project = await db.projects.get(projectId)
    return project && !project.deleted ? project : undefined
  }, [projectId])
}

export function useLiveRecords<K extends CollectionName>(
  collection: K,
  projectId?: string,
): CollectionMap[K][] {
  const result = useLiveQuery(async () => {
    const table = tableOf(collection)
    let rows: CollectionMap[K][]
    if (projectId && collection !== 'projects') {
      rows = (await table.where('projectId').equals(projectId).toArray()) as CollectionMap[K][]
    } else {
      rows = (await table.toArray()) as CollectionMap[K][]
    }
    return rows.filter((row) => !row.deleted)
  }, [collection, projectId])
  return result ?? []
}

export interface DirectoryPerson extends PersonProfile {
  source: PersonSource
}

/** 合并资源中心与客户中心的档案（供允许两边选的负责人 / 会议选人使用） */
export function usePersonDirectory(): DirectoryPerson[] {
  const resources = useLiveRecords('resources')
  const customers = useLiveRecords('customers')
  return useMemo(
    () => [
      ...resources.map((person) => ({ ...person, source: 'resource' as const })),
      ...customers.map((person) => ({ ...person, source: 'customer' as const })),
    ],
    [resources, customers],
  )
}

/** 获取所有未删除的全部项目范围数据（工作台聚合用） */
export function useAllSyncedData() {
  return useLiveQuery(
    async () => {
      const [projects, meetings, issues, risks, deliverables, scheduleItems, manualEvents] =
        await Promise.all([
          db.projects.toArray(),
          db.meetings.toArray(),
          db.issues.toArray(),
          db.risks.toArray(),
          db.deliverables.toArray(),
          db.scheduleItems.toArray(),
          db.manualEvents.toArray(),
        ])
      const live = <T extends { deleted?: boolean }>(rows: T[]) =>
        rows.filter((row) => !row.deleted)
      return {
        projects: live(projects),
        meetings: live(meetings),
        issues: live(issues),
        risks: live(risks),
        deliverables: live(deliverables),
        scheduleItems: live(scheduleItems),
        manualEvents: live(manualEvents),
      }
    },
    [],
    undefined,
  )
}
