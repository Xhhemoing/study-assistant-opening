# AIstudy Project Charter (LOCKED · Single Source of Truth)

> 生效日期：2026-12-07 | 状态：`LOCKED` | 依据：[全景双模型终稿](research/2026-12-07-aistudy-full-multimodel-analysis/final-report.md) · [高效开发操作系统 v3](research/2026-12-07-aistudy-efficient-dev-blueprint/final-report.md)

## 四行灵魂契约
1. **否决红线**：不扩写雅思/K12/泛人文，不合并视觉换肤分支（Vellum/Continuum），不碰 B 层冻结算法，不写 `readFileSync` 源码冻结单测，主干滞后生产 `>72h` 或 `>15` PR 自动冻结新特性。
2. **唯一 1 步高频动作**：18+ 考研高数 / 计算机 408 考生拍照/上传一题 → 盲转录 → 确定性符号/字节码验算 → 受助零权分步提示并入复习池。
3. **0.3s 魔力帧**：`/try` 与核心学习台在 `≤90s` 内完成首题排错闭环，首日立即点亮「空心完成环」正向反馈，清晰区分「AI 辅助（E0/E1）」与「已验算独立掌握（E2/E3）」。
4. **跨天重逢钩子**：48h 后推送无提示同族变式盲测，独立通过才将空心环升级为实心掌握章。

## 硬约束边界
- **核心路由硬上限（≤8 页）**：`/try`、`/login`、`/opening/today`、`/opening/agent`、`/opening/courses/[id]/study`、`/opening/review`、`/opening/library/[id]`、`/opening/settings`。
- **A 层真壁垒（持续强化）**：防剧透答案封印（`0109`）、二阶段手写盲转录（`#543`）、符号等价与 408 字节码确定性验算、反迎合门控、双账本受助零权（`noEvidence` 短路）。
- **B 层冻结区（满 3,000 条真实跨日样本前禁止修改）**：`epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`、`stage0-simulator`、`cartridge-compiler`、`diagnostic-placement`、`exam-forecast`。
- **90 天北极星指标**：50+ 外部考研种子用户、盲转录首轮可用率 `≥80%`、单客月成本 `≤¥12`、`≥15` 笔真实付费验证前保持闭源聚焦。
