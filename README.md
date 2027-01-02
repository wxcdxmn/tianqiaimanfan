<p align="center">
  <img src="public/icons/icon128.png" alt="天恰漫翻" width="96" height="96" />
</p>

<h1 align="center">天恰漫翻 Tianqiaimanfan</h1>

<p align="center">
  <strong>在浏览器里直接翻译漫画：选图、出译文，全程本地推理</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square"></a>
  <a href="../../releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/wxcdxmn/tianqiaimanfan?style=flat-square"></a>
  <a href="#"><img alt="100% 本地推理" src="https://img.shields.io/badge/推理-100%25%20浏览器本地-6366f1?style=flat-square"></a>
  <a href="#"><img alt="语言" src="https://img.shields.io/badge/日语%20·%20中文%20·%20英语%20·%20韩语-自动识别-10b981?style=flat-square"></a>
</p>

---

把漫画页面交给它，剩下的不用管：**找气泡、认文字、擦掉原文、排上中文译文**，一气呵成。

检测、识别、去字、排版全部在浏览器端用本地 ONNX 模型跑完——**图片不会离开你的电脑**，只有识别出的文字会发给你选定的翻译服务，没有任何中间服务器。

**特性一览**

| 维度 | 支持 |
| --- | --- |
| 浏览器 | Chrome / Edge 109+（Firefox 构建随发布产出） |
| 源语言 | 日文 · 中文简繁 · 英文 · 韩文，整页语言门控自动切换 OCR 模型 |
| 目标语言 | 简体中文 / 繁体中文 |
| 翻译引擎 | 谷歌 · 必应 · MyMemory · DeepLX · 任意 OpenAI 兼容 LLM（含本地 Ollama） |
| 推理后端 | WebGPU 优先，WASM（SIMD 多线程）自动回退 |
| 模型 | 全部本地运行，首次使用按需下载并缓存，无云端 API 依赖 |

## 目录

- [它能做什么](#它能做什么)
- [安装](#安装)
- [使用](#使用)
- [配置翻译通道](#配置翻译通道)
- [工作原理](#工作原理)
- [本地模型](#本地模型)
- [本地大模型翻译（Ollama）](#本地大模型翻译ollama)
- [能力边界与使用建议](#能力边界与使用建议)
- [从源码构建](#从源码构建)
- [项目结构](#项目结构)
- [更新日志](CHANGELOG.md)
- [隐私](#隐私)
- [常见问题](#常见问题)
- [贡献者](#贡献者)
- [致谢](#致谢)
- [许可证](#许可证)
- [免责声明](#免责声明)

## 它能做什么

- **三种翻译方式**：整页一键翻译、悬停即译（`Alt+W`）、框选截图翻译（`Alt+Q`）
- **四种语言自动识别**：日文 / 简繁中文 / 英文 / 韩文。整页语言门控会采样图片区域自动切换对应的识别模型，韩漫不用手动设置
- **翻译引擎自由选择，免费通道自动兜底**：
  - 免费通道：谷歌翻译 / 必应翻译 / MyMemory / DeepLX（免 Key，端点可自建），合并请求抗限流；首选通道限流或原样回吐专名时，自动换用其余免费通道，不留下一堆没翻的气泡
  - LLM 通道：DeepSeek / GLM（智谱）/ Kimi / Qwen（百炼）/ Doubao（火山方舟）/ Gemini / OpenAI / MiniMax / MiMo（小米）/ 任意 OpenAI 兼容端点（含本地 Ollama），整页合并带上下文翻译，人名和语气前后一致；LLM 只在你显式选择它时才调用，不会偷偷消耗你的 API 额度
- **悬浮控制台（HUD）**：检测到可翻译图片时右上角出现可拖动的科技风控制台，一键翻译本页、截图选区翻译、原文/译文整页切换、简洁按钮模式，状态灯实时显示进度
- **排版讲道理**：横竖排自适应、12px 最小可读字号下限、气泡装不下时允许溢出到空白区域、水印区域识别保护
- **处理模式**：翻译、仅去字、保留原文重排，按需选择

## 安装

从 [Releases](../../releases) 下载最新压缩包并解压，然后：

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）
2. 右上角开启「开发者模式」
3. 点「加载已解压的扩展程序」，选择解压出来的目录（含 `manifest.json` 的那一层）
4. 首次使用若未自带模型，会按需下载识别模型到本地缓存（全部模型约 280 MB），之后走缓存

> **Release 压缩包说明**：
> - **完整包**（如 `ShinobuTranslator-chrome-v*.zip`）：开箱即用，解压后直接加载；
> - **增量覆盖包**（`*-overlay.zip`）：仅包含更新后的脚本与清单，不含模型资产，需覆盖解压到已有的完整扩展目录后在扩展页点「重新加载」。
> - 发布包面向 Chromium 内核浏览器（Chrome / Edge 109+）；Firefox 构建产物随发布流水线一并产出。

## 使用

**整页翻译**：扩展图标打开弹窗，或点 HUD 悬浮窗里的「翻译本页图片」。

**翻译单张图**：鼠标悬停在图片上按 `Alt+W`，或直接右键图片选择翻译。

**框选翻译**：按 `Alt+Q` 框选页面任意区域，适合不支持直接识别的站点或阅读器。

快捷键可以在浏览器的扩展快捷键管理页自定义。

## 配置翻译通道

打开扩展弹窗：

- 默认使用谷歌翻译，开箱即用，无需任何配置；弹窗里可切换到必应、MyMemory、DeepLX 或大模型。免费通道下若首选服务限流或原样回吐专名，会自动轮换其余免费通道兜底，不会消耗你的大模型额度
- 想要更好的对白质量：在「服务」里直接选「本地 Ollama」即可使用本机 Hy-MT3（无需其他配置）；或在「大模型」的「LLM 提供商」选择一家（或选「自定义」填任意 OpenAI 兼容端点），填入对应的 API Key，再把「服务」切到「大模型」

API Key 只保存在你浏览器的扩展存储里，不经过任何第三方中转。

## 工作原理

```text
图片获取 → 文本检测 → 气泡分割 → OCR 识别 → 文本翻译 → 蒙版细化 → 去字修复 → 自动排版 → 译图展示
```

视觉链路（检测 / 分割 / 识别 / 去字 / 排版）全部在浏览器端由 ONNX 模型完成，运行时按环境优先 WebGPU，回退 WASM。只有识别出的纯文本会发给翻译服务。

## 本地模型

| 模型 | 用途 |
| --- | --- |
| `detector` | 文本区域检测 |
| `PP-OCRv6_medium_det` | 检测召回兜底（漏检补框、去网点补检） |
| `bubble` | 气泡实例分割 |
| `paddleocr_v6_medium_rec` | 日中英 OCR 识别 |
| `paddleocr_v5_korean_rec` | 韩文 OCR 识别（整页语言门控自动启用） |
| `inpaint` | AOT 去字修复 |

模型文件在首次使用时自动下载并缓存在浏览器本地，不随仓库分发。

## 本地大模型翻译（Ollama）

识别、去字、排版本来就在本地跑，如果连**翻译**也想留在本机，可以用 [Ollama](https://ollama.com/) 跑一个本地翻译大模型（推荐腾讯混元 **Hy-MT3-1.8B**），扩展通过 OpenAI 兼容接口调用它——整条链路都不离开你的电脑。

### 1. 安装 Ollama 并导入 Hy-MT3

从 [ollama.com](https://ollama.com/download) 安装 Ollama，然后下载 GGUF 模型（HuggingFace `Tencent-Hunyuan/Hy-MT3-1.8B-GGUF`，4bit 量化约 1.4 GB，普通笔记本即可运行；配置充裕可选 7B 或 30B-A3B）。

新建一个 `Modelfile`（文件名任意，放在 GGUF 同目录）：

```dockerfile
FROM ./Hy-MT3-1.8B-Q4_K_M.gguf

# Hy-MT3 官方推荐采样参数
PARAMETER temperature 0.7
PARAMETER top_p 0.6
PARAMETER top_k 20
PARAMETER repeat_penalty 1.05
PARAMETER num_ctx 4096
```

在该目录打开终端，创建模型：

```bash
ollama create hy-mt3-local -f Modelfile
```

> 模型名 `hy-mt3-local` 可自定义，下文配置时保持一致即可；用 `ollama list` 可查看已创建的模型。

### 2. 允许浏览器扩展访问本地 Ollama

Ollama 默认只放行部分来源，需要显式允许扩展来源 `chrome-extension://`，否则请求会被 CORS 拦截：

```powershell
# Windows PowerShell（改完需重启 Ollama 服务才生效）
$env:OLLAMA_ORIGINS = "chrome-extension://*"
ollama serve
```

```bash
# macOS / Linux
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
```

验证本地模型可用：

```bash
curl http://127.0.0.1:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"hy-mt3-local","stream":false,"messages":[{"role":"user","content":"将以下文本翻译为简体中文，注意只需要输出翻译后的结果，不要额外解释:\n\nこんにちは"}]}'
```

### 3. 在扩展里启用本地模型

打开扩展弹窗，在「**服务**」下拉里选「**本地 Ollama**」即可，其他项不用配置：

| 项目 | 值（自动生效） |
| --- | --- |
| Base URL | `http://127.0.0.1:11434/v1` |
| 模型 | `hy-mt3-local:latest`（与 `ollama list` 中的名称一致） |
| API Key | 不需要 |

保存后翻译一页试试。此时识别仍由浏览器内本地 ONNX 模型完成，只有识别出的文字会发往 `127.0.0.1:11434` 上的本地模型。

选中后，「服务」下拉下方会自动探测本机 Ollama（`GET http://127.0.0.1:11434/api/tags`，约 3 秒超时），直接用一行中文告诉你当前状态：

| 状态提示 | 含义与处理 |
| --- | --- |
| 正在检查本机 Ollama… | 正在探测，通常 1 秒内出结果 |
| 已连接本机 Ollama，模型 `hy-mt3-local:latest` 可用 | 一切就绪，直接翻译即可 |
| 已连接本机 Ollama，但未找到模型 `…`。已安装：`…` | 模型名不一致：按提示里列出的名称，在「大模型 → 自定义」里改成实际模型名并重新选择 |
| 连接本机 Ollama 超时（`http://127.0.0.1:11434`） | 服务未启动或请求被拦截：先启动 Ollama，再确认已设置 `OLLAMA_ORIGINS=chrome-extension://*` 并重启 Ollama 服务 |
| 未检测到本机 Ollama（`http://127.0.0.1:11434`） | 同上；若 `curl http://127.0.0.1:11434/api/tags` 正常，通常是 CORS 来源未放行 |

> 翻译时如果模型名仍对不上（Ollama 返回 404），扩展会查一次 `/api/tags`，按去掉 `:latest` 后同名（或含 `hy-mt`）的本地模型自动重试一次，无需手动改配置。

### 使用提示

- **首次翻译较慢**：首次请求要把模型加载进内存，可能等待十几秒，之后会快很多。本地请求超时为 60 秒，超时会真实断开连接，不会堆积僵尸请求。
- **翻译与去字并行**：文字发给本地 Ollama 的同时，本地 LaMa 去字也在进行，两者互不等待，总耗时取较慢的一方。
- **显存/内存**：1.8B 4bit 量化约需 2~4 GB；跑 7B 及以上建议独立显存 8 GB 起。显存紧张时优先降低量化等级（Q4_K_M）。
- **并发与速度**：Ollama 同一时间只处理一个推理请求，扩展已对本地模型采用**逐句直译 + 串行排队**（从结构上消除小模型批量编号错位），并配合跨页人名/术语表与漏句重试；翻译整页时建议不要同时用其他应用占用显卡。
- **提示词格式**：Hy-MT3 是专用翻译模型，提示词请使用单轮 `user` 消息、不要加 system prompt，目标语言写全称（`简体中文` / `繁体中文`），官方模板见 [Hy-MT3 仓库](https://github.com/Tencent-Hunyuan/Hy-MT3)。
- **质量预期**：本地 1.8B 小模型对常规对白表现稳定且速度快；拟声词、强语境双关或复杂人称关系建议使用 7B 本地模型或云端大模型。

## 能力边界与使用建议

- **擅长场景**：常见韩漫长条漫（已针对切片贴边对话、气泡内约束排版、懒加载站点做专项优化）、日漫黑白/彩页气泡对白、英文/西语漫画页。
- **已知限制**：
  - 高度变形的手写艺术字、大面积压在复杂画面上的透明拟声词，仍可能存在漏检或擦除轻微留痕。
  - 遇到特殊阅读器或画布加密站点无法直接识别图片时，可直接按 `Alt + Q`（或点弹窗内「截图翻译」）框选翻译。
  - 完整版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 从源码构建

需要 Node.js 24+ 和 npm。

```bash
npm install
npm run dev:extension     # 开发模式（Chromium）
npm run build:extension   # 构建扩展（Chromium + Firefox 双目标）
npm run check             # 完整质量门控
```

## 项目结构

```text
apps/
  extension/        浏览器扩展（Chromium / Firefox）
  web/              网页版
  model-gateway/    模型网关
packages/
  image-pipeline/   图像与排版管线（检测、OCR、去字与排版）
  text-translation/ 翻译通道（多引擎与 LLM 供应商接入）
  model-runtime/    本地推理运行时（模型加载与 ONNX Worker）
  translator-core/  核心调度（翻译任务流程编排）
public/
  models/           模型清单与词典
  icons/            图标资源
scripts/            构建与发布脚本
tests/              自动化测试
docs/               项目文档
```

## 隐私

- 项目不内置任何 API Key
- 检测、识别、去字、排版在本地模型中完成，图片本身不上传
- 仅识别出的文字会发给你选择的翻译服务
- 使用第三方翻译或 LLM 服务时，请自行了解其隐私政策与条款

## 常见问题

**需要 API Key 才能用吗？** 不需要。默认走谷歌翻译，免费开箱即用；想要更好的对白质量再配置 LLM。

**首次使用为什么慢？** 首次要下载识别模型，且浏览器第一次推理需要初始化 WebGPU / WASM 后端与着色器缓存，之后会快很多。

**图片会上传到云端吗？** 不会。检测、识别、去字、排版全在本地完成，只有文字会被发送到你选定的翻译服务。

**韩漫和日漫混着看可以吗？** 可以。整页语言门控会自动采样识别并切换对应 OCR 模型。

**能完全离线使用吗？** 可以。翻译服务改用本地 Ollama 模型（见[本地大模型翻译](#本地大模型翻译ollama)），识别、去字、排版与翻译就都在本机完成，无需联网、无需 API Key。

## 贡献者

| 贡献者 | 角色 |
| --- | --- |
| [wxcdxmn](https://github.com/wxcdxmn) | 维护者 —— 韩文支持、排版与翻译链路优化、悬浮控制台、品牌与发布 |
| [DonutShinobu](https://github.com/DonutShinobu) | 原作者 —— 项目核心引擎与基础架构 |

## 致谢

- [manga-image-translator](https://github.com/zyddnys/manga-image-translator) —— 漫画翻译流水线的思路来源
- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) —— OCR 模型
- [onnxruntime-web](https://onnxruntime.ai/) —— 浏览器端推理运行时

第三方模型与依赖的许可证说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可证

本项目基于 [GPL-3.0](LICENSE) 开源。

## 免责声明

本项目仅供个人学习与研究，用于合法授权内容的辅助翻译。使用者应自行确认对输入图片、翻译结果及后续传播拥有合法权利，并遵守所在地法律法规与平台规则。翻译结果由模型或第三方服务生成，可能存在错误，发布或二次使用前请自行校对。
