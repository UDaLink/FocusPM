import { create } from 'zustand'
import { db } from '@/db/db'
import { createRecord, deleteRecord, getLocalSettings, updateRecord } from '@/db/repo'
import {
  applyChangeSet,
  undoOperationLog,
  type ConflictResolutionMap,
} from '@/ai/changeset'
import { runAgent, type OpenAIMessage } from '@/ai/client'
import { buildSystemPrompt, type AIContextInfo } from '@/ai/prompt'
import type { ParsedFile } from '@/ai/parsers'
import type { AIConversation, ChangeSet, ChatMessage } from '@/types/models'
import { todayISO, uid } from '@/lib/utils'

const MAX_HISTORY_MESSAGES = 20

interface AiState {
  activeConversationId: string | null
  sending: boolean
  streamingConversationId: string | null
  streamingText: string
  toolStatus: string | null
  setActiveConversation: (id: string | null) => void
  newConversation: () => Promise<string>
  deleteConversation: (id: string) => Promise<void>
  renameConversation: (id: string, title: string) => Promise<void>
  send: (text: string, files?: ParsedFile[]) => Promise<void>
  confirmChangeSet: (
    conversationId: string,
    messageId: string,
    changeSet: ChangeSet,
    resolutions?: ConflictResolutionMap,
  ) => Promise<void>
  discardChangeSet: (conversationId: string, messageId: string) => Promise<void>
  undoLog: (logId: string, resolutions?: ConflictResolutionMap) => Promise<void>
}

function currentRouteContext(): { currentProjectId: string | null; currentPage: string } {
  if (typeof window === 'undefined') return { currentProjectId: null, currentPage: '' }
  const pathname = window.location.pathname
  const projectMatch = pathname.match(/^\/projects\/([^/]+)/)
  return {
    currentProjectId: projectMatch ? decodeURIComponent(projectMatch[1]) : null,
    currentPage: pathname,
  }
}

async function buildContext(): Promise<AIContextInfo> {
  const [projectsRaw, tableFieldsRaw] = await Promise.all([
    db.projects.toArray(),
    db.tableFields.toArray(),
  ])
  const projects = projectsRaw.filter((p) => !p.deleted)
  const tableFields = tableFieldsRaw.filter((field) => !field.deleted)
  const route = currentRouteContext()
  return {
    today: todayISO(),
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      startDate: p.startDate,
      endDate: p.endDate,
    })),
    currentProjectId: route.currentProjectId,
    currentPage: route.currentPage,
    tableFields,
  }
}

function buildHistory(messages: ChatMessage[]): OpenAIMessage[] {
  const recent = messages.slice(-MAX_HISTORY_MESSAGES)
  const history: OpenAIMessage[] = []
  for (const message of recent) {
    if (message.role === 'user') {
      history.push({ role: 'user', content: message.content || '（已上传资料）' })
    } else {
      if (message.error) continue
      history.push({ role: 'assistant', content: message.content || '（已生成变更预览）' })
    }
  }
  return history
}

function buildUserContent(
  text: string,
  files: ParsedFile[] | undefined,
): { historyText: string; apiContent: string | Array<Record<string, unknown>> } {
  const textFiles = (files ?? []).filter((file) => file.kind !== 'image' && file.text)
  const images = (files ?? []).filter((file) => file.kind === 'image' && file.imageDataUrl)

  let fileBlock = ''
  for (const file of textFiles) {
    fileBlock += `\n\n--- 上传文件：${file.name} ---\n${file.text}`
  }
  const instruction =
    text.trim() ||
    (files?.length
      ? '请分析以上资料，提取适合录入系统的结构化信息，调用工具加入待确认变更集，并给出简要总结。'
      : '')
  const fullText = `${instruction}${fileBlock}`
  const historyText = textFiles.length
    ? `${instruction}\n（附文件：${(files ?? []).map((file) => file.name).join('、')}）`
    : instruction

  if (images.length > 0) {
    return {
      historyText: historyText || '（上传了图片）',
      apiContent: [
        { type: 'text', text: fullText || '请识别图片内容，提取适合录入系统的结构化信息。' },
        ...images.map((image) => ({
          type: 'image_url',
          image_url: { url: image.imageDataUrl as string },
        })),
      ],
    }
  }
  return { historyText, apiContent: fullText }
}

export const useAiStore = create<AiState>((set, get) => ({
  activeConversationId: null,
  sending: false,
  streamingConversationId: null,
  streamingText: '',
  toolStatus: null,

  setActiveConversation: (id) => set({ activeConversationId: id }),

  newConversation: async () => {
    const record = await createRecord('aiConversations', { title: '新对话', messages: [] })
    set({ activeConversationId: record.id })
    return record.id
  },

  deleteConversation: async (id) => {
    await deleteRecord('aiConversations', id)
    if (get().activeConversationId === id) set({ activeConversationId: null })
  },

  renameConversation: async (id, title) => {
    const trimmed = title.trim()
    if (!trimmed) return
    await updateRecord('aiConversations', id, { title: trimmed })
  },

  send: async (text, files) => {
    if (get().sending) return
    const settings = await getLocalSettings()
    const config = settings.ai
    if (!config.baseUrl.trim() || !config.apiKey.trim() || !config.chatModel.trim()) {
      throw new Error('请先在「系统管理 → AI 模型」中配置 Base URL、API Key 与对话模型')
    }
    const hasContent = text.trim() || (files && files.length > 0)
    if (!hasContent) return
    const hasImage = Boolean(files?.some((file) => file.kind === 'image'))
    if (hasImage && !config.visionModel.trim()) {
      throw new Error(
        '当前未配置视觉模型，无法识别图片：请先在「系统管理 → AI 模型」填写视觉模型名称（如 doubao-1.5-vision-pro、qwen-vl-max、gpt-4o 等）',
      )
    }
    const runConfig = hasImage ? { ...config, chatModel: config.visionModel.trim() } : config

    let conversationId = get().activeConversationId
    let conversation: AIConversation | undefined
    if (conversationId) conversation = await db.aiConversations.get(conversationId)
    if (!conversation || conversation.deleted) {
      conversationId = await get().newConversation()
      conversation = await db.aiConversations.get(conversationId)
    }
    if (!conversation || !conversationId) return

    const { historyText, apiContent } = buildUserContent(text, files)
    const userMessage: ChatMessage = {
      id: uid(),
      role: 'user',
      content: historyText,
      createdAt: Date.now(),
      attachments: files?.map((file) => ({ name: file.name, kind: file.kind })),
    }

    const messagesWithUser = [...conversation.messages, userMessage]
    const title =
      conversation.title === '新对话' && conversation.messages.length === 0
        ? (text.trim() || files?.[0]?.name || '资料解析').slice(0, 24)
        : conversation.title
    await updateRecord('aiConversations', conversationId, {
      title,
      messages: messagesWithUser,
    })

    const history = buildHistory(conversation.messages)
    history.push({ role: 'user', content: apiContent as OpenAIMessage['content'] })

    set({
      sending: true,
      streamingConversationId: conversationId,
      streamingText: '',
      toolStatus: '正在思考…',
    })

    try {
      const context = await buildContext()
      const result = await runAgent({
        config: runConfig,
        systemPrompt: buildSystemPrompt(context),
        history,
        context,
        onDelta: (delta) => {
          if (get().streamingConversationId === conversationId) {
            set({ streamingText: get().streamingText + delta })
          }
        },
        onToolStatus: (status) => set({ toolStatus: status }),
      })

      const latest = await db.aiConversations.get(conversationId)
      const assistantMessage: ChatMessage = {
        id: uid(),
        role: 'assistant',
        content: result.content || (result.changeSet ? '已整理为以下变更，请确认后写入系统。' : '（模型未返回文本内容）'),
        createdAt: Date.now(),
        changeSet: result.changeSet ?? undefined,
      }
      if (latest) {
        await updateRecord('aiConversations', conversationId, {
          messages: [...latest.messages, assistantMessage],
        })
      }
    } catch (error) {
      const latest = await db.aiConversations.get(conversationId)
      const errorMessage: ChatMessage = {
        id: uid(),
        role: 'assistant',
        content: '',
        createdAt: Date.now(),
        error: error instanceof Error ? error.message : String(error),
      }
      if (latest) {
        await updateRecord('aiConversations', conversationId, {
          messages: [...latest.messages, errorMessage],
        })
      }
    } finally {
      set({ sending: false, streamingConversationId: null, streamingText: '', toolStatus: null })
    }
  },

  confirmChangeSet: async (conversationId, messageId, changeSet, resolutions) => {
    const log = await applyChangeSet(changeSet, resolutions)
    const conversation = await db.aiConversations.get(conversationId)
    if (!conversation) return
    const messages = conversation.messages.map((message) => {
      if (message.id !== messageId || !message.changeSet) return message
      return {
        ...message,
        changeSet: { ...message.changeSet, status: 'applied' as const, logId: log.id },
      }
    })
    await updateRecord('aiConversations', conversationId, { messages })
  },

  discardChangeSet: async (conversationId, messageId) => {
    const conversation = await db.aiConversations.get(conversationId)
    if (!conversation) return
    const messages = conversation.messages.map((message) => {
      if (message.id !== messageId || !message.changeSet) return message
      return {
        ...message,
        changeSet: { ...message.changeSet, status: 'discarded' as const },
      }
    })
    await updateRecord('aiConversations', conversationId, { messages })
  },

  undoLog: async (logId, resolutions) => {
    await undoOperationLog(logId, resolutions)
    const conversations = (await db.aiConversations.toArray()).filter((c) => !c.deleted)
    for (const conversation of conversations) {
      let changed = false
      const messages = conversation.messages.map((message) => {
        if (message.changeSet?.logId === logId && message.changeSet.status === 'applied') {
          changed = true
          return {
            ...message,
            changeSet: { ...message.changeSet, status: 'undone' as const },
          }
        }
        return message
      })
      if (changed) await updateRecord('aiConversations', conversation.id, { messages })
    }
  },
}))