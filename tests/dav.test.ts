import { afterEach, describe, expect, it, vi } from 'vitest'
import { DavClient, DavError } from '@/sync/dav'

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