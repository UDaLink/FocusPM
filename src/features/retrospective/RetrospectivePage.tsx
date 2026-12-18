import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { BookOpenCheck, Save } from 'lucide-react'
import { Button, Card, Field, PageHeader, Select, Textarea } from '@/components/ui'
import { useLiveRecords } from '@/db/hooks'
import { createRecord, updateRecord } from '@/db/repo'
import { fmtDateTime } from '@/lib/utils'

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
  const retro = useMemo(
    () => [...retrospectives].sort((a, b) => b.updatedAt - a.updatedAt)[0],
    [retrospectives],
  )

  const [form, setForm] = useState<RetroForm>(EMPTY)
  const [initializedId, setInitializedId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [templateId, setTemplateId] = useState('')

  useEffect(() => {
    if (retro && retro.id !== initializedId) {
      setForm({
        good: retro.good,
        bad: retro.bad,
        improvements: retro.improvements,
        reusable: retro.reusable,
      })
      setInitializedId(retro.id)
    }
    if (!retro && initializedId !== 'none') {
      setForm(EMPTY)
      setInitializedId('none')
    }
  }, [retro, initializedId])

  const dirty = retro
    ? retro.good !== form.good ||
      retro.bad !== form.bad ||
      retro.improvements !== form.improvements ||
      retro.reusable !== form.reusable
    : Object.values(form).some((value) => value.trim())

  const handleTemplate = (id: string) => {
    setTemplateId(id)
    const template = retroTemplates.find((item) => item.id === id)
    if (!template) return
    const parsed = applyRetroTemplate(template.content)
    if (Object.keys(parsed).length === 0) {
      setForm((prev) => ({ ...prev, good: prev.good ? `${prev.good}\n\n${template.content}` : template.content }))
      return
    }
    setForm((prev) => ({
      good: parsed.good ?? prev.good,
      bad: parsed.bad ?? prev.bad,
      improvements: parsed.improvements ?? prev.improvements,
      reusable: parsed.reusable ?? prev.reusable,
    }))
    toast.success(`已套用模板「${template.name}」`)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      if (retro) {
        await updateRecord('retrospectives', retro.id, form)
      } else {
        await createRecord('retrospectives', { ...form, projectId })
      }
      toast.success('复盘已保存')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const fields: Array<{ key: keyof RetroForm; label: string; placeholder: string }> = [
    { key: 'good', label: '做得好的地方', placeholder: '哪些做法有效？哪些协作顺畅？' },
    { key: 'bad', label: '踩坑 / 不足', placeholder: '哪些环节出了问题？根因是什么？' },
    { key: 'improvements', label: '改进措施', placeholder: '下次如何避免？具体改什么、谁来改？' },
    { key: 'reusable', label: '可复用经验', placeholder: '沉淀为 checklist、模板或方法，下次直接套用' },
  ]

  return (
    <div>
      <PageHeader
        title="项目复盘"
        description={retro ? `最近保存：${fmtDateTime(retro.updatedAt)}` : '项目结束或阶段性节点花 10 分钟复盘，沉淀可复用经验'}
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
            <Button variant="primary" disabled={saving || !dirty} onClick={() => void handleSave()}>
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中…' : retro ? '保存复盘' : '创建复盘'}
            </Button>
          </div>
        }
      />

      <Card className="p-2">
        {retro && (
          <div className="mb-1 flex items-center gap-1.5 px-3 pt-2 text-xs text-slate-400">
            <BookOpenCheck className="h-3.5 w-3.5" />
            本项目已有复盘记录，修改后记得保存
          </div>
        )}
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 p-3 lg:grid-cols-2">
          {fields.map((field, index) => (
            <Field key={field.key} label={`${index + 1}. ${field.label}`}>
              <Textarea
                rows={7}
                value={form[field.key]}
                onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.value }))}
                placeholder={field.placeholder}
              />
            </Field>
          ))}
        </div>
      </Card>
    </div>
  )
}