# 项目状态（Living Status · 一屏水位）

更新：2026-12-08。本页仅记录当前水位与阻塞项，保持一屏。历史流水见 `docs/archive/2026-12/` 与 `docs/status-archive/`。

| 维度 | 当前状态 |
| :--- | :--- |
| **开发主干** | `feat/opening-release` 基线 `6e38e7b43`（PR `#585` + `#586` 已合入且远端 CI 全绿，含迁移 `0108`–`0117`、v3 高效开发 OS、`tutor-graph` L1–L3 提示、`super-agent` `toolPlan`、静默 `0116` 课内条与 `PRD.md` 18+ 合规收口）。 |
| **线上生产** | ✅ **已迁移至新主干生产栈并追平主干 `6e38e7b4`**（全量迁移 `0001–0117` 共 117 项在线预检 PASS，`web` 与 `worker`（含 `agent-step` 等 11 路队列）均就绪；滞后 **`0h`**，**Ship-or-Freeze 已解除**）。旧失联节点已退役。 |
| **GitHub 门禁** | ✅ 已完成：`feat/opening-release` 分支保护仅要求汇总门禁 `lint-typecheck-test-build`，已开启 `delete_branch_on_merge: true`。 |
| **研发效能 v3** | 已落地：48 行瘦身 `AGENTS.md`、`<8s` 脱锁本地内环 `npm run check:fast`、增量 `typecheck.mjs`、Vitest `unit-frozen` 隔离、4 路纯 Node 集成 shard + 按需 `integration-docling`、已清除 `spikes/`、`notion-meeting-pipeline/`、`community-edition/` 与旧 `local-dev-*`。 |
| **产品聚焦与减债** | 锁定 18+ 考研高数 + 计算机 408 单一楔子（`docs/PROJECT_CHARTER.md`）；B 层算法簇保持冻结；下一步按 Lane 1 推进前端路由 `38→≤8` 收口与旧连接器/`senseweave` 退场。 |
| **浏览器验收** | 维持分工：Agent 仅执行非浏览器门禁，本地真机/浏览器视觉验收由 Owner 在发版窗口（周二/周四）完成；远端 CI 浏览器检查保持启用。 |

## 当前待 Owner 拍板/配置（仅限外部权限与真机体验）
1. **生产模型密钥与域名 HTTPS**：为新生产栈 `.env` 填入实际模型供应方 `OPENING_MODEL_*` 密钥与价格护栏（`OPENING_MODEL_DAILY_CAP_CENTS > 0`），并在反向代理绑定正式域名 TLS（切换 `SESSION_COOKIE_SECURE=true`）。
2. **D7 金标样本与种子测试**：用 10 道高数/408 题跑通 `/try` 真机盲转录与验算闭环（中位耗时 `≤90s`），放量 50 名真实考研种子用户。
