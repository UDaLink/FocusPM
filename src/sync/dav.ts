import { base64ToBytes, bytesToBase64 } from './crypto'

export interface DavConfig {
  url: string
  username: string
  appPassword: string
}

export interface DavEntry {
  name: string
  isDir: boolean
  href: string
  /** 服务端返回的 ETag（含引号），用于判断远端是否变化；部分服务不返回则为空 */
  etag?: string
  /** 远端文件大小（字节） */
  size?: number
}

export class DavError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'DavError'
    this.status = status
  }
}

function encodeBasicAuth(username: string, password: string): string {
  const raw = new TextEncoder().encode(`${username}:${password}`)
  return `Basic ${bytesToBase64(raw)}`
}

/** 引擎依赖的最小 WebDAV 能力集（便于测试替换实现） */
export type DavTransport = Pick<
  DavClient,
  | 'probeDirs'
  | 'probeDir'
  | 'getFiles'
  | 'getFile'
  | 'putFiles'
  | 'putFile'
  | 'ensureDir'
  | 'deleteFile'
>

interface BatchOp {
  id: string
  method: string
  url: string
  headers?: Record<string, string>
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

export class DavClient {
  private baseUrl: string
  private auth: string
  /** 批量代理是否可用（老版本部署没有该接口时自动降级为逐条请求） */
  private batchAvailable = true

  constructor(config: DavConfig) {
    this.baseUrl = config.url.trim().endsWith('/') ? config.url.trim() : `${config.url.trim()}/`
    this.auth = encodeBasicAuth(config.username, config.appPassword)
  }

  resolve(path: string): string {
    const clean = path.replace(/^\/+/, '')
    const encoded = clean
      .split('/')
      .filter(Boolean)
      .map((segment) => encodeURIComponent(segment))
      .join('/')
    return `${this.baseUrl}${encoded}`
  }

  private async send(
    method: string,
    targetUrl: string,
    options: { body?: BodyInit; contentType?: string; depth?: string } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: this.auth,
      'X-Dav-Method': method,
    }
    if (options.depth) headers['X-Dav-Depth'] = options.depth
    if (options.contentType) headers['Content-Type'] = options.contentType

    let response: Response
    try {
      response = await fetch(`/api/dav?url=${encodeURIComponent(targetUrl)}`, {
        method: 'POST',
        headers,
        body: options.body,
      })
    } catch (error) {
      throw new DavError(`无法连接同步代理：${error instanceof Error ? error.message : String(error)}`)
    }

    if (response.status === 401) {
      throw new DavError('WebDAV 账号或应用密码错误（401）', 401)
    }
    if (response.status === 403) {
      throw new DavError('WebDAV 拒绝访问（403），请检查应用密码权限', 403)
    }
    return response
  }

  private async errorFrom(response: Response, action: string): Promise<DavError> {
    let detail = ''
    try {
      const text = await response.text()
      if (text) detail = `：${text.slice(0, 160)}`
    } catch {
      // ignore
    }
    return new DavError(`${action}失败（HTTP ${response.status}）${detail}`, response.status)
  }

  /** 测试连接：对根目录发起 PROPFIND */
  async test(): Promise<void> {
    const response = await this.send('PROPFIND', this.resolve(''), { depth: '0' })
    if (response.ok || response.status === 207 || response.status === 404) return
    throw await this.errorFrom(response, '连接测试')
  }

  async ensureDir(path: string): Promise<void> {
    const response = await this.send('MKCOL', this.resolve(path))
    if ([200, 201, 204, 301, 405].includes(response.status)) return
    if (response.status === 409) {
      throw new DavError(`父目录不存在（409）：${path}`, 409)
    }
    throw await this.errorFrom(response, `创建目录 ${path}`)
  }

  /** 部分 WebDAV 服务（如坚果云）在父目录不存在时返回 409 AncestorsNotFound，而非 404 */
  private async isMissingAncestors(response: Response): Promise<boolean> {
    try {
      const text = await response.text()
      return !text || /AncestorsNotFound/i.test(text)
    } catch {
      return true
    }
  }

  async getFile(path: string): Promise<Uint8Array | null> {
    const response = await this.send('GET', this.resolve(path))
    if (response.status === 404) return null
    if (response.status === 409 && (await this.isMissingAncestors(response))) return null
    if (!response.ok) throw await this.errorFrom(response, `下载 ${path}`)
    return new Uint8Array(await response.arrayBuffer())
  }

  async putFile(path: string, data: Uint8Array | string): Promise<string | undefined> {
    const body: BodyInit =
      typeof data === 'string' ? data : (data.slice().buffer as ArrayBuffer)
    const response = await this.send('PUT', this.resolve(path), {
      body,
      contentType: 'application/octet-stream',
    })
    if (!response.ok) throw await this.errorFrom(response, `上传 ${path}`)
    return response.headers.get('ETag') ?? undefined
  }

  async deleteFile(path: string): Promise<void> {
    const response = await this.send('DELETE', this.resolve(path))
    if (response.ok || response.status === 404 || response.status === 204) return
    throw await this.errorFrom(response, `删除 ${path}`)
  }

  /** 列目录；目录不存在时返回 null（用于区分「不存在」与「空目录」，避免多余的创建与下载请求） */
  async probeDir(path: string): Promise<DavEntry[] | null> {
    const response = await this.send('PROPFIND', this.resolve(path), {
      depth: '1',
      contentType: 'application/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getetag/></d:prop></d:propfind>`,
    })
    if (response.status === 404) return null
    if (response.status === 409 && (await this.isMissingAncestors(response))) return null
    if (!response.ok && response.status !== 207) throw await this.errorFrom(response, `列目录 ${path}`)
    return this.parseDirListing(await response.text(), path)
  }

  private parseDirListing(xml: string, path: string): DavEntry[] {
    const parser = new DOMParser()
    const doc = parser.parseFromString(xml, 'application/xml')
    const nodes = Array.from(doc.getElementsByTagNameNS('DAV:', 'response'))
    const selfPath = new URL(this.resolve(path)).pathname.replace(/\/+$/, '')
    const entries: DavEntry[] = []
    for (const node of nodes) {
      const href = node.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent?.trim() ?? ''
      if (!href) continue
      const hrefPath = (() => {
        try {
          return new URL(href, this.baseUrl).pathname.replace(/\/+$/, '')
        } catch {
          return href.replace(/\/+$/, '')
        }
      })()
      if (hrefPath === selfPath) continue
      const isDir = node.getElementsByTagNameNS('DAV:', 'collection').length > 0
      const rawName = hrefPath.split('/').filter(Boolean).pop() ?? ''
      let name = rawName
      try {
        name = decodeURIComponent(rawName)
      } catch {
        // keep raw name
      }
      if (!name) continue
      const etag = node.getElementsByTagNameNS('DAV:', 'getetag')[0]?.textContent?.trim() || undefined
      const sizeText = node.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent?.trim()
      const size = sizeText && /^\d+$/.test(sizeText) ? Number(sizeText) : undefined
      entries.push({ name, isDir, href: hrefPath, etag, size })
    }
    return entries
  }

  private async runBatch(ops: BatchOp[]): Promise<Map<string, BatchResult> | null> {
    if (!this.batchAvailable || ops.length === 0) return null
    let response: Response
    try {
      response = await fetch('/api/dav-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ops }),
      })
    } catch {
      return null
    }
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      this.batchAvailable = false
      return null
    }
    if (!response.ok) {
      // 批量接口异常时降级为逐条请求，保证同步仍能完成
      return null
    }
    let payload: { results?: BatchResult[] }
    try {
      payload = (await response.json()) as { results?: BatchResult[] }
    } catch {
      return null
    }
    const map = new Map<string, BatchResult>()
    for (const result of payload.results ?? []) map.set(result.id, result)
    return map
  }

  /** 并发探测多个目录（一次浏览器往返） */
  async probeDirs(paths: string[]): Promise<Map<string, DavEntry[] | null>> {
    const result = new Map<string, DavEntry[] | null>()
    const opIds = new Map<string, string>()
    const ops: BatchOp[] = paths.map((path, index) => {
      const id = `probe-${index}`
      opIds.set(id, path)
      return {
        id,
        method: 'PROPFIND',
        url: this.resolve(path),
        headers: {
          Authorization: this.auth,
          Depth: '1',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: bytesToBase64(
          new TextEncoder().encode(
            `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getetag/></d:prop></d:propfind>`,
          ),
        ),
      }
    })
    const batch = await this.runBatch(ops)
    if (!batch) {
      const fallback = await Promise.all(paths.map((path) => this.probeDir(path)))
      paths.forEach((path, index) => result.set(path, fallback[index]))
      return result
    }
    for (const [id, path] of opIds) {
      const entry = batch.get(id)
      if (!entry || entry.error) {
        result.set(path, await this.probeDir(path))
        continue
      }
      if (entry.status === 404 || entry.status === 409) {
        result.set(path, null)
      } else if (entry.status === 207 || entry.status === 200) {
        result.set(path, this.parseDirListing(new TextDecoder().decode(base64ToBytes(entry.body ?? '')), path))
      } else if (entry.status === 401) {
        throw new DavError('WebDAV 账号或应用密码错误（401）', 401)
      } else {
        result.set(path, await this.probeDir(path))
      }
    }
    return result
  }

  /** 并发下载多个文件（一次浏览器往返）；不存在返回 null */
  async getFiles(paths: string[]): Promise<Map<string, Uint8Array | null>> {
    const result = new Map<string, Uint8Array | null>()
    const opIds = new Map<string, string>()
    const ops: BatchOp[] = paths.map((path, index) => {
      const id = `get-${index}`
      opIds.set(id, path)
      return { id, method: 'GET', url: this.resolve(path), headers: { Authorization: this.auth } }
    })
    const batch = await this.runBatch(ops)
    if (!batch) {
      const fallback = await Promise.all(paths.map((path) => this.getFile(path)))
      paths.forEach((path, index) => result.set(path, fallback[index]))
      return result
    }
    for (const [id, path] of opIds) {
      const entry = batch.get(id)
      if (!entry || entry.error) {
        result.set(path, await this.getFile(path))
        continue
      }
      if (entry.status === 404 || entry.status === 409) result.set(path, null)
      else if (entry.status === 401) throw new DavError('WebDAV 账号或应用密码错误（401）', 401)
      else if (entry.status === 200) result.set(path, base64ToBytes(entry.body ?? ''))
      else result.set(path, await this.getFile(path))
    }
    return result
  }

  /** 并发上传多个文件（一次浏览器往返），返回 ETag */
  async putFiles(items: Array<{ path: string; data: Uint8Array }>): Promise<Map<string, string | undefined>> {
    const result = new Map<string, string | undefined>()
    const opIds = new Map<string, string>()
    const ops: BatchOp[] = items.map((item, index) => {
      const id = `put-${index}`
      opIds.set(id, item.path)
      return {
        id,
        method: 'PUT',
        url: this.resolve(item.path),
        headers: { Authorization: this.auth, 'Content-Type': 'application/octet-stream' },
        body: bytesToBase64(item.data),
      }
    })
    const batch = await this.runBatch(ops)
    if (!batch) {
      await Promise.all(items.map((item) => this.putFile(item.path, item.data)))
      return result
    }
    for (const [id, path] of opIds) {
      const entry = batch.get(id)
      if (!entry || entry.error) {
        await this.putFile(path, items.find((item) => item.path === path)!.data)
        continue
      }
      if (entry.status === 401) throw new DavError('WebDAV 账号或应用密码错误（401）', 401)
      if (typeof entry.status === 'number' && entry.status >= 400) {
        throw new DavError(`上传 ${path}失败（HTTP ${entry.status}）`, entry.status)
      }
      result.set(path, entry.etag)
    }
    return result
  }

  /** 列目录：目录不存在时返回空数组 */
  async listDir(path: string): Promise<DavEntry[]> {
    return (await this.probeDir(path)) ?? []
  }
}