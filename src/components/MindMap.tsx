import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import MindElixir from 'mind-elixir'
import type { MindElixirData, NodeObj, Theme } from 'mind-elixir'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Maximize2,
  Pencil,
  Plus,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react'
import 'mind-elixir/style.css'
import {
  VIRTUAL_ROOT_ID,
  buildMindElixirData,
  buildMindTheme,
  carryCollapsed,
  diffMindFlat,
  extractCollapsedIds,
  flattenMindTree,
  isMindDataInSync,
  nodeStyle,
  type MindElixirNode,
  type MindFlatNode,
  type MindMapItem,
  type MindNodeChange,
} from '@/lib/mindMapData'
import { cn, uid } from '@/lib/utils'

export type { MindFlatNode, MindMapItem, MindNodeChange } from '@/lib/mindMapData'

export interface MindMapHandle {
  /** 在虚拟根节点下新增一个顶级项 */
  addTopLevel: () => void
}

export interface MindMapProps {
  /** 虚拟根节点标题（项目名称 / 项目名称 · 计划名） */
  rootLabel: string
  items: MindMapItem[]
  height?: string | number
  className?: string
  empty?: ReactNode
  /** 新增节点的默认名称 */
  newTopicName?: string
  onEdit: (id: string) => void
  onCreate: (nodes: MindFlatNode[]) => void | Promise<void>
  onUpdate: (changes: MindNodeChange[]) => void | Promise<void>
  onDelete: (ids: string[]) => void | Promise<void>
  onError?: (message: string) => void
}

const ACTION_BAR_WIDTH = 252
const CONTEXT_MENU_LOCALE = {
  addChild: '添加子项',
  addParent: '添加父节点',
  addSibling: '添加同级',
  removeNode: '删除',
  focus: '专注',
  cancelFocus: '取消专注',
  moveUp: '上移',
  moveDown: '下移',
  link: '关联',
  linkBidirectional: '双向关联',
  clickTips: '请点击目标节点',
  summary: '摘要',
}

const ADD_BUTTON_HTML =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>'

function useIsDark(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false,
  )
  useEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => setDark(root.classList.contains('dark')))
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return dark
}

function isRootTopic(tpc: HTMLElement): boolean {
  return Boolean(tpc.classList.contains('me-root') || tpc.closest('.me-root'))
}

function isInlineEditing(mind: MindElixir): boolean {
  return Boolean(mind.container?.querySelector('#input-box'))
}

function setSubtreeExpanded(node: MindElixirNode, expanded: boolean) {
  for (const child of node.children ?? []) {
    if (child.id === VIRTUAL_ROOT_ID) continue
    if (child.children && child.children.length > 0) {
      child.expanded = expanded
      setSubtreeExpanded(child, expanded)
    }
  }
}

const MindMap = forwardRef<MindMapHandle, MindMapProps>(function MindMap(
  {
    rootLabel,
    items,
    height = 520,
    className,
    empty,
    newTopicName = '新节点',
    onEdit,
    onCreate,
    onUpdate,
    onDelete,
    onError,
  },
  ref,
) {
  const isDark = useIsDark()
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const mindRef = useRef<MindElixir | null>(null)
  const readyRef = useRef(false)

  const propsRef = useRef({
    rootLabel,
    items,
    newTopicName,
    dark: isDark,
    onEdit,
    onCreate,
    onUpdate,
    onDelete,
    onError,
  })
  propsRef.current = { rootLabel, items, newTopicName, dark: isDark, onEdit, onCreate, onUpdate, onDelete, onError }

  const lastSyncedFlatRef = useRef<MindFlatNode[]>([])
  const staleUntilRef = useRef(0)
  const reconcilingRef = useRef(false)
  const dirtyRef = useRef(false)
  const reconcileTimerRef = useRef<number | null>(null)
  const deferSyncTimerRef = useRef<number | null>(null)
  const applyingRef = useRef(0)
  const themeDarkRef = useRef(isDark)

  const [checkTick, setCheckTick] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  selectedIdRef.current = selectedId
  const [actionPos, setActionPos] = useState<{ top: number; left: number } | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  /* --------------------------- 选中态与浮动操作条 --------------------------- */

  const positionActionBar = () => {
    const mind = mindRef.current
    const wrapper = wrapperRef.current
    const id = selectedIdRef.current
    if (!mind || !wrapper || !id || !readyRef.current) {
      setActionPos(null)
      return
    }
    const nodeEl = mind.container?.querySelector(
      `.me-tpc[data-nodeid="${CSS.escape(`me${id}`)}"]`,
    ) as HTMLElement | null
    if (!nodeEl) {
      setActionPos(null)
      return
    }
    const wr = wrapper.getBoundingClientRect()
    const nr = nodeEl.getBoundingClientRect()
    const barW = ACTION_BAR_WIDTH
    const barH = 32
    let left = nr.left - wr.left + nr.width / 2 - barW / 2
    left = Math.max(8, Math.min(left, wr.width - barW - 8))
    let top = nr.top - wr.top - barH - 8
    if (top < 48) top = nr.bottom - wr.top + 8
    top = Math.max(8, Math.min(top, wr.height - barH - 8))
    setActionPos((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }))
  }

  const updateSelectionFromMind = () => {
    const mind = mindRef.current
    if (!mind) return
    const current = mind.currentNodes?.[0] as (HTMLElement & { nodeObj?: NodeObj }) | undefined
    const obj = current?.nodeObj
    const id = obj && obj.id !== VIRTUAL_ROOT_ID && obj.parent ? String(obj.id) : null
    selectedIdRef.current = id
    setSelectedId(id)
    positionActionBar()
  }

  const syncToolbarState = () => {
    const mind = mindRef.current
    if (!mind) return
    setCanUndo(Boolean(mind.historyStack?.canUndo))
    setCanRedo(Boolean(mind.historyStack?.canRedo))
  }

  const syncUi = () => {
    updateSelectionFromMind()
    syncToolbarState()
  }

  /* ------------------------------- 节点「+」按钮 ------------------------------- */

  const decorateNodes = () => {
    const mind = mindRef.current
    const container = mind?.container
    if (!container) return
    const topics = container.querySelectorAll<HTMLElement>('.me-tpc')
    topics.forEach((tpc) => {
      if (tpc.querySelector(':scope > .pm-node-add')) return
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'pm-node-add'
      button.dataset.pmAdd = '1'
      button.title = '添加子项'
      button.setAttribute('aria-label', '添加子项')
      button.innerHTML = ADD_BUTTON_HTML
      tpc.appendChild(button)
    })
  }

  const scheduleDecorate = () => {
    window.requestAnimationFrame(() => {
      decorateNodes()
    })
  }

  /* ------------------------------ 业务数据写回队列 ------------------------------ */

  const runReconcile = async () => {
    const mind = mindRef.current
    if (!mind || !readyRef.current) return
    if (reconcilingRef.current) {
      dirtyRef.current = true
      return
    }
    reconcilingRef.current = true
    try {
      let safety = 0
      do {
        dirtyRef.current = false
        const current = flattenMindTree(mind.getData().nodeData as MindElixirNode)
        const diff = diffMindFlat(lastSyncedFlatRef.current, current)
        const callbacks = propsRef.current
        try {
          if (diff.created.length > 0) await callbacks.onCreate(diff.created)
          if (diff.updated.length > 0) await callbacks.onUpdate(diff.updated)
          if (diff.deleted.length > 0) await callbacks.onDelete(diff.deleted)
        } catch (error) {
          callbacks.onError?.(error instanceof Error ? error.message : '保存思维导图修改失败')
        }
        lastSyncedFlatRef.current = current
        staleUntilRef.current = Date.now() + 300
        safety += 1
      } while (dirtyRef.current && safety < 20)
    } finally {
      reconcilingRef.current = false
      staleUntilRef.current = Date.now() + 200
      syncToolbarState()
      setCheckTick((tick) => tick + 1)
    }
  }

  const scheduleReconcile = (delay = 0) => {
    if (reconcileTimerRef.current !== null) window.clearTimeout(reconcileTimerRef.current)
    reconcileTimerRef.current = window.setTimeout(() => {
      reconcileTimerRef.current = null
      void runReconcile()
    }, delay)
  }

  const scheduleHistoryReconcile = () => {
    window.setTimeout(() => {
      void runReconcile()
      syncUi()
      scheduleDecorate()
    }, 0)
  }

  /* ------------------------------- 初始化实例 ------------------------------- */

  useEffect(() => {
    const host = hostRef.current
    const wrapper = wrapperRef.current
    if (!host || !wrapper) return
    let cancelled = false
    const initialProps = propsRef.current
    const initialDark = themeDarkRef.current

    const mind = new MindElixir({
      el: host,
      direction: 1,
      editable: true,
      toolBar: false,
      keypress: true,
      allowUndo: true,
      newTopicName: initialProps.newTopicName,
      theme: buildMindTheme({ dark: initialDark }) as unknown as Theme,
      contextMenu: {
        focus: false,
        link: false,
        locale: CONTEXT_MENU_LOCALE,
        extend: [
          {
            name: '编辑详情',
            key: 'F2',
            onclick: () => {
              const current = mindRef.current?.currentNodes?.[0] as (HTMLElement & { nodeObj?: NodeObj }) | undefined
              const obj = current?.nodeObj
              if (obj && obj.id !== VIRTUAL_ROOT_ID && obj.parent) {
                propsRef.current.onEdit(String(obj.id))
              }
            },
          },
        ],
      } as never,
      before: {
        beginEdit: (tpc: HTMLElement) => !isRootTopic(tpc),
        reshapeNode: (tpc: HTMLElement) => !isRootTopic(tpc),
        removeNodes: (tpcs: HTMLElement[]) => !tpcs.some((tpc) => isRootTopic(tpc)),
        insertParent: (tpc: HTMLElement) => !isRootTopic(tpc),
        moveNodesBefore: (from: HTMLElement[]) => !from.some((tpc) => isRootTopic(tpc)),
        moveNodesAfter: (from: HTMLElement[]) => !from.some((tpc) => isRootTopic(tpc)),
        moveNodesIn: (from: HTMLElement[]) => !from.some((tpc) => isRootTopic(tpc)),
      } as never,
      handleWheel: (event: WheelEvent) => {
        const instance = mindRef.current
        if (!instance) return
        const maxScale = (instance as unknown as { scaleMax?: number }).scaleMax ?? 1.4
        const minScale = (instance as unknown as { scaleMin?: number }).scaleMin ?? 0.2
        const zoom = (factor: number) => {
          const next = Math.min(maxScale, Math.max(minScale, instance.scaleVal * factor))
          instance.scale(next, { x: event.clientX, y: event.clientY })
        }
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault()
          event.stopPropagation()
          const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
          zoom(Math.exp(-delta * 0.0015))
          return
        }
        // 鼠标滚轮缩放；触控板双指滚动平移（小步长、常带横向分量）
        const isMouseWheel =
          event.deltaMode !== 0 || (Math.abs(event.deltaY) >= 50 && Math.abs(event.deltaX) < 1)
        if (isMouseWheel) {
          event.preventDefault()
          event.stopPropagation()
          zoom(Math.exp(-event.deltaY * 0.0012))
        } else if (instance.move(-event.deltaX, -event.deltaY)) {
          event.preventDefault()
          event.stopPropagation()
        }
      },
    })

    mindRef.current = mind
    mind.generateNewObj = () =>
      ({
        id: uid(),
        topic: propsRef.current.newTopicName,
        style: nodeStyle('todo', themeDarkRef.current),
      }) as unknown as ReturnType<MindElixir['generateNewObj']>

    const initialData = buildMindElixirData(initialProps.rootLabel, initialProps.items, {
      dark: initialDark,
    }) as unknown as MindElixirData

    const unsubs: Array<() => void> = []
    const observer = new MutationObserver(() => scheduleDecorate())

    void mind.init(initialData).then(() => {
      if (cancelled) {
        mind.destroy()
        return
      }
      readyRef.current = true
      lastSyncedFlatRef.current = flattenMindTree(mind.getData().nodeData as MindElixirNode)
      // 历史基线对齐当前画布，避免首次 Ctrl+Z 撤销到空画布
      mind.clearHistory?.()

      // 撤销 / 重做后 Mind Elixir 不会触发 operation 事件，这里包一层统一落库
      const rawUndo = mind.undo.bind(mind)
      const rawRedo = mind.redo.bind(mind)
      mind.undo = () => {
        rawUndo()
        scheduleHistoryReconcile()
      }
      mind.redo = () => {
        rawRedo()
        scheduleHistoryReconcile()
      }

      mind.bus.addListener('operation', () => {
        scheduleReconcile()
        syncUi()
        scheduleDecorate()
      })
      mind.bus.addListener('selectNodes', () => {
        window.setTimeout(updateSelectionFromMind, 0)
      })
      mind.bus.addListener('unselectNodes', () => {
        window.setTimeout(updateSelectionFromMind, 0)
      })
      mind.bus.addListener('refresh', () => {
        window.setTimeout(() => {
          if (!isInlineEditing(mind)) updateSelectionFromMind()
          syncToolbarState()
        }, 0)
        scheduleDecorate()
      })
      mind.bus.addListener('scale', () => {
        positionActionBar()
      })

      const mapContainer = mind.container ?? host
      observer.observe(mapContainer, { childList: true, subtree: true })
      decorateNodes()
      syncUi()
      setCheckTick((tick) => tick + 1)

      // 拖动 / 缩放画布时让浮动操作条跟随节点
      let raf = 0
      const follow = () => {
        if (!selectedIdRef.current || raf) return
        raf = window.requestAnimationFrame(() => {
          raf = 0
          positionActionBar()
        })
      }
      mind.container?.addEventListener('pointermove', follow)
      mind.container?.addEventListener('pointerup', follow)
      mind.container?.addEventListener('wheel', follow, { passive: true })
      window.addEventListener('resize', follow)
      unsubs.push(() => {
        mind.container?.removeEventListener('pointermove', follow)
        mind.container?.removeEventListener('pointerup', follow)
        mind.container?.removeEventListener('wheel', follow)
        window.removeEventListener('resize', follow)
        if (raf) window.cancelAnimationFrame(raf)
      })
    })

    // 节点「+」点击：在捕获阶段拦截，避免触发 Mind Elixir 的拖拽 / 选中逻辑
    const onCapturePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.pm-node-add')) {
        event.stopPropagation()
      }
    }
    const onCaptureClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      const button = target?.closest('.pm-node-add') as HTMLElement | null
      if (!button) return
      event.stopPropagation()
      event.preventDefault()
      const tpc = button.parentElement as (HTMLElement & { nodeObj?: NodeObj }) | null
      const instance = mindRef.current
      if (instance && tpc?.nodeObj) {
        void instance.addChild(tpc as never)
      }
    }
    host.addEventListener('pointerdown', onCapturePointerDown, true)
    host.addEventListener('click', onCaptureClick, true)

    return () => {
      cancelled = true
      readyRef.current = false
      host.removeEventListener('pointerdown', onCapturePointerDown, true)
      host.removeEventListener('click', onCaptureClick, true)
      observer.disconnect()
      unsubs.forEach((fn) => fn())
      if (reconcileTimerRef.current !== null) window.clearTimeout(reconcileTimerRef.current)
      if (deferSyncTimerRef.current !== null) window.clearTimeout(deferSyncTimerRef.current)
      mind.destroy()
      if (mindRef.current === mind) mindRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ------------------------------ 主题（暗色）切换 ------------------------------ */

  useEffect(() => {
    if (!readyRef.current || !mindRef.current) return
    if (themeDarkRef.current === isDark) return
    themeDarkRef.current = isDark
    applyingRef.current += 1
    try {
      mindRef.current.changeTheme(buildMindTheme({ dark: isDark }) as unknown as Theme, true)
    } finally {
      applyingRef.current -= 1
    }
    scheduleDecorate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark])

  /* --------------------------- 外部数据（数据库）同步到画布 --------------------------- */

  useEffect(() => {
    const mind = mindRef.current
    if (!readyRef.current || !mind) return
    const props = propsRef.current
    const currentRoot = mind.getData().nodeData as MindElixirNode
    if (isMindDataInSync(currentRoot, props.rootLabel, props.items, props.dark)) {
      if (!reconcilingRef.current) {
        lastSyncedFlatRef.current = flattenMindTree(currentRoot)
      }
      return
    }
    if (reconcilingRef.current || Date.now() < staleUntilRef.current) {
      if (deferSyncTimerRef.current !== null) window.clearTimeout(deferSyncTimerRef.current)
      deferSyncTimerRef.current = window.setTimeout(() => {
        deferSyncTimerRef.current = null
        setCheckTick((tick) => tick + 1)
      }, 140)
      return
    }
    if (isInlineEditing(mind)) {
      if (deferSyncTimerRef.current !== null) window.clearTimeout(deferSyncTimerRef.current)
      deferSyncTimerRef.current = window.setTimeout(() => {
        deferSyncTimerRef.current = null
        setCheckTick((tick) => tick + 1)
      }, 220)
      return
    }
    const collapsed = extractCollapsedIds(currentRoot)
    const nextData = buildMindElixirData(props.rootLabel, props.items, {
      dark: props.dark,
      collapsed,
    })
    nextData.nodeData = carryCollapsed(nextData.nodeData, collapsed)
    applyingRef.current += 1
    try {
      const changed = mind.diffRefresh(nextData as unknown as MindElixirData)
      if (!changed) mind.refresh(nextData as unknown as MindElixirData)
    } finally {
      applyingRef.current -= 1
    }
    lastSyncedFlatRef.current = flattenMindTree(mind.getData().nodeData as MindElixirNode)
    // 外部数据（首次加载 / 详情弹窗 / AI 录入 / 同步）重绘后重建撤销基线
    mind.clearHistory?.()
    window.setTimeout(() => {
      if (!isInlineEditing(mind)) updateSelectionFromMind()
      syncToolbarState()
    }, 0)
    scheduleDecorate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootLabel, items, isDark, checkTick])

  /* ------------------------------- 对外暴露的方法 ------------------------------- */

  const addToParent = (parentEl: HTMLElement | null) => {
    const mind = mindRef.current
    if (!mind || !readyRef.current || !parentEl) return
    void mind.addChild(parentEl as never)
  }

  useImperativeHandle(
    ref,
    () => ({
      addTopLevel: () => {
        const mind = mindRef.current
        if (!mind) return
        const rootEl = mind.container?.querySelector('.me-root > .me-tpc') as HTMLElement | null
        addToParent(rootEl)
      },
    }),
    [],
  )

  /* --------------------------------- 工具栏动作 --------------------------------- */

  const handleUndo = () => {
    const mind = mindRef.current
    if (!mind || !readyRef.current) return
    mind.undo()
  }
  const handleRedo = () => {
    const mind = mindRef.current
    if (!mind || !readyRef.current) return
    mind.redo()
  }
  const handleExpandAll = () => {
    const mind = mindRef.current
    if (!mind || !readyRef.current) return
    const rootEl = mind.container?.querySelector('.me-root > .me-tpc') as (HTMLElement & { nodeObj?: NodeObj }) | null
    if (rootEl) mind.expandNodeAll(rootEl as never, true)
    syncUi()
    scheduleDecorate()
  }
  const handleCollapseAll = () => {
    const mind = mindRef.current
    if (!mind || !readyRef.current) return
    const data = mind.getData()
    setSubtreeExpanded(data.nodeData as MindElixirNode, false)
    applyingRef.current += 1
    try {
      mind.refresh(data)
    } finally {
      applyingRef.current -= 1
    }
    scheduleDecorate()
    window.setTimeout(syncUi, 0)
  }
  const handleFit = () => {
    const mind = mindRef.current
    if (!mind || !readyRef.current) return
    mind.scaleFit()
    window.setTimeout(positionActionBar, 0)
  }

  const handleEditSelected = () => {
    if (selectedId) propsRef.current.onEdit(selectedId)
  }
  const handleAddChildSelected = () => {
    const mind = mindRef.current
    const id = selectedIdRef.current
    if (!mind || !id) return
    try {
      const el = mind.findEle(id) as unknown as HTMLElement
      addToParent(el)
    } catch {
      // 节点已折叠或不存在
    }
  }
  const handleDeleteSelected = () => {
    const mind = mindRef.current
    if (!mind) return
    const nodes = (mind.currentNodes ?? []).filter((el) => !isRootTopic(el as unknown as HTMLElement))
    if (nodes.length === 0) return
    void mind.removeNodes(nodes)
  }

  const showEmpty = items.length === 0 && !selectedId

  return (
    <div
      ref={wrapperRef}
      className={cn(
        'focuspm-mindmap relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 shadow-sm dark:border-slate-800 dark:bg-slate-900/40',
        className,
      )}
      style={{ height }}
    >
      <div
        ref={hostRef}
        className={cn('h-full w-full transition-opacity duration-200', showEmpty && 'pointer-events-none opacity-0')}
      />

      {/* 顶部操作栏 */}
      <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex items-start justify-between gap-2">
        <span className="pointer-events-auto inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/90 px-2 py-1 text-[11px] text-slate-400 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/85 dark:text-slate-500">
          拖拽调整结构 · 双击改名
        </span>
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-slate-200/80 bg-white/95 p-0.5 shadow-sm backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/90">
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 disabled:opacity-35 disabled:hover:bg-transparent dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            title="撤销 (Ctrl+Z)"
            aria-label="撤销"
            disabled={!canUndo}
            onClick={handleUndo}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 disabled:opacity-35 disabled:hover:bg-transparent dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            title="重做 (Ctrl+Y)"
            aria-label="重做"
            disabled={!canRedo}
            onClick={handleRedo}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            title="展开所有分支"
            onClick={handleExpandAll}
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
            展开全部
          </button>
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            title="收起所有分支"
            onClick={handleCollapseAll}
          >
            <ChevronsDownUp className="h-3.5 w-3.5" />
            收起分支
          </button>
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            title="适应画布"
            onClick={handleFit}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            适应画布
          </button>
        </div>
      </div>

      {/* 选中节点浮动操作条 */}
      {selectedId && actionPos && (
        <div
          className="absolute z-30 flex animate-fade-in items-center gap-0.5 rounded-lg border border-slate-200 bg-white/95 p-0.5 shadow-lg backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95"
          style={{ top: actionPos.top, left: actionPos.left, width: ACTION_BAR_WIDTH, height: 32 }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            onClick={handleEditSelected}
          >
            <Pencil className="h-3 w-3" />
            编辑详情
          </button>
          <button
            type="button"
            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            onClick={handleAddChildSelected}
          >
            <Plus className="h-3 w-3" />
            添加子项
          </button>
          <button
            type="button"
            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
            onClick={handleDeleteSelected}
          >
            <Trash2 className="h-3 w-3" />
            删除
          </button>
        </div>
      )}

      {/* 空状态 */}
      {showEmpty && empty && (
        <div className="absolute inset-0 z-10 flex items-center justify-center p-6">{empty}</div>
      )}
      {showEmpty && !empty && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
          <button
            type="button"
            className="pointer-events-auto inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-colors hover:bg-blue-700"
            onClick={() => {
              const mind = mindRef.current
              const rootEl = mind?.container?.querySelector('.me-root > .me-tpc') as HTMLElement | null
              addToParent(rootEl)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            添加第一个节点
          </button>
        </div>
      )}
    </div>
  )
})

export default MindMap