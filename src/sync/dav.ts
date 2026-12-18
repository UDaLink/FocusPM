import { bytesToBase64 } from './crypto'

export interface DavConfig {
  url: string
  username: string
  appPassword: string
}

export interface DavEntry {
  name: string
  isDir: boolean
  href: string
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

export class DavClient {
  private baseUrl: string
  private auth: string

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

  async putFile(path: string, data: Uint8Array | string): Promise<void> {
    const body: BodyInit =
      typeof data === 'string' ? data : (data.slice().buffer as ArrayBuffer)
    const response = await this.send('PUT', this.resolve(path), {
      body,
      contentType: 'application/octet-stream',
    })
    if (!response.ok) throw await this.errorFrom(response, `上传 ${path}`)
  }

  async deleteFile(path: string): Promise<void> {
    const response = await this.send('DELETE', this.resolve(path))
    if (response.ok || response.status === 404 || response.status === 204) return
    throw await this.errorFrom(response, `删除 ${path}`)
  }

  async listDir(path: string): Promise<DavEntry[]> {
    const response = await this.send('PROPFIND', this.resolve(path), {
      depth: '1',
      contentType: 'application/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>`,
    })
    if (response.status === 404) return []
    if (response.status === 409 && (await this.isMissingAncestors(response))) return []
    if (!response.ok && response.status !== 207) throw await this.errorFrom(response, `列目录 ${path}`)
    const xml = await response.text()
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
      entries.push({ name, isDir, href: hrefPath })
    }
    return entries
  }
}