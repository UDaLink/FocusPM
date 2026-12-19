import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { collectionGridProps, deleteRowsWithUndo } from '@/components/grid/collection'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords } from '@/db/hooks'
import { deleteRecord, updateRecord } from '@/db/repo'
import { TEMPLATE_CATEGORY_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import { fmtDateTime } from '@/lib/utils'
import type { Template, TemplateCategory } from '@/types/models'

export default function TemplatesPage() {
  const templates = useLiveRecords('templates')
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'templates' })
  const cfForm = useCustomFieldForm(cf.fields)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | TemplateCategory>('all')
  const [editing, setEditing] = useState<Template | null>(null)
  const [form, setForm] = useState({ name: '', category: 'meeting' as TemplateCategory, content: '' })
  const [deleting, setDeleting] = useState<Template | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return [...templates]
      .filter((template) => {
        if (categoryFilter !== 'all' && template.category !== categoryFilter) return false
        if (!keyword) return true
        return (
          `${template.name} ${template.content}`.toLowerCase().includes(keyword) ||
          cf.matchesSearch(template, keyword)
        )
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }, [templates, search, categoryFilter, cf])

  const openEdit = (template: Template) => {
    setEditing(template)
    cfForm.start(template)
    setForm({ name: template.name, category: template.category, content: template.content })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!form.name.trim()) {
      toast.error('请填写模板名称')
      return
    }
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    await updateRecord('templates', editing.id, {
      ...form,
      name: form.name.trim(),
      customValues: cfForm.build(editing),
    })
    toast.success('模板已更新')
    setEditing(null)
  }

  const copyContent = (template: Template) => {
    void navigator.clipboard
      .writeText(template.content)
      .then(() => toast.success('模板内容已复制'))
      .catch(() => toast.error('复制失败'))
  }

  const columns: SpreadsheetColumn<Template>[] = [
    {
      id: 'name',
      header: '模板名称',
      width: 220,
      required: true,
      render: (value) => <span className="truncate font-medium text-slate-800 dark:text-slate-100">{String(value ?? '')}</span>,
    },
    {
      id: 'category',
      header: '分类',
      width: 110,
      type: 'select',
      options: TEMPLATE_CATEGORY_OPTIONS,
      required: true,
      render: (value) => (
        <Badge tone={optionTone(TEMPLATE_CATEGORY_OPTIONS, value as TemplateCategory)}>
          {optionLabel(TEMPLATE_CATEGORY_OPTIONS, value as string)}
        </Badge>
      ),
    },
    { id: 'content', header: '模板内容', width: 420, type: 'textarea' },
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
      render: (_value, row) => (
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" title="复制内容" aria-label="复制内容" onClick={() => copyContent(row)}>
            <Copy className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="详情编辑" aria-label="编辑" onClick={() => openEdit(row)}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" title="删除" aria-label="删除" onClick={() => setDeleting(row)}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder="搜索模板…" className="w-full sm:w-60" />
        <Select
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.target.value as 'all' | TemplateCategory)}
          className="w-32"
        >
          <option value="all">全部分类</option>
          {TEMPLATE_CATEGORY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        <span className="ml-auto text-xs text-slate-400">共 {filtered.length} 个模板</span>
        <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
          <Plus className="h-3.5 w-3.5" />
          新建模板
        </Button>
      </div>

      <SpreadsheetGrid<Template>
        tableId="templates:all"
        gridRef={gridRef}
        rows={filtered}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="模板库"
        createDefaults={() => ({ name: '', category: 'meeting', content: '' })}
        normalizeCreate={(draft) => ({ ...draft, name: draft.name.trim(), content: draft.content ?? '' })}
        {...collectionGridProps('templates')}
        onDeleteRows={async (rows) => deleteRowsWithUndo('templates', rows)}
        deleteConfirm={{
          title: '批量删除模板',
          description: (count) => `确认删除选中的 ${count} 个模板吗？已套用模板创建的内容不受影响，删除后可撤销。`,
        }}
        emptyText="还没有模板，点击下方“新增一行”创建"
      />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="编辑模板"
        size="md"
        footer={
          <>
            <Button onClick={() => setEditing(null)}>取消</Button>
            <Button variant="primary" onClick={() => void handleSave()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="模板名称" required className="sm:col-span-2">
              <Input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
            <Field label="分类">
              <Select
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value as TemplateCategory })}
              >
                {TEMPLATE_CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="模板内容" hint="支持 Markdown；复盘模板中使用「## 做得好的地方」等二级标题可自动对应到复盘字段">
            <Textarea
              rows={12}
              value={form.content}
              onChange={(event) => setForm({ ...form, content: event.target.value })}
              className="font-mono text-xs"
            />
          </Field>
          <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除模板"
        description="确定删除这个模板吗？已套用模板创建的内容不受影响。"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('templates', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
