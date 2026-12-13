# AIstudy 长期决策与否决账本（Single Decisions Ledger）

> 开工前先读本文件，严禁跨会话反复翻旧账。

## 已拍板长期规则
- **2026-12-07 | 单主干开发流 v3**：唯一正式主干为 `feat/opening-release`（远端 `study-assistant-opening`），废除 `integration/opening` 双干线与 Opus 后补审积压队列；执行三车道（Lane 0 `≤5` 文件直修、Lane 1 `≤2` 零重叠 worktree + 1 路异构盲审、Lane 2 唯一写者 + 迁移 L2 审批）与 2 轮盲审硬熔断。
- **2026-12-07 | Gemini MCP 双模型同题交叉铁律**：所有分析/调研/架构审查必须对同一任务由 `Carbon` (High) 与 `Neon` (High) R1 双盲并行 + R2 双向交叉互评定稿。
- **2026-12-07 | 唯一产品楔子**：锁死 18+ 考研高数 + 计算机 408；前端死守主干 `v3` 视觉基座；发布采取周二/周四双发版与 `>72h` / `>15 PR` 自动 Feature Freeze。
- **2026-12-07 | 本地极速内环 & 分层 CI**：`tsconfig.base.json` 仅开 `incremental: true`（保 `noEmit: true, declaration: false`）；本地使用 `npm run check:fast` 脱锁内环；CI 集成测试剥离重复 Python 冷启（4 路纯 Node 分片 + 1 路按需 `integration-docling`），`checks.py gate` 按路径分类动态放行合法 `skipped` Job。
- **2026-12-13 | 课程无关微内核（V23）+ 统一网关与三桶成本防火墙**：学习工作台以 `StudyTemplateShell` + `universal-study-kernel` 为单一课程无关微内核（学科通过卡带注册零外壳改动接入，已验证 Math I 与 CS 408）；所有在线模型调用（含 Math I 导师）必须统一经 `apps/worker/src/runtime/model-gateway.ts` 路由并接入 1,150 分自然月三桶成本防火墙，0 新迁移复用 `0076` 表。

## 已永久否决方向（严禁重提）
- **否决 Open-Core 社区版抽取管线与 AST 扫描**：零外部付费流量下维护社区版导出属于纯自造维护债，已物理移出主仓。
- **否决本地 `composite: true` / `emitDeclarationOnly` 与 Next.js `serverExternalPackages` 强塞源码包**：全仓采用无构建 `.ts` 源码直连，上述改动会导致 `.d.ts` 污染与生产运行崩溃。
- **否决跨 10 迁移 Down-Migration 反向回滚框架**：`0108–0117` 一律走脱敏 Staging 预演 + 逻辑备份 + 三批次连续 Forward-Only 上线（`0108–0112` → `0113–0114` → `0115–0117`，严禁跳号把 `0116` 排在 `0113` 前）。
- **否决在拿到真实留存前合并 Vellum / Continuum 视觉换肤分支**，以及在攒满 3,000 条真实样本前修改 B 层高阶算法。
- **否决 Agent 本地启动 Playwright/Chromium 浏览器**，以及新增 `readFileSync` 源码/文案冻结伪单测。
