import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Download,
  ExternalLink,
  File as FileIcon,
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
  Field,
  Input,
  Modal,
  SearchInput,
  Select,
  Textarea,
} from '@/components/ui'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps } from '@/components/grid/collection'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { GridUndoAction, SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords, useProjects } from '@/db/hooks'
import { db } from '@/db/db'
import { bulkApplyRecords, createRecord, emitDataChanged, updateRecord } from '@/db/repo'
import { formatBytes, fmtDateTime, todayISO } from '@/lib/utils'
import type { ArchiveItem } from '@/types/models'

const MAX_UPLOAD_SIZE = 50 * 1024 * 1024

interface ArchiveRow {
  key: string
  source: 'archive' | 'resource'
  id: string
  name: string
  docType: 'file' | 'link'
  projectId: string | null
  link: string
  tags: string[]
  note: string
  fileSize: number
  updatedAt: number
  customValues?: Record<string, unknown>
  item?: ArchiveItem
}

export default function ArchivePage() {
  const archiveItems = useLiveRecords('archiveItems')
  const resources = useLiveRecords('projectResources')
  const projects = useProjects()
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'archiveItems' })
  const cfForm = useCustomFieldForm(cf.fields)

  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState<'all' | 'file' | 'link'>('all')
  const [tagFilter, setTagFilter] = useState('all')
  const [editing, setEditing] = useState<ArchiveItem | null>(null)
  const [deleting, setDeleting] = useState<ArchiveItem | null>(null)
  const [form, setForm] = useState({ name: '', link: '', projectId: '', tags: '', note: '' })
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const projectMap = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  )
  const projectOptions = useMemo(
    () => projects.map((project) => ({ value: project.id, label: project.name })),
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
        link: item.link,
        tags: item.tags ?? [],
        note: item.note,
        fileSize: item.fileSize,
        updatedAt: item.updatedAt,
        customValues: item.customValues,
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
        link: resource.url || resource.note,
        tags: [],
        note: resource.note,
        fileSize: 0,
        updatedAt: resource.updatedAt,
      })
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  }, [archiveItems, resources])

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (projectFilter !== 'all' && (row.projectId ?? '') !== projectFilter) return false
      if (typeFilter !== 'all' && row.docType !== typeFilter) return false
      if (tagFilter !== 'all' && !row.tags.includes(tagFilter)) return false
      if (!keyword) return true
      return (
        `${row.name} ${row.note} ${row.tags.join(' ')} ${row.link}`.toLowerCase().includes(keyword) ||
        cf.matchesSearch(row, keyword)
      )
    })
  }, [rows, search, projectFilter, typeFilter, tagFilter, cf])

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
    if (!editing) return
    if (!form.name.trim()) {
      toast.error('请填写资料名称')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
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
      customValues: cfForm.build(editing),
    }
    try {
      await updateRecord('archiveItems', editing.id, payload)
      toast.success('归档资料已更新')
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const openEdit = (item: ArchiveItem) => {
    setEditing(item)
    cfForm.start(item)
    setForm({
      name: item.name,
      link: item.link,
      projectId: item.projectId ?? '',
      tags: (item.tags ?? []).join(', '),
      note: item.note,
    })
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

  /** 只有手动归档行可写；项目资料链接行仅只读展示 */
  const handleApplyBatch: React.ComponentProps<typeof SpreadsheetGrid<ArchiveRow>>['onApplyBatch'] = async (updates, creates) => {
    const cleanUpdates = updates.map((update) => ({
      id: update.id.replace(/^archive:/, ''),
      patch: update.patch,
    }))
    const result = await bulkApplyRecords('archiveItems', cleanUpdates, creates)
    return {
      created: result.created.map((item) => ({
        id: item.id,
        data: { ...item.data },
      })),
    }
  }

  const handleDeleteRows = async (selected: ArchiveRow[]): Promise<GridUndoAction | void> => {
    const ids = selected.map((row) => row.id)
    const snapshots = selected.map((row) => ({ ...row.item! })).filter(Boolean)
    const fileIds = selected.filter((row) => row.docType === 'file').map((row) => row.id)
    const blobSnapshots = fileIds.length > 0 ? (await db.fileBlobs.bulkGet(fileIds)).filter(Boolean) : []
    const base = collectionGridProps('archiveItems')
    await base.onDeleteIds(ids)
    if (fileIds.length > 0) await db.fileBlobs.bulkDelete(fileIds)
    emitDataChanged()
    return {
      label: `删除 ${ids.length} 条归档资料`,
      undo: async () => {
        await base.onRestoreRows(snapshots)
        if (blobSnapshots.length > 0) {
          await db.fileBlobs.bulkPut(blobSnapshots as never[])
          emitDataChanged()
        }
      },
      redo: async () => {
        await base.onDeleteIds(ids)
        if (fileIds.length > 0) {
          await db.fileBlobs.bulkDelete(fileIds)
          emitDataChanged()
        }
      },
    }
  }

  const columns: SpreadsheetColumn<ArchiveRow>[] = [
    {
      id: 'name',
      header: '名称',
      width: 220,
      required: true,
      getValue: (row) => row.name,
      applyPatch: (value) => ({ name: String(value ?? '').trim() }),
      render: (value, row) => (
        <div className="flex min-w-0 items-center gap-1.5">
          {row.docType === 'file' ? (
            <FileIcon className="h-3.5 w-3.5 shrink-0 text-blue-500" />
          ) : (
            <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
        </div>
      ),
    },
    {
      id: 'docType',
      header: '类型',
      width: 76,
      readOnly: true,
      getValue: (row) => row.docType,
      format: (value) => (value === 'file' ? '文件' : '链接'),
      render: (value) => (
        <Badge tone={value === 'file' ? 'blue' : 'gray'}>{value === 'file' ? '文件' : '链接'}</Badge>
      ),
    },
    {
      id: 'projectId',
      header: '所属项目',
      width: 160,
      type: 'select',
      allowEmpty: true,
      options: projectOptions,
      getValue: (row) => row.projectId ?? '',
      applyPatch: (value) => ({ projectId: value ? String(value) : null }),
      format: (value) => (value ? (projectMap.get(String(value))?.name ?? '') : '未关联项目'),
      render: (value) => (
        <span className="truncate">{value ? (projectMap.get(String(value))?.name ?? '项目已删除') : '未关联项目'}</span>
      ),
    },
    {
      id: 'source',
      header: '来源',
      width: 96,
      readOnly: true,
      getValue: (row) => row.source,
      format: (value) => (value === 'resource' ? '项目资料' : '手动归档'),
      render: (value) => (
        <Badge tone={value === 'resource' ? 'amber' : 'gray'}>
          {value === 'resource' ? '项目资料' : '手动归档'}
        </Badge>
      ),
    },
    {
      id: 'link',
      header: '链接',
      width: 220,
      getValue: (row) => row.link,
      applyPatch: (value) => ({ link: String(value ?? '').trim() }),
      render: (value, row) => {
        if (row.docType === 'file') {
          return <span className="text-xs text-slate-500">{formatBytes(row.fileSize)}</span>
        }
        const text = String(value ?? '')
        if (!text) return null
        return (
          <a
            href={text.startsWith('http') ? text : undefined}
            target="_blank"
            rel="noreferrer noopener"
            data-no-cell
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            className="inline-flex max-w-full items-center gap-1 truncate text-xs text-blue-600 hover:underline dark:text-blue-400"
          >
            <span className="truncate">{text.replace(/^https?:\/\//, '')}</span>
            {text.startsWith('http') && <ExternalLink className="h-3 w-3 shrink-0" />}
          </a>
        )
      },
    },
    {
      id: 'tags',
      header: '标签',
      width: 160,
      type: 'tags',
      getValue: (row) => row.tags,
      applyPatch: (value) => ({ tags: Array.isArray(value) ? value : [] }),
      render: (value) => {
        const list = Array.isArray(value) ? (value as string[]) : []
        if (list.length === 0) return null
        return (
          <div className="flex flex-wrap gap-1 overflow-hidden">
            {list.map((tag) => (
              <span
                key={tag}
                className="rounded bg-slate-100 px-1 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400"
              >
                {tag}
              </span>
            ))}
          </div>
        )
      },
    },
    {
      id: 'note',
      header: '备注',
      width: 180,
      type: 'textarea',
      getValue: (row) => row.note,
      applyPatch: (value) => ({ note: String(value ?? '') }),
    },
    {
      id: 'updatedAt',
      header: '更新时间',
      width: 110,
      readOnly: true,
      getValue: (row) => row.updatedAt,
      format: (value) => fmtDateTime(value as number | string | null | undefined),
      render: (value) => (
        <span className="text-xs text-slate-400">{fmtDateTime(value as number | string | null | undefined)}</span>
      ),
    },
    {
      id: 'actions',
      header: '操作',
      width: 104,
      readOnly: true,
      sortable: false,
      hideable: false,
      render: (_value, row) =>
        row.source === 'archive' && row.item ? (
          <div className="flex items-center gap-0.5">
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
            <Button variant="ghost" size="icon-sm" title="详情编辑" aria-label="编辑" onClick={() => openEdit(row.item!)}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" title="删除" aria-label="删除" onClick={() => setDeleting(row.item!)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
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
        ) : null,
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
        <Select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="w-36">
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
        <Select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)} className="w-32">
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
        <Button variant="secondary" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
          <Upload className="h-3.5 w-3.5" />
          {uploading ? '上传中…' : '上传文件'}
        </Button>
        <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
          <Plus className="h-3.5 w-3.5" />
          登记链接
        </Button>
      </div>

      <SpreadsheetGrid<ArchiveRow>
        tableId="archive:all"
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.key}
        columns={columns}
        customColumns={cf.binding}
        exportName="资料中心-归档库"
        rowMeta={(row) => ({ readOnly: row.source === 'resource', canDelete: row.source === 'archive' })}
        createDefaults={() => ({
          source: 'archive',
          docType: 'link',
          name: '',
          link: '',
          projectId: projectFilter !== 'all' ? projectFilter : null,
          tags: [],
          note: '',
          fileSize: 0,
        })}
        normalizeCreate={(draft) => ({
          type: 'link',
          name: (draft.name ?? '').trim(),
          link: draft.link ?? '',
          projectId: draft.projectId || null,
          note: draft.note ?? '',
          tags: draft.tags ?? [],
          fileName: '',
          fileMime: '',
          fileSize: 0,
        })}
        onApplyBatch={handleApplyBatch}
        onDeleteIds={collectionGridProps('archiveItems').onDeleteIds}
        onRestoreRows={collectionGridProps('archiveItems').onRestoreRows}
        onDeleteRows={handleDeleteRows}
        deleteConfirm={{
          title: '批量删除归档资料',
          description: (count) => `确认删除选中的 ${count} 条手动归档资料吗？文件原件也会一并删除，删除后可在表格内按 Ctrl+Z 撤销。`,
        }}
        emptyText="归档库还是空的，点击下方“新增一行”登记链接，或点击上方“上传文件”"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑归档资料"
        size="md"
        footer={
          <>
            <Button onClick={() => setEditing(null)}>取消</Button>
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
            <Textarea rows={2} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
          </Field>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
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
