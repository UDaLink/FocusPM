import { afterEach, describe, expect, it, vi } from 'vitest'
import { DavClient, DavError } from '@/sync/dav'
import { bytesToBase64 } from '@/sync/crypto'

const ANCESTORS_NOT_FOUND =
  '<?xml version="1.0" encoding="UTF-8" standalone="no"?><d:error xmlns:d="DAV:" xmlns:s="http://ns.jianguoyun.com"><s:exception>AncestorsNotFound</s:exception><s:message>Ancestors not found</s:message></d:error>'

function makeClient(): DavClient {
  return new DavClient({
    url: 'https://dav.jianguoyun.com/dav/',
    username: 'demo@example.com',
    appPassword: 'app-password',
  })
}

describe('WebDAV 客户端', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('父目录不存在时（409 AncestorsNotFound）下载文件视为不存在', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(ANCESTORS_NOT_FOUND, { status: 409 })),
    )
    await expect(makeClient().getFile('FocusPM/meta.json')).resolves.toBeNull()
    await expect(makeClient().getFile('FocusPM/data/projects.enc')).resolves.toBeNull()
  })

  it('父目录不存在时（409 AncestorsNotFound）列目录返回空数组', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(ANCESTORS_NOT_FOUND, { status: 409 })),
    )
    await expect(makeClient().listDir('FocusPM/files')).resolves.toEqual([])
  })

  it('其他 409 错误仍会抛出', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<d:error>Conflict</d:error>', { status: 409 })),
    )
    await expect(makeClient().getFile('FocusPM/meta.json')).rejects.toBeInstanceOf(DavError)
  })

  it('正常下载返回字节内容，404 视为不存在', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('{"v":1}', { status: 200 }))
        .mockResolvedValueOnce(new Response('', { status: 404 })),
    )
    const client = makeClient()
    const bytes = await client.getFile('FocusPM/meta.json')
    expect(bytes).not.toBeNull()
    expect(new TextDecoder().decode(bytes!)).toBe('{"v":1}')
    await expect(client.getFile('FocusPM/missing.json')).resolves.toBeNull()
  })

  it('创建目录遇到其他 409 错误时抛出父目录不存在提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 409 })),
    )
    await expect(makeClient().ensureDir('FocusPM/data')).rejects.toThrow('父目录不存在（409）')
  })
})
describe('批量代理（一次往返完成多条 WebDAV 操作）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const LISTING = `<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/dav/FocusPM/data/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/dav/FocusPM/data/projects.enc</d:href>
    <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>123</d:getcontentlength><d:getetag>"abc"</d:getetag></d:prop></d:propstat>
  </d:response>
</d:multistatus>`

  it('批量探测目录时只发出 1 次请求并解析出 ETag', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        calls.push(url)
        if (url === '/api/dav-batch') {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 'probe-0',
                  status: 207,
                  body: bytesToBase64(new TextEncoder().encode(LISTING)),
                },
              ],
            }),
            { status: 200 },
          )
        }
        return new Response('unexpected', { status: 500 })
      }),
    )
    const result = await makeClient().probeDirs(['FocusPM/data'])
    const entries = result.get('FocusPM/data')
    expect(calls).toEqual(['/api/dav-batch'])
    expect(entries).toHaveLength(1)
    expect(entries?.[0]).toMatchObject({ name: 'projects.enc', isDir: false, etag: '"abc"', size: 123 })
  })

  it('批量接口不可用时自动降级为逐条请求', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        calls.push(url)
        if (url === '/api/dav-batch') return new Response('not found', { status: 404 })
        if (url.startsWith('/api/dav?')) return new Response(LISTING, { status: 207 })
        return new Response('', { status: 500 })
      }),
    )
    const client = makeClient()
    const result = await client.probeDirs(['FocusPM/data', 'FocusPM/files'])
    expect(calls[0]).toBe('/api/dav-batch')
    expect(calls.filter((url) => url.startsWith('/api/dav?'))).toHaveLength(2)
    expect(result.get('FocusPM/data')?.[0].name).toBe('projects.enc')
  })

  it('批量上传返回 ETag，失败状态抛出 DavError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        if (url !== '/api/dav-batch') return new Response('', { status: 500 })
        return new Response(
          JSON.stringify({
            results: [
              { id: 'put-0', status: 201, etag: '"v9"' },
              { id: 'put-1', status: 507, error: 'quota' },
            ],
          }),
          { status: 200 },
        )
      }),
    )
    const client = makeClient()
    const single = await client.putFiles([{ path: 'FocusPM/data/projects.enc', data: new Uint8Array([1]) }])
    expect(single.get('FocusPM/data/projects.enc')).toBe('"v9"')

    await expect(
      client.putFiles([
        { path: 'FocusPM/data/a.enc', data: new Uint8Array([1]) },
        { path: 'FocusPM/data/b.enc', data: new Uint8Array([2]) },
      ]),
    ).rejects.toBeInstanceOf(DavError)
  })
})
