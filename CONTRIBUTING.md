# 贡献指南

感谢你愿意为 FocusPM 做出贡献！无论是报告问题、改进文档还是提交代码，都请先阅读本指南。

## 行为准则

参与本项目即表示你同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 开始之前

- 提交 Issue 前请先搜索是否已有相同问题。
- 较大的功能改动建议先开 Issue 讨论方向，再动手实现。
- 安全漏洞请勿公开提交 Issue，参见 [SECURITY.md](SECURITY.md)。

## 开发流程

```bash
pnpm install
pnpm dev
```

提交变更前请确保以下命令全部通过：

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## 代码规范

- 使用 TypeScript 严格模式，避免 `any`（必要的边界处请加注释说明）。
- 代码格式由 Prettier 管理：`pnpm format` / `pnpm format:check`。
- 遵循现有目录结构：业务页面放 `src/features/<模块>`，通用组件放 `src/components`，数据访问放 `src/db`，同步逻辑放 `src/sync`，AI 逻辑放 `src/ai`。
- 同一功能在菜单、设置、文档、代码中只使用一个名字（见 `docs/requirements-and-acceptance.md` 中的模块命名）。
- 不把临时文件、构建产物、个人配置放入源码目录；敏感配置一律放本地环境变量或本机设置。
- 新增或修改核心逻辑（加密、合并、进度汇总、AI 变更集、备份、聚合规则等）时，请同步补充单元测试。
- 不主动引入新的重型依赖；如确有必要，请在 PR 中说明理由与包体积影响。

## 提交信息（Conventional Commits）

使用约定式提交，例如：

- `feat(schedule): 支持甘特图拖拽调整进度`
- `fix(sync): 修复 WebDAV 目录解析大小写问题`
- `docs(readme): 补充坚果云配置说明`
- `refactor(db): 拆分聚合规则模块`
- `test(crypto): 增加密文篡改场景测试`

常用类型：`feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`。

## 提交 Pull Request

1. 从 `main` 创建特性分支（如 `feat/gantt-improve`）。
2. 保持变更聚焦，一次 PR 解决一个问题，不顺手修改无关代码。
3. 填写 PR 模板，说明改动内容、关联 Issue 与验证方式。
4. 确保 CI（lint / typecheck / test / build）全部通过。
5. 维护者评审通过后合并；除非项目要求，请勿在 PR 中提交构建产物。

## 文档更新

若改动涉及用户可见功能、配置项、部署方式或数据结构，请同步更新 `README.md` 或 `docs/` 下对应文档。

感谢你的贡献！