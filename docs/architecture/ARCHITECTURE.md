# 系统架构（现状）

> **更新：** 2026-12-25，基于主干 `e6666b82`（`#625`）及后续零迁移收口。描述“现在是什么样”；产品边界与核心契约见 [PROJECT_CHARTER.md](../PROJECT_CHARTER.md)，长期架构决策与否决账本见 [DECISIONS.md](../DECISIONS.md)，技术栈决定见 [ADR-001](../decisions/ADR-001-stack.md)。

## 1. 仓库结构

| 位置 | 职责 |
|---|---|
| `apps/web` | Next.js App Router：39 个页面（`page.tsx`）、254 个 API route handler（`route.ts`，其中 `/api/opening/*` 208 个，含 `agent-runs`、`mcp`、`a2a`、`pass-redeem`、`public-try`、`study/qr-handoff`、`health`；其余 `/api/*` 46 个），覆盖 `/opening/*` 学习工作台、公开体验 `/try`、分享页 `/s/[token]`、`/onboarding` 与登录注册 |
| `apps/worker` | BullMQ Worker：13 个队列（`parse`、`parse-media`、`index-source`、`build-course-knowledge`、`compile-teaching-unit`、`tutor`、`tutor-metadata`、`grade-observation`、`recognize-photo-question`、`extract-study-actions`、`retest`、`remind`、`agent-step`），outbox dispatcher，钉钉/IMAP 连接器，隔离舱守卫 |
| `packages/contracts` | 跨层契约（zod，含作业载荷、`agent-runs`、图解场景、批改与多模态转录契约） |
| `packages/domain` | 纯领域逻辑（24 个子域目录：证据、复习调度、规划、诊断、考试预测、元认知、卡带、多模态证据、极限与符号等价等） |
| `packages/database` | Drizzle schema 与仓储；原生 SQL 迁移 `0001`–`0117`（共 117 个 `.sql` 文件，位于 `packages/database/src/migrations`），编号注册、校验和、advisory lock、单一 runner |
| `packages/ai` | 模型网关封装、检索（词法 / 混合 RRF / Sparse PPR）、导师图与受助分步诊断、零幻觉讲义/教学编译器、手写盲转录与批改 |
| `packages/config` | 环境注册表校验、功能开关与客户端无密能力协议（`/api/opening/capabilities`）、模型目录 |
| `packages/ui`、`packages/jingwei` | 共享 UI 原语（含零外部依赖 ISO/IEC 18004 传图二维码 SVG 编码器）与结构化图解/轻动画场景 artifact（对话 Markdown + KaTeX 回答渲染已内聚于 `apps/web` `LearningProse`） |
| `tests/integration`、`tests/e2e` | 集成/handler 测试与远端 CI 浏览器测试 |

依赖方向遵循单向 DAG（`contracts` → `domain` → `database` / `ai` → `apps/*`；`config`、`jingwei` 零内部包依赖，`ui` 仅依赖 `contracts`）；`packages/database` 的 `opening-ai-grading-context.ts` 仍保留一处对 `@aistudy/ai` 的类型兼容引用待拆。

## 2. 主数据流

```
上传 / 一键导课 → opening_sources + outbox
  → parse / parse-media → opening_source_chunks
  → index-source → opening_source_embeddings（pgvector）
  → build-course-knowledge（knowledge.extract；节点身份合并）→ opening_course_knowledge
  → compile-teaching-unit（异家族盲解、精确极限/公式校验器、混合检索）→ teaching units / handouts / activity specs
  → 学习工作台与探索画布（study / span / matrix / practice / agent；tutor 与 agent-step 作业：TutorGraph、分步诊断、错因记忆只读、LearningProse + Jingwei 渲染）
  → 作答与帮助：attempts（含桌面扫码手机只写暗箱直传草稿）、observations、help_exposures（受助分级不冒充独立得分）→ 证据资格投影（仓储层同步）
  → opening_skill_evidence、learner-state、shadow 预测
  → 调度：卡片 FSRS、自动错题卡、48h 变式 retest 作业（确认复测按独立新文档打开，独立通过回写实心掌握）
  → 规划：day-planner、learning-agenda、long-term-planning、local-replan；adaptive-draft（开关）
  → tasks / plan_drafts / learning_decisions → remind
```

## 3. 关键数据

- 证据与复测：`opening_learning_attempts`、`opening_learning_observations`、`opening_learning_item_versions`、`history_revisions`、`opening_help_exposures`、`opening_skill_evidence`、`opening_retest_activities`、`opening_explicit_regrade_requests`、`opening_learning_decisions`；
- Agent 与导师升级：`agent_runs`（多步资料分析、盲测与引文作答）、`opening_tutor_anomaly_escalations`；
- 反馈与体验：`opening_plan_feedback`、`opening_suggestion_feedback`、`opening_learning_experience_events`、`opening_measurement_*`；
- 考试：`opening_exam_*`、`opening_course_reserved_questions`（保密题库及前向曝光控制）；
- 记忆：`opening_memories`、`v3_bitemporal_misconception_edges`、`v3_learner_context_blocks`、`v3_try_misconception_handoff_receipts`；
- 预算与权益防重：`opening_budget_reservations`、`reconcile_events`、`parent_interaction_budgets`（含自然月 `1,150` 分三桶防火墙与 `ASP1.` 签名卡密幂等核销账本）；
- 复习：`card_review_states`；旧域 `learning_events`、`practice_*` 仍存在；
- 身份与资料策略：`users`（无年龄字段）、`workspaces`（每账号最多一个，唯一索引）、`workspace_preferences`（含 `defaultEntry`）、资料处理区域策略字段（`0115`）。

## 4. 模型网关与预算

- 唯一网关：`apps/worker/src/runtime/model-gateway.ts`；用途注册在 `MODEL_TASKS`（`tutor`、`knowledge.extract`、`teaching.compile`、`teaching.solve`、`media.transcribe`、`practice.grade-*`、`practice.exam`、`settings.probe` 等）；调用兼容 `/chat/completions` 的提供方。
- 路由顺序：任务显式路由（其中 `teaching.solve` 强制要求独立配置的异家族盲解模型，不回退编译模型）→ 工作区路由/模式 → 服务器默认；仅在用户显式配置任务 fallback 时切换备用模型。
- 预算按工作区预留 / 结算 / unknown，按本地日汇总并受自然月 `1,150` 分（`¥11.50`）三桶成本防火墙硬封顶。

## 5. 功能开关（默认值）

默认开：`OPENING_TEACHING_LOOP`、`OPENING_TEACHING_WORKSPACE`、教学编译器、`OPENING_CHAT_PROSE`、`OPENING_SYSTEM_QUERY`、`OPENING_RELEASE`（`NODE_ENV=production` 时默认开，关闭公开自助裸注册并配合卡密核销开户）、自动批改（日上限 50）。
默认关：`OPENING_STUDY_SESSION_V2`（支持 `OPENING_STUDY_SESSION_V2_USERS` 账号白名单）、`OPENING_STUDY_SESSION_V2_PHOTO_ANSWER`、`OPENING_ADAPTIVE_PLANNING`、`OPENING_CHAT_ARTIFACTS`；`OPENING_CHAT_SENSEWEAVE` 默认 `off`（支持 `shadow` / `on` + `OPENING_CHAT_SENSEWEAVE_BETA_USERS` 白名单）。完整清单见 [feature-switch-inventory.md](../operations/feature-switch-inventory.md)。

## 6. 前端信息架构（现状）

- 登录态采用统一 5-Tab 核心主导航：今日（`/opening/today`）/ 课程（`/opening/courses`）/ 复习（`/opening/review`）/ 资料（`/opening/library`）/ 探索（`/opening/agent`）；冷启动自动恢复已保存的学习工作台现场，已挂载资料可直连原生练习，确认后的复测按独立新文档打开。
- 未登录访问 `/` 直跳公开体验工作台 `/try`（保留 `?ref=` 归因，携带 `?qr=` 一次性令牌时直入手机黑屏只写拍稿快门）；`/try` 配备常驻主菜单、单一顶栏、三档学习深度与跨视图上下文连续性。
- 旧路径由 `apps/web/src/middleware.ts` 统一重定向：`/explore/*` → `/opening/agent`，`/learn/review*` → `/opening/cards`，`/learn/courses*` → `/opening/courses*`，`/learn`、`/preview/*`、`/ui-preview/*` → `/opening/today`；协议桥端点（`/api/opening/mcp`、`/api/opening/a2a/*`）走 Bearer 鉴权并剥离 Cookie，其余写接口强制校验同源 `PUBLIC_BASE_URL`。
- 资料优先探索画布与一键理工上传收口于 `/opening/agent`（兼容保留 `/opening/assistant`、`/opening/suggestions`）；课内学习分布于 `study` / `span` / `matrix` / `handouts` / `sprint` / `practice` / `teachback` / `exam` / `escalations`；笔记位于 `/opening/library` 二级视图。

## 7. 已知缺口

| 方面 | 现状 |
|---|---|
| 区域 | 单库、单对象存储区域、单模型目录部署；已具备资料处理区域策略守卫（`0115`），尚无多区域物理分库 |
| 国际化 | 无完整多语言框架；默认中文界面文案，重定向安全校验绑定无前缀 `/opening/*` |
| 移动 | 壳层响应式与扫码手机暗箱直传手写草稿可用；无 PWA manifest / Service Worker，无网页录音，部分复杂分栏小屏仍受限 |
| 未成年人 | 无年龄/监护人字段（产品定位锁定 18+ 高校期末与考研人群） |
| 配额与收银 | 按工作区预算 + 自然月 `1,150` 分三桶防火墙 + `ASP1.` 签名冲刺卡零迁移核销；不建独立订单表或自动续费系统 |
| 遥测 | 有学习体验事件、反馈表与公开体验批次统计；尚无完整外部渠道转化归因看板 |
| 迁移 | 无 expand/contract/backfill 或反向回滚框架；含新 SQL 迁移的发版须经 Owner 审批与预迁移备份围栏 |
| 冻结/无入口能力 | IELTS 工作台、离线闪卡桥接、KST 诊断定级、Split CQR 考试预测、元认知信念画像等 B 层能力保持冻结，未开放主导航入口 |
