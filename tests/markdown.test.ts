import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '@/components/ui/Markdown'

describe('Markdown 渲染', () => {
  it('转义 HTML，防止 XSS 注入', () => {
    const html = renderMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)>')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&lt;img')
  })

  it('渲染标题、加粗、行内代码与链接', () => {
    const html = renderMarkdown('## 标题\n\n这是 **重点** 和 `code`，见 [文档](https://example.com/a)')
    expect(html).toContain('<h2>标题</h2>')
    expect(html).toContain('<strong>重点</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<a href="https://example.com/a" target="_blank" rel="noreferrer noopener">文档</a>')
  })

  it('只允许 http/https 链接协议', () => {
    const html = renderMarkdown('[恶意](javascript:alert(1))')
    expect(html).not.toContain('href="javascript:')
  })

  it('渲染无序列表、有序列表与任务列表', () => {
    const html = renderMarkdown('- [ ] 待办\n- [x] 已完成\n\n1. 第一步\n2. 第二步')
    expect(html).toContain('<li>☐ 待办</li>')
    expect(html).toContain('<li>☑ 已完成</li>')
    expect(html).toContain('<ol>')
  })

  it('渲染表格与代码块', () => {
    const html = renderMarkdown('| 列一 | 列二 |\n| --- | --- |\n| a | b |\n\n```ts\nconst x = 1\n```')
    expect(html).toContain('<table>')
    expect(html).toContain('<th>列一</th>')
    expect(html).toContain('<td>b</td>')
    expect(html).toContain('data-lang="ts"')
    expect(html).toContain('const x = 1')
  })
})