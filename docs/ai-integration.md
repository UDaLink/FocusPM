# AI 集成

FocusPM 的 AI 助手位于右侧推拉式侧边栏，支持对话读写系统数据、上传资料并解析为草稿后确认录入。实现位于 [`src/ai/`](../src/ai)、[`src/stores/ai.ts`](../src/stores/ai.ts) 与 [`src/features/ai/`](../src/features/ai)。

## 模型接入

- 使用 **OpenAI 兼容协议**（`POST {baseUrl}/chat/completions`，支持流式 SSE 与 `tools` 工具调用）。
- 用户在「系统管理 → AI 模型」自备配置：
  - `baseUrl`：默认 `https://api.deepseek.com/v1`
  - `apiKey`：仅保存在本机浏览器 IndexedDB，不参与同步
  - `chatModel`：默认 `deepseek-chat`
  - `visionModel`：上传图片资料时使用；有图片时以视觉模型发起请求
- 浏览器不直接请求模型服务，而是发往同源 `/api/ai/chat`，由 Cloudflare Pages Functions 校验并转发：
  - `baseUrl` 必须是 `https://`（或 `localhost` / `127.0.0.1`）；
  - 域名必须在白名单内：默认 `api.deepseek.com`、`ark.cn-beijing.volces.com`、`dashscope.aliyuncs.com`、`api.moonshot.cn`、`api.openai.com`、`openrouter.ai`，可用环境变量 `ALLOWED_AI_HOSTS` 覆盖；
  - 流式响应原样透传（`text/event-stream`，禁用缓冲）；非流式用于「连接测试」。

## 对话与工具调用循环

`runAgent`（`src/ai/client.ts`）最多执行 8 步工具循环：

1. 构造系统提示词：包含当前日期、模块命名、17 个 AI 可操作实体的字段说明与枚举、已有项目列表、当前页面所在项目（`currentProjectId`）等上下文。
2. 携带 `AI_TOOL_DEFINITIONS` 请求模型并流式接收回复：正文增量实时显示，`tool_calls` 增量按索引拼接完整参数。
3. 若模型返回工具调用，逐个交给 `executeTool` 执行：
   - `query_data`：只读查询，直接读取本地数据库（支持按实体、项目、关键词、状态筛选与数量限制）；
   - `create_record` / `update_record` / `delete_record`：写入型工具，**不会立即写库**，而是加入 `ChangeSetBuilder` 生成待确认变更集。
4. 将工具结果以 `role: "tool"` 消息回填给模型，继续下一轮，直到模型不再调用工具或达到最大步数。
5. 最终返回助手正文与（可能为空的）`ChangeSet`，随助手消息一起保存到当前 `AIConversation`。

### 可操作实体（17 个）

`projects`、`scopeNodes`、`scheduleItems`、`teamMembers`、`stakeholders`、`meetings`、`risks`、`issues`、`deliverables`、`projectResources`、`retrospectives`、`resources`（资源中心）、`customers`（客户中心）、`archiveItems`（AI 仅可创建链接类型，文件原件须用户自行上传）、`templates`、`personalTodos`、`manualEvents`。

### 校验与规范化

- 必填字段校验（如项目名称、任务描述、风险描述等），枚举字段回退默认值。
- 项目内实体会自动补齐 `projectId`（优先使用参数中的 `projectId`，否则使用当前页面项目），并校验项目存在。
- `teamMembers` 必须引用 `resources` 中的资源档案；`stakeholders` 必须引用 `customers` 中的客户档案；负责人、会议参会人与行动项负责人可引用两类档案；系统提示词会要求 AI 先查重再创建。
- 同一轮对话中对「待确认新建」记录的后续修改 / 删除会合并或取消对应变更项；对待确认新建项目下的实体允许直接引用其预生成 `id`。
- `archiveItems` 禁止 AI 创建 `file` 类型；复盘每项目仅允许一份，重复创建会提示改用修改。
- `update_record` / `delete_record` 会校验目标记录存在，并保存修改前快照用于预览与撤销。

## 草稿确认制与撤销

实现见 [`src/ai/tools.ts`](../src/ai/tools.ts)、[`src/ai/changeset.ts`](../src/ai/changeset.ts) 与 [`src/features/ai/ChangeSetCard.tsx`](../src/features/ai/ChangeSetCard.tsx)。

1. **待确认**：助手消息附带 `ChangeSet`，侧边栏渲染变更预览卡片，逐条展示操作类型（新增 / 修改 / 删除）、实体名称与字段差异；用户可勾选 / 取消条目、展开编辑字段值（如负责人、状态、日期、文本等）。
2. **确认写入**：`applyChangeSet` 在单个 Dexie 读写事务中执行所有选中项：
   - 创建：写入记录并补全 `id` / 时间戳 / `deleted: false`；
   - 修改：合并字段并更新 `updatedAt`；
   - 删除：软删除；删除项目时级联软删除 10 个项目级集合；删除资源 / 客户档案时级联软删除团队成员 / 相关方引用，并清空负责人、会议参会人与行动项负责人引用。
   - 同时生成 `OperationLog`，记录每条受影响记录的 `before` / `after` 快照，并将变更集状态标记为 `applied`。
3. **放弃**：将变更集状态标记为 `discarded`，不写库。
4. **撤销**：`undoOperationLog` 按日志逆序还原：
   - 撤销「创建」→ 将对应记录软删除；
   - 撤销「修改 / 级联软删除」→ 恢复 `before` 快照；
   - 撤销「删除」→ 恢复记录且 `deleted: false`；
   - 操作日志标记 `undone`，同一日志不可重复撤销。
5. 侧边栏头部提供「操作记录」面板，可查看历史 AI 操作并执行撤销。

所有 AI 写操作都会广播 `focuspm:data-changed` 事件，页面通过 `useLiveQuery` 实时刷新，并在开启自动同步时触发云同步。

## 资料上传与解析

实现见 [`src/ai/parsers.ts`](../src/ai/parsers.ts)。支持格式与处理方式：

| 格式                                      | 解析方式                                         |
| ----------------------------------------- | ------------------------------------------------ |
| PDF（`.pdf`）                             | `pdfjs-dist` 在浏览器内提取文本（最多前 200 页） |
| Word（`.docx`）                           | `mammoth` 提取原始文本                           |
| Excel（`.xlsx` / `.xls`）                 | `xlsx` 读取为 CSV 文本（最多前 30 个工作表）     |
| 文本（`.csv` / `.md` / `.txt` / `.json`） | `File.text()` 读取                               |
| 图片（`.png` / `.jpg` / `.jpeg`）         | 转 DataURL，交给「视觉模型」多模态理解           |

- 解析在浏览器本地完成，不经过第三方服务器；单文件提取文本超过 60,000 字符时会截断并提示。
- 解析结果作为用户消息的上下文发送给 AI，AI 结合系统提示词与工具（如先创建项目、再批量创建任务 / 交付物 / 资源档案或客户档案）产出结构化变更草稿，用户在预览卡片中确认后才会写入系统。
- 上传的资料**不会被保存原件**；如果用户需要长期归档原件，请自行到「资料中心 → 归档库」上传。
- 图片上传需要先在「系统管理 → AI 模型」配置视觉模型，否则发送时会收到明确提示。

## 对话记录

- 支持多会话：新建对话、切换历史对话、重命名、删除。
- 每个会话保存标题与消息列表（含变更集、操作日志关联、附件名称摘要与实际错误信息）。
- 对话记录属于可同步集合 `aiConversations`，随全库端到端加密数据一起同步到其他设备。
- 发送消息时取最近 20 条消息作为上下文，避免 token 无限增长。

## 配置与排查

- **连接测试**：「系统管理 → AI 模型」中的「连接测试」会通过 `/api/ai/chat` 发起一次非流式最小请求，返回明确成功或错误原因（如白名单未放行、Key 无效、模型名错误）。
- **403 域名未放行**：在部署环境中设置 `ALLOWED_AI_HOSTS` 追加域名后重新部署。
- **提示未配置模型**：侧边栏空状态与发送前都会检查 Base URL、API Key、对话模型是否齐全。
- **上传图片提示未配置视觉模型**：前往系统管理配置视觉模型，或改用文本类资料。
