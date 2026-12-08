# AIstudy 外部深度调研总览与架构/路线落点建议（2026-12-01）

> **覆盖范围：** 本次全量外部调研完整覆盖 [opening-plan-research-backlog.md](../../quality/opening-plan-research-backlog.md) 全部 8 项待研议题（`R01`–`R08`）以及 [FINAL-UNIFIED-PLAN-20261128.md](../2026-11-28-new-version-handoff/FINAL-UNIFIED-PLAN-20261128.md) 中的外部事实缺口（2026 年底竞品、双区合规、支柱二前沿实证、前端 CSS Baseline 与商业化支付）。  
> **采集通道说明：** 已先后验证本地 `gemini-app` MCP 扩展 `v2.0.19` 与升级后的 **`v2.0.20`**。`v2.0.20` 已修复 `deep_research` 控件识别与非临时页模型切换，但在 Gemini 4 网页端仍存在发信后 ~27s `totalChars: 0` 超时及多行注入字符数偏差；按 `gemini-offload` 降级规则已切换至两轮多源实时 Google 搜索核验并交叉比对官方文档、PyPI/GitHub 发布记录、法规原文与 2024–2026 同行评审/基准研究。  
> **边界声明：** 本总览仅代表外部证据与工程建议（`evidence_received`），**不替代本地样本实测（`pending_local`）、不替代正式法务审查、不自动修改正式 PRD/代码/迁移或授予生产预算批准**。

---

## 1. 分专题报告索引

| 报告 | 覆盖 R-ID / 板块 | 核心结论一句话摘要 |
|---|---|---|
| [01-hybrid-parsing-ocr-bbox.md](01-hybrid-parsing-ocr-bbox.md) | `R01` + 混合解析与 `bbox` | `docling 2.126.0` 确系 2026-09-04 发布，现已至 `v2.155.0` + Granite Docling V2（Apache 2.0）；避开 `PyMuPDF`（AGPL）与营收限额权重（Marker/Surya/MinerU 商业门槛），第一档锁定 `pdfjs-dist` + `pypdfium2` + `pdfplumber`，第二档锁定 `Docling + RapidOCR / PP-StructureV3`，第三档按区选用 `Qwen-VL`（国内）/`Gemini` or `Mistral OCR 3/4`（海外）；换版用 W3C `TextQuoteSelector` 唯一匹配，拒用 `0.85` 相似度自动改引。 |
| [02-dual-region-models-privacy-compliance.md](02-dual-region-models-privacy-compliance.md) | `R02` / `R07` + 双区合规 & 支付 | 核实 2026 年底国内外 6 家主力模型定价与 90%–98% Prefix Cache 规则；揭示**国内公有云默认安全留存（如 30 天）与 Google AI Studio 免费档数据风险**；确认三大已生效法规红线（中国 `GB 45438-2025` 显隐式元数据标识、美国 FTC COPPA 2026-04-22 强制合规、欧盟 AI 法案教育高风险分级）；海外冷启动支付优先 Paddle（MoR）免多国 VAT 泥潭。 |
| [03-anti-sycophancy-attribution-auditing.md](03-anti-sycophancy-attribution-auditing.md) | `R04` + 支柱二防迎合与审校力 | 2026 基准（EduFrameTrap、BrokenMath、SPINE）证实多轮施压与情绪修辞会导致迎合崩溃；必须用**上下文隔离判定器 + 成对反迎合/真反证回归测试**防止“迎合或固执”两极失衡；线上逐断言核验采用轻量 NLI（MiniCheck 范式）而非重型多轮 LLM Judge；FRAC/APCA 与一手核验实证支撑审校力训练；确认 `"Yehao Chen" 2026` 教育预印本**未查到**，禁作共识引用。 |
| [04-competitors-2026-and-study-ux.md](04-competitors-2026-and-study-ux.md) | 2026 竞品 + `UI-V4` 可行性 | ChatGPT Study Mode / Claude / NotebookLM（Gemini Notebook）/ 豆包爱学 / 夸克 / Kimi 已将“讲解+普通闪卡”免费化，但仍普遍缺失**防剧透封存、诚实分账验证、扫描/公式精准回源与导出主权**；PKM 高流失 4 大根因反向验证了 AIstudy 的 3 空间低配置闭环；**CSS Anchor Positioning 已达全主流浏览器 Baseline**（Chrome 125+ / Safari 27+ / Firefox 147+），支撑 `UI-V4` 选区浮条与双面镜预览。 |
| [05-fsrs-hybrid-retrieval-reliability-scheduling.md](05-fsrs-hybrid-retrieval-reliability-scheduling.md) | `R03` / `R05` / `R06` / `R08` | 上游 FSRS-7 已引入长/短双稳态与小数间隔且 `ts-fsrs` 已跟进，但单用户冷启动仍须严守全局默认参数（≥1,000 次跨周记录才优化），考前不升长期掌握仍由产品规则硬控；单 PG 内可用 `pg_search` + `pg_jieba` + `pgvector halfvec` + RRF 做全栈混合检索（<5 万行可免 HNSW 精确扫描）；Redis 灾难恢复禁从旧 S3 `.rdb` 盲复防脑裂，须以 PG Outbox 重建；日程须加 MAE 估时缓冲防计划崩溃弃用。 |

---

## 2. 对 `FINAL-UNIFIED-PLAN-20261128`（R0–R4）最关键的 7 项立即可用纠偏与源码对账

1. **【许可证、轻量本地 VLM 与 70s 冷启动优化 · 立刻生效】**
   - 经源码核实，仓库当前零 `PyMuPDF` 污染，Web 端已用 `pdfjs-dist@5.4.624`，Worker 固定 `docling-2.126.0` + `rapidocr-3.9.2-torch-ppocrv4`（`apps/worker/src/parsers/parser-preflight.ts:29` 明确记录共享生产机 **冷启动 Torch 导入耗时 70 秒**）。
   - **行动建议**：严禁引入 `PyMuPDF`（AGPL v3.0），商业化注意 `Marker/Surya`（<$500 万营收/融资且禁竞品）与 `MinerU`（月营收>$2,000 万或 MAU>1 亿）；离线 CPU 端优先将 `rapidocr-torch` 迁移至 **`rapidocr-onnxruntime`** 消除 70s 冷启动，有 4–10 GB 消费级 GPU 时评估 **IBM Granite Docling V2（500M/2B, Apache 2.0, OmniDocBench 1.6 达 93.6%–96.2%）**；国内第三档云端首选 **`qwen-vl-ocr`（¥0.30/¥0.50 百万 Token，32×32 像素/Token，每千页输入仅约 ¥0.30，Batch 半价）**。
2. **【隐私防误配 · R0/R1 配置校验】**
   - 在 Provider 配置层加入启动校验：**拒绝未显式标记 `paid_no_train / enterprise_zdr` 的外部模型密钥**（防误用 Google AI Studio 免费档）；明确告知国内用户公有云多租户 API 存在法定安全审计留存期，真正高敏/禁外发资料走第一档零模型或第二档本地自托管。
3. **【合规硬工程项、法定豁免与支付通道实核 · R1/R2/R4 必须排期】**
   - **国内区**：① 落实 `GB 45438-2025` 附录 E，导出图片（`<TC260:AIGC>` XMP / PNG `tEXt`）、PDF、音频必须写入完整 6 字段隐式元数据（`Label / ContentProducer / ProduceID / ContentPropagator / PropagateID / ReservedCode`）且压缩/水印不得抹除；② 微信虚拟支付 **2026-04-01 强监管已生效**：小程序全端须走官方通道，**严禁 H5/外链导流绕过苹果税**，成本模型须按 **非 iOS ~1% / iOS 12%–15%** + 平台代扣税费核算。
   - **海外区**：① 美国 FTC COPPA 2025 最终规则强制期限 **2026-04-22 已过**，零第三方披露前提下可评估新增 **`Text Plus`** 低摩擦 VPC；② **欧盟 AI Act（Annex III 第 3 项 + Recital 56）**明确 C 端独立自学工具通常**不落入高风险教育 AI**，但卖给学校/机构做正式评分分流即刻触发高风险且画像不可豁免；③ 海外 MoR 优先 **Paddle（5%+$0.50 全包，300+ 地区）**，优于 Stripe Managed Payments（base + 3.5% 按含税总额计，综合 6.4%–8%+）。
4. **【支柱二评测与可部署核验器升级 · 对接 L0 回归集】**
   - 在现有 76 条离线 L0 基线之外，扩增**多轮（5–10 轮）成对防迎合回归集**（权威/情绪施压错误组 vs 给出真正反证组），并把聊天共情上下文与签发能力判定的 Grader 上下文物理剥离；线上逐断言核验在英文/离线场景可挂 **`LettuceDetect`（MIT，ModernBERT 4k+ 上下文）**，中英双语优先用轻量 `Qwen-Flash`（$0.10/M）结构化三分类。
5. **【文档解析契约精确改动陷阱 · R1/R2】**
   - 经源码核实，`packages/contracts/src/opening/source-visual-recognition.ts` 末尾存在 `.strict().refine(v => Boolean(v.transcription || v.description), "no readable visual content")`。后续增量加入 `coordSystem`（区分 Gemini `normalized_1000_yxyx` 与 PDF `pdf_points_xyxy`）、`blocks[]` 与 `refusalReason` 时，**必须同步把 `.refine()` 放宽为包含 `value.refusalReason`**，否则纯拒答响应会被 Zod 误拦！前端选区浮条与原文预览卡片可直接采用已达 Baseline 的 **CSS Anchor Positioning + `popover`**（配 `@supports` 降级）。
6. **【PostgreSQL 混合检索云托管避坑 · R1/R2】**
   - 核实 **Neon 已正式移除 `pg_search`**、**Supabase 不原生托管 `pg_search`（AGPL）**、`zhparser` 在托管云基本不可用；仓库 `0007_search_indexes.sql` 已装 `pg_trgm`。因此 R0–R2 坚持 **`pg_trgm` + 标准全文/`pg_jieba`（阿里云 PolarDB 支持）+ `pgvector halfvec` + RRF**（<5 万分块免 HNSW 精确扫描），零云厂商锁定、零 AGPL 风险。
7. **【R0–R2 坚持不做清单（反过度工程）】**
   - 不在 R0–R2 提前引入单用户 BKT/IRT/DKT 训练或个人化 FSRS 调参（仓库已用 `ts-fsrs@5.4.2`，坚持默认权重直至 ≥1,000 次跨周记录）；
   - 不在 R0–R2 引入独立 Elasticsearch / Neo4j / 向量集群，不盲从旧 S3 `.rdb` 恢复 Redis（须以 PG Outbox 重建）；
   - 不与 NotebookLM 卷“播客/视频生成”，集中火力打穿**答案封存、诚实四档证据、扫描/公式精准回源与带脚注导出主权**。

---

## 3. 待用户本地实测与决策事项（本轮外部调研无法替代）

1. **R01 本地实测**：用 AIstudy 授权/合成高数扫描件、手写照片与中英录音，实测 `Docling v2.155.0 + RapidOCR`、`Qwen-VL`、`Gemini`、`Mistral OCR 3/4` 的字符/公式/可解题三层指标与单页 RSS。
2. **R02 / R07 商业与合规拍板**：确认国内外首选供应商账户等级（企业 ZDR 合同 vs 私有化部署）、月/日预算上限、未成年人开放节奏与海外 Paddle MoR / 国内法人备案时间表。
3. **R03 / R04 / R05 / R06 / R08 本地门禁**：按 [opening-plan-research-backlog.md](../../quality/opening-plan-research-backlog.md) §3 在目标硬件上执行真实故障注入（Redis 丢失、Worker 失锁、Canary 删除复活检查）与 50 题检索 gold 集评测。
