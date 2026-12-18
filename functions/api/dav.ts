interface Env {
  ALLOWED_DAV_HOSTS?: string
}

const DEFAULT_DAV_HOSTS = ['dav.jianguoyun.com']
export const ALLOWED_METHODS = new Set(['PROPFIND', 'GET', 'PUT', 'DELETE', 'MKCOL', 'HEAD', 'OPTIONS'])

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

export function resolveAllowedHosts(env: Env): string[] {
  const custom = (env.ALLOWED_DAV_HOSTS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
  return custom.length ? custom : DEFAULT_DAV_HOSTS
}

export type TargetCheck = { ok: true; target: URL } | { ok: false; response: Response }

/** 校验目标地址：必须 https（本机地址除外），且域名在白名单内 */
export function checkTarget(raw: string, env: Env): TargetCheck {
  let target: URL
  try {
    target = new URL(raw)
  } catch {
    return { ok: false, response: json({ error: '目标地址格式不正确' }, 400) }
  }
  const host = target.hostname.toLowerCase()
  const isLocal = host === 'localhost' || host === '127.0.0.1'
  if (target.protocol !== 'https:' && !isLocal) {
    return { ok: false, response: json({ error: 'WebDAV 地址必须使用 https' }, 400) }
  }
  const allowed = resolveAllowedHosts(env)
  if (!isLocal && !allowed.includes(host)) {
    return {
      ok: false,
      response: json(
        {
          error: `代理未放行该 WebDAV 域名：${host}。可通过部署环境变量 ALLOWED_DAV_HOSTS 追加允许的域名。`,
        },
        403,
      ),
    }
  }
  return { ok: true, target }
}

/** 单次 WebDAV 转发（批量与单请求共用） */
export async function forwardDav(
  target: URL,
  method: string,
  headers: Headers,
  body?: ArrayBuffer | Uint8Array,
): Promise<Response> {
  return fetch(target.toString(), {
    method,
    headers,
    body: body && body.byteLength > 0 ? (body as BodyInit) : undefined,
    redirect: 'follow',
  })
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = context
  const proxyUrl = new URL(request.url)
  const targetRaw = proxyUrl.searchParams.get('url')
  if (!targetRaw) return json({ error: '缺少 url 参数' }, 400)

  const checked = checkTarget(targetRaw, env)
  if (!checked.ok) return checked.response
  const target = checked.target

  const method = (request.headers.get('X-Dav-Method') ?? '').toUpperCase()
  if (!ALLOWED_METHODS.has(method)) {
    return json({ error: `不支持的 WebDAV 方法：${method || '(空)'}` }, 405)
  }

  const authorization = request.headers.get('Authorization')
  if (!authorization) return json({ error: '缺少 WebDAV 认证信息' }, 401)

  const headers = new Headers({ Authorization: authorization })
  const depth = request.headers.get('X-Dav-Depth')
  if (depth) headers.set('Depth', depth)
  const contentType = request.headers.get('Content-Type')
  if (contentType) headers.set('Content-Type', contentType)
  const ifMatch = request.headers.get('If-Match')
  if (ifMatch) headers.set('If-Match', ifMatch)

  let upstream: Response
  try {
    const hasBody = method !== 'GET' && method !== 'HEAD'
    const body = hasBody ? await request.arrayBuffer() : undefined
    upstream = await forwardDav(target, method, headers, body)
  } catch (error) {
    return json(
      { error: `无法连接 WebDAV 服务：${error instanceof Error ? error.message : String(error)}` },
      502,
    )
  }

  const responseHeaders = new Headers()
  const upstreamContentType = upstream.headers.get('Content-Type')
  if (upstreamContentType) responseHeaders.set('Content-Type', upstreamContentType)
  const etag = upstream.headers.get('ETag')
  if (etag) responseHeaders.set('ETag', etag)

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  })
}

export const onRequestGet = async (): Promise<Response> =>
  json({ error: '请使用 POST 并携带 X-Dav-Method 请求头调用 WebDAV 代理' }, 405)