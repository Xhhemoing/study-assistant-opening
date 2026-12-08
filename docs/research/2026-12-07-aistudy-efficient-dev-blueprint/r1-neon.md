<!--
- Model: 4 Neon
-->

---

AIstudy 当前的研发困境本质是**“重型大厂官僚流程 + 零发布测试通胀 + 单机串行锁”叠加在单人 + 多 AI Agent 团队身上**：代码库拥有 34.6 万行源码、40.1 万行测试和 22 路 CI Job，但线上却停在 `7ff0ee5a`（迁移 `0107`），积压了 `150+` 个已合入 PR 与 10 个未发布迁移（`0108–0117`）。以下基于全仓实盘遥测与配置切片，给出可直接落地的工程效能重构方案。

## 1. AIstudy 研发效率七大真瓶颈解剖（按拖拽成本排序）

按**每日研发吞吐拖拽成本（时间损耗 × 认知摩擦 × 返工率）**从高到低排序，AIstudy 的七大真瓶颈如下：

| 排序 | 瓶颈 | 实盘证据 | 对每日研发吞吐的具体拖拽 | 根治优先级 |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **规则分裂与 42KB 流程官僚税** | `docs/operations/agent-workflow.md`（42KB）与 `AGENTS.md` 仍要求 `Claude Opus 5.5 high`（H 前审 + L 后补审积压）、`gpt-6.1-terra xhigh`、`integration/opening` 攒 ≥3 L/6h 批量提升、PM 禁写代码、伪 5~8 车道与过期截止日（`2026-11-10`）；全面冲突于宿主真源 `CORE.md`（限 ≤60 行 `AGENTS.md`、总并发 ≤3、2 轮盲审熔断、`gpt-6.2-sol`/`gemini-4-carbon`/`neon` + 免费 `gemini-app` MCP） | 每次派单先读数万字过时规则，Context 窗口与 Token 被流程仪式吃掉 20%+；L 补审积压与 `integration/opening` 二次提升让简单改动延迟 6~24h 才能进主线；主控不敢直修 3 行小错，派子 Agent 触发 25 分钟超时与 `auth_context_drift` | **P0（Day 1 立刻废除）** |
| **2** | **150+ PR 只合不发与 10 迁移发布淤堵** | 线上停在 `7ff0ee5a`（`0107`），主干 `feat/opening-release` 已到 `adac01ea4`（`#584`，`0117`）；`STATUS.md` 滞后至 11-25（`0113`），`ARCHITECTURE.md` 滞后至 11-28；浏览器 E2E 为 `0` 文件且全标“待用户浏览器验收” | 研发完全丧失真实线上反馈闭环；每次新功能都在未验证的 10 个迁移栈上叠加，导致 `#572`（+10,716 行）这类巨无霸风险雪球越滚越大，且随时面临 `0113→0116` 外键/数据迁移雷区 | **P0（Day 1–5 冻结发版）** |
| **3** | **40.1 万行测试通胀（1.16:1）与无路径过滤的 22-Job / 8-Shard CI** | 测试 1,850 文件 40.1 万行 vs 源码 2,171 文件 34.6 万行（Unit 1,441 文件 + Integration/Handler 82 文件）；`.github/workflows/ci.yml` 的 `quality` 挂 22 个上游 Job；`changes` 仅输出二元 `docs_only`；**8 个 Node `integration-shard-1..8` 每个都重复执行 `setup-parser-python` + `install-parser` + `prepare-parser-models`（Docling/HF 模型）+ PG/Redis/MinIO 三容器冷启** | 改 1 行 CSS 或 1 个 `scripts/notion-meeting-pipeline` 脚本都会触发全部 22 个 Job 与 8 次 Python Docling 环境冷启；大量冻结 B 层（`epistemic`、`stage0-simulator` 等）和源码文本冻结单测消耗 >50% CI 算力却 0 真人验收价值 | **P0（Day 2–3 瘦身）** |
| **4** | **本地 `run-heavy.mjs` 单机全局锁 + 串行 `tsc` + 单核 Vitest** | `package.json` 把 `lint`、`typecheck`、`test`、`test:integration`、`test:handler`、`build` 全部包进 `scripts/run-heavy.mjs`（全机单槽锁，默认等待 120s + `1024 MB` 空闲内存，撞锁直接 **exit 75**）；`scripts/typecheck.mjs` 默认 `--jobs 1` 全量串行跑所有 workspace 且 `tsconfig.base.json` 未开 `incremental`；`vitest.config.ts` 本地写死 `maxWorkers: 1` | 单人开 2 棵 worktree 并行干活必然撞 `exit 75` 锁死；改 1 个 TS 文件跑 `npm run typecheck` 都要全仓无缓存串行重编，本地验证从 `<10s` 拖成分钟级，彻底违背 `CORE.md` 极速内环铁律 | **P0（Day 2 硬改造）** |
| **5** | **478 本地分支 / 20 棵 Worktree（18 脏）与三线 UI 分叉熵增** | 本地 478 分支、远端 168 分支、20 棵 worktree（18 棵脏）；主干外滞留 Vellum（50 文件）、Continuum（15 文件）与 `E:/Project/study-assistant`（滞后 282 提交）冲突改写 `/opening/studio` 与 `tailwind.css` | `git status` / `git grep` / IDE 索引变慢；AI 子 Agent 极易找错基准分支、误读旧 worktree 代码或反复在脏树上触发冲突与权限拦截；磁盘与 `node_modules` 副本吃光内存，进一步诱发 `run-heavy.mjs` 低于 1024MB 报错 exit 75 | **P1（Day 1 快照清理）** |
| **6** | **巨型 PR 失控与 `apps/web`（1,846 文件 / 38 页）8 包全量转译耦合** | 最近 13 个代码 PR 中 8 个突破 `agent-workflow.md` 1,500 行体量闸，`#572` 达 **128 文件 +10,716/-789 行**、`#584` 达 36 文件 +4,485 行、`#582` 达 +4,142 行；`apps/web/next.config.mjs` 的 `transpilePackages` 强绑 8 个 workspace 源码包（含仅 1 个 `src_ts` 的 `packages/senseweave` 75 文件），且非 release 环境下 `next build` 重复跑全量 `tsc` 与 `eslint` | 巨型 PR 导致 AI 盲审上下文过载、漏报真实 Bug、合并冲突面指数级扩大；每次 `next build` 与开发热重载被迫跨 8 个包源码级重编译，拖垮前端迭代速度 | **P1（Day 3–4 拆耦）** |
| **7** | **106 个 `scripts/**` + 6 个 `spikes/*` + 535 篇 `docs/**` 认知与构建噪音** | `package.json` 的 `workspaces` 包含 `"spikes/*"`，`vitest.config.ts` 挂入 `"spikes/*/vitest.config.ts"`；`scripts/` 塞入 27 个与主站无关的 `notion-meeting-pipeline` 文件、5 个冻结的 `community-edition` 文件；`docs/` 堆积 535 篇相互矛盾的文档（如 `PRD.md` §2 含中学生 vs `#558` 18+ 门禁） | 每次 `npm ci`、`typecheck.mjs` 和全量 `vitest` 都要扫描 6 个实验 `spikes/*`；AI 检索文档时高频读到过期规范导致实现南辕北辙（例如继续为中学生或 Open-Core 写防御代码） | **P1（Day 4–5 归档）** |

---

## 2. 单人 + 多 AI Agent 终极高效开发流重构（人机协同 OS）

### 2.1 现有流程文件逐项审查（保留 / 裁剪 / 废除）

| 文件与条款 | 处置结论 | 实盘依据与重构理由 |
| :--- | :--- | :--- |
| `AGENTS.md`：架构分层（`eslint.config.mjs` 边界）、防御边界、禁止冻结源码单测、浏览器验收归用户、公开仓库脱敏红线 | **保留 / 强化** | 这些是真正高价值的仓库级约束，直接防止架构腐化与隐私泄露 |
| `aistudy-git-workflow/SKILL.md`：禁止 `reset --hard`/`force-push`、保留用户改动、Conventional Commit、正式 remote `study-assistant-opening` | **保留 / 强化** | 防止多 Agent 踩踏本地脏文件与误推旧仓库的核心安全网 |
| `aistudy-autopilot/SKILL.md`：推送前 15 秒定向本地预检、推送即并发盲审、0 P0/P1 收敛、禁止 `freshContext=true`、小修主线程直修、连败 2 次/25 分钟硬熔断 | **保留 / 裁剪** | 实战踩坑沉淀的高 ROI 机制；需删去对 `agent-workflow.md` 旧 L/H/Opus 流程的耦合引用，收口为 1 页执行卡 |
| `AGENTS.md`：全长超 100 行且混入大量流程/并发/模型审批条款 | **裁剪 / 瘦身** | 严格按 `CORE.md` 压至 **≤60 行**：只留项目结构、4 条架构/安全红线、本地极速命令，删光所有模型名与流程重复条款 |
| `docs/operations/agent-workflow.md`（42KB）中的 **L/H/U 分级 + `integration/opening` 双干线批量提升 + `Claude Opus 5.5 high` 后补审队列** | **废除 / 替换** | 彻底过时且与 `CORE.md` 冲突：单人项目维护双干线提升纯粹制造 6~24h 合并延迟；`Opus 5.5` 与 `gpt-6.1-terra` 已在 `CORE.md` 明确淘汰；`2026-11-10` 截止日早已过期 |
| `agent-workflow.md`：**主控 PM 禁写业务代码、8 车道容量 / 5 实现者 + 5 审查者并发、外部 `ready/active/done` Kanban + `STATUS`/`OVERVIEW`/附录 F 四处同步** | **废除 / 替换** | 典型“把单人团队当 20 人外包作坊管”的内耗；全面对齐 `CORE.md`：活跃实现者 `≤2`、活跃盲审 `≤1`、总并发 `≤3`；主控可直接执行微修与收口；状态只留单一 `docs/STATUS.md` |
| `agent-workflow.md`：缺少免费 `gemini-app` MCP（R1 双盲 + R2 交叉）外脑层 | **新增 / 强化** | 接入 `CORE.md` §2 无限额度 `Carbon + Neon`（High）双模型预研与大 PR 只读审计，零 API 成本替代昂贵的付费盲跑 |

### 2.2 《AIstudy 极简高效开发流 v3》

#### 角色与模型最佳分工矩阵（严格对齐 `CORE.md`）

| 角色 / 通道 | 模型与配置 | 唯一职责 | 硬约束 |
| :--- | :--- | :--- | :--- |
| **Owner（单人）** | 人类 | P1/P3 方向与红线拍板、浏览器真机体验验收、含 SQL 迁移的线上发布审批、L2 裁决单拍板 | 严禁当 AI 之间的传话筒；只看 ≤12 行裁决单与可点体验入口 |
| **T3 主控（Main）** | 当前主力会话（`high` 思考） | 读 `PROJECT_CHARTER`/`DECISIONS`、拆卡、**直修微修通道（≤5 文件）**、派发 `delegate_task`、执行唯一本地完整门禁、合并进 `feat/opening-release` | 严格服从 `CORE.md`：并发总子 Agent `≤3`（实现 `≤2` + 盲审 `≤1`）；连续 `8` 子 Agent 或 `10` 次自动唤醒强制停下汇报 |
| **后端 / 契约 / 迁移主力** | Codex `gpt-6.2-sol`（`high`） | `packages/domain`、`packages/database`、`packages/contracts`、`apps/worker` 事务/确定性验算实现；以及 Gemini 产出的异构盲审 | 同一报错连败 2 次或涉及高危并发/账本不变量时，临时升档 `gpt-6.2-astra`（`high/xhigh`），显式禁用过度防御，完事立即降回 `sol` |
| **前端 / 交互 / 跨包整合** | Gemini `gemini-4-carbon` / `gemini-4-neon`（`high`） | `apps/web`、`packages/ui` 页面瘦身、交互/多模态流式体验（`neon` 侧重 UI/长上下文，`carbon` 侧重复杂逻辑）；以及 Codex 产出的异构盲审 | 严禁使用 `Hydrogen`；修改 `apps/web` 时默认复用 `v3` 底座，严禁重写换肤 |
| **免费外脑（零 API 消耗）** | `gemini-app` MCP（`Carbon` + `Neon` High） | 架构选型、竞品/API 查证、大重构前方案审计、UI 截图毒舌走查、大 PR 只读安全审计 | 必须 **R1 双盲并发 → R2 交叉互审**，结果 `saveToFile` 落盘 `docs/research/` 并写 1 行入 `docs/RESEARCH_INDEX.md`；绝不传脏目录 |

#### 3 条改动快车道（彻底废除 `integration/opening` 与 L/H/Opus 积压）

```text
                        [ 新需求 / Bug / 重构任务 ]
                                     |
          +--------------------------+--------------------------+
          v                          v                          v
  [ Lane A: 微修直通 ]       [ Lane B: 常规单包功能 ]    [ Lane C: 高危契约与迁移 ]
  <=5 文件 & <=150 行        单一 app/pkg, 5-12 文件      改 schema/migration/auth/
  文档/文案/测试/局部修       净增删 <=800 行, 无迁移       跨包公开契约/账本/隐私/费用
          |                          |                          |
          v                          v                          v
  T3 主控直接在当前树改       派 1 个子 Agent (worktree)   1. 先用免费 gemini-app MCP
  (不派重型子 Agent)          后端->sol / 前端->neon/carb    Carbon+Neon R1/R2 定稿
          |                   (全仓最多并跑 2 条 Lane B)    2. 必要时 astra 锁不变量
          v                          |                     3. 单写者 sol/carbon 实现
  本地 <10s 定向检查                 v                          |
  (eslint + 改动包 tsc        推送前 15s 本地预检               v
   + 1-3 个单测)              + 立即开 Ready PR            本地 PG 真库一次性跑通迁移
          |                          |                     + 推送开 Ready PR
          v                          +----------+               |
  推送开 Ready PR                    |          |               +----------+
  (轻量 Path-Filter CI)              v          v               v          v
          |                   [ 精简 CI ]  [ 异构盲审 1 轮 ] [ 全量 CI ] [ 异构双盲审 ]
          |                   (并行运行)   sol<->carbon/neon (并行运行)  (0 P0/P1, 严格
          |                          |          |               |         <=2 轮熔断!)
          |                          +----+-----+               +----+-----+
          |                               v                          v
          |                    0 P0/P1 且 CI 绿?               0 P0/P1 且 CI 绿?
          |                    (第2轮未收敛->停机交人类!)       (第2轮未收敛->停机交人类!)
          |                               |                          |
          +-------------------------------+--------------------------+
                                          v
                           直接 Squash/Merge 进 feat/opening-release
                           (合入即自动删分支 + 回收干净 worktree)
                                          |
                                          v
                           每周二/周五固定发布窗口 (单次滞后 <=72h)
```

#### 三条快车道执行参数对照表

| 维度 | Lane A：微修直通 | Lane B：常规单包功能 | Lane C：高危契约与迁移 |
| :--- | :--- | :--- | :--- |
| **触发条件** | 文档、文案、注释、局部样式/断言/单点 Bug 修复；`≤5` 文件、`≤150` 行、无契约/迁移变更 | 单一 `apps/*` 或 `packages/*` 内的完整纵向功能/瘦身切片；`5–12` 文件、净增删 `≤800` 行 | 涉及 `packages/database/migrations/*`、`packages/contracts`、鉴权/隐私/预算账本、跨包公开接口、或单次 `>800` 行 |
| **执行主体与最佳并发** | **T3 主控直修**（0 子 Agent） | 派 **1 个**隔离 worktree 子 Agent（全仓最多并发 **2** 条文件零重叠的 Lane B） | **唯一写者串行**（并发 = **1**），先 `gemini-app` R1+R2 定调，必要时 `astra` 锁不变量 |
| **本地预检** | `<10s`（改动文件 eslint + 改动包增量 tsc + 1–3 个相关单测） | `<15s`（同左 + 受影响边界脚本如 `lint:boundary`） | 本地隔离 PG 真库跑通全量迁移 + 对应 `handler`/`integration` 单文件 |
| **审查门禁（严守 2 轮熔断）** | 免异构盲审（主控自查 `git diff` + 轻量 CI 通过即可） | **1 轮异构盲审**（与 CI 并行）：仅拦 P0/P1，丢弃 P2 与过度防御建议；第 2 轮未收敛立即停机交人类 | **异构盲审（`sol` ↔ `carbon`）**，仅拦 P0/P1，严守 2 轮熔断；合入前必附回滚/Forward-Only 演练日志 |
| **合入方式** | 直接 Squash Merge 进 `feat/opening-release`（废除 `integration/opening`） | CI 绿 + 0 P0/P1 后直接 Merge 进 `feat/opening-release` | CI 绿 + 0 P0/P1 后进 `feat/opening-release`；含迁移版本的**部署**仍由 Owner 审批 |

#### 一句话分工决策律（消灭人类当传话筒与 AI 空转）
1. **什么时候主控直接改**：改动 `≤5` 文件且目标清晰可逆（含盲审后只剩 1–3 处 P1 局部修复）→ **主控直接动手**，严禁为了改 3 行代码再派生 1 个重型子 Agent。
2. **什么时候派 1~2 个子 Agent**：需要独立写 5–12 个文件、或有两个**目录与契约完全零重叠**的并行切片（例如前端页面砍页 + 后端删企业连接器）→ 派 `delegate_task`（`isolation: "worktree"`），单卡只给 ≤15 行任务卡。
3. **什么时候必须先跑免费 `gemini-app` MCP（R1+R2）**：任何耗时 >60s 的架构权衡、外部库/API 核查、超过 10 个文件的重构拆卡、或前端截图走查 → 一律 `wait=false` + `saveToFile` 交给免费 `Carbon + Neon` 异步跑完再动代码。

---

## 3. 本地 `<10s` 极速内环与 CI 瘦身提速方案（工程硬改造）

### 3.1 为什么现在本地慢、易撞 `exit 75` 锁、且 CI 膨胀

1. **本地单机锁死循环（`scripts/run-heavy.mjs` + `package.json`）**：`package.json` 把 `lint`、`typecheck`、`test`、`build` 全包进 `run-heavy.mjs`，而该脚本在 Windows 使用全局目录锁（`heavy-lock.mjs`）且硬要求 `HERMES_HEAVY_MIN_FREE_MB=1024`。只要 1 个子 Agent 在跑 `typecheck` 或 `vitest`，另一个 worktree 或主控跑 `lint` 就会卡满 120s 后直接 **exit 75**。
2. **无增量缓存的全仓串行 `tsc`（`tsconfig.base.json` + `scripts/typecheck.mjs`）**：`tsconfig.base.json` 设了 `"noEmit": true` 且没开 `"incremental": true`；`scripts/typecheck.mjs` 默认 `--jobs 1` 串行扫描 `package.json` 里所有 `workspaces`（含 6 个 `spikes/*`），每次都从零解析 4,021 个 TS 文件。
3. **单核 Vitest + 6 个 `spikes/*` 拖油瓶（`vitest.config.ts`）**：`vitest.config.ts` 本地写死 `maxWorkers: process.env.CI === "true" ? 4 : 1`，且把 `"spikes/*/vitest.config.ts"` 挂进默认项目列表；同时 `apps/web/next.config.mjs` 的 `transpilePackages` 每次构建强行源码转译 8 个包（含 75 个文件但只有 1 个 `src_ts` 的 `packages/senseweave`），并在 `next build` 内部重复跑一遍 `eslint` 和 `tsc`。
4. **CI 无路径过滤 + 8 倍重复冷启 Python Docling（`.github/workflows/ci.yml`）**：`changes` Job 只输出二元 `docs_only`；只要改了 1 行非文档代码，22 个 Job 全部拉起；更离谱的是 `integration-shard-1` 到 `integration-shard-8` **每个 shard 都重复执行** `setup-parser-python`、`cache-parser-venv`、`install-parser`、`cache-parser-models`、`prepare-parser-models`（在 8 台 Ubuntu runner 上重复解压校验 HuggingFace/Docling 模型！），同时挂着 3 个 Docker 服务（PG16+pgvector、Redis、MinIO），单个 shard `timeout-minutes: 30`（注：附件 `dx-efficiency-dossier.md` §6 `gh run list` 为空，以下耗时基线结合配置结构与 40.1 万行测试体量做工程估算）。

### 3.2 新本地极速内环 × 三层 CI 漏斗（ASCII 架构图）

```text
[ 本地开发内环 (<10s, 零 run-heavy 锁) ]
  改代码 -> npm run check:fast (仅对 git diff 命中文件)
            |-- eslint <changed-files>                 (~1.5s)
            |-- tsc -b <affected-pkg> (incremental)    (~2.5s)
            +-- vitest run --project unit --changed    (~3-5s, maxWorkers:2)
                         |
                         v (git push 前)
[ 推送前本地预检 (<15s) ]
  git diff --check + 边界脚本 (boundary/copy/contracts 仅在命中对应目录时跑)
                         |
                         v (开 Ready PR)
[ CI 第一层：Path-Filter 极速门禁 (3-5 min) ]
  changes (细粒度输出: docs_only / web / worker / packages / parser / db / ci)
    |-- static-fast (eslint 增量 + tsc -b 缓存 + 契约/边界检查)
    |-- unit-active (2 shards, 仅跑 A 层活跃单测, 剥离 B 层冻结测试)
    |-- parser-tests (仅当 services/parser/** 变更时触发!)
    |-- integration-core (4 shards, 剥离 Python Docling, 仅当 db/worker/api 变更时触发)
    +-- web-build (设 NEXT_SKIP_CHECKS=1 跳过重复 lint/tsc, 仅当 web/packages 变更时触发)
                         |
                         v (每日 Nightly / 每周二五发布前)
[ CI 第二层：Nightly & Release 全量门禁 (15-20 min) ]
  全量 40.1 万行（含 B 层冻结集）+ Docling 集成 + browser-spikes + DeepSeek QA
```

### 3.3 精确到文件与配置字段的工程硬改造清单

| 目标文件 | 处置 | 具体配置/代码改法 |
| :--- | :--- | :--- |
| `tsconfig.base.json` | **强化** | 增加 `"incremental": true`、`"composite": true`（供各 `packages/*/tsconfig.json` 继承），移除根级 `"noEmit": true`（改为 `packages/*` 设 `"emitDeclarationOnly": true` + `"tsBuildInfoFile": "./.tsbuildinfo"`，应用层 `apps/web`/`apps/worker` 保持 `"noEmit": true` + `"incremental": true`）；把 `*.tsbuildinfo` 加入 `.gitignore` |
| `tsconfig.json` | **强化** | 补全 `references` 列表（加入 `packages/jingwei`，排除 `spikes/*`），支持根级 `tsc -b --incremental` 跨包增量构建与缓存复用 |
| `scripts/typecheck.mjs` | **裁剪 / 强化** | ① 新增 `--changed` 与 `--pkg <name>` 参数：解析 `git diff --name-only origin/feat/opening-release...HEAD` 只跑受影响包及其直接消费方；② 默认并发从 `TYPECHECK_JOBS ?? 1` 改为 `TYPECHECK_JOBS ?? 2`（轻量增量不再串行排队）；③ 仅全量运行（无 `--pkg`/`--changed`）时才获取 `run-heavy.mjs` 锁 |
| `package.json` | **裁剪 / 新增** | ① **废除** `workspaces` 中的 `"spikes/*"`（移至 `spikes/README.md` 独立维护）；② 新增 3 条**绕过 `run-heavy.mjs`** 的极速本地命令：<br>`"check:fast": "node scripts/fast-check.mjs"`（自动取 `git diff` 跑定向 eslint + 增量 tsc + `vitest --changed`）；<br>`"test:unit:fast": "vitest run --project unit"`；<br>`"typecheck:fast": "node scripts/typecheck.mjs --changed"`；<br>③ 保留 `test`/`build`/`verify:ci` 走 `run-heavy.mjs`（仅供收尾或全量验证） |
| `vitest.config.ts` | **裁剪 / 强化** | ① **移除** `"spikes/*/vitest.config.ts"`；② 将 `maxWorkers` 从 `process.env.CI === "true" ? 4 : 1` 改为 `process.env.CI === "true" ? 4 : 2`（仅 `unit`/`contract` 并发 2 核，`handler`/`integration` 保持 `fileParallelism: false`）；③ **新增 `unit-frozen` 项目**，把 B 层冻结引擎单测（`packages/domain/src/{epistemic,stage0-simulator,diagnostic-placement,exam-forecast}/**/*.test.ts`、`packages/ai/src/cartridge-compiler/**/*.test.ts`）从默认 `unit` 的 `exclude` 中摘出，PR 阶段不跑，移入 `nightly-qa.yml` |
| `scripts/run-heavy.mjs` | **裁剪** | ① 将 `HERMES_HEAVY_MIN_FREE_MB` 默认值从 `1024` 调至 `512`（与 `agent-workflow.md` 500 MiB 准入红线对齐，消除大缓存机器假阳性 exit 75）；② 按资源类型分锁（`--lock-scope=db` 仅锁 PG/Redis 测试，`--lock-scope=build` 锁 `next build`），不再让只读 `eslint`/`tsc` 与数据库测试抢同一把锁 |
| `apps/web/next.config.mjs` | **裁剪** | ① 把 `skipVerifiedChecks` 扩展为 `process.env.AISTUDY_RELEASE_VERIFIED_SHA === "1" \|\| process.env.CI === "true"`：CI 已有独立 `static-unit` 和 `static-tooling` 做 `eslint` + `typecheck`，`build` Job 严禁在 `next build` 内重复再跑一遍；② 待清理 `packages/senseweave` 后将其移出 `transpilePackages` |
| `.github/workflows/ci.yml` & `scripts/ci/checks.py` | **重构 / 瘦身** | ① **升级 `checks.py classify` 为多路 Path Filter**：输出 `docs_only`、`run_web`、`run_worker`、`run_parser`、`run_integration`、`run_browser`、`run_notion`；改动仅在 `apps/web/src/features/**`（非 API/DB）时跳过 `integration-parser` 与 `integration-shard-*`；<br>② **剥离 8 个集成 shard 中的 Python Docling 冷启**：仅在 `integration-parser` 和 1 个专属 `integration-docling` shard 安装 Python venv 与 HF 模型，其余 `integration-shard-1..4`（从 8 合并为 4）彻底删掉 `setup-parser-python` / `install-parser` / `prepare-parser-models` 5 个步骤；<br>③ **废除 Open-Core 门禁**：从 `static-tooling` 摘除 `export-community-edition.ts` AST 扫描；<br>④ **降级重型浏览器与 B 层测试**：`browser-spikes-2` 与 `unit-frozen` 迁入 `.github/workflows/nightly-qa.yml`，PR 门禁仅保留核心 `browser-spikes` 冒烟 |

### 3.4 40.1 万行测试止血与清理策略
1. **立刻止血（分层隔离，不盲删）**：用 Vitest `unit-frozen` 项目把 B 层冻结模块（`epistemic` 高阶簇、`stage0-simulator`、`gepa-optimizer`、`diagnostic-placement`、`exam-forecast`）与 `scripts/notion-meeting-pipeline` 测试从 PR 必跑集摘出，立减约 **25%–35%** PR 单测执行量。
2. **定向清理低价值“源码冻结测试”**：用 `git grep -n "readFileSync"` 扫描 `apps/*/src/**/*.test.*` 与 `packages/*/src/**/*.test.*`，凡是读取 `.ts`/`.tsx`/`.md` 源码做正则字符串匹配（冻结文案、组件名、导入顺序，且已被 `eslint.config.mjs` 规则覆盖）的测试文件，按 PR 顺手删除（严格落实 `AGENTS.md` 已有但未执行的禁令：“do not add tests that merely freeze source text, documentation wording, or implementation structure”）。
3. **测试增量红线**：未来所有新 PR 的**新增测试行数 / 新增源码行数上限 ≤ 0.6:1**（只测关键分支、不变量与失败路径，禁止写重复 mock 样板测试）。

### 3.5 改造前 vs 改造后量化提效目标

| 验证环节 | 改造前（实盘/估算基线） | 改造后目标 | 提速倍率 / 核心手段 |
| :--- | :--- | :--- | :--- |
| **本地单次修改验证（内环）** | 45–120s（且 2 棵树并发常撞 exit 75 失败） | **`< 8s`**（零锁冲突） | `check:fast` 绕过 `run-heavy` + `tsc -b` 增量 + `vitest --changed` 2 核 |
| **推送前本地预检** | 60–180s（手动拼命令或误跑全量 `npm test`） | **`< 15s`** | 单入口 `npm run check:fast` + 命中路径边界脚本 |
| **常规前端/单包 PR CI** | 18–30 min（22 Job 全跑 + 8× Docling 冷启） | **`4–6 min`** | Path-filter 跳过无关 shard + `next build` 跳过重复检查 + 摘除 `unit-frozen` |
| **含 DB/Worker 高危 PR CI** | 25–35 min（8× Docling + 4 unit + 2 browser） | **`8–12 min`** | 8 shard 压至 4 shard 且剥离冗余 Docling 环境 + 1 个专属 Docling shard |
| **全量发布门禁 / Nightly** | 30+ min（且缺乏真实链路验收） | **`15–20 min` + 真机 10 步冒烟** | 迁移到 `nightly-qa.yml` 与周二/周五发布窗口集中跑 |

---

## 4. 分支、Worktree、Scripts 与 Docs 减熵治理（仓库瘦身与卫生纪律）

### 4.1 零数据丢失“一刀切清理 + 归档”方案

| 资产类别 | 现状基线 | 绝不能碰（保护白名单） | 先快照/归档再删 | 直接清理 |
| :--- | :--- | :--- | :--- | :--- |
| **本地/远端分支** | 478 本地 / 168 远端 | `feat/opening-release`、`main`、`archive/*` | 相对 `feat/opening-release` 有独有提交的分支（含 Vellum、Continuum、旧 UI 分叉）：先打轻量 tag `archive/2026-12/<branch>` 并推远端 | 已被 `feat/opening-release` 完全包含（`git branch --merged`）的 400+ 历史分支，一键批删 |
| **本地 Worktree** | 20 棵（18 棵脏） | 主干 `feat/opening-release` 所在主目录 + 当前正在开发的 ≤2 棵活跃树 | 18 棵脏树逐棵导出 `git status` + `git diff` + 未跟踪文件打包到仓库外 `E:\Archives\aistudy-wt-2026-12\<name>.patch/.zip`（或推 `archive/wt-*` 快照分支，确认远端存在后再删） | 快照核验完成后的 17+ 棵历史 worktree 执行 `git worktree remove --force` + `git worktree prune` |
| **`scripts/**`** | 106 个文件 | **保留/强化（~35 文件）**：`run-heavy.*`/`heavy-lock.mjs`、`typecheck.mjs`、`verify-ci.mjs`、`db-migrate.ts`、`migration-preflight-0108-0117.*`、`opening-{backup,restore,create-owner,readiness*,local-check*,test-db}.*`、`check-{api-contracts,learner-copy,new-fixed-colors,server-boundary}.mjs`、`ci/*`、`qa/{deepseek-*,m6-*,model-cost-audit,shadow-model-eval,weekly-telemetry-digest}.*`、`d7*.ts` | **归档/移出（~32 文件）**：`scripts/notion-meeting-pipeline/**`（27 文件，纯个人会议工具与 AIstudy 主站零耦合，迁出为独立仓库或 `archive/scripts/`）、`scripts/community-edition/**` + `export-community-edition.ts`（6 文件，Open-Core 冻结） | **裁剪/合并（~20 文件）**：`scripts/local-dev-{flow,watch,worker}.mjs`（随旧多车道看板废除）、`scripts/check-senseweave-vendor.mjs`（随 `senseweave` 清理）、过时一次性修复/采样脚本迁入 `scripts/archive/` |
| **`docs/**`** | 535 篇文档 | **全仓仅留 4 份活文档**（3 份核心 + 1 份 `CORE.md` 索引）：<br>1. `docs/PROJECT_CHARTER.md`（产品真源：锁死考研高数+408、18+ 合规、4 行灵魂契约，替代冲突的 `PRD.md`）；<br>2. `docs/STATUS.md`（当前线上版本、迁移水位、最近 2 周发版与待验收项，上限 120 行）；<br>3. `docs/DECISIONS.md`（合并已拍板长期规则 + 已否决方向，如否决 9 类人群/Open-Core/B 层解冻）；<br>4. `docs/RESEARCH_INDEX.md`（1 行/篇登记 `docs/research/*.md`） | 其余 **~530 篇** 历史计划、Wave 文档、旧 `ARCHITECTURE.md`、`agent-workflow.md`（原 42KB）整体 `git mv` 至 `docs/archive/2026-12/`（设只读，`.gitignore` 或检索脚本默认排除） | 删掉重复草稿与过期空占位文档；**彻底停止维护 `docs/roadmap/OVERVIEW.md` 附录 F 等多头账本** |

#### 安全零丢失清理 PowerShell（`pwsh`）实操脚本

```powershell
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# 1. 导出 20 棵 worktree 的脏状态快照到仓库外（绝不丢任何未提交手稿）
$BackupRoot = "E:\Archives\aistudy-wt-2026-12"
New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
$wtLines = git worktree list --porcelain
if ($LASTEXITCODE -ne 0) { throw "git worktree list failed" }
$wtPaths = $wtLines | Where-Object { $_ -like "worktree *" } | ForEach-Object { $_.Substring(9) }

foreach ($wt in $wtPaths) {
  $name = Split-Path $wt -Leaf
  $dirty = git -C $wt status --porcelain
  if ($dirty) {
    $outDir = Join-Path $BackupRoot $name
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    git -C $wt status --short --branch | Set-Content -Encoding utf8 (Join-Path $outDir "status.txt")
    git -C $wt diff HEAD | Set-Content -Encoding utf8 (Join-Path $outDir "diff.patch")
    git -C $wt ls-files --others --exclude-standard | Set-Content -Encoding utf8 (Join-Path $outDir "untracked.txt")
    Write-Host "[SNAPSHOT] $name -> $outDir"
  }
}

# 2. 批量清理已 100% 合入 feat/opening-release 的本地分支（Dry-Run 确认后把 Write-Host 改为 git branch -d）
$merged = git branch --merged feat/opening-release | ForEach-Object { $_.Trim() } |
  Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' }
Write-Host "可安全删除的已合入本地分支数: $($merged.Count)"
# 确认无误后执行: $merged | ForEach-Object { git branch -d $_ }

# 3. 清理已删除远端跟踪引用并压缩本地仓库对象
git fetch study-assistant-opening --prune
git gc --auto
```

### 4.2 防止 2 周后熵增复发的 4 条日常卫生铁律

1. **单主干 + 短命分支 `≤48h` 合入即删**：唯一主干 `feat/opening-release`，在 GitHub 仓库 Settings 开启 **`Automatically delete head branches`**；本地合并后立刻执行 `git fetch study-assistant-opening --prune`，任何超过 48h 未合入的分支必须在当日拆小或归档。
2. **Worktree 硬上限 `≤3` 棵**：1 棵主干常驻树 + 最多 2 棵 T3 平台自动创建的 `isolation: "worktree"` 子树；PR 合入后由主控在同一回合静默执行 `git worktree remove`（遵循 `CORE.md` L0 静默回收规则），严禁手建永久性分叉树。
3. **Scripts 统一入口与“只增不减”禁令**：所有开发者常用命令收口至 `package.json` 的 6 个主命名空间（`dev`、`check:fast`、`test:*`、`db:*`、`qa:*`、`ops:*`）；任何一次性排查/迁移脚本跑完即删或放入 `scripts/archive/`，严禁继续往 `scripts/` 根目录平铺散文件。
4. **Docs 3+1 活文档硬上限**：`docs/` 根目录下禁止新增任何第 5 份长期状态/计划文档；AI 调研全部落盘 `docs/research/YYYY-MM-DD-<slug>.md` 并登记 `docs/RESEARCH_INDEX.md`；每周五发版后花 3 分钟跑一次 `python ~/.agents/scripts/t3-hygiene.py` + `git branch | Measure-Object` 审计（本地分支 `>10` 或 worktree `>3` 当场清理）。

---

## 5. 后续开发最佳实践与迭代节拍（越改越轻，而不是越改越烂）

结合前序全景诊断锁定的 P0/P1/P2 目标（`0108–0117` 三批次 Forward-Only 上线、38→≤8 页瘦身、`tutor-graph` 真接线、死锁 `考研高数 + 408` 单一楔子、冻结 B 层与 Open-Core），建立如下研发节拍与防线。

### 5.1 标准 5 天周迭代发版节拍（Mon–Fri）

| 工作日 | 唯一核心目标 | 研发与发布动作 | 硬退出标准 |
| :--- | :--- | :--- | :--- |
| **Mon（定调 + 拆卡）** | 锁定本周 3–5 张纵向切片卡 | 读 `PROJECT_CHARTER` + `DECISIONS` + 上周真实用户反馈；复杂设计用免费 `gemini-app`（Carbon+Neon R1/R2）跑完定稿；拆分 `≤800` 行任务卡（严禁跨周巨无霸卡） | 本周所有任务卡契约明确、零文件重叠 |
| **Tue（高频开发 + 窗口 1 发布）** | 交付前半周核心改动并上线 | 并跑 ≤2 条 Lane B 开发 + 推送即并行盲审；**下午 17:00 执行周内第 1 次发布**（只发 `feat/opening-release` 已绿版本，单次迁移 `≤2`） | 线上与主干落差归零；Owner 10 分钟真机冒烟 |
| **Wed（深水攻坚 / 减法日）** | 处理 Lane C 关键改动或删代码 | 串行推进高危契约/核心算法（如 `tutor-graph` 持久化 3 级提示、手写盲转录优化）+ 顺手执行 1 项“高 ROI 减法”（砍旧页/删死测试） | 净代码行数负增长或核心链路指标提升 |
| **Thu（收口 + 真实体验验收）** | 全部本周功能进主干 | 18:00 后停止合入新功能（Feature Freeze）；集中修完 P0/P1 缺陷；Owner 跑真机核心链路（`/try` → 拍题/解析 → 确定性验算 → 复习入池） | 所有本周 PR 合并完毕，真实体验问题清单确认 |
| **Fri（窗口 2 发布 + 减熵复盘）** | 稳定发版 + 仓库卫生清理 | **上午 11:00 执行周内第 2 次发布**；跑 `t3-hygiene.py` 清理分支/worktree；更新 `docs/STATUS.md`（≤10 行增量）与 `docs/DECISIONS.md`；严禁周五下午合入高危迁移 | 主干滞后线上 `= 0h`；本地分支 `≤5`、worktree `≤2` |

> **防淤堵熔断铁律**：只要 `feat/opening-release` 滞后生产 `>72 小时` 或未发布 PR 积压 `>15 个`，自动触发全仓新功能冻结，必须先完成发版清淤再开新卡。

### 5.2 单张高吞吐任务卡模板（≤15 行，确保子 Agent 一次过）

```markdown
# 卡号与标题：<例如 P0-03 拆解 tutor-graph 内存预算假接线，改为持久化 3 级提示>
- 车道与模型：Lane B | `gpt-6.2-sol` (high) | 隔离 worktree
- 目标用户结果：<1 句话：跨轮刷新页面后，同一题的提示等级仍从 DB 准确续接，废除 72h 硬锁>
- 唯一可写路径：`packages/ai/src/tutor-graph/runtime-bridge.ts`, `apps/web/src/features/opening/teaching/...`
- 禁止触碰：任何 `migrations/*`、B 层 `epistemic/*`、其他页面路由
- 契约与不变量：沿用现有表字段不新增迁移；`E0/E1` 受助态严格走 `noEvidence` 短路不污染权威稳定性 S
- 反例与边界：连续请求 4 次提示后停在 L3 且不报错；无历史记录时默认从 L0 起步
- 局部验证（<15s）：`npm run check:fast` + `npx vitest run --project unit packages/ai/src/tutor-graph/runtime-bridge.test.ts`
- 体量与测试红线：改动 ≤8 文件、净增删 ≤500 行；新增测试 ≤0.6× 源码行数，禁止源码正则冻结测试
- 交付物：1 个 Ready PR 到 `feat/opening-release`（正文附实跑命令、退出码与未验项）
```

### 5.3 必须顺手做的高 ROI 重构 Top 5 vs 严禁现在碰的低 ROI 陷阱 Top 5

| 必须顺手做的高 ROI 重构 Top 5（越改越轻） | 严禁现在碰的低 ROI 陷阱 Top 5（立刻冻结） |
| :--- | :--- |
| **1. 可见页 38 → ≤8 页物理收敛**：其余 30 页（`map`/`matrix`/`span`/`escalations`/`teachback` 等）先 301 重定向并从导航与布局水合中摘除，立减前端心智与回归面 | **1. 任何 UI 换肤与三线分叉合并**：严禁合并 Vellum（50 文件）/ Continuum（15 文件）或重写 `tailwind.css`；在获得 30 名真活考生反馈前，主干 `v3` 为唯一视觉基座 |
| **2. `tutor-graph` 真接线替换 `runtime-bridge.ts` 假实现**：废除每次新建即弃的 `createMinEntropyBudget` 与 72h 冷却硬锁，改为轻量化持久化 3 级提示阶梯 | **2. B 层高阶认知模型任何新代码或调参**：严禁碰 `epistemic/{fsrs-bistable-shadow,calibration,bellman-scheduler,prerequisite-dag-*}`、`stage0-simulator`、`gepa-optimizer`、`exam-forecast`（满 3,000 条真实跨日样本前全部冻结） |
| **3. 结构化 Tool Calling 替换 `super-agent-router.ts` 正则切句**：用 Zod Schema + 原生 Tool Calling 替代脆弱正则，顺手删掉冗余意图解析样板代码 | **3. Open-Core 社区版抽取管线（`scripts/community-edition/*`）**：战略已切闭源垂直 SaaS + 免费 Anki/Markdown 导出，严禁花 1 分钟维护 AST 社区版边界扫描 |
| **4. 物理摘除企业连接器与 `packages/senseweave` 黑盒**：从 Worker 注册表删掉 `dingtalk-*`/`imap-*`/`feishu-reminder.ts`，并将 `senseweave`（75 文件 1 `src_ts`）移出 `next.config.mjs` `transpilePackages` | **4. 跨 10 个迁移的“老镜像 3 分钟回滚基建”**：零外部付费用户阶段为 `7ff0ee5a` 造复杂向下兼容回滚体系纯属过度防御；只做脱敏快照 + 逻辑备份 + Forward-Only 三批上线 |
| **5. `apps/web` 与 5 套平行复习 API 收口为单一 `/opening/review` 入口**：删掉重复数据抓取与平行状态机，减少 `apps/web` 1,846 文件的长期维护税 | **5. 扩充泛人群/雅思新功能或新增 `0118+` SQL 迁移**：在 `0108–0117` 全部安全上线且高数+408 跑通 30% D14 留存前，严禁写任何 `0118+` 迁移或拓展新人群 |

### 5.4 针对 AI 常见工程通病的 5 条硬防线（可直接写入新版 ≤60 行 `AGENTS.md`）

1. **反测试通胀防线**：单 PR 新增测试行数严禁超过新增源码行数的 `0.6` 倍；严禁新增 `readFileSync` 冻结源码/文案结构测试或重复 mock 样板测试；改行为只补最接近的 1–3 个关键分支与失败路径测试。
2. **反过度防御防线**：仅在真正信任边界（HTTP 入参、环境变量、外部模型输出、数据库非结构化 JSON、导入文件）做校验；严禁为内部已类型化调用叠加重复校验、无故障依据的重试兜底、或新增 `hash`/`baseline`/`contract freeze` 门禁。
3. **反巨型 PR 与重复造轮子防线**：常规功能 PR 硬上限 **≤12 文件 / 净增删 ≤800 行**（超限必拆卡）；动工前先用 `git grep` 查现有 `packages/*` 能力，优先复用并删旧代码，不允许在 `apps/web/src/features/opening/` 下新建平行入口或第 6 套复习 API。
4. **反只合不发防线**：主干 `feat/opening-release` 滞后线上 `>72h` 或积压 `>15` 个 PR 时自动触发全仓 Feature Freeze，所有新开发让路给发布清淤与真机冒烟。
5. **反规则回潮防线**：本文件（`AGENTS.md`）永久锁定 **≤60 行**，只写项目架构边界、安全红线与本地验证命令；模型路由、并发上限（≤3）、2 轮盲审熔断与 `gemini-app` R1/R2 规则一律归宿主 `CORE.md` 独占，严禁在仓库内另起长篇流程文档。

---

## 6. 立即执行的 7 天效率改造蓝图（Day 1 – Day 7）

| Day | 改造事项 | 精确触达路径 / 执行命令 | 预计耗时 | 避坑红线 | 可验证提效指标 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Day 1** | **规则统一瘦身 + 478 分支 & 20 棵 Worktree 零丢失快照清理** | 重写根 `AGENTS.md`（≤60 行）；`git mv docs/operations/agent-workflow.md docs/archive/2026-12/`；精简 `.agents/skills/aistudy-autopilot/SKILL.md`；执行第 4.1 节 `pwsh` 快照与分支清理脚本；GitHub 开启自动删分支 | 2.5h | 清理前必须核验 `E:\Archives\aistudy-wt-2026-12` 补丁非空；绝不触碰 `feat/opening-release` 与 `archive/*` | `AGENTS.md` `≤60` 行；本地分支 `478 → ≤10`；活跃 worktree `20 → ≤3`；彻底废除 `integration/opening` 与 Opus 积压队列 |
| **Day 2** | **本地 `<10s` 极速内环硬改造** | 改造 `tsconfig.base.json`（开 `incremental`/`composite`）、`tsconfig.json`、`scripts/typecheck.mjs`（加 `--changed`/`--pkg`，默认 `--jobs 2`）、`vitest.config.ts`（本地 `maxWorkers: 2`、摘除 `spikes/*`、拆出 `unit-frozen`）、`scripts/run-heavy.mjs`（内存阈值 `512MB` + 分锁）、`package.json`（移出 `spikes/*`，新增 `check:fast`） | 3.0h | 仅本地增量检查绕过 `run-heavy.mjs`，PG/Redis 集成测试仍必须保留 `--lock-scope=db` 串行保护 | 本地单次改代码 `npm run check:fast` 耗时 **`< 10s`**；2 棵 worktree 并行零 `exit 75` 锁冲突 |
| **Day 3** | **CI 瘦身与 Path-Filter 分层改造** | 升级 `scripts/ci/checks.py`（输出细粒度路径标签）；重构 `.github/workflows/ci.yml`（8 shard 压至 4 shard 并**剥离 8× Python Docling 冷启**，仅留 `integration-parser` + 1 专属 Docling shard；摘除 Open-Core AST 门禁；`build` 跳过重复 lint/tsc）；把 `unit-frozen` 与 `browser-spikes-2` 移入 `.github/workflows/nightly-qa.yml` | 3.5h | 不删除任何 A 层核心断言与安全门禁；保留 `ubuntu-24.04` 固定镜像（防 PG16/Playwright 兼容雷） | 常规前端/单包 PR CI 降至 **`4–6 min`**；高危 DB/Worker PR CI 降至 **`8–12 min`** |
| **Day 4** | **`0108–0117` 线上三批发布预演与 Batch 1–2 上线** | 在脱敏 Staging 跑 `node scripts/migration-preflight-0108-0117.mjs` 核查 `0115` 隐私排除表命中数与 `btree_gist` 权限；严格按连续编号 Forward-Only 发布 Batch 1（`0108–0112`）与 Batch 2（`0113–0114`） | 3.0h | 严禁跳号（`0116` 外键硬依赖 `0113`）；严禁临时篡改已合入 SQL；发布前必做逻辑备份 | 生产库平稳推进至 `0114`，零 P0 事故，解除 150+ PR 积压的前半段死锁 |
| **Day 5** | **Batch 3（`0115–0117`）上线追平主干 + Docs/Scripts 物理归档** | 低峰排空 `opening_jobs` + 逻辑备份 4 表后上线 `0115–0117`；`git mv` 将 530 篇旧文档迁入 `docs/archive/2026-12/`，建齐 `PROJECT_CHARTER.md`/`STATUS.md`/`DECISIONS.md`/`RESEARCH_INDEX.md`；将 `scripts/notion-meeting-pipeline/**`（27 文件）与 `scripts/community-edition/**`（6 文件）移出主站 | 3.0h | `0115` 上线前必须人工复核 `opening_privacy_exclusions` 影响行数；真机跑通 10 次核心链路冒烟 | 生产库追平主干 `0117`（滞后 `= 0h`）；`docs/` 活文档 `535 → 4`；`scripts/` 减负 `>30%` |
| **Day 6** | **前端表面积 38→≤8 页瘦身 + 摘除企业连接器与 `senseweave`** | `apps/web/src/app/**` 将 30 个非核心页配置 301 重定向并精简壳层导航；从 `apps/worker` 注册表摘除 `dingtalk-*`/`imap-*`/`feishu-reminder.ts`；解耦 `apps/web/next.config.mjs` 中的 `senseweave` | 3.5h | 保留 `/try`、`/login`、`/opening/{today,agent,courses/[id]/study,review,library/[id],settings}` 8 页零回归；严禁顺手改视觉皮肤 | 活跃维护前端页数 `38 → ≤8`；`/try` 首题交互实测中位耗时 `≤90s` |
| **Day 7** | **`tutor-graph` 真接线 + 首批源码冻结单测清理 + 周复盘** | 重构 `packages/ai/src/tutor-graph/runtime-bridge.ts`（持久化 3 级提示，拆掉 72h 锁与内存 `WeakMap`）；清理一批纯 `readFileSync` 冻结源码测试；按新流程 v3 跑通 1 个完整 Lane B PR 并运行 `t3-hygiene.py` | 3.0h | 严禁新增 `0118+` SQL 迁移（复用现有字段）；严禁放宽 `noEvidence` 双账本零污染铁律 | `tutor-graph` 跨轮真持久化上线；验证新开发流 v3 端到端闭环（派单→`<10s` 内环→`<6min` CI + 1 轮盲审→直合主干） |

---

### 需要 Owner 立即拍板的 3 个核心取舍开关

1. **开关一：彻底废除 `integration/opening` 双干线与“Opus 后补审队列”，全面切换为单主干 `feat/opening-release` + 3 条快车道（对齐 `CORE.md`）**
   - **推荐默认值：开启（立即废除双干线与旧 Opus 队列）**。
   - **反面代价**：若保留旧双干线与 Opus 补审队列，单人研发每天仍要为 L 批次提升支付 6~24 小时的合并等待税与重复 CI 算力，且持续与 `CORE.md` 冲突。
2. **开关二：CI 拆分 `unit-frozen`（隔离 B 层冻结测试）与剥离 8 个集成 shard 中的冗余 Python Docling 冷启**
   - **推荐默认值：开启（PR 仅跑 A 层活跃单测 + 4 路纯 Node 集成 shard + 1 路专属 Docling shard，B 层与重型浏览器 E2E 移入 Nightly）**。
   - **反面代价**：若坚持每个小 PR 都跑满 40.1 万行全量测试 + 8× Docling 冷启，PR 反馈永远卡在 20–30 分钟，直接杀死“周发 ≥2 次、小步快跑”的迭代节拍；开启后的唯一风险是 B 层代码若被误改要等到当晚 Nightly 才报警（而 B 层已物理冻结，风险接近于零）。
3. **开关三：`scripts/notion-meeting-pipeline/**`（27 文件）与 `spikes/*`（6 个实验 workspace）的物理移出方式**
   - **推荐默认值：从 `package.json` `workspaces` 与 `vitest.config.ts` 立即移出 `spikes/*`，并将 `notion-meeting-pipeline` 迁入独立个人仓库（或仓库根 `archive/` 且排除于 ESLint/Vitest/Typecheck）**。
   - **反面代价**：若继续留在根 `workspaces` 中，每次 `npm ci`、全量 `typecheck` 和跨仓搜索都要长期为 6 个实验目录和 27 个个人会议脚本支付构建与上下文噪音税。
