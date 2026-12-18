import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearPinyinCache,
  filterAndRankPeople,
  loadPinyinForNames,
  matchPerson,
  queryNeedsPinyin,
  splitHighlight,
} from '@/lib/personSearch'

const people = [
  {
    id: '1',
    name: '张三',
    organization: '华能集团',
    title: '实施经理',
    phone: '13800001111',
    email: 'zhangsan@example.com',
  },
  { id: '2', name: '李四', organization: '华能集团', title: '开发工程师', phone: '13900002222', email: '' },
  { id: '3', name: '王五', organization: '城投公司', title: '甲方负责人', phone: '', email: '' },
  { id: '4', name: 'Zhang San', organization: 'Partner', title: 'PMO', phone: '', email: '' },
]

beforeEach(() => {
  clearPinyinCache()
})

describe('人员模糊搜索', () => {
  it('按姓名、单位、岗位、电话、邮箱包含匹配（不区分大小写）', async () => {
    expect(filterAndRankPeople(people, '张').map((r) => r.person.id)).toEqual(['1'])
    expect(filterAndRankPeople(people, '华能').map((r) => r.person.id).sort()).toEqual(['1', '2'])
    expect(filterAndRankPeople(people, '负责人').map((r) => r.person.id)).toEqual(['3'])
    expect(filterAndRankPeople(people, '1380000').map((r) => r.person.id)).toEqual(['1'])
    expect(filterAndRankPeople(people, 'ZHANGSAN@').map((r) => r.person.id)).toEqual(['1'])
    expect(filterAndRankPeople(people, 'partner').map((r) => r.person.id)).toEqual(['4'])
  })

  it('姓名前缀命中排在单位/岗位命中之前，多个关键词需全部命中', () => {
    const ranked = filterAndRankPeople(people, '张')
    expect(ranked[0].person.id).toBe('1')
    const multi = filterAndRankPeople(people, '华能 实施')
    expect(multi.map((r) => r.person.id)).toEqual(['1'])
    expect(filterAndRankPeople(people, '华能 不存在')).toEqual([])
  })

  it('无关键词时按姓名排序返回全部人员', () => {
    const all = filterAndRankPeople(people, '   ')
    expect(all).toHaveLength(people.length)
    const names = all.map((r) => r.person.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'zh-CN')))
  })

  it('返回命中区间用于高亮，且支持一个字段多处命中', () => {
    const match = matchPerson(people[0], '张')
    expect(match?.ranges.name).toEqual([[0, 1]])
    const multi = matchPerson({ id: '5', name: '张张明' }, '张')
    expect(multi?.ranges.name).toEqual([[0, 2]])
    expect(splitHighlight('张张明', multi?.ranges.name)).toEqual([
      { text: '张张', matched: true },
      { text: '明', matched: false },
    ])
  })

  it('英文查询按需加载拼音后支持姓名全拼与首字母', async () => {
    expect(queryNeedsPinyin('zs')).toBe(true)
    expect(queryNeedsPinyin('张三')).toBe(false)
    // 未加载拼音时，英文只匹配已有英文字段
    expect(filterAndRankPeople(people, 'zs').map((r) => r.person.id)).toEqual([])
    const map = await loadPinyinForNames(people.map((p) => p.name))
    expect(map.get('张三')).toEqual({ full: 'zhangsan', initials: 'zs' })
    expect(map.get('李四')).toEqual({ full: 'lisi', initials: 'ls' })
    expect(map.has('Zhang San')).toBe(false)
    expect(filterAndRankPeople(people, 'zs', map).map((r) => r.person.id)).toEqual(['1'])
    expect(filterAndRankPeople(people, 'zhangsan', map).map((r) => r.person.id)).toEqual(['1'])
    expect(filterAndRankPeople(people, 'ls', map).map((r) => r.person.id)).toEqual(['2'])
    // 拼音命中排在姓名前缀之后：张 = 1，zs 只命中张三
    const match = matchPerson(people[0], 'zs', map)
    expect(match?.pinyinMatched).toBe(true)
    expect(match?.score).toBe(85)
    // 首字母前缀得分高于中间包含
    expect(matchPerson({ id: 'x', name: '陈张三' }, 'zs', new Map([['陈张三', { full: 'chenzhangsan', initials: 'czs' }]]))?.score).toBe(65)
    // 缓存生效：再次加载返回相同结果
    expect(await loadPinyinForNames(['张三'])).toEqual(new Map([['张三', { full: 'zhangsan', initials: 'zs' }]]))
  })
})
