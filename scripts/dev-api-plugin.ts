import type { Plugin } from 'vite'
import type { IncomingMessage } from 'node:http'

type PagesHandler = (context: {
  request: Request
  env: Record<string, string | undefined>
}) => Response | Promise<Response>

function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return Promise.resolve(undefined)
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(chunks.length ? Buffer.concat(chunks) : undefined))
    req.on('error', reject)
  })
}

/**
 * 在 Vite 开发服务器中挂载与 Cloudflare Pages Functions 相同的 /api 处理函数，
 * 使本地 `pnpm dev` 也能完整使用 AI 代理与 WebDAV 代理。
 */
export function devApiPlugin(): Plugin {
  return {
    name: 'focuspm-dev-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || ''
        const pathname = rawUrl.split('?')[0]
        if (!pathname.startsWith('/api/')) return next()

        try {
          type PagesModule = {
            onRequestGet?: PagesHandler
            onRequestPost?: PagesHandler
            onRequestOptions?: PagesHandler
          }
          let mod: PagesModule | undefined
          if (pathname === '/api/ai/chat') {
            mod = (await import('../functions/api/ai/chat.ts')) as PagesModule
          } else if (pathname === '/api/dav') {
            mod = (await import('../functions/api/dav.ts')) as PagesModule
          } else if (pathname === '/api/dav-batch') {
            mod = (await import('../functions/api/dav-batch.ts')) as PagesModule
          }
          const method = (req.method || 'GET').toUpperCase()
          const handler =
            method === 'OPTIONS' ? mod?.onRequestOptions : method === 'GET' ? mod?.onRequestGet : mod?.onRequestPost
          if (!handler) return next()

          const body = await readBody(req)
          const headers = new Headers()
          for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue
            headers.set(key, Array.isArray(value) ? value.join(', ') : value)
          }
          const request = new Request(`http://localhost${rawUrl}`, {
            method: req.method || 'GET',
            headers,
            body: body && body.length ? new Uint8Array(body) : undefined,
          })
          const response = await handler({ request, env: process.env })

          res.statusCode = response.status
          response.headers.forEach((value, key) => {
            const lower = key.toLowerCase()
            if (lower === 'content-encoding' || lower === 'transfer-encoding') return
            res.setHeader(key, value)
          })
          if (!response.body) {
            res.end()
            return
          }
          const reader = response.body.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (value) res.write(value)
          }
          res.end()
        } catch (error) {
          if (!res.headersSent) res.statusCode = 500
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
        }
      })
    },
  }
}