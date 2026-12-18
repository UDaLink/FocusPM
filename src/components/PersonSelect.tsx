import { useState } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Field, Input, Modal, Select } from '@/components/ui'
import { useLiveRecords } from '@/db/hooks'
import { findOrCreatePerson } from '@/db/repo'
import { cn } from '@/lib/utils'

/** 人员下拉选择：从全局人员库选人；allowCreate 时支持直接新建并自动去重 */
export function PersonSelect({
  value,
  onChange,
  allowCreate = false,
  className,
  placeholder = '未指定',
}: {
  value: string | null
  onChange: (personId: string | null) => void
  allowCreate?: boolean
  className?: string
  placeholder?: string
}) {
  const people = useLiveRecords('people')
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ name: '', organization: '', title: '', phone: '', email: '' })
  const sorted = [...people].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))

  const handleCreate = async () => {
    if (!form.name.trim()) {
      toast.error('请填写姓名')
      return
    }
    const person = await findOrCreatePerson(form)
    onChange(person.id)
    setCreateOpen(false)
    setForm({ name: '', organization: '', title: '', phone: '', email: '' })
    toast.success('已选用人员')
  }

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <Select
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
        className="min-w-0 flex-1"
      >
        <option value="">{placeholder}</option>
        {sorted.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name}
            {person.organization ? `（${person.organization}）` : ''}
          </option>
        ))}
      </Select>
      {allowCreate && (
        <Button
          variant="secondary"
          size="icon"
          title="新建人员"
          aria-label="新建人员"
          onClick={() => setCreateOpen(true)}
        >
          <Plus className="h-3.5 w-3.5" />
        </Button>
      )}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建人员"
        description="保存后自动加入全局人员管理；同名且单位/电话/邮箱相同的人会自动复用"
        size="sm"
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void handleCreate()}>
              保存并选用
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="姓名" required>
            <Input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="单位 / 部门">
              <Input
                value={form.organization}
                onChange={(event) => setForm({ ...form, organization: event.target.value })}
              />
            </Field>
            <Field label="岗位">
              <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
            </Field>
            <Field label="电话">
              <Input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
            </Field>
            <Field label="邮箱">
              <Input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  )
}