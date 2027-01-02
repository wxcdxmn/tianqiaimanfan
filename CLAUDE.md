# CLAUDE.md

本仓库是 **天恰漫翻（Tianqiaimanfan）** 的源码主仓（基于 npm workspaces 的 TypeScript monorepo）。

## 项目概况

- **核心产品**：`apps/extension/`（Chrome / Edge 109+ 为主，兼顾 Firefox 构建）
- **视觉流水线**：`packages/image-pipeline/`（文本检测 → 气泡分割 → OCR → 文本行合并/气泡并段 → 蒙版细化 → 去字修复 → 自动排版）
- **翻译模块**：`packages/text-translation/`（谷歌 / 必应 / MyMemory / DeepLX 免费通道轮换兜底 + 云端 LLM + 本地 Ollama / Hy-MT3 单句直译链路）
- **推理运行时**：`packages/model-runtime/`、`packages/browser-runtime/`、`packages/translator-core/`

## 开发与验证约定

- **包管理器**：仅使用 **npm**（Node.js 24+，`package-lock.json`），不要引入 pnpm/yarn 锁文件。
- **回复语言**：使用中文回复用户与编写文档、提交说明。
- **改动原则**：
  - 修改代码前先确认真实根因，避免在下游叠加互相冲突的启发式补丁。
  - 修改核心视觉/翻译/扩展逻辑时，同步补充或更新 `tests/` 下的单测。
  - 未经用户明确要求，不要随意修改 `apps/extension/public/manifest.json` 的核心描述或商店介绍，版本变更记录在 `CHANGELOG.md`。
- **提交前检查**：
  - 类型检查：`npm run typecheck`
  - 单元测试：`npm test`
  - 扩展构建：`npm run build:extension:chromium`（构建前会自动同步 ORT 运行时；模型文件按 `apps/extension/model-release.json` 校验）
- **工作区整洁**：不要把构建产物（`manifest.json`、`content.js`、`chunks/`、`*.crx`、`*.pem` 等）放到仓库根目录。
