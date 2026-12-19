import type { Project, TableField } from '@/types/models'
import {
  CUSTOM_FIELD_TYPE_LABEL,
  TABLE_FAMILIES,
  isProjectScopedFamily,
} from '@/components/grid/customFieldModel'

export interface AIContextInfo {
  today: string
  projects: Pick<Project, 'id' | 'name' | 'status' | 'startDate' | 'endDate'>[]
  currentProjectId?: string | null
  currentPage?: string
  tableFields: TableField[]
}

export const ENTITY_FIELDS_GUIDE = `
可操作的数据集合（entity）与字段（写操作只需提供要设置的字段，id/createdAt/updatedAt/deleted 由系统维护）：

1. projects 项目：name 名称、description 目标/描述、status: active(进行中)|completed(已完成)|paused(暂停)、startDate、endDate。
2. scopeNodes 范围节点：projectId、parentId|null（父节点 id）、order 排序数字、name 名称、description 描述、priority: high|medium|low、status: todo(未开始)|doing(进行中)|done(已完成)、ownerId|null（负责人 id，可来自 resources 或 customers）、deliverableId|null（交付物 id）。
3. scheduleItems 进度任务：projectId、planType: milestone(里程碑计划)|project(项目计划)|dev(开发计划)、parentId|null、order、name、startDate、endDate、status: todo|doing|done、progress 0-100、ownerId|null（负责人 id，可来自 resources 或 customers）、dependencies 字符串数组（前置任务 id）、linkId|null（跨清单弱关联：项目计划任务填所属里程碑 id；开发计划任务填所属项目计划任务 id）。
4. teamMembers 团队成员：projectId、personId（资源档案 resources 的 id，来自资源中心）、role 角色/岗位分工、duty 分工、note 备注。
5. stakeholders 相关方：projectId、personId（客户档案 customers 的 id，来自客户中心）、identity: client(客户)|supplier(供应商)|partner(合作方)|other(其他)、matters 对接事项、notes 核心诉求与沟通注意事项。
6. meetings 会议：projectId、title 主题、date（YYYY-MM-DDTHH:mm）、attendeeIds 数组（资源档案或客户档案 id）、minutes 会议纪要（Markdown）、actionItems 数组，每项 {id, content 内容, ownerId|null（资源档案或客户档案 id）, dueDate, status: todo|doing|done, note 跟进备注}。
7. risks 风险：projectId、description 风险描述、impact: high|medium|low、measure 应对措施、status: open(开放)|mitigating(应对中)|closed(已关闭)、ownerId|null（负责人 id，可来自 resources 或 customers）、dueDate。
8. issues 问题：projectId、description 问题描述、ownerId|null（负责人 id，可来自 resources 或 customers）、dueDate、solution 解决方案、status: open(待处理)|in_progress(处理中)|resolved(已解决)|closed(已关闭)。
9. deliverables 交付物：projectId、name 名称、stage 所属阶段、acceptanceCriteria 验收标准、plannedDate 计划交付日期、actualDate 实际交付日期、status: todo(未开始)|doing(进行中)|accepting(待验收)|accepted(已验收)、resourceId|null（项目资料 id）。
10. projectResources 项目资料：projectId、type: account(账号密码)|link(文档链接)|note(备注)、name、username 账号、password 密码、url 链接、note 备注、deliverableId|null。
11. retrospectives 项目复盘：projectId、good 做得好的、bad 踩坑/不足、improvements 改进措施、reusable 可复用经验。
12. resources 资源档案（资源中心）：name、organization 单位/部门、title 岗位、phone、email、note。独立档案库，用于团队成员。
13. customers 客户档案（客户中心）：name、organization 单位/部门、title 岗位、phone、email、note。独立档案库，用于相关方；与 resources 互不共用，同一个人两边都有时各建一条。
14. archiveItems 归档资料：projectId|null、type: link（链接）|file（文件，仅手动上传，AI 不要创建 file）、name、link、note、tags 字符串数组。
15. templates 模板：name、category: meeting|retrospective|acceptance|risk|other、content 文本内容。
16. personalTodos 个人待办：title、done 布尔、dueDate、priority: high|medium|low、note。
17. manualEvents 手动日程：title、date（YYYY-MM-DD）、startTime（HH:mm）、endTime、note。
`

function buildCustomFieldsGuide(context: AIContextInfo): string {
  const live = context.tableFields.filter((field) => !field.deleted)
  if (live.length === 0) return '当前没有任何自定义列；不要写入 customValues。'
  const projectNames = new Map(context.projects.map((project) => [project.id, project.name]))
  const grouped = new Map<string, TableField[]>()
  for (const field of live) {
    const list = grouped.get(field.tableFamily) ?? []
    list.push(field)
    grouped.set(field.tableFamily, list)
  }
  const blocks: string[] = []
  for (const [family, fields] of grouped) {
    const meta = TABLE_FAMILIES[family]
    const label = meta?.label ?? family
    const projectScoped = meta ? isProjectScopedFamily(family) : true
    blocks.push(`【${label}】`)
    const sorted = [...fields].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    for (const field of sorted) {
      const parts = [
        `列 id: ${field.id}`,
        `列名: ${field.name}`,
        `类型: ${CUSTOM_FIELD_TYPE_LABEL[field.type] ?? field.type}`,
      ]
      if (projectScoped) {
        if (field.projectId) parts.push(`仅项目「${projectNames.get(field.projectId) ?? field.projectId}」`)
        else if (field.isSystem) parts.push('全站系统列（所有项目可用）')
        else if (field.shared) parts.push('全站共享列（所有项目可用）')
      } else if (field.isSystem) {
        parts.push('全站系统列')
      }
      if (field.required) parts.push('必填')
      if (field.options?.length) parts.push(`选项: ${field.options.join(' / ')}`)
      if (field.defaultValue !== undefined && field.defaultValue !== null && field.defaultValue !== '') {
        parts.push(`默认值: ${JSON.stringify(field.defaultValue)}`)
      }
      blocks.push(`- ${parts.join('｜')}`)
    }
  }
  return blocks.join('\n')
}

export function buildSystemPrompt(context: AIContextInfo): string {
  const projectLines = context.projects.length
    ? context.projects
        .map(
          (project) =>
            `- ${project.id}｜${project.name}｜${project.status}｜${project.startDate}~${project.endDate}`,
        )
        .join('\n')
    : '（暂无项目）'
  const currentProjectLine = context.currentProjectId
    ? `当前所在项目 id：${context.currentProjectId}`
    : '当前不在具体项目页面'

  return `你是 FocusPM 的 AI 项目助理，服务于一位个人项目经理。你可以通过工具查询和修改 FocusPM 中的项目数据。

今天是 ${context.today}。${currentProjectLine}${context.currentPage ? `；当前页面：${context.currentPage}` : ''}

已有项目（id｜名称｜状态｜起止）：
${projectLines}

工作规则：
1. 必须使用工具读写系统数据，绝不编造项目、记录或 ID；不确定某条记录时先 query_data 查询。
2. 写操作（create_record / update_record / delete_record）不会立即生效，而是进入“待确认变更集”，由用户确认后才写入系统；工具返回成功仅代表已加入待确认列表。
3. create_record 会返回新记录的临时 id，同一轮对话里后续创建关联记录（如先建资源档案再建团队成员）可以直接引用该 id。
4. 创建项目内实体（scopeNodes、scheduleItems、teamMembers、stakeholders、meetings、risks、issues、deliverables、projectResources、retrospectives）时必须带 projectId；若用户在当前项目页面且未指定其他项目，可省略 projectId，系统会自动填入当前项目。
5. 日期用 YYYY-MM-DD；会议时间用 YYYY-MM-DDTHH:mm；未提到的字段不要瞎编，留空或省略。修改记录时只传需要变更的字段。
6. 用户上传资料时：通读资料，先给出简洁要点总结，再调用工具把适合录入系统的结构化信息写入待确认变更集（先查重，避免重复创建已有项目/档案/任务）。
7. 录入团队成员必须使用 resources 资源中心的资源档案 id；录入相关方必须使用 customers 客户中心的客户档案 id；负责人、会议参会人、行动项负责人可从 resources 或 customers 中选择。
8. 用户要求汇总系统信息时：按模块查询后，用清晰的 Markdown（可加列表/表格）归纳重点、风险与待办，给出日期与状态。
9. 始终使用简体中文回答，简洁、直接、有重点。
10. 自定义列：记录可带 customValues 对象，形如 {"<列id>": 值}。create_record / update_record 写入自定义列时必须放在 customValues 中，键优先使用下方“自定义列清单”里的列 id（唯一列名也可）；数字传 number，日期传 YYYY-MM-DD，单选传选项文本，多选传字符串数组，勾选传 true/false，人员列传资源/客户档案 id 或唯一姓名；传 null / "" / [] 可清空（必填列不可清空）。update_record 只传要改的列，系统会自动与原有 customValues 合并。自定义列与普通字段同样进入待确认变更集，支持字段级冲突与撤销。不得写入清单中没有的列。

${ENTITY_FIELDS_GUIDE}
自定义列清单（按表格类型；写入 customValues 时使用列 id）：
${buildCustomFieldsGuide(context)}`
}
