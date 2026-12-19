import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Bot,
  Check,
  CircleAlert,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  RotateCcw,
  Send,
  Settings,
  Trash2,
  X,
} from 'lucide-react'
import { Badge, Button, ConfirmDialog, Markdown, Modal } from '@/components/ui'
import { useLiveRecords, useSettings } from '@/db/hooks'
import { useAiStore } from '@/stores/ai'
import { MAX_AI_WIDTH, MIN_AI_WIDTH, useUiStore } from '@/stores/ui'
import { parseUploadedFile, UPLOAD_ACCEPT, type ParsedFile } from '@/ai/parsers'
import { cn, fmtDateTime, fmtTime } from '@/lib/utils'
import { ChangeSetCard } from './ChangeSetCard'
import { ConflictDialog } from './ConflictDialog'
import { db } from '@/db/db'
import { detectChangeSetConflicts, detectUndoConflicts, type FieldConflict } from '@/ai/changeset'
import type { ChangeSet } from '@/types/models'

const SUGGESTIONS = [
  '汇总当前所有项目的进展、风险和待办',
  '把当前项目未闭环的问题整理成待办清单',
  '根据会议纪要模板，帮我起草一份会议纪要',
  '分析项目风险，给出应对建议',
]

function ConversationHistoryPanel({ onClose }: { onClose: () => void }) {
  const conversations = useLiveRecords('aiConversations')
  const activeId = useAiStore((state) => state.activeConversationId)
  const setActive = useAiStore((state) => state.setActiveConversation)
  const rename = useAiStore((state) => state.renameConversation)
  const remove = useAiStore((state) => state.deleteConversation)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)

  const commitRename = async (id: string) => {
    await rename(id, editingTitle)
    setEditingId(null)
  }

  return (
    <div className="animate-fade-in border-b border-slate-200 bg-slate-50/70 px-2 py-2 dark:border-slate-800 dark:bg-slate-900/60">
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="text-[11px] font-medium text-slate-500">历史对话</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起历史对话"
          className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {sorted.length === 0 ? (
        <p className="px-1 py-2 text-xs text-slate-400">还没有对话记录</p>
      ) : (
        <div className="max-h-56 space-y-0.5 overflow-y-auto">
          {sorted.map((conversation) => {
            const active = conversation.id === activeId
            return (
              <div
                key={conversation.id}
                className={cn(
                  'group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors',
                  active
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800',
                )}
              >
                {editingId === conversation.id ? (
                  <div className="flex min-w-0 flex-1 items-center gap-1">
                    <input
                      autoFocus
                      value={editingTitle}
                      onChange={(event) => setEditingTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void commitRename(conversation.id)
                        if (event.key === 'Escape') setEditingId(null)
                      }}
                      className="h-6 min-w-0 flex-1 rounded border border-blue-400 bg-white px-1.5 text-xs outline-none dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      aria-label="保存标题"
                      className="cursor-pointer rounded p-0.5 text-blue-600"
                      onClick={() => void commitRename(conversation.id)}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer text-left"
                    onClick={() => {
                      setActive(conversation.id)
                      onClose()
                    }}
                  >
                    <span className="block truncate">{conversation.title || '未命名对话'}</span>
                    <span className="block text-[10px] text-slate-400">
                      {fmtDateTime(conversation.updatedAt)} · {conversation.messages.length} 条
                    </span>
                  </button>
                )}
                {editingId !== conversation.id && (
                  <>
                    <button
                      type="button"
                      aria-label="重命名对话"
                      className="hidden cursor-pointer rounded p-0.5 text-slate-400 hover:text-blue-600 group-hover:block"
                      onClick={() => {
                        setEditingId(conversation.id)
                        setEditingTitle(conversation.title)
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="删除对话"
                      className="hidden cursor-pointer rounded p-0.5 text-slate-400 hover:text-red-600 group-hover:block"
                      onClick={() => setDeletingId(conversation.id)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deletingId)}
        title="删除对话"
        description="删除后该对话记录将从系统中移除（同步后其他设备也会删除），无法恢复。"
        confirmText="删除"
        danger
        onClose={() => setDeletingId(null)}
        onConfirm={async () => {
          if (deletingId) await remove(deletingId)
          setDeletingId(null)
        }}
      />
    </div>
  )
}

function OperationLogsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const logs = useLiveRecords('operationLogs')
  const undoLog = useAiStore((state) => state.undoLog)
  const sorted = [...logs].sort((a, b) => b.createdAt - a.createdAt)
  const [pendingUndo, setPendingUndo] = useState<{ logId: string; conflicts: FieldConflict[] } | null>(null)
  const [busy, setBusy] = useState(false)

  const requestUndo = async (log: (typeof sorted)[number]) => {
    try {
      const conflicts = await detectUndoConflicts(log)
      if (conflicts.length > 0) {
        setPendingUndo({ logId: log.id, conflicts })
        return
      }
      await undoLog(log.id)
      toast.success('已撤销并还原数据')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '撤销失败')
    }
  }

  return (
    <>
      <Modal open={open} onClose={onClose} title="操作记录" description="AI 写入系统的全部记录，可一键撤销" size="md">
        {sorted.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">暂无 AI 操作记录</p>
        ) : (
          <div className="space-y-2">
            {sorted.map((log) => (
              <div
                key={log.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2.5 dark:border-slate-800"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-slate-800 dark:text-slate-100">{log.summary}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {fmtDateTime(log.createdAt)} · 共 {log.changes.length} 条记录变更
                    {log.undone && log.undoneAt ? ` · 已于 ${fmtDateTime(log.undoneAt)} 撤销` : ''}
                  </p>
                </div>
                {log.undone ? (
                  <Badge tone="amber">已撤销</Badge>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => void requestUndo(log)}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    撤销
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>
      <ConflictDialog
        open={Boolean(pendingUndo)}
        title="撤销冲突提醒"
        mode="undo"
        description="AI 写入后，以下字段又被你手工修改过。请选择保留你的修改，或按 AI 操作记录撤销回原值；未冲突的字段会自动还原。"
        conflicts={pendingUndo?.conflicts ?? []}
        busy={busy}
        onCancel={() => setPendingUndo(null)}
        onConfirm={async (resolutions) => {
          if (!pendingUndo) return
          setBusy(true)
          try {
            await undoLog(pendingUndo.logId, resolutions)
            toast.success('已按你的选择撤销并还原数据')
            setPendingUndo(null)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : '撤销失败')
          } finally {
            setBusy(false)
          }
        }}
      />
    </>
  )
}

export function AiSidebar() {
  const aiOpen = useUiStore((state) => state.aiOpen)
  const aiWidth = useUiStore((state) => state.aiWidth)
  const setAiWidth = useUiStore((state) => state.setAiWidth)
  const closeAi = useUiStore((state) => state.closeAi)
  const settings = useSettings()

  const activeConversationId = useAiStore((state) => state.activeConversationId)
  const newConversation = useAiStore((state) => state.newConversation)
  const conversations = useLiveRecords('aiConversations')
  const activeConversation = conversations.find((item) => item.id === activeConversationId)
  const sending = useAiStore((state) => state.sending)
  const streamingConversationId = useAiStore((state) => state.streamingConversationId)
  const streamingText = useAiStore((state) => state.streamingText)
  const toolStatus = useAiStore((state) => state.toolStatus)
  const send = useAiStore((state) => state.send)
  const confirmChangeSet = useAiStore((state) => state.confirmChangeSet)
  const discardChangeSet = useAiStore((state) => state.discardChangeSet)
  const undoLog = useAiStore((state) => state.undoLog)

  const [text, setText] = useState('')
  const [files, setFiles] = useState<ParsedFile[]>([])
  const [parsing, setParsing] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [pendingApply, setPendingApply] = useState<{ conversationId: string; messageId: string; changeSet: ChangeSet; conflicts: FieldConflict[] } | null>(null)
  const [pendingUndo, setPendingUndo] = useState<{ logId: string; conflicts: FieldConflict[] } | null>(null)
  const [conflictBusy, setConflictBusy] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const messages = activeConversation?.messages ?? []
  const isStreamingHere = sending && streamingConversationId === activeConversationId
  const showStreamingPlaceholder = isStreamingHere && !streamingText

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [activeConversationId, messages.length, streamingText, sending, showStreamingPlaceholder])

  useEffect(() => {
    if (aiOpen) {
      window.setTimeout(() => textareaRef.current?.focus(), 180)
    }
  }, [aiOpen])

  useEffect(() => {
    if (!aiOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) closeAi()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [aiOpen, closeAi])

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = aiWidth
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(MAX_AI_WIDTH, Math.max(MIN_AI_WIDTH, startWidth + (startX - moveEvent.clientX)))
      setAiWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.userSelect = ''
    }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    setParsing(true)
    try {
      const parsed: ParsedFile[] = []
      for (const file of Array.from(fileList).slice(0, 5)) {
        try {
          parsed.push(await parseUploadedFile(file))
        } catch (error) {
          toast.error(error instanceof Error ? error.message : `解析 ${file.name} 失败`)
        }
      }
      if (parsed.length > 0) {
        setFiles((prev) => [...prev, ...parsed].slice(0, 5))
        toast.success(`已解析 ${parsed.length} 个文件，可继续补充说明后发送`)
      }
    } finally {
      setParsing(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const submit = async (inputText = text, inputFiles = files) => {
    const trimmed = inputText.trim()
    if (sending || parsing) return
    if (!trimmed && inputFiles.length === 0) return
    const currentSettings = settings
    if (!currentSettings?.ai.apiKey.trim() || !currentSettings.ai.baseUrl.trim() || !currentSettings.ai.chatModel.trim()) {
      toast.error('请先在「系统管理 → AI 模型」中完成配置')
      return
    }
    const hasImage = inputFiles.some((file) => file.kind === 'image')
    if (hasImage && !currentSettings.ai.visionModel.trim()) {
      toast.error('请先在「系统管理 → AI 模型」填写视觉模型，才能识别图片')
      return
    }
    const previousText = text
    const previousFiles = files
    setText('')
    setFiles([])
    try {
      await send(trimmed, inputFiles)
    } catch (error) {
      setText(previousText)
      setFiles(previousFiles)
      toast.error(error instanceof Error ? error.message : '发送失败')
    }
  }

  const aiConfigured = Boolean(settings?.ai.apiKey.trim() && settings?.ai.baseUrl.trim() && settings?.ai.chatModel.trim())

  return (
    <aside
      aria-label="AI 助手侧边栏"
      style={{ '--ai-width': `${aiWidth}px` } as React.CSSProperties}
      className={cn(
        'relative h-full shrink-0 overflow-hidden border-l border-slate-200 bg-white transition-all duration-200 ease-out dark:border-slate-800 dark:bg-slate-900',
        'max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-[min(100vw,440px)] max-lg:shadow-2xl',
        aiOpen
          ? 'max-lg:translate-x-0 lg:w-[var(--ai-width)]'
          : 'pointer-events-none max-lg:translate-x-full lg:w-0',
      )}
    >
      <div className="flex h-full w-full flex-col">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 px-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400">
              <Bot className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">AI 助手</span>
          </div>
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              title="新建对话"
              aria-label="新建对话"
              onClick={() => {
                void newConversation()
                setShowHistory(false)
              }}
            >
              <MessageSquarePlus className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="历史对话"
              aria-label="历史对话"
              onClick={() => setShowHistory((value) => !value)}
            >
              <History className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title="操作记录"
              aria-label="操作记录"
              onClick={() => setShowLogs(true)}
            >
              <RotateCcw className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" title="关闭" aria-label="关闭" onClick={closeAi}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {showHistory && <ConversationHistoryPanel onClose={() => setShowHistory(false)} />}

        {!aiConfigured && (
          <div className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <span className="flex items-center gap-1.5">
              <Settings className="h-3.5 w-3.5 shrink-0" />
              尚未配置 AI 模型
            </span>
            <Link
              to="/settings"
              onClick={closeAi}
              className="shrink-0 font-medium underline underline-offset-2"
            >
              去设置
            </Link>
          </div>
        )}

        {/* Messages */}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
          {messages.length === 0 && !isStreamingHere ? (
            <div className="flex h-full flex-col items-center justify-center px-2 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <Bot className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">有什么可以帮你？</p>
              <p className="mt-1 text-xs text-slate-400">
                可以问系统里的事，也可以上传资料让我整理后录入
              </p>
              <div className="mt-4 flex w-full flex-col gap-1.5">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={sending}
                    onClick={() => void submit(suggestion, [])}
                    className="cursor-pointer rounded-lg border border-slate-200 px-3 py-2 text-left text-xs text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-800 dark:hover:bg-blue-950/30 dark:hover:text-blue-300"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {messages.map((message) => (
                <div key={message.id}>
                  {message.role === 'user' ? (
                    <div className="flex flex-col items-end gap-1">
                      <div className="max-w-[88%] rounded-xl rounded-br-sm bg-blue-600 px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap text-white">
                        {message.content}
                      </div>
                      {message.attachments && message.attachments.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1">
                          {message.attachments.map((attachment, index) => (
                            <span
                              key={`${attachment.name}-${index}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              {attachment.kind === 'image' ? (
                                <ImageIcon className="h-2.5 w-2.5" />
                              ) : (
                                <FileText className="h-2.5 w-2.5" />
                              )}
                              {attachment.name}
                            </span>
                          ))}
                        </div>
                      )}
                      <span className="text-[10px] text-slate-400">{fmtTime(message.createdAt)}</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-start">
                      <div className="flex max-w-full items-start gap-2">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          <Bot className="h-3 w-3" />
                        </span>
                        <div className="min-w-0 flex-1">
                          {message.error ? (
                            <div className="flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span className="break-words">{message.error}</span>
                            </div>
                          ) : (
                            <Markdown content={message.content} />
                          )}
                          {message.changeSet && activeConversation && (
                            <ChangeSetCard
                              changeSet={message.changeSet}
                              onConfirm={async (edited) => {
                                try {
                                  const conflicts = await detectChangeSetConflicts(edited)
                                  if (conflicts.length > 0) {
                                    setPendingApply({
                                      conversationId: activeConversation.id,
                                      messageId: message.id,
                                      changeSet: edited,
                                      conflicts,
                                    })
                                    return
                                  }
                                  await confirmChangeSet(activeConversation.id, message.id, edited)
                                  toast.success('已写入系统，可在操作记录中撤销')
                                } catch (error) {
                                  toast.error(error instanceof Error ? error.message : '写入失败')
                                }
                              }}
                              onDiscard={async () => {
                                await discardChangeSet(activeConversation.id, message.id)
                                toast.info('已放弃本次变更')
                              }}
                              onUndo={async (logId) => {
                                try {
                                  const log = await db.operationLogs.get(logId)
                                  if (!log) throw new Error('操作日志不存在')
                                  const conflicts = await detectUndoConflicts(log)
                                  if (conflicts.length > 0) {
                                    setPendingUndo({ logId, conflicts })
                                    return
                                  }
                                  await undoLog(logId)
                                  toast.success('已撤销并还原数据')
                                } catch (error) {
                                  toast.error(error instanceof Error ? error.message : '撤销失败')
                                }
                              }}
                            />
                          )}
                        </div>
                      </div>
                      <span className="mt-1 ml-7 text-[10px] text-slate-400">{fmtTime(message.createdAt)}</span>
                    </div>
                  )}
                </div>
              ))}

              {isStreamingHere && (
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <Bot className="h-3 w-3" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {streamingText ? (
                      <div>
                        <Markdown content={streamingText} />
                        <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-blue-500 align-text-bottom" />
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {toolStatus ?? '正在思考…'}
                      </div>
                    )}
                    {streamingText && toolStatus && (
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {toolStatus}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="shrink-0 border-t border-slate-200 p-3 dark:border-slate-800">
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {files.map((file, index) => (
                <span
                  key={`${file.name}-${index}`}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {file.kind === 'image' ? (
                    <ImageIcon className="h-3 w-3 shrink-0 text-blue-500" />
                  ) : (
                    <FileText className="h-3 w-3 shrink-0 text-blue-500" />
                  )}
                  <span className="max-w-[140px] truncate">{file.name}</span>
                  {file.truncated && <span className="text-amber-500">（已截断）</span>}
                  <button
                    type="button"
                    aria-label={`移除 ${file.name}`}
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                    className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-red-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white transition-colors focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-950">
            <textarea
              ref={textareaRef}
              rows={2}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void submit()
                }
              }}
              placeholder="问点什么，或上传资料让我整理录入…（Enter 发送，Shift+Enter 换行）"
              className="block max-h-40 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[13px] leading-relaxed text-slate-900 placeholder:text-slate-400 outline-none dark:text-slate-100"
            />
            <div className="flex items-center justify-between px-2 pb-2">
              <div className="flex items-center gap-0.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={UPLOAD_ACCEPT}
                  className="hidden"
                  onChange={(event) => void handleFiles(event.target.files)}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="上传资料（PDF / Word / Excel / 文本 / 图片）"
                  aria-label="上传资料"
                  disabled={parsing || sending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {parsing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                </Button>
                <span className="text-[10px] text-slate-400">
                  {sending ? 'AI 正在回复…' : '上传资料仅解析，不保存原件'}
                </span>
              </div>
              <Button
                variant="primary"
                size="icon-sm"
                title="发送"
                aria-label="发送"
                disabled={sending || parsing || (!text.trim() && files.length === 0)}
                onClick={() => void submit()}
              >
                <Send className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <p className="mt-1.5 text-center text-[10px] text-slate-400">
            AI 生成的写入操作需预览确认后才会生效，并支持撤销
          </p>
        </div>
      </div>

      {/* 桌面端拖拽调整宽度手柄 */}
      {aiOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整 AI 侧边栏宽度"
          onPointerDown={startResize}
          className="absolute top-0 left-0 z-10 hidden h-full w-1 cursor-col-resize transition-colors hover:bg-blue-500/40 lg:block"
        />
      )}

      <OperationLogsModal open={showLogs} onClose={() => setShowLogs(false)} />
      <ConflictDialog
        open={Boolean(pendingApply)}
        title="AI 修改冲突"
        conflicts={pendingApply?.conflicts ?? []}
        busy={conflictBusy}
        onCancel={() => setPendingApply(null)}
        onConfirm={async (resolutions) => {
          if (!pendingApply) return
          setConflictBusy(true)
          try {
            await confirmChangeSet(pendingApply.conversationId, pendingApply.messageId, pendingApply.changeSet, resolutions)
            toast.success('已按你的选择写入系统，可在操作记录中撤销')
            setPendingApply(null)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : '写入失败')
          } finally {
            setConflictBusy(false)
          }
        }}
      />
      <ConflictDialog
        open={Boolean(pendingUndo)}
        title="撤销冲突提醒"
        mode="undo"
        description="AI 写入后，以下字段又被你手工修改过。请选择保留你的修改，或按 AI 操作记录撤销回原值；未冲突的字段会自动还原。"
        conflicts={pendingUndo?.conflicts ?? []}
        busy={conflictBusy}
        onCancel={() => setPendingUndo(null)}
        onConfirm={async (resolutions) => {
          if (!pendingUndo) return
          setConflictBusy(true)
          try {
            await undoLog(pendingUndo.logId, resolutions)
            toast.success('已按你的选择撤销并还原数据')
            setPendingUndo(null)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : '撤销失败')
          } finally {
            setConflictBusy(false)
          }
        }}
      />
    </aside>
  )
}