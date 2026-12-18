import { useMemo } from 'react'
import { cn } from '@/lib/utils'

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function inline(text: string): string {
  let result = escapeHtml(text)
  result = result.replace(/`([^`]+)`/g, '<code>$1</code>')
  result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  result = result.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>',
  )
  return result
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  return trimmed.split('|').map((cell) => cell.trim())
}

/** 轻量 Markdown → HTML（所有内容先转义，再按有限语法渲染，避免 XSS） */
export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    // 代码块
    if (/^\s*```/.test(line)) {
      const language = line.trim().replace(/^```/, '').trim()
      const codeLines: string[] = []
      index++
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        codeLines.push(lines[index])
        index++
      }
      index++
      html.push(
        `<pre><code${language ? ` data-lang="${escapeHtml(language)}"` : ''}>${escapeHtml(codeLines.join('\n'))}</code></pre>`,
      )
      continue
    }

    if (!line.trim()) {
      index++
      continue
    }

    const heading = line.match(/^(#{1,3})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      index++
      continue
    }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      html.push('<hr/>')
      index++
      continue
    }

    // 表格
    if (line.includes('|') && index + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[index + 1])) {
      const headerCells = splitTableRow(line)
      index += 2
      const rows: string[][] = []
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(splitTableRow(lines[index]))
        index++
      }
      const thead = `<thead><tr>${headerCells.map((cell) => `<th>${inline(cell)}</th>`).join('')}</tr></thead>`
      const tbody = `<tbody>${rows
        .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
        .join('')}</tbody>`
      html.push(`<table>${thead}${tbody}</table>`)
      continue
    }

    // 引用
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ''))
        index++
      }
      html.push(`<blockquote>${quoteLines.map((item) => inline(item)).join('<br/>')}</blockquote>`)
      continue
    }

    // 无序列表（含任务列表）
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        let content = lines[index].replace(/^\s*[-*+]\s+/, '')
        content = content.replace(/^\[x\]\s*/i, '☑ ').replace(/^\[ \]\s*/, '☐ ')
        items.push(`<li>${inline(content)}</li>`)
        index++
      }
      html.push(`<ul>${items.join('')}</ul>`)
      continue
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        items.push(`<li>${inline(lines[index].replace(/^\s*\d+\.\s+/, ''))}</li>`)
        index++
      }
      html.push(`<ol>${items.join('')}</ol>`)
      continue
    }

    // 段落
    const paragraphLines: string[] = [line]
    index++
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,3})\s+|^\s*```|^\s*[-*+]\s+|^\s*\d+\.\s+|^\s*>\s?|^(-{3,}|\*{3,})\s*$/.test(lines[index])
    ) {
      paragraphLines.push(lines[index])
      index++
    }
    html.push(`<p>${paragraphLines.map((item) => inline(item)).join('<br/>')}</p>`)
  }

  return html.join('\n')
}

export function Markdown({ content, className }: { content: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(content), [content])
  return <div className={cn('md-content', className)} dangerouslySetInnerHTML={{ __html: html }} />
}