import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Copy, ExternalLink, Eye, EyeOff, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { useLiveRecords } from '@/db/hooks'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { RESOURCE_TYPE_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { ProjectResource, ResourceType } from '@/types/models'

const EMPTY = {
  type: 'link' as ResourceType,
  name: '',
  username: '',
  password: '',
  url: '',
  note: '',
  deliverableId: null as string | null,
}

function copyText(text: string, label: string) {
  if (!text) return
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${label}已复制`))
    .catch(() => toast.error('复制失败，请手动复制'))
}

export default function ResourcesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const resources = useLiveRecords('projectResources', projectId)
  const deliverables = useLiveRecords('deliverables', projectId)

  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | ResourceType>('all')
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ProjectResource | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [deleting, setDeleting] = useState<ProjectResource | null>(null)

  const deliverableMap = useMemo(
    () => new Map(deliverables.map((item) => [item.id, item])),
    [deliverables],
  )
  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return resources.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false
      if (!keyword) return true
      return `${item.name} ${item.username} ${item.url} ${item.note}`
        .toLowerCase()
        .includes(keyword)
    })
  }, [resources, search, typeFilter])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY)
    setModalOpen(true)
  }

  const openEdit = (item: ProjectResource) => {
    setEditing(item)
    setForm({
      type: item.type,
      name: item.name,
      username: item.username,
      password: item.password,
      url: item.url,
      note: item.note,
      deliverableId: item.deliverableId,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('请填写资料名称')
      return
    }
    try {
      if (editing) {
        await updateRecord('projectResources', editing.id, { ...form, name: form.name.trim() })
        toast.success('项目资料已更新')
      } else {
        await createRecord('projectResources', { ...form, name: form.name.trim(), projectId })
        toast.success('项目资料已添加')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const columns: Column<ProjectResource>[] = [
    {
      key: 'name',
      header: '名称',
      width: 'minmax(140px,1.1fr)',
      sortValue: (row) => row.name,
      render: (row) => (
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">
            {row.name}
          </span>
          {row.type === 'account' && <KeyRound className="h-3 w-3 shrink-0 text-amber-500" />}
        </div>
      ),
    },
    {
      key: 'type',
      header: '类型',
      width: 88,
      sortValue: (row) => row.type,
      render: (row) => (
        <Badge tone={optionTone(RESOURCE_TYPE_OPTIONS, row.type)}>
          {optionLabel(RESOURCE_TYPE_OPTIONS, row.type)}
        </Badge>
      ),
    },
    {
      key: 'username',
      header: '账号',
      width: 150,
      render: (row) =>
        row.username ? (
          <button
            type="button"
            className="flex max-w-full cursor-pointer items-center gap-1 truncate text-left hover:text-blue-600"
            title="点击复制"
            onClick={(event) => {
              event.stopPropagation()
              copyText(row.username, '账号')
            }}
          >
            <span className="truncate">{row.username}</span>
            <Copy className="h-3 w-3 shrink-0 opacity-50" />
          </button>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'password',
      header: '密码',
      width: 150,
      render: (row) =>
        row.password ? (
          <div className="flex items-center gap-1" onClick={(event) => event.stopPropagation()}>
            <span className="max-w-[96px] truncate font-mono text-xs">
              {revealed[row.id] ? row.password : '••••••••'}
            </span>
            <button
              type="button"
              title={revealed[row.id] ? '隐藏密码' : '显示密码'}
              aria-label={revealed[row.id] ? '隐藏密码' : '显示密码'}
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              onClick={() => setRevealed((prev) => ({ ...prev, [row.id]: !prev[row.id] }))}
            >
              {revealed[row.id] ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              title="复制密码"
              aria-label="复制密码"
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              onClick={() => copyText(row.password, '密码')}
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'url',
      header: '链接',
      width: 'minmax(120px,1fr)',
      render: (row) =>
        row.url ? (
          <a
            href={row.url}
            target="_blank"
            rel="noreferrer noopener"
            onClick={(event) => event.stopPropagation()}
            className="inline-flex max-w-full items-center gap-1 truncate text-blue-600 hover:underline dark:text-blue-400"
          >
            <span className="truncate">{row.url.replace(/^https?:\/\//, '')}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: 'note',
      header: '备注',
      width: 140,
      render: (row) => <span className="truncate">{row.note || '—'}</span>,
    },
    {
      key: 'deliverable',
      header: '关联交付物',
      width: 120,
      render: (row) =>
        row.deliverableId ? (deliverableMap.get(row.deliverableId)?.name ?? '—') : '—',
    },
    {
      key: 'actions',
      header: '操作',
      width: 84,
      align: 'right',
      render: (row) => (
        <div
          className="flex items-center justify-end gap-0.5"
          onClick={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            title="编辑"
            aria-label="编辑"
            onClick={() => openEdit(row)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="删除"
            aria-label="删除"
            onClick={() => setDeleting(row)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">项目资料</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            统一记录项目账号密码、文档链接与备注；文档链接会自动汇总到「资料中心 → 归档库」
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索资料…"
            className="w-44"
          />
          <Select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as 'all' | ResourceType)}
            className="w-28"
          >
            <option value="all">全部类型</option>
            {RESOURCE_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            添加资料
          </Button>
        </div>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(row) => row.id}
        onRowClick={openEdit}
        empty={
          <EmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title={resources.length === 0 ? '还没有项目资料' : '没有匹配的资料'}
            description="把散落在聊天记录里的账号密码、共享文档链接统一归口到这里。"
            action={
              resources.length === 0 ? (
                <Button variant="primary" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" />
                  添加资料
                </Button>
              ) : undefined
            }
          />
        }
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑项目资料' : '添加项目资料'}
        size="md"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="类型">
              <Select
                value={form.type}
                onChange={(event) => setForm({ ...form, type: event.target.value as ResourceType })}
              >
                {RESOURCE_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="名称" required className="sm:col-span-2">
              <Input
                autoFocus
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="如：测试环境管理后台 / 客户共享文档"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="账号">
              <Input
                value={form.username}
                onChange={(event) => setForm({ ...form, username: event.target.value })}
                autoComplete="off"
              />
            </Field>
            <Field label="密码">
              <Input
                type="text"
                value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })}
                placeholder="保存在本地数据库，云端仅存加密密文"
                autoComplete="off"
                className="font-mono"
              />
            </Field>
          </div>
          <Field label="链接">
            <Input
              value={form.url}
              onChange={(event) => setForm({ ...form, url: event.target.value })}
              placeholder="https://…"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="关联交付物">
              <Select
                value={form.deliverableId ?? ''}
                onChange={(event) =>
                  setForm({ ...form, deliverableId: event.target.value || null })
                }
              >
                <option value="">不关联</option>
                {deliverables.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="备注" className="sm:col-span-1">
              <Textarea
                rows={2}
                value={form.note}
                onChange={(event) => setForm({ ...form, note: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除项目资料"
        description="确定删除这条项目资料吗？如为文档链接，归档库中的汇总条目也会同步移除。"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('projectResources', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
