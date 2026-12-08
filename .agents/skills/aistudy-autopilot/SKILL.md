---
name: aistudy-autopilot
description: 在 AIstudy 中用 T3 或 Antigravity 连续推进已授权的开发目标。遵循单主干高效开发流 v3（三车道、总并发 ≤3、2 轮盲审硬熔断与零人类传话筒交接）。
---

# AIstudy Autopilot (v3)

模型路由、并发上限（实现者 `≤2`、盲审 `≤1`、总并发 `≤3`）、2 轮盲审硬熔断与免费 `gemini-app`（Carbon × Neon R1+R2）规则由宿主 `~/.agents/rules/CORE.md` 独占；项目红线见根 `AGENTS.md` 与 `docs/PROJECT_CHARTER.md`。旧版多干线/Opus 积压流程已归档至 `docs/archive/2026-12/agent-workflow.md`。

## 三车道调度规则
- **Lane 0（微修直通，`≤5` 文件且 `≤150` 行，零契约/零 SQL）**：0 子 Agent，T3 主控当前树直修，跑 `npm run check:fast`（`<8s`），精准 Head CI 绿后直合 `feat/opening-release`。
- **Lane 1（单包常规，`6–12` 文件且 `≤800` 行）**：最多并行 `2` 个文件零重叠 `isolation: "worktree"` 子 Agent；Push Ready PR 后并行 1 路异构盲审（仅拦 P0/P1，严格 2 轮熔断）+ 分层 CI；合入后立即清理对应 worktree。
- **Lane 2（高危迁移/契约/双账本/鉴权）**：唯一写者（并发 = `1`）；动工前先跑免费 `gemini-app` R1+R2 定稿；合入主干后，含 SQL 迁移的生产部署须 Owner L2 审批。

## 薄任务卡（≤10 行）
派单只传：目标结果、车道/模型与 `isolation: "worktree"`、唯一可写路径、禁碰红线、行为契约与不变量、本地验证命令（`npm run check:fast`）、体量与测试预算（新增测试 `≤0.6x` 源码行，禁 `readFileSync` 冻结单测）、交回格式（PR/SHA/命令与退出码）。

## 停止与升级条件
- 达到 2 轮盲审未收敛、8 子 Agent / 10 轮自动唤醒上限、或主干滞后生产 `>72h` / `>15` PR（Ship-or-Freeze）时立即暂停并向 Owner 输出 `≤12` 行裁决卡。
- 本地浏览器视觉验收由 Owner 负责；Agent 严禁启动本地 Playwright/Chromium。
