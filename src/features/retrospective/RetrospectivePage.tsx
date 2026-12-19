import { useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Button,
  ConfirmDialog,
  Field,
  Modal,
  PageHeader,
  Select,
  Textarea,
} from '@/components/ui'
import { SpreadsheetGrid } from '@/components/grid/SpreadsheetGrid'
import { collectionGridProps, deleteRowsWithUndo } from '@/components/grid/collection'
import { CustomFieldsForm } from '@/components/grid/CustomFieldControls'
import { useCustomFieldForm, useCustomFields } from '@/components/grid/useCustomFields'
import type { SpreadsheetColumn, SpreadsheetGridHandle } from '@/components/grid/types'
import { useLiveRecords } from '@/db/hooks'
import { createRecord, deleteRecord, updateRecord } from '@/db/repo'
import { fmtDateTime } from '@/lib/utils'
import type { Retrospective } from '@/types/models'

interface RetroForm {
  good: string
  bad: string
  improvements: string
  reusable: string
}

const EMPTY: RetroForm = { good: '', bad: '', improvements: '', reusable: '' }

function applyRetroTemplate(content: string): Partial<RetroForm> {
  const result: Partial<RetroForm> = {}
  const sections = content.split(/^##\s+/m).filter((section) => section.trim())
  for (const section of sections) {
    const [heading, ...rest] = section.split('\n')
    const body = rest.join('\n').trim()
    const title = heading.trim()
    if (/好|亮点|成功/.test(title)) result.good = body
    else if (/坑|不足|问题|失败/.test(title)) result.bad = body
    else if (/改进|行动|措施/.test(title)) result.improvements = body
    else if (/复用|经验|沉淀/.test(title)) result.reusable = body
  }
  return result
}

export default function RetrospectivePage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const retrospectives = useLiveRecords('retrospectives', projectId)
  const templates = useLiveRecords('templates')
  const retroTemplates = templates.filter((template) => template.category === 'retrospective')
  const gridRef = useRef<SpreadsheetGridHandle | null>(null)
  const cf = useCustomFields({ family: 'retrospectives', projectId })
  const cfForm = useCustomFieldForm(cf.fields)

  const rows = useMemo(
    () => [...retrospectives].sort((a, b) => b.updatedAt - a.updatedAt),
    [retrospectives],
  )

  const [editing, setEditing] = useState<Retrospective | null>(null)
  const [form, setForm] = useState<RetroForm>(EMPTY)
  const [modalOpen, setModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [templateId, setTemplateId] = useState('')
  const [deleting, setDeleting] = useState<Retrospective | null>(null)

  const openEdit = (retro: Retrospective) => {
    setEditing(retro)
    cfForm.start(retro)
    setForm({
      good: retro.good,
      bad: retro.bad,
      improvements: retro.improvements,
      reusable: retro.reusable,
    })
    setModalOpen(true)
  }

  const handleTemplate = (id: string) => {
    setTemplateId(id)
    const template = retroTemplates.find((item) => item.id === id)
    if (!template) return
    const parsed = applyRetroTemplate(template.content)
    const target = rows[0] ?? null
    setEditing(target)
    cfForm.start(target ?? undefined)
    const base: RetroForm = target
      ? { good: target.good, bad: target.bad, improvements: target.improvements, reusable: target.reusable }
      : { ...EMPTY }
    if (Object.keys(parsed).length === 0) {
      setForm({ ...base, good: base.good ? `${base.good}\n\n${template.content}` : template.content })
    } else {
      setForm({
        good: parsed.good ?? base.good,
        bad: parsed.bad ?? base.bad,
        improvements: parsed.improvements ?? base.improvements,
        reusable: parsed.reusable ?? base.reusable,
      })
    }
    setModalOpen(true)
    setTemplateId('')
  }

  const handleSave = async () => {
    const customError = cfForm.validate()
    if (customError) {
      toast.error(customError)
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await updateRecord('retrospectives', editing.id, {
          ...form,
          customValues: cfForm.build(editing),
        })
        toast.success('复盘已更新')
      } else {
        await createRecord('retrospectives', {
          ...form,
          projectId,
          customValues: cfForm.build(),
        })
        toast.success('复盘已创建')
      }
      setModalOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const columns: SpreadsheetColumn<Retrospective>[] = [
    { id: 'good', header: '做得好的地方', width: 300, type: 'textarea' },
    { id: 'bad', header: '踩坑 / 不足', width: 300, type: 'textarea' },
    { id: 'improvements', header: '改进措施', width: 300, type: 'textarea' },
    { id: 'reusable', header: '可复用经验', width: 300, type: 'textarea' },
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
      width: 84,
      readOnly: true,
      sortable: false,
      hideable: false,
      render: (_value, row) => (
        <div className="flex items-center gap-0.5">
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
      <PageHeader
        title="项目复盘"
        description={
          rows[0]
            ? `最近保存：${fmtDateTime(rows[0].updatedAt)} · 可直接在表格中编辑，自动保存`
            : '项目结束或阶段性节点花 10 分钟复盘，沉淀可复用经验；可直接在表格中填写'
        }
        actions={
          <div className="flex items-center gap-2">
            {retroTemplates.length > 0 && (
              <Select
                value={templateId}
                onChange={(event) => handleTemplate(event.target.value)}
                className="w-40"
              >
                <option value="">套用复盘模板…</option>
                {retroTemplates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            )}
            <Button variant="primary" onClick={() => gridRef.current?.addRow()}>
              <Plus className="h-3.5 w-3.5" />
              新建复盘
            </Button>
          </div>
        }
      />

      <SpreadsheetGrid<Retrospective>
        tableId={`project:${projectId}:retrospectives`}
        gridRef={gridRef}
        rows={rows}
        getRowId={(row) => row.id}
        columns={columns}
        customColumns={cf.binding}
        exportName="项目复盘"
        createDefaults={() => ({ ...EMPTY })}
        normalizeCreate={(draft) => ({
          good: draft.good ?? '',
          bad: draft.bad ?? '',
          improvements: draft.improvements ?? '',
          reusable: draft.reusable ?? '',
          projectId,
        })}
        {...collectionGridProps('retrospectives')}
        onDeleteRows={async (selected) => deleteRowsWithUndo('retrospectives', selected)}
        deleteConfirm={{
          title: '批量删除复盘',
          description: (count) => `确认删除选中的 ${count} 条复盘记录吗？删除后可在表格内按 Ctrl+Z 撤销。`,
        }}
        emptyText="还没有复盘记录，点击下方“新增一行”开始填写"
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? '编辑复盘' : '新建复盘'}
        size="lg"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>取消</Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 lg:grid-cols-2">
          {(
            [
              { key: 'good', label: '1. 做得好的地方', placeholder: '哪些做法有效？哪些协作顺畅？' },
              { key: 'bad', label: '2. 踩坑 / 不足', placeholder: '哪些环节出了问题？根因是什么？' },
              { key: 'improvements', label: '3. 改进措施', placeholder: '下次如何避免？具体改什么、谁来改？' },
              { key: 'reusable', label: '4. 可复用经验', placeholder: '沉淀为 checklist、模板或方法，下次直接套用' },
            ] as Array<{ key: keyof RetroForm; label: string; placeholder: string }>
          ).map((field) => (
            <Field key={field.key} label={field.label}>
              <Textarea
                rows={7}
                value={form[field.key]}
                onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.value }))}
                placeholder={field.placeholder}
              />
            </Field>
          ))}
          <div className="lg:col-span-2">
            <CustomFieldsForm fields={cf.fields} values={cfForm.values} onChange={cfForm.setValue} />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="删除复盘"
        description="确定删除这条复盘记录吗？"
        confirmText="删除"
        danger
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (deleting) await deleteRecord('retrospectives', deleting.id)
          setDeleting(null)
        }}
      />
    </div>
  )
}
