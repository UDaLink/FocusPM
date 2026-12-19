import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CornerDownRight, ListTree, Network, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { PersonSelect } from '@/components/PersonSelect'
import MindMap, {
  type MindMapHandle,
  type MindNodeChange,
  type MindFlatNode,
  type MindMapItem,
} from '@/components/MindMap'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps } from '@/components/grid/collection'
import { PersonCellEditor } from '@/components/grid/editors'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { GridUndoAction, SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords, usePersonDirectory, useProject } from '@/db/hooks'
import { buildTree, collectDescendantIds } from '@/db/aggregate'
import {
  bulkDeleteRecords,
  bulkRestoreRecords,
  bulkUpdateRecords,
  createRecord,
  deleteRecord,
  updateRecord,
} from '@/db/repo'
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
  const project = useProject(projectId)
  const nodes = useLiveRecords('scopeNodes', projectId)
  const people = usePersonDirectory()
  const deliverables = useLiveRecords('deliverables', projectId)
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'scope', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const [view, setView] = useState<'mindmap' | 'table'>('mindmap')
  const mindRef = useRef<MindMapHandle>(null)
  /** 思维导图内删除的节点快照：撤销删除时用于恢复完整字段 */
  const deletedSnapshots = useRef(new Map<string, ScopeNode>())
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<ScopeNode | null>(null)
  const [form, setForm] = useState<ScopeForm>(EMPTY)
  const [deleting, setDeleting] = useState<ScopeNode | null>(null)

  const personName = useMemo(() => {
    const map = new Map(people.map((person) => [person.id, person.name]))
    return (id: string | null) => (id ? (map.get(id) ?? '—') : '')
  }, [people])

  const deliverableName = useMemo(() => {
    const map = new Map(deliverables.map((item) => [item.id, item.name]))
    return (id: string | null) => (id ? (map.get(id) ?? '') : '')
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

  const flatNodes = useMemo(() => flatRows.map((row) => row.node), [flatRows])
  const depthMap = useMemo(() => new Map(flatRows.map((row) => [row.node.id, row.depth])), [flatRows])

  const mindItems = useMemo<MindMapItem[]>(
    () =>
      nodes.map((node) => ({
        id: node.id,
        parentId: node.parentId,
        order: node.order,
        title: node.name,
        tags: [
          ...(node.ownerId ? [{ text: personName(node.ownerId), kind: 'owner' as const }] : []),
          ...(node.deliverableId
            ? [{ text: `交付物：${deliverableName(node.deliverableId)}`, kind: 'ref' as const }]
            : []),
        ],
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
    cfForm.start(undefined)
    setForm({ ...EMPTY, parentId, order: nextOrder(parentId) })
    setModalOpen(true)
  }

  /** 思维导图：新增节点（含撤销删除时恢复完整记录） */
  const handleMindCreate = async (created: MindFlatNode[]) => {
    for (const node of created) {
      const cached = deletedSnapshots.current.get(node.id)
      if (cached) {
        await updateRecord('scopeNodes', node.id, {
          ...cached,
          deleted: false,
          projectId,
          name: node.name,
          parentId: node.parentId,
          order: node.order,
        })
        deletedSnapshots.current.delete(node.id)
      } else {
        await createRecord('scopeNodes', {
          ...EMPTY,
          id: node.id,
          projectId,
          name: node.name,
          parentId: node.parentId,
          order: node.order,
        })
      }
    }
  }

  const handleMindUpdate = async (changes: MindNodeChange[]) => {
    await bulkUpdateRecords(
      'scopeNodes',
      changes.map((change) => {
        const patch: Partial<ScopeNode> = {}
        if (change.name !== undefined) patch.name = change.name
        if (change.parentId !== undefined) patch.parentId = change.parentId
        if (change.order !== undefined) patch.order = change.order
        return { id: change.id, patch }
      }),
    )
  }

  const handleMindDelete = async (ids: string[]) => {
    const idSet = new Set(ids)
    for (const node of nodes) {
      if (idSet.has(node.id)) deletedSnapshots.current.set(node.id, { ...node })
    }
    await bulkDeleteRecords('scopeNodes', ids)
    toast.success(ids.length > 1 ? `已删除范围项及 ${ids.length - 1} 个子项` : '范围项已删除')
  }

  const handleMindEdit = (id: string) => {
    const node = nodes.find((item) => item.id === id)
    if (node) openEdit(node)
  }

  const openEdit = (node: ScopeNode) => {
    setEditing(node)
    cfForm.start(node)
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
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    try {
      const payload = { ...form, name: form.name.trim() }
      if (editing) {
        await updateRecord('scopeNodes', editing.id, {
          ...payload,
          customValues: cfForm.build(editing),
        })
        toast.success('范围项已更新')
      } else {
        await createRecord('scopeNodes', {
          ...payload,
          projectId,
          customValues: cfForm.build(),
        })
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

  /** 表格批量删除：连同所有子孙节点一并软删除，可整包撤销 */
  const handleGridDeleteRows = async (selected: ScopeNode[]): Promise<GridUndoAction> => {
    const removed = new Set<string>()
    for (const node of selected) {
      for (const id of collectDescendantIds(nodes, node.id)) removed.add(id)
    }
    const ids = [...removed]
    const snapshots = nodes.filter((node) => removed.has(node.id)).map((node) => ({ ...node }))
    await bulkDeleteRecords('scopeNodes', ids)
    return {
      label: `删除 ${ids.length} 个范围项`,
      undo: async () => {
        await bulkRestoreRecords('scopeNodes', snapshots)
      },
      redo: async () => {
        await bulkDeleteRecords('scopeNodes', ids)
      },
    }
  }

  /** 编辑时可选父节点：排除自身及其所有后代，避免形成环 */
  const parentOptions = useMemo(() => {
    if (!editing) return flatRows
    const excluded = collectDescendantIds(nodes, editing.id)
    return flatRows.filter((row) => !excluded.has(row.node.id))
  }, [editing, flatRows, nodes])

  const deliverableOptions = useMemo(
    () => deliverables.map((item) => ({ value: item.id, label: item.name })),
    [deliverables],
  )

  const columns: SpreadsheetColumn<ScopeNode>[] = [
    {
      id: 'name',
      header: '范围项 / WBS',
      width: 260,
      required: true,
      applyPatch: (value) => ({ name: String(value ?? '').trim() }),
      render: (value, node) => (
        <div className="flex min-w-0 items-center gap-1.5">
          {(depthMap.get(node.id) ?? 0) > 0 && (
            <CornerDownRight className="h-3 w-3 shrink-0 text-slate-300 dark:text-slate-600" />
          )}
          <span className="truncate font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>
        </div>
      ),
    },
    { id: 'description', header: '说明', width: 260, type: 'textarea' },
    {
      id: 'ownerId',
      header: '负责人',
      width: 130,
      type: 'person',
      getValue: (node) => node.ownerId ?? '',
      applyPatch: (value) => ({ ownerId: value ? String(value) : null }),
      format: (value) => personName(value ? String(value) : null),
      parse: (text) => {
        const name = text.trim()
        if (!name) return null
        const found = people.find((person) => person.id === name || person.name === name)
        if (!found) throw new Error(`未找到负责人「${name}」`)
        return found.id
      },
      editor: (ctx) => <PersonCellEditor ctx={ctx} source="both" allowCreate />,
      render: (value) => <span className="truncate">{personName(value ? String(value) : null) || '—'}</span>,
    },
    {
      id: 'priority',
      header: '优先级',
      width: 100,
      type: 'select',
      options: PRIORITY_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(PRIORITY_OPTIONS, value as Priority)}>
          {optionLabel(PRIORITY_OPTIONS, value as string)}
        </Badge>
      ),
    },
    {
      id: 'status',
      header: '状态',
      width: 100,
      type: 'select',
      options: SCOPE_STATUS_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(SCOPE_STATUS_OPTIONS, value as ScopeStatus)}>
          {optionLabel(SCOPE_STATUS_OPTIONS, value as string)}
        </Badge>
      ),
    },
    {
      id: 'deliverableId',
      header: '关联交付物',
      width: 170,
      type: 'select',
      options: deliverableOptions,
      allowEmpty: true,
      getValue: (node) => node.deliverableId ?? '',
      applyPatch: (value) => ({ deliverableId: value ? String(value) : null }),
      format: (value) => (value ? deliverableName(String(value)) : ''),
      render: (value) => <span className="truncate">{value ? deliverableName(String(value)) || '—' : '—'}</span>,
    },
    {
      id: 'actions',
      header: '操作',
      width: 116,
      readOnly: true,
      sortable: false,
      hideable: false,
      render: (_value, node) => (
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" title="添加子项" aria-label="添加子项" onClick={() => openCreate(node.id)}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="详情编辑" aria-label="编辑" onClick={() => openEdit(node)}>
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
  const deliverableMap = useMemo(
    () => new Map(deliverables.map((item) => [item.id, item.name])),
    [deliverables],
  )

  const emptyState = (
    <EmptyState
      icon={<Network className="h-5 w-5" />}
      title="还没有范围项"
      description="先加一个项目总目标作为根节点，再逐层拆解交付范围与工作包。"
      action={
        <Button
          variant="primary"
          onClick={() => (view === 'mindmap' ? mindRef.current?.addTopLevel() : gridRef.current?.addRow())}
        >
          <Plus className="h-3.5 w-3.5" />
          添加范围项
        </Button>
      }
    />
  )

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">范围管理</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            用同一棵 WBS 树界定项目「做什么、不做什么」，思维导图与表格随时切换；思维导图中双击改名、拖拽调整层级，悬停节点点击「+」添加子项
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={view}
            onChange={setView}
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
            onClick={() =>
              view === 'mindmap' ? mindRef.current?.addTopLevel() : gridRef.current?.addRow()
            }
          >
            <Plus className="h-3.5 w-3.5" />
            添加范围项
          </Button>
        </div>
      </div>

      {view === 'mindmap' ? (
        <MindMap
          ref={mindRef}
          rootLabel={project?.name || '未命名项目'}
          items={mindItems}
          newTopicName="新范围项"
          height="calc(100vh - 240px)"
          onEdit={handleMindEdit}
          onCreate={handleMindCreate}
          onUpdate={handleMindUpdate}
          onDelete={handleMindDelete}
          onError={(message) => toast.error(message)}
          empty={emptyState}
        />
      ) : (
        <SpreadsheetGrid<ScopeNode>
          tableId={`project:${projectId}:scope`}
          gridRef={gridRef}
          rows={flatNodes}
          getRowId={(node) => node.id}
          columns={columns}
          customColumns={cf.binding}
          exportName="范围管理"
          rowMeta={(node) => ({ indent: depthMap.get(node.id) ?? 0 })}
          enableSorting={false}
          createDefaults={() => ({
            ...EMPTY,
            name: '',
            parentId: null,
            order: nextOrder(null),
          })}
          normalizeCreate={(draft) => ({
            name: draft.name.trim(),
            description: draft.description ?? '',
            parentId: draft.parentId ?? null,
            order: draft.order ?? 0,
            priority: draft.priority || 'medium',
            status: draft.status || 'todo',
            ownerId: draft.ownerId ?? null,
            deliverableId: draft.deliverableId ?? null,
            projectId,
          })}
          {...collectionGridProps('scopeNodes')}
          onDeleteRows={handleGridDeleteRows}
          deleteConfirm={{
            title: '批量删除范围项',
            description: (count) =>
              `确认删除选中的 ${count} 个范围项吗？每个范围项的子项会一并删除，删除后可在表格内按 Ctrl+Z 撤销。`,
          }}
          emptyText="还没有范围项，点击下方“新增一行”添加"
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
                onChange={(event) =>
                  setForm({ ...form, status: event.target.value as ScopeStatus })
                }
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
                source="both"
                allowCreate
              />
            </Field>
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
                    {deliverableMap.get(item.id)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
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
