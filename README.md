# 英语学习阅读器（English Learner Reader）

> 一个"把英文长文读成可复习词库"的本地优先阅读器：导入 PDF / DOCX / TXT / HTML，点词即译，译后可一键收藏，收藏后按录入节奏自动分批复习，并支持词根词缀拆解、扫描件 OCR、AI 对话与 Agent 待办核验。
>
> 当前形态：**单文件 HTML 应用**（707 KB / 14,136 行）+ **拆解版工程**（30 个 JS + 13 个 CSS）+ **本地辅助服务**（离线翻译、OCR、Agent 桥接）+ **桌面 / 安卓发行包**。
>
> **本仓库当前收录范围**：仅**拆解版工程**（`modular/`，含 30 个 JS、13 个 CSS、本地化第三方库与离线词典 `ecdict.js`）。单文件版 HTML、本地辅助服务与桌面/安卓发行包**尚未纳入本仓库**，后续陆续补充。

## 仓库结构

```
.
├── README.md                       # 本文件（项目总说明）
├── docs/
│   ├── 拆解版说明与文件位置.md        # 拆解版逐文件职责、加载顺序、二次开发指引
│   └── BUILD_CHANGELOG.md          # 构建与性能改动记录
└── modular/                        # 拆解版工程（开发载体）
    ├── index.html                  # 骨架 + 资源引用清单
    ├── css/                        # 01-base.css ~ 13-ocr.css
    ├── js/                         # 00-pdf-lib.js ~ 29-app-init.js
    ├── libs/                       # mammoth / pdf.min / pdf.worker（本地化）
    ├── pdfjs/                      # cmaps 与 standard_fonts
    └── ecdict.js                   # ECDICT 离线词典（221k 词条）
```

拆解版**不支持 `file://` 直接打开**（`fetch` / 动态 `import` 会被拦截），本地调试请在 `modular/` 目录起一个静态 HTTP 服务后访问 `index.html`。

本文档基于仓库内真实代码、`变更日志_24` ~ `变更日志_33`、`BUILD_CHANGELOG.md`、`使用说明_v1.0.2.md`、`工程详细介绍_20261208.md` 核对撰写。凡是**推测**、**尚未验证**或**文档与代码不一致**的地方，均已在文中显式标注。

---

## 目录

- [1. 项目定位与核心能力](#1-项目定位与核心能力)
- [2. 功能设计](#2-功能设计)
- [3. 技术架构](#3-技术架构)
- [4. 运行与部署](#4-运行与部署)
- [5. 仓库目录结构](#5-仓库目录结构)
- [6. 版本演进时间线](#6-版本演进时间线)
- [7. 仓库当前状态](#7-仓库当前状态)
- [8. 已知限制](#8-已知限制)
- [9. 后续计划](#9-后续计划)
- [10. 相关文档索引](#10-相关文档索引)

---

## 1. 项目定位与核心能力

### 1.1 定位

面向**英语长文精读 / 泛读**场景的个人学习工具，设计取向与常见在线词典类产品不同：

| 取向 | 具体表现 |
|---|---|
| **本地优先** | 词典（ECDICT 13 MB）、离线翻译模型（OPUS-MT 量化 ONNX）、OCR 引擎全部跑在本机；无网络也能查词与离线机翻 |
| **零安装优先** | 主线形态是一个 HTML 文件，双击即用；不依赖 npm、不依赖构建工具 |
| **可复习优先** | 收藏不是终点：每个词带来源文件、录入时间、语境原句、词根词缀，最终进入分批复习表 |
| **可维护优先** | 提供"单文件版"（分发）与"拆解版"（开发）双形态，功能一致，代码同源 |

### 1.2 核心能力一览

| 能力 | 说明 | 主要实现 |
|---|---|---|
| 文档导入解析 | PDF / DOCX / TXT / 文本 / HTML，自动提取文本层与段落结构 | `FolderView`、`Parser`、pdf.js、mammoth.js |
| 三种阅读模式 | 精读（句法成分可视化）、泛读（流畅排版 + 点词）、原版 PDF（保留原版式） | `ReaderView` |
| 点词即译 | 单词气泡释义 + 双击快捷收藏（可关闭） | `ReaderView`、`TransDual`、`Translator` |
| 翻译通道分层 | 本地词典 → 本机离线引擎 → 在线多源机翻 → AI API → Agent 待办通道 | `LocalDict`、`OfflineMT`、`OnlineMT`、`TransDual`、`agent_todo.js` |
| 生词篮 | 边读边攒词，后台并发翻译，人工确认后入库 | `BufferView` |
| 生词本与导出 | 查看 / 排序 / 搜索 / 编辑 / 删改 / 导出可打印释义表与 CSV | `WordManager` |
| 复习体系 | 按"来源文件 + 录入时间（相邻 ≤2h 同批）"自动分批 | `ReviewSystem` |
| 词根词缀 | 内置 + 自建词根库，点词自动拆解，可在复习表中就地编辑 | `RootLexicon`、`RootEdit`、`RootLibView` |
| 扫描件 OCR | 导入即判扫描件、自动排队识别、启动自检与补扫、缓存导出导入 | `OcrAuto`、`OcrCacheBackup`、`ocr_service` |
| AI 对话 | 5 家供应商可切换，支持流式对话、选中文本带入上下文 | `AIChatPanel`、`AI_PROVIDERS` |
| 自由翻译悬浮窗 | 面向中英双向的独立翻译窗，可拖动、最小化，不影响正文操作 | `FreeTrans` |
| Agent 待办核验 | 点词"交办"给外部 Agent，回收译文后双栏人工核验入库 | `agent_todo.js` + `mcp_bridge` |

---

## 2. 功能设计

### 2.1 文档导入与解析

- **入口**：首页 → 文件夹 → "导入文档"；支持多选。
- **支持格式**（按主文件代码分支核实）：`.pdf`、`.docx`、`.txt` / `.text`、`.html` / `.htm`。
- **明确不支持**：`.doc` 会给出提示"请先转换为 .docx 或 .txt"，不做隐式解析。
- **解析链**：
  - PDF：pdf.js 3.11.174 提取文本层；若判定为扫描件（无有效文本层）则转入 OCR 流程，而不是把整页当空文本。
  - DOCX：mammoth.js（`libs/mammoth.browser.min.js`）抽取 RawText。
  - HTML：剥标签取正文，保留段落边界。
  - TXT：按空行分段；无空行时按单换行降级分段。
- **段落与句子**：`Parser.splitParagraphs()` 负责分段，`Parser` 另提供分句与"关键段落"识别；精读模式据此渲染句法成分。
- **文档稳定标识 `docKey`**：以文件内容指纹生成，用于 OCR 缓存匹配、阅读进度恢复与缓存导入校验（见 `变更日志_24`）。

### 2.2 阅读与排版

三种模式：

| 模式 | 交互要点 | 适用 |
|---|---|---|
| 精读 | 句法成分着色/标注（主语、谓语、从句等），由**本地规则引擎** `GrammarAnalyzer` 生成，不调用 AI | 长难句拆解 |
| 泛读 | 干净排版、连续滚动、行距/字号可调，点词出气泡 | 大量摄入 |
| 原版 PDF | 保留原版版式渲染，支持缩放与横向滚动 | 图表、公式、排版敏感文档 |

其他阅读相关能力：

- **目录面板**：可折叠，目录页码名可重命名并持久化（`reader:tocPageNames`）。
- **阅读进度**：离开阅读器前落盘；`beforeunload` 仅在真正关页面时触发，路由切换由 `Router.go()` 主动保存，避免"退出重进回到开头"。
- **PDF 原版视图性能**：v1.0.2 起改为可横向滚动容器 + `fitPdfWidth()` / `_pdfApplyScale()` 增量缩放，**只重算可视页**，最多同时渲染 8 页，解决百页文档闪退（详见 `BUILD_CHANGELOG.md`）。
- **悬浮释义**：已收藏/已注释单词 hover 直接显示中文释义，不打断阅读。
- **生词篮侧栏**：左侧缓冲区，可折叠（`buffer_collapsed`）。

### 2.3 翻译通道分层（设计核心）

翻译不是"一个接口"，而是**分层降级 + 多源竞速**：

```
第 1 层  本地词典 ECDICT（221k 词条，同目录 ecdict.js，经典 <script> 注入 window.ECDICT_PACKED）
   │  未命中
第 2 层  本机离线引擎 OPUS-MT（http://127.0.0.1:8790，隐藏 iframe + postMessage）
   │  未命中或引擎未启动
第 3 层  在线多源机翻 OnlineMT（Google → MyMemory → Lingva 竞速）
   │  未命中 / 需要语境级质量
第 4 层  AI API（Siliconflow / DeepSeek / OpenAI / Gemini / Anthropic，需自备 Key）
   │  无 Key 或额度不足
第 5 层  Agent 待办通道（127.0.0.1:8792，把任务交办出去，结果回收入待核验队列）
```

关键实现细节（均有代码依据）：

- **本地词典 `LocalDict`**：首次查词时扫描换行建词数索引；明确记录 `file://` 下 `fetch` / `XHR` / 动态 `import` 会被拦，**只有经典 `<script src>` 可用**，因此 ecdict 走脚本注入而非 fetch。缺失时降级为在线翻译并打日志。
- **离线引擎 `OfflineMT`**：`离线翻译引擎/` 为纯静态服务（`server.js`，1,982 字节），页面在隐藏 iframe `offline-worker.html` 内跑 transformers.js，与主页面用 `postMessage` 通信，模型为量化 ONNX（encoder ≈ 50.5 MB、decoder_merged ≈ 57.4 MB）。
- **在线多源 `OnlineMT`**：
  - 多源竞速（hedging）：主源 550 ms 未回即并发下一源，首个有效译文立即采用，其余请求 `abort`。
  - 预算控制：单源超时 3.2 s，最多重试 1 轮，指数退避 320 / 640 ms，单次总预算 5.8 s 封顶。
  - 失败分级：限流 / 网络 / 超时 / 空译文 / 原文回显，界面给一句话原因 + 重试按钮，而不是笼统报错。
  - 网络层治理：快速连点单词不再为每次点击发 1~3 个请求；API 通道可"慢慢加载"，单次在线请求预算放宽到 15 s，超时不直接判失败。
- **双通道并行 `TransDual`**：离线通道（ECDICT → opus-mt）与 API 通道（AI / 词典笔记 / MyMemory）**并行、互不阻塞**，任一通道失败只影响该通道，界面逐通道标注状态。
- **缓存**：内存 LRU + `localStorage` 持久化，命中即不再发请求。

### 2.4 点词、双击收藏与生词篮

- **点词**：气泡展示音标/词性/释义/词根拆解/语境原句，并提供"收藏 / 交办 / 管理"。
- **双击收藏（v31）**：双击单词 = 翻译 + 收藏，覆盖精读、泛读、PDF 三种视图；默认开启，可在设置 `#settings-quick-save` 关闭。
  - 关键函数：`ReaderView.onWordDblClick()`（主文件约 8,713 行）、`ReaderView.quickSaveWord()`（约 8,745 行）、`ReaderView.quickSaveEnabled()`（约 8,708 行）、`SettingsView.setQuickSave()`（约 13,608 行）。
  - 防重复：`_quickSaveInflight` 按小写词去重；已收藏则提示并展示释义，不重复入库。
  - PDF 气泡同时绑定 `onclick=onWordClick` 与 `ondblclick=onWordDblClick`，因此单击/双击互不抢占。
- **生词篮 `BufferView`**：点词自动入篮 → 后台并发翻译（待译 / 翻译中 / 完成 / 失败 / 已收藏）→ 用户自主决定是否收藏；复用 `Translator` 缓存避免重复请求。

### 2.5 词库管理与导出

`WordManager` 集中管理 `DB.notes`：

- 查看、排序、搜索、就地编辑（拼写 / 释义 / 词根词缀）、单条删除、批量删除、清空。
- 导出**可打印 HTML 释义表**（A4、`@media print` 分页 + 页码 + 表头重复）与 **CSV**。
- 与生词篮、页面已收藏标记双向同步，不影响选词收藏与悬浮释义。

### 2.6 复习体系

`ReviewSystem` 的批次算法是本项目差异化能力之一：

1. 先按**词汇来源文件**分组；
2. 组内按**录入时间升序**扫描，相邻两词录入时间差 > 2 h 即切新批（≤2 h 同批）；
3. 复杂度 O(n log n)，**纯内存派生，不落库**——`DB.notes` 是唯一真相源，词库一变即重建/局部插入，绝不同步两份数据。

- 无时间信息的旧词会被跳过并计数提示。
- 复习表支持就地编辑词条、重命名批次（只改展示名，不影响分批结果）。
- 词根词缀编辑统一走 `DB.setNoteFields(id, { rootsOverride })`，保证"修改对本项目任何场景生效"。

### 2.7 词根词缀

- **数据结构**：`{ id, root, variants[], meaning, type: prefix|root|suffix, builtin, createdAt }`。
- **匹配规则**：词条中写的 `-` 仅表示连接方向，参与匹配时一律剥离，按纯英文字母串比较（`变更日志_09` 修复过匹配算法）。
- **词根库本身也是数据**：`RootLexicon` 通过 `DB.saveRootsSoon` 防抖落库，写前留快照，失败可回滚，不丢用户条目。
- **管理界面 `RootLibView`**：三处入口（首页顶栏、阅读工具栏、点词卡片"管理"），支持搜索、按类型/来源筛选、增删改、恢复默认、导入导出。
- **v32 修复**：此前"词根库只显示前 31 条"的误判已修复，并增加库完整性自愈。

### 2.8 OCR（扫描件识别）

- **服务**：`ocr_service/server.py`，`http://127.0.0.1:8791`，`POST /ocr`，请求 `{ image(必填), lang, pageNum }`，响应 `{ pageNum, width, height, elapsed, lines, words }`；识别引擎为 rapidocr-onnxruntime（PP-OCRv4 det+rec），纯 Python，不依赖未签名 exe；词表 `lexicon.txt.gz`（1.34 MB）用于最大匹配切分。
- **自动化 `OcrAuto`（v29）**：
  1. 导入扫描件即排队识别；
  2. 启动轻量自检 + 卡片徽标 + 缺失自动补扫；
  3. 缓存持久化状态与引导。
  - **红线**：完整度判断只读元数据（`pageTextLayer` / `pageCount` / `ocr.cachePages` / `ocr.status`），并借一次 IndexedDB keys 扫描判断缓存是否还在，**全程不打开 PDF、不逐本渲染**。
- **缓存备份 `OcrCacheBackup`（v24）**：把 IndexedDB 中全部 `ocr:<docId>` 记录打包为 `ocr-cache.json` 导出；导入时校验文件标识与版本，按 `docKey`（内容指纹）匹配现有文档，命中才逐页回写缓存与文本层标记；匹配不上或损坏的条目一律跳过，且只碰 OCR 缓存与 `doc` 的元数据，不动 PDF 二进制、笔记与阅读进度。
- **优化与教训**：
  - v25：词表最大匹配切分、`lru_cache`、auto 版面判档、HTTP 响应透传档位、按批喂入。
  - v27：修复"已有 OCR 缓存不被复用"（缓存命中判断顺序错误）。
  - v28：并行提速改造 + 实测——结论是**并行反而变慢**，因此保留串行档位，更深入优化需单独授权。
  - v30：修复"有文本层的 PDF 被判为扫描件"（文本层有效性判定过严）。

### 2.9 AI 对话与自由翻译悬浮窗

- **AI 对话 `AIChatPanel`**：仿 Trae 风格侧栏，支持流式输出、把当前选中文本作为上下文带入；可附着在阅读视图，也可从自由翻译窗唤起。
- **供应商抽象 `AI_PROVIDERS`**（5 家，全部在前端常量里，可加）：

| key | 名称 | baseUrl | 默认模型 | 鉴权 |
|---|---|---|---|---|
| `siliconflow` | 硅基流动 | `https://api.siliconflow.cn/v1` | `Qwen/Qwen3-8B` | bearer |
| `deepseek` | DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` | bearer |
| `openai` | OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` | bearer |
| `gemini` | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-1.5-flash` | api-key |
| `anthropic` | Anthropic Claude | `https://api.anthropic.com/v1` | `claude-3-5-sonnet-20241022` | bearer |

- **自由翻译悬浮窗 `FreeTrans`**：独立窗口，可拖动、可最小化、不遮挡正文操作区；支持中英双向（P0 新增中译英方向条）；复用 AI 配置与免费词典链路。

### 2.10 Agent 待办核验（v33）

这是为"**没有可用 AI Key，但手边有一个能调模型的 Agent**"这一现实约束设计的第五通道。

- **形态**：宿主 `英语学习阅读器.html` **零改动**，新增独立模块 `agent_todo.js`（87,874 字节 / 1,880 行），构建时内联为成品 `英语学习阅读器_待办核验版.html`（795,267 字节 / 16,022 行）。
- **模块分区**（模块头注释原文）：`A. Adapter` 宿主能力适配层 → `B. TaskStore` 队列持久化（`localStorage` key `marvis:taskdock:v1`）→ `C. Snapshot` 原词信息快照 → `D. Machine` 状态机 → `E. Bridge` 与 `127.0.0.1:8792` 通信 → `F. AgentTodo` 业务层 → `G. UI` 入口注入与双栏审核页。
- **五处入口**：收藏栏卡片、词库、单词详情页、自由翻译悬浮窗、首页待办处理中心。
- **入队快照**：离线词库译法、API 译文、语境原句、词根匹配结果（供 Agent 判断，不必回传原文）。
- **状态流**：未办理 → 正在办理 → 待核验办理 → 已办理。
- **触发**：用户在 Marvis 侧说"处理待办"，按时间顺序批量处理；结果回收后进入**双栏审核页**，左为原词信息、右为 Agent 结果，字段可改（含词根），采用后可新增或更新词库并全局同步，支持多选批量审核。
- **写库保护**：`finalTrans` / `finalPos` 空值回退；词根为空且非显式重置时保留原 `rootsOverride`。
- **验收**：Playwright + msedge 全通过（见 `变更日志_33`）。

> ⚠️ **文档与代码存在时间差**：`工程详细介绍_20261208.md`（Draft v1）写的状态是"前端未接入"；而 `变更日志_33` 与 `agent_todo.js` 实际代码已包含 `/api/submit`、`/api/result` 调用与完整 UI。**以代码为准：前端已接入，但触发仍是"半自动队列 + 口令"**，未做定时轮询。

### 2.11 设置与个性化

`SettingsView` 覆盖：AI 供应商 / baseUrl / 模型 / Key、快捷收藏开关、OCR 面板（持久化与统计）、折叠项、阅读偏好。配置统一存 `DB.data.settings`（`localStorage`）。

---

## 3. 技术架构

### 3.1 前端结构

- **无框架、无构建**：原生 HTML + CSS + ES5/ES6 语法，模块以**对象字面量**组织（`const ReaderView = { ... }`），全部挂在 `window` 上，脚本顺序加载即完成依赖装配——这也是"单文件版"能成立的根因。
- **两类形态同源**：
  - 单文件版：所有 CSS/JS 内联进一个 HTML（707 KB / 14,136 行）。
  - 拆解版：`index.html` 13 KB 骨架 + 13 个 CSS（1,170 行）+ 30 个 JS（12,830 行）；详见《拆解版说明与文件位置.md》。
- **核心模块图谱**：

```
基础层   FStore(IndexedDB 文件存储) / DB(localStorage 数据层) / 01-data-constants
配置层   AI_PROVIDERS / MEDICAL_ABBREVIATIONS / VIEW_OPTS
路由层   Router → HomeView / FolderView / ReaderView / ReviewSystem
阅读层   Parser / GrammarAnalyzer / ReaderView / 05-pdf-original + pdf.js
翻译层   LocalDict → OfflineMT → OnlineMT → Translator → TransDual
词汇层   BufferView / WordManager / ReviewSystem / RootLexicon / RootEdit / RootLibView
AI 层    AIHelper / AIChatPanel / FreeTrans
OCR 层   OcrAuto / OcrCacheBackup ← ocr_service(8791)
Agent 层 agent_todo.js ← mcp_bridge(8792)
UI 基座  Modal / Toast / HoverTip / SelectionToolbar
```

### 3.2 本地服务与端口

| 端口 | 服务 | 进程 / 文件 | 说明 |
|---|---|---|---|
| 8790 | 离线翻译引擎 | `离线翻译引擎/server.js`（Node 静态服务） | 提供页面与模型资源；翻译在浏览器 iframe 内用 transformers.js 完成，**无 HTTP 翻译 API** |
| 8791 | OCR 识别服务 | `ocr_service/server.py` | `POST /ocr`，rapidocr-onnxruntime，Python 标准库 + 少量依赖 |
| 8792 | Agent 桥接服务 | `mcp_bridge/server.py` | 队列式翻译交办：`GET /health`、`POST /api/submit`、`GET /api/pending`、`GET /api/result?rid=` |
| 8795 | 桌面端页面端口 | Electron `main.js` | 桌面版固定端口托管 `web/` |
| 7480 / 7481 | Marvis daemon | 外部程序 | 非本项目代码，Agent 侧依赖 |

**启动方式**：`一键启动阅读器.bat` 探测 Python（优先 Marvis 内置 `runtime\python311\python.exe`，再 PATH，再 `py -3`）→ 拉起 8791 与 8790（后台隐藏）→ 打开 `英语学习阅读器.html`；参数 `nolaunch` 表示只起服务不弹浏览器（自测用）。停止用 `停止本地服务.bat`。

**桥接服务状态机**：队列目录 `mcp_bridge/队列/{pending,results,failed}`；写入为**原子写**；状态 `pending → done / expired / failed`；租约超时 300 s；`requestId` 形如 `YYYYMMDD_HHMMSS_xxxxxxxx`；`自检.py` 覆盖 8 项，历史记录 8/8 通过。

### 3.3 数据存储

| 介质 | 存什么 | 关键点 |
|---|---|---|
| `localStorage` 主键 `paperreader_data` | 文档元数据、词库 `notes`、词根库、设置、阅读进度 | `DB.load()` 一次读入内存，写回整体序列化；主文件内 `localStorage` 调用约 48 处（`工程详细介绍` 记为 44 处，统计口径不同，量级一致） |
| `localStorage` 散键 | `buffer_collapsed`、`reader:tocPageNames`、离线翻译缓存、`marvis:taskdock:v1`（v33 队列） | 均为轻量状态，不做大对象 |
| `IndexedDB` 库 `paperreader_fs` / 表 `files` | PDF 原始二进制 `{ key, blob, size, at }` | IndexedDB 优先，旧 `base64` localStorage 兜底；启动时 `DB.migratePdfToFs()` 自动迁移旧数据（异步，不阻塞首屏） |
| `IndexedDB`（OCR） | `ocr:<docId>` 逐页识别结果 + 文本层标记 | 可整体导出为 `ocr-cache.json` |

> 设计取舍：**大对象进 IndexedDB，小状态进 localStorage**。代价是数据被锁在浏览器 profile 里，无法跨设备同步、APK 卸载即清空（见第 8 节）。

### 3.4 第三方依赖（均已本地化）

| 依赖 | 版本 / 体积 | 用途 |
|---|---|---|
| pdf.js | 3.11.174（`libs/pdf.min.js` 320 KB + `pdf.worker.min.js` 1.09 MB + `pdfjs/cmaps` 169 + `standard_fonts` 16） | PDF 解析与原版渲染 |
| mammoth.js | `libs/mammoth.browser.min.js` 643 KB | DOCX → 文本 |
| ECDICT | `ecdict.js` 13,034,264 字节，221k 词条 | 离线词典 |
| transformers.js + onnxruntime-web | 873 KB + 21.6 MB WASM | 浏览器内跑 OPUS-MT |
| OPUS-MT en-zh（量化） | 50.5 MB + 57.4 MB | 离线机翻 |
| rapidocr-onnxruntime | Python 包 | OCR |

---

## 4. 运行与部署

### 4.1 单文件版（推荐给普通用户）

1. 取 `英语学习阅读器.html` 与同目录 `ecdict.js`（缺 ecdict 会降级为在线翻译）。
2. 需要 PDF / DOCX 时，同目录保留 `libs/`、`pdfjs/`（单文件版把 pdf.js 指向同目录 `pdfjs/` 资源，用于 cMap 与内嵌字体，避免 Identity-H 中文乱码）。
3. 需要离线机翻 / OCR 时，保留 `离线翻译引擎/`、`ocr_service/`，双击 `一键启动阅读器.bat`。
4. 只要查词和在线机翻：直接双击 HTML 即可（无需任何服务）。

### 4.2 待办核验版

用 `英语学习阅读器_待办核验版.html` 替代单文件版（已内联 `agent_todo.js`），并启动桥接服务：

```powershell
# 方式一：双击
mcp_bridge\启动桥接服务.bat          # 支持 nolaunch 参数

# 方式二：手动
python mcp_bridge\server.py          # 监听 127.0.0.1:8792

# 自检（8 项）
python mcp_bridge\自检.py
```

启动后首页出现"待办处理中心"入口；采集到待办后，在 Agent 侧说"处理待办"完成批量处理与回写。

### 4.3 拆解版（推荐给开发者）

```powershell
cd en-reader-modular
python -m http.server 8899      # 任选静态服务器
# 浏览器打开 http://127.0.0.1:8899/
```

- **不要**长时间用 `file://` 直接开发：`LocalDict` 已记录 `file://` 下 fetch/XHR/动态 import 会被拦截，PDF worker 与 IndexedDB 行为也可能异常。
- 目录与模块职责见《拆解版说明与文件位置.md》。

### 4.4 桌面版（Electron，Windows）

- 成品：`EnglishReader_Desktop_Setup_v1.0.0.exe`（NSIS 安装包，约 254 MB）。
- 技术要点（`BUILD_CHANGELOG.md`）：把 mammoth/pdf.js 改为本地 `libs/`；固定端口 8795（页面）/ 8790（离线翻译）/ 8791（OCR）；单实例锁；子进程退出清理；`asar: false`；`win.target` 由 portable 改为 NSIS。
- 构建踩坑记录：OCR 的 PyInstaller 路径过长、8790/8791 残留进程导致误判、正式包不得包含 `test-main.js`。
- 构建源在打包工作目录（`temp\build\en-reader`：`main.js` / `package.json` / `web/` / `engines/` / `ocr/`），**未纳入本仓库版本控制**。

### 4.5 安卓版（APK）

| 版本 | 文件 | 体积 | 变更 |
|---|---|---|---|
| v1.0.0 | `EnglishReader_Android_v1.0.0.apk` | 6.41 MB | 首个可用包 |
| v1.0.1 | `EnglishReader_Android_v1.0.1.apk` | 6.41 MB | 修复"导入文件无反应"：`WebChromeClient` 未重写 `onShowFileChooser` |
| v1.0.2 | `EnglishReader_Android_v1.0.2.apk` | 6.41 MB | 修复原版 PDF 左侧裁切、缩放无效、百页闪退 |

- 构建链：**不用 Gradle**，`aapt2 + javac + d8 + zipalign + apksigner`（`build_apk.py` / `build-apk.ps1`）。
- 包名 `com.kelin.enreader`；`minSdk 21` / `target 35`；v1.0.2 `versionCode 3` / `versionName 1.0.2`；签名 v1/v2/v3 校验通过。
- assets 复用**桌面版本地化后的 `web/`（190 个文件）**，不使用早期手机版 HTML；通过虚拟源 `https://appassets.androidplatform.net/` + WebView 资源拦截解决 IndexedDB / Worker 的 origin 问题。
- 数据存于应用内 IndexedDB，**卸载即清除**（`使用说明_v1.0.2.md` 明示）。
- ⚠️ v1.0.2 只做了构建与签名校验，**真机回归未提供**（BUILD_CHANGELOG 自述）。

### 4.6 早期手机版（不建议使用）

`英语学习阅读器_手机版.html`（304,933 字节）为早期轻量版本，`变更日志_24` 之后未再覆盖其功能；安卓端已改用桌面版 `web/` 资源，因此该文件仅作历史留存。

---

## 5. 仓库目录结构

以主项目根目录（含 `.git`）为准：

```
<项目根>\
├─ 英语学习阅读器.html              # 单文件版主程序（707,157 B / 14,136 行）
├─ 英语学习阅读器_待办核验版.html    # v33 成品（795,267 B / 16,022 行，内联 agent_todo.js）
├─ 英语学习阅读器_手机版.html        # 早期手机版（304,933 B，历史留存）
├─ agent_todo.js                    # v33 独立模块（87,874 B / 1,880 行）
├─ ecdict.js                        # 离线词典（13,034,264 B，221k 词条）
├─ 一键启动阅读器.bat               # 拉起 8791 + 8790 并打开页面（支持 nolaunch）
├─ 停止本地服务.bat                 # 停止本地服务
├─ 变更日志_24 ... 变更日志_33.md   # 10 篇功能变更日志（按主题分文件）
├─ OCR优化实施报告_20261128.md      # OCR 优化实施记录
├─ .gitignore                       # 忽略模型权重、*.bak*、缓存与日志
├─ 离线翻译引擎\                    # OPUS-MT 离线机翻（138.6 MB，18 个文件）
│  ├─ server.js                     # 静态服务（8790）
│  ├─ offline-worker.html           # iframe 内 transformers.js 推理页
│  ├─ 离线翻译自检.html
│  ├─ 启动离线翻译引擎.bat
│  ├─ dist\                         # transformers.min.js + ort wasm
│  └─ model\                        # OPUS-MT 量化 ONNX + tokenizer（.gitignore 排除）
├─ ocr_service\                     # OCR 服务（1.7 MB，26 个文件）
│  ├─ server.py                     # 8791 / POST /ocr
│  ├─ lexicon.txt.gz                # 词表（1.34 MB）
│  ├─ start_ocr.bat / restart_ocr.bat
│  └─ legacy28\                     # v28 旧实现留存
├─ mcp_bridge\                      # Agent 桥接（8792）
│  ├─ server.py                     # 队列状态机 + 原子写
│  ├─ 处理待办.py                   # 批量处理脚本
│  ├─ 自检.py                       # 8 项端到端自检
│  ├─ 启动桥接服务.bat
│  └─ 队列\{pending,results,failed} # 运行时目录
├─ pdfjs\                           # cMap（169）+ standard_fonts（16）资源
├─ 备份\                            # 单点备份
└─ .bak24 ... .bak32                # 各版本 HTML 备份（.gitignore 排除）
```

> 拆解版工程 `en-reader-modular/` 与桌面 / 安卓发行包当前存放在**另一个工作目录**，并未位于本 git 仓库内，路径对照见《拆解版说明与文件位置.md》第 8 节。

---

## 6. 版本演进时间线

### 6.1 功能版本（变更日志 v24 → v33）

| 版本 | 日期 | 主题 | 关键内容 |
|---|---|---|---|
| v24 | 2026-11-27 | OCR 缓存导出/导入 | `ocr-cache.json` 打包导出，按 `docKey` 匹配回写；v24.1 浏览器端到端回归 59 项通过 |
| v25 | 2026-11-28 | OCR 识别优化 | 词表最大匹配切分、`lru_cache`、auto 版面判档、HTTP 响应透传档位 |
| v26 | 2026-11-28 | 一键启动脚本 | `一键启动阅读器.bat` / `停止本地服务.bat`，启动文案统一 |
| v27 | 2026-11-28 | OCR 缓存复用修复 | 修复已有缓存不被复用 |
| v28 | 2026-11-29 | OCR 并行提速 | 并行改造与实测；结论：并行反而变慢，保留串行档位 |
| v29 | 2026-11-29 | OCR 自动化与缓存持久化 | 导入即排队、启动自检、卡片徽标、缺失自动补扫、持久化状态 |
| v30 | 2026-11-29 | 文本层误判修复 | 修复"有文本层 PDF 被判为扫描件" |
| v31 | 2026-11-30 | 双击单词快捷收藏 | 双击 = 翻译 + 收藏，三视图覆盖，可关闭，防重复 |
| v32 | 2026-11-30 | 词根库误判修复 | 修复"只显示前 31 条"，增加词根库完整性自愈 |
| v33 | 2026-12-08 | Agent 待办核验 | 新增 `agent_todo.js`，五处入口、四态状态机、双栏核验、批量采纳 |

### 6.2 发行版本（BUILD_CHANGELOG）

| 产物 | 版本 | 要点 |
|---|---|---|
| 桌面安装包 | v1.0.0 | Electron + NSIS，本地化 `libs/`，固定端口 8795/8790/8791，单实例锁 |
| 安卓 APK | v1.0.0 | 无 Gradle 手工构建链，包名 `com.kelin.enreader` |
| 安卓 APK | v1.0.1 | 修复文件选择器不弹出（`onShowFileChooser`） |
| 安卓 APK | v1.0.2 | 原版 PDF 缩放/裁切/百页闪退修复，`largeHeap=true` |

> 时间线说明：`变更日志` 编号从 24 起，是因为此前记录未随仓库留存；`工程详细介绍` 明确"当前代码已推进到 v33"。更早的 v01–v23 内容本仓库无原文，**不做推测**。

---

## 7. 仓库当前状态

- 远端：`https://github.com/niche-hq-cn/en-reader`（组织 `niche-hq-cn`，public）。
- 分支：现有 3 条——`main`（默认展示分支，受保护，须走 PR）、`baseline/v30`（回滚锚点，仅作基线）、`feature/v33-modular-upgrade`（拆解版升级开发分支，**v31/v32/v33 功能均已落地**）。
- 分支与提交约定（一版本一提交、禁止直推 `main`、禁止强推、合并由管理员单独授权）详见 [UPGRADE_PLAN.md 第三节「分支与提交约定」](UPGRADE_PLAN.md)。
**已入库提交线（`feature/v33-modular-upgrade`）**：

| 提交 | 内容 |
|---|---|
| `cceb6e6` | feat: 初始提交拆解版工程 en-reader-modular（分支名 v30，实测内容为 v32 级拆解，已含 v31/v32 功能） |
| `3045da7` | fix: 移除 index.html 重复引入 00-pdf-lib.js |
| `a094664` | docs: 新增升级计划说明 UPGRADE_PLAN.md |
| `3f068e3` | docs: 更新 README 分支现状与指向 UPGRADE_PLAN 第三节的跳转 |
| `bdba078` | docs: README 第 7 节提交线与未入库清单对齐现状，同步 UPGRADE_PLAN 分支说明 |
| `2b599e3` | docs: README 提交线表格补充说明 |
| `373cfbc` | feat(v33): 落地 Agent 待办核验模块（新增 `modular/js/30-agent-todo.js` 并在 `modular/index.html` 引入） |

> v31（双击快捷收藏）、v32（词根库自愈）的代码在拆解源中已存在，随 `cceb6e6` 入库，因此不单独起实现提交，改为以 [docs/v31-v33_落地验收记录.md](docs/v31-v33_落地验收记录.md) 留痕。功能层面真正新增的只有 `373cfbc` 的 v33 模块。

- 未入库（按约定）：单文件成品 `英语学习阅读器_待办核验版.html`、独立模块 `agent_todo.js`、`变更日志_31`~`_33`、`mcp_bridge/` 运行时队列、`备份/` 及发行包。单文件版仅作功能对照参考，不作为合并源。
- `.gitignore` 策略：只纳入"人或会演进的资产"，排除 `离线翻译引擎/model/`（117 MB 可重下）、`*.bak*`、`__pycache__`、运行日志、系统杂项。

**后续待办**：三版功能已全部落地并通过验收，剩余事项为「经授权后开 PR 到 `main`」。验收明细见 [docs/v31-v33_落地验收记录.md](docs/v31-v33_落地验收记录.md)，版本路线与落点见 [UPGRADE_PLAN.md](UPGRADE_PLAN.md) 第二、四节。

---

## 8. 已知限制

| 类别 | 限制 | 来源 / 状态 |
|---|---|---|
| 架构 | 单文件强耦合（707 KB / 14k 行），改一处需全量回归 | 变更日志_33 待办项；拆解版已缓解但未回灌主线 |
| 数据 | 数据锁在浏览器（localStorage / IndexedDB），不跨设备；APK 卸载即清空 | 现存设计约束 |
| Agent 通道 | 桥接服务**无开机自启**，需手动启动；移动端无分钟级轮询，只能"半自动队列 + 口令" | 变更日志_33 待办项 |
| Agent 通道 | 无有效 AI Key 时 AI 通道不可用，只能走免费机翻或交办 Agent | 工程详细介绍"约束速查" |
| OCR | 并行提速实测无收益（甚至更慢），未继续深挖；大文档仍受单页串行耗时影响 | 变更日志_28 |
| OCR | 服务依赖 Python 运行时（脚本会依次探测 Marvis 内置、PATH、`py -3`） | 一键启动脚本 |
| PDF | 原版视图最多同时渲染 8 页，超长文档翻页仍有重排开销 | v1.0.2 实现 |
| 移动端 | v1.0.2 仅完成构建与签名校验，**真机回归未提供** | BUILD_CHANGELOG 自述 |
| 桌面端 | 构建记录未涉及代码签名，是否触发 SmartScreen 提示**未验证**（推测） | 推测项，需实测 |
| 拆解版 | `index.html` 曾把 `js/00-pdf-lib.js` 引入两次（第 9 行与第 228 行），属冗余加载、功能无害 | 已修复（`3045da7` 删除第 228 行）；静态服务实测控制台 0 报错、script 标签 32 个 |
| 文档 | `工程详细介绍_20261208.md` 的"前端未接入"结论已滞后于 v33 代码 | 已核实 |
| 早期产物 | `英语学习阅读器_手机版.html` 停留在 v24 之前，与主线功能不一致 | 已核实 |

---

## 9. 后续计划

以下取自 `工程详细介绍_20261208.md` 的候选方案与开放问题，**属计划/待决，尚未实现**：

1. **触发机制（方案 B，推荐）**：保留队列，用户在 Agent 侧一句话触发，延迟 3–10 s，批量处理并回写词库，零空转。当前已按此路线落地 v33 的半自动形态。
2. **数据层迁移（阶段二）**：`localStorage` → 本地单一数据源（SQLite / JSON），解除"数据困在浏览器"的约束。
3. **直连通道（方案 C，终极目标）**：修复 OmniRoute 直连（1–3 s），需有效 Key；当前用户无有效 Key。
4. **方案 A（备选）**：队列 + 30 分钟自动兜底，延迟 ≤30 min，但会空转消耗额度（Marvis 定时任务最细粒度 30 分钟）。
5. **待决问题**：是否引入本地小模型（Ollama + Qwen3-4B 量化）；FreeLLMAPI 是否可用；单文件应用的长期改造策略（分区 vs 拆出 `core/`）。
6. **拆解版回灌**：把 `en-reader-modular` 作为主线开发载体，构建脚本产出单文件版（当前为人工/脚本同步，未见自动构建链）。

---

## 10. 相关文档索引

| 文档 | 位置 | 用途 |
|---|---|---|
| 拆解版说明与文件位置.md | 本目录（与本文同级） | 拆解版目录树、逐文件职责、模块加载顺序、二次开发指引、全部产物绝对路径 |
| 工程详细介绍_20261208.md | 工程文档目录 | Agent 翻译通道的设计推演、端口、约束、方案对比 |
| 待办坞设计方案_20261208.md | 工程文档目录 | 待办中心的产品与交互设计 |
| 桥接连通性排查日志_20261208.md | 工程文档目录 | 桥接服务联调与排障记录 |
| BUILD_CHANGELOG.md | 发行包目录 | 桌面 / 安卓构建流程、踩坑与版本差异 |
| 使用说明_v1.0.2.md | 发行包目录 | 安卓端安装与操作说明、数据说明 |
| 变更日志_24 ~ _33 | 项目根目录 | 逐版本需求、实现、验收、遗留项 |
| UPGRADE_PLAN.md | 本目录（与本文同级） | v31→v33 分步升级计划、分支与提交约定（第三节）、验收标准与执行边界 |

---

*本文档据实核对代码与日志撰写；标注"推测/未验证"的条目请以实测结果为准。*
*（内容由AI生成，仅供参考）*
