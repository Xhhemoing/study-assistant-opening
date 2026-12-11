# AIstudy 程序架构与产品功能终极方案（3 轮双模型迭代定稿）

> 定稿日期：2026-12-09 | 研讨方法：3 轮连续 `gemini-app` MCP 深度迭代（R1 批判审计与新想法发散 → R2 Carbon × Neon 反方红队证伪、5 大分叉决斗与单客成本精算 → R3 Carbon × Neon 终极收敛与接口契约锁死）+ 主仓实盘代码路径/接口逐项核验
> 锚定基线：[PROJECT_CHARTER.md](../PROJECT_CHARTER.md) · [STATUS.md](../STATUS.md) · [DECISIONS.md](../DECISIONS.md) · [前篇 6 仓架构对标](2026-12-09-aistudy-vs-6-oss-architecture-features.md)

---

## 核心总断语

面对 **34.6 万行源码、生产已追平 `0117`、但外部种子流量为 0** 的残酷实盘，AIstudy 唯一的生路不是继续堆砌“更优雅的大教堂重构”，而是**零 SQL 迁移直接贯通仓内已落盘的三项顶级纯 TS 资产**——符号等价引擎（`symbolic-answer-bridge.ts`）、408 C 虚拟机（`c-subset-408.ts` 含 `StepTraceSnapshot[]`）与二阶段手写定位（`handwriting-two-stage.ts`），在 **10 人日（Wave 1）**内交付 **90 秒确定性排错手术室 + 48 小时 40 族参数化变式盲测**。全站物理锁死宪章字面 **8 页**（`/opening/library/[id]` 用保留哨兵 `id="inbox"` 根除零资料新客 404），并以 **保守基线 ¥5.46/月 + `model-gateway` 三桶双闸门硬熔断（月硬顶 ¥11.50，严禁超限后降级弱模型胡编证明）**护航，Day 10 晚准时停工获客；未同时达成「**50 真实考研种子 + ≥80% 首轮手写盲转录可用率 + ≥15 笔真实付费**」前，严禁启动任何 Wave 2 基建。

### 三轮双模型迭代的关键纠偏与进化轨迹

| 轮次 | 核心使命 | 揪出的致命问题 / 被枪毙的伪需求 | 沉淀入终案的核心突破 |
| :--- | :--- | :--- | :--- |
| **第 1 轮（批判 + 发散）** | 实盘质检既有构想 A（UX R10）与构想 B（6 仓对标），并补充 10 个新构想（A1–A4 / P1–P6） | 枪毙「在 `packages/contracts` 重建 4 类 IR」（重造 `packages/jingwei` 轮子）、枪毙「多 Workspace 科目隔离」（撞穿每账号 1:1 唯一索引）；揭露 A/B 对 `/opening/agent` 定位撕裂与 8 路由缺口 | 确立 `packages/jingwei` 单协议扩展、`courses.id` 物理级科目隔离、手写草稿首错行定位（P1）、15s 防假懂微验（P4）与实心章裂变（P6） |
| **第 2 轮（红队 + 算账）** | 注入仓内纯 TS 实盘资产证据，红队爆破 R1 全部 10 个新想法，正面决斗 5 大分叉并精算 `≤¥12/月` | **枪毙 A4 跨用户共享缓存**（撞穿 `privacy-guard.ts` + 0 迁移 + 教辅版权三红线）、**枪毙新建 Python 408 沙箱**（无视 `c-subset-408.ts`）、**枪毙 P2 扫码双屏接力**（伪需求，改 20 行 `Ctrl+V`）、将 A2 抽流/A3 双进程/P5 整卷批拍降级至 Wave 2 | 提出 `c-subset-408` **Fault-Window 故障前 5 步增量切片**（压至 `≤8KB << 64KB`）、**3:1 窄框 + 3 秒中间值逃生舱**、**首批 40 族纯 TS 参数化母题**与**三桶双闸门熔断（常规 ¥5.46/月）** |
| **第 3 轮（收敛 + 锁钉 + 代码验真）** | 消除 Carbon/Neon 最后 3 处微歧义，锁死视觉/IR/40 族/过户/付费 3 颗螺丝钉，核验全仓真实路径 | 纠偏「调用视觉后再算 `pHash`」时序漏洞、修正领域 `0..1 / 0.85` 与组件 `0..1000 / 0.88` 坐标/阈值割裂、补齐付费权益 PG 持久化防 Redis 丢失与客户端自篡改、校正 `retest-candidate.ts` 与 `(opening)` 路由组真实路径 | 锁定 `/opening/library/inbox` 哨兵零违宪 8 页、完整 40 族参数安全域、`misconception-handoff` 零丢题过户、早鸟 ¥19.9（毛利 72.6%）离线签名兑换码、Day 1–10 文件级排期与 4 段硬止损红线 |

---

## 一、终极统一裁决与全量想法终审总账本

### 1. 关键架构分叉唯一终裁

| 决策维度 | 否决路径与死因 | 最终唯一拍板 | 硬边界与量化收益 |
| :--- | :--- | :--- | :--- |
| **8 页双面与资料页** | 留 `/opening/library` 成 9 页违宪；`/agent` 流内做题导致聊天套壳剧透 | 物理严守宪章字面 **8 页** + `/s/[token]` 无壳跳板；`/opening/library` 307 跳保留哨兵 `/opening/library/inbox`；`/agent` 仅吐 `open_route` | 0 资料新客零查库、零 404；废弃 30 页全 307/308 收口 |
| **降本缓存与验算底座** | A4 跨用户共享拍题池（隐私/0迁移/版权三红线）+ 新建 Python 408 沙箱 | **仓内只读公开真题骨架 + 调前本地 `pHash` 同户 7d 去重 + 纯 TS 双引擎前置短路** | 0 侵权越权、`<15ms` 进程内验算、常规单客 **¥5.46/月** |
| **预算熔断与防幻觉** | 触顶后静默降级弱模型推导超纲/证明题（必出数学幻觉误导） | **保守基线 ¥5.46/月 + `model-gateway` 三桶双闸门**，Bucket 2 触顶硬熔断切纯 TS 免费核对 | 月硬顶锁死 **¥11.50**，0 幻觉证明，核心拍题永不断流 |
| **手写 `<80%` 悬崖** | 整页盲转录逼考生手改 `≥3` 处 LaTeX；二次视觉调用拖破 8s | **3:1 窄框限拍 2–3 行 + 单次视觉同吐题干/步骤/里程碑 + `≥3` 处 `<0.85` 3 秒切中间值逃生舱** | 视觉 Token 降 **60%**，`P95 ≤ 5.0s`，全题型 90s 零死锁 |
| **48h 同族变式盲测** | 在线 LLM 动态改题（易出无初等原函数死题且成倍烧 Token） | **首批 40 族纯 TS 确定性参数化生成器** + 长尾 `blind_reattempt_with_cloze` 挖空回退 | **0%** 死题率、**¥0** 出题费，100% 落入纯 TS 安全域 |
| **冷启动与首批 15 付费** | 新建匿名/订单表；或锁死全部盲测毁裂变 / 无限免费收不到钱 | 复用 `misconception-handoff` 签名过户；免前 2 枚实心章+日 3 题，卡高频增量与超额盲测 + HMAC 兑换码 | **0 新增表**、0 丢题；早鸟 ¥19.9 常规毛利 **72.6%**（极端 **42.2%**） |

### 2. 三轮全量 24 项想法终审总账本

| 提案来源与名称 | 核心设计 | 最终归宿 | 唯一终审裁决理由 |
| :--- | :--- | :--- | :--- |
| **构想 A · Today 简报化** | `/opening/today` 卸 `<SuperAgentWorkspace>` 改 1 句简报 + `≤3` 行动卡 | `Wave 1 立即落地` | 恢复 `<0.3s` 首屏魔力帧，直推到期 48h 盲测与一键拍题 |
| **构想 A · 封印与双账本** | `answer-seal.tsx` + E0/E1 空心环与 E2/E3 实心掌握章 | `Wave 1 立即落地` | 仓内组件现成，锚定“受助零权”与 48h 付费转化时刻 |
| **构想 A · 8s 挂起与合规标识** | `RT-09` 超时挂起回执 + GB 45438 生成式显隐标识 | `Wave 1 立即落地` | 兜底多模态偶发抖动与上线合规底线，改动 `<0.5` 人日 |
| **构想 A · 7 天断联无愧疚重启** | `/review` 断联 `≥7` 天弹窗 3 选 1 冻存积压复习卡 | `Wave 2 达标解锁` | 首周新种子物理上不存在断联 7 天场景，死守 10 人日工期 |
| **构想 A · 雅思/口语/费曼/多标签锁** | `ielts-draft-guard.ts`、`teachback-card.tsx`、`BroadcastChannel` | `永久枪毙` | 违背 18+ 考研高数/408 唯一楔子或属零流量期伪需求，Day 1 删除 |
| **构想 B · 双面物理隔离** | `/try`+`/study` 无菌手术室 vs `/agent` 后勤准备间（仅吐 `open_route`） | `Wave 1 立即落地` | 根治聊天框套壳剧透答案，同时物理删除 `/agent` `super\|chat` 切换 |
| **构想 B · 桌面剪贴板贴图** | `/try` 与 `/study` 支持 `Ctrl+V` 直接粘贴截图排错 | `Wave 1 立即落地` | 20 行代码零成本覆盖 PC/iPad 截图党，平替扫码接力 |
| **构想 B · 另建 4 类 IR + 多工作区** | `packages/contracts` 重建 IR + 仿 DeepTutor 拆多 Workspace | `永久枪毙` | 重造 `packages/jingwei` 已有轮子且撞穿 DB 每账号唯一 `workspace` 约束 |
| **构想 B · PDF 双栏框选伴读** | 双栏局部像素框选转题 + 页级 `CoverageGap` | `Wave 2 达标解锁` | 首波靠单题拍题验证楔子，不做高复杂度 PDF 编辑器自杀 |
| **构想 B · 演戏教室/播客/Manim/IM** | 多角色互动教室、TTS 播客、服务端视频渲染、15 路 IM | `永久枪毙` | 重运维、低转化娱乐伪需求，与晚 10 点自习室刚需背道而驰 |
| **R1-A1 · `jingwei` 三轻块收口** | 注册 `step-diff@1`、`trace-408@1`、`micro-check@1`（严控 `≤8KB`） | `Wave 1 立即落地` | 砍掉冗余 `problem-card@1`，复用既有版本化协议与 `<ArtifactView>` |
| **R1-A2 · 抽离 `tutor-stream` 统一流** | 拆 980 行 `tutor-stream.ts` 接管 `agent-step` | `Wave 2 达标解锁` | `/try` 与 `/study` 已直连 `tutor-stream`；`/agent` 先加 30 行轮询兜底 |
| **R1-A3 · 单 Worker 并发配额隔离** | 单进程内按 `kind` 限流（交互 `8` / 重解析 `1` 且 `PDF≤30页`） | `Wave 1 立即落地` | 5 分钟消除 PDF 队头阻塞；物理拆双 Worker 进程延至 Wave 2 |
| **R1-A4 · 跨户池 + Python 408 沙箱** | 跨用户真题缓存池 + 新建 Python 408 模拟器 | `永久枪毙` | 撞穿 `privacy-guard.ts`、0 迁移与教辅版权三红线，且重造 `c-subset-408` |
| **R1-P1 · 手写草稿首错行红笔定位** | 单次视觉切步 + `handwriting-two-stage` 纯 TS 首错验算 | `Wave 1 立即落地` | 晚 10 点自习室头号痛点，100% 复用仓内现成领域资产 |
| **R1-P2 · 手机/电脑扫码双屏接力** | 短期免登配对 + 实时跨端投图推流 | `永久枪毙` | 跨会话鉴权开发 ROI 过低，85% 考生单端闭环，用 `Ctrl+V` 平替 |
| **R1-P3 · 408 大题连环错溯源** | C 指针直调 `c-subset-408.ts`，计组/OS/计网走纯标量验算 | `Wave 1 立即落地` | 砍掉自研四科重模拟器，零容器精准复用现有 C 虚拟机与符号桥 |
| **R1-P4 · 排错尾声 15s 防假懂微验** | 随提示单次同吐 `micro-check@1`，硬编码 `noEvidence` | `Wave 1 立即落地` | 零额外调用治“看懂即学会”，点亮空心环并顺滑挂载 48h 盲测 |
| **R1-P5 · 考前整卷多图批拍止血单** | `/agent` 一次拍 8 题生成考前 90 分钟止血清单 | `Wave 2 达标解锁` | 单题盲转录稳住 `≥80%` 前连拍 8 图只会放大 OCR 失败与拥塞 |
| **R1-P6 · 实心章 + 同族变式裂变卡** | 48h 盲测夺章签发 `/s/[token]` OG 卡直跳 `/try?seed` | `Wave 1 立即落地` | 复用现成 `share-card.tsx` 与 `opengraph-image.tsx`，零成本社交裂变 |
| **R2 · 40 族纯 TS 参数化母题库** | 高数 25 族 + 408 15 族确定性生成器 + 长尾挖空回退 | `Wave 1 立即落地` | 0 错题率、¥0 出题 Token 费，覆盖约 65%–70% 高频错题区 |
| **R2 · 408 故障窗口增量切片** | 仅存 `Step[0]` + `Step[fault-5..fault]` 变量与堆边 Diff | `Wave 1 立即落地` | 将 512 步快照压至 `4–7KB`，死守 `jingwei` `64KB` 硬限 |
| **R2 · 3 秒中间值逃生舱** | 3:1 窄框限拍 + `≥3` 处 `<0.85` 零延迟切题干里程碑单值核对 | `Wave 1 立即落地` | 兜底潦草手写悬崖，绝不逼用户在手机连改第 3 处 LaTeX |
| **R2 · 调前 `pHash` 去重 + 三桶熔断** | 本地 `imagePhash` 同户 7d 短路 + `model-gateway` 三桶硬顶 | `Wave 1 立即落地` | 拦截视觉 API 前重复重拍，物理封死单客月极限成本 `≤¥11.50` |

---

## 二、最终程序架构总设计（零迁移 × 资产复用）

### 1. 最终系统架构全景图

```mermaid
flowchart TB
  subgraph FE["严锁 8 页双面前端 + 无壳裂变跳板 (Next.js 15.5)"]
    SHARE["/s/[token] 无壳动态 OG 战绩卡 -> 302 /try?seed"]
    OR["无菌手术室: /try | /opening/courses/[id]/study | /opening/review | /opening/library/[id] (含 inbox 哨兵)"]
    BACK["后勤准备间: /opening/today (≤3卡) | /opening/agent (禁做题仅吐 open_route) | /opening/settings | /login?mode=register"]
  end

  subgraph IR["唯一教学协议: packages/jingwei (Zod 硬锁单块 ≤8KB << 64KB)"]
    B1["step-diff@1 (首错行红框 + 反例点 x0/残差)"]
    B2["trace-408@1 (Step[0] + 故障前 5 步增量切片)"]
    B3["micro-check@1 (15s 微验 -> noEvidence 空心环)"]
  end

  subgraph STREAM["流与持久化层 (0 新增 SQL 迁移, 复用 0001-0117)"]
    TS["tutor-stream.ts (980行 Redis 序化快照 + Lua 守卫 + attemptFence + answer-seal)"]
    AR["agent_runs.context_json + dual-mastery-ledger + workspace_preferences (权益耐久真源)"]
    HO["/api/opening/public-try/misconception-handoff (PUT 签名回执 -> POST 注册幂等过户)"]
  end

  subgraph ENGINE["Worker 进程内纯 TS 双引擎前置短路 (<15ms, ¥0)"]
    PHASH["调前本地 64-bit imagePhash (同户 workspace+owner+privacy_epoch 7d 幂等去重)"]
    HW["handwriting-two-stage.ts (唯一阈值 0.85 -> 0..1000 SVG 适配 | ≥3处切 3s 逃生舱)"]
    SYM["symbolic-answer-bridge.ts (MAX_POWER=64, {sqrt,abs,ln,sin,cos,exp} + 40族母题)"]
    C408["c-subset-408.ts (512步, 8MB堆, Fault-Window Delta Slicing)"]
  end

  subgraph GW["model-gateway 三桶双闸门 & 单 Worker 并发隔离"]
    G1["Bucket 1 核心排错保底: recognize/grade/retest (¥5.50/月 · ¥0.35/日)"]
    G2["Bucket 2 高价盲解隔离: teaching.solve (¥4.00/月 · 4次/日硬顶, 禁降级弱模型)"]
    G3["Bucket 3 重解析后勤: recognize-page/agent (¥2.00/月 · ¥0.15/日)"]
    WK["单 BullMQ Worker: 交互槽 concurrency=8 | parse/build-knowledge concurrency=1 (PDF≤30页)"]
  end

  SHARE -->|"302 templateSeed"| OR
  BACK -->|"open_route 单向投递"| OR
  OR <--> TS
  OR --> HO --> AR
  TS --> PHASH -->|"未命中再调单次视觉"| G1 --> HW
  HW -->|"≤2处胶囊点选 或 3s里程碑"| SYM & C408
  SYM & C408 -->|"命中首错 (短路 60% 强推理)"| IR
  SYM & C408 -->|"超纲未命中"| G2 --> IR
  G2 -.->|"触顶硬熔断回切纯 TS"| SYM
  IR --> AR
  G1 & G2 & G3 --> WK
```

### 2. 螺丝钉 1：精确接口与 Schema 契约（消除所有隐性代码割裂）

#### (1) 调前同户去重与单次视觉结构化契约（`apps/worker/src/jobs/recognize-photo-question.ts`）
接收图片 Buffer 后，**先在本地纯 TS 计算 64-bit `imagePhash`**，查询 Redis 键 `dedup:{workspaceId}:{ownerUserId}:{privacyEpoch}:{imagePhash}`（TTL 7d，随用户重置 `privacy_epoch` 自动失效）命中则零 Token 直接返回；未命中仅发起**一次** `practice.recognize-photo` 调用，同步吐出题干、步骤、低置信候选与逃生舱里程碑（严禁拆两次视觉调用拖破 8s）：

```typescript
export interface SinglePassPhotoRecognitionOutput {
  problemStem: {
    rawLatex: string;
    domainKind: "math_symbolic" | "408_c_code" | "408_scalar";
    matchedTemplateId: string | null;       // 命中 "M01".."M25" | "C01".."C15"，否则 null
    confidence: number;                     // 0..1
    bbox: [number, number, number, number]; // [x0, y0, x1, y1] ∈ [0, 1]
  };
  steps: Array<{
    stepIndex: number;                      // 0-based 连续序号
    rawText: string;                        // 原始 LaTeX 或 C 语句（保留 0x 十六进制供展示）
    normalizedExpr: string | null;          // 供 TS 引擎解析的归一化串（0x 预转为十进制整数）
    confidence: number;                     // 0..1 整步置信度
    bbox: [number, number, number, number]; // [x0, y0, x1, y1] ∈ [0, 1]
  }>;
  uncertainTokens: Array<{
    tokenId: string;
    stepIndex: number;
    charSpan: [number, number];
    recognizedText: string;
    confidence: number;                     // < 0.85 进入胶囊确认队列
    candidates: readonly [string, string, string];
    bbox: [number, number, number, number]; // [x0, y0, x1, y1] ∈ [0, 1]
  }>;
  escapeMilestones: Array<{                 // 同次顺带产出 2–3 个题干级里程碑，供逃生舱零延迟切换
    milestoneId: string;
    label: string;                          // 如 "凑微分后关于 u 的积分上限" 或 "页号 P(十进制)"
    expectedNormalizedExpr: string;
  }>;
}
```

#### (2) 领域 `0..1 / 0.85` 与组件 `0..1000 / 0.88` 单点统一适配器
- **唯一置信度阈值**：在 `packages/domain/src/multimodal-evidence/handwriting-two-stage.ts` 导出唯一常量 `HANDWRITING_CONFIDENCE_THRESHOLD = 0.85`（复用既有 `DEFAULT_SYMBOL_CONFIDENCE_THRESHOLD`）；删除 `apps/web/src/features/opening/v3/ui/handwriting-blind-card.tsx` 内的 `LOW_CONFIDENCE_THRESHOLD = 0.88`，改为直引领域常量。
- **坐标换算与逃生舱守卫**（`apps/web/src/features/opening/v3/adapters/handwriting-box-adapter.ts`）：领域层与 DB 始终保留 `[x0, y0, x1, y1] ∈ [0, 1]`，仅在 `<svg viewBox="0 0 1000 1000">` 渲染前纯函数转为 `{ x, y, width, height } ∈ 0..1000`；当低置信度片段 `≥3` 处、任意步均分 `<0.75`、`parseScalarExpr` 解析失败、或考生主动点击「识别太乱，直接核对中间结果」时，零延迟切换至 3 秒中间值逃生舱。

#### (3) `packages/jingwei` 三轻块注册契约（硬锁 `≤8KB`）
复用 `packages/jingwei/src/artifact.ts` 外壳（`schemaVersion: "1"`、`revision`、`provenance`、`limits`），为三个新 Capability 挂载 Zod 体积守卫 `Buffer.byteLength(JSON.stringify(params), "utf8") <= 8192`（远低于 `64KB` 硬顶，严禁内嵌原图 Base64）：
1. **`step-diff@1`**（`~1.5KB`）：`{ firstFaultStepIndex, prevStepLatex, faultStepLatex, cropRef: { assetUri, bbox }, diffKind: "algebra_mismatch"|"sign_flip"|"bound_error"|"derivative_residual"|"milestone_mismatch", witness?: { samplePoint?, studentVal, expectedVal }, escapeHatchUsed, hintText /* ≤120字 */, answerSealed: true }`。
2. **`trace-408@1`**（`4–7KB`）：`{ faultKind: "null_dereference"|"use_after_free"|"out_of_bounds"|"wild_pointer"|"assertion_failed"|"fuel_exhausted", faultStepIndex, faultPc, entryFrame: { vars, heapNodes }, windowDeltas /* 仅保留 Step[max(1,fault-5)..fault] ≤6 帧增量 Diff */, hintText /* ≤120字 */, answerSealed: true }`，附 `limits: ["仅覆盖408 C子集确定性语义，动画不构成证明"]`。
3. **`micro-check@1`**（`~1KB`）：`{ checkId, misconceptionCode, format: "choice_3"|"scalar_fill", promptLatex /* ≤200字 */, choices?, expectedNormalizedExpr, ledgerBinding: { mode: "noEvidence", retestAfterHours: 48, templateId } }`。

---

## 三、螺丝钉 2：首批 40 族考研高数(25) + 408(15) 确定性参数化母题目录与安全域

全部生成器落盘于 `packages/domain/src/opening/templates/`，由确定性 `seed` 驱动，100% 落在 `symbolic-answer-bridge.ts`（`MAX_POWER = 64`，算子 `{sqrt, abs, ln, sin, cos, exp}`）与 `c-subset-408.ts`（`512` 步、`8MB` 堆、`DEFAULT_FUEL = 50_000`）安全域内：$\tan u$ 统一展开为 $\sin u / \cos u$；含 $\arctan/\arcsin$ 族折算为纯有理/根式导函数或 $q\cdot\pi$ 有理倍系数校验；408 十六进制 `0x...` 与位域在归一化层预转十进制整数再入 `rationalForm`。

### 1. 考研高等数学 25 族（`M01–M25`）

| 族 ID 与典型真题考点 | 随机参数安全域（0 死题、最高幂 `≤12 << 64`） | 绑定的纯 TS 验算算子与折算契约 |
| :--- | :--- | :--- |
| **M01** 泰勒展开求 $0/0$ 分式极限 | 幂阶 $k \in \{2,3,4\}$，系数 $a,b \in [-4,4]\setminus\{0\}$，分母首项非零 | 真值有理数；`rationalForm` + `verifyScalarEquivalence` |
| **M02** 加减法等价无穷小误用陷阱 | $\lim_{x\to 0}(\sin ax - ax\cos bx)/x^3$，$a,b \in [1,4]$ | 真值有理数 $\frac{a(3b^2-a^2)}{6}$；`rationalForm` |
| **M03** $1^\infty$ 型幂指函数极限 | $\lim_{x\to 0}(1+ax^k)^{b/x^k}$，$a,b \in [-4,4]\setminus\{0\}, k \in \{1,2\}$ | 真值 $\exp(ab)$；`{exp}` + `verifyScalarEquivalence` |
| **M04** 变上限积分洛必达求极限 | $\int_0^{x^p} t^q\sin(at)dt / x^{p(q+2)}$，$p,q \in \{1,2\}, a \in [1,4]$ | 真值有理数 $\frac{a}{q+2}$；`differentiate` + `rationalForm` |
| **M05** 双根式差 / 分段衔接点可导定参 | $\sqrt{x^2+ax}-\sqrt{x^2+cx}$ 或 $x=0$ 左右导数匹配，$a,c \in [-5,5]$ | 真值有理数或整数参数对；`simplifyRadical` + `rationalForm` |
| **M06** 隐函数定点一阶导数与切线斜率 | $x^2+axy+y^3+e^{by}=x_0^2+1$ 在 $(x_0,0)$，$a,b,x_0 \in [1,3]$ | 分母 $ax_0+b>0$ 无除零；`differentiate` + `rationalForm` |
| **M07** 参数方程二阶导数 $d^2y/dx^2$ | $x=t^2+at, y=t^3+bt^2$ 在 $t=1$，$a \in [1,4], b \in [-3,3]$ | $x'(1)=2+a>0$；链式 `differentiate` + `rationalForm` |
| **M08** 反三角复合求导（折算纯有理式） | $y=\arctan(ax^k)$ 求 $y'(x)$，$a \in [2,5], k \in [1,3]$ | 真值 $\frac{akx^{k-1}}{1+a^2x^{2k}}$（幂 $\le 6$）；`rationalForm` 零反三角节点 |
| **M09** 莱布尼茨公式高阶导数 $f^{(n)}(0)$ | $f(x)=x^2 e^{ax}$ 或 $x^2\sin(ax)$，$a \in [1,3], n \in [4,8]$ | 真值整数；递归 `differentiate` + `rationalForm` |
| **M10** 单调极值与曲线拐点横坐标 | 三次多项式或 $x^2 e^{-ax}$（预设整数驻点），$a \in [1,3]$ | 一/二阶 `differentiate` + `rationalForm` |
| **M11** 第一换元（凑微分）不定积分 | $\int x^{k-1}e^{ax^k}dx$ 或 $\int \frac{\ln^m x}{x}dx$，$k \in [2,4], m \in [1,3]$ | `{exp,ln}`；`verifyIndefiniteIntegral` 回代求导消 $+C$ |
| **M12** 分部积分（多项式 × 指数/三角/对数） | $\int (ax+b)e^{kx}dx$ 或 $\int x\cos(kx)dx$，$a,k \in [1,3]$ | `{exp,sin,cos,ln}`；`verifyIndefiniteIntegral` |
| **M13** 有理真分式裂项不定积分 | $\int \frac{px+q}{(x-r_1)(x-r_2)}dx$，互异整数根 $r_1,r_2 \in [-4,4]$ | `{ln,abs}`；`verifyIndefiniteIntegral` |
| **M14** 根式代换定积分（完全平方域） | $\int_0^{n^2-m^2} \frac{x}{\sqrt{x+m^2}}dx$，$1 \le m < n \le 5$ | 上下限开方均整数，真值有理数；`simplifyRadical` + `rationalForm` |
| **M15** 反三角型特殊角定积分（折算 $\pi$） | $\int_0^a \frac{k}{x^2+a^2}dx$ 或 $\int_0^{a/2}\frac{k}{\sqrt{a^2-x^2}}dx$，$a,k \in [1,6]$ | 真值 $q\cdot\pi$；`rationalForm` 核对有理系数 $q$ |
| **M16** 对称区间奇偶消项 + Wallis 定积分 | $\int_{-\pi/2}^{\pi/2}(ax^3\cos x + b\sin^{2n}x)dx$，$n \in [1,3], b \in [1,4]$ | 真值 $b\frac{(2n-1)!!}{(2n)!!}\pi$；`verifyScalarEquivalence` |
| **M17** 变限积分复合求导与极值 | $F(x)=\int_{x}^{x^2} e^{-at}dt$ 求 $F'(1)$，$a \in [1,3]$ | `{exp}` 标量组合；`differentiate` + `verifyScalarEquivalence` |
| **M18** 无穷区间反常积分求值 | $\int_0^{+\infty} x^k e^{-ax}dx$，$a \in [1,4], k \in [1,3]$ | 真值有理数 $\frac{k!}{a^{k+1}}$；`rationalForm` |
| **M19** 可分离变量微分方程初值问题 | $y'=ax^{k-1}y^2, y(0)=-c$，$a,c \in [1,3], k \in \{1,2\}$ | 特解 $\frac{-kc}{k+acx^k}$（$x\ge 0$ 无奇点）；`differentiate` 回代残差为 0 |
| **M20** 一阶线性非齐次微分方程特解 | $y'+\frac{k}{x}y = ax^m, y(1)=c$，$k \in \{1,2\}, m \in [1,3], a,c \in [1,4]$ | 有限幂有理式（幂 $\le 5$）；`differentiate` + 初值核验 |
| **M21** 二阶常系数齐次线性 ODE 初值 | 实根 $r_1,r_2 \in [-3,3]$ 或共轭复根 $-\alpha\pm\beta i\ (\alpha,\beta \in \{1,2\})$ | `{exp,sin,cos}` 组合；二阶 `differentiate` 回代残差归零 |
| **M22** 二阶常系数非齐次指数自由项特解 | $y''+py'+qy = Ae^{\lambda x}$（含非根与单重特征根），$A \in [2,8]$ | 特解 $Cx^s e^{\lambda x}\ (s \in \{0,1\})$；二阶 `differentiate` 核验 |
| **M23** 多元复合函数偏导与全微分 | $z = e^{ax+by}\sin(xy)$ 在 $(0, y_0)$ 求偏导，$a,b,y_0 \in [1,4]$ | `{exp}` 标量；偏固定 `differentiate` + `verifyScalarEquivalence` |
| **M24** 二元无条件极值（$AC-B^2$ 判别） | $f(x,y)=x^3+y^3-3axy\ (a \in [1,4])$，驻点 $(a,a)$ | $AC-B^2=9a^2>0$，唯一极小值 $-a^3$；`rationalForm` |
| **M25** 直角换序与极坐标圆域二重积分 | $\int_0^a dy \int_y^a e^{-bx^2}dx$ 或圆域 $r \le R \in [1,4]$ 积 $e^{-r^2}$ | 真值含 `{exp}` 与 $\pi$；`verifyScalarEquivalence` |

### 2. 计算机 408 15 族（`C01–C15`）

| 族 ID 与典型真题考点 | 随机参数安全域（步数 `≤200 << 512`、堆 `<4KB`） | 绑定的纯 TS 验算算子与折算契约 |
| :--- | :--- | :--- |
| **C01** 单链表头插/尾插与按值删除防断链 | 节点数 $N \in [4,8]$，整型键值 $\in [1,50]$ | `c-subset-408.ts`（检测 `null_dereference`/`use_after_free`） |
| **C02** 单链表原地反转与倒数第 $k$ 节点 | $N \in [5,9],\ k \in [1,N]$，快慢双指针 | `c-subset-408.ts`（断言反转序列与尾指针置 `NULL`） |
| **C03** 有序单链表原地归并与去重 | 两表长各 $N \in [3,6]$，非递减键值 | `c-subset-408.ts`（堆边连通性与有序性断言） |
| **C04** 循环队列判空判满与元素个数 | 容量 $M \in [5,12]$，入出队序列长 $\le 14$ | `c-subset-408.ts`（`(rear-front+M)%M` 与 `out_of_bounds`） |
| **C05** 顺序栈括号匹配与合法出栈序列 | 序列长度 $L \in [6,14]$ | `c-subset-408.ts`（栈顶指针边界与返回值断言） |
| **C06** 二叉树非递归先/中序遍历指针步进 | 节点数 $N \in [5,9]$，显式堆节点 `lchild/rchild` | `c-subset-408.ts`（防空指针解引用与访问序断言） |
| **C07** 快排一趟 Partition / 堆排下滤下标 | 数组长 $N \in [6,10]$，互异整数元素 | `c-subset-408.ts`（枢轴落点下标与越界断言） |
| **C08** 哈希表线性探测成功/失败 ASL | 质数表长 $m \in \{7,11,13\}$，关键字数 $\le m-2$ | 纯 TS 整数探测模拟 + `rationalForm`（精确分数 ASL） |
| **C09** 补码加减运算与 OF/CF 溢出标志 | 8-bit 字长，十进制操作数 $\in [-128,127]$ | 纯 TS 位算术折算十进制元组 `(val, OF, CF)` + `rationalForm` |
| **C10** IEEE 754 单精度浮点与十六进制互转 | 精确二进小数 $\pm m \cdot 2^e\ (e \in [-4,4])$，`0x` 预转十进制 | 纯 TS 32-bit 掩码编码器比对无符号十进制整数 |
| **C11** Cache 组相联地址切分与命中率 | 主存 $2^{16..24}$B，块 $2^{4..6}$B，2/4 路组相联 | 纯 TS 位宽整数校验 `(tagBits, idxBits)` + `rationalForm` |
| **C12** 五段流水线吞吐率与 Load-Use 停顿 | 指令数 $n \in [6,20]$，冒险停顿 $s \in [1,3]$ | 纯 TS 周期公式折算有理数吞吐率 + `rationalForm` |
| **C13** 二级页表 + TLB 虚实地址转换与 EAT | 页大小 $4\text{KB}$，`0x` 虚址预转 32-bit 整数，给定页框表 | 纯 TS 页号/偏移位掩码映射 + `rationalForm`（纳秒 EAT） |
| **C14** 银行家算法安全性与调度周转时间 | 进程数 $n \in [3,5]$，资源类 $m \in [2,3]$，整数服务时间 | 纯 TS 状态矩阵推导 + `rationalForm`（平均带权周转时间） |
| **C15** CIDR 最长前缀匹配与 TCP `cwnd` | 前缀 `/20../28`，MSS 整数，`ssthresh` $\in [8,32]$，轮次 $\le 8$ | 纯 TS 32-bit 掩码匹配 + 慢启动/拥塞避免整数步进断言 |

### 3. 长尾题 48h 回退契约（零迁移）
未命中 `M01–M25` / `C01–C15` 的长尾错题，在 `agent_runs.context_json` 写入 `fallbackMode: "blind_reattempt_with_cloze"`：48h 后展示去除了红框、提示与解析的**纯净原题干**，并将 48h 前考生**首次出错步的关键表达式挖空为 `[___]`**，强制独立重算填入该步结果，由纯 TS 比对既有 `expectedMilestoneExpr` 通过后方可晋升 E2 实心掌握章。

---

## 四、单客月成本 `≤¥12/月` 保守精算与三桶熔断账本

**核算基准**：活跃画像为月活 25 天 ×（日排错 4 题 + 日 48h 盲测 2 次）+ 4 份 20 页 PDF/月 + 30 轮 `/agent` 跨章问诊；视觉槽（`practice.recognize-photo`/`materials.recognize-page`）按 In `¥3/M` / Out `¥9/M`；轻文本槽（`practice.grade-photo`/`extract-study-actions`）按 In `¥2/M` / Out `¥6/M`；旗舰异家族盲解槽（`teaching.solve`）按 In `¥8/M` / Out `¥24/M`。

| 成本分项 | 乐观档（75题 / TS 75% / 10%扫描） | **常规保守基线（100题 / TS 60% / 25%扫描）** | 极端无熔断（240题 / TS 35% / 160页全扫） | **极端三桶硬熔断后** |
| :--- | :--- | :--- | :--- | :--- |
| 窄框拍题盲转录 + 首错微验（Bucket 1） | ¥1.06 | **¥1.35** | ¥3.03 | **¥3.03**（不断流） |
| `teaching.solve` 异家族盲解（Bucket 2） | ¥1.22（19次） | **¥2.56**（40次） | ¥9.98（156次，头号黑洞） | **¥4.00**（第 62 次硬熔断） |
| 48h 变式盲测（40 族 ¥0 出题）（Bucket 1） | ¥0.14 | **¥0.18** | ¥0.43 | **¥0.43**（不断流） |
| PDF 解析 + `/agent` 问诊（Bucket 3） | ¥0.39 | **¥0.66** | ¥3.11 | **¥2.00**（超额转文本按需扫） |
| **月总计（含 15% 重试安全垫）** | **¥3.23 / 月** | **¥5.46 / 月** | ¥19.03 / 月（击穿红线） | **¥10.88 / 月（死锁 `≤¥11.50`）** |

- **`model-gateway` 零迁移三桶双闸门**（`packages/ai/src/opening/model-gateway.ts` + `apps/worker/src/runtime/model-gateway.ts`，Redis 键 `budget:ws:{workspaceId}:{YYYYMM|YYYYMMDD}:{b1|b2|b3}`）：
  1. **Bucket 1 核心排错保底桶（¥5.50/月 · ¥0.35/日）**：`practice.recognize-photo`、`practice.grade-photo`、`retest`。
  2. **Bucket 2 高价盲解隔离桶（¥4.00/月 · 日硬顶 4 次 ≈ ¥0.26）**：专供 `teaching.solve`；触顶绝对禁止降级弱模型胡编证明，显式切换纯 TS 符号/里程碑免费核对模式。
  3. **Bucket 3 重解析与后勤桶（¥2.00/月 · ¥0.15/日）**：`materials.recognize-page`、`extract-study-actions`；超额自动降级本地文本层抽提 + 单页按需触发 OCR。

---

## 五、螺丝钉 3：零迁移冷启动过户与首批 15 笔付费闭环

### 1. 无损过户时序（0 新增表、0 丢题）
1. **裂变入场（`/s/[token]`）**：在 `apps/web/src/features/opening/share/{schema.ts,token-codec.ts}` 扩展可选字段 `templateSeed?: string`（如 `"M12:4921"`）；研友点击动态 OG 战绩卡直接无壳 `302` 跳 `/try?seed=M12:4921`。
2. **90s 魔力帧（`/try`）**：支持直接挑战 `seed` 同族变式、选内置高频样题或 **3:1 窄框自拍 1 题**（IP + 签名 Cookie 限免登日 2 次防刷），90s 跑通盲转录 → 纯 TS 红笔定位 → 答对 `micro-check@1` 点亮首枚 **E1 空心环**。
3. **签名回执与注册幂等合并**：点亮空心环瞬间静默调既有 `PUT /api/opening/public-try/misconception-handoff` 签发防篡改 `receipt` 存 `v3/storage/safe-storage.ts`（TTL 7d）→ 引导 `/login?mode=register&from=try` → 注册完成首帧调既有 `POST /api/opening/public-try/misconception-handoff` 原子写入 `(workspace_id, owner_user_id)` 双账本并入队 48h `retest-candidate`（`replayed === true` 自动幂等跳过）。

### 2. 首批 15 笔付费分层、毛利与防篡改耐久实现

| 产品分层 | 定价与周期 | 权益与防伤裂变边界 | 基于 ¥5.46/月常规成本的毛利（不含通道费） |
| :--- | :--- | :--- | :--- |
| **免费种子档** | **¥0** | 每日 **3 题**窄框拍题 + **前 2 枚** 48h 变式实心章（分享 `/s/[token]` 每促成 1 名研友完课 `/try` 再赠 1 枚，上限赠 2 枚）+ 月 **2 次** `teaching.solve` + 1 份 `≤15页` PDF | 轻度月耗 `≤¥1.60`；保住裂变飞轮，阻断中重度永久白嫖 |
| **冲刺早鸟月卡** | **¥19.9 / 30 天**（原价 ¥29） | 每日拍题排错畅享（Bucket 1）+ **无限** 48h 40 族实心章 + 日 **4 次** `teaching.solve`（Bucket 2）+ 月 4 份 `≤30页` PDF（Bucket 3） | 常规净利 **¥14.44/月（毛利率 72.6%）**；极端封顶 ¥11.50 仍净赚 **¥8.40（42.2%）** |
| **冲刺早鸟季卡** | **¥49.0 / 90 天**（折 ¥16.33/月） | 同月卡满额三桶权益 + 40 族考前易错母题专项自测包 | 常规月净利 **¥10.87（毛利率 66.6%）**；极端封顶仍净赚 **¥4.83/月（29.6%）** |

- **付费卡点原则**：严禁“拍完识别后锁结果逼付费”。仅在**第 4 次拍照提交前**、**当月第 3 次超纲盲解前**、或**免费实心章额度用尽后解锁下一道 48h 变式前**触发升级（历史错题与空心环永久可读）。
- **零迁移安全持久化（0.5 人日完工）**：付费弹窗直连面包多/微信小店自动发卡 16 位 **HMAC 离线签名兑换码**（`tier|days|nonce|sig`）。**安全红线**：严禁仅存 Redis（防重启丢权益与重放），核销接口在服务端验签后原子持久化写入既有 PostgreSQL 表 `workspace_preferences.learning_management` 下的**服务端独占子键 `_entitlement`（含 `tier`、`expiresAt` 与已核销 `usedNonces[]`，在常规设置 PATCH 接口中强制白名单剥离防客户端篡改）**，Redis 仅作为只读热缓存。

---

## 六、最终三波次执行路线图（已核验全仓真实路径 + DoD + 止损红线）

### Wave 0（Day 0）：生产就绪与 10 金标真题基线摸底
- 填入生产 `OPENING_MODEL_*` 三槽密钥、`OPENING_MODEL_DAILY_CAP_CENTS > 0`、`TRY_HANDOFF_SECRET`，绑定正式域名 TLS（`SESSION_COOKIE_SECURE=true`）。
- 实机手机拍摄 **6 道手写考研高数 + 4 道手写 408 大题（2 链表指针 + 2 页表/Cache 计算）** 跑测现状基线（识别率、耗时、实耗 Token）。

### Wave 1（Day 1–10）：10 人日极限交付排期表（Day 10 晚 20:00 准时停工获客）

| 日程 | 车道 | 已核验真实仓库文件锚点 | 硬性交付物与量化 DoD |
| :--- | :--- | :--- | :--- |
| **Day 1** | `Lane 0` | `apps/web/next.config.mjs`、`apps/web/src/features/opening/v3/shell/features.ts`、`apps/web/src/features/opening/v3/ui/{ielts-draft-guard.ts,teachback-card.tsx}`、`apps/web/src/app/(opening)/opening/library/[id]/page.tsx` | 删雅思/费曼残余与 `library/page.tsx`；38 页收口至字面 **8 页** + `/s/[token]`；实现 `library/inbox` 哨兵态；**DoD**：0 资料访问零 404，路由清单严锁 8 页 |
| **Day 2** | `Lane 0` | `apps/web/src/app/(opening)/opening/{today,agent,settings}/page.tsx`、`apps/web/src/features/opening/v3/layout/system-strip.tsx` | `/today` 卸 `<SuperAgentWorkspace>` 改简报 + `≤3` 行动卡；删 `/agent` `super\|chat` 开关并禁内联做题；科目胶囊进顶栏；**DoD**：`/today` 首屏 `<0.3s`，`/agent` 问单题 100% 仅吐 `open_route` |
| **Day 3** | `Lane 1` | `apps/worker/src/jobs/recognize-photo-question.ts`、`packages/domain/src/multimodal-evidence/handwriting-two-stage.ts` | 调前本地 `imagePhash` 同户 7d 短路 + 单次视觉同吐 `problemStem+steps+uncertainTokens+escapeMilestones`；导出唯一阈值 `0.85`；**DoD**：视觉 `P95 ≤ 5.0s`，重拍同图 0 Token |
| **Day 4** | `Lane 0+1` | `apps/web/src/features/opening/v3/ui/handwriting-blind-card.tsx`、`apps/web/src/features/opening/v3/adapters/handwriting-box-adapter.ts`、`apps/web/src/app/try/page.tsx` | 上线 3:1 窄框裁剪、桌面 `Ctrl+V` 贴图、`0..1 -> 0..1000` 适配与 **3 秒中间值逃生舱**；**DoD**：SVG 框位误差 `≤2px`，`≥3` 处 `<0.85` 零延迟切逃生舱无死锁 |
| **Day 5** | `Lane 1` | `apps/worker/src/jobs/grade-observation.ts`、`packages/domain/src/opening/symbolic-answer-bridge.ts`、`packages/domain/src/symbolic-equivalence/c-subset-408.ts` | 贯通双引擎前置短路（含 `0x` 预转十进制）与 408 Fault-Window 故障前 5 步增量切片；**DoD**：TS 单次验算 `<15ms`，命中即短路 `teaching.solve` |
| **Day 6** | `Lane 1+0` | `packages/jingwei/src/capabilities/{step-diff,trace-408,micro-check}.ts`、`apps/web/src/features/opening/v3/ui/answer-seal.tsx`、`apps/worker/src/runtime/tutor-stream.ts` | 注册三轻块（Zod 硬锁 `≤8KB`）接入 `tutor-stream`、`answer-seal` 与 `dual-mastery-ledger(noEvidence)`；**DoD**：首题全闭环 `P90 ≤ 90s`，答对微验仅点亮 E1 空心环 |
| **Day 7–8** | `Lane 1` | `packages/domain/src/opening/templates/{math-25.ts,cs408-15.ts,cloze-fallback.ts}`、`apps/worker/src/jobs/retest-candidate.ts` | 落盘 **40 族纯 TS 参数化母题**与 `blind_reattempt_with_cloze` 回退接入 48h `retest`；**DoD**：40 族各跑 500 随机种子 100% 通过纯 TS 自验，0 越界 `MAX_POWER=64` / `512` 步 |
| **Day 9** | `Lane 0` | `apps/web/src/features/opening/share/{schema.ts,token-codec.ts}`、`apps/web/src/app/api/opening/public-try/misconception-handoff/route.ts`、`apps/web/src/features/opening/billing/redeem-code.ts` | 打通 `/s/[token]` `templateSeed` → `/try?seed` → `safe-storage` → 注册幂等过户 + HMAC 兑换码（PG `workspace_preferences` 服务端专属键持久化）；**DoD**：免登转注册 0 丢题，`replayed` 重放与非法篡改全拦截 |
| **Day 10** | 全员 | `packages/ai/src/opening/model-gateway.ts`、`apps/worker/src/runtime/model-gateway.ts`、`apps/worker/src/index.ts` | 上线三桶双闸门硬熔断（禁降级弱模型）+ 单 Worker 配额（交互 `8` / 解析 `1` & `PDF≤30页`）+ 10 金标真机回归；**DoD**：0 新增 `0118+` 迁移，10 金标 100% 90s 定错，**20:00 封板获客** |

### Wave 2（达标硬门禁解锁）与四段止损红线（Kill Criteria）
- **Wave 2 唯一解锁门禁（三项同时达标前严禁写新特性代码）**：真实种子 **≥50 人** + 3:1 窄框手写盲转录首轮可用率（`≤2` 次点选进入纯 TS 验算）**≥80%** + 真实付费 **≥15 笔**。达标后按序解锁：① `/review` 断联 `≥7` 天无愧疚重启；② 母题扩充至 150 族；③ `/agent` 考前多图批拍止血单（P5）；④ PDF 双栏框选转题；⑤ 抽离 `tutor-stream.ts` 统一 `agent-step`（A2）与物理双 Worker 进程池（A3）。
- **四段硬性止损红线（触发任一条立即叫停止损，禁止用写代码逃避商业真问题）**：
  1. **首屏魔力帧红线（Day 24 / 上线 14 天）**：累计 `≥300` 名考研访客进 `/try`，若 90s 首题完课率 **`<35%`** 或注册过户率 **`<15%`** → 冻结一切后端，仅调优窄框引导 7 天；仍 `<35%` 判定拍题阻力过高立即转型。
  2. **手写可行性红线（满 200 次真实草稿拍题样本）**：首轮盲转录可用率 **`<65%`** 或逃生舱触发率 **`>40%`** → 永久枪毙整卷批拍（P5）；两周调优仍 `<75%` 则弃用手写步骤 OCR，主入口切为「题干检索 + 分步里程碑快检」。
  3. **48h 留存钩子红线（Day 31 / 上线 21 天）**：前 30 名点亮空心环种子中，48h 变式盲测**独立回访完课率 `<15%`** → 立即停止扩充母题库，重审跨天召回机制。
  4. **PMF 与单客经济红线（Day 40 / 上线 30 天）**：触达 `≥50` 名真实考研种子后，真实付费 **`<5` 笔**或实盘单客月成本击穿 **¥12.00** → 叫停全部 Wave 2 架构投入并清盘重审定价与付费卡点。
