import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Field, Input, Modal } from '@/components/ui'
import { usePersonDirectory } from '@/db/hooks'
import { findOrCreatePerson } from '@/db/repo'
import { PERSON_SOURCE_LABELS, PERSON_SOURCE_SHORT_LABELS } from '@/lib/personRefs'
import {
  filterAndRankPeople,
  loadPinyinForNames,
  queryNeedsPinyin,
  splitHighlight,
  type PinyinCandidate,
  type Range,
} from '@/lib/personSearch'
import { cn } from '@/lib/utils'
import type { PersonSource } from '@/types/models'

function Highlighted({ text, ranges }: { text: string; ranges?: Range[] }) {
  const segments = splitHighlight(text, ranges)
  return (
    <>
      {segments.map((segment, index) =>
        segment.matched ? (
          <mark
            key={index}
            className="rounded bg-blue-100 px-0.5 text-blue-700 dark:bg-blue-900/60 dark:text-blue-200"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  )
}

let listboxSeq = 0

/**
 * 档案模糊搜索下拉：支持姓名 / 单位 / 岗位 / 电话 / 邮箱与拼音全拼、首字母。
 * source 指定来源：resource 只选资源中心、customer 只选客户中心、both 两边都能选并标明来源。
 */
export function PersonSelect({
  value,
  onChange,
  source,
  allowCreate = false,
  className,
  placeholder = '未指定',
}: {
  value: string | null
  onChange: (personId: string | null) => void
  source: PersonSource | 'both'
  allowCreate?: boolean
  className?: string
  placeholder?: string
}) {
  const directory = usePersonDirectory()
  const candidates = useMemo(
    () => (source === 'both' ? directory : directory.filter((person) => person.source === source)),
    [directory, source],
  )
  const sortedPeople = useMemo(
    () =>
      [...candidates].sort((a, b) => {
        const byName = a.name.localeCompare(b.name, 'zh-CN')
        if (byName !== 0) return byName
        return a.source === b.source ? 0 : a.source === 'resource' ? -1 : 1
      }),
    [candidates],
  )
  const selectedPerson = useMemo(
    () => (value ? directory.find((person) => person.id === value) : undefined),
    [directory, value],
  )
  const showSourceInValue = source === 'both' && Boolean(selectedPerson)
  const displayValue = selectedPerson
    ? `${selectedPerson.name}${selectedPerson.organization ? `（${selectedPerson.organization}）` : ''}${
        showSourceInValue ? ` · ${PERSON_SOURCE_SHORT_LABELS[selectedPerson.source]}` : ''
      }`
    : ''

  const wrapRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)
  const listboxIdRef = useRef(`person-listbox-${(listboxSeq += 1)}`)

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [pinyinMap, setPinyinMap] = useState<Map<string, PinyinCandidate>>(() => new Map())
  const [pinyinKey, setPinyinKey] = useState('')
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number }>({
    left: 0,
    width: 280,
    top: 0,
  })

  const [createOpen, setCreateOpen] = useState(false)
  const [createSource, setCreateSource] = useState<PersonSource>('resource')
  const [form, setForm] = useState({ name: '', organization: '', title: '', phone: '', email: '' })

  const keyword = query.trim()
  const peopleKey = useMemo(
    () => sortedPeople.map((person) => person.name).join('\u0001'),
    [sortedPeople],
  )
  const needsPinyin = open && queryNeedsPinyin(keyword) && sortedPeople.length > 0

  /* 拼音按需加载（首次输入英文字母时加载 pinyin-pro，模块级缓存） */
  useEffect(() => {
    if (!needsPinyin || pinyinKey === peopleKey) return
    let cancelled = false
    void loadPinyinForNames(sortedPeople.map((person) => person.name))
      .then((map) => {
        if (cancelled) return
        setPinyinMap(map)
        setPinyinKey(peopleKey)
      })
      .catch(() => {
        if (!cancelled) setPinyinKey(peopleKey)
      })
    return () => {
      cancelled = true
    }
  }, [needsPinyin, pinyinKey, peopleKey, sortedPeople])

  const results = useMemo(
    () => filterAndRankPeople(sortedPeople, keyword, pinyinMap),
    [sortedPeople, keyword, pinyinMap],
  )
  const createTargets: PersonSource[] = allowCreate
    ? source === 'both'
      ? ['resource', 'customer']
      : [source]
    : []
  const optionCount = results.length + createTargets.length

  const updatePosition = useCallback(() => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = Math.max(rect.width, 280)
    const maxLeft = Math.max(8, window.innerWidth - width - 8)
    const left = Math.min(Math.max(8, rect.left), maxLeft)
    const spaceBelow = window.innerHeight - rect.bottom
    const openUp = spaceBelow < 250 && rect.top > spaceBelow
    if (openUp) {
      setPos({ left, width, bottom: window.innerHeight - rect.top + 4 })
    } else {
      setPos({ left, width, top: rect.bottom + 4 })
    }
  }, [])

  const closeDropdown = useCallback(() => {
    setOpen(false)
    setQuery('')
    setActiveIndex(0)
  }, [])

  const openDropdown = useCallback(() => {
    setQuery('')
    setActiveIndex(0)
    setOpen(true)
    updatePosition()
  }, [updatePosition])

  useEffect(() => {
    if (!open) return
    updatePosition()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (wrapRef.current?.contains(target) || popRef.current?.contains(target)) return
      closeDropdown()
    }
    const onReposition = () => updatePosition()
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [open, updatePosition, closeDropdown])

  const choose = (personId: string) => {
    onChange(personId)
    closeDropdown()
    inputRef.current?.focus()
  }

  const openCreateModal = (target: PersonSource, name = '') => {
    setOpen(false)
    setQuery('')
    setCreateSource(target)
    setForm({ name: name.trim(), organization: '', title: '', phone: '', email: '' })
    setCreateOpen(true)
  }

  const handlePlusClick = () => {
    if (source === 'both') {
      setQuery('')
      setActiveIndex(sortedPeople.length)
      setOpen(true)
      updatePosition()
      inputRef.current?.focus()
      return
    }
    openCreateModal(source, '')
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) {
        openDropdown()
        return
      }
      if (optionCount > 0) setActiveIndex((index) => (index + 1) % optionCount)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        openDropdown()
        return
      }
      if (optionCount > 0) setActiveIndex((index) => (index - 1 + optionCount) % optionCount)
      return
    }
    if (event.key === 'Enter') {
      if (!open) {
        event.preventDefault()
        openDropdown()
        return
      }
      event.preventDefault()
      if (activeIndex < results.length) {
        const chosen = results[activeIndex]?.person
        if (chosen) choose(chosen.id)
      } else {
        const target = createTargets[activeIndex - results.length]
        if (target) openCreateModal(target, keyword)
      }
      return
    }
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        closeDropdown()
      }
      return
    }
    if (event.key === 'Tab') {
      if (open) closeDropdown()
    }
  }

  const handleCreate = async () => {
    if (!form.name.trim()) {
      toast.error('请填写姓名')
      return
    }
    const person = await findOrCreatePerson(createSource, form)
    onChange(person.id)
    setCreateOpen(false)
    setForm({ name: '', organization: '', title: '', phone: '', email: '' })
    toast.success(`已选用${PERSON_SOURCE_SHORT_LABELS[createSource]}档案`)
  }

  const emptyText = keyword
    ? '未找到匹配档案'
    : sortedPeople.length === 0
      ? source === 'both'
        ? allowCreate
          ? '暂无档案，可点击下方新建'
          : '暂无档案'
        : allowCreate
          ? `暂无${PERSON_SOURCE_SHORT_LABELS[source]}档案，可点击下方新建`
          : `暂无${PERSON_SOURCE_SHORT_LABELS[source]}档案`
      : '暂无匹配档案'

  let dropdown: ReactNode = null
  if (open) {
    dropdown = createPortal(
      <div
        ref={popRef}
        className="fixed z-[130] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl shadow-slate-900/10 dark:border-slate-700 dark:bg-slate-900"
        style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}
      >
        <div
          id={listboxIdRef.current}
          role="listbox"
          className="max-h-64 overflow-y-auto overscroll-contain p-1"
        >
          {results.length === 0 ? (
            <div className="px-2 py-3 text-center text-xs text-slate-400">{emptyText}</div>
          ) : (
            results.map(({ person, match }, index) => {
              const active = index === activeIndex
              const selected = person.id === value
              const subtitle = [person.organization, person.title].filter(Boolean).join(' · ')
              const contact = [person.phone, person.email].filter(Boolean).join(' · ')
              return (
                <button
                  key={person.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors',
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/50'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/70',
                  )}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(person.id)}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                      person.source === 'resource'
                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-200'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-200',
                    )}
                  >
                    {person.name.slice(0, 1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-slate-800 dark:text-slate-100">
                        <Highlighted text={person.name} ranges={match.ranges.name} />
                      </span>
                      {source === 'both' && (
                        <span
                          className={cn(
                            'shrink-0 rounded px-1 py-0.5 text-[10px] font-medium',
                            person.source === 'resource'
                              ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
                          )}
                        >
                          {PERSON_SOURCE_SHORT_LABELS[person.source]}
                        </span>
                      )}
                      {subtitle && (
                        <span className="truncate text-[11px] text-slate-400">
                          <Highlighted
                            text={person.organization ?? ''}
                            ranges={match.ranges.organization}
                          />
                          {person.organization && person.title ? ' · ' : ''}
                          <Highlighted text={person.title ?? ''} ranges={match.ranges.title} />
                        </span>
                      )}
                    </span>
                    {contact && (
                      <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                        <Highlighted text={person.phone ?? ''} ranges={match.ranges.phone} />
                        {person.phone && person.email ? ' · ' : ''}
                        <Highlighted text={person.email ?? ''} ranges={match.ranges.email} />
                      </span>
                    )}
                  </span>
                  {selected && (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  )}
                </button>
              )
            })
          )}
          {createTargets.length > 0 && (
            <div className="mt-1 border-t border-slate-100 pt-1 dark:border-slate-800">
              {createTargets.map((target, targetIndex) => {
                const optionIndex = results.length + targetIndex
                const label = `${keyword ? `新建到${PERSON_SOURCE_LABELS[target]}“${keyword}”` : `新建到${PERSON_SOURCE_LABELS[target]}`}`
                return (
                  <button
                    key={target}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] font-medium text-blue-600 transition-colors dark:text-blue-400',
                      activeIndex === optionIndex
                        ? 'bg-blue-50 dark:bg-blue-950/50'
                        : 'hover:bg-blue-50/70 dark:hover:bg-slate-800/70',
                    )}
                    onMouseEnter={() => setActiveIndex(optionIndex)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => openCreateModal(target, keyword)}
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
        {results.length > 0 && !keyword && (
          <div className="border-t border-slate-100 px-2.5 py-1.5 text-[11px] text-slate-400 dark:border-slate-800">
            输入关键词搜索姓名、单位、岗位、电话、邮箱或拼音首字母
          </div>
        )}
      </div>,
      document.body,
    )
  }

  const plusLabel = source === 'both' ? '新建档案' : `新建到${PERSON_SOURCE_LABELS[source]}`

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <div ref={wrapRef} className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listboxIdRef.current : undefined}
          aria-autocomplete="list"
          aria-activedescendant={undefined}
          autoComplete="off"
          spellCheck={false}
          className="h-8 w-full rounded-md border border-slate-200 bg-white pr-7 pl-8 text-[13px] text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          value={open ? query : displayValue}
          placeholder={open ? '输入姓名 / 单位 / 岗位 / 电话 / 拼音…' : placeholder}
          onFocus={() => {
            if (!open) openDropdown()
          }}
          onClick={() => {
            if (!open) openDropdown()
          }}
          onChange={(event) => {
            setOpen(true)
            setQuery(event.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={handleKeyDown}
        />
        {value && !open ? (
          <button
            type="button"
            className="absolute top-1/2 right-1.5 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title="清除"
            aria-label="清除已选档案"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(null)}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <ChevronDown
            className={cn(
              'pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 transition-transform',
              open && 'rotate-180',
            )}
          />
        )}
      </div>
      {allowCreate && (
        <Button
          variant="secondary"
          size="icon"
          title={plusLabel}
          aria-label={plusLabel}
          onClick={handlePlusClick}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      )}
      {dropdown}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`新建到${PERSON_SOURCE_LABELS[createSource]}`}
        description={`保存后自动加入${PERSON_SOURCE_LABELS[createSource]}；同名且单位/电话/邮箱相同的档案会自动复用`}
        size="sm"
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleCreate()}>
              保存并选用
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="姓名" required>
            <Input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="单位 / 部门">
              <Input
                value={form.organization}
                onChange={(event) => setForm({ ...form, organization: event.target.value })}
              />
            </Field>
            <Field label="岗位">
              <Input
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
              />
            </Field>
            <Field label="电话">
              <Input
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
              />
            </Field>
            <Field label="邮箱">
              <Input
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  )
}
