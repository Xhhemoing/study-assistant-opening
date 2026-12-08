---
name: aistudy-git-workflow
description: Use when working in the AIstudy repository and asked to pull remote changes, prepare or create commits, merge a branch, or run the project's build and test gates before handoff or merge.
---

# AIstudy Git Workflow (v3)

仓库专属安全 Git 同步与质量验证流程。保持单一主干 `feat/opening-release` 随时可部署、保留用户现有改动、对每个实际运行的门禁报告证据。

## Project Facts
- 正式仓库：`Xhhemoing/study-assistant-opening`，remote 名 `study-assistant-opening`；唯一主干 `feat/opening-release`（历史 `integration/opening` 双干线与 Opus 后补审队列已废除）。
- 包管理器与布局：npm workspaces（`apps/*`、`packages/*`），Node.js `>=20`（CI 使用 Node.js 22）。
- 极速内环：`npm run check:fast`（`<8s`，零锁，覆盖改动文件 `eslint --cache` + 增量 `--changed --no-heavy` `tsc` + `vitest related`）。
- 重任务入口：`node scripts/run-heavy.mjs`（默认内存阈值 `512MB`，用于 `test:handler`、`test:integration`、`build`）。
- CI 工作流：`.github/workflows/ci.yml`（汇总门禁 `lint-typecheck-test-build` + `real-worker-pdf-browser-flow`）；运维参考 `docs/operations/ci.md`。

## 不可协商的安全规则
1. 写操作前检查 `git status --short --branch` 与 `git log -1 --oneline`；现有改动视为用户所有，绝不擅自 `reset --hard`、`checkout --`、`clean`、force-push 或覆盖他人工作。
2. 不提交 `.env`、凭据、生成产物、`node_modules`、`.next`、`dist`、`.local`、覆盖率或测试报告。
3. T3 并发子 Agent 统一通过平台 `isolation: "worktree"` 隔离；PR 合入后同回合清理对应干净 worktree，保持活跃 worktree `≤3`、本地分支 `≤5`。
4. 浏览器视觉验收归用户；Agent 不启动本地 Playwright/Chromium，远端 CI 浏览器检查保持启用。

## 提交与合入
- 窄改动先跑 `npm run check:fast`；跨包/高危改动补 `npm run lint:boundary` 与受影响单测或 `handler`/`integration` 用例；纯文档改动仅跑 `git diff --check`。
- Conventional Commit 提交，仅推已授权特性分支到 `study-assistant-opening`；严禁直接推送或强推 `feat/opening-release`。含 SQL 迁移的生产部署须 Owner L2 审批。
