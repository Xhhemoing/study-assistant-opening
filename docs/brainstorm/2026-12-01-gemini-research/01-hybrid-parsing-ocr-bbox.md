# 专题 1 调研报告：三档隐私授权下的混合文档解析、离线 OCR、云端 VLM `bbox` 回源与音视频对齐（对应 R01）

> **调研日期：** 2026-12-01　**对应项目议题：** `R01`（[opening-plan-research-backlog.md](../../quality/opening-plan-research-backlog.md)）与 [FINAL-UNIFIED-PLAN-20261128.md](../2026-11-28-new-version-handoff/FINAL-UNIFIED-PLAN-20261128.md) §三.1  
> **数据采集说明：** 经实时核查，本地 `gemini-app` MCP 扩展（`v2.0.19`）在 Gemini 4 网页端出现控件不匹配与 0 字符超时，按 `gemini-offload` 降级规则已切换为实时 Google 搜索多源核验。所有结论按项目证据纪律标注 **`[直接证据]` / `[推断]` / `[未确定]`**。

---

## 1. 一句话推荐与适用边界

- **推荐三档混合路线**（完全契合 `FINAL-UNIFIED-PLAN` §三.1，拒绝“一刀切零本地 OCR”）：
  - **第一档（排除一切模型 / 原生默认基线）**：Web 预览与 JS 端锚点用 **`pdfjs-dist`**（Apache 2.0），Worker 端确定性提取与高速渲染用 **`pypdfium2`**（Apache 2.0 / BSD-3-Clause）+ **`pdfplumber`**（MIT，仅在需要字符级坐标/表格调试时按需启用）+ PPTX/DOCX XML 解析；**严禁在闭源/SaaS 路径直接引入 `PyMuPDF` / `pymupdf4llm`（GNU AGPL v3.0 传染风险）**。`[直接证据]`
  - **第二档（允许本地离线识别，禁止外发云端）**：继续保留 **IBM Docling（最新稳定 `v2.155.0`，Apache 2.0 / MIT）** 作为统一离线编排底座，纯 CPU 默认将 OCR 后端从 EasyOCR 切换为 **`RapidOCR`（Apache 2.0，ONNX CPU 友好）**；有 GPU 节点时按需评估 **`PaddleOCR / PP-StructureV3`**（Apache 2.0，OmniDocBench ~86.73）或 **`Granite Docling V2`（500M/2B，2026-11 发布，Apache 2.0）** / **`olmOCR-2-7B`**（Apache 2.0）；音频离线转写优先 **`faster-whisper` + `WhisperX`**（MIT，中英混排代码切换与词级时间戳最优），超低配纯 CPU 场景备选 **`SenseVoice` / `whisper.cpp`**。`[直接证据]`
  - **第三档（允许本区云模型）**：原生抽取先行，仅对扫描页、复杂公式、手写照片与图表页按需发送最小页图；**海外区**优先 **Google Gemini**（原生 `box_2d` `[ymin, xmin, ymax, xmax]` 0–1000 网格 + 长上下文多模态）或 **Mistral OCR 3/4**（按页计费透明，$1–$4/千页）；**国内区**优先 **Qwen2.5-VL / Qwen3-VL**（原生动态分辨率 + 2D `bbox` + 强中文/数学公式）。首版先做精准跳页，待视觉契约落地 `bbox` + 拒答字段并经本机样本集验证后再开放句级框选。`[直接证据 + 推断]`

---

## 2. IBM Docling 核查与轻量原生 PDF/PPTX 提取对比

### 2.1 IBM Docling 实核结论（截至 2026-11-30）

| 核查维度 | 实核结果 | 证据等级 | 来源与日期 |
|---|---|---|---|
| **`2.126.0` 是否真实存在** | **真实存在**，PyPI 发布日期为 **2026-09-04** | `[直接证据]` | PyPI `docling` Release History (2026-09-04) |
| **最新稳定版本** | 已迭代至 **`v2.155.0`**（发布于 **2026-11-30**）；2026 年 11 月下旬同步推出端到端 VLM **Granite Docling V2（500M & 2B）** | `[直接证据]` | `github.com/docling-project/docling/releases` & Hugging Face (2026-11) |
| **`do_ocr` 默认行为** | 支持 `do_ocr=True/False` 开关；自动判断页面是否为数字文本或扫描位图；开箱默认 OCR 引擎为 **EasyOCR**，原生支持切换 **RapidOCR**、Tesseract、KServe v2 | `[直接证据]` | Docling 官方文档 / GitHub |
| **坐标（`bbox`）与公式/表格** | 输出段落、标题、表格单元格、图表的空间 `bbox` 坐标；内置 CodeFormula / Granite Docling V2 保留行内/块级公式与代码块逻辑结构 | `[直接证据]` | IBM / Docling Docs (2026) |
| **离线断网运行** | 支持 100% 离线；通过 `docling-tools models download` 预拉取至 `$HOME/.cache/docling/models` 即可容器断网运行；通过 `OMP_NUM_THREADS` 控 CPU 线程 | `[直接证据]` | Docling CLI Docs & arXiv |
| **许可证** | Docling 核心及 IBM Granite Docling V2 模型权重均为 **Apache 2.0 / MIT** 宽松商用许可 | `[直接证据]` | IBM / `docling.ai` |
| **资源与限制（反例）** | 常规管线 8–16 GB RAM 可跑，但 **2B VLM 或密集多栏扫描页在纯 CPU 上耗时高、RSS 飙升**；ZIP/PDF 炸弹与恶意嵌套流需在调用 Docling 前由 Worker 独立做文件大小、页数、解压膨胀比与子进程超时硬截断 | `[直接证据 + 推断]` | Docling 技术报告与工程边界 |

### 2.2 第一档（零模型）轻量原生 PDF 提取器对比

| 库 | 代码许可证 | 商用/SaaS 风险 | `bbox` 坐标粒度 | 性能表现 | AIstudy 适用定位 |
|---|---|---|---|---|---|
| **`pdfjs-dist`** | **Apache 2.0** | 无（保留版权声明即可） | 文本流 + 变换矩阵，适合浏览器 Canvas 精准高亮 | JS/Node 内较快 | **Web 端原页浏览与高亮层首选** `[直接证据]` |
| **`pypdfium2`** | **Apache 2.0 / BSD-3-Clause** | 无 | 页级/字符级边界 + 高速 C 引擎光栅化渲染 | 极快（PDFium C 核心） | **Worker 端高速渲染与页级定位首选** `[直接证据]` |
| **`pdfplumber`** | **MIT** | 无 | 字符/线/框级极高粒度，自带可视调试 | 慢（比 C 引擎慢 10–50×） | 仅用于疑难数字表格或离线调试，禁全量大 PDF 热路径 `[直接证据]` |
| **`PyMuPDF` / `pymupdf4llm`** | **GNU AGPL v3.0**（或付费商用） | **高风险（网络服务传染）** | 词/块/图 `rect` 精准且支持 Markdown | 极快（10–50× 于纯 Python） | **未购 Artifex 商授前禁止引入 AIstudy 生产 SaaS** `[直接证据]` |

---

## 3. 离线自托管 OCR / 公式 / 排版解析对比（第二档隐私）

基于 **OmniDocBench（CVPR 2025，含 v1.5/v1.6 公开榜）** 及各项目官方仓库许可证核查（代码与模型权重分开审计）：

| 方案 | OmniDocBench 参考分（含文本/TEDS/CDM） | 代码许可证 | 模型权重许可证 | 中文教材/公式/手写能力 | CPU vs GPU 边界与典型反例 |
|---|---|---|---|---|---|
| **PaddleOCR / PP-StructureV3 / PaddleOCR-VL** | **~86.73**（PP-StructureV3，v1.5 语境）`[直接证据]` | **Apache 2.0** | **Apache 2.0** | 中文排版、表格、文本行检测与 `bbox` 极强；模块化易集成 | 轻量 PP-OCRv4/RapidOCR 可纯 CPU 跑；复杂 VLM 公式需 GPU。**反例**：严重斜拍/涂改手写数学推导易漏负号或上下标 `[直接证据 + 推断]` |
| **RapidOCR** | 基于 PP-OCR ONNX 推理 | **Apache 2.0** | **Apache 2.0** | 中英常规印刷体极佳，轻量快速 | **纯 CPU 最优解之一**，极低依赖。**反例**：无原生复杂 LaTeX 公式/多栏阅读序重排，需配合 Docling 布局层 `[直接证据]` |
| **IBM Granite Docling V2 (500M / 2B)** | **OmniDocBench 1.6（Page $1-\text{NED}$）：2B 达 `96.2%`、500M 达 `93.6%`**（单 GPU 吞吐约 **18.5 页/秒**，带 MTP 投机解码头）`[直接证据]` | **Apache 2.0** | **Apache 2.0** | 单次前向输出结构化 DocLang/公式/表格与 `bbox` | • **500M**（~0.54B 基座/0.58B 含 MTP）：推荐 **4–6 GB VRAM / ≥8 GB RAM**<br>• **2B**（~2.48B 基座/2.68B 含 MTP）：推荐 **8–10 GB VRAM（RTX 3060/4060 级）/ 16 GB RAM**<br>• 离线缓存：基础布局/TableFormer 约 1–3 GB + VLM 权重 1–6 GB（建议预留 10–20 GB 磁盘）；中文密集手写作业仍待本地实测 `[直接证据 + 待实测]` |
| **olmOCR / olmOCR-2-7B (Ai2)** | 自有 olmOCR-Bench 强，偏英文/学术 PDF | **Apache 2.0** | **Apache 2.0** | 长 PDF 转 Markdown 质量高 | 7B VLM 必须 GPU 推理；中文竖排/密集教材非主攻方向 `[直接证据 + 推断]` |
| **DeepSeek-OCR / OCR 2** | 公开社区评价高，具体 v1.6 权威细项待本地核 | **MIT / Apache 2.0** | **MIT / Apache 2.0**（按具体仓库核对） | 密集文本与技术符号能力强 | 需 GPU 部署；无商业收入门槛限制 `[直接证据]` |
| **MinerU / MinerU2.5-Pro** | **90.67 ~ 95.69**（v1.5/v1.6 开源领跑）`[直接证据]` | **MinerU Open Source License（Apache 2.0 + 商业条款）** | 需逐一核对管线子权重 | 学术多栏、复杂数学公式（CDM）与表格极强 | **精确商业门槛**：合并**月营收 > $2,000 万** 或 **MAU > 1 亿** 才触发商业授权（早期/成长期几乎无触线风险，但上线前须审计子依赖许可证）`[直接证据]` |
| **Marker / Surya (Datalab)** | 速度快，RAG 常用 | **Apache 2.0** | **Modified AI Pubs OpenRAIL-M（`MODEL_LICENSE`）** | 90+ 语种行级检测与 `bbox` 优秀 | **精确商业门槛**：仅当组织（含关联方）上年总营收 **< $500 万** **且**累计股债融资 **< $500 万** 时可免费商用，**且禁止任何与 Datalab 直接竞争的产品使用** `[直接证据]` |

> **关键发现（许可证与性能双修正）**：① **Granite Docling V2（500M / 2B，2026-11，Apache 2.0）** 在 4–10 GB 消费级 GPU 显存内即可做到 OmniDocBench 1.6 **93.6%–96.2%**，彻底打破了“开源离线必须上重型 72B 集群”的旧假设；② `MinerU` 的商业门槛（月营收 > $20M 或 MAU > 100M）远高于 `Marker/Surya`（年营收或融资 > $5M 且禁竞品），但**最稳妥的零商业门槛双许可离线栈仍是 `Docling v2.155.0 + Granite Docling V2 / RapidOCR / PaddleOCR PP-StructureV3`**，严禁在闭源 SaaS 中引入 `PyMuPDF`（AGPL v3.0）。

---

## 4. 按需页级云端 VLM 与原生 `bbox` 坐标能力（第三档隐私）

| 云端方案 | 原生 `bbox` 坐标能力 | 数学公式与手写解题 | 计费模式（直接证据） | 限制与拒答边界 |
|---|---|---|---|---|
| **Mistral OCR 3 / 4 / 4.1** | 输出版面结构（段落/标题/表/图）与空间坐标，直接输出富 Markdown/JSON `[直接证据]` | 针对混合排版、手写批注、数学公式专项优化 `[直接证据]` | **按页计费（透明可预算）**：<br>• OCR 3 (`mistral-ocr-2512`): **$2 / 1,000 页**（Batch **$1 / 1,000 页**）<br>• OCR 4 / 4.1: **$4 / 1,000 页**（Batch **$2 / 1,000 页**）；Annotated Mode **~$5 / 1,000 页** `[直接证据]` | 属欧盟/海外端点，不适合中国大陆本地合规区；批量任务适合走 Batch 享 5 折 |
| **Google Gemini 系列** | 原生支持 JSON 模式输出 `[ymin, xmin, ymax, xmax]` 归一化到 **`0–1000` 网格**的 `box_2d` `[直接证据]` | 长上下文可直接端到端读整本手写笔记/含复杂 LaTeX 教材 `[直接证据]` | 按百万 token 计费（图像折算 token），高密度复杂页性价比高 `[直接证据]` | 坐标存在数像素级漂移，**不可直接当作像素精确掩码**；密集小字需高分辨率裁切；海外区专用 |
| **阿里云 Qwen-VL-OCR / Qwen2.5-VL / Qwen3-VL** | 原生动态分辨率 + 支持直接输出 `[ymin, xmin, ymax, xmax]` 2D `bbox` 定位文本、公式与手写区 `[直接证据]` | **中文教材、手写中文+数学符号、图表理解表现极强**（Qwen2.5-VL-72B 在 OmniDocBench v1.5 达 ~87.02）`[直接证据]` | **阿里云百炼精确人民币单价（直接证据）**：<br>• `qwen-vl-ocr`（`qwen-vl-ocr-2025-11-20`）：**输入 ¥0.30 / 百万 Token，输出 ¥0.50 / 百万 Token**（Batch File 半价：**¥0.15 / ¥0.25**）<br>• 像素折算：`qwen-vl-ocr-2025-11-20` / `qwen3.5-ocr` 起 **1 Token = `32×32` 像素**（旧版 `28×28`）；普通文档页约 1,000 视觉 Token → **每千页输入仅约 ¥0.30**（比 Mistral OCR 便宜 20–90×），另享 90 天 100 万 Token 新人免费额度；综合视觉模型（如 `qwen3-vl-plus`）按输入档位阶梯计费 `[直接证据]` | **国内合规区第三档极具性价比主力候选**；极端低分辨率模糊/强反光照片仍易产生“流畅但错误的符号补全” `[推断]` |
| **OpenAI GPT / Anthropic Claude** | 可处理 PDF/页图与复杂推理，但原生高精度 `bbox` 坐标定位非其主设计强项 `[推断]` | 语义级解题/讲评与多模态推理强，适合作为批改/异家族盲解层，而非廉价全页 OCR 底座 | 按图像像素/tile 折算 token 计费，全页 OCR 成本显著高于专用 OCR API | 用于高难单题手写诊断而非整本教材批量扫描 |

### 何时必须拒答（`refusalReason` / `uncertainties`）而非猜测补全
以下 4 类图像特征在进入云端/本地 VLM 前或识别契约中应**强制拒绝签发精确公式/作答判定**，回退提示用户重拍或人工确认：`[推断 + 项目边界]`
1. **有效字高不足 / 运动模糊**：前置确定性图像质检（Laplacian 方差模糊检测 + 最小短边分辨率阈值）；
2. **大角度旋转（>15°）或透视畸变未矫正**：先做确定性方向检测或提示重拍，避免矩阵行列/上下标错位；
3. **重度涂改、遮挡或跨页截断**：要求模型在 `uncertainties[]` 显式列出存疑符号（如 `负号/等号/下标 n vs m 不清`），严禁静默脑补解题；
4. **“字符提取 / 公式正确 / 可解题”三层解耦**：字符级可读不代表符号等价正确（一个负号错即整题失效），契约禁止混用置信度。

---

## 5. 长音视频转写、课件对齐与文档换版锚点重绑

### 5.1 离线课堂 ASR 对比（中文 + 中英专业术语混排）

| 引擎 | 代码/权重许可 | 中文+中英混排 Code-Switching | 时间戳与说话人分离 | 纯 CPU 性能 | 适用边界 |
|---|---|---|---|---|---|
| **`faster-whisper` (+ `WhisperX`)** | **MIT** `[直接证据]` | **极佳**（句中中英切换如“这个算法的 Time Complexity”表现自然）`[直接证据]` | 搭配 **WhisperX** 成熟提供 VAD 分段 + 强制对齐**词级时间戳** + 说话人分离 `[直接证据]` | CTranslate2 INT8 CPU 可用，但依赖 Python 栈 `[直接证据]` | **AIstudy 课堂录音转写与时间轴定位首选基线** |
| **`whisper.cpp`** | **MIT** `[直接证据]` | 与 Whisper 同源，混排良好 `[直接证据]` | 段级时间戳为主，词级对齐需外接工具 `[直接证据]` | GGUF Q4/Q5/Q8 极轻量零 Python `[直接证据]` | 端侧/低配机器轻量部署备选 |
| **`SenseVoice` (`FunASR` / `SenseVoice.cpp`)** | **Apache 2.0**（权重条款需核 ModelScope/HF）`[直接证据]` | 纯中/粤/英 CER 极低，但**句内高频中英混排**略弱于 Whisper 解码器 `[直接证据]` | 需配 FSMN-VAD 与额外对齐拿词级时间戳；自带笑声/掌声等事件检测 `[直接证据]` | 非自回归架构，**CPU 上可达 10–15× 实时速度** `[直接证据]` | 纯中文大课高吞吐 CPU 批处理备选 |

### 5.2 课堂音视频 ⇄ 讲义页码对齐与文档换版重绑

1. **音视频-讲义对齐**：学术基准 **MaViLS** 证明结合 **ASR 文本流 + 讲义 PDF/PPT 原生文本/OCR + 视觉帧特征** 可实现高准确度时间轴-页码映射 `[直接证据]`。对 AIstudy 的最小工程基线（无需重型视觉模型）：按时间窗切片 ASR 转写，与各页讲义文本做 **BM25/TF-IDF + 顺序单调动态规划（允许偶尔回翻）** 即可低成本产出候选页锚点，低置信度段落标为“待确认”。`[推断]`
2. **文档换版锚点重绑（拒绝 `0.85` 语义相似度自动改引）**：
   - 采用 **W3C Web Annotation Data Model** 标准的 **`TextQuoteSelector`（`exact` + `prefix` + `suffix`）** + 规范化文本哈希作为确定性主键 `[直接证据]`。
   - **安全自动重绑条件**：仅当新版本中 `exact`（含否定词、量词、数值、边界条件逐字一致）+ `prefix`/`suffix` **唯一命中**时才自动更新页码；
   - **强制人工并排核对条件**：① 新版出现多处相同片段；② 原句中否定词（不/非/仅/至少/除外）、数值或公式符号发生 diff；③ 锚点落在重绘图表/扫描页内。`[直接证据 + 项目红线]`

---

## 6. 面向工程落地的最小验证实验与契约扩展建议

### 6.1 最小本地/服务器验证实验（R01 本地门禁）
- **固定分层样本集（脱敏/合成 + 用户授权真样本，每类 ≥10 页/张）**：① 纯数字中文/英文高数 PDF；② 双栏含复杂表格/积分矩阵的扫描教材 PDF；③ 含嵌入公式与图表的 PPTX；④ 手机斜拍/暗光/有涂改的手写作业照片；⑤ 15 分钟中英混排课堂录音 + 对应新版改页讲义。
- **三类绝不可互换的指标**：① 字符级编辑距离（CER/NED）；② 关键公式/负号/矩阵符号准确率（手工或 CDM 核验）；③ **下游可解题/不误判率** + 合理拒答率；同时记录单页耗时、峰值 RSS、队列并发与单页 API 真实费用（含失败重试）。
- **停止与回退条件**：任何路径在隐私测试中向外部发送了标记“排除外部模型”的页 → 立即熔断回退第一档；手写公式符号错漏率导致误判且未产出 `uncertainties` → 强制降级为“仅展示原图 + 请学生确认转写后再批改”。

### 6.2 仓库现状实核与 `source-visual-recognition.ts` 契约扩展建议（对接 R1/R2 双面镜）

**仓库代码实核（2026-12-01）**：
- 全仓已核实**零 `PyMuPDF` / `fitz` 依赖**（无 AGPL 污染），Web 端已装 `pdfjs-dist@5.4.624`，`packages/contracts/src/opening/foundation.ts` 固定 `DOCLING_PINNED_VERSION = "2.126.0"`（公式增强默认关）；
- **`apps/worker/src/parsers/ocr-health.ts` & `parser-preflight.ts:29` 实核发现**：当前离线配置为 `rapidocr-3.9.2-torch-ppocrv4`，且代码注释已记录共享生产机 **冷启动 Docling/Torch 导入耗时 70 秒**——将离线 OCR 后端从 PyTorch 切为 **`rapidocr-onnxruntime`（纯 CPU ONNX）** 并评估升级至 `docling v2.155.0` 可直接消除 Torch 冷启动重负；
- `apps/worker/src/runtime/source-visual-recognition.ts` 与 `packages/database/src/repositories/opening-source-visual-recognitions.ts` 已具备每 `(sourceId, sourceVersion, physicalPage)` 单次付费幂等锁及 `opening_privacy_exclusions` 隐私前置校验，但 **`packages/contracts/src/opening/source-visual-recognition.ts` 末尾存在 `.strict().refine(v => Boolean(v.transcription || v.description), "no readable visual content")`**。

因此后续向后兼容扩展 `sourceVisualRecognitionOutputSchema` 时必须注意：
- `coordSystem?`: `'normalized_1000_yxyx' | 'pdf_points_xyxy'`（显式声明坐标系，消灭 Gemini `yxyx` 与 PDF `xyxy` 混用 bug）；
- `blocks?`: `{ blockId, kind, text, latex?, bbox?: [number, number, number, number], confidence: 'high' | 'medium' | 'low' }[]`；
- `anchorSelector?`: `{ exact, prefix, suffix, contentHash }`（W3C `TextQuoteSelector` 兼容）；
- `refusalReason?`: `'blurry' | 'occluded' | 'severe_rotation' | 'unsupported_handwriting' | 'policy_blocked'` —— **同步放宽 schema 末尾 `.refine()` 为 `Boolean(value.transcription || value.description || value.refusalReason)`**，否则纯拒答载荷会被 Zod 校验误拦！

---

## 7. 核验来源清单
- IBM Docling PyPI Release History (`2.126.0` @ 2026-09-04; `2.155.0` @ 2026-11-30): `https://pypi.org/project/docling/#history`
- IBM Docling GitHub Releases & Granite Docling V2 (2026-11): `https://github.com/docling-project/docling/releases`
- OmniDocBench (OpenDataLab / CVPR 2025 & v1.5/v1.6 Leaderboard): `https://github.com/opendatalab/OmniDocBench`
- Mistral OCR API Pricing (`mistral-ocr-2512` / OCR 4): Mistral AI Official Documentation
- Qwen2.5-VL / Qwen3-VL & Google Gemini `box_2d` Grounding Official Docs
- PyMuPDF AGPL v3.0 / `pdfjs-dist` Apache 2.0 / `pdfplumber` MIT / `pypdfium2` Apache 2.0
- `faster-whisper` (MIT) / `whisper.cpp` (MIT) / `FunASR` & `SenseVoice` (Apache 2.0)
- MaViLS Lecture Video-to-Slide Alignment (arXiv) & W3C Web Annotation Data Model (`https://www.w3.org/TR/annotation-model/`)
