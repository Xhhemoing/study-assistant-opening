# Agent 通用页「用户资料 → `StudyPackIR v1`」双轨编译规范

> 状态：与官方金标包共享唯一声明式中间层 [`StudyPackIR`](../../packages/contracts/src/opening/study-pack.ts) | 成本红线：单客月成本 `≤¥12`（本管线目标 `¥3–¥6/月`）| 零碰 B 层冻结区

---

## 1. 两板块解耦体验（前厅零表单、后厨全自动）

- **`/opening/agent`（备料与编包板块）**：学习者只需拖入 1 份 PDF / 讲义截图 / 错题本照片，**禁止弹出章节标签表、难度下拉框或手动建卡表单**。Agent 在后台跑完 4 阶段编译与验算门禁后，生成 1 张极简学习包卡片，点击直达专注学习页。
- **`/opening/courses/[id]/study`（极简专注学习板块）**：学习页只消费经 `projectClientSafeStudyPack()` 脱敏后的 `StudyPackClientView`（物理隔离所有未解锁 `sealedAnswers`），零噪音专注完成“免前测首题盲测 → 按需微补丁/撤梯 → 去标签穿插 → 扩张盲测”。

---

## 2. 四阶段低成本防幻觉编译流水线

```text
用户 PDF / 笔记 / 错题图
  │
  ▼ [Stage 1 · 开源解析与原文锚定]  (零付费 LLM Token)
  Docling / MinerU2.5 切片 → 生成 sourceId + chunkId + page 映射
  （手写/模糊页按 OCR 置信度 <0.88 标 amber，绝不强行编造公式）
  │
  ▼ [Stage 2 · 结构化提取与错因归类]  (缓存/错峰 Flash 模型，3–5 次短调用)
  复用 build-course-knowledge.ts 原文 chunkId 强约束：
  1) 提取核心题干与方法族（禁止超纲扩写）；
  2) 映射至标准错因字典（如 M01–M08）与预置 60s 初等微补丁；
  3) 生成单包同源的 anchor / worked / faded / 参数化变式草案，输出 StudyPackIR JSON。
  │
  ▼ [Stage 3 · 诚实三档自动验算门禁]  (绝不放行未验证幻觉答案)
  ├─ 显式初等/未定式计算题 ──▶ V1: scripts/study-packs/verify_pack.py (SymPy + mpmath 双校验)
  │     ├─ PASS ──▶ 标记 V1_SYMPY_NUMERIC + antiSycophancyLock=true
  │     └─ FAIL ──▶ 最多自动修复 1 次；仍 FAIL 强制降级为 V3（绝不输出伪权威答案）
  ├─ 含参/多步计算题 ────────▶ V2: 复用本仓 teaching-blind-solve-1 跨家族盲解 + 分步量规
  │     ├─ MATCH ─▶ 标记 V2_BLIND_SOLVE_RUBRIC
  │     └─ DISAGREE/UNKNOWN ─▶ 降级 V3
  └─ 抽象函数/纯证明/脏 OCR ─▶ V3: V3_SOURCE_GROUNDED（强制保留原文 chunkId+页码+自核清单）
  │
  ▼ [Stage 4 · 物理封印与发布]
  经 studyPackIRSchema.safeParse() 全量校验后：
  - sealedAnswers 仅落服务端安全区（映射到 ActivitySpec answer_key hidden 封印）；
  - 客户端永远只读 projectClientSafeStudyPack() 投影。
```

---

## 3. 成本护栏估算（死守单客月成本 `≤¥12`）

| 环节 | 选型策略 | 单份 20 页讲义 / 50 题错题本估算 | 单客月均（4 份材料 + 60 轮答疑） |
| :--- | :--- | :--- | :--- |
| PDF/公式解析 | 开源 Docling / MinerU 本地或 Worker 切片 | `¥0`（自有算力） | `¥0` |
| `StudyPackIR` 草案编译 | Flash 级模型 + System Prompt 缓存 + 分批 4 次调用（~25k in / 8k out） | `≈ ¥0.12` | `≈ ¥0.48` |
| V1 符号+数值双校验 | Python SymPy + mpmath 沙箱 | `¥0` | `¥0` |
| V2 跨家族盲解（仅抽检/非 V1 题） | 独立轻量模型短输出（限每包 ≤8 题） | `≈ ¥0.18` | `≈ ¥0.72` |
| 专注页答疑/手写盲转录 | 按现有 `OPENING_MODEL_DAILY_CAP_CENTS` 预算闸门控制 | — | `≈ ¥2.50–¥4.50` |
| **合计** | — | **`≈ ¥0.30/包`** | **`¥3.70–¥5.70/月`（低于 ¥12 红线 50%+）** |

---

## 4. 关键安全与诚实红线（编译 Prompt 硬约束）

1. **零编造 `chunkId`**：凡 `V3_SOURCE_GROUNDED` 项必须引用真实存在的 `sourceId` / `chunkId` / `page`，复用 `reconcileExtractedSnapshot` 白名单过滤。
2. **零混用答案明文**：任何未解锁 `anchor`、`faded`、`variant`、`interleave` 的题面与 L1–L3 提示中，**禁止包含最终答案值**；L3 提示最多给到最后一步代换前。
3. **零修改 B 层**：用户编译包复用 `packages/domain/src/opening/study-packs/engine.ts` 中的 A 层路由、受助零权与 `1d→3d→7d→21d` 扩张盲测调度器，绝不调用或修改 B 层冻结模块。
