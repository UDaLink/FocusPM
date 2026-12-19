# 架构说明

FocusPM 是一个**纯静态前端 + 两个 Serverless 转发函数**的本地优先（Local-first）应用，不依赖自建后端或数据库服务器，也不依赖自购服务器。

## 总体架构

```text
┌──────────────────────────── 浏览器（用户设备） ────────────────────────────┐
│  React 19 + Vite 8 + Tailwind CSS v4（PWA，可离线）                          │
│                                                                             │
│  features/*  ──页面与交互──▶  components/*（UI 基础、DataTable、MindMap、Gantt）│
│      │                                                                      │
│      ├──▶  db/repo.ts + db/hooks.ts（Dexie / IndexedDB，本地业务数据库）       │
│      │        └─ aggregate.ts（工作台自动汇总规则、进度汇总、树结构）           │
│      │                                                                      │
│      ├──▶  stores/ai.ts ──▶ ai/*（流式工具调用、变更集、资料解析）              │
│      │                                                                      │
│      └──▶  stores/sync.ts ──▶ sync/*（E2EE、WebDAV 客户端、合并与同步引擎）     │
└─────────────────────────────────────────────────────────────────────────────┘
                │ /api/ai/chat（SSE 透传）              │ /api/dav（WebDAV 方法透传）
                ▼                                       ▼
┌──────────────── Cloudflare Pages（同源静态托管 + Pages Functions）───────────┐
│  functions/api/ai/chat.ts   —— 校验白名单后转发到 OpenAI 兼容模型服务          │
│  functions/api/dav.ts       —— 校验白名单后转发到 WebDAV（坚果云）            │
└─────────────────────────────────────────────────────────────────────────────┘
```

## 为什么这样设计

| 目标                       | 设计选择                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 不需要买服务器、不需要备案 | 前端作为静态站点托管在 Cloudflare Pages，两个代理用 Pages Functions 免费额度运行                                                                            |
| 跨终端、跨电脑同步数据     | WebDAV 协议（默认坚果云），同步密钥与凭证只保存在本机                                                                                                       |
| 数据隐私                   | 全库端到端加密，云端仅存密文；业务数据默认只存本地 IndexedDB                                                                                                |
| 性能极高                   | 全部页面与重型依赖（思维导图、PDF、Excel、Word 解析）按需懒加载；百行以上表格启用虚拟滚动；本地数据库读写零网络延迟                                         |
| 扩展性极好                 | 数据模型集中在 `src/types/models.ts`，18 个可同步集合统一走 `repo.ts` 的通用仓储与分片同步；AI 工具按实体表驱动；新增模块只需扩展模型、集合、页面与工具定义 |
| 交互体验极棒               | 侧边栏推拉与宽度记忆、命令式反馈（toast）、草稿确认制 AI 写入、可撤销操作日志、完整键盘可达的表单与弹窗                                                     |

## 前端分层

1. **表现层** `src/features/*`、`src/components/*`
   - 页面只通过 `db/hooks.ts` 的 `useLiveRecords` / `useProjects` / `useSettings` 订阅数据（基于 `dexie-react-hooks` 的 `useLiveQuery`），数据变更自动重渲染。
   - 通用组件：`DataTable`（排序 + 1000 行级虚拟滚动）、`MindMap`（基于 Mind Elixir + `src/lib/mindMapData.ts` 适配层：虚拟只读根、向右展开、拖拽改层级/排序、双击内联改名、撤销重做、节点「+」与选中操作条）、`GanttChart`（自研时间轴、拖拽改期/改进度/依赖连线）、`PersonSelect`（全局人员模糊搜索下拉，支持姓名/单位/岗位/电话/邮箱与拼音全拼、首字母）。
2. **数据层** `src/db/*`
   - `db.ts`：Dexie 数据库 `focuspm`，包含 18 个可同步集合与 `fileBlobs`、`syncSnapshots`、`localSettings` 三张本地表。
   - `repo.ts`：统一的新增/修改/软删除、事件广播 `focuspm:data-changed`、项目级联删除、人员去重与级联清理、默认模板与设置读写。
   - `aggregate.ts`：工作台自动待办与日程聚合、三份进度清单的进度汇总（`linkId` / `parentId` 子项均值，带环保护）、树构建与后代收集。
3. **状态层** `src/stores/*`（Zustand）
   - `ui.ts`：AI 侧边栏开关与宽度（localStorage 持久化）、移动端导航、解锁弹窗。
   - `ai.ts`：会话切换、发送消息、流式输出、变更集确认/放弃/撤销。
   - `sync.ts`：密钥与保险库元信息、解锁/锁定、同步状态与最近一次同步摘要。
4. **同步层** `src/sync/*`（详见 [sync-and-encryption.md](sync-and-encryption.md)）
5. **AI 层** `src/ai/*`（详见 [ai-integration.md](ai-integration.md)）

## 路由

| 路径                                 | 页面                 |
| ------------------------------------ | -------------------- |
| `/`                                  | 工作台               |
| `/projects`                          | 项目中心（项目列表） |
| `/projects/:projectId/overview`      | 项目信息             |
| `/projects/:projectId/scope`         | 范围管理             |
| `/projects/:projectId/schedule`      | 进度管理             |
| `/projects/:projectId/team`          | 团队管理             |
| `/projects/:projectId/stakeholders`  | 相关方管理           |
| `/projects/:projectId/meetings`      | 会议管理             |
| `/projects/:projectId/risks`         | 风险管理             |
| `/projects/:projectId/issues`        | 问题管理             |
| `/projects/:projectId/deliverables`  | 交付物清单           |
| `/projects/:projectId/resources`     | 项目资料             |
| `/projects/:projectId/retrospective` | 项目复盘             |
| `/resources`                         | 资源中心             |
| `/customers`                         | 客户中心             |
| `/archive`                           | 资料中心 → 归档库    |
| `/templates`                         | 资料中心 → 模板库    |
| `/settings`                          | 系统管理             |

所有业务页面均为路由级懒加载（`React.lazy`），部署时 `public/_redirects` 将未知路径回退到 `index.html` 以支持 SPA 刷新与 PWA。

## 性能策略

- **首屏预算**：首屏 JS gzip ≤ 250KB。重型依赖拆分为独立懒加载 chunk：`mindmap`（思维导图）、`pinyin`（档案搜索拼音，仅输入英文时动态加载且不进入 PWA 预缓存）、`pdf`、`xlsx`、`mammoth`；基础依赖拆为 `react-vendor`、`dexie`、`date-fns`。
- **虚拟滚动**：`DataTable` 超过 80 行时启用 `@tanstack/react-virtual`，支撑 1000 行级表格流畅滚动。
- **按需解析**：资料解析器（PDF / Word / Excel）通过动态 `import()` 加载，仅在用户上传对应文件时下载。
- **本地读写**：数据直接读写 IndexedDB，无网络往返；同步与 AI 请求全部异步非阻塞。

## 部署拓扑

- 静态产物输出到 `dist/`，由 Cloudflare Pages 全球边缘节点托管。
- `functions/` 目录按文件路径映射为 Pages Functions：`functions/api/ai/chat.ts` → `POST /api/ai/chat`；`functions/api/dav.ts` → `POST /api/dav`。
- 本地开发时 `scripts/dev-api-plugin.ts` 将相同路径挂载到 Vite 开发服务器，行为与生产一致。
- 无需数据库、无需对象存储、无需自购服务器；同步数据存储在用户自己的 WebDAV 云盘。
