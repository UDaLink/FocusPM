# FocusPM

> 面向个人项目经理的本地优先（Local-first）项目管理工作台 · Web / PWA

FocusPM 是一款为**个人项目经理**打造的开源项目管理工作台：把散落在 Excel、聊天记录和纸质笔记里的项目信息收拢到一处，用最少的管理动作抓住重点。数据默认保存在浏览器本地，支持端到端加密的 WebDAV 跨设备同步、PWA 离线安装和可确认、可撤销的 AI 助手。

[English intro](#english) · [需求与验收标准](docs/requirements-and-acceptance.md) · [贡献指南](CONTRIBUTING.md)

## 功能概览

- **工作台** — 自动汇总各项目的会议待办、问题、风险、临近交付物与任务，支持手动补充待办与日程；最近项目按访问时间自动排序并支持置顶。
- **项目中心** — 单项目空间包含：项目信息、范围管理、进度管理、团队管理、相关方管理、会议管理、风险管理、问题管理、交付物清单、项目资料、项目复盘。
  - 范围管理：同一棵 WBS 树，思维导图 / 表格双视图；思维导图支持拖拽调整层级与顺序、双击改名、单击选中后快捷编辑、节点右侧「+」添加子项、画布平移缩放、撤销重做。
  - 进度管理：里程碑计划 / 项目计划 / 开发计划三份清单，每份均支持思维导图 / 甘特图 / 表格三视图；思维导图交互与范围管理一致（根节点显示「项目名 · 计划名」）；甘特图支持日 / 周 / 月缩放、拖拽改期、拖动进度、依赖连线与今日线；子项进度自动汇总到父项。
  - 交付物清单：名称、所属阶段、验收标准、计划 / 实际交付日期、状态与关联资料。
  - 项目资料：账号密码（掩码显示、可复制）、文档链接（自动汇总到归档库）、备注。
- **资源中心 / 客户中心** — 两个独立档案库：资源中心只维护团队成员，客户中心只维护客户及相关方；都可直接新增、编辑、删除、搜索，并统计该档案在项目中的全部引用。团队管理只从资源中心选人，相关方管理只从客户中心选人；范围 / 进度 / 风险 / 问题负责人及会议参会人 / 行动项负责人可同时从两边选并标明来源。所有选择框支持模糊搜索（姓名 / 单位 / 岗位 / 电话 / 邮箱，以及姓名拼音全拼与首字母，词库按需加载），搜不到时可选择「新建到资源中心」或「新建到客户中心」并预填关键词。删除档案会同步清理所有项目引用。
- **资料中心** — 独立一级入口，页内切换归档库与模板库：归档库可上传文件原件（本地 IndexedDB 保存并随加密数据同步）、登记外部链接，并自动汇总各项目资料的文档链接；模板库提供文本模板，可在会议纪要和项目复盘中一键套用。
- **AI 助手** — 右侧推拉式侧边栏（桌面上可拖拽调宽）：
  - 通过对话读取、汇总系统信息，也可让 AI 新增 / 修改 / 删除任意模块数据。
  - **草稿确认制**：AI 的写操作先生成「变更预览卡片」，可勾选条目、编辑字段，确认后写入并记录操作日志，支持一键撤销。
  - 上传资料（PDF / Word / Excel / CSV / Markdown / TXT / JSON 在浏览器本地解析，图片交给视觉模型）→ AI 整合成结构化草稿 → 确认录入系统；不保存原件。
  - 多会话对话记录随加密数据同步。
- **数据与同步** — 全库端到端加密（PBKDF2-SHA256 310,000 次迭代 → AES-GCM，随机 IV）；通过 WebDAV（默认适配坚果云）按集合分片、记录级合并（`updatedAt` 后写覆盖 + 软删除墓碑）；本地保留最近 3 份合并快照。
- **外观与体验** — 中文界面，桌面完整 + 移动端轻量；亮色 / 暗色 / 跟随系统；现代极简高信息密度风格，主色经典蓝 `#2563EB`。
- **开源规范** — MIT License、文档、贡献指南、Issue / PR 模板与 GitHub Actions CI。

## 技术栈

- **前端**：React 19、TypeScript、Vite 8、Tailwind CSS v4、自建 shadcn 风格 UI 组件
- **数据**：Dexie（IndexedDB）、Zustand、date-fns、lucide-react、sonner
- **交互**：mind-elixir（思维导图，MIT）、pinyin-pro（人员搜索拼音按需加载）、@tanstack/react-virtual（大数据量表格虚拟滚动）、自研甘特图
- **资料解析**：pdfjs-dist、mammoth、xlsx（全部在浏览器本地完成）
- **PWA**：vite-plugin-pwa（Workbox 自动更新、离线可用）
- **服务端**：Cloudflare Pages + Pages Functions（仅作为 AI 与 WebDAV 的同源转发代理，不保存任何数据、不需要自购服务器）

> 为什么需要 Serverless 代理？AI 模型服务与坚果云 WebDAV 均不支持浏览器跨域（CORS）请求，因此需要一个轻量同源代理转发。Cloudflare Pages 免费额度即可运行，且 Pages Functions 随前端一起部署。

## 快速开始

### 环境要求

- Node.js ≥ 20.19（推荐 22，见 `.nvmrc`）
- pnpm 10（启用方式：`corepack enable`）

### 本地开发

```bash
pnpm install
pnpm dev
```

开发服务器会同时挂载与生产一致的 `/api/ai/chat` 和 `/api/dav` 代理（见 `scripts/dev-api-plugin.ts`）。

### 质量检查

```bash
pnpm lint         # ESLint
pnpm typecheck    # TypeScript 类型检查
pnpm test         # Vitest 单元测试
pnpm build        # 类型检查 + 生产构建
```

### 环境变量（仅部署时可选）

| 变量                | 说明                                     | 默认值                                                                                                                |
| ------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ALLOWED_AI_HOSTS`  | 允许代理的 AI 模型域名白名单（逗号分隔） | `api.deepseek.com, ark.cn-beijing.volces.com, dashscope.aliyuncs.com, api.moonshot.cn, api.openai.com, openrouter.ai` |
| `ALLOWED_DAV_HOSTS` | 允许代理的 WebDAV 域名白名单（逗号分隔） | `dav.jianguoyun.com`                                                                                                  |

## 部署（无需自购服务器）

1. 将仓库推送到 GitHub（作者验收后操作）。
2. 在 [Cloudflare Pages](https://pages.cloudflare.com/) 创建项目并连接该仓库：
   - **构建命令**：`pnpm build`
   - **构建输出目录**：`dist`
   - 仓库根目录下的 `functions/` 会被自动识别为 Pages Functions。
3. （可选）在 Pages 项目的「环境变量」中配置 `ALLOWED_AI_HOSTS` / `ALLOWED_DAV_HOSTS`。
4. 绑定自定义域名后，在浏览器打开并「安装为应用」，即可像桌面软件一样使用并离线访问。

命令行部署（可选）：

```bash
pnpm build
pnpm deploy --project-name <你的 Pages 项目名>
```

## 使用指南

### 1. 配置 AI 模型

进入 **系统管理 → AI 模型**，填写：

- **Base URL**：默认 `https://api.deepseek.com/v1`
- **API Key**：你自备的模型服务 Key（仅保存在本机浏览器）
- **对话模型**：默认 `deepseek-chat`
- **视觉模型**：上传图片资料时使用；不使用图片解析可留空

点击「保存配置」后可点击「连接测试」验证连通性。若使用白名单之外的模型域名，请在部署环境变量 `ALLOWED_AI_HOSTS` 中追加。

### 2. 配置云同步（坚果云 WebDAV）

1. 登录坚果云，在「账户信息 → 安全选项 → 第三方应用管理」中生成一个**应用密码**。
2. 在 FocusPM 的 **系统管理 → 云同步** 中填写：
   - WebDAV 地址：`https://dav.jianguoyun.com/dav/`（默认）
   - WebDAV 账号：坚果云登录邮箱
   - WebDAV 应用密码：刚生成的应用密码
3. 点击「测试连接」，保存配置。
4. 输入并牢记**同步口令**，点击「解锁并同步」：
   - 首次使用会创建加密保险库；其他设备输入同一口令即可拉取并解密云端数据。
   - 同步口令只用于本地派生加密密钥，**不会上传**，遗失无法找回。
   - 可在个人设备勾选「记住此设备」，共用电脑请勿勾选。

> 同步策略：仅对远端有变化的集合下载密文 → 解密 → 与本地按记录 `updatedAt` 合并（较新覆盖，软删除墓碑参与合并）→ 写回本地 → 将合并结果加密上传；远端未变时只上传本地改动（支持 `If-Match` 时合并为一次请求）。归档库文件原件保存在本地 IndexedDB `fileBlobs`，同样会加密上传到 `FocusPM/files/`。
>
> 加速提示：在本机运行 FocusPM 本机服务（`127.0.0.1:8788`）后，线上版（`focuspm.pages.dev`）会自动探测并改走本机服务直连坚果云；Chrome 142+ 需在网站设置中允许「本地网络访问」并刷新页面，未授权时会自动使用线上代理。

### 3. 数据备份

**系统管理 → 数据管理** 支持导出明文 JSON 备份、导入恢复与清空本地数据（保留 AI / 云同步配置）。备份不包含归档文件原件与本地凭证，请妥善保管。

## 项目结构

```text
FocusPM/
├─ .github/                 # CI 工作流与 Issue / PR 模板
├─ docs/                    # 需求、架构、数据模型、同步与 AI 文档
├─ functions/               # Cloudflare Pages Functions（AI / WebDAV 代理）
│  └─ api/
│     ├─ ai/chat.ts
│     └─ dav.ts
├─ public/                  # 静态资源与 PWA 图标
├─ scripts/                 # 开发期代理插件等脚本
├─ src/
│  ├─ ai/                   # 提示词、工具定义、变更集、流式客户端、资料解析
│  ├─ components/           # UI 基础组件、数据表格、思维导图、甘特图、布局
│  ├─ db/                   # Dexie 数据库、仓储、聚合规则、备份
│  ├─ features/             # 各业务页面与 AI 侧边栏
│  ├─ lib/                  # 通用工具与常量选项
│  ├─ stores/               # Zustand 状态（UI / AI / 同步）
│  ├─ styles/               # Tailwind v4 全局样式
│  ├─ sync/                 # E2EE 加密、WebDAV 客户端、合并与同步引擎
│  └─ types/                # 领域模型类型
└─ tests/                   # Vitest 单元测试
```

更多细节见 [架构说明](docs/architecture.md)、[数据模型](docs/data-model.md)、[同步与加密](docs/sync-and-encryption.md)、[AI 集成](docs/ai-integration.md)、[开发指南](docs/development.md)。

## 参与贡献

欢迎提交 Issue 与 Pull Request。开始之前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 安全

如果发现安全问题，请不要公开提交 Issue，按 [SECURITY.md](SECURITY.md) 中的方式私下反馈。

## 许可证

[MIT](LICENSE) © 2026 UDaLink

---

<span id="english"></span>

## English

FocusPM is an open-source, local-first project management workbench for individual project managers, delivered as a Web / PWA app. It brings a personal dashboard, per-project workspace (scope, schedule with mind map / Gantt / table views, team, stakeholders, meetings, risks, issues, deliverables, resources, retrospective), independent resource and customer directories, and archive / template libraries into one lightweight tool.

Data lives in the browser (IndexedDB) by default, and can be synced across devices through any WebDAV server (Jianguoyun is supported out of the box) with full end-to-end encryption. An AI assistant sidebar can read and summarize your workspace, and turn uploaded documents into reviewable change sets that you can confirm, edit or undo. A small Cloudflare Pages Functions proxy forwards requests to OpenAI-compatible model APIs and WebDAV providers.

Licensed under the [MIT License](LICENSE).
