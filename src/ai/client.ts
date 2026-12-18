import type { AIConfig, ChangeSet } from '@/types/models'
import type { AIContextInfo } from './prompt'
import { AI_TOOL_DEFINITIONS, ChangeSetBuilder, executeTool } from './tools'

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | ContentPart[] | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
  name?: string
}

export interface StreamResult {
  content: string
  toolCalls: ToolCall[]
  finishReason: string | null
}

interface StreamDelta {
  content?: string | null
  tool_calls?: Array<{
    index?: number
    id?: string
    type?: string
    function?: { name?: string; arguments?: string }
  }>
}

export async function streamChatCompletion(
  config: AIConfig,
  payload: { messages: OpenAIMessage[]; tools?: unknown[] },
  onDelta?: (text: string) => void,
): Promise<StreamResult> {
  if (!config.baseUrl.trim() || !config.apiKey.trim() || !config.chatModel.trim()) {
    throw new Error('请先在「系统管理 → AI 模型」中完成配置（Base URL、API Key、对话模型）')
  }

  let response: Response
  try {
    response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: config.baseUrl.trim(),
        apiKey: config.apiKey.trim(),
        model: config.chatModel.trim(),
        messages: payload.messages,
        tools: payload.tools,
        stream: true,
      }),
    })
  } catch (error) {
    throw new Error(`请求 AI 代理失败：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    })
  }

  if (!response.ok) {
    let message = `模型请求失败（HTTP ${response.status}）`
    try {
      const data = (await response.json()) as { error?: string }
      if (data?.error) message = data.error
    } catch {
      // ignore parse error
    }
    throw new Error(message)
  }
  if (!response.body) throw new Error('模型服务未返回内容')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let finishReason: string | null = null
  const toolCalls: ToolCall[] = []
  let done = false

  const applyDelta = (delta: StreamDelta | undefined) => {
    if (!delta) return
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content
      onDelta?.(delta.content)
    }
    if (Array.isArray(delta.tool_calls)) {
      delta.tool_calls.forEach((part, position) => {
        const index = typeof part.index === 'number' ? part.index : position
        if (!toolCalls[index]) {
          toolCalls[index] = {
            id: '',
            type: 'function',
            function: { name: '', arguments: '' },
          }
        }
        const target = toolCalls[index]
        if (part.id) target.id = part.id
        const partName = part.function?.name
        if (partName && target.function.name !== partName) {
          target.function.name = target.function.name
            ? target.function.name.endsWith(partName)
              ? target.function.name
              : target.function.name + partName
            : partName
        }
        if (part.function?.arguments) target.function.arguments += part.function.arguments
      })
    }
  }

  const processEvent = (rawEvent: string) => {
    const lines = rawEvent.split(/\r?\n/)
    const dataLines: string[] = []
    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed.startsWith('data:')) dataLines.push(trimmed.slice(5).trim())
    }
    if (dataLines.length === 0) return
    const data = dataLines.join('\n')
    if (data === '[DONE]') {
      done = true
      return
    }
    try {
      const parsed = JSON.parse(data) as {
        choices?: Array<{
          delta?: StreamDelta
          message?: StreamDelta
          finish_reason?: string | null
        }>
        error?: { message?: string }
      }
      if (parsed.error?.message) throw new Error(parsed.error.message)
      const choice = parsed.choices?.[0]
      if (!choice) return
      if (choice.finish_reason) finishReason = choice.finish_reason
      applyDelta(choice.delta ?? choice.message)
    } catch (error) {
      if (error instanceof SyntaxError) return
      throw error
    }
  }

  while (!done) {
    const { value, done: streamDone } = await reader.read()
    if (streamDone) break
    buffer += decoder.decode(value, { stream: true })
    let separatorIndex = buffer.search(/\r?\n\r?\n/)
    while (separatorIndex >= 0) {
      const rawEvent = buffer.slice(0, separatorIndex)
      const match = buffer.slice(separatorIndex).match(/^\r?\n\r?\n/)
      buffer = buffer.slice(separatorIndex + (match ? match[0].length : 2))
      processEvent(rawEvent)
      separatorIndex = buffer.search(/\r?\n\r?\n/)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) processEvent(buffer)

  return {
    content,
    toolCalls: toolCalls.filter((call): call is ToolCall => Boolean(call && call.function.name)),
    finishReason,
  }
}

export interface RunAgentOptions {
  config: AIConfig
  systemPrompt: string
  history: OpenAIMessage[]
  context: AIContextInfo
  onDelta: (text: string) => void
  onToolStatus?: (status: string) => void
  maxSteps?: number
}

export interface RunAgentResult {
  content: string
  changeSet: ChangeSet | null
}

/** 带工具调用循环的对话：读工具直接执行，写工具汇入待确认变更集 */
export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const maxSteps = options.maxSteps ?? 8
  const messages: OpenAIMessage[] = [
    { role: 'system', content: options.systemPrompt },
    ...options.history,
  ]
  const builder = new ChangeSetBuilder()
  let visible = ''

  const appendVisible = (text: string) => {
    if (!text) return
    visible += text
    options.onDelta(text)
  }

  for (let step = 0; step < maxSteps; step++) {
    if (step > 0 && visible.trim() && !visible.endsWith('\n')) {
      appendVisible('\n\n')
    }
    options.onToolStatus?.(step === 0 ? '正在思考…' : '继续处理…')
    const result = await streamChatCompletion(
      options.config,
      { messages, tools: AI_TOOL_DEFINITIONS },
      (delta) => appendVisible(delta),
    )

    if (result.toolCalls.length === 0) break

    messages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    })

    for (const call of result.toolCalls) {
      options.onToolStatus?.(`调用工具：${call.function.name}`)
      let output: string
      try {
        output = await executeTool(
          call.function.name,
          call.function.arguments,
          builder,
          options.context,
        )
      } catch (error) {
        output = JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: output })
    }
  }

  const firstLine =
    visible
      .split('\n')
      .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
      .find(Boolean) ?? 'AI 生成的变更'
  const changeSet = builder.build(firstLine.slice(0, 80))
  return { content: visible.trim(), changeSet }
}