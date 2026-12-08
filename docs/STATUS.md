# 项目状态（Living Status · 一屏水位）

更新：2026-12-08。本页仅记录当前水位与阻塞项，保持一屏。历史流水见 `docs/archive/2026-12/` 与 `docs/status-archive/`。

| 维度 | 当前状态 |
| :--- | :--- |
| **开发主干** | `feat/opening-release` 基线 `cf17e7618`（PR `#585` 已合入且远端 CI 全绿，含迁移 `0108`–`0117`、v3 高效开发 OS、`tutor-graph` 持久化 L1–L3 提示阶梯、`super-agent` `toolPlan` 路由）。 |
| **线上生产** | 实盘停在 `03e9b3de`（2026-11-25，迁移水位 **`0113`**，`opening_privacy_exclusions = 0` 行，`opening_jobs` 活跃 `= 0`）；落后主干 **13 天 / 93 提交 / Batch 3（`0114–0117` 共 4 个迁移）**。**Ship-or-Freeze 生效中：追平生产前冻结一切 `feat:` 合入，仅允许无迁移 P0 止血/清理。** |
| **GitHub 门禁** | ✅ 已完成：`feat/opening-release` 分支保护仅要求汇总门禁 `lint-typecheck-test-build`，已开启 `delete_branch_on_merge: true`。 |
| **研发效能 v3** | 已落地：48 行瘦身 `AGENTS.md`、`<8s` 脱锁本地内环 `npm run check:fast`、增量 `typecheck.mjs`、Vitest `unit-frozen` 隔离、4 路纯 Node 集成 shard + 按需 `integration-docling`、已清除 `spikes/`、`notion-meeting-pipeline/`、`community-edition/` 与旧 `local-dev-*`。 |
| **产品聚焦与止血** | 锁定 18+ 考研高数 + 计算机 408 单一楔子（`docs/PROJECT_CHARTER.md`）；已修正 `PRD.md` 18+ 合规口径并默认静默课内 `0116` 微探针升级条；B 层算法簇保持冻结；待上线后推进前端路由 `38→≤8` 收口与旧连接器/`senseweave` 退场。 |
| **浏览器验收** | 维持分工：Agent 仅执行非浏览器门禁，本地真机/浏览器视觉验收由 Owner 在发版窗口（周二/周四）完成；远端 CI 浏览器检查保持启用。 |

## 当前唯一主阻塞：待 Owner L2 拍板/执行（仅限外部权限操作）
1. **恢复部署环境连通并批准生产 Batch 3 上线（`0114–0117`）**：当前联动环境 `宁波16h16g` 离线（`unreachable`）；连通后由 Owner L2 审批，在隔离 Staging 跑通 `node scripts/migration-preflight-0108-0117.mjs` 并按 `docs/operations/launch-0108-0117-runbook.md` P4 推进 Batch 3（`0114–0117`）上线追平主干，解除 Ship-or-Freeze。
2. **D7 金标样本与种子测试**：上线追平后用 10 道高数/408 题跑通 `/try` 真机盲转录与验算闭环（中位耗时 `≤90s`），放量 50 名真实考研种子用户。
