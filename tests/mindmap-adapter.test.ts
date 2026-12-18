import { describe, expect, it } from 'vitest'
import {
  VIRTUAL_ROOT_ID,
  buildMindElixirData,
  carryCollapsed,
  diffMindFlat,
  extractCollapsedIds,
  flattenMindTree,
  isMindDataInSync,
  itemsToFlat,
  type MindMapItem,
} from '@/lib/mindMapData'

const items: MindMapItem[] = [
  { id: 'a', parentId: null, order: 1, title: '范围二', tone: 'done' },
  { id: 'b', parentId: null, order: 0, title: '范围一', tone: 'doing' },
  { id: 'c', parentId: 'b', order: 0, title: '子项', tone: 'todo', tags: [{ text: '张三', kind: 'owner' }] },
]

describe('思维导图适配层（Mind Elixir）', () => {
  it('生成向右单向展开的虚拟只读根，子节点按 order 排序并携带标签/状态色', () => {
    const data = buildMindElixirData('示例项目', items)
    expect(data.direction).toBe(1)
    expect(data.nodeData.id).toBe(VIRTUAL_ROOT_ID)
    expect(data.nodeData.topic).toBe('示例项目')
    expect(data.nodeData.children?.map((node) => node.id)).toEqual(['b', 'a'])
    const b = data.nodeData.children?.[0]
    expect(b?.children?.[0].id).toBe('c')
    expect(b?.children?.[0].tags?.[0]).toEqual({ text: '张三', className: 'pm-tag pm-tag-owner' })
    expect(b?.style?.backgroundColor).toBeTruthy()
    // 不同状态使用不同样式，不含紫色色值
    expect(b?.style?.backgroundColor).not.toBe(data.nodeData.children?.[1].style?.backgroundColor)
    expect(JSON.stringify(data)).not.toMatch(/#(8b5cf6|7c3aed|a855f7)/i)
    expect(data.nodeData.direction).toBeUndefined()
    expect(data.nodeData.children?.[0].direction).toBeUndefined()
  })

  it('根标题为空时回退为未命名项目', () => {
    expect(buildMindElixirData('', []).nodeData.topic).toBe('未命名项目')
  })

  it('扁平化跳过虚拟根，order 取同级索引，parentId 正确', () => {
    const data = buildMindElixirData('项目', items)
    const flat = flattenMindTree(data.nodeData)
    expect(flat).toEqual([
      { id: 'b', parentId: null, order: 0, name: '范围一' },
      { id: 'c', parentId: 'b', order: 0, name: '子项' },
      { id: 'a', parentId: null, order: 1, name: '范围二' },
    ])
  })

  it('diff 只输出实际变化：新增、改名、改父级、改顺序、删除', () => {
    const prev = itemsToFlat(items)
    const next = [
      { id: 'b', parentId: null, order: 0, name: '范围一（改）' },
      { id: 'c', parentId: 'a', order: 0, name: '子项' },
      { id: 'a', parentId: null, order: 1, name: '范围二' },
      { id: 'd', parentId: null, order: 2, name: '新节点' },
    ]
    const diff = diffMindFlat(prev, next)
    expect(diff.created).toEqual([{ id: 'd', parentId: null, order: 2, name: '新节点' }])
    expect(diff.deleted).toEqual([])
    expect(diff.updated).toEqual([
      { id: 'b', name: '范围一（改）' },
      { id: 'c', parentId: 'a' },
    ])
    expect(diffMindFlat(next, next)).toEqual({ created: [], updated: [], deleted: [] })
    expect(diffMindFlat(next, next.slice(0, 3)).deleted).toEqual(['d'])
  })

  it('折叠状态可提取并迁移到新树，根节点不参与折叠', () => {
    const data = buildMindElixirData('项目', items)
    data.nodeData.expanded = false
    data.nodeData.children![0].expanded = false
    const collapsed = extractCollapsedIds(data.nodeData)
    expect(collapsed.has(VIRTUAL_ROOT_ID)).toBe(false)
    expect(collapsed.has('b')).toBe(true)
    expect(collapsed.has('c')).toBe(false)
    const nextRoot = buildMindElixirData('项目改名', items).nodeData
    carryCollapsed(nextRoot, collapsed)
    expect(nextRoot.children?.find((node) => node.id === 'b')?.expanded).toBe(false)
    expect(nextRoot.children?.find((node) => node.id === 'a')?.expanded).toBeUndefined()
  })

  it('同步判断能识别根标题、节点名、标签、样式与主题变化', () => {
    const data = buildMindElixirData('项目', items, { dark: false })
    expect(isMindDataInSync(data.nodeData, '项目', items, false)).toBe(true)
    expect(isMindDataInSync(data.nodeData, '项目改名', items, false)).toBe(false)
    expect(isMindDataInSync(data.nodeData, '项目', items, true)).toBe(false)
    expect(
      isMindDataInSync(data.nodeData, '项目', [...items].reverse(), false),
    ).toBe(true)
    const renamed = items.map((item) => (item.id === 'a' ? { ...item, title: '改名' } : item))
    expect(isMindDataInSync(data.nodeData, '项目', renamed, false)).toBe(false)
    const retagged = items.map((item) =>
      item.id === 'c' ? { ...item, tags: [{ text: '李四', kind: 'owner' as const }] } : item,
    )
    expect(isMindDataInSync(data.nodeData, '项目', retagged, false)).toBe(false)
  })
})
