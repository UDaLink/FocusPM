import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/db'
import { createRecord, deleteProjectCascade } from '@/db/repo'
import {
  coerceCustomValue,
  customColumnId,
  emptyCustomValue,
  formatCustomValue,
  matchesCustomFilters,
  matchesCustomSearch,
  type PersonLite,
} from '@/components/grid/customFieldModel'
import {
  countCustomFieldUsage,
  createCustomField,
  promoteFieldToShared,
  setFieldSystem,
  splitSharedFieldToProjects,
  updateCustomField,
} from '@/components/grid/customFieldStore'
import { saveTableLayout } from '@/components/grid/preferences'
import { ChangeSetBuilder } from '@/ai/tools'
import { applyChangeSet, detectChangeSetConflicts, detectUndoConflicts, undoOperationLog } from '@/ai/changeset'
import type { AIContextInfo } from '@/ai/prompt'
import type { ChangeItem, ChangeSet, Risk, TableField } from '@/types/models'

const ts = 1_700_000_000_000

async function makeProject(name: string) {
  return createRecord('projects', {
    name,
    description: '',
    status: 'active',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    pinned: false,
  })
}

async function makeRisk(projectId: string, customValues?: Record<string, unknown>) {
  const record = await createRecord('risks', {
    projectId,
    description: '测试风险',
    impact: 'medium',
    measure: '',
    status: 'open',
    ownerId: null,
    dueDate: '',
  })
  if (customValues) await db.risks.put({ ...(await db.risks.get(record.id))!, customValues })
  return record.id
}

beforeEach(async () => {
  for (const table of db.tables) await table.clear()
})

describe('自定义列模型：10 种字段类型规范化、展示、搜索与筛选', () => {
  const people: PersonLite[] = [
    { id: 'r1', name: '张三', organization: '乙方', source: 'resource' },
    { id: 'c1', name: '李四', organization: '甲方', source: 'customer' },
  ]
  const makeField = (partial: Partial<TableField>): TableField => ({
    id: 'f',
    tableFamily: 'risks',
    projectId: 'p1',
    shared: false,
    isSystem: false,
    name: '测试列',
    type: 'text',
    options: [],
    required: false,
    order: 0,
    createdAt: ts,
    updatedAt: ts,
    deleted: false,
    ...partial,
  })

  it('数字 / 日期 / 单选 / 多选 / 勾选 / 人员列按类型规范化并校验', () => {
    expect(coerceCustomValue(makeField({ type: 'number' }), '12.5')).toBe(12.5)
    expect(coerceCustomValue(makeField({ type: 'number' }), '')).toBeNull()
    expect(coerceCustomValue(makeField({ type: 'date' }), '2026-02-28')).toBe('2026-02-28')
    expect(() => coerceCustomValue(makeField({ type: 'date' }), '2026-02-30')).toThrow('日期格式')
    const select = makeField({ type: 'select', options: ['高', '中'] })
    expect(coerceCustomValue(select, '高')).toBe('高')
    expect(() => coerceCustomValue(select, '低')).toThrow('没有选项')
    const multi = makeField({ type: 'multiSelect', options: ['A', 'B', 'C'] })
    expect(coerceCustomValue(multi, 'A, B')).toEqual(['A', 'B'])
    expect(coerceCustomValue(makeField({ type: 'boolean' }), '是')).toBe(true)
    expect(() => coerceCustomValue(makeField({ type: 'boolean' }), '也许')).toThrow('是 / 否')
    const person = makeField({ type: 'personResource' })
    expect(coerceCustomValue(person, '张三', people)).toBe('r1')
    expect(() => coerceCustomValue(person, '李四', people)).toThrow('未找到人员')
    expect(coerceCustomValue(makeField({ type: 'personAny' }), '李四', people)).toBe('c1')
  })

  it('展示、必填校验、搜索与通用筛选', () => {
    const required = makeField({ name: '等级', type: 'text', required: true })
    expect(coerceCustomValue(required, '')).toBe('')
    const multi = makeField({ id: 'fm', name: '标签', type: 'multiSelect', options: ['A', 'B'] })
    const peopleMap = new Map(people.map((person) => [person.id, person]))
    expect(formatCustomValue(multi, ['A', 'B'], peopleMap)).toBe('A、B')
    expect(formatCustomValue(makeField({ type: 'personResource' }), 'r1', peopleMap)).toBe('张三')
    const row = { customValues: { fm: ['A'] } }
    expect(matchesCustomSearch(row, [multi], 'a', peopleMap)).toBe(true)
    expect(matchesCustomSearch(row, [multi], 'B', peopleMap)).toBe(false)
    expect(matchesCustomFilters(row, [multi], { fm: { op: 'contains', value: 'A' } }, peopleMap)).toBe(true)
    expect(matchesCustomFilters(row, [multi], { fm: { op: 'notEmpty' } }, peopleMap)).toBe(true)
    expect(matchesCustomFilters(row, [multi], { fm: { op: 'empty' } }, peopleMap)).toBe(false)
    expect(matchesCustomFilters({ customValues: {} }, [multi], { fm: { op: 'empty' } }, peopleMap)).toBe(true)
    expect(matchesCustomFilters(row, [multi], { fm: { op: 'has', value: 'A' } }, peopleMap)).toBe(true)
  })
})

describe('自定义列仓储：私有 / 共享 / 系统列与取消共享自动拆分', () => {
  it('全站表格的列默认全局生效；项目私有列可升级共享再设为系统列，并受删除项目级联影响', async () => {
    const p1 = await makeProject('项目一')
    const p2 = await makeProject('项目二')
    const globalField = await createCustomField({
      tableFamily: 'archiveItems',
      shared: false,
      isSystem: false,
      name: '归档备注',
      type: 'text',
      options: [],
      required: false,
    })
    expect(globalField.projectId).toBeNull()
    expect(globalField.shared).toBe(true)

    const privateField = await createCustomField({
      tableFamily: 'risks',
      projectId: p1.id,
      shared: false,
      isSystem: false,
      name: '等级',
      type: 'select',
      options: ['高', '中'],
      required: false,
    })
    await updateCustomField(privateField.id, { name: '风险等级', options: ['高', '中', '低'] })
    expect((await db.tableFields.get(privateField.id))?.options).toContain('低')
    await expect(setFieldSystem(privateField.id, true)).rejects.toThrow('先设为全站共享列')

    await promoteFieldToShared(privateField.id)
    const shared = await db.tableFields.get(privateField.id)
    expect(shared?.shared).toBe(true)
    expect(shared?.projectId).toBeNull()
    await setFieldSystem(privateField.id, true)
    expect((await db.tableFields.get(privateField.id))?.isSystem).toBe(true)
    await setFieldSystem(privateField.id, false)
    expect((await db.tableFields.get(privateField.id))?.isSystem).toBe(false)

    // 删除项目 p2 不影响全站共享列
    await deleteProjectCascade(p2.id)
    expect((await db.tableFields.get(privateField.id))?.deleted).toBe(false)

    const p2Field = await createCustomField({
      tableFamily: 'risks',
      projectId: p2.id,
      shared: false,
      isSystem: false,
      name: '项目二专有',
      type: 'text',
      options: [],
      required: false,
    })
    await deleteProjectCascade(p2.id)
    expect((await db.tableFields.get(p2Field.id))?.deleted).toBe(true)
    expect(p1.id).not.toBe(p2.id)
  })

  it('取消全站共享时按项目拆分列并迁移行数据与列宽 / 显隐 / 顺序偏好', async () => {
    const p1 = await makeProject('项目一')
    const p2 = await makeProject('项目二')
    const field = await createCustomField({
      tableFamily: 'risks',
      projectId: p1.id,
      shared: false,
      isSystem: false,
      name: '跟进状态',
      type: 'select',
      options: ['待跟进', '已确认'],
      required: false,
    })
    await promoteFieldToShared(field.id)
    const r1 = await makeRisk(p1.id, { [field.id]: '待跟进', keep: 'p1-other' })
    const r2 = await makeRisk(p2.id, { [field.id]: '已确认' })

    const oldColumn = customColumnId(field.id)
    await saveTableLayout(`project:${p1.id}:risks`, {
      sizing: { [oldColumn]: 180 },
      visibility: { [oldColumn]: false },
      sorting: [{ id: oldColumn, desc: true }],
      columnOrder: ['description', oldColumn, 'actions'],
    })
    expect((await countCustomFieldUsage(field.id)).rows).toBe(2)

    const result = await splitSharedFieldToProjects(field.id)
    expect(result.projects).toBe(2)
    expect((await db.tableFields.get(field.id))?.deleted).toBe(true)

    const liveFields = (await db.tableFields.toArray()).filter(
      (item) => !item.deleted && item.tableFamily === 'risks',
    )
    const f1 = liveFields.find((item) => item.projectId === p1.id)!
    const f2 = liveFields.find((item) => item.projectId === p2.id)!
    expect(f1.shared).toBe(false)
    expect(f2.shared).toBe(false)
    expect(f1.name).toBe('跟进状态')
    expect(f1.options).toEqual(['待跟进', '已确认'])

    const row1 = await db.risks.get(r1)
    const row2 = await db.risks.get(r2)
    expect(row1?.customValues?.[f1.id]).toBe('待跟进')
    expect(row1?.customValues?.[field.id]).toBeUndefined()
    expect(row1?.customValues?.keep).toBe('p1-other')
    expect(row2?.customValues?.[f2.id]).toBe('已确认')
    expect(row2?.customValues?.[field.id]).toBeUndefined()

    const pref = await db.tablePreferences.get(`project:${p1.id}:risks`)
    const newColumn = customColumnId(f1.id)
    expect(pref?.columnOrder).toEqual(['description', newColumn, 'actions'])
    expect(pref?.sizing?.[newColumn]).toBe(180)
    expect(pref?.visibility?.[newColumn]).toBe(false)
    expect(pref?.sorting?.[0]?.id).toBe(newColumn)
    expect(await db.tablePreferences.get(`project:${p2.id}:risks`)).toBeUndefined()
    expect((await countCustomFieldUsage(f1.id)).rows).toBe(1)
    expect((await countCustomFieldUsage(f2.id)).projects).toBe(1)
  })
})

describe('AI 读写自定义列与字段级冲突', () => {
  const context = (projectId: string): AIContextInfo => ({
    today: '2026-12-19',
    projects: [],
    currentProjectId: projectId,
    tableFields: [],
  })

  it('create / update 支持按列 id 或列名写入，按类型校验并合并已有 customValues', async () => {
    const project = await makeProject('AI 项目')
    const level = await createCustomField({
      tableFamily: 'risks',
      projectId: project.id,
      shared: false,
      isSystem: false,
      name: '等级',
      type: 'select',
      options: ['高', '中', '低'],
      required: true,
      defaultValue: '中',
    })
    const owner = await createCustomField({
      tableFamily: 'risks',
      projectId: project.id,
      shared: false,
      isSystem: false,
      name: '复核人',
      type: 'personResource',
      options: [],
      required: false,
    })
    const person = await createRecord('resources', {
      name: '张三',
      organization: '乙方',
      title: '',
      phone: '',
      email: '',
      note: '',
    })

    const builder = new ChangeSetBuilder()
    const created = await builder.addCreate(
      'risks',
      { description: '交付延期', customValues: { 等级: '高' } },
      context(project.id),
    )
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const createItem = builder.items[0]
    const createAfter = createItem.after as Record<string, any>
    expect(createAfter.customValues?.[level.id]).toBe('高')

    const updated = await builder.addUpdate('risks', created.id, {
      customValues: { [owner.id]: '张三' },
    })
    expect(updated.ok).toBe(true)
    const pendingAfter = builder.items[0].after as Record<string, any>
    expect(pendingAfter.customValues?.[level.id]).toBe('高')
    expect(pendingAfter.customValues?.[owner.id]).toBe(person.id)

    const invalid = await builder.addUpdate('risks', created.id, {
      customValues: { [level.id]: '超高' },
    })
    expect(invalid.ok).toBe(false)
    const unknown = await builder.addUpdate('risks', created.id, {
      customValues: { 不存在的列: 'x' },
    })
    expect(unknown.ok).toBe(false)
    const missingRequired = await new ChangeSetBuilder().addCreate(
      'risks',
      { description: '缺少必填', customValues: { [level.id]: '' } },
      context(project.id),
    )
    expect(missingRequired.ok).toBe(false)

    // 已存在记录：只更新指定列，保留其他自定义列值
    const recordId = await makeRisk(project.id, { [level.id]: '低', keep: 'yes' })
    const liveBuilder = new ChangeSetBuilder()
    const liveUpdate = await liveBuilder.addUpdate('risks', recordId, {
      customValues: { [level.id]: '高' },
    })
    expect(liveUpdate.ok).toBe(true)
    expect((liveBuilder.items[0].after as Record<string, any>)?.customValues).toEqual({
      [level.id]: '高',
      keep: 'yes',
    })
  })

  it('自定义列参与字段级冲突、自动合并与撤销冲突保护', async () => {
    const project = await makeProject('冲突项目')
    const f1 = await createCustomField({
      tableFamily: 'risks',
      projectId: project.id,
      shared: false,
      isSystem: false,
      name: '列一',
      type: 'text',
      options: [],
      required: false,
    })
    const f2 = await createCustomField({
      tableFamily: 'risks',
      projectId: project.id,
      shared: false,
      isSystem: false,
      name: '列二',
      type: 'text',
      options: [],
      required: false,
    })
    const recordId = await makeRisk(project.id, { [f1.id]: '旧1', [f2.id]: '旧2' })
    const base = (await db.risks.get(recordId)) as Risk
    const changeSet = (items: ChangeItem[]): ChangeSet => ({
      id: 'cs',
      summary: '修改自定义列',
      status: 'pending',
      items,
    })

    // 准备：AI 改 f1；用户之后手改 f2 → 不冲突，应用后自动合并
    const item = {
      id: 'it1',
      kind: 'update' as const,
      collection: 'risks' as const,
      recordId,
      label: '风险',
      before: { ...base },
      after: { ...base, customValues: { [f1.id]: 'AI1', [f2.id]: '旧2' } },
      selected: true,
    }
    await db.risks.put({
      ...base,
      customValues: { [f1.id]: '旧1', [f2.id]: '用户改2' },
    })
    expect(await detectChangeSetConflicts(changeSet([item]))).toHaveLength(0)
    const log = await applyChangeSet(changeSet([item]))
    const merged = await db.risks.get(recordId)
    expect(merged?.customValues).toEqual({ [f1.id]: 'AI1', [f2.id]: '用户改2' })

    // 撤销：AI 写入 f1 后用户又改 f1 → 撤销产生冲突；默认保留我的，选择 AI 才恢复旧值
    await db.risks.put({
      ...merged!,
      customValues: { [f1.id]: '用户再改1', [f2.id]: '用户改2' },
    })
    const undoConflicts = await detectUndoConflicts(log)
    expect(undoConflicts.map((conflict) => conflict.field)).toContain(`customValues.${f1.id}`)

    await undoOperationLog(log.id, {})
    expect((await db.risks.get(recordId))?.customValues?.[f1.id]).toBe('用户再改1')

    const log2 = await applyChangeSet(
      changeSet([
        {
          ...item,
          before: { ...(await db.risks.get(recordId))!, customValues: { [f1.id]: '用户再改1', [f2.id]: '用户改2' } },
          after: { ...(await db.risks.get(recordId))!, customValues: { [f1.id]: 'AI1', [f2.id]: '用户改2' } },
        },
      ]),
    )
    // 模拟 AI 写完后用户修改同一自定义列
    const current = (await db.risks.get(recordId))!
    await db.risks.put({ ...current, customValues: { ...current.customValues, [f1.id]: '手工值' } })
    const undoConflict2 = await detectUndoConflicts(log2)
    expect(undoConflict2[0]?.id).toBe(`risks:${recordId}:customValues.${f1.id}`)
    await undoOperationLog(log2.id, { [`risks:${recordId}:customValues.${f1.id}`]: 'ai' })
    const afterUndo = (await db.risks.get(recordId))?.customValues
    expect(afterUndo?.[f1.id]).toBe('用户再改1')
    expect(afterUndo?.[f2.id]).toBe('用户改2')
    // 保留空值默认判断
    expect(emptyCustomValue('multiSelect')).toEqual([])
  })
})
