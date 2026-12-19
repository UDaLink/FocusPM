# 数据模型

类型定义集中在 [`src/types/models.ts`](../src/types/models.ts)，本地数据库结构在 [`src/db/db.ts`](../src/db/db.ts)。

## 同步记录基础

所有可同步的业务实体都继承 `SyncRecord`：

```ts
interface SyncRecord {
  id: string // 主键，客户端生成的 UUID
  createdAt: number // 创建时间戳（毫秒）
  updatedAt: number // 最后修改时间戳，用于记录级合并
  deleted: boolean // 软删除墓碑，参与合并与同步
}
```

采用**软删除**而非物理删除，确保离线设备上的旧副本不会把已删除记录「复活」；墓碑在合并时优胜并同步到其他设备。

## 可同步集合（19 个）

| 集合               | 实体              | 归属                 | 说明                                                                                                                                                                   |
| ------------------ | ----------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects`         | `Project`         | 全局                 | 项目：名称、描述、状态（进行中 / 已完成 / 暂停）、起止日期、是否置顶                                                                                                   |
| `scopeNodes`       | `ScopeNode`       | 项目                 | 范围管理 WBS 节点：`parentId`、`order`、名称、说明、优先级、状态、负责人 `ownerId`、关联交付物 `deliverableId`                                                         |
| `scheduleItems`    | `ScheduleItem`    | 项目                 | 进度任务：`planType`（milestone / project / dev）、`parentId`（同清单层级）、`order`、起止日期、状态、进度 0–100、负责人、前置依赖 `dependencies`、跨清单关联 `linkId` |
| `teamMembers`      | `TeamMember`      | 项目                 | 实施团队：`personId`、角色 `role`、职责 `duty`、备注                                                                                                                   |
| `stakeholders`     | `Stakeholder`     | 项目                 | 相关方（客户与外部干系人）：`personId`、身份 `identity`、关注事项 `matters`、备注 `notes`                                                                              |
| `meetings`         | `Meeting`         | 项目                 | 会议：主题、时间、参会人 `attendeeIds`、纪要 `minutes`、待办事项 `actionItems[]`（内容、负责人、截止日期、跟进状态、备注）                                             |
| `risks`            | `Risk`            | 项目                 | 风险：描述、影响等级、应对措施、负责人、截止日期、状态                                                                                                                 |
| `issues`           | `Issue`           | 项目                 | 问题：描述、负责人、截止日期、解决方案、状态                                                                                                                           |
| `deliverables`     | `Deliverable`     | 项目                 | 交付物：名称、所属阶段、验收标准、计划 / 实际交付日期、状态（未开始 / 进行中 / 待验收 / 已验收）、关联资料 `resourceId`                                                |
| `projectResources` | `ProjectResource` | 项目                 | 项目资料：类型（account / link / note）、名称、账号、密码、链接、备注、关联交付物 `deliverableId`                                                                      |
| `retrospectives`   | `Retrospective`   | 项目                 | 项目复盘（每项目一份）：做得好的、踩坑不足、改进措施、可复用经验                                                                                                       |
| `resources`        | `PersonProfile`   | 全局（资源中心）     | 团队成员独立档案：姓名、单位 / 部门、岗位、电话、邮箱、备注                                                                                                            |
| `customers`        | `PersonProfile`   | 全局（客户中心）     | 客户及相关方独立档案：字段同资源档案，与 `resources` 互不共用                                                                                                          |
| `archiveItems`     | `ArchiveItem`     | 全局（可选关联项目） | 归档库条目：`type`（file / link）、名称、链接、备注、标签 `tags[]`、`fileName` / `fileMime` / `fileSize`                                                               |
| `templates`        | `Template`        | 全局                 | 模板库：名称、分类（meeting / retrospective / acceptance / risk / other）、内容 Markdown                                                                               |
| `personalTodos`    | `PersonalTodo`    | 全局                 | 工作台手动待办：标题、完成状态、截止日期、优先级、备注                                                                                                                 |
| `manualEvents`     | `ManualEvent`     | 全局                 | 工作台手动日程：标题、日期、起止时间、备注                                                                                                                             |
| `aiConversations`  | `AIConversation`  | 全局                 | AI 对话会话：标题、消息列表 `messages[]`（内含 `changeSet`）                                                                                                           |
| `operationLogs`    | `OperationLog`    | 全局                 | AI 操作日志：摘要、变更列表 `changes[]`（含前后快照）、是否已撤销                                                                                                      |

### 本地表（不同步）

| 表              | 说明                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `fileBlobs`     | 归档库文件原件二进制：`id` 对应 `archiveItems.id`、`blob`、`updatedAt`。文件通过同步引擎单独加密上传，不进入记录集合 |
| `syncSnapshots` | 最近 3 份本地合并快照（JSON 字符串）                                                                                 |
| `localSettings` | 本地设置：AI 配置、WebDAV 配置、主题、是否已初始化模板、可选保存的同步密钥与盐、最近同步状态                         |

## 关键关系与规则

### 资源中心 / 客户中心：独立档案与级联

- **两个独立档案库**：`resources`（资源中心，团队成员）与 `customers`（客户中心，客户及相关方）各自独立维护；同一个自然人两边都有时各存一条，互不共用。
- **项目引用规则**：`teamMembers.personId` 只引用 `resources`；`stakeholders.personId` 只引用 `customers`；范围 / 进度 / 风险 / 问题负责人 `ownerId`、会议 `attendeeIds` 与 `actionItems[].ownerId` 可以引用任一边的档案，界面标明来源。
- 新增团队成员 / 相关方时通过 `findOrCreatePerson(source, input)`：仅在对应中心内查找同名且「单位 / 电话 / 邮箱」匹配的未删除档案，命中则复用，否则在该中心新建。
- 在两个中心修改姓名、单位、联系方式，由于项目只存 id，所有引用项目立即读到最新信息。
- 删除档案（`deletePersonCascade(source, personId)`）会软删除该档案，并一次性解除全部引用：软删除所有项目的 `teamMembers` / `stakeholders` 引用，清空范围 / 进度 / 风险 / 问题中该档案的 `ownerId`，并从会议 `attendeeIds` 与 `actionItems[].ownerId` 中移除。AI 变更集删除与撤销遵循同一规则。
- **v2 升级**：原 `people` 表拆分为 `resources` 与 `customers`；按要求不迁移历史人员，升级时移除旧 `people` 档案，并一次性软删除旧团队成员 / 相关方、清空所有负责人与会议人员引用（引用记录更新 `updatedAt`，使清理结果随同步覆盖其他设备）。

### 范围与进度

- 范围管理：`scopeNodes` 通过 `parentId` 组成一棵 WBS 树，思维导图与表格共享同一份数据，`order` 决定同级顺序。
- 进度管理：`scheduleItems` 同一项目中以 `planType` 区分三份清单：
  - `parentId` 表示同清单内的层级，用于思维导图 / 表格层级展示；
  - `dependencies` 表示同清单内的前置依赖，在甘特图中绘制连线；
  - `linkId` 表示跨清单弱关联：项目计划任务可关联里程碑，开发计划任务可关联项目计划任务。
- **进度自动汇总**（`computeScheduleProgress`）：某任务存在以它为父项（`parentId` 指向它）或跨清单关联到它（`linkId` 指向它）的子项时，其进度自动等于子项进度的平均值（四舍五入，只读展示）；无子项时使用手动填写的进度。算法带访问中标记防止循环关联造成死循环。

### 项目级联删除

`deleteProjectCascade` 软删除项目本身，并软删除以下 10 个项目级集合中 `projectId` 等于该项目的记录：`scopeNodes`、`scheduleItems`、`teamMembers`、`stakeholders`、`meetings`、`risks`、`issues`、`deliverables`、`projectResources`、`retrospectives`。

### 归档库的文件与链接

- `archiveItems.type === 'file'`：元数据在 `archiveItems`，原件在 `fileBlobs`；删除时同时删除本地 `fileBlob`，同步引擎随后会删除远端 `FocusPM/files/<id>.enc`。
- `archiveItems.type === 'link'`：仅保存链接与备注。
- 归档库页面还会实时汇总所有项目 `projectResources` 中 `type === 'link'` 的文档链接（来源标记为「项目资料」），在项目资料中增删改后自动反映到归档库。

### AI 变更集与操作日志

- `ChangeSet` 挂在助手消息的 `changeSet` 字段上，`status` 为 `pending` / `applied` / `discarded` / `undone`。
- 确认写入时逐项执行（创建、更新、删除，项目与资源 / 客户档案删除附带级联），同时生成一条 `OperationLog`，记录每一条受影响记录的前后状态；撤销时按逆序还原并标记 `undone`。

## 索引设计

Dexie schema（`src/db/db.ts`）：

```ts
projects: 'id, updatedAt, status, pinned',
scopeNodes: 'id, projectId, parentId, updatedAt, deleted',
scheduleItems: 'id, projectId, planType, updatedAt, deleted',
teamMembers: 'id, projectId, personId, updatedAt, deleted',
stakeholders: 'id, projectId, personId, updatedAt, deleted',
meetings: 'id, projectId, updatedAt, deleted',
risks: 'id, projectId, status, updatedAt, deleted',
issues: 'id, projectId, status, updatedAt, deleted',
deliverables: 'id, projectId, status, updatedAt, deleted',
projectResources: 'id, projectId, type, updatedAt, deleted',
retrospectives: 'id, projectId, updatedAt, deleted',
resources: 'id, updatedAt, deleted',
customers: 'id, updatedAt, deleted',
archiveItems: 'id, projectId, updatedAt, deleted',
templates: 'id, category, updatedAt, deleted',
personalTodos: 'id, done, updatedAt, deleted',
manualEvents: 'id, date, updatedAt, deleted',
aiConversations: 'id, updatedAt, deleted',
operationLogs: 'id, updatedAt, deleted',
fileBlobs: 'id, updatedAt',
syncSnapshots: 'id, createdAt',
localSettings: 'key',
```

按项目查询走 `projectId` 索引，团队成员 / 相关方级联清理走 `personId` 索引，档案中心按 `updatedAt` / `deleted` 管理，按状态筛选走 `status` 索引。
