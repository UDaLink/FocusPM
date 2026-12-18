import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PersonSelect } from '@/components/PersonSelect'
import { db } from '@/db/db'
import { createRecord } from '@/db/repo'

function Harness({ allowCreate = true }: { allowCreate?: boolean }) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <div>
      <PersonSelect value={value} onChange={setValue} allowCreate={allowCreate} />
      <span data-testid="value">{value ?? 'none'}</span>
    </div>
  )
}

beforeEach(async () => {
  for (const table of db.tables) {
    await table.clear()
  }
  await createRecord('people', {
    name: '张三',
    organization: '华能集团',
    title: '实施经理',
    phone: '13800001111',
    email: 'zhangsan@example.com',
  })
  await createRecord('people', {
    name: '李四',
    organization: '华能集团',
    title: '开发工程师',
    phone: '13900002222',
    email: '',
  })
  await createRecord('people', { name: '王五', organization: '城投公司', title: '甲方负责人', phone: '', email: '' })
})

describe('PersonSelect 模糊搜索下拉', () => {
  it('聚焦显示全部人员，输入单位/拼音可筛选，回车选中并回显', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const input = screen.getByRole('combobox')
    await user.click(input)
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3))
    await user.type(input, '华能')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3)) // 两人 + 新建入口
    expect(screen.getByText('张三')).toBeInTheDocument()
    expect(screen.getByText('李四')).toBeInTheDocument()
    expect(screen.queryByText('王五')).not.toBeInTheDocument()

    await user.clear(input)
    await user.type(input, 'zs')
    await waitFor(() => expect(screen.getByText('张三')).toBeInTheDocument())
    await waitFor(() => expect(screen.queryByText('李四')).not.toBeInTheDocument())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByTestId('value').textContent).not.toBe('none'))
    expect(screen.getByRole('combobox')).toHaveValue('张三（华能集团）')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })

  it('无匹配时可通过下拉的新建入口预填姓名并保存后自动选用', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const input = screen.getByRole('combobox')
    await user.click(input)
    await user.type(input, '赵六')
    await waitFor(() => expect(screen.getByText('未找到匹配人员')).toBeInTheDocument())
    const createOption = screen.getByRole('option', { name: /新建人员“赵六”/ })
    await user.click(createOption)
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(screen.getByDisplayValue('赵六')).toBeInTheDocument()
    // 在新建人员弹窗里补充单位后保存
    const orgInputs = dialog.querySelectorAll('input')
    await user.type(orgInputs[1], '新单位')
    await user.click(screen.getByRole('button', { name: '保存并选用' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('赵六（新单位）'))
    expect(screen.getByTestId('value').textContent).not.toBe('none')
    const saved = (await db.people.toArray()).find((person) => person.name === '赵六')
    expect(saved?.organization).toBe('新单位')
  })

  it('allowCreate 为 false 时仅显示无匹配提示，不出现新建入口', async () => {
    const user = userEvent.setup()
    render(<Harness allowCreate={false} />)
    await user.click(screen.getByRole('combobox'))
    await user.type(screen.getByRole('combobox'), '不存在')
    await waitFor(() => expect(screen.getByText('未找到匹配人员')).toBeInTheDocument())
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新建人员' })).not.toBeInTheDocument()
  })
})
