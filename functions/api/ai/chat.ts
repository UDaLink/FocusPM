interface Env {
  ALLOWED_AI_HOSTS?: string
  ALLOWED_DAV_HOSTS?: string
}

const DEFAULT_AI_HOSTS = [
  'api.deepseek.com',
  'ark.cn-beijing.volces.com',
  'dashscope.aliyuncs.com',
  'api.moonshot.cn',
  'api.openai.com',
  'openrouter.ai',
]

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function resolveAllowedHosts(env: Env): string[] {
  const custom = (env.ALLOWED_AI_HOSTS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
  return custom.length ? custom : DEFAULT_AI_HOSTS
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = context
  let body: {
    baseUrl?: string
    apiKey?: string
    model?: string
    messages?: unknown[]
    tools?: unknown[]
    stream?: boolean
    maxTokens?: number
  }
  try {
    body = await request.json()
  } catch {
    return json({ error: '请求体不是合法的 JSON' }, 400)
  }

  const { baseUrl, apiKey, model, messages, tools, stream = true, maxTokens } = body ?? {}
  if (!baseUrl || !apiKey || !model) {
    return json({ error: '缺少 AI 配置：Base URL、API Key 与模型名均为必填' }, 400)
  }

  let target: URL
  try {
    target = new URL(baseUrl)
  } catch {
    return json({ error: 'Base URL 格式不正确' }, 400)
  }
  const host = target.hostname.toLowerCase()
  const isLocal = host === 'localhost' || host === '127.0.0.1'
  if (target.protocol !== 'https:' && !isLocal) {
    return json({ error: 'Base URL 必须使用 https' }, 400)
  }
  const allowed = resolveAllowedHosts(env)
  if (!isLocal && !allowed.includes(host)) {
    return json(
      {
        error: `代理未放行该模型域名：${host}。可通过部署环境变量 ALLOWED_AI_HOSTS 追加允许的域名。`,
      },
      403,
    )
  }

  const endpoint = `${target.toString().replace(/\/+$/, '')}/chat/completions`
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream,
  }
  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools
    payload.tool_choice = 'auto'
  }
  if (typeof maxTokens === 'number' && maxTokens > 0) payload.max_tokens = maxTokens

  let upstream: Response
  try {
    upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: stream ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify(payload),
    })
  } catch (error) {
    return json(
      { error: `无法连接模型服务：${error instanceof Error ? error.message : String(error)}` },
      502,
    )
  }

  if (!upstream.ok) {
    const text = await upstream.text().catch(() => '')
    let detail = text
    try {
      const parsed = JSON.parse(text)
      detail = parsed?.error?.message ?? parsed?.message ?? text
    } catch {
      // keep raw text
    }
    return json(
      { error: `模型服务返回错误（${upstream.status}）：${String(detail).slice(0, 400)}` },
      upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
    )
  }

  if (!stream) {
    return new Response(await upstream.text(), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}