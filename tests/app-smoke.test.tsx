import { describe, expect, it, beforeAll } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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
  it('首屏渲染个人工作台与全局导航', async () => {
    render(<App />)
    await waitFor(
      () => {
        expect(screen.getAllByText('个人工作台').length).toBeGreaterThan(0)
      },
      { timeout: 10000 },
    )
    expect(screen.getByText('项目中心')).toBeInTheDocument()
    expect(screen.getByText('人员管理')).toBeInTheDocument()
    expect(screen.getByText('系统管理')).toBeInTheDocument()
  })
})