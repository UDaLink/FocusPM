import type { Meeting, PersonSource } from '@/types/models'

export const PERSON_SOURCE_LABELS: Record<PersonSource, string> = {
  resource: '资源中心',
  customer: '客户中心',
}

export const PERSON_SOURCE_SHORT_LABELS: Record<PersonSource, string> = {
  resource: '资源',
  customer: '客户',
}

/** 从会议参会人 / 行动项负责人中移除指定档案；无变化时返回 null */
export function removePersonFromMeeting(meeting: Meeting, personId: string): Meeting | null {
  let changed = false
  const attendeeIds = meeting.attendeeIds.filter((id) => {
    if (id === personId) {
      changed = true
      return false
    }
    return true
  })
  const actionItems = meeting.actionItems.map((item) => {
    if (item.ownerId !== personId) return item
    changed = true
    return { ...item, ownerId: null }
  })
  if (!changed) return null
  return { ...meeting, attendeeIds, actionItems }
}
