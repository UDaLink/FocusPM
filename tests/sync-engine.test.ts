import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { getLocalSettings, saveLocalSettings, tableOf } from '@/db/repo'
import { syncVault, REMOTE_DATA_DIR, REMOTE_FILES_DIR } from '@/sync/engine'
import type { DavEntry } from '@/sync/dav'
import { deriveKey } from '@/sync/crypto'
import type { VaultMeta } from '@/sync/crypto'

/**
 * 内存版 WebDAV：仅实现引擎用到的接口，并记录每种调用的次数，
 * 用来验证「稳态同步只需 1 次往返」这一优化目标。
 */
class MemoryDav {
  readonly dirs = new Set<string>([REMOTE_DATA_DIR, REMOTE_FILES_DIR])
  readonly files = new Map<string, Uint8Array>()
  readonly etags = new Map<string, string>()
  private version = 0

  calls = {
    probeDirs: 0,
    probeDir: 0,
    getFiles: 0,
    getFile: 0,
    putFiles: 0,
    putFile: 0,
    probeAndConditionalPut: 0,
    putFilesConditional: 0,
  }
  /** 是否真正校验 If-Match（模拟 WebDAV 服务端能力） */
  supportsIfMatch = true

  async probeDirs(paths: string[]): Promise<Map<string, DavEntry[] | null>> {
    this.calls.probeDirs++
    const result = new Map<string, DavEntry[] | null>()
    for (const path of paths) result.set(path, this.list(path))
    return result
  }

  async probeDir(path: string): Promise<DavEntry[] | null> {
    this.calls.probeDir++
    return this.list(path)
  }

  async getFiles(paths: string[]): Promise<Map<string, Uint8Array | null>> {
    this.calls.getFiles++
    const result = new Map<string, Uint8Array | null>()
    for (const path of paths) result.set(path, this.files.get(path) ?? null)
    return result
  }

  async getFile(path: string): Promise<Uint8Array | null> {
    this.calls.getFile++
    return this.files.get(path) ?? null
  }

  async putFiles(
    items: Array<{ path: string; data: Uint8Array }>,
  ): Promise<Map<string, string | undefined>> {
    this.calls.putFiles++
    const result = new Map<string, string | undefined>()
    for (const item of items) result.set(item.path, this.write(item.path, item.data))
    return result
  }

  async putFile(path: string, data: Uint8Array | string): Promise<string | undefined> {
    this.calls.putFile++
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    return this.write(path, bytes)
  }

  private putConditional(items: Array<{ path: string; data: Uint8Array; ifMatch: string }>) {
    const result = new Map<string, { status: number; etag?: string }>()
    for (const item of items) {
      if (this.supportsIfMatch && this.etags.get(item.path) !== item.ifMatch) {
        result.set(item.path, { status: 412 })
        continue
      }
      result.set(item.path, { status: 201, etag: this.write(item.path, item.data) })
    }
    return result
  }

  async putFilesConditional(items: Array<{ path: string; data: Uint8Array; ifMatch: string }>) {
    this.calls.putFilesConditional++
    return this.putConditional(items)
  }

  async probeAndConditionalPut(
    probePaths: string[],
    items: Array<{ path: string; data: Uint8Array; ifMatch: string }>,
  ) {
    this.calls.probeAndConditionalPut++
    const probes = new Map<string, DavEntry[] | null>()
    for (const path of probePaths) probes.set(path, this.list(path))
    return { probes, puts: this.putConditional(items) }
  }

  async ensureDir(path: string): Promise<void> {
    this.dirs.add(path)
  }

  async deleteFile(path: string): Promise<void> {
    this.files.delete(path)
    this.etags.delete(path)
  }

  private write(path: string, data: Uint8Array): string {
    this.files.set(path, data)
    this.version++
    const etag = `"v${this.version}"`
    this.etags.set(path, etag)
    return etag
  }

  private list(path: string): DavEntry[] | null {
    if (!this.dirs.has(path)) return null
    const prefix = `${path}/`
    return [...this.files.keys()]
      .filter((file) => file.startsWith(prefix) && !file.slice(prefix.length).includes('/'))
      .map((file) => ({
        name: file.slice(prefix.length),
        isDir: false,
        href: `/${file}`,
        etag: this.etags.get(file),
        size: this.files.get(file)?.byteLength,
      }))
  }
}

const META: VaultMeta = { v: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iterations: 1000, createdAt: 0 }

const ZERO_CALLS = {
  probeDirs: 0,
  probeDir: 0,
  getFiles: 0,
  getFile: 0,
  putFiles: 0,
  putFile: 0,
  probeAndConditionalPut: 0,
  putFilesConditional: 0,
}

async function resetDatabase() {
  for (const table of db.tables) await table.clear()
  await saveLocalSettings({
    lastSyncAt: undefined,
    syncETags: undefined,
    syncVersions: undefined,
    syncIfMatch: undefined,
  })
}

/** 让 MemoryDav 具备完整目录结构（含 FocusPM/meta.json），用于探测 If-Match 能力 */
async function prepareVaultDirs(dav: MemoryDav) {
  dav.dirs.add('FocusPM')
  await dav.putFiles([
    { path: 'FocusPM/meta.json', data: new TextEncoder().encode(JSON.stringify(META)) },
  ])
  dav.calls = { ...ZERO_CALLS }
}

describe('同步引擎（批量往返优化）', () => {
  beforeEach(async () => {
    await resetDatabase()
  })

  it('首次同步只上传非空集合，稳态同步只需 1 次目录探测', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()

    await tableOf('projects').put({
      id: 'p1',
      name: '示例项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      pinned: false,
      lastVisitedAt: 0,
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })
    await tableOf('scopeNodes').put({
      id: 's1',
      projectId: 'p1',
      name: '需求调研',
      description: '',
      parentId: null,
      order: 0,
      priority: 'medium',
      status: 'todo',
      ownerId: null,
      deliverableId: null,
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })

    const first = await syncVault(dav, key, META)
    // 只有 projects / scopeNodes 两个集合有内容需要上传
    expect(first.summary.uploadedRecords).toBe(2)
    expect(dav.files.has(`${REMOTE_DATA_DIR}/projects.enc`)).toBe(true)
    expect(dav.files.has(`${REMOTE_DATA_DIR}/scopeNodes.enc`)).toBe(true)
    expect(dav.files.has(`${REMOTE_DATA_DIR}/risks.enc`)).toBe(false)

    // 记录 ETag + 上次同步时间后，再做一次无改动同步
    await saveLocalSettings({
      lastSyncAt: first.summary.at,
      syncETags: first.etags,
      syncVersions: first.versions,
    })
    dav.calls = { ...ZERO_CALLS }

    const second = await syncVault(dav, key, META)
    expect(second.summary.skippedCollections).toBe(20)
    expect(second.summary.uploadedRecords).toBe(0)
    expect(second.summary.downloadedRecords).toBe(0)
    // 稳态：只有一次批量目录探测，不再逐个集合下载
    expect(dav.calls.probeDirs).toBe(1)
    expect(dav.calls.getFiles).toBe(0)
    expect(dav.calls.putFiles).toBe(0)
    expect(Object.keys(second.etags)).toHaveLength(2)
  })

  it('本地修改后不再下载未变化的远端文件，只上传对应集合（2 次往返）', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()
    await tableOf('projects').put({
      id: 'p1',
      name: '示例项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      pinned: false,
      lastVisitedAt: 0,
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })
    const first = await syncVault(dav, key, META)
    await saveLocalSettings({
      lastSyncAt: first.summary.at,
      syncETags: first.etags,
      syncVersions: first.versions,
    })
    dav.calls = { ...ZERO_CALLS }

    const updatedAt = first.summary.at + 10
    await tableOf('projects').update('p1', { name: '更名后的项目', updatedAt })

    const third = await syncVault(dav, key, META)
    expect(third.summary.uploadedRecords).toBe(1)
    // 远端 projects.enc 的 ETag 未变：跳过下载，直接把本地修改后的集合上传
    expect(dav.calls.probeDirs).toBe(1)
    expect(dav.calls.getFiles).toBe(0)
    expect(dav.calls.putFiles).toBe(1)
    expect(third.summary.skippedCollections).toBe(19)

    // 上传后返回的 ETag 应与云端最新版本一致（用于下次跳过下载）
    expect(third.etags.projects).toBe(dav.etags.get(`${REMOTE_DATA_DIR}/projects.enc`))
    await saveLocalSettings({
      lastSyncAt: third.summary.at,
      syncETags: third.etags,
      syncVersions: third.versions,
    })
    const settings = await getLocalSettings()
    expect(settings.syncETags?.projects).toBe(third.etags.projects)
  })

  it('远端更新会被拉取并覆盖本地旧版本', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()
    await tableOf('risks').put({
      id: 'r1',
      projectId: 'p1',
      description: '本地风险',
      impact: 'medium',
      measure: '',
      status: 'open',
      ownerId: null,
      dueDate: '',
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })
    const first = await syncVault(dav, key, META)
    await saveLocalSettings({
      lastSyncAt: first.summary.at,
      syncETags: first.etags,
      syncVersions: first.versions,
    })

    // 模拟另一台设备把风险改得更晚，并写入远端
    const { encryptJson } = await import('@/sync/crypto')
    const remoteRows = [
      {
        id: 'r1',
        projectId: 'p1',
        description: '远端更新后的风险',
        impact: 'high',
        measure: '',
        status: 'mitigating',
        ownerId: null,
        dueDate: '',
        createdAt: 1,
        updatedAt: first.summary.at + 100,
        deleted: false,
      },
    ]
    const encrypted = await encryptJson(key, remoteRows)
    await dav.putFiles([{ path: `${REMOTE_DATA_DIR}/risks.enc`, data: encrypted }])

    dav.calls = { ...ZERO_CALLS }
    const result = await syncVault(dav, key, META)
    expect(result.summary.downloadedRecords).toBe(1)
    expect(dav.calls.probeDirs).toBe(1)
    expect(dav.calls.getFiles).toBe(1)
    expect(dav.calls.putFiles).toBe(0)
    const local = await tableOf('risks').get('r1')
    expect(local?.description).toBe('远端更新后的风险')

    // 只拉取未上传的集合也要记录远端 ETag 与合并后的本地版本，下一次同步才能稳态跳过
    expect(result.etags.risks).toBe(dav.etags.get(`${REMOTE_DATA_DIR}/risks.enc`))
    await saveLocalSettings({
      lastSyncAt: result.summary.at,
      syncETags: result.etags,
      syncVersions: result.versions,
    })
    dav.calls = { ...ZERO_CALLS }
    const steady = await syncVault(dav, key, META)
    expect(steady.summary.skippedCollections).toBe(20)
    expect(dav.calls.probeDirs).toBe(1)
    expect(dav.calls.getFiles).toBe(0)
    expect(dav.calls.putFiles).toBe(0)
  })

  it('旧版本升级（缺少本地版本记录）时即使远端 ETag 未变也会先下载再合并，不直接覆盖远端', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()
    const { encryptJson } = await import('@/sync/crypto')
    const remoteRows = [
      {
        id: 'p1',
        name: '远端项目',
        description: '',
        status: 'active',
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        createdAt: 1,
        updatedAt: 5,
        deleted: false,
      },
    ]
    await dav.putFiles([
      { path: `${REMOTE_DATA_DIR}/projects.enc`, data: await encryptJson(key, remoteRows) },
    ])
    await saveLocalSettings({
      syncETags: { projects: dav.etags.get(`${REMOTE_DATA_DIR}/projects.enc`) ?? '' },
      syncVersions: undefined,
    })
    await tableOf('projects').put({ ...remoteRows[0], name: '本地旧项目', updatedAt: 2 } as never)

    const result = await syncVault(dav, key, META)
    expect(dav.calls.getFiles).toBe(1)
    expect(result.summary.downloadedRecords).toBe(1)
    expect((await tableOf('projects').get('p1'))?.name).toBe('远端项目')
  })

  it('服务端支持 If-Match 时，仅本机有改动只需 1 次批量往返完成同步', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()
    await prepareVaultDirs(dav)
    await tableOf('projects').put({
      id: 'p1',
      name: '示例项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })
    const first = await syncVault(dav, key, META)
    expect(first.ifMatch).toBe(true)
    await saveLocalSettings({
      lastSyncAt: first.summary.at,
      syncETags: first.etags,
      syncVersions: first.versions,
      syncIfMatch: first.ifMatch,
    })
    dav.calls = { ...ZERO_CALLS }

    const updatedAt = first.summary.at + 10
    await tableOf('projects').update('p1', { name: '快路径更名', updatedAt })
    const fast = await syncVault(dav, key, META)
    expect(fast.summary.uploadedRecords).toBe(1)
    expect(fast.summary.skippedCollections).toBe(19)
    expect(dav.calls.probeAndConditionalPut).toBe(1)
    expect(dav.calls.probeDirs).toBe(0)
    expect(dav.calls.getFiles).toBe(0)
    expect(dav.calls.putFiles).toBe(0)
    expect(fast.etags.projects).toBe(dav.etags.get(`${REMOTE_DATA_DIR}/projects.enc`))

    // 云端内容确实已被更新
    const { decryptJson } = await import('@/sync/crypto')
    const remoteRows = await decryptJson<Array<{ name: string }>>(
      key,
      dav.files.get(`${REMOTE_DATA_DIR}/projects.enc`)!,
    )
    expect(remoteRows[0].name).toBe('快路径更名')

    await saveLocalSettings({
      lastSyncAt: fast.summary.at,
      syncETags: fast.etags,
      syncVersions: fast.versions,
      syncIfMatch: fast.ifMatch,
    })
    dav.calls = { ...ZERO_CALLS }
    const steady = await syncVault(dav, key, META)
    expect(steady.summary.skippedCollections).toBe(20)
    expect(dav.calls.probeDirs).toBe(1)
    expect(dav.calls.probeAndConditionalPut).toBe(0)
  })

  it('If-Match 冲突（远端已被其他设备修改）时回退常规同步合并，并关闭快路径', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()
    await prepareVaultDirs(dav)
    await tableOf('projects').put({
      id: 'p1',
      name: '初始项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })
    const first = await syncVault(dav, key, META)
    await saveLocalSettings({
      lastSyncAt: first.summary.at,
      syncETags: first.etags,
      syncVersions: first.versions,
      syncIfMatch: first.ifMatch,
    })
    dav.calls = { ...ZERO_CALLS }

    // 另一台设备先改了远端，且时间更新
    const { encryptJson } = await import('@/sync/crypto')
    await dav.putFiles([
      {
        path: `${REMOTE_DATA_DIR}/projects.enc`,
        data: await encryptJson(key, [
          {
            id: 'p1',
            name: '远端更新项目',
            description: '',
            status: 'active',
            startDate: '2026-01-01',
            endDate: '2026-06-30',
            createdAt: 1,
            updatedAt: first.summary.at + 100,
            deleted: false,
          },
        ]),
      },
    ])
    dav.calls = { ...ZERO_CALLS }
    await tableOf('projects').update('p1', { name: '本机旧改动', updatedAt: first.summary.at + 10 })

    const result = await syncVault(dav, key, META)
    expect(dav.calls.probeAndConditionalPut).toBe(1)
    expect(dav.calls.probeDirs).toBe(1)
    expect(dav.calls.getFiles).toBe(1)
    expect(result.ifMatch).toBe(false)
    expect((await tableOf('projects').get('p1'))?.name).toBe('远端更新项目')
  })

  it('服务端忽略 If-Match 时能力探测返回 false，不启用快路径', async () => {
    const key = await deriveKey('passphrase', META.salt, META.iterations)
    const dav = new MemoryDav()
    dav.supportsIfMatch = false
    await prepareVaultDirs(dav)
    await tableOf('projects').put({
      id: 'p1',
      name: '示例项目',
      description: '',
      status: 'active',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
      createdAt: 1,
      updatedAt: 1,
      deleted: false,
    })
    const first = await syncVault(dav, key, META)
    expect(first.ifMatch).toBe(false)
  })
})
