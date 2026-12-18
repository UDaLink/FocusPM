import { ALLOWED_METHODS, checkTarget, forwardDav, json, preflight, withCors } from './dav'

interface Env {
  ALLOWED_DAV_HOSTS?: string
}

interface BatchOp {
  id?: string
  method?: string
  url?: string
  headers?: Record<string, string>
  /** 请求体（base64），仅 PUT 使用 */
  body?: string
}

interface BatchResult {
  id: string
  status?: number
  etag?: string
  contentType?: string
  body?: string
  error?: string
}

const MAX_OPS = 32
const MAX_BODY_BYTES = 8 * 1024 * 1024
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
const CONCURRENCY = 8
const FORWARDED_HEADERS = new Set(['depth', 'content-type', 'if-match'])

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * 批量 WebDAV 转发：浏览器一次请求携带多条操作，函数内并发执行。
 * 目的：把「N 次跨网往返」压缩成 1 次浏览器往返，显著缩短云同步耗时。
 */
const handlePost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = context

  let payload: { ops?: BatchOp[] }
  try {
    payload = (await request.json()) as { ops?: BatchOp[] }
  } catch {
    return json({ error: '请求体必须是 JSON' }, 400)
  }
  const ops = Array.isArray(payload.ops) ? payload.ops : []
  if (ops.length === 0) return json({ error: '缺少 ops' }, 400)
  if (ops.length > MAX_OPS) return json({ error: `单次最多 ${MAX_OPS} 条操作` }, 413)

  const prepared: Array<{ id: string; target: URL; method: string; headers: Headers; body?: Uint8Array }> = []
  let totalBody = 0
  for (const [index, op] of ops.entries()) {
    const id = String(op.id ?? index)
    const method = (op.method ?? '').toUpperCase()
    if (!ALLOWED_METHODS.has(method)) {
      return json({ error: `不支持的 WebDAV 方法：${method || '(空)'}` }, 405)
    }
    if (!op.url) return json({ error: '缺少 url' }, 400)
    const checked = checkTarget(op.url, env)
    if (!checked.ok) return checked.response
    const target = checked.target

    const authorization = op.headers?.Authorization ?? op.headers?.authorization
    if (!authorization) return json({ error: '缺少 WebDAV 认证信息' }, 401)

    const headers = new Headers({ Authorization: authorization })
    for (const [key, value] of Object.entries(op.headers ?? {})) {
      if (FORWARDED_HEADERS.has(key.toLowerCase())) headers.set(key, value)
    }
    let body: Uint8Array | undefined
    if (op.body) {
      body = base64ToBytes(op.body)
      totalBody += body.byteLength
      if (totalBody > MAX_BODY_BYTES) return json({ error: '批量请求体过大' }, 413)
    }
    prepared.push({ id, target, method, headers, body })
  }

  const results = new Array<BatchResult>(prepared.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(CONCURRENCY, prepared.length) }, async () => {
    for (;;) {
      const index = cursor++
      if (index >= prepared.length) return
      const op = prepared[index]
      try {
        const upstream = await forwardDav(op.target, op.method, op.headers, op.body)
        const result: BatchResult = {
          id: op.id,
          status: upstream.status,
          etag: upstream.headers.get('ETag') ?? undefined,
          contentType: upstream.headers.get('Content-Type') ?? undefined,
        }
        if (op.method !== 'HEAD' && upstream.status !== 204) {
          const buffer = await upstream.arrayBuffer()
          if (buffer.byteLength <= MAX_RESPONSE_BYTES) {
            result.body = bytesToBase64(new Uint8Array(buffer))
          } else {
            result.error = '响应内容过大，请改用单条请求'
          }
        }
        results[index] = result
      } catch (error) {
        results[index] = {
          id: op.id,
          error: `无法连接 WebDAV 服务：${error instanceof Error ? error.message : String(error)}`,
        }
      }
    }
  })
  await Promise.all(workers)

  return json({ results })
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> =>
  withCors(await handlePost(context), context.request)

export const onRequestGet = async (context: { request: Request }): Promise<Response> =>
  withCors(json({ error: '请使用 POST 调用批量 WebDAV 代理' }, 405), context.request)

export const onRequestOptions = async (context: { request: Request }): Promise<Response> =>
  preflight(context.request)