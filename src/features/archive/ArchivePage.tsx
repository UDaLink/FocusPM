import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Download,
  ExternalLink,
  File as FileIcon,
  FileText,
  Link2,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  SearchInput,
  Select,
  Textarea,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { useLiveRecords, useProjects } from '@/db/hooks'
import { db } from '@/db/db'
import { createRecord, emitDataChanged, updateRecord } from '@/db/repo'
import { formatBytes, fmtDate, todayISO } from '@/lib/utils'
import type { ArchiveItem } from '@/types/models'

const MAX_UPLOAD_SIZE = 50 * 1024 * 1024

interface ArchiveRow {
  key: string
  source: 'archive' | 'resource'
  id: string
  name: string
  docType: 'file' | 'link'
  projectId: string | null
  projectName: string
  link: string
  tags: string[]
  note: string
  fileSize: number
  updatedAt: number
  item?: ArchiveItem
}

export default function ArchivePage() {
  const archiveItems = useLiveRecords('archiveItems')
  const resources = useLiveRecords('projectResources')
  const projects = useProjects()

  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState<'all' | 'file' | 'link'>('all')
  const [tagFilter, setTagFilter] = useState('all')
  const [linkModalOpen, setLinkModalOpen] = useState(false)
  const [editing, setEditing] = useState<ArchiveItem | null>(null)
  const [deleting, setDeleting] = useState<ArchiveItem | null>(null)
  const [form, setForm] = useState({ name: '', link: '', projectId: '', tags: '', note: '' })
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const projectMap = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  )
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const item of archiveItems) for (const tag of item.tags ?? []) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [archiveItems])

  const rows = useMemo<ArchiveRow[]>(() => {
    const list: ArchiveRow[] = []
    for (const item of archiveItems) {
      list.push({
        key: `archive:${item.id}`,
        source: 'archive',
        id: item.id,
        name: item.name,
        docType: item.type,
        projectId: item.projectId,
        projectName: item.projectId
          ? (projectMap.get(item.projectId)?.name ?? '项目已删除')
          : '未关联项目',
        link: item.link,
        tags: item.tags ?? [],
        note: item.note,
        fileSize: item.fileSize,
        updatedAt: item.updatedAt,
        item,
      })
    }
    for (const resource of resources) {
      if (resource.type !== 'link') continue
      list.push({
        key: `resource:${resource.id}`,
        source: 'resource',
        id: resource.id,
        name: resource.name,
        docType: 'link',
        projectId: resource.projectId,
        projectName: projectMap.get(resource.projectId)?.name ?? '项目已删除',
        link: resource.url || resource.note,
        tags: [],
        note: resource.note,
        fileSize: 0,
        updatedAt: resource.updatedAt,
      })
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  }, [archiveItems, resources, projectMap])

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (projectFilter !== 'all' && (row.projectId ?? '') !== projectFilter) return false
      if (typeFilter !== 'all' && row.docType !== typeFilter) return false
      if (tagFilter !== 'all' && !row.tags.includes(tagFilter)) return false
      if (!keyword) return true
      return `${row.name} ${row.note} ${row.tags.join(' ')} ${row.link}`
        .toLowerCase()
        .includes(keyword)
    })
  }, [rows, search, projectFilter, typeFilter, tagFilter])

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    try {
      let success = 0
      for (const file of Array.from(fileList)) {
        if (file.size > MAX_UPLOAD_SIZE) {
          toast.error(`${file.name} 超过 50MB 上限，未上传`)
          continue
        }
        const projectId = projectFilter !== 'all' ? projectFilter : null
        try {
          const item = await createRecord('archiveItems', {
            projectId,
            type: 'file',
            name: file.name,
            link: '',
            note: '',
            tags: [],
            fileName: file.name,
            fileMime: file.type || 'application/octet-stream',
            fileSize: file.size,
          })
          await db.fileBlobs.put({ id: item.id, blob: file, updatedAt: Date.now() })
          emitDataChanged()
          success++
        } catch (error) {
          toast.error(
            `上传 ${file.name} 失败：${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
      if (success > 0) toast.success(`已上传 ${success} 个文件到归档库`)
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleSaveLink = async () => {
    if (!form.name.trim()) {
      toast.error('请填写资料名称')
      return
    }
    const payload = {
      name: form.name.trim(),
      link: form.link.trim(),
      projectId: form.projectId || null,
      note: form.note.trim(),
      tags: form.tags
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    }
    try {
      if (editing) {
        await updateRecord('archiveItems', editing.id, payload)
        toast.success('归档资料已更新')
      } else {
        await createRecord('archiveItems', {
          ...payload,
          type: 'link',
          fileName: '',
          fileMime: '',
          fileSize: 0,
        })
        toast.success('链接已归档')
      }
      setLinkModalOpen(false)
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const openEdit = (item: ArchiveItem) => {
    setEditing(item)
    setForm({
      name: item.name,
      link: item.link,
      projectId: item.projectId ?? '',
      tags: (item.tags ?? []).join(', '),
      note: item.note,
    })
    setLinkModalOpen(true)
  }

  const openCreateLink = () => {
    setEditing(null)
    setForm({
      name: '',
      link: '',
      projectId: projectFilter !== 'all' ? projectFilter : '',
      tags: '',
      note: '',
    })
    setLinkModalOpen(true)
  }

  const handleDownload = async (item: ArchiveItem) => {
    const entry = await db.fileBlobs.get(item.id)
    if (!entry) {
      toast.error('本设备未缓存该文件原件，请先完成云同步后再下载')
      return
    }
    const url = URL.createObjectURL(entry.blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = item.fileName || item.name
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleDelete = async (item: ArchiveItem) => {
    const existing = await db.archiveItems.get(item.id)
    if (existing) {
      await db.archiveItems.put({ ...existing, deleted: true, updatedAt: Date.now() })
      if (existing.type === 'file') await db.fileBlobs.delete(item.id)
      emitDataChanged()
    }
    toast.success('已删除归档资料')
  }

  const columns: Column<ArchiveRow>[] = [
    {
      key: 'name',
      header: '名称',
      width: 'minmax(180px,1.6fr)',
      sortValue: (row) => row.name,
      render: (row) => (
        <div className="flex min-w-0 items-center gap-2">
          {row.docType === 'file' ? (
            <FileIcon className="h-3.5 w-3.5 shrink-0 text-blue-500" />
          ) : (
            <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
          <div className="min-w-0">
            <p className="truncate font-medium text-slate-800 dark:text-slate-100">{row.name}</p>
            {row.tags.length > 0 && (
              <div className="mt-0.5 flex flex-wrap gap-1">
                {row.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded bg-slate-100 px-1 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'type',
      header: '类型',
      width: 76,
      sortValue: (row) => row.docType,
      render: (row) => (
        <Badge tone={row.docType === 'file' ? 'blue' : 'gray'}>
          {row.docType === 'file' ? '文件' : '链接'}
        </Badge>
      ),
    },
    {
      key: 'project',
      header: '所属项目',
      width: 150,
      sortValue: (row) => row.projectName,
      render: (row) => <span className="truncate">{row.projectName}</span>,
    },
    {
      key: 'source',
      header: '来源',
      width: 96,
      render: (row) => (
        <Badge tone={row.source === 'resource' ? 'amber' : 'gray'}>
          {row.source === 'resource' ? '项目资料' : '手动归档'}
        </Badge>
      ),
    },
    {
      key: 'meta',
      header: '大小 / 链接',
      width: 160,
      render: (row) =>
        row.docType === 'file' ? (
          <span className="text-xs text-slate-500">{formatBytes(row.fileSize)}</span>
        ) : row.link ? (
          <a
            href={row.link.startsWith('http') ? row.link : undefined}
            target="_blank"
            rel="noreferrer noopener"
            onClick={(event) => event.stopPropagation()}
            className="inline-flex max-w-full items-center gap-1 truncate text-xs text-blue-600 hover:underline dark:text-blue-400"
          >
            <span className="truncate">{row.link.replace(/^https?:\/\//, '')}</span>
            {row.link.startsWith('http') && <ExternalLink className="h-3 w-3 shrink-0" />}
          </a>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
    {
      key: 'note',
      header: '备注',
      width: 140,
      render: (row) => <span className="truncate text-xs text-slate-500">{row.note || '—'}</span>,
    },
    {
      key: 'updatedAt',
      header: '更新时间',
      width: 102,
      sortValue: (row) => row.updatedAt,
      render: (row) => (
        <span className="text-xs text-slate-400">
          {fmtDate(new Date(row.updatedAt).toISOString())}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      width: 110,
      align: 'right',
      render: (row) => (
        <div
          className="flex items-center justify-end gap-0.5"
          onClick={(event) => event.stopPropagation()}
        >
          {row.source === 'archive' && row.item ? (
            <>
              {row.docType === 'file' && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="下载原件"
                  aria-label="下载原件"
                  onClick={() => void handleDownload(row.item!)}
                >
                  <Download className="h-3.5 w-3.5" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                title="编辑"
                aria-label="编辑"
                onClick={() => openEdit(row.item!)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="删除"
                aria-label="删除"
                onClick={() => setDeleting(row.item!)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </>
          ) : row.link ? (
            <a
              href={row.link.startsWith('http') ? row.link : undefined}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-800"
              title="打开链接"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="搜索资料名称、标签、备注…"
          className="w-full sm:w-60"
        />
        <Select
          value={projectFilter}
          onChange={(event) => setProjectFilter(event.target.value)}
          className="w-36"
        >
          <option value="all">全部项目</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </Select>
        <Select
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value as 'all' | 'file' | 'link')}
          className="w-28"
        >
          <option value="all">全部类型</option>
          <option value="file">文件</option>
          <option value="link">链接</option>
        </Select>
        <Select
          value={tagFilter}
          onChange={(event) => setTagFilter(event.target.value)}
          className="w-32"
        >
          <option value="all">全部标签</option>
          {allTags.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </Select>
        <span className="ml-auto text-xs text-slate-400">共 {filtered.length} 条资料</span>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => void handleUpload(event.target.files)}
        />
        <Button
          variant="secondary"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="h-3.5 w-3.5" />
          {uploading ? '上传中…' : '上传文件'}
        </Button>
        <Button variant="primary" onClick={openCreateLink}>
          <Plus className="h-3.5 w-3.5" />
          登记链接
        </Button>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(row) => row.key}
        empty={
          <EmptyState
            icon={<FileText className="h-5 w-5" />}
            title={rows.length === 0 ? '归档库还是空的' : '没有匹配的资料'}
            description="上传文件原件或登记外部文档链接；项目资料里的文档链接会自动出现在这里。"
            action={
              rows.length === 0 ? (
                <Button variant="primary" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  上传文件
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={linkModalOpen}
        onClose={() => {
          setLinkModalOpen(false)
          setEditing(null)
        }}
        title={editing ? '编辑归档资料' : '登记链接'}
        size="md"
        footer={
          <>
            <Button
              onClick={() => {
                setLinkModalOpen(false)
                setEditing(null)
              }}
            >
              取消
            </Button>
            <Button variant="primary" onClick={() => void handleSaveLink()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="名称" required>
              <Input
                autoFocus
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="资料标题"
              />
            </Field>
            <Field label="所属项目">
              <Select
                value={form.projectId}
                onChange={(event) => setForm({ ...form, projectId: event.target.value })}
              >
                <option value="">不关联项目</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {editing?.type !== 'file' && (
            <Field label="链接">
              <Input
                value={form.link}
                onChange={(event) => setForm({ ...form, link: event.target.value })}
                placeholder="https://…"
              />
            </Field>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="标签" hint="多个标签用逗号分隔">
              <Input
                value={form.tags}
                onChange={(event) => setForm({ ...form, tags: event.target.value })}
                placeholder="如：合同, 验收, 客户"
              />
            </Field>
            <Field label="日期参考">
              <Input value={todayISO()} disabled />
            </Field>
          </div>
          <Field label="备注">
            <Textarea
              rows={2}
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
            />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除归档资料"
        description={
          deleting?.type === 'file'
            ? '确定删除该归档文件吗？本设备与云端（同步后）的文件原件都会删除，无法恢复。'
            : '确定删除该归档链接吗？'
        }
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await handleDelete(deleting)
          setDeleting(null)
        }}
      />
    </div>
  )
}
