# 同步与加密

FocusPM 采用**本地优先 + 全库端到端加密 + WebDAV 分片同步**方案。相关代码位于 [`src/sync/`](../src/sync) 与 [`src/stores/sync.ts`](../src/stores/sync.ts)。

## 为什么用 WebDAV + 代理

- 用户只需要一个支持 WebDAV 的网盘（国内最常用的是坚果云），无需自购服务器或云数据库。
- 坚果云 WebDAV 不支持浏览器跨域请求（CORS），因此前端请求发往同源 `/api/dav`，由 Cloudflare Pages Functions 转发并加入 Basic 认证头。代理不解析、不存储请求内容。
- `functions/api/dav.ts` 只允许 `PROPFIND` / `GET` / `PUT` / `DELETE` / `MKCOL` / `HEAD` / `OPTIONS` 方法，且仅允许白名单内的 WebDAV 域名（默认 `dav.jianguoyun.com`，可通过环境变量 `ALLOWED_DAV_HOSTS` 调整）。

## 加密设计

实现见 [`src/sync/crypto.ts`](../src/sync/crypto.ts)。

| 项目 | 方案 |
| --- | --- |
| 密钥派生 | 同步口令 + 16 字节随机盐 → PBKDF2-SHA256，迭代 310,000 次 → 256 位 AES-GCM 密钥 |
| 加密算法 | AES-GCM，每次加密生成 12 字节随机 IV，附加认证数据为空 |
| 密文信封 | `[1 字节版本=1][12 字节 IV][密文 + 16 字节认证标签]` |
| 记录数据 | 每个集合整体序列化为 JSON 后加密为 `FocusPM/data/<collection>.enc` |
| 归档文件 | 文件二进制读取为 ArrayBuffer 后直接加密为 `FocusPM/files/<archiveItemId>.enc` |
| 元数据 | `FocusPM/meta.json` 明文保存 `{ v, salt, iterations, createdAt }`，不含任何密钥或口令 |

- 同步口令只在本地用于派生密钥，**永远不会上传**；`meta.json` 仅提供盐与迭代次数，便于新设备用同一口令派生相同密钥。
- 首次在云端创建保险库时会生成新盐并写入 `meta.json`；新设备解锁时若云端已存在 `data/projects.enc`，会先用派生密钥尝试解密以校验口令是否正确。
- 口令错误、密文被篡改或数据损坏都会导致 AES-GCM 认证失败，并被 `normalizeCryptoError` 转换为「同步口令错误，或云端数据已损坏」。
- **「记住此设备」**：仅在用户主动勾选时，将导出的原始密钥（Base64）与盐保存在本机 `localSettings`，下次打开可免输口令自动同步；共用电脑请勿开启。点击「锁定并清除本机密钥」会立即清除。

## 远端目录结构

```text
FocusPM/
├─ meta.json                 # 明文：保险库元数据（v / salt / iterations / createdAt）
├─ data/
│  ├─ projects.enc
│  ├─ scopeNodes.enc
│  ├─ scheduleItems.enc
│  ├─ …（其余可同步集合各一个文件）
│  └─ operationLogs.enc
└─ files/
   └─ <archiveItemId>.enc    # 归档库文件原件密文
```

## 同步流程（`syncVault`）

1. 确保远端存在 `FocusPM/`、`FocusPM/data/`、`FocusPM/files/` 目录（`ensureRemoteStructure`）。
2. 对 18 个可同步集合逐一执行：
   1. 读取本地全部记录（含软删除墓碑）。
   2. 下载远端 `<collection>.enc`（不存在视为空集合）并解密。
   3. 调用 `mergeRecords(local, remote)` 做记录级合并。
   4. 若合并结果与本地不同，将合并结果批量写回本地（`bulkPut`）。
   5. 若合并结果与远端不同，将合并结果加密后上传覆盖远端文件。
3. 同步归档文件原件：
   - 遍历合并后的 `archiveItems` 中 `type === 'file'` 的条目：
     - 条目已删除（墓碑）：删除远端对应文件与本机 `fileBlobs` 记录；
     - 本地有原件、远端没有：加密上传；
     - 本地没有、远端有：下载并解密写入 `fileBlobs`；
     - 两端都有：以本地二进制为准（记录级合并已决定元数据版本）。
   - 清理远端已无对应存活条目的孤立文件。
4. 将本次合并结果保存为本地快照（`saveSnapshot`），仅保留最近 3 份。

> 同步采用「整体状态集合」模型而非操作日志：每次同步上传的是合并后的完整集合密文，简单可靠；在个人项目规模（数百至数千条记录）下体积远小于 1MB，速度很快。所有写入均为幂等覆盖，中断后重新同步即可恢复一致。

## 记录级合并规则（`mergeRecords`）

- 以 `id` 为主键对齐本地与远端记录。
- 两侧都存在时：`updatedAt` 较大者胜出；相等时优先本地（避免同毫秒抖动）。**后写覆盖**。
- 仅一侧存在时保留该侧记录。
- 软删除墓碑与普通记录一视同仁参与比较：较新的删除会覆盖较旧的修改；较新的修改也会覆盖较旧的删除（符合「后写覆盖」直觉）。
- 不同记录互不影响；返回 `localChanged` / `remoteChanged` / `pulled` 统计用于决定是否写回与上传。
- 相同数据不产生写入，避免无意义流量。

## 同步触发

- **手动同步**：顶栏同步状态按钮可打开同步对话框；「系统管理 → 云同步」中提供「立即同步」。
- **自动同步**（默认开启）：`startAutoSync` 监听 `focuspm:data-changed` 事件，变更停止约 3 秒后自动调用 `syncNow`；应用启动时若已记住密钥且开启自动同步，也会自动同步一次。
- 同步状态（`syncing` / `success` / `error`）、上次同步时间与摘要保存在同步 store 与本机设置中，顶栏与系统管理页实时展示。

## 本地快照

每次同步完成会把合并结果 JSON 存入 `syncSnapshots` 表，保留最近 3 份（按 `createdAt` 排序），用于排查问题与紧急恢复。

## 常见问题

**Q：忘记同步口令怎么办？**
无法找回。口令不上传，云端数据无法解密。只能重新设置口令创建新的保险库（或在本地清空同步密钥后重新解锁），旧云端密文需要手动在 WebDAV 中删除 `FocusPM/` 目录。

**Q：多台设备同时修改同一条记录会怎样？**
按记录级「后写覆盖」：`updatedAt` 较新的修改获胜，另一台设备的旧修改会被覆盖；不同记录之间不会互相影响。

**Q：可以使用其他 WebDAV 服务吗？**
可以。前端可在「系统管理 → 云同步」中填写任意 WebDAV 地址，但需要部署者把对应域名加入环境变量 `ALLOWED_DAV_HOSTS`（本地开发时可直接在 `.env` 中设置）。

**Q：为什么 `meta.json` 不加密？**
它是解密所需的最小元信息（盐与迭代次数），不包含任何密钥、口令或业务数据。新设备必须先读到它才能用口令派生密钥。