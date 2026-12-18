import {
  useMemo,
  useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CornerDownRight,
  ListTree,
  Network,
  Pencil,
  Plus,
  Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  SegmentedControl,
  Select,
  Textarea,
} from '@/components/ui'
import { DataTable, type Column } from '@/components/DataTable'
import { PersonSelect } from '@/components/PersonSelect'
import MindMapPanel, { type MindMapDraft, type MindMapItem } from '@/components/MindMap'
import { useLiveRecords } from '@/db/hooks'
import { buildTree, collectDescendantIds } from '@/db/aggregate'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { PRIORITY_OPTIONS, SCOPE_STATUS_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import type { Priority, ScopeNode, ScopeStatus } from '@/types/models'

interface FlatRow {
  node: ScopeNode
  depth: number
}

interface ScopeForm {
  name: string
  description: string
  parentId: string | null
  order: number
  priority: Priority
  status: ScopeStatus
  ownerId: string | null
  deliverableId: string | null
}

const EMPTY: ScopeForm = {
  name: '',
  description: '',
  parentId: null,
  order: 0,
  priority: 'medium',
  status: 'todo',
  ownerId: null,
  deliverableId: null,
}

export default function ScopePage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const nodes = useLiveRecords('scopeNodes', projectId)
  const people = useLiveRecords('people')
  const deliverables = useLiveRecords('deliverables', projectId)

  const [view, setView] = useState<'mindmap' | 'table'>('mindmap')
  /** undefined=未在添加；null=添加根节点；string=为指定节点添加子项（均直接内嵌在思维导图中输入） */
  const [draftParentId, setDraftParentId] = useState<string | null | undefined>(undefined)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ScopeNode | null>(null)
  const [form, setForm] = useState<ScopeForm>(EMPTY)
  const [deleting, setDeleting] = useState<ScopeNode | null>(null)

  const personName = useMemo(() => {
    const map = new Map(people.map((person) => [person.id, person.name]))
    return (id: string | null) => (id ? map.get(id) ?? '—' : '')
  }, [people])

  const deliverableName = useMemo(() => {
    const map = new Map(deliverables.map((item) => [item.id, item.name]))
    return (id: string | null) => (id ? map.get(id) ?? '' : '')
  }, [deliverables])

  const flatRows = useMemo<FlatRow[]>(() => {
    const tree = buildTree(nodes)
    const result: FlatRow[] = []
    const walk = (list: typeof tree, depth: number) => {
      for (const node of list) {
        result.push({ node: node.item, depth })
        walk(node.children, depth + 1)
      }
    }
    walk(tree, 0)
    return result
  }, [nodes])

  const mindItems = useMemo<MindMapItem[]>(
    () =>
      nodes.map((node) => ({
        id: node.id,
        parentId: node.parentId,
        order: node.order,
        title: node.name,
        subtitle:
          [personName(node.ownerId), deliverableName(node.deliverableId)].filter(Boolean).join(' · ') ||
          optionLabel(SCOPE_STATUS_OPTIONS, node.status),
        tone: node.status === 'done' ? 'done' : node.status === 'doing' ? 'doing' : 'todo',
      })),
    [nodes, personName, deliverableName],
  )

  const nextOrder = (parentId: string | null): number => {
    const siblings = nodes.filter((node) => node.parentId === parentId)
    return siblings.length === 0 ? 0 : Math.max(...siblings.map((node) => node.order)) + 1
  }

  const openCreate = (parentId: string | null = null) => {
    setEditing(null)
    setForm({ ...EMPTY, parentId, order: nextOrder(parentId) })
    setModalOpen(true)
  }

  /** 思维导图内嵌新建：回车直接创建，无需弹窗 */
  const draft = useMemo<MindMapDraft | null>(() => {
    if (draftParentId === undefined) return null
    const parentId = draftParentId
    const siblings = nodes.filter((node) => node.parentId === parentId)
    const order = siblings.length === 0 ? 0 : Math.max(...siblings.map((node) => node.order)) + 1
    return {
      parentId,
      onSubmit: async (title: string) => {
        const name = title.trim()
        if (!name) return
        try {
          await createRecord('scopeNodes', {
            ...EMPTY,
            projectId,
            name,
            parentId,
            order,
          })
          setDraftParentId((prev) => (prev === parentId ? undefined : prev))
          toast.success('范围项已添加')
        } catch (error) {
          toast.error(error instanceof Error ? error.message : '添加失败')
          throw error
        }
      },
      onCancel: () => setDraftParentId(undefined),
    }
  }, [draftParentId, nodes, projectId])

  const openEdit = (node: ScopeNode) => {
    setEditing(node)
    setForm({
      name: node.name,
      description: node.description,
      parentId: node.parentId,
      order: node.order,
      priority: node.priority,
      status: node.status,
      ownerId: node.ownerId,
      deliverableId: node.deliverableId,
    })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('请填写范围项名称')
      return
    }
    try {
      const payload = { ...form, name: form.name.trim() }
      if (editing) {
        await updateRecord('scopeNodes', editing.id, payload)
        toast.success('范围项已更新')
      } else {
        await createRecord('scopeNodes', { ...payload, projectId })
        toast.success('范围项已添加')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const handleDelete = async (node: ScopeNode) => {
    const ids = collectDescendantIds(nodes, node.id)
    for (const id of ids) {
      if (id !== node.id && nodes.some((item) => item.id === id)) {
        await deleteRecord('scopeNodes', id)
      }
    }
    await deleteRecord('scopeNodes', node.id)
    toast.success(ids.size > 1 ? `已删除范围项及 ${ids.size - 1} 个子项` : '范围项已删除')
  }

  /** 编辑时可选父节点：排除自身及其所有后代，避免形成环 */
  const parentOptions = useMemo(() => {
    if (!editing) return flatRows
    const excluded = collectDescendantIds(nodes, editing.id)
    return flatRows.filter((row) => !excluded.has(row.node.id))
  }, [editing, flatRows, nodes])

  const columns: Column<FlatRow>[] = [
    {
      key: 'name',
      header: '范围项 / WBS',
      width: 'minmax(200px,1.8fr)',
      render: ({ node, depth }) => (
        <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 18 }}>
          {depth > 0 && <CornerDownRight className="h-3 w-3 shrink-0 text-slate-300 dark:text-slate-600" />}
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">{node.name}</span>
        </div>
      ),
    },
    {
      key: 'description',
      header: '说明',
      width: 'minmax(160px,1.4fr)',
      render: ({ node }) => <span className="truncate text-slate-500">{node.description || '—'}</span>,
    },
    {
      key: 'owner',
      header: '负责人',
      width: 96,
      render: ({ node }) => personName(node.ownerId) || '—',
    },
    {
      key: 'priority',
      header: '优先级',
      width: 76,
      render: ({ node }) => (
        <Badge tone={optionTone(PRIORITY_OPTIONS, node.priority)}>{optionLabel(PRIORITY_OPTIONS, node.priority)}</Badge>
      ),
    },
    {
      key: 'status',
      header: '状态',
      width: 84,
      render: ({ node }) => (
        <Badge tone={optionTone(SCOPE_STATUS_OPTIONS, node.status)}>
          {optionLabel(SCOPE_STATUS_OPTIONS, node.status)}
        </Badge>
      ),
    },
    {
      key: 'deliverable',
      header: '关联交付物',
      width: 130,
      render: ({ node }) => deliverableName(node.deliverableId) || '—',
    },
    {
      key: 'actions',
      header: '操作',
      width: 112,
      align: 'right',
      render: ({ node }) => (
        <div className="flex items-center justify-end gap-0.5" onClick={(event) => event.stopPropagation()}>
          <Button variant="ghost" size="icon-sm" title="添加子项" aria-label="添加子项" onClick={() => openCreate(node.id)}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="编辑" aria-label="编辑" onClick={() => openEdit(node)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="删除" aria-label="删除" onClick={() => setDeleting(node)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  const deleteCount = deleting ? collectDescendantIds(nodes, deleting.id).size : 0
  const deliverableMap = useMemo(() => new Map(deliverables.map((item) => [item.id, item.name])), [deliverables])

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">范围管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">用同一棵 WBS 树界定项目「做什么、不做什么」，思维导图与表格随时切换；在思维导图中点击节点右侧「+」直接输入子项，回车即可添加</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={view}
            onChange={(nextView) => {
              setView(nextView)
              setDraftParentId(undefined)
            }}
            options={[
              {
                value: 'mindmap',
                label: (
                  <>
                    <Network className="h-3.5 w-3.5" />
                    思维导图
                  </>
                ),
              },
              {
                value: 'table',
                label: (
                  <>
                    <ListTree className="h-3.5 w-3.5" />
                    表格
                  </>
                ),
              },
            ]}
          />
          <Button
            variant="primary"
            onClick={() => (view === 'mindmap' ? setDraftParentId(null) : openCreate(null))}
          >
            <Plus className="h-3.5 w-3.5" />
            添加范围项
          </Button>
        </div>
      </div>

      {view === 'mindmap' ? (
        <MindMapPanel
          items={mindItems}
          draft={draft}
          height="calc(100vh - 240px)"
          onAddChild={(parentId) => setDraftParentId(parentId)}
          onSelect={(id) => {
            setDraftParentId(undefined)
            const node = nodes.find((item) => item.id === id)
            if (node) openEdit(node)
          }}
          empty={
            <EmptyState
              icon={<Network className="h-5 w-5" />}
              title="还没有范围项"
              description="先加一个项目总目标作为根节点，再逐层拆解交付范围与工作包。"
              action={
                <Button variant="primary" onClick={() => setDraftParentId(null)}>
                  <Plus className="h-3.5 w-3.5" />
                  添加范围项
                </Button>
              }
            />
          }
        />
      ) : (
        <DataTable
          rows={flatRows}
          columns={columns}
          rowKey={(row) => row.node.id}
          onRowClick={(row) => openEdit(row.node)}
          empty={
            <EmptyState
              icon={<ListTree className="h-5 w-5" />}
              title="还没有范围项"
              description="先加一个项目总目标作为根节点，再逐层拆解交付范围与工作包。"
              action={
                <Button variant="primary" onClick={() => openCreate(null)}>
                  <Plus className="h-3.5 w-3.5" />
                  添加范围项
                </Button>
              }
            />
          }
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑范围项' : '添加范围项'}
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
          <Field label="名称" required>
            <Input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="如：需求调研 / 系统开发 / 用户培训"
            />
          </Field>
          <Field label="说明">
            <Textarea
              rows={2}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="范围边界、包含/不包含的内容"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="父级范围项">
              <Select
                value={form.parentId ?? ''}
                onChange={(event) => setForm({ ...form, parentId: event.target.value || null })}
              >
                <option value="">无（顶级节点）</option>
                {parentOptions.map(({ node, depth }) => (
                  <option key={node.id} value={node.id}>
                    {'　'.repeat(depth)}
                    {node.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="同级排序" hint="数字越小越靠前">
              <Input
                type="number"
                value={form.order}
                onChange={(event) => setForm({ ...form, order: Number(event.target.value) || 0 })}
              />
            </Field>
            <Field label="优先级">
              <Select
                value={form.priority}
                onChange={(event) => setForm({ ...form, priority: event.target.value as Priority })}
              >
                {PRIORITY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="状态">
              <Select
                value={form.status}
                onChange={(event) => setForm({ ...form, status: event.target.value as ScopeStatus })}
              >
                {SCOPE_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="负责人">
              <PersonSelect
                value={form.ownerId}
                onChange={(ownerId) => setForm({ ...form, ownerId })}
                allowCreate
              />
            </Field>
            <Field label="关联交付物">
              <Select
                value={form.deliverableId ?? ''}
                onChange={(event) => setForm({ ...form, deliverableId: event.target.value || null })}
              >
                <option value="">不关联</option>
                {deliverables.map((item) => (
                  <option key={item.id} value={item.id}>
                    {deliverableMap.get(item.id)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除范围项"
        description={
          deleteCount > 1
            ? `「${deleting?.name}」下还有 ${deleteCount - 1} 个子项，删除将一并移除整棵子树，确定继续吗？`
            : `确定删除范围项「${deleting?.name}」吗？`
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