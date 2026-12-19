import { describe, expect, it, beforeAll } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '@/App'
import { db } from '@/db/db'

beforeAll(async () => {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    })
  }
  for (const table of db.tables) {
    await table.clear()
  }
})

describe('应用冒烟渲染', () => {
  it('首屏渲染工作台与全局导航', async () => {
    render(<App />)
    await waitFor(
      () => {
        expect(screen.getAllByText('工作台').length).toBeGreaterThan(0)
      },
      { timeout: 10000 },
    )
    expect(screen.getByText('项目中心')).toBeInTheDocument()
    expect(screen.getByText('资源中心')).toBeInTheDocument()
    expect(screen.getByText('客户中心')).toBeInTheDocument()
    expect(screen.getByText('资料中心')).toBeInTheDocument()
    expect(screen.queryByText('资料管理')).not.toBeInTheDocument()
    expect(screen.getByText('系统管理')).toBeInTheDocument()
  })

  it('资料中心为一级导航，并在页面内切换归档库与模板库', async () => {
    window.history.pushState({}, '', '/archive')
    render(<App />)

    await waitFor(
      () => {
        expect(screen.getByRole('heading', { name: '资料中心' })).toBeInTheDocument()
      },
      { timeout: 10000 },
    )

    expect(screen.getByRole('link', { name: '资料中心' })).toBeInTheDocument()
    expect(screen.queryByText('资料管理')).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '资料中心视图' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '归档库' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '资料中心' })).toHaveClass('bg-blue-50')
    expect(screen.getByRole('button', { name: /登记链接/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: '模板库' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /新建模板/ })).toBeInTheDocument()
    })
    expect(screen.getByRole('link', { name: '模板库' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '资料中心' })).toHaveClass('bg-blue-50')
    expect(screen.getByRole('heading', { name: '资料中心' })).toBeInTheDocument()
  })
})
