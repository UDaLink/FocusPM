import { describe, expect, it } from 'vitest'
import { mergeRecords, type Syncable } from '@/sync/merge'

function rec(id: string, updatedAt: number, extra: Record<string, unknown> = {}): Syncable {
  return { id, updatedAt, deleted: false, ...extra }
}

describe('记录级合并 mergeRecords', () => {
  it('远端更新时间更晚时采用远端记录', () => {
    const local = [rec('a', 100, { name: '旧' })]
    const remote = [rec('a', 200, { name: '新' })]
    const result = mergeRecords(local, remote)
    expect(result.merged).toEqual([rec('a', 200, { name: '新' })])
    expect(result.pulled).toBe(1)
    expect(result.localChanged).toBe(1)
    expect(result.remoteChanged).toBe(0)
  })

  it('本地更新时间更晚时保留本地并标记需上传', () => {
    const local = [rec('a', 300, { name: '本地新' })]
    const remote = [rec('a', 200, { name: '远端旧' })]
    const result = mergeRecords(local, remote)
    expect(result.merged[0]?.name).toBe('本地新')
    expect(result.localChanged).toBe(0)
    expect(result.remoteChanged).toBe(1)
    expect(result.pulled).toBe(0)
  })

  it('更新时间相同时优先本地（避免同毫秒抖动）', () => {
    const local = [rec('a', 100, { name: '本地' })]
    const remote = [rec('a', 100, { name: '远端' })]
    const result = mergeRecords(local, remote)
    expect(result.merged[0]?.name).toBe('本地')
    expect(result.localChanged).toBe(0)
    expect(result.remoteChanged).toBe(1)
  })

  it('不同记录互不影响，本地新增会补传、远端新增会拉取', () => {
    const local = [rec('a', 100), rec('local-only', 120)]
    const remote = [rec('a', 100), rec('remote-only', 130)]
    const result = mergeRecords(local, remote)
    expect(result.merged.map((r) => r.id)).toEqual(['a', 'local-only', 'remote-only'])
    expect(result.pulled).toBe(1)
    expect(result.remoteChanged).toBe(1)
    expect(result.localChanged).toBe(1)
  })

  it('软删除墓碑参与合并：较新的删除覆盖较旧的本地修改', () => {
    const local = [rec('a', 100, { name: '刚改过' })]
    const remote = [rec('a', 200, { deleted: true })]
    const result = mergeRecords(local, remote)
    expect(result.merged[0]?.deleted).toBe(true)
    expect(result.pulled).toBe(1)
    expect(result.localChanged).toBe(1)
  })

  it('本地较新的墓碑会覆盖远端较旧的正常记录', () => {
    const local = [rec('a', 300, { deleted: true })]
    const remote = [rec('a', 200, { name: '仍存在' })]
    const result = mergeRecords(local, remote)
    expect(result.merged[0]?.deleted).toBe(true)
    expect(result.remoteChanged).toBe(1)
  })

  it('完全相同的数据不产生任何变更', () => {
    const rows = [rec('a', 100, { name: 'x' }), rec('b', 100, { name: 'y' })]
    const result = mergeRecords(rows, rows.map((row) => ({ ...row })))
    expect(result.localChanged).toBe(0)
    expect(result.remoteChanged).toBe(0)
    expect(result.pulled).toBe(0)
  })
})