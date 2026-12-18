import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import '@xyflow/react/dist/style.css'
import { buildTree, type TreeNode } from '@/db/aggregate'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui'

export interface MindMapItem {
  id: string
  parentId: string | null
  order: number
  title: string
  subtitle?: string
  progress?: number
  tone?: 'todo' | 'doing' | 'done' | 'muted'
}

export interface MindMapDraft {
  /** null 表示在根层级新增节点 */
  parentId: string | null
  onSubmit: (title: string) => void | Promise<void>
  onCancel: () => void
}

type MindNodeData = {
  label: string
  subtitle?: string
  depth: number
  progress?: number
  tone?: MindMapItem['tone']
  hasChildren: boolean
  collapsed: boolean
  selectedNode: boolean
  onToggleCollapse?: (id: string) => void
  onAddChild?: (id: string) => void
}

type DraftNodeData = {
  depth: number
  onSubmit: (title: string) => void | Promise<void>
  onCancel: () => void
}

type MindFlowNode = Node<MindNodeData, 'mind'>
type DraftFlowNode = Node<DraftNodeData, 'draft'>

const NODE_W = 200
const NODE_H = 56
const X_GAP = 64
const Y_GAP = 14
const STOP_EVENT = (event: { stopPropagation: () => void }) => event.stopPropagation()

function MindNodeView({ id, data }: NodeProps<MindFlowNode>) {
  const isRoot = data.depth === 0
  return (
    <>
      <Handle
        type="target"
        position={Position.Left}
        className="!h-1.5 !w-1.5 !border-0 !bg-transparent"
        isConnectable={false}
      />
      <div
        className={cn(
          'group relative flex h-full w-full flex-col justify-center rounded-lg border px-3 shadow-sm transition-shadow',
          isRoot
            ? 'border-blue-600 bg-blue-600 text-white'
            : 'bg-white text-slate-800 dark:bg-slate-900 dark:text-slate-100',
          !isRoot && data.selectedNode
            ? 'border-blue-500 ring-2 ring-blue-500/25'
            : !isRoot && 'border-slate-200 dark:border-slate-700',
        )}
      >
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[13px] leading-5 font-medium">{data.label}</span>
          {!isRoot && data.tone && data.tone !== 'muted' && (
            <span
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                data.tone === 'done' && 'bg-emerald-500',
                data.tone === 'doing' && 'bg-blue-500',
                data.tone === 'todo' && 'bg-slate-300 dark:bg-slate-600',
              )}
            />
          )}
        </div>
        {data.subtitle && (
          <span
            className={cn(
              'mt-0.5 truncate text-[11px] leading-4',
              isRoot ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500',
            )}
          >
            {data.subtitle}
          </span>
        )}
        {typeof data.progress === 'number' && data.depth > 0 && (
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className={cn('h-full rounded-full', data.progress >= 100 ? 'bg-emerald-500' : 'bg-blue-500')}
              style={{ width: `${Math.min(100, Math.max(0, data.progress))}%` }}
            />
          </div>
        )}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-1.5 !w-1.5 !border-0 !bg-transparent"
        isConnectable={false}
      />
      <div className="absolute top-1/2 -right-3 z-10 flex -translate-y-1/2 flex-col items-center gap-1">
        {data.onAddChild && (
          <button
            type="button"
            title="添加子项"
            aria-label={`为「${data.label}」添加子项`}
            onPointerDown={STOP_EVENT}
            onMouseDown={STOP_EVENT}
            onClick={(event) => {
              event.stopPropagation()
              data.onAddChild?.(id)
            }}
            className="nodrag flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-slate-300 bg-white text-slate-600 shadow-sm transition-colors hover:border-blue-600 hover:bg-blue-600 hover:text-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500 dark:hover:bg-blue-600"
          >
            <Plus className="h-3 w-3" />
          </button>
        )}
        {data.hasChildren && (
          <button
            type="button"
            title={data.collapsed ? '展开子项' : '收起子项'}
            aria-label={data.collapsed ? '展开子项' : '收起子项'}
            onPointerDown={STOP_EVENT}
            onMouseDown={STOP_EVENT}
            onClick={(event) => {
              event.stopPropagation()
              data.onToggleCollapse?.(id)
            }}
            className="nodrag flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-slate-300 bg-white text-slate-500 shadow-sm transition-colors hover:border-blue-400 hover:text-blue-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
          >
            {data.collapsed ? <Plus className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
          </button>
        )}
      </div>
    </>
  )
}

function DraftNodeView({ data }: NodeProps<DraftFlowNode>) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const submit = () => {
    const title = value.trim()
    if (!title || busy) return
    setBusy(true)
    Promise.resolve(data.onSubmit(title)).catch(() => {
      setBusy(false)
      window.setTimeout(() => inputRef.current?.focus(), 0)
    })
  }

  return (
    <>
      <Handle
        type="target"
        position={Position.Left}
        className="!h-1.5 !w-1.5 !border-0 !bg-transparent"
        isConnectable={false}
      />
      <div className="flex h-full w-full items-center rounded-lg border-2 border-blue-500 bg-white px-2.5 shadow-sm ring-2 ring-blue-500/20 dark:bg-slate-900">
        <input
          ref={inputRef}
          value={value}
          disabled={busy}
          onChange={(event) => setValue(event.target.value)}
          onPointerDown={STOP_EVENT}
          onMouseDown={STOP_EVENT}
          placeholder="输入名称，回车确认"
          aria-label={data.depth === 0 ? '新范围项名称' : '新子项名称'}
          className="nodrag w-full bg-transparent text-[13px] text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-60 dark:text-slate-100"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Enter') {
              event.preventDefault()
              event.stopPropagation()
              submit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              data.onCancel()
            }
          }}
        />
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-1.5 !w-1.5 !border-0 !bg-transparent"
        isConnectable={false}
      />
    </>
  )
}

const nodeTypes = { mind: MindNodeView, draft: DraftNodeView }

function draftNodeId(parentId: string | null): string {
  return `__draft__:${parentId ?? 'root'}`
}

interface CanvasProps {
  items: MindMapItem[]
  draft?: MindMapDraft | null
  selectedId?: string | null
  onSelect?: (id: string) => void
  onAddChild?: (parentId: string) => void
  onToggleCollapse?: (id: string) => void
  collapsedIds: Set<string>
  height: number | string
}

function MindMapCanvas({
  items,
  draft,
  selectedId,
  onSelect,
  onAddChild,
  onToggleCollapse,
  collapsedIds,
  height,
}: CanvasProps) {
  const { fitView } = useReactFlow()
  const fitTimer = useRef<number | null>(null)

  const { nodes, edges } = useMemo(() => {
    const currentDraftId = draft ? draftNodeId(draft.parentId) : null
    const effectiveItems: MindMapItem[] = draft
      ? [
          ...items,
          {
            id: currentDraftId!,
            parentId: draft.parentId,
            order: Number.MAX_SAFE_INTEGER,
            title: '',
            tone: 'muted',
          },
        ]
      : items
    const roots = buildTree(effectiveItems)
    const flowNodes: (MindFlowNode | DraftFlowNode)[] = []
    const flowEdges: Edge[] = []
    let row = 0

    const parentOf = new Map<string, string | null>()
    for (const node of roots) {
      const stack: TreeNode<MindMapItem>[] = [node]
      let current: TreeNode<MindMapItem> | undefined
      while ((current = stack.pop())) {
        parentOf.set(current.item.id, null)
        for (const child of current.children) {
          parentOf.set(child.item.id, current.item.id)
          stack.push(child)
        }
      }
    }

    const isHiddenFast = (id: string): boolean => {
      let parentId = parentOf.get(id) ?? null
      const visited = new Set<string>()
      while (parentId) {
        if (visited.has(parentId)) return true
        visited.add(parentId)
        if (collapsedIds.has(parentId)) return true
        parentId = parentOf.get(parentId) ?? null
      }
      return false
    }

    const walk = (node: TreeNode<MindMapItem>, depth: number): number => {
      const isDraft = currentDraftId !== null && node.item.id === currentDraftId
      const visibleChildren = node.children.filter(
        (child) => (currentDraftId !== null && child.item.id === currentDraftId) || !isHiddenFast(child.item.id),
      )
      const hasChildren = node.children.length > 0
      const collapsed = collapsedIds.has(node.item.id)
      const x = depth * (NODE_W + X_GAP)
      let y: number
      if (visibleChildren.length === 0) {
        y = row * (NODE_H + Y_GAP)
        row++
      } else {
        const ys = visibleChildren.map((child) => walk(child, depth + 1))
        y = (ys[0] + ys[ys.length - 1]) / 2
      }
      if (isDraft && draft) {
        flowNodes.push({
          id: node.item.id,
          type: 'draft',
          position: { x, y },
          data: {
            depth,
            onSubmit: draft.onSubmit,
            onCancel: draft.onCancel,
          },
          draggable: false,
          selectable: false,
          connectable: false,
          style: { width: NODE_W, height: NODE_H },
        })
      } else {
        flowNodes.push({
          id: node.item.id,
          type: 'mind',
          position: { x, y },
          data: {
            label: node.item.title,
            subtitle: node.item.subtitle,
            depth,
            progress: node.item.progress,
            tone: node.item.tone,
            hasChildren,
            collapsed,
            selectedNode: selectedId === node.item.id,
            onToggleCollapse,
            onAddChild,
          },
          draggable: false,
          selectable: false,
          connectable: false,
          style: { width: NODE_W, height: NODE_H },
        })
      }
      for (const child of visibleChildren) {
        flowEdges.push({
          id: `edge-${node.item.id}-${child.item.id}`,
          source: node.item.id,
          target: child.item.id,
          type: 'default',
          style: { stroke: 'var(--mm-edge, #94a3b8)', strokeWidth: 1.5 },
        })
      }
      return y
    }

    for (const root of roots) walk(root, 0)
    return { nodes: flowNodes, edges: flowEdges }
  }, [items, draft, collapsedIds, selectedId, onToggleCollapse, onAddChild])

  // 展开/收起、新增草稿节点或选中切换后，延迟重新适配画布
  useEffect(() => {
    if (fitTimer.current) window.clearTimeout(fitTimer.current)
    fitTimer.current = window.setTimeout(() => {
      void fitView({ padding: 0.18, duration: 200 })
    }, 60)
    return () => {
      if (fitTimer.current) window.clearTimeout(fitTimer.current)
    }
  }, [nodes.length, collapsedIds, fitView])

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, node) => {
        if (node.type === 'mind') onSelect?.(node.id)
      }}
      fitView
      fitViewOptions={{ padding: 0.18 }}
      minZoom={0.2}
      maxZoom={1.6}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      panOnScroll
      zoomOnScroll={false}
      zoomOnPinch
      zoomOnDoubleClick
      proOptions={{ hideAttribution: true }}
      style={{ width: '100%', height }}
    >
      <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--mm-grid, #cbd5e1)" />
      <Controls showInteractive={false} className="!shadow-sm" />
    </ReactFlow>
  )
}

export function MindMap({
  items,
  draft,
  selectedId,
  onSelect,
  onAddChild,
  onToggleCollapse,
  height = 560,
  empty,
}: {
  items: MindMapItem[]
  draft?: MindMapDraft | null
  selectedId?: string | null
  onSelect?: (id: string) => void
  onAddChild?: (parentId: string) => void
  onToggleCollapse?: (id: string) => void
  height?: number | string
  empty?: React.ReactNode
}) {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set())
  const { fitView } = useReactFlow()

  const toggleCollapse = useCallback(
    (id: string) => {
      if (onToggleCollapse) {
        onToggleCollapse(id)
        return
      }
      setCollapsedIds((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    },
    [onToggleCollapse],
  )

  // 开始添加子项时，自动展开该节点的所有祖先分支，保证草稿输入框可见
  useEffect(() => {
    if (!draft?.parentId) return
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      let current: string | null | undefined = draft.parentId
      while (current) {
        next.delete(current)
        current = items.find((item) => item.id === current)?.parentId ?? null
      }
      return next
    })
  }, [draft?.parentId, items])

  if (items.length === 0 && !draft) {
    return <>{empty ?? null}</>
  }

  return (
    <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/40">
      <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
        <Button variant="secondary" size="sm" onClick={() => setCollapsedIds(new Set())}>
          展开全部
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setCollapsedIds(
              new Set(items.filter((item) => items.some((other) => other.parentId === item.id)).map((item) => item.id)),
            )
          }
        >
          收起分支
        </Button>
        <Button
          variant="secondary"
          size="icon-sm"
          title="适应画布"
          aria-label="适应画布"
          onClick={() => void fitView({ padding: 0.18, duration: 200 })}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <MindMapCanvas
        items={items}
        draft={draft}
        selectedId={selectedId}
        onSelect={onSelect}
        onAddChild={onAddChild}
        onToggleCollapse={toggleCollapse}
        collapsedIds={collapsedIds}
        height={height}
      />
    </div>
  )
}

/**
 * 外层 Provider 容器：页面里调用 MindMap 时不需要额外包裹 Provider。
 * 注意：fitView 按钮在 Provider 内才能使用；这里导出包装组件作为默认入口。
 */
export function MindMapPanel(props: {
  items: MindMapItem[]
  draft?: MindMapDraft | null
  selectedId?: string | null
  onSelect?: (id: string) => void
  onAddChild?: (parentId: string) => void
  onToggleCollapse?: (id: string) => void
  height?: number | string
  empty?: React.ReactNode
}) {
  return (
    <ReactFlowProvider>
      <MindMap {...props} />
    </ReactFlowProvider>
  )
}

export default MindMapPanel