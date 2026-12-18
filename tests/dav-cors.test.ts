import { describe, expect, it } from 'vitest'
import { corsHeaders, preflight, withCors } from '@functions/api/dav'
import { onRequestOptions as batchOptions } from '@functions/api/dav-batch'

function request(headers: Record<string, string>): Request {
  return new Request('http://127.0.0.1:8788/api/dav-batch', { headers })
}

describe('本机服务加速（CORS + Private Network Access）', () => {
  it('放行 focuspm.pages.dev 及其预览域名，并回应 Private Network 预检', () => {
    const headers = corsHeaders(
      request({
        Origin: 'https://focuspm.pages.dev',
        'Access-Control-Request-Private-Network': 'true',
      }),
    )
    expect(headers['Access-Control-Allow-Origin']).toBe('https://focuspm.pages.dev')
    expect(headers['Access-Control-Allow-Private-Network']).toBe('true')
    expect(headers['Access-Control-Allow-Headers']).toContain('X-Dav-Method')

    const preview = corsHeaders(request({ Origin: 'https://9639b26a.focuspm.pages.dev' }))
    expect(preview['Access-Control-Allow-Origin']).toBe('https://9639b26a.focuspm.pages.dev')
  })

  it('不放行其他来源（避免本机代理被任意网页调用）', () => {
    expect(corsHeaders(request({ Origin: 'https://evil.example.com' }))).toEqual({})
    expect(corsHeaders(request({ Origin: 'https://focuspm.pages.dev.evil.com' }))).toEqual({})
    expect(corsHeaders(request({}))).toEqual({})
  })

  it('预检返回 204，普通响应保留原状态码并补上 CORS 头', async () => {
    const req = request({ Origin: 'https://focuspm.pages.dev' })
    const res = await batchOptions({ request: req })
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://focuspm.pages.dev')

    const wrapped = withCors(new Response('{"error":"x"}', { status: 405 }), req)
    expect(wrapped.status).toBe(405)
    expect(wrapped.headers.get('Access-Control-Allow-Origin')).toBe('https://focuspm.pages.dev')
    const untrusted = withCors(new Response('ok', { status: 200 }), request({ Origin: 'https://evil.example.com' }))
    expect(untrusted.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(preflight(request({ Origin: 'https://focuspm.pages.dev' })).status).toBe(204)
  })
})
