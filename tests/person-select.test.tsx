import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PersonSelect } from '@/components/PersonSelect'
import { db } from '@/db/db'
import { createRecord } from '@/db/repo'
import type { PersonSource } from '@/types/models'

function Harness({
  source,
  allowCreate = true,
}: {
  source: PersonSource | 'both'
  allowCreate?: boolean
}) {
  const [value, setValue] = useState<string | null>(null)
  return (
    <div>
      <PersonSelect value={value} onChange={setValue} source={source} allowCreate={allowCreate} />
      <span data-testid="value">{value ?? 'none'}</span>
    </div>
  )
}

beforeEach(async () => {
  for (const table of db.tables) {
    await table.clear()
  }
  await createRecord('resources', {
    name: '张三',
    organization: '华能集团',
    title: '实施经理',
    phone: '13800001111',
    email: 'zhangsan@example.com',
  })
  await createRecord('resources', {
    name: '李四',
    organization: '华能集团',
    title: '开发工程师',
    phone: '13900002222',
    email: '',
  })
  await createRecord('resources', {
    name: '赵六',
    organization: '乙方',
    title: '',
    phone: '',
    email: '',
  })
  await createRecord('customers', {
    name: '王五',
    organization: '城投公司',
    title: '甲方负责人',
    phone: '',
    email: '',
  })
})

describe('PersonSelect 模糊搜索下拉', () => {
  it('资源中心来源只显示资源档案，支持单位/拼音筛选、回车选中并回显', async () => {
    const user = userEvent.setup()
    render(<Harness source="resource" />)
    const input = screen.getByRole('combobox')
    await user.click(input)
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(4)) // 3 人 + 新建入口
    expect(screen.getByText('张三')).toBeInTheDocument()
    expect(screen.getByText('李四')).toBeInTheDocument()
    expect(screen.queryByText('王五')).not.toBeInTheDocument()

    await user.type(input, '华能')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3)) // 两人 + 新建入口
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

  it('两边可选时显示来源标识，选中客户档案会在回显中带来源', async () => {
    const user = userEvent.setup()
    render(<Harness source="both" />)
    const input = screen.getByRole('combobox')
    await user.click(input)
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(6)) // 4 人 + 2 个新建入口
    expect(screen.getAllByText('资源').length).toBeGreaterThan(0)
    expect(screen.getAllByText('客户').length).toBeGreaterThan(0)

    await user.type(input, '城投')
    await waitFor(() => expect(screen.getByText('王五')).toBeInTheDocument())
    expect(screen.queryByText('张三')).not.toBeInTheDocument()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByTestId('value').textContent).not.toBe('none'))
    expect(screen.getByRole('combobox')).toHaveValue('王五（城投公司） · 客户')
  })

  it('两边可选且无匹配时提供两个新建入口，按所选中心保存并自动选用', async () => {
    const user = userEvent.setup()
    render(<Harness source="both" />)
    const input = screen.getByRole('combobox')
    await user.click(input)
    await user.type(input, '孙七')
    await waitFor(() => expect(screen.getByText('未找到匹配档案')).toBeInTheDocument())
    expect(screen.getByRole('option', { name: /新建到资源中心“孙七”/ })).toBeInTheDocument()
    const createCustomerOption = screen.getByRole('option', { name: /新建到客户中心“孙七”/ })
    await user.click(createCustomerOption)
    expect(screen.queryByRole('option')).not.toBeInTheDocument()

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('新建到客户中心')).toBeInTheDocument()
    expect(screen.getByDisplayValue('孙七')).toBeInTheDocument()
    const inputs = dialog.querySelectorAll('input')
    await user.type(inputs[1], '新客户单位')
    await user.click(screen.getByRole('button', { name: '保存并选用' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() =>
      expect(screen.getByRole('combobox')).toHaveValue('孙七（新客户单位） · 客户'),
    )
    expect(screen.getByTestId('value').textContent).not.toBe('none')
    expect((await db.customers.toArray()).some((person) => person.name === '孙七')).toBe(true)
    expect((await db.resources.toArray()).some((person) => person.name === '孙七')).toBe(false)
  })

  it('allowCreate 为 false 时仅显示无匹配提示，不出现新建入口', async () => {
    const user = userEvent.setup()
    render(<Harness source="resource" allowCreate={false} />)
    await user.click(screen.getByRole('combobox'))
    await user.type(screen.getByRole('combobox'), '不存在')
    await waitFor(() => expect(screen.getByText('未找到匹配档案')).toBeInTheDocument())
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /新建/ })).not.toBeInTheDocument()
  })
})
