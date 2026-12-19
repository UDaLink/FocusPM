# 开发指南

## 环境准备

- Node.js ≥ 20.19（推荐使用 22，仓库提供 `.nvmrc`）
- pnpm 10（`corepack enable` 或自行安装）
- 可选：`wrangler`（已作为 devDependency 安装，用于命令行部署到 Cloudflare Pages）

```bash
pnpm install
pnpm dev
```

默认开发地址为 Vite 输出的本地地址（通常为 `http://localhost:5173`）。开发服务器已通过 `scripts/dev-api-plugin.ts` 挂载 `/api/ai/chat` 与 `/api/dav`，与生产 Pages Functions 行为一致。

## 可用脚本

| 命令                                | 说明                                                           |
| ----------------------------------- | -------------------------------------------------------------- |
| `pnpm dev`                          | 启动 Vite 开发服务器（含 `/api` 代理）                         |
| `pnpm build`                        | `tsc --noEmit && vite build`，输出到 `dist/`                   |
| `pnpm preview`                      | 本地预览生产构建                                               |
| `pnpm typecheck`                    | TypeScript 类型检查                                            |
| `pnpm lint`                         | ESLint 检查                                                    |
| `pnpm format` / `pnpm format:check` | Prettier 格式化 / 检查                                         |
| `pnpm test` / `pnpm test:watch`     | Vitest 单元测试（单次 / 监听）                                 |
| `pnpm deploy`                       | 构建并执行 `wrangler pages deploy dist --project-name focuspm` |

> 环境变量：本地开发可在仓库根目录创建 `.env`（已被 `.gitignore` 忽略）设置 `ALLOWED_AI_HOSTS` / `ALLOWED_DAV_HOSTS`，参考 `.env.example`。请勿提交任何真实密钥或个人配置。

## 代码组织约定

- **路径别名**：`@/*` → `src/*`，`@functions/*` → `functions/*`。
- **页面**：`src/features/<domain>/<Page>.tsx`，默认导出；路由在 `src/App.tsx` 懒加载注册。
- **通用组件**：`src/components/ui` 为基础控件与反馈组件；`DataTable`、`MindMap`、`GanttChart`、`PersonSelect` 在 `src/components/` 下直接导入。
- **数据访问**：页面只调用 `src/db/hooks.ts` 读取、`src/db/repo.ts` 写入，不直接写 Dexie 查询（备份、聚合、同步等底层模块除外）。
- **数据变更事件**：所有写入最终调用 `emitDataChanged()` 派发 `focuspm:data-changed`，用于触发自动同步与跨组件刷新。
- **命名一致性**：菜单、设置、文档、代码中同一功能只使用一个名字——工作台、项目中心、资源中心、客户中心、资料中心（页内切换：归档库 / 模板库）、系统管理、AI 助手、云同步。
- **不提交**：临时文件、构建产物（`dist/`）、个人配置（`.env` 等）已在 `.gitignore` 中排除。

## 测试

测试位于 `tests/`，使用 Vitest + jsdom + `fake-indexeddb`（在 `tests/setup.ts` 中引入）：

| 文件                            | 覆盖内容                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `tests/crypto.test.ts`          | 密钥派生与复用、加解密往返、错误口令、密文篡改、随机 IV                                               |
| `tests/merge.test.ts`           | 记录级合并：远端 / 本地较新、时间戳相同、新增、软删除墓碑、无变化                                     |
| `tests/aggregate.test.ts`       | 工作台自动待办规则与排序、进度汇总（`linkId` / `parentId` / 多层 / 环保护）、树构建、后代收集、周日期 |
| `tests/changeset.test.ts`       | AI 变更集应用、部分勾选、非法操作、项目 / 资源档案级联删除与撤销                                      |
| `tests/people.test.ts`          | 资源中心 / 客户中心独立去重、跨中心独立档案与级联清理全部引用                                         |
| `tests/sync-engine.test.ts`     | 同步引擎：跳过下载、ETag/版本记录、If-Match 快路径、412 冲突回退、能力探测                            |
| `tests/dav.test.ts`             | WebDAV 客户端：目录探测、批量上传、条件写入（If-Match）与错误处理                                     |
| `tests/dav-cors.test.ts`        | 代理 API 的 CORS / Private Network Access 预检与来源限制                                              |
| `tests/backup.test.ts`          | 导出、清空（重写默认模板）、导入恢复、非法备份校验                                                    |
| `tests/migration.test.ts`       | Dexie v2 升级：移除 people 表、旧人员引用清空与墓碑同步                                               |
| `tests/mindmap-adapter.test.ts` | 思维导图适配层：虚拟根与向右展开、排序/标签/样式、扁平化、差异写回、折叠迁移、同步判断                |
| `tests/person-search.test.ts`   | 人员模糊搜索：多字段匹配、排序、高亮区间、拼音全拼/首字母按需加载与缓存                               |
| `tests/person-select.test.tsx`  | PersonSelect：资源 / 客户 / 两边三种来源筛选、来源标识、新建到对应中心与自动选用                      |
| `tests/markdown.test.ts`        | XSS 转义、安全链接协议、标题 / 列表 / 表格 / 代码块渲染                                               |

新增核心逻辑时请补充对应单元测试，确保 `pnpm test` 全部通过。

## 数据流速览

```text
用户操作 → 页面调用 repo.createRecord / updateRecord / deleteRecord
        → Dexie 写入（软删除、updatedAt）
        → emitDataChanged() 派发 focuspm:data-changed
        → useLiveQuery 订阅刷新页面
        → startAutoSync 防抖 2 秒后触发 syncNow（若已解锁且开启自动同步）
```

AI 写入路径：

```text
用户对话 → runAgent（模型返回 tool_calls）
        → executeTool：query_data 直接读库；写操作进入 ChangeSetBuilder
        → 助手消息附带 ChangeSet → 侧边栏预览卡片
        → 用户确认 → applyChangeSet 事务写入 + OperationLog
        → emitDataChanged()（页面刷新 + 自动同步）
        → 需要时 undoOperationLog 按快照逆序撤销
```

## 本地联调建议

- **AI**：在「系统管理 → AI 模型」填入有效 Key，点击「连接测试」；开发环境下 `/api/ai/chat` 由 Vite 插件代理，可直接联调流式输出与工具调用。
- **WebDAV**：准备坚果云应用密码在「系统管理 → 云同步」测试连接；可在一个浏览器普通窗口与一个无痕窗口分别解锁同一 WebDAV 账号与口令，验证双向同步与冲突合并。
- **PWA / 离线**：`pnpm build && pnpm preview` 后可在 Chrome DevTools → Application 中检查 Service Worker、Manifest 与离线访问。

## 发布流程（维护者）

1. 确认 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 全部通过。
2. 更新 `CHANGELOG.md` 与版本号（`package.json`）。
3. 按 Conventional Commits 提交并打 tag（如 `v1.0.0`）。
4. 在 Cloudflare Pages 触发自动部署（或本地执行 `pnpm deploy`）。
5. 在 GitHub Release 中发布更新说明。
