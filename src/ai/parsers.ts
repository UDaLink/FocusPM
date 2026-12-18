export interface ParsedFile {
  name: string
  kind: 'document' | 'spreadsheet' | 'text' | 'image'
  text?: string
  imageDataUrl?: string
  truncated?: boolean
}

export const MAX_TEXT_LENGTH = 60000

export const SUPPORTED_EXTENSIONS = [
  'pdf',
  'docx',
  'xlsx',
  'xls',
  'csv',
  'md',
  'txt',
  'json',
  'png',
  'jpg',
  'jpeg',
] as const

export const UPLOAD_ACCEPT =
  '.pdf,.docx,.xlsx,.xls,.csv,.md,.txt,.json,.png,.jpg,.jpeg'

export const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg'])

export function fileExtension(name: string): string {
  return name.split('.').pop()?.toLowerCase() ?? ''
}

function truncateText(text: string): { text: string; truncated: boolean } {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  if (normalized.length <= MAX_TEXT_LENGTH) return { text: normalized, truncated: false }
  return {
    text: `${normalized.slice(0, MAX_TEXT_LENGTH)}\n\n（内容较长，已截断，仅保留前 ${MAX_TEXT_LENGTH} 个字符）`,
    truncated: true,
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}

async function parsePdf(buffer: ArrayBuffer): Promise<string> {
  const pdfjsLib = await import('pdfjs-dist')
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) })
  const doc = await loadingTask.promise
  const pages: string[] = []
  const pageCount = Math.min(doc.numPages, 200)
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
    const page = await doc.getPage(pageNumber)
    const content = await page.getTextContent()
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) pages.push(`--- 第 ${pageNumber} 页 ---\n${text}`)
  }
  await loadingTask.destroy()
  return pages.join('\n\n')
}

async function parseDocx(buffer: ArrayBuffer): Promise<string> {
  const mammoth = await import('mammoth')
  const result = await mammoth.extractRawText({ arrayBuffer: buffer })
  return result.value
}

async function parseSpreadsheet(buffer: ArrayBuffer): Promise<string> {
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheets: string[] = []
  for (const sheetName of workbook.SheetNames.slice(0, 30)) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const csv = XLSX.utils.sheet_to_csv(sheet)
    if (csv.trim()) sheets.push(`## 工作表：${sheetName}\n${csv}`)
  }
  return sheets.join('\n\n')
}

export async function parseUploadedFile(file: File): Promise<ParsedFile> {
  const ext = fileExtension(file.name)
  if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(`不支持的文件格式：.${ext || '未知'}（支持 ${UPLOAD_ACCEPT.replaceAll(',', ' ')}）`)
  }

  if (IMAGE_EXTENSIONS.has(ext)) {
    return {
      name: file.name,
      kind: 'image',
      imageDataUrl: await readAsDataUrl(file),
    }
  }

  if (ext === 'pdf') {
    const extracted = await parsePdf(await file.arrayBuffer())
    const { text, truncated } = truncateText(extracted)
    if (!text) {
      throw new Error('该 PDF 没有可提取的文字（可能是扫描件），可改用图片方式上传识别')
    }
    return { name: file.name, kind: 'document', text, truncated }
  }

  if (ext === 'docx') {
    const extracted = await parseDocx(await file.arrayBuffer())
    const { text, truncated } = truncateText(extracted)
    if (!text) throw new Error('Word 文档中没有可提取的文字')
    return { name: file.name, kind: 'document', text, truncated }
  }

  if (ext === 'xlsx' || ext === 'xls') {
    const extracted = await parseSpreadsheet(await file.arrayBuffer())
    const { text, truncated } = truncateText(extracted)
    if (!text) throw new Error('表格中没有可读取的内容')
    return { name: file.name, kind: 'spreadsheet', text, truncated }
  }

  // csv / md / txt / json
  const raw = await file.text()
  const { text, truncated } = truncateText(raw)
  if (!text) throw new Error('文件内容为空')
  return { name: file.name, kind: 'text', text, truncated }
}