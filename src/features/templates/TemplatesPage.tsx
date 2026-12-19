import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Copy, FileText, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { useLiveRecords } from '@/db/hooks'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { TEMPLATE_CATEGORY_OPTIONS, optionLabel, optionTone } from '@/lib/constants'
import { fmtDate } from '@/lib/utils'
import type { Template, TemplateCategory } from '@/types/models'

const EMPTY = { name: '', category: 'meeting' as TemplateCategory, content: '' }

export default function TemplatesPage() {
  const templates = useLiveRecords('templates')
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'all' | TemplateCategory>('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Template | null>(null)
  const [form, setForm] = useState(EMPTY)
  const [deleting, setDeleting] = useState<Template | null>(null)

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return [...templates]
      .filter((template) => {
        if (categoryFilter !== 'all' && template.category !== categoryFilter) return false
        if (!keyword) return true
        return `${template.name} ${template.content}`.toLowerCase().includes(keyword)
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }, [templates, search, categoryFilter])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY)
    setModalOpen(true)
  }

  const openEdit = (template: Template) => {
    setEditing(template)
    setForm({ name: template.name, category: template.category, content: template.content })
    setModalOpen(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error('请填写模板名称')
      return
    }
    try {
      if (editing) {
        await updateRecord('templates', editing.id, { ...form, name: form.name.trim() })
        toast.success('模板已更新')
      } else {
        await createRecord('templates', { ...form, name: form.name.trim() })
        toast.success('模板已创建')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    }
  }

  const copyContent = (template: Template) => {
    void navigator.clipboard
      .writeText(template.content)
      .then(() => toast.success('模板内容已复制'))
      .catch(() => toast.error('复制失败'))
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="搜索模板…"
          className="w-full sm:w-60"
        />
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
        <Button variant="primary" onClick={openCreate}>
          <Plus className="h-3.5 w-3.5" />
          新建模板
        </Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title={templates.length === 0 ? '还没有模板' : '没有匹配的模板'}
          description="把常用的会议纪要、复盘提纲存成模板，下次直接套用。"
          action={
            templates.length === 0 ? (
              <Button variant="primary" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" />
                新建模板
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((template) => (
            <article
              key={template.id}
              className="group flex flex-col rounded-lg border border-slate-200 bg-white p-3.5 transition-shadow hover:shadow-sm dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {template.name}
                  </h3>
                  <div className="mt-1 flex items-center gap-2">
                    <Badge tone={optionTone(TEMPLATE_CATEGORY_OPTIONS, template.category)}>
                      {optionLabel(TEMPLATE_CATEGORY_OPTIONS, template.category)}
                    </Badge>
                    <span className="text-[11px] text-slate-400">
                      更新于 {fmtDate(new Date(template.updatedAt).toISOString())}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="复制内容"
                    aria-label="复制内容"
                    onClick={() => copyContent(template)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="编辑"
                    aria-label="编辑"
                    onClick={() => openEdit(template)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="删除"
                    aria-label="删除"
                    onClick={() => setDeleting(template)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <pre className="mt-3 line-clamp-5 flex-1 overflow-hidden whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {template.content || '（空模板）'}
              </pre>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑模板' : '新建模板'}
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
            <Field label="模板名称" required className="sm:col-span-2">
              <Input
                autoFocus
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </Field>
            <Field label="分类">
              <Select
                value={form.category}
                onChange={(event) =>
                  setForm({ ...form, category: event.target.value as TemplateCategory })
                }
              >
                {TEMPLATE_CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field
            label="模板内容"
            hint="支持 Markdown；复盘模板中使用「## 做得好的地方」等二级标题可自动对应到复盘字段"
          >
            <Textarea
              rows={12}
              value={form.content}
              onChange={(event) => setForm({ ...form, content: event.target.value })}
              className="font-mono text-xs"
            />
          </Field>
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
