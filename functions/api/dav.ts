interface Env {
  ALLOWED_DAV_HOSTS?: string
}

const DEFAULT_DAV_HOSTS = ['dav.jianguoyun.com']
const ALLOWED_METHODS = new Set(['PROPFIND', 'GET', 'PUT', 'DELETE', 'MKCOL', 'HEAD', 'OPTIONS'])

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function resolveAllowedHosts(env: Env): string[] {
  const custom = (env.ALLOWED_DAV_HOSTS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
  return custom.length ? custom : DEFAULT_DAV_HOSTS
}

export const onRequestPost = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = context
  const proxyUrl = new URL(request.url)
  const targetRaw = proxyUrl.searchParams.get('url')
  if (!targetRaw) return json({ error: '缺少 url 参数' }, 400)

  let target: URL
  try {
    target = new URL(targetRaw)
  } catch {
    return json({ error: '目标地址格式不正确' }, 400)
  }
  const host = target.hostname.toLowerCase()
  const isLocal = host === 'localhost' || host === '127.0.0.1'
  if (target.protocol !== 'https:' && !isLocal) {
    return json({ error: 'WebDAV 地址必须使用 https' }, 400)
  }
  const allowed = resolveAllowedHosts(env)
  if (!isLocal && !allowed.includes(host)) {
    return json(
      {
        error: `代理未放行该 WebDAV 域名：${host}。可通过部署环境变量 ALLOWED_DAV_HOSTS 追加允许的域名。`,
      },
      403,
    )
  }

  const method = (request.headers.get('X-Dav-Method') ?? '').toUpperCase()
  if (!ALLOWED_METHODS.has(method)) {
    return json({ error: `不支持的 WebDAV 方法：${method || '(空)'}` }, 405)
  }

  const authorization = request.headers.get('Authorization')
  if (!authorization) return json({ error: '缺少 WebDAV 认证信息' }, 401)

  const headers: Record<string, string> = { Authorization: authorization }
  const depth = request.headers.get('X-Dav-Depth')
  if (depth) headers.Depth = depth
  const contentType = request.headers.get('Content-Type')
  if (contentType) headers['Content-Type'] = contentType

  let upstream: Response
  try {
    const hasBody = method !== 'GET' && method !== 'HEAD'
    const body = hasBody ? await request.arrayBuffer() : undefined
    upstream = await fetch(target.toString(), {
      method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
      redirect: 'follow',
    })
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