# 项目状态（Living Status · 一屏水位）

更新：2026-12-07。本页仅记录当前水位与阻塞项，保持一屏。历史流水见 `docs/archive/2026-12/` 与 `docs/status-archive/`。

| 维度 | 当前状态 |
| :--- | :--- |
| **开发主干** | `feat/opening-release` 基线 `adac01ea4`（含迁移 `0108`–`0117`）；`integration/opening` 双干线与旧版 Opus 后补审台账已按 v3 流程废除。 |
| **线上生产** | 停留在 `7ff0ee5a`（迁移 `0107`，已打永久标签 `prod-baseline-0107`）；积压 `150+` PR 与 10 个迁移（`0108`–`0117`）待 Owner L2 审批分三批 Forward-Only 上线（`0108–0112` → `0113–0114` → `0115–0117`）。 |
| **研发效能 v3** | 已落地：48 行瘦身 `AGENTS.md`、零丢失全量冷备与孤儿分支清场、`<8s` 脱锁本地内环 `npm run check:fast`、增量 `typecheck.mjs`、Vitest `unit-frozen` 隔离、CI 4 路纯 Node 集成 shard + 按需 `integration-docling` + `checks.py gate` 动态跳过放行，以及杂包/废脚本退场。 |
| **产品聚焦** | 锁定 18+ 考研高数 + 计算机 408 单一楔子（见 `docs/PROJECT_CHARTER.md`）；B 层高阶认知算法簇保持冻结；前端保持主干 `v3` 基座并推进 `≤8` 页收口。 |
| **浏览器验收** | 维持分工：Agent 仅执行非浏览器门禁，本地真机/浏览器视觉验收由 Owner 在发版窗口（周二/周四）完成；远端 CI 浏览器检查保持启用。 |

## 当前待 Owner 拍板/执行（仅限外部权限操作）
1. **GitHub Branch Protection**：在仓库设置中确认 `feat/opening-release` Required Status Check 仅勾选汇总门禁 `lint-typecheck-test-build`（与 `real-worker-pdf-browser-flow`），避免被路径过滤跳过的分片阻塞合并。
2. **生产清淤上线（`0108–0117`）**：在隔离 Staging 跑通 `node scripts/migration-preflight-0108-0117.mjs` 后，按三批连续 Forward-Only 审批上线（Batch 3 `0115–0117` 前先排空队列并备份 4 表）。
3. **D7 金标样本与种子测试**：上线追平后用 10 道高数/408 题跑通 `/try` 真机盲转录与验算闭环，放量 50 名真实考研种子用户。
