/**
 * 思维导图数据适配层（与 Mind Elixir 解耦的纯函数，便于单元测试）。
 *
 * FocusPM 的业务数据允许存在多个顶级节点；Mind Elixir 只支持单一根节点，
 * 因此这里用虚拟根（项目名 / 项目名 · 计划名）承载所有顶级项，虚拟根不落库。
 */

export const VIRTUAL_ROOT_ID = '__focuspm_root__'

export type MindTone = 'todo' | 'doing' | 'done' | 'muted'

export interface MindTag {
  text: string
  kind?: 'owner' | 'ref' | 'progress'
}

export interface MindMapItem {
  id: string
  parentId: string | null
  order: number
  title: string
  tags?: MindTag[]
  tone?: MindTone
}

/** 扁平化的业务节点（直接对应数据库记录） */
export interface MindFlatNode {
  id: string
  parentId: string | null
  order: number
  name: string
}

/** 需要写回数据库的字段变更（仅包含发生变化的字段） */
export interface MindNodeChange {
  id: string
  name?: string
  parentId?: string | null
  order?: number
}

export interface MindDiff {
  created: MindFlatNode[]
  updated: MindNodeChange[]
  deleted: string[]
}

export interface MindElixirTag {
  text: string
  className?: string
}

export interface MindElixirNode {
  id: string
  topic: string
  children?: MindElixirNode[]
  expanded?: boolean
  tags?: MindElixirTag[]
  style?: Record<string, string>
  direction?: number
}

export interface MindElixirData {
  nodeData: MindElixirNode
  direction?: number
}

export interface MindThemeInput {
  dark: boolean
}

  
/** 节点样式：保持蓝色主色、无紫色；状态通过边框 + 浅底色表达 */
export function nodeStyle(tone: MindTone = 'todo', dark = false): Record<string, string> {
  const palette = dark
    ? {
        todo: { bg: '#1e293b', border: '#475569', color: '#e2e8f0' },
        doing: { bg: '#172554', border: '#60a5fa', color: '#dbeafe' },
        done: { bg: '#052e16', border: '#34d399', color: '#d1fae5' },
        muted: { bg: '#0f172a', border: '#334155', color: '#94a3b8' },
      }
    : {
        todo: { bg: '#ffffff', border: '#cbd5e1', color: '#334155' },
        doing: { bg: '#eff6ff', border: '#2563EB', color: '#1e3a8a' },
        done: { bg: '#ecfdf5', border: '#10b981', color: '#065f46' },
        muted: { bg: '#f8fafc', border: '#e2e8f0', color: '#64748b' },
      }
  const c = palette[tone] ?? palette.todo
  return {
    fontSize: '13px',
    fontWeight: '500',
    lineHeight: '1.45',
    color: c.color,
    backgroundColor: c.bg,
    border: `1.5px solid ${c.border}`,
    borderRadius: '8px',
    padding: '6px 10px',
    maxWidth: '240px',
  }
}

/** 虚拟根节点样式 */
export function rootNodeStyle(dark = false): Record<string, string> {
  return {
    fontSize: '15px',
    fontWeight: '600',
    lineHeight: '1.4',
    color: '#ffffff',
    backgroundColor: dark ? '#1d4ed8' : '#2563EB',
    border: '1.5px solid transparent',
    borderRadius: '10px',
    padding: '9px 18px',
    maxWidth: '260px',
  }
}

function tagClass(kind: MindTag['kind']): string {
  return `pm-tag pm-tag-${kind ?? 'default'}`
}

function mapItems(items: MindMapItem[], dark: boolean, collapsed: Set<string>): MindElixirNode[] {
  const nodeMap = new Map<string, MindElixirNode>()
  const orderIndex = new Map(items.map((item, index) => [item.id, index]))
  for (const item of items) {
    const node: MindElixirNode = {
      id: item.id,
      topic: item.title,
      style: nodeStyle(item.tone, dark),
    }
    if (item.tags && item.tags.length > 0) {
      node.tags = item.tags.map((tag) => ({ text: tag.text, className: tagClass(tag.kind) }))
    }
    if (collapsed.has(item.id)) node.expanded = false
    nodeMap.set(item.id, node)
  }

  const childrenOf = new Map<string | null, MindMapItem[]>()
  for (const item of items) {
    const parentKey =
      item.parentId && item.parentId !== item.id && nodeMap.has(item.parentId) ? item.parentId : null
    const list = childrenOf.get(parentKey) ?? []
    list.push(item)
    childrenOf.set(parentKey, list)
  }

  const build = (parentKey: string | null): MindElixirNode[] => {
    const list = [...(childrenOf.get(parentKey) ?? [])]
    list.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order
      return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0)
    })
    return list.map((item) => {
      const node = nodeMap.get(item.id)!
      const kids = build(item.id)
      if (kids.length > 0) node.children = kids
      else delete node.children
      return node
    })
  }
  return build(null)
}

/** 根据业务项构建 Mind Elixir 可用的数据（虚拟根 + 向右单向展开） */
export function buildMindElixirData(
  rootLabel: string,
  items: MindMapItem[],
  options: { dark?: boolean; collapsed?: Set<string> } = {},
): MindElixirData {
  const dark = Boolean(options.dark)
  const collapsed = options.collapsed ?? new Set<string>()
  const root: MindElixirNode = {
    id: VIRTUAL_ROOT_ID,
    topic: rootLabel || '未命名项目',
    style: rootNodeStyle(dark),
    children: mapItems(items, dark, collapsed),
  }
  return { nodeData: root, direction: 1 }
}

/** 从 Mind Elixir 数据提取折叠状态（仅记录折叠的节点） */
export function extractCollapsedIds(root: MindElixirNode | undefined): Set<string> {
  const result = new Set<string>()
  const walk = (node: MindElixirNode | undefined) => {
    if (!node) return
    if (node.id !== VIRTUAL_ROOT_ID && node.expanded === false) result.add(node.id)
    for (const child of node.children ?? []) walk(child)
  }
  walk(root)
  return result
}

/** 将 Mind Elixir 树扁平化为业务节点列表（跳过虚拟根，order 为同级索引） */
export function flattenMindTree(root: MindElixirNode | undefined): MindFlatNode[] {
  const result: MindFlatNode[] = []
  if (!root) return result
  const walk = (children: MindElixirNode[] | undefined, parentId: string | null) => {
    if (!children) return
    children.forEach((child, index) => {
      const id = child.id
      result.push({
        id,
        parentId,
        order: index,
        name: child.topic ?? '',
      })
      walk(child.children, id)
    })
  }
  walk(root.children, null)
  return result
}

/** 比较两次扁平快照，得出需要写回数据库的新增 / 更新 / 删除 */
export function diffMindFlat(prev: MindFlatNode[], next: MindFlatNode[]): MindDiff {
  const prevMap = new Map(prev.map((node) => [node.id, node]))
  const nextMap = new Map(next.map((node) => [node.id, node]))
  const created: MindFlatNode[] = []
  const updated: MindNodeChange[] = []
  for (const node of next) {
    const before = prevMap.get(node.id)
    if (!before) {
      created.push(node)
      continue
    }
    const change: MindNodeChange = { id: node.id }
    let changed = false
    if (before.name !== node.name) {
      change.name = node.name
      changed = true
    }
    if (before.parentId !== node.parentId) {
      change.parentId = node.parentId
      changed = true
    }
    if (before.order !== node.order) {
      change.order = node.order
      changed = true
    }
    if (changed) updated.push(change)
  }
  const deleted: string[] = []
  for (const node of prev) {
    if (!nextMap.has(node.id)) deleted.push(node.id)
  }
  return { created, updated, deleted }
}

/** 将外部数据（数据库项）转换为扁平快照，用于与当前画布比较 */
export function itemsToFlat(items: MindMapItem[]): MindFlatNode[] {
  return flattenMindTree(buildMindElixirData('', items).nodeData)
}

function tagsKey(tags: MindElixirTag[] | undefined): string {
  return (tags ?? []).map((tag) => `${tag.className ?? ''}:${tag.text}`).join('\u0001')
}

function styleKey(style: Record<string, string> | undefined): string {
  if (!style) return ''
  const keys = [
    'fontSize',
    'fontWeight',
    'lineHeight',
    'color',
    'backgroundColor',
    'border',
    'borderRadius',
    'padding',
    'maxWidth',
  ]
  return keys.map((key) => `${key}=${style[key] ?? ''}`).join(';')
}

function signatureFromMindRoot(root: MindElixirNode | undefined): string {
  if (!root) return ''
  const parts: string[] = [`root:${root.topic}:${styleKey(root.style)}`]
  const walk = (children: MindElixirNode[] | undefined, parentId: string | null) => {
    if (!children) return
    children.forEach((child, index) => {
      parts.push(
        `${child.id}|p=${parentId ?? ''}|o=${index}|t=${child.topic}|g=${tagsKey(child.tags)}|s=${styleKey(child.style)}`,
      )
      walk(child.children, child.id)
    })
  }
  walk(root.children, null)
  return parts.join('\n')
}

function signatureFromItems(rootLabel: string, items: MindMapItem[], dark: boolean): string {
  const root = buildMindElixirData(rootLabel, items, { dark }).nodeData
  return signatureFromMindRoot(root)
}

/** 判断当前画布与最新业务数据在结构、文字、标签、样式上是否完全一致 */
export function isMindDataInSync(
  root: MindElixirNode | undefined,
  rootLabel: string,
  items: MindMapItem[],
  dark: boolean,
): boolean {
  return signatureFromMindRoot(root) === signatureFromItems(rootLabel, items, dark)
}

/** 判断当前画布与业务数据在结构（增删 / 父子 / 顺序 / 名称）上是否一致 */
export function isMindStructureInSync(
  root: MindElixirNode | undefined,
  items: MindMapItem[],
): boolean {
  const a = flattenMindTree(root)
  const b = itemsToFlat(items)
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]
    const y = b[i]
    if (x.id !== y.id || x.parentId !== y.parentId || x.order !== y.order || x.name !== y.name) {
      return false
    }
  }
  return true
}

/** 将折叠状态从旧树迁移到新树（仅对仍存在的节点生效） */
export function carryCollapsed(newRoot: MindElixirNode, collapsed: Set<string>): MindElixirNode {
  const walk = (node: MindElixirNode) => {
    if (node.id !== VIRTUAL_ROOT_ID) {
      if (collapsed.has(node.id)) node.expanded = false
      else delete node.expanded
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(newRoot)
  return newRoot
}

/** FocusPM 主题：蓝色主色，避免 Mind Elixir 默认的紫色系 */
export function buildMindTheme({ dark }: MindThemeInput) {
  return {
    name: dark ? 'FocusPM Dark' : 'FocusPM',
    type: dark ? 'dark' : 'light',
    palette: [
      '#2563EB',
      '#0EA5E9',
      '#10B981',
      '#F59E0B',
      '#EF4444',
      '#475569',
      '#3B82F6',
      '#0891B2',
      '#D97706',
      '#059669',
    ],
    cssVar: {
      '--node-gap-x': '28px',
      '--node-gap-y': '10px',
      '--main-gap-x': '56px',
      '--main-gap-y': '34px',
      '--root-radius': '10px',
      '--main-radius': '10px',
      '--root-color': '#ffffff',
      '--root-bgcolor': dark ? '#1d4ed8' : '#2563EB',
      '--root-border-color': 'rgba(0, 0, 0, 0)',
      '--main-border': dark ? '1.5px solid #3b82f6' : '1.5px solid #2563EB',
      '--main-color': dark ? '#dbeafe' : '#1e3a8a',
      '--main-bgcolor': dark ? '#172554' : '#eff6ff',
      '--main-bgcolor-transparent': dark ? 'rgba(23, 37, 84, 0.85)' : 'rgba(239, 246, 255, 0.9)',
      '--topic-padding': '0px',
      '--color': dark ? '#e2e8f0' : '#334155',
      '--bgcolor': 'transparent',
      '--selected': '#2563EB',
      '--accent-color': '#2563EB',
      '--panel-color': dark ? '#e2e8f0' : '#0f172a',
      '--panel-bgcolor': dark ? '#1e293b' : '#ffffff',
      '--panel-border-color': dark ? '#334155' : '#e2e8f0',
      '--map-padding': '40px 60px',
    },
  }
}