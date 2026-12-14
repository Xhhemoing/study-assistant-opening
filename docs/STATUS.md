# 项目状态（Living Status · 一屏水位）

更新：2026-12-14。本页仅记录当前水位与阻塞项，保持一屏。历史流水见 `docs/archive/2026-12/` 与 `docs/status-archive/`。

| 维度 | 当前状态 |
| :--- | :--- |
| **开发主干** | `feat/opening-release` 基线 `b9ebc6d2b`（PR `#585`–`#593` 已合入，含迁移 `0108`–`0117`、v3 高效开发 OS、`senseweave`/飞书适配器退役、Math I 双卷冲刺与当天/48h 密封盲测变式、V23 `StudyTemplateShell` 微内核 + CS 408 第二卡带、统一模型网关与 1,150 分自然月三桶成本防火墙、Today 账本复测卡片及通用 Exam-Pack 编译器）。 |
| **线上生产** | ✅ **迁移已追平 `0001–0117`（117 项 PASS），应用已发布至 `b9ebc6d2b`（PR `#593`，0 新迁移，构建于 `2026-12-14T00:49:34Z`）**；`web` 与 `worker`（11 队列 ready）均健康在线，Ship-or-Freeze 未触发（滞后 0 PR）。 |
| **GitHub 门禁** | ✅ 已完成：`feat/opening-release` 分支保护仅要求汇总门禁 `lint-typecheck-test-build`，已开启 `delete_branch_on_merge: true`。 |
| **研发效能 v3** | 已落地：48 行瘦身 `AGENTS.md`、`<8s` 脱锁本地内环 `npm run check:fast`、增量 `typecheck.mjs`（含 `<3.5GB` RAM 自动限流）、Vitest `unit-frozen` 隔离、4 路纯 Node 集成 shard + 按需 `integration-docling`。 |
| **当前主战线** | 锁定 18+ 考研高数 + 计算机 408（`docs/PROJECT_CHARTER.md`）；B 层算法簇保持冻结；技术收口已完成并上线，当前转入真实设备反馈与种子验证。 |
| **浏览器验收** | 维持分工：Agent 仅执行非浏览器门禁，本地真机/浏览器视觉验收由 Owner 在发版窗口（周二/周四）完成；远端 CI 浏览器检查保持启用（已新增 `tests/e2e/math1-sprint.spec.ts`）。 |

## 当前待 Owner 拍板/配置（仅限外部权限与真机体验）
1. **正式域名与 HTTPS（可选收口）**：当前生产栈模型供应方 `OPENING_MODEL_*` 与日限额（`OPENING_MODEL_DAILY_CAP_CENTS > 0`）已配置并运行在 `#593`；后续放量前可绑定正式域名 TLS 并将 `SESSION_COOKIE_SECURE=true`。
2. **D7 金标样本与种子测试**：用 10 道高数/408 题跑通生产 `/try` 与 `/try?mode=math1` 真机闭环（中位耗时 `≤90s`），收集体验反馈后放量 50 名真实考研种子用户并启动 408 页表 30 天对照试点。
