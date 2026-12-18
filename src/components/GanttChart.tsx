import { useEffect, useMemo, useRef, useState } from 'react'
import {
  addDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  isSameMonth,
  max as maxDate,
  min as minDate,
  startOfMonth,
} from 'date-fns'
import { SegmentedControl } from '@/components/ui'
import { buildTree } from '@/db/aggregate'
import { addDaysISO, clamp, cn, diffDays, parseDateSafe, todayISO } from '@/lib/utils'
import type { ScheduleItem } from '@/types/models'

type Zoom = 'day' | 'week' | 'month'

const ZOOM_CONFIG: Record<Zoom, { dayWidth: number; label: string }> = {
  day: { dayWidth: 34, label: '日' },
  week: { dayWidth: 14, label: '周' },
  month: { dayWidth: 4, label: '月' },
}

const ROW_H = 36
const LEFT_W = 224
const HEADER_H = 48

interface FlatRow {
  item: ScheduleItem
  depth: number
}

interface DragState {
  id: string
  kind: 'move' | 'resize' | 'progress'
  startX: number
  origStart: string
  origEnd: string
  origProgress: number
  barLeft: number
  barWidth: number
  dayWidth: number
  deltaDays: number
  progress: number
}

export interface GanttChartProps {
  items: ScheduleItem[]
  onEdit?: (item: ScheduleItem) => void
  onUpdate: (id: string, patch: Partial<ScheduleItem>) => void
  height?: number | string
}

export function GanttChart({ items, onEdit, onUpdate, height = 540 }: GanttChartProps) {
  const [zoom, setZoom] = useState<Zoom>('day')
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const movedRef = useRef(false)
  const suppressClickRef = useRef(false)
  const dayWidth = ZOOM_CONFIG[zoom].dayWidth

  const rows = useMemo<FlatRow[]>(() => {
    const tree = buildTree(items)
    const result: FlatRow[] = []
    const walk = (list: typeof tree, depth: number) => {
      for (const node of list) {
        result.push({ item: node.item, depth })
        walk(node.children, depth + 1)
      }
    }
    walk(tree, 0)
    return result
  }, [items])

  const range = useMemo(() => {
    const today = new Date()
    const starts = items
      .map((item) => parseDateSafe(item.startDate))
      .filter((date): date is Date => Boolean(date))
    const ends = items
      .map((item) => parseDateSafe(item.endDate))
      .filter((date): date is Date => Boolean(date))
    let start = minDate(starts.length ? starts : [today])
    let end = maxDate(ends.length ? ends : [addDays(today, 14)])
    if (end < start) end = addDays(start, 14)
    start = addDays(start, -3)
    end = addDays(end, 7)
    if (end < addDays(start, 20)) end = addDays(start, 20)
    const days = eachDayOfInterval({ start, end })
    return { start, end, days }
  }, [items])

  const totalW = range.days.length * dayWidth
  const totalH = rows.length * ROW_H + 4
  const rangeStartISO = format(range.start, 'yyyy-MM-dd')

  const months = useMemo(() => {
    const result: Array<{ label: string; left: number; width: number }> = []
    let cursor = startOfMonth(range.start)
    while (cursor <= range.end) {
      const monthStart = cursor < range.start ? range.start : cursor
      const monthEndRaw = endOfMonth(cursor)
      const monthEnd = monthEndRaw > range.end ? range.end : monthEndRaw
      const left = diffDays(rangeStartISO, format(monthStart, 'yyyy-MM-dd')) * dayWidth
      const width = (diffDays(format(monthStart, 'yyyy-MM-dd'), format(monthEnd, 'yyyy-MM-dd')) + 1) * dayWidth
      result.push({ label: format(cursor, 'yyyy年M月'), left, width })
      cursor = addDays(monthEndRaw, 1)
    }
    return result
  }, [range, rangeStartISO, dayWidth])

  const dayIndexOf = (date: string) => diffDays(rangeStartISO, date)

  const getDates = (item: ScheduleItem): { start: string; end: string; progress: number } => {
    let start = parseDateSafe(item.startDate) ? item.startDate : todayISO()
    let end = parseDateSafe(item.endDate) ? item.endDate : start
    if (diffDays(start, end) < 0) end = start
    let progress = clamp(item.progress ?? 0, 0, 100)
    if (drag && drag.id === item.id) {
      if (drag.kind === 'move') {
        start = addDaysISO(start, drag.deltaDays)
        end = addDaysISO(end, drag.deltaDays)
      } else if (drag.kind === 'resize') {
        const nextEnd = addDaysISO(end, drag.deltaDays)
        end = diffDays(start, nextEnd) < 0 ? start : nextEnd
      } else {
        progress = drag.progress
      }
    }
    return { start, end, progress }
  }

  // 全局监听拖拽
  useEffect(() => {
    if (!drag) return
    const onMove = (event: PointerEvent) => {
      const cur = dragRef.current
      if (!cur) return
      const dx = event.clientX - cur.startX
      if (Math.abs(dx) > 2) movedRef.current = true
      let next: DragState
      if (cur.kind === 'progress') {
        const width = Math.max(cur.barWidth, 1)
        const progress = clamp(Math.round(((event.clientX - cur.barLeft) / width) * 100), 0, 100)
        next = { ...cur, progress }
      } else {
        next = { ...cur, deltaDays: Math.round(dx / cur.dayWidth) }
      }
      dragRef.current = next
      setDrag(next)
    }
    const onUp = () => {
      const cur = dragRef.current
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      dragRef.current = null
      setDrag(null)
      if (!cur) return
      if (cur.kind === 'move' && cur.deltaDays !== 0) {
        suppressClickRef.current = true
        onUpdate(cur.id, {
          startDate: addDaysISO(cur.origStart, cur.deltaDays),
          endDate: addDaysISO(cur.origEnd, cur.deltaDays),
        })
      } else if (cur.kind === 'resize' && cur.deltaDays !== 0) {
        suppressClickRef.current = true
        const nextEnd = addDaysISO(cur.origEnd, cur.deltaDays)
        onUpdate(cur.id, { endDate: diffDays(cur.origStart, nextEnd) < 0 ? cur.origStart : nextEnd })
      } else if (cur.kind === 'progress' && cur.progress !== cur.origProgress) {
        suppressClickRef.current = true
        onUpdate(cur.id, { progress: cur.progress })
      }
      if (movedRef.current) {
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
      movedRef.current = false
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [drag !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  const beginDrag = (
    event: React.PointerEvent,
    item: ScheduleItem,
    kind: DragState['kind'],
    barLeft: number,
    barWidth: number,
  ) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const { start, end, progress } = getDates(item)
    const state: DragState = {
      id: item.id,
      kind,
      startX: event.clientX,
      origStart: start,
      origEnd: end,
      origProgress: progress,
      barLeft: LEFT_W + barLeft,
      barWidth,
      dayWidth,
      deltaDays: 0,
      progress,
    }
    dragRef.current = state
    movedRef.current = false
    setDrag(state)
  }

  const todayIndex = dayIndexOf(todayISO())

  // 依赖连线
  const dependencyPaths = useMemo(() => {
    const rowMap = new Map<string, { index: number; start: number; end: number }>()
    rows.forEach((row, index) => {
      const { start, end } = getDates(row.item)
      rowMap.set(row.item.id, {
        index,
        start: dayIndexOf(start),
        end: dayIndexOf(end),
      })
    })
    const paths: Array<{ key: string; d: string }> = []
    rows.forEach((row) => {
      for (const depId of row.item.dependencies ?? []) {
        const from = rowMap.get(depId)
        const to = rowMap.get(row.item.id)
        if (!from || !to) continue
        const x1 = (from.end + 1) * dayWidth
        const y1 = from.index * ROW_H + ROW_H / 2
        const x2 = to.start * dayWidth
        const y2 = to.index * ROW_H + ROW_H / 2
        const midX = x2 >= x1 ? x1 + 10 : x1 + 12
        const d =
          x2 >= x1
            ? `M ${x1} ${y1} H ${midX} V ${y2} H ${x2 - 2}`
            : `M ${x1} ${y1} H ${x1 + 8} V ${y1 + ROW_H / 2} H ${x2 - 12} V ${y2} H ${x2 - 2}`
        paths.push({ key: `${depId}-${row.item.id}`, d })
      }
    })
    return paths
  }, [rows, dayWidth, rangeStartISO]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400">
          拖动条形改期 · 拖右边缘调整结束日期 · 拖进度句柄调整完成度 · 点击条形编辑
        </p>
        <SegmentedControl
          value={zoom}
          onChange={setZoom}
          options={(Object.keys(ZOOM_CONFIG) as Zoom[]).map((key) => ({
            value: key,
            label: ZOOM_CONFIG[key].label,
          }))}
        />
      </div>

      <div
        className="overflow-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
        style={{ height }}
      >
        <div style={{ width: LEFT_W + totalW, minWidth: '100%' }}>
          {/* 表头 */}
          <div
            className="sticky top-0 z-30 flex border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900"
            style={{ height: HEADER_H }}
          >
            <div
              className="sticky left-0 z-40 flex shrink-0 items-center border-r border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
              style={{ width: LEFT_W }}
            >
              任务清单
            </div>
            <div className="relative" style={{ width: totalW }}>
              {months.map((month) => (
                <div
                  key={month.label + month.left}
                  className="absolute top-0 flex h-6 items-center overflow-hidden border-r border-slate-200 px-2 text-[11px] font-medium whitespace-nowrap text-slate-500 dark:border-slate-700 dark:text-slate-400"
                  style={{ left: month.left, width: month.width }}
                >
                  {month.width >= 34 ? month.label : ''}
                </div>
              ))}
              <div className="absolute inset-x-0 bottom-0 h-6">
                {range.days.map((day, index) => {
                  const weekday = day.getDay()
                  const showLabel =
                    zoom === 'day'
                      ? true
                      : zoom === 'week'
                        ? weekday === 1
                        : day.getDate() === 1
                  if (!showLabel) return null
                  const label =
                    zoom === 'day'
                      ? format(day, 'd')
                      : zoom === 'week'
                        ? format(day, 'M/d')
                        : format(day, 'M月')
                  return (
                    <div
                      key={index}
                      className={cn(
                        'absolute bottom-0 flex h-6 items-center justify-center text-[10px] whitespace-nowrap',
                        zoom === 'day' && isSameMonth(day, range.start)
                          ? 'text-slate-500 dark:text-slate-400'
                          : 'text-slate-400 dark:text-slate-500',
                        (weekday === 0 || weekday === 6) && zoom !== 'month' && 'text-slate-300 dark:text-slate-600',
                      )}
                      style={{
                        left: index * dayWidth,
                        width: zoom === 'day' ? dayWidth : zoom === 'week' ? dayWidth * 7 : dayWidth * 28,
                      }}
                    >
                      {zoom === 'day' && index === 0
                        ? format(day, 'M/d')
                        : zoom === 'month'
                          ? format(day, 'M月')
                          : label}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 主体 */}
          <div className="flex">
            {/* 左侧任务列表 */}
            <div
              className="sticky left-0 z-20 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              style={{ width: LEFT_W }}
            >
              {rows.map((row) => {
                const active = drag?.id === row.item.id
                return (
                  <button
                    key={row.item.id}
                    type="button"
                    onClick={() => onEdit?.(row.item)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-1.5 border-b border-slate-100 px-2 text-left text-xs transition-colors hover:bg-slate-50 dark:border-slate-800/70 dark:hover:bg-slate-800/50',
                      active && 'bg-blue-50/70 dark:bg-blue-950/30',
                    )}
                    style={{ height: ROW_H, paddingLeft: 10 + row.depth * 14 }}
                    title={row.item.name}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        row.item.status === 'done'
                          ? 'bg-emerald-500'
                          : row.item.status === 'doing'
                            ? 'bg-blue-500'
                            : 'bg-slate-300 dark:bg-slate-600',
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">{row.item.name}</span>
                    <span className="shrink-0 text-[10px] text-slate-400">{getDates(row.item).progress}%</span>
                  </button>
                )
              })}
            </div>

            {/* 右侧时间轴 */}
            <div
              className="relative"
              style={{
                width: totalW,
                height: totalH,
                backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${dayWidth - 1}px, rgba(148,163,184,0.16) ${dayWidth - 1}px, rgba(148,163,184,0.16) ${dayWidth}px), repeating-linear-gradient(to bottom, transparent 0, transparent ${ROW_H - 1}px, rgba(148,163,184,0.14) ${ROW_H - 1}px, rgba(148,163,184,0.14) ${ROW_H}px)`,
              }}
            >
              {/* 今日线 */}
              {todayIndex >= 0 && todayIndex < range.days.length && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-rose-500"
                  style={{ left: todayIndex * dayWidth + dayWidth / 2 }}
                >
                  <span className="absolute top-1 left-1 rounded bg-rose-500 px-1 text-[9px] leading-3 text-white">今天</span>
                </div>
              )}

              {/* 依赖连线 */}
              {dependencyPaths.length > 0 && (
                <svg
                  className="pointer-events-none absolute inset-0 z-10 overflow-visible"
                  width={totalW}
                  height={totalH}
                >
                  <defs>
                    <marker id="gantt-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                      <path d="M0,0 L6,3 L0,6 z" fill="#94a3b8" />
                    </marker>
                  </defs>
                  {dependencyPaths.map((path) => (
                    <path
                      key={path.key}
                      d={path.d}
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth={1.2}
                      markerEnd="url(#gantt-arrow)"
                    />
                  ))}
                </svg>
              )}

              {/* 条形 */}
              {rows.map((row, index) => {
                const { start, end, progress } = getDates(row.item)
                const startIndex = dayIndexOf(start)
                const endIndex = dayIndexOf(end)
                const left = startIndex * dayWidth
                const width = Math.max((endIndex - startIndex + 1) * dayWidth, 8)
                const active = drag?.id === row.item.id
                const done = row.item.status === 'done' || progress >= 100
                const doing = row.item.status === 'doing' || progress > 0
                const barTop = index * ROW_H + 8
                const barHeight = ROW_H - 16
                return (
                  <div
                    key={row.item.id}
                    className={cn(
                      'absolute z-20 flex items-center rounded-md border shadow-sm select-none',
                      done
                        ? 'border-emerald-500 bg-emerald-100 dark:border-emerald-500 dark:bg-emerald-950'
                        : doing
                          ? 'border-blue-500 bg-blue-100 dark:border-blue-500 dark:bg-blue-950'
                          : 'border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-800',
                      active ? 'cursor-grabbing opacity-90 ring-2 ring-blue-400' : 'cursor-grab',
                    )}
                    style={{ left, top: barTop, width, height: barHeight }}
                    title={`${row.item.name}（${start} ~ ${end}，${progress}%）`}
                    onPointerDown={(event) => {
                      if ((event.target as HTMLElement).dataset.handle) return
                      beginDrag(event, row.item, 'move', left, width)
                    }}
                    onClick={() => {
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false
                        return
                      }
                      onEdit?.(row.item)
                    }}
                  >
                    {/* 进度填充 */}
                    <div
                      className={cn(
                        'pointer-events-none absolute inset-y-0 left-0 rounded-l-[5px] opacity-45',
                        done ? 'bg-emerald-500' : doing ? 'bg-blue-500' : 'bg-slate-400',
                      )}
                      style={{ width: `${progress}%` }}
                    />
                    {width > 42 && (
                      <span
                        className={cn(
                          'pointer-events-none relative z-[1] truncate px-1.5 text-[10px] font-medium',
                          done
                            ? 'text-emerald-800 dark:text-emerald-200'
                            : doing
                              ? 'text-blue-800 dark:text-blue-200'
                              : 'text-slate-600 dark:text-slate-300',
                        )}
                      >
                        {row.item.name}
                      </span>
                    )}
                    {/* 进度拖动句柄 */}
                    <div
                      data-handle="progress"
                      title="拖动调整完成度"
                      onPointerDown={(event) => beginDrag(event, row.item, 'progress', left, width)}
                      className="absolute bottom-0 left-0 z-[2] h-2 w-2 cursor-ew-resize rounded-sm bg-slate-500/50 hover:bg-blue-500"
                    />
                    {/* 改期右边缘 */}
                    <div
                      data-handle="resize"
                      title="拖动调整结束日期"
                      onPointerDown={(event) => beginDrag(event, row.item, 'resize', left, width)}
                      className="absolute top-0 right-0 bottom-0 z-[2] w-1.5 cursor-ew-resize rounded-r-[5px] hover:bg-blue-500/50"
                    />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}