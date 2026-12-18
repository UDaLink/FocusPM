/**
 * 人员模糊搜索（纯逻辑，可单元测试）。
 *
 * 匹配字段：姓名、单位 / 部门、岗位、电话、邮箱；
 * 姓名额外支持拼音全拼与首字母（pinyin-pro 动态导入，按需加载）。
 */

export interface PersonLike {
  id: string
  name: string
  organization?: string
  title?: string
  phone?: string
  email?: string
}

export interface PinyinCandidate {
  full: string
  initials: string
}

export type PersonField = 'name' | 'organization' | 'title' | 'phone' | 'email'

export type Range = [number, number]

export interface PersonMatch {
  score: number
  ranges: Partial<Record<PersonField, Range[]>>
  pinyinMatched: boolean
}

const CJK_PATTERN = /[\u3400-\u9fff]/
const LATIN_PATTERN = /[a-z]/i

const pinyinCache = new Map<string, PinyinCandidate | null>()

function computeFullPinyin(name: string, pinyinFn: (text: string) => string[]): PinyinCandidate | null {
  const syllables = pinyinFn(name)
    .map((item) => item.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
  if (syllables.length === 0) return null
  return {
    full: syllables.join(''),
    initials: syllables.map((item) => item[0]).join(''),
  }
}

/** 按需加载拼音（首次遇到英文查询时动态导入 pinyin-pro，模块级缓存） */
export async function loadPinyinForNames(names: string[]): Promise<Map<string, PinyinCandidate>> {
  const unique = Array.from(new Set(names))
  const missing = unique.filter((name) => !pinyinCache.has(name) && CJK_PATTERN.test(name))
  if (missing.length > 0) {
    const mod = await import('pinyin-pro')
    const pinyinFn = (text: string) =>
      mod.pinyin(text, { toneType: 'none', type: 'array' }) as unknown as string[]
    for (const name of missing) {
      try {
        pinyinCache.set(name, computeFullPinyin(name, pinyinFn))
      } catch {
        pinyinCache.set(name, null)
      }
    }
  }
  const result = new Map<string, PinyinCandidate>()
  for (const name of unique) {
    const cached = pinyinCache.get(name)
    if (cached) result.set(name, cached)
  }
  return result
}

/** 供测试使用：清空拼音缓存 */
export function clearPinyinCache(): void {
  pinyinCache.clear()
}

export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase()
}

/** 查询是否需要加载拼音（包含英文字母） */
export function queryNeedsPinyin(query: string): boolean {
  return LATIN_PATTERN.test(query)
}

export function findRanges(text: string, token: string): Range[] {
  if (!text || !token) return []
  const lower = text.toLowerCase()
  const ranges: Range[] = []
  let from = 0
  while (from <= lower.length - token.length) {
    const index = lower.indexOf(token, from)
    if (index < 0) break
    ranges.push([index, index + token.length])
    from = index + Math.max(1, token.length)
  }
  return ranges
}

function mergeRanges(ranges: Range[]): Range[] {
  if (ranges.length <= 1) return ranges
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: Range[] = [sorted[0]]
  for (let i = 1; i < sorted.length; i += 1) {
    const last = merged[merged.length - 1]
    const current = sorted[i]
    if (current[0] <= last[1]) last[1] = Math.max(last[1], current[1])
    else merged.push([current[0], current[1]])
  }
  return merged
}

const FIELD_ORDER: PersonField[] = ['name', 'organization', 'title', 'phone', 'email']

function fieldValue(person: PersonLike, field: PersonField): string {
  const value = person[field]
  return typeof value === 'string' ? value : ''
}

/**
 * 判断单个人员是否匹配关键词，并给出排序权重与命中位置（用于高亮）。
 * 多个关键词（空格分隔）需全部命中；拼音匹配只针对姓名。
 */
export function matchPerson(
  person: PersonLike,
  query: string,
  pinyinMap?: Map<string, PinyinCandidate>,
): PersonMatch | null {
  const normalized = normalizeQuery(query)
  if (!normalized) return { score: 0, ranges: {}, pinyinMatched: false }
  const tokens = normalized.split(/\s+/).filter(Boolean)
  const ranges: Partial<Record<PersonField, Range[]>> = {}
  let score = 0
  let pinyinMatched = false

  for (const token of tokens) {
    let tokenScore = 0
    let matched = false

    for (const field of FIELD_ORDER) {
      const value = fieldValue(person, field)
      if (!value) continue
      const lower = value.toLowerCase()
      if (!lower.includes(token)) continue
      matched = true
      const found = findRanges(value, token)
      ranges[field] = mergeRanges([...(ranges[field] ?? []), ...found])
      const fieldScore =
        field === 'name'
          ? lower.startsWith(token)
            ? 120
            : 90
          : field === 'organization' || field === 'title'
            ? 45
            : 30
      tokenScore = Math.max(tokenScore, fieldScore)
    }

    if (!matched && pinyinMap) {
      const candidate = pinyinMap.get(person.name)
      if (candidate) {
        const full = candidate.full
        const initials = candidate.initials
        if (initials.includes(token) || full.includes(token)) {
          matched = true
          pinyinMatched = true
          if (initials.startsWith(token) || full.startsWith(token)) tokenScore = Math.max(tokenScore, 85)
          else tokenScore = Math.max(tokenScore, 65)
        }
      }
    }

    if (!matched) return null
    score += tokenScore
  }

  return { score, ranges, pinyinMatched }
}

export interface RankedPerson<T extends PersonLike> {
  person: T
  match: PersonMatch
}

/** 过滤并排序：命中的字段越靠前 / 越接近前缀得分越高，同分按姓名排序 */
export function filterAndRankPeople<T extends PersonLike>(
  people: T[],
  query: string,
  pinyinMap?: Map<string, PinyinCandidate>,
): RankedPerson<T>[] {
  const normalized = normalizeQuery(query)
  if (!normalized) {
    return [...people]
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
      .map((person) => ({ person, match: { score: 0, ranges: {}, pinyinMatched: false } }))
  }
  const ranked: RankedPerson<T>[] = []
  for (const person of people) {
    const match = matchPerson(person, normalized, pinyinMap)
    if (match) ranked.push({ person, match })
  }
  ranked.sort((a, b) => {
    if (b.match.score !== a.match.score) return b.match.score - a.match.score
    return a.person.name.localeCompare(b.person.name, 'zh-CN')
  })
  return ranked
}

export interface HighlightSegment {
  text: string
  matched: boolean
}

/** 将文本按命中区间切分为普通 / 高亮片段（供渲染 <mark>） */
export function splitHighlight(text: string, ranges?: Range[]): HighlightSegment[] {
  if (!text) return []
  if (!ranges || ranges.length === 0) return [{ text, matched: false }]
  const merged = mergeRanges(ranges.filter(([start, end]) => end > start))
  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const [start, end] of merged) {
    const from = Math.max(0, Math.min(start, text.length))
    const to = Math.max(from, Math.min(end, text.length))
    if (from > cursor) segments.push({ text: text.slice(cursor, from), matched: false })
    if (to > from) segments.push({ text: text.slice(from, to), matched: true })
    cursor = Math.max(cursor, to)
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), matched: false })
  return segments
}