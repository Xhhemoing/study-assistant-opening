<!--
- Model: 4 Carbon
-->

---

## 1. AIstudy 研发效率七大真瓶颈解剖（按拖拽成本排序）

AIstudy 当前并非“写代码慢”——过去 7 天主干合入了 **48 笔提交**，仅 PR `#572`（128 文件 / `+10,716` 行）与 `#584`（36 文件 / `+4,485` 行）就灌入逾 1.5 万行代码。真正令研发陷入**“高吞吐假象、零有效交付、人机俱疲”**的，是下方自我强化的负向死循环：

```text
[535 篇分裂 Docs + 无真机验收]
       │ 诱导 AI 盲写 B/C 层废特性（如 #582 雅思 +4142 行、epistemic 空转簇）
       ▼
[单 PR 膨胀至 3000~10000+ 行] ──► [42KB agent-workflow.md 双干线 + L/H/Opus 补审排队]
       │                                      │
       ▼                                      ▼
[40.1 万行测试 (1.16:1)]          [20 棵 Worktree (18 脏) 抢 run-heavy.mjs 单槽锁 -> exit 75]
       │                                      │
       └──────────────┬───────────────────────┘
                      ▼
     [22-Job / 8-Shard CI 每次重拉 PG+Redis+MinIO+Python 模型]
                      │
                      ▼
     [线上停在 7ff0ee5a (0107)，积压 150+ PR 与 0108-0117 迁移不敢发]
                      │
                      └──────► 零外部真实考生反馈，继续在真空中堆砌代码与单测
```

### 七大真瓶颈量化解剖与拖拽对照表

| 瓶颈排序 | 实盘证据锚点 | 对每日研发吞吐的具体拖拽 | 根治优先级 |
| :--- | :--- | :--- | :--- |
| **B1. 只合不发的发布堰塞湖与零真机盲飞** | 线上停在 `7ff0ee5a`（迁移 `0107`），主干 `feat/opening-release` 达 `adac01ea4`（PR `#584`，迁移 `0117`），**积压 `150+` PR 与 `10` 个未上生产迁移**；`AGENTS.md` 规定 Agent 禁跑本地浏览器，导致 `STATUS.md` 全标“待用户浏览器验收”，`tutor-graph/runtime-bridge.ts` 内存新建预算用完即弃的假接线长期未被发现。 | **有效商业交付率 = 0%**。50% 以上研发算力消耗在无真实用户验证的 B/C 层特性（如 `#582` 雅思工作台 `+4,142` 行、`0116` 挫败微探针弹窗），且 `0115` 跨表 `DELETE` 与 `0116→0113` 外键耦合让单次上线演变为高危拆弹。 | **P0-最高**<br>（Day 1–3 止血） |
| **B2. 42KB 官僚流程与 `CORE.md` 冲突空转** | `docs/operations/agent-workflow.md`（42,484 字节）+ `AGENTS.md`（13,797 字节）正面违背 `CORE.md`（要求 `AGENTS.md ≤60` 行、总并发子 Agent `≤3`、盲审 `≤2` 轮熔断）。旧规保留 **L→`integration/opening`→攒 3 单/6h 批量提升 PR（如 `#549`）→GPT 快审 + `Claude Opus 5.5 high` 后补审台账**、过时 `gpt-6.1-terra` 路由、伪 5~8 车道及 14 字段必填 Kanban 卡。 | **流程税吞噬 35%~45% Agent 工时与人类注意力**。L 卡走双干线需跑 **2 遍完整 22-Job CI + 2~3 次审查**；单卡体量闸（写明 `5–12` 文件/`≤1,500` 行）因嫌拆卡走流程太重被反向架空，催生 `#572`（`+10,716` 行）、`#579`（`+3,691` 行）巨型 PR。 | **P0-最高**<br>（Day 1 一刀切换） |
| **B3. 40.1 万行测试通胀与 8-Shard 重型 CI 税** | 全仓测试 `1,850` 文件 `401,227` 行 > 源码 `2,171` 文件 `345,929` 行（**`1.16:1`**，Unit 1,441 + Integration/Handler 82，E2E 0 独立文件）；`.github/workflows/ci.yml` 扇出 **22 个 Job**，其中 `integration-shard-1..8` **每片都重复执行** PG16+Redis+MinIO 容器探活 + Python 3.13 + `install-parser.sh` + HuggingFace 模型预热（`prepare_models`）。 | **单次 PR 耗费 15~22 个 GitHub Runner 并发槽位、端到端等待 12~20+ 分钟**。哪怕只改 `apps/web` 一行 UI 组件，也要陪跑 8 片数据库初始化与 8 遍 Python Docling 模型校验；脆弱的源码文本冻结单测频繁误报阻塞合入。 | **P0-高**<br>（Day 2–4 硬改造） |
| **B4. 本地 `run-heavy.mjs` 单槽锁（exit 75）与无增量冷编译** | `package.json` 将 `lint`/`typecheck`/`test`/`build`/`preview:build` 全套入 `scripts/run-heavy.mjs`（默认 `HERMES_HEAVY_MIN_FREE_MB=1024`，120s 锁超时拒跑返 `exit 75`）；`tsconfig.base.json` 设 `declaration: false` 且**无 `incremental: true`**；`scripts/typecheck.mjs` 默认 `TYPECHECK_JOBS=1` 串行全量 `tsc --noEmit` 且漏检 `tests/integration`；`vitest.config.ts` 本地 `maxWorkers: 1`。 | **本地单次验证从 `<10s` 恶化至 `60s~180s+`**。2 棵以上 worktree 同时做预检即撞 `ELOCKTIMEOUT` / 内存不足 `exit 75`（被迫记 `unverified` 裸推远端 CI 排错），彻底击穿 `CORE.md` §1 的 `<10s` 极速内环要求。 | **P0-高**<br>（Day 2 硬改造） |
| **B5. 478 分支 + 20 棵 Worktree（18 脏）状态撕裂** | 本地 **478 个分支**、远端 **168 个分支**、**20 棵活跃 worktree（其中 18 棵含未提交脏改动）**；Vellum（50 文件）与 Continuum（15 文件）并发冲突改写 `/opening/studio` 与 `tailwind.css`；旧目录 `E:/Project/study-assistant` 滞后 282 提交。 | **极高合并冲突率与重审返工税**。按 `agent-workflow.md` 规定，一旦发生文件重叠三方合并导致补丁 SHA-256 变化，既有双模型批准当场作废必须重审；20 棵树重复占用磁盘 `node_modules` 与 IDE 文件监听句柄，拖垮 Windows 宿主机 I/O。 | **P0-高**<br>（Day 1 快照清场） |
| **B6. `apps/web` 1,846 文件巨石与 `spikes/*` 跨界污染** | `apps/web` 膨胀至 1,846 文件（38 页面路由、234 API Handler、46 `opening` 子目录，`teaching` 214 / `planning` 130 / `assistant` 126）；`apps/web/next.config.mjs` 的 `transpilePackages` 全量捆绑 `@aistudy/database`、`@aistudy/ai`、`@aistudy/senseweave` 等 8 包；根 `package.json` workspaces 与 `vitest.config.ts` 混入 6 个 `spikes/*`。 | **Next.js 编译/HMR 内存暴涨（以至于发布机不得不加 `AISTUDY_RELEASE_VERIFIED_SHA=1` 跳过构建期 TS/ESLint 防爆内存）**；每次 `npm ci` 与全仓检索都被 6 个实验 `spikes/*` 和 75 文件的 `packages/senseweave` vendor 拖慢。 | **P1-中**<br>（Day 3–5 剥离） |
| **B7. 535 篇 Docs 真源分裂与 106 个 Scripts 迷宫** | `docs/` 堆砌 **535 篇文档**，`PRD.md` §2 仍写“含中学生 9 类人群全接”，与 PR `#558` 的 18+ 成人注册硬门禁正面冲突；`STATUS.md` 停在 11-25（`0113`）；`scripts/` 达 **106 个文件**，混入 29 个 `notion-meeting-pipeline` 文件与 6 个已废止的 `community-edition` Open-Core 脚本。 | **Agent 上下文投毒**。子 Agent 检索 `docs/` 极易读到已废止的 Wave 计划、Open-Core 规范或 9 类人群口径，写出与当前战略背道而驰的代码，迫使 Owner 反复人工纠偏。 | **P1-中**<br>（Day 4–5 收口） |

## 2. 单人 + 多 AI Agent 终极高效开发流重构（人机协同 OS）

### 2.1 现行流程文件逐项审计（对齐宿主唯一真源 `CORE.md`）

`CORE.md` 开篇即确立最高宪章：**“`CORE.md` 独占模型路由、并发上限、人机熔断门禁、Gemini App 与调研记忆规范；各项目仓库 `AGENTS.md` 仅写项目专属架构边界、安全红线与构建验证命令（≤60 行）。”** 对照审查现有 4 份流程文件：

| 现行条款与所在文件 | 诊断定性 | 具体冲突点与内耗根因 | 处置动作 |
| :--- | :--- | :--- | :--- |
| **`AGENTS.md`（85 段 13.8KB）与 `agent-workflow.md`（42.5KB）越权定义模型路由与并发** | **废除/替换** | 硬编码已淘汰/高摩擦模型名 `Claude Opus 5.5 high`、`gpt-6.1-terra xhigh`，与 `CORE.md` §4（`gpt-6.2-sol`/`astra` + `gemini-4-carbon`/`neon` 默认 `high`）直接冲突。 | 删空项目级模型路由表，100% 继承 `~/.agents/rules/CORE.md`；根 `AGENTS.md` 砍至 **≤60 行**，`agent-workflow.md` 归档入 `docs/archive/`。 |
| **双干线（`integration/opening` 中转池）+ L 卡攒 3 单/6h 提升 PR + Opus 后补审台账**（`agent-workflow.md` / `aistudy-git-workflow`） | **废除/替换** | 单人项目搞双干线导致 L 卡经历“合入 integration → `#549` 攒批开 promote PR → GPT 快审 → 重跑全套 CI → 欠一笔 Opus 补审债（债未清还不准无迁移自动部署！）”，纯属自缚手脚。 | **废除 `integration/opening` 分支与提升制度**，废除 Opus 后补审台账；全仓统一**单主干 `feat/opening-release`**，达标即 Squash Merge。 |
| **“8 条隔离编码流目标、5 个并发实现 writer”**（`AGENTS.md` / `agent-workflow.md`） | **裁剪/瘦身** | 在单机 `run-heavy.mjs` 单槽锁 + 共享本地 PG/Redis 约束下，5 个 writer 同时跑必撞 `exit 75` 和三方合并重审，且违反 `CORE.md` §4 硬上限。 | 严格对齐 `CORE.md`：**活跃实现者 `≤2`、活跃盲审 `≤1`、总并发子 Agent `≤3`**。 |
| **14 字段必填持久 Kanban 作文式派单与跨目录 `ready/active/done/` 流转**（`agent-workflow.md` / `aistudy-autopilot`） | **废除/替换** | 派一张小卡要先写数千字接口/锁序/metadata 评论，PM 与集成者来回“确认接口”产生大量无代码产出的 Token 空转。 | 替换为 `CORE.md` **三次薄交接** + **≤15 行极简任务卡**（见第 5 章），以 GitHub PR 正文 + `docs/STATUS.md` 为唯一交付记录。 |
| **“同目标可逆缺陷交原 owner 连续修复，不人为触发单轮熔断停等用户”**（`agent-workflow.md`） | **废除/替换** | 给了 Agent 多轮无限拉锯的口子，极易滑向 3+ 轮审查死磕。 | 强制执行 `CORE.md` **单 PR 盲审上限 = 2 轮** + **连续 8 子 Agent / 10 轮唤醒强停**；第 2 轮未清零 P0/P1 立即弹 `≤12` 行 `ask_question` 裁决单。 |
| **分层架构红线（`eslint.config.mjs` §7.4）、唯一模型网关、信任边界防御、精确 Head CI 门禁、禁止 `freshContext=true`、≤5 文件主控直修、含迁移生产部署须 Owner 审批** | **保留/强化** | 这些是真正防止代码腐化、账本污染、子 Agent 误撤代码与生产删库的高价值工程护栏。 | 提炼浓缩进新版 `≤60` 行 `AGENTS.md` 与 GitHub Branch Protection 规则中刚性执行。 |
| **“Agent 绝不运行任何本地浏览器/Playwright，UI 全部留给用户手动验收”**（`AGENTS.md`） | **裁剪/修正** | 曾因早期本地抢焦点/环境卡死而一刀切禁止，结果造成 `150+` PR 零端到端实测的巨大验收债。 | **保留“不弹有头窗口抢用户焦点”**；但对齐 `CORE.md` §3 P4 `t3-gate:visual_gate`，允许主控在收尾阶段对单一黄金漏斗跑无头（headless）Smoke 探针或由 Owner 在周二/四发版前做 5 分钟真机集中走查。 |

### 2.2 《AIstudy 极简高效开发流 v3》（人机协同 OS）

```text
                        ┌─────────────────────────────────────────┐
                        │       单人 Owner（最高决策与体验终审）     │
                        │ 只管 3 件事：锁 4 行契约 / L2 裁决 / 批迁移发布 │
                        └────────────────────┬────────────────────┘
                                             │ L0 静默 / L2 ≤12行卡片拍板
                                             ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│                  T3 主控线程（架构调度 + 唯一集成者 + ≤5 文件直修手）                  │
│  开工先读：docs/PROJECT_CHARTER.md + docs/DECISIONS.md + docs/RESEARCH_INDEX.md    │
└───┬─────────────────────────────┬─────────────────────────────┬───────────────────┘
    │ 预研/审计/UX毒舌走查(0 API费) │ Lane 0 (≤3文件)             │ Lane 1/2 (4-12文件)
    ▼                             ▼                             ▼
┌──────────────────────┐   ┌─────────────┐   ┌──────────────────────────────────────┐
│ 免费 gemini-app MCP  │   │ T3 主控直修 │   │ 1~2 个隔离 Worktree 子 Agent (high)  │
│ Carbon × Neon (High) │   │ 免派生开销  │   │ - 后端/判分/SQL: Codex gpt-6.2-sol   │
│ R1双盲并发 → R2互撕  │   │ <5s 本地预检│   │ - 前端/多模态/交互: Gemini carbon/neon│
│ wait=false+saveToFile│   └──────┬──────┘   │ (攻坚/连败2次按需升 gpt-6.2-astra)   │
└──────────────────────┘          │          └──────────────────┬───────────────────┘
                                  │                             │ git push Ready PR
                                  │                             ▼
                                  │          ┌──────────────────────────────────────┐
                                  │          │ 异构只读盲审 (≤2轮硬熔断, 只拦P0/P1)  │
                                  │          │   ∥ GitHub Actions 分层极速 CI       │
                                  │          │ (≤5文件审查微修由 T3 主控直接推单提交)│
                                  │          └──────────────────┬───────────────────┘
                                  └──────────────┬──────────────┘
                                                 ▼
                        ┌─────────────────────────────────────────┐
                        │  唯一主干 feat/opening-release (Squash) │
                        │   每周二、周四固定窗口 Forward-Only 发版  │
                        └─────────────────────────────────────────┘
```

#### 角色与模型最佳分工矩阵

| 角色层级 | 绑定引擎与思考强度 | 核心职责与允许写集合 | 严禁越界红线 |
| :--- | :--- | :--- | :--- |
| **人类 Owner** | 真机浏览器 + L2 `ask_question` 拍板 | 拍板产品取舍、审批含 SQL 迁移（`0108+`）的生产发布、执行每周 2 次核心漏斗（高数/408 拍题→验算→复习）真机体感终审。 | **绝不当 AI 之间的传话筒**、绝不审批纯代码风格/P2 琐事、绝不手工同步 `STATUS.md`。 |
| **免费无限外脑（L0）** | `gemini-app` MCP：`Carbon` (High) × `Neon` (High) | 架构方案预研、全目录安全/死代码审计、竞品与规范核查、UI 截图毒舌走查、复杂 SQL 迁移锁序推演。强制 **R1 双盲并发 → R2 双向交叉互审**，`wait=false` + `saveToFile` 落盘并登记 `docs/RESEARCH_INDEX.md`。 | 严禁单模型独做或拆半包干；严禁未查 `RESEARCH_INDEX.md`（14 天有效期）重复调研；纯文本自转 **≤2 轮**。 |
| **T3 主控兼唯一集成者** | 宿主当前主控会话（High） | 任务拆解、Lane 0 小改动直修、审查后 `≤5` 文件局部收敛直修、**去防御过滤**（剔除评审中过度防御/加人工负担的废建议）、唯一执行 `gh pr merge --squash` 入 `feat/opening-release`、回收已合入 worktree。 | 严禁调用 `create_threads` / `t3_thread_launch` 污染左侧对话栏；连续派满 **8 子 Agent 或 10 次自动唤醒**必须暂停向 Owner 汇报。 |
| **后端/领域主力 Worker（L2/L4）** | `gpt-6.2-sol` (`high`)；连败 2 次或高危锁序按需升 `gpt-6.2-astra` (`high`/`xhigh`) 完事即降回 | `packages/domain`（符号验算/408 字节码/`ts-fsrs`）、`packages/database`、`packages/contracts`、`apps/worker` 事务与网关逻辑（平台 `isolation: "worktree"`）。 | 严禁擅改 allowlist 外文件；严禁装依赖改 `package-lock.json`；用 Astra 时严禁为假想边角叠 hash/gate/fallback。 |
| **前端/多模态主力 Worker（L2）** | `gemini-4-carbon` (`high`) / `gemini-4-neon` (`high`) | `apps/web`（`≤8` 页精简壳层、LaTeX/Markdown 渲染、手写盲转录点选交互）、`packages/ui` 组件收敛与无障碍状态。 | 严禁写原生 `.css` 或内联 `style`；严禁绕过 `TransitionLink` 或在路由层直连 `@aistudy/database`。 |
| **异构只读盲审员（L3）** | GPT 补丁派 `Carbon`/`Neon` (`high`)；Gemini 补丁派 `gpt-6.2-sol` (`high`) | 基于 `delegate_task`（隐藏只读 subagent）审查精确 PR Head Diff，**只对 P0（数据损坏/越权/剧透泄露/账本污染/崩溃）与 P1（契约破坏/必现逻辑错误）投阻断票**。 | **严禁因 P2 命名/风格喜好打回 PR**；严禁作者同模型自审；严禁超过 **2 轮**拉锯。 |

#### 三条改动快车道（触发条件、并发、门禁与合入）

| 维度 | Lane 0：微修直通车道 | Lane 1：常规单包功能车道（占日常 ~80%） | Lane 2：高危契约与迁移车道 |
| :--- | :--- | :--- | :--- |
| **触发条件** | 文案、文档、样式微调、死代码清理、单测修复；**`≤3` 文件、净增删 `≤150` 行**，零契约/零数据库变更。 | 单一 `apps/*` 或 `packages/*` 内聚功能或 Bug 修复；**`4–12` 文件、净增删 `≤800` 行**（硬上限 `1,200` 行），不改跨包公开契约与 SQL。 | 触碰 `packages/database/migrations`、`packages/contracts`、双账本受助零权、`model-gateway`/鉴权/计费/隐私，或跨包 Diff `>300` 行。 |
| **前置预研** | 无需预研，定位即改。 | 查 `DECISIONS.md`，确认不碰 B/C 冻结区即刻派单。 | **必跑免费 `gemini-app` MCP（`Carbon`×`Neon` R1+R2）** 锁定锁序、失败恢复与不变量后再写代码。 |
| **最佳并发数** | **1**（T3 主控在主树或单分支直修，**0 子 Agent**）。 | **1–2 个**文件集合零重叠的 `isolation: "worktree"` 子 Agent 并行。 | **严格 = 1（唯一写者独占）**，冻结同域其他写入车道。 |
| **本地验证** | `<5s`：`git diff --check` + 改动文件 `eslint` + 关联单测。 | `<10s`：`node scripts/dx.mjs check:fast`（定向 eslint + 受影响包增量 tsc + `vitest related`）。 | `<30s`：`check:fast` + 本地隔离 PG 真库正向迁移、约束核对与对应 integration 测试。 |
| **审查与 CI 门禁** | **免子 Agent 盲审**（T3 主控自核 staged diff）；纯文档走 CI `docs` 轻门禁（`<1.5 min`），代码走定向 CI。 | Push Ready PR **同时并发**：**1 路异构盲审**（`0 P0/P1` 放行，**2 轮熔断**）∥ 分层 Required CI。 | Push Ready PR **同时并发**：**`Carbon` × `gpt-6.2-sol/astra` 双核异构审**（**2 轮熔断**）∥ 全量 Required CI。 |
| **合入与发布** | CI 绿后主控直合 `feat/opening-release`（Squash）。 | 1 路异构 `APPROVED` + 精确 Head CI 绿 → 主控 Squash 合入主干；随周二/四窗口自动发版。 | 双核 `APPROVED` + 全量 CI 绿 → 主控 Squash 合入主干；**含迁移版本部署前弹 L2 卡由 Owner 批准执行**。 |

#### 派单决策三原则（彻底消灭空转与传话筒）
1. **什么时候 T3 主控直接改（禁派子 Agent）**：凡预计改动 `≤3` 个文件、`≤150` 行，或盲审打回后的局部收敛修改（`≤5` 个文件且无新迁移），**T3 主控直接动手在 2 分钟内改完提交**——派生子 Agent 光冷启动读上下文就要花 60~90 秒，小修派单纯属负收益。
2. **什么时候派 1~2 个子 Agent**：当任务是边界清晰、可独立验收的纵向切片（`4–12` 文件），或存在两个物理目录完全正交的任务（如“子 Agent A 用 `gpt-6.2-sol` 摘除 `apps/worker` 钉钉/飞书连接器” ∥ “子 Agent B 用 `gemini-4-neon` 将 `apps/web` 30 个冗余路由合并为 301 重定向”），一次性通过 `delegate_task(..., isolation="worktree")` 并发派发，期间**绝不轮询 `task_status`**，绝不用 `freshContext=true` 重置子线程。
3. **什么时候必须先调免费 `gemini-app` MCP**：① 动工前涉及多方案架构取舍（如 `super-agent-router.ts` 正则切句改 Tool Calling 的 Schema 设计）；② 涉及 SQL 迁移与跨表外键/删除影响评估（如 `0108–0117` 预检报告复核）；③ 每周五减熵审计（把整个 `packages/domain` 或 `apps/web/src/features` 目录纯文本传给 `files=[...]`，让免费 `Carbon` + `Neon` 交叉扫描死代码与冗余测试）。

## 3. 本地 `<10s` 极速内环与 CI 瘦身提速方案（工程硬改造）

### 3.1 为什么当前本地与 CI 慢且狂撞 `exit 75`（源码级病灶拆解）

1. **`run-heavy.mjs` 锁粒度错配**：`package.json` 把 `lint`、`test`、`build` 全包在 `node scripts/run-heavy.mjs` 里，`scripts/typecheck.mjs` 也会自动重入 `run-heavy.mjs`。在 Windows 宿主机上（`process.platform === "win32"`），`run-heavy.mjs:553-576` 不仅抢全局唯一目录锁（超时 120s 抛 `exit 75`），还硬卡 `os.freemem() >= 1024 MB`（`HERMES_HEAVY_MIN_FREE_MB=1024`）——Windows 11 开着 IDE + Docker Desktop（PG/Redis/MinIO）+ 浏览器时，空闲物理内存极易瞬时低于 1GB（系统靠 Standby Cache 调度），导致哪怕跑一个 1 秒的单文件测试也被 `run-heavy.mjs` 当场拒跑 `exit 75`！
2. **TypeScript 零增量缓存 + 单线程串行 + 测试类型盲区**：`tsconfig.base.json:464-466` 设 `"declaration": false, "noEmit": true` 且未开启 `"incremental": true`；`scripts/typecheck.mjs:676` 默认 `TYPECHECK_JOBS=1` 串行逐包冷启动 `tsc -p tsconfig.json --noEmit`，每次都从零解析几千个文件与 `node_modules` 类型；更糟的是根 `tsconfig.json` 甚至漏列了 `apps/web`，且全仓 `typecheck` 漏检 `tests/integration/**/*.test.ts` 与 `tests/contract/*.test.ts`。
3. **`vitest.config.ts` 自废武功**：第 266 行 `maxWorkers: process.env.CI === "true" ? 4 : 1` 把本地并发锁死为单核 1 worker；第 313–320 行把与核心业务无关的 `notion-pipeline` 和 `"spikes/*/vitest.config.ts"` 全挂进根 Vitest Workspace，每次初始化都要扫描解析全仓 6+6 个子项目配置。
4. **CI `integration-shard-1..8` 荒谬的 Python 模型重复装载**：在 `.github/workflows/ci.yml:944-1051` 中，8 个 `integration-shard-*` Job **全部无脑复制粘贴了** `*setup-parser-python`、`*cache-parser-venv`、`*install-parser`、`*cache-parser-models`、`*prepare-parser-models` 五大步！实际上 82 个 TS 集成测试里绝大部分测的是 PG 仓储、SRS 账本与 Worker 状态机，根本不调本地 Python Docling 模型，却让 8 台 Runner 每次花数分钟解压虚拟环境与校验 HuggingFace 离线权重。

### 3.2 具体到文件与字段的硬改造清单

#### 改造 A：【裁剪/替换】解绑轻内环 `run-heavy.mjs` + 修正 Windows 内存误杀
- **操作分类**：**裁剪/瘦身**（保留 `run-heavy.mjs` 仅管 `build` / 全量 `test:integration` / `test:browser`；内环定向检查彻底脱锁）。
- **修改 `scripts/run-heavy.mjs` 第 561 行**：将 Windows 下过于激进的 `1024` MB 空闲物理内存硬门槛下调至 `384` MB（防止 Windows Standby 内存机制引发假性 `exit 75`）：
```javascript
// scripts/run-heavy.mjs (line 560-561)
const timeoutSeconds = nonNegativeEnv("HERMES_HEAVY_LOCK_TIMEOUT", 90);
const minFreeMb = nonNegativeEnv("HERMES_HEAVY_MIN_FREE_MB", 384);
```
- **修改根 `package.json`（移除 `"spikes/*"` workspace，新增脱锁 `<10s` 内环命令 `check:fast`）**：
```json
{
  "workspaces": [
    "apps/*",
    "packages/*"
  ],
  "scripts": {
    "check:fast": "node scripts/dx.mjs check:fast",
    "typecheck:fast": "TYPECHECK_JOBS=4 HERMES_HEAVY_ENABLED=0 node scripts/typecheck.mjs --affected",
    "test:unit": "vitest run --project unit"
  }
}
```
> 注：将 `spikes/*` 移出根 `workspaces` 后，执行一次 `npm install --package-lock-only` 净化根锁文件，消除 6 个实验目录对依赖树与 `deriveTypecheckSet()` 的拖累。

#### 改造 B：【强化】TypeScript `incremental` 缓存 + 并行 `--affected` + 补齐测试类型盲区
- **操作分类**：**保留/强化**。
- **修改 `tsconfig.base.json`**：开启 `incremental: true` 并将 `.tsbuildinfo` 统一导向 `.local/tsbuildinfo/`（已在 `.gitignore` 与 `eslint.config.mjs` 忽略列表中），使二次类型检查从数十秒降至 **`1.2s~2.5s`**：
```json
{
  "compilerOptions": {
    "incremental": true,
    "declaration": true,
    "declarationMap": false,
    "noEmit": true
  }
}
```
- **在各 `packages/*/tsconfig.json` 与 `apps/*/tsconfig.json` 补充**：
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "tsBuildInfoFile": "../../.local/tsbuildinfo/<pkg-name>.tsbuildinfo"
  }
}
```
- **修改 `scripts/typecheck.mjs`**：
  1. 第 676 行默认并发度从 `1` 改为 `Math.min(4, os.availableParallelism())`；
  2. 新增 `--affected` 参数：通过 `git diff --name-only feat/opening-release...HEAD` 映射所属 workspace 包及其拓扑下游包，内环只跑命中包的 `tsc`；若仅改 `apps/web` 内部文件，只跑 `apps/web` 的增量 `tsc`，不陪跑 `apps/worker` 与其余 7 个包；
  3. 新增根级 `tsconfig.tests.json`（`include: ["tests/integration/**/*.ts", "tests/contract/**/*.ts"]`，配置 `tsBuildInfoFile: ".local/tsbuildinfo/tests.tsbuildinfo"`）加入 `package.json` 的 `aistudy.typecheck.extraProjects`，彻底堵上 `agent-workflow.md` 记载的集成测试无类型检查漏洞。

#### 改造 C：【瘦身】`vitest.config.ts` 提速与 `apps/web/next.config.mjs` 减耦
- **操作分类**：**裁剪/瘦身**。
- **修改 `vitest.config.ts`**：
  1. 第 266 行解锁本地多核 worker：`maxWorkers: process.env.CI === "true" ? 4 : Math.max(2, Math.min(4, Math.floor(os.availableParallelism() / 2)))`；
  2. **废除**第 312–320 行的 `notion-pipeline` project 与 `"spikes/*/vitest.config.ts"`；
  3. 新增 `frozen-b-tier` project，将冻结 B 层目录从默认 `unit` project 的 `exclude` 中剥离出去（详见下方 3.3 测试止血）：
```typescript
// vitest.config.ts 关键裁剪片段
const frozenBTierGlobs = [
  "**/epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}.test.ts",
  "**/stage0-simulator/**/*.test.ts",
  "**/cartridge-compiler/**/*.test.ts",
  "**/diagnostic-placement/**/*.test.ts",
  "**/exam-forecast/**/*.test.ts",
];
// unit project exclude 追加 ...frozenBTierGlobs，日常 check:fast 与常规 PR 免跑冻结区
```
- **修改 `apps/web/next.config.mjs` 第 772–781 行（切断 Web 对重后端/废弃包的编译耦合）**：
  - 结合 `eslint.config.mjs:381-393` 已有的分层禁令（禁止 `apps/web/src/app` 直连 `@aistudy/database`），彻底下线 `@aistudy/senseweave`，并将 `transpilePackages` 收缩为前端真正消费的纯包（`@aistudy/domain`、`@aistudy/contracts`、`@aistudy/config`、`@aistudy/ui`、`@aistudy/jingwei`）；服务端 Adapter 调用的 `@aistudy/database` 与 `@aistudy/ai` 放入 Next.js `serverExternalPackages`（原 `experimental.serverComponentsExternalPackages`），避免 Webpack/Turbopack 对 Drizzle Schema 与 AI SDK 做冗余客户端图扫描与重转译。

### 3.3 40.1 万行测试（`1.16:1`）的「三刀分层止血」方案

当前 `401,227` 行测试之所以成为最大负资产，是因为混杂了大量“冻结源码字符串/Prompt 字面量测试”、B 层纸面算法空转测试和已砍功能测试。分三刀将活跃测试集压缩至 **`≤18` 万行（测试/源码比回归健康的 `0.55:1`）**：

| 治理分层 | 精确命中范围 | 处置动作与执行方式 | 预计缩减体量 |
| :--- | :--- | :--- | :--- |
| **第一刀：直接物理删除（废除）** | ① `scripts/notion-meeting-pipeline/*.test.mjs`（6 文件）；<br>② Open-Core 社区版抽取测试、`packages/senseweave` 测试、`connectors/{dingtalk,imap,feishu}` 测试；<br>③ 30 个被裁撤/301 重定向页面（`map`、`matrix`、`span`、`teachback`、雅思工作台 `#582` 隐藏壳等）的纯 UI 胶水单测；<br>④ 违反 `AGENTS.md`、仅用 `readFileSync` 正则匹配源码文本或 Prompt 字面量的“源码冻结测试”。 | 用免费 `gemini-app` MCP（`Carbon`×`Neon`）扫出 `readFileSync` 自检类伪单测清单，随功能裁撤 PR 一并 `git rm`。 | **直接砍掉 ~9.5 万行** |
| **第二刀：冷宫隔离冻结（裁剪）** | B 层 6 个月冻结区：`epistemic` 高阶簇（除 `gauss-hermite.ts` 受助零权短路外）、`stage0-simulator`、`cartridge-compiler`、`diagnostic-placement`、`exam-forecast`、`0116` 微探针升级台测试。 | 划入 `vitest.config.ts` 的 `frozen-b-tier` 项目；**日常本地与常规 PR CI 不运行**，仅当 `checks.py classify` 检测到对应路径变更或周日 `nightly-qa.yml` 时运行。 | **日常免跑 ~12.5 万行** |
| **第三刀：核心铁军加固（保留/强化）** | A 层 5 大护城河（`symbolic-equivalence/*`、`anti-sycophancy-gate.ts`、`multimodal-grading-bridge.ts`、`pedagogical-retrieval/*`、`ts-fsrs` 双账本零污染、`model-gateway.ts`）+ 8 页黄金漏斗 Handler/Contract 测试。 | 100% 保留在 `unit` / `contract` / `integration` 主门禁；新增 **1 套 Playwright 黄金漏斗真链路 Smoke**（覆盖 `/try` → 高数/408 验算 → 复习入池）。 | **精炼保留 ~18.0 万行** |

### 3.4 CI（`.github/workflows/ci.yml`）路径过滤与 8-Shard 瘦身手术

1. **剥离 `integration-shard-*` 中的 Python Docling 寄生步骤（立省 8×3 分钟 Runner 开销）**：
   - 删除 `.github/workflows/ci.yml` 中 `integration-shard-1..8` 里的 `*setup-parser-python`、`*cache-parser-venv`、`*install-parser`、`*cache-parser-models`、`*prepare-parser-models` 五步！
   - 将极少数真正跨语言调用 Python `opening_parser` 的 TS 集成测试（2~3 个文件）单独移入现有的 `integration-parser` Job（该 Job 已经装好了 Python 3.13 与 HF 模型缓存，只需补装 Node 22 + PG service 即可闭环），其余纯 TS 数据库集成测试完全零 Python 负担。
2. **`integration-shard` 从 8 片合并为 3 片 + 模板库加速 `opening-test-db.mjs`**：
   - `scripts/opening-test-db.mjs` 在 `globalSetup` 执行完 `0001–0117` 迁移后，建一个 `CREATE DATABASE aistudy_tpl TEMPLATE aistudy_opening_test`；各测试套件重置时用 `TRUNCATE` 或模板克隆替代重复跑 DDL，叠加删除下线连接器/B 层冗余集成测试后，82 个文件压至 ~55 个，**3 个 Shard 即可在 4 分钟内跑完**（省去 5 套 PG+Redis+MinIO 容器冷启动开销）。
3. **升级 `scripts/ci/checks.py classify` 实现四级路径分层门禁（Path-Filter）**：
   - `docs_only == 'true'`（`docs/**`、`*.md`、`.agents/**`）：只跑 `docs` 轻检查（`<60s`）。
   - `web_ui_only == 'true'`（仅改 `apps/web/src/features/**` 或 `packages/ui/**`，未碰 `server/`、`api/`、`packages/database`、`packages/contracts`）：只跑 `static-tooling`（lint + typecheck）+ `unit-shard-1..2` + `handler-tests` + `build`，**跳过 `integration-parser` 与 `integration-shard-1..3`**，并在 `checks.py gate` 中按分类动态豁免 skipped shards！
   - `parser_touched == 'false'`（未改 `services/parser/**` 与 parser 桥接层）：**跳过 `integration-parser`**。
   - **废除** `static-tooling` 中的 Open-Core AST 社区版边界扫描（对应 `D-04` 决议）以及 `browser-spikes` / `browser-spikes-2` 实验用例，合并为单 Job `e2e-golden-wedge`（跑考研高数+408 核心漏斗）。

### 3.5 工程提速改造前 vs 改造后量化目标对比

| 验证环节 | 改造前实测现状 | 改造后量化目标 | 核心提速机制 |
| :--- | :--- | :--- | :--- |
| **本地单文件修改内环验证** | `45s–180s`（频繁撞 `run-heavy` 1GB 内存/锁抛 `exit 75`） | **`< 6s`（P95 `< 10s`，零锁冲突）** | `dx.mjs check:fast` 脱离 `run-heavy` + `.tsbuildinfo` 增量类型 + `vitest related` 多 worker。 |
| **Push 前本地定向预检** | `30s–90s`（串行 `TYPECHECK_JOBS=1` 且不查测试类型） | **`8s–15s`** | `TYPECHECK_JOBS=4` `--affected` + `eslint --cache` + 最近 1–3 个单测。 |
| **纯前端/单包常规 PR CI** | `14–22 分钟`（扇出 22 个 Job，跑满 8 片 PG+Python 预热） | **`4.5–6.5 分钟`**（Runner 消耗降 **65%**） | Path-filter 按需跳过 parser/integration shards + 活跃单测瘦身 55%。 |
| **跨层/数据库全量发布门禁 CI** | `18–28 分钟`（22 Jobs，含 8 shards + 2 browser-spikes） | **`7.5–9.5 分钟`**（总 Job 数 `22 → 10`） | 剥离 Shard 内重复 Python/HF 预热 + 8 Shards 缩至 3 Shards + 摘除 Open-Core/Spikes。 |

## 4. 分支、Worktree、Scripts 与 Docs 减熵治理（仓库瘦身与卫生纪律）

### 4.1 零数据丢失「一刀切清理 + 归档」执行方案

针对当前 **478 个本地分支、168 个远端分支、20 棵 worktree（18 棵脏）、106 个 `scripts/**`、535 篇 `docs/**`**，按「绝不能碰 → 先快照冷备 → 批量物理清场」三步在 Windows `pwsh` 下安全执行：

#### 第一步：明确三类边界清单
- **【绝不能碰（保留/保护）】**：
  1. 主干工作树（检出 `feat/opening-release` @ `adac01ea4`）；
  2. 线上生产精确锚点 `7ff0ee5a`（立刻补打永久只读 Git Tag：`git tag -a prod-baseline-0107 7ff0ee5a -m "Production baseline before 0108-0117 rollout"` 并推远端）；
  3. 生产迁移预检脚本 `scripts/migration-preflight-0108-0117.mjs`、备份恢复脚本 `scripts/opening-{backup,restore}.ts`、D7 校准工具 `scripts/d7*.ts`。
- **【先无损快照归档，再物理删除】**：
  1. **18 棵脏 Worktree**（含 Vellum 50 文件、Continuum 15 文件、滞后 282 提交的 `E:/Project/study-assistant` 及 15 棵历史残余树）：绝不盲跑 `git reset --hard`；用下方脚本把每棵脏树的未提交修改打包为离线 `.bundle` + `git status/diff` 补丁存入仓库外冷备盘（如 `E:/Backups/aistudy-wt-freeze-20261208/`），并在远端统一打 `archive/wt-20261208/<name>` 标签后，物理移除目录。
  2. **535 篇 `docs/**` 中的 ~500 篇历史过程文档**（旧 Wave A/F/Q/R3/S 计划、旧路线图、42KB `docs/operations/agent-workflow.md`、多套 UI 视觉草案）与 **18 个 B 层实验评估脚本**。
- **【直接物理删除（Git 历史随时可溯）】**：
  1. 已 `100%` 合入 `feat/opening-release` 的本地/远端特性分支及 `promote/integration-*` 批次分支、`integration/opening` 中转分支；
  2. 6 个滞留 `spikes/*` 目录、`packages/senseweave`（75 文件黑盒 vendor）、`scripts/notion-meeting-pipeline/**`（29 文件 + sample zip 生成器）、`scripts/community-edition/**` + `scripts/export-community-edition.ts`（6 文件 Open-Core 管线）、`scripts/local-dev-{flow,watch,worker}.mjs`（3 文件旧本地看板轮询器）。

#### 第二步：Worktree 与 478 分支无损冰封清场脚本（`pwsh` 零丢失版）

```powershell
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$BackupDir = "E:/Backups/aistudy-freeze-20261208"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

# 1. 锁定线上 0107 锚点与当前主干锚点
git tag -f prod-baseline-0107 7ff0ee5a
git tag -f pre-cleanup-20261208 adac01ea4
git push study-assistant-opening prod-baseline-0107 pre-cleanup-20261208

# 2. 全量完整仓库离线镜像冷备（1个 bundle 兜底全部 478 分支与所有历史 ref，零丢失保险）
git bundle create "$BackupDir/full-repo-478-branches.bundle" --all
if ($LASTEXITCODE -ne 0) { throw "Bundle creation failed!" }
git bundle verify "$BackupDir/full-repo-478-branches.bundle"

# 3. 逐棵导出非主干 Worktree 的未提交脏补丁 + 未跟踪文件压缩包，随后安全卸载
$MainRoot = (git rev-parse --show-toplevel).Replace('\', '/')
$Worktrees = git worktree list --porcelain | Select-String "^worktree " | ForEach-Object { $_.ToString().Substring(9).Replace('\', '/') }

foreach ($wt in $Worktrees) {
  if ($wt -eq $MainRoot) { continue }
  $slug = Split-Path $wt -Leaf
  $status = git -C $wt status --porcelain
  if ($status) {
    Write-Host "[SNAPSHOT] Saving dirty state for $wt -> $BackupDir/$slug"
    git -C $wt diff HEAD --binary --full-index | Out-File -Encoding utf8 "$BackupDir/$slug-tracked.patch"
    $untracked = git -C $wt ls-files --others --exclude-standard
    if ($untracked) {
      $untracked | ForEach-Object { Join-Path $wt $_ } | Compress-Archive -DestinationPath "$BackupDir/$slug-untracked.zip" -Force
    }
  }
  git worktree remove --force $wt
}
git worktree prune

# 4. 批量清理已合入 feat/opening-release 的本地死分支，未合入分支转 archive/ 标签后删分支
$Merged = git branch --merged feat/opening-release | ForEach-Object { $_.Trim() } | Where-Object { $_ -notmatch '^\*' -and $_ -notin @('feat/opening-release', 'main') }
foreach ($b in $Merged) { git branch -d $b }

$Unmerged = git branch --no-merged feat/opening-release | ForEach-Object { $_.Trim() } | Where-Object { $_ -notmatch '^\*' }
foreach ($b in $Unmerged) {
  $safeTag = "archive/202612/$($b -replace '[^a-zA-Z0-9._/-]', '-')"
  git tag $safeTag $b
  git branch -D $b
}
```
执行完毕后：**本地分支从 `478 → ≤2`（仅留 `feat/opening-release`），活跃 Worktree 从 `20 → 1`，且任意一行历史手稿均可从 `E:/Backups/aistudy-freeze-20261208/` 秒级提取**。

#### 第三步：106 个 `scripts/**` 与 535 篇 `docs/**` 收口结构

- **`scripts/**` 从 106 文件压至 `≤32` 文件，统一入口 `scripts/dx.mjs`**：

```text
scripts/
├── dx.mjs                          # 唯一开发者/Agent CLI 入口 (check:fast | preflight | hygiene | release:check)
├── typecheck.mjs                   # 强化版并行增量 TS 检查器 (--jobs 4 --affected)
├── run-heavy.mjs / heavy-lock.mjs  # 仅保留给全量 build / 全量 integration / E2E 防爆内存
├── guards/                         # 4 个静态架构守卫 (check-server-boundary / api-contracts / learner-copy / fixed-colors)
├── db/                             # db-migrate.ts, db-reset-e2e.ts, migration-preflight-0108-0117.mjs, opening-{backup,restore}.ts
├── ops/                            # opening-readiness*.mjs, opening-create-owner.ts, env-examples.ts
├── qa/                             # 仅留 A 层刚需：d7.ts, d7-io.ts, model-cost-audit.mjs, deepseek-eval.mjs
└── ci/                             # checks.py (含四级 path-filter), run-integration-shard.mjs (3 shards), install-*.sh
```
> 物理删净：`scripts/notion-meeting-pipeline/**`（30 文件）、`scripts/community-edition/**` + `export-community-edition.ts`（6 文件）、`scripts/check-senseweave-vendor.mjs`、`scripts/local-dev-*.mjs`（3 文件）；其余暂不用的测评脚本归入 `scripts/archive/`。

- **`docs/**` 从 535 篇收口为「3+1 份活文档 + 只读 `archive/`」**：
  1. `docs/PROJECT_CHARTER.md`（**产品与边界唯一真源，≤100 行**）：写死唯一目标人群「18+ 考研高数 + 计算机 408」、`≤8` 个保留页面清单、4 行灵魂契约（前 3 分钟精准纠错+空心环正反馈，48h 后无提示变式点亮实心章），彻底覆盖旧 `PRD.md` 的“9 类人群含中学生”矛盾口径；
  2. `docs/STATUS.md`（**交付与生产基线唯一账本，≤120 行**）：顶部固定 4 行硬指标——`Production SHA & Migration`、`Mainline SHA & Migration`、`Lag Hours & Unreleased PR Count`（超阈值亮红灯熔断）、`Active Seed Users & D14 Retention`；
  3. `docs/DECISIONS.md`（**架构与战略决策唯一账本，≤150 行**）：固化 `D-01`~`D-05` 及已否决方向（如已否决 Open-Core、已否决 B 层未满 3,000 样本前开启 `writebackAllowed`、已否决 P0 期换肤），Agent 开工必读，禁止跨会话翻旧账；
  4. `docs/RUNBOOK_RELEASE.md`（**唯一上线与应急手册**）：整合 `#559` 的 `0108–0117` 三批 Forward-Only 排空、4 表逻辑备份与健康探针指令；
  5. 其余 ~525 篇历史文档一次性 `git mv` 至 `docs/archive/2026-12/`，并在 `scripts/ci/checks.py` 加一条 5 行规则：**常规功能 PR 禁止修改或引用 `docs/archive/**`**，彻底切断过时文档对 Agent 上下文的污染。

### 4.2 防 2 周后熵增复发的 4 条日常卫生铁律

1. **单主干 + 短命分支 `≤48h` 合入即焚**：GitHub 仓库开启 `Automatically delete head branches`；特性分支命名强制带车道前缀（`fix/*`、`feat/*`、`chore/*`），存活超过 48 小时未转 Ready PR 由 `dx.mjs hygiene` 自动标黄提醒，合入后主控在同一回合执行 `git worktree remove` + `git fetch --prune`。
2. **活跃 Worktree 硬上限 `≤3` 棵**：1 棵主干常驻树 + 最多 2 棵 T3 `isolation: "worktree"` 临时子任务树。`dx.mjs hygiene`（串联 `~/.agents/scripts/t3-hygiene.py`）检查 `git worktree list` 数量，若 `>3` 直接在终端报错阻断新派单，强制先回收已合入孤儿树。
3. **脚本准入“加一删一”制**：严禁子 Agent 在 `scripts/` 根目录随手新建一次性 `.mjs`/`.ts` CLI（参考近期 `#579`、`#580`、`#581`、`#582` 连续 4 个 PR 每个都往 `scripts/` 塞新 CLI 的失控趋势！）；所有新运维能力必须作为子命令挂入 `scripts/dx.mjs` 或放入包内测试，一次性数据修复脚本跑完即删。
4. **文档“只改不堆”制**：除 `docs/research/YYYY-MM-DD-<slug>.md`（强制配 `docs/RESEARCH_INDEX.md` 1 行索引）外，日常 PR **严禁新建任何 `.md` 计划书、交接单或验收报告**；状态变更直接原位更新 `STATUS.md` 或 `DECISIONS.md`。

## 5. 后续开发最佳实践与迭代节拍（怎么改代码才越改越轻，而不是越改越烂）

### 5.1 标准 5 天周迭代发版节拍（Mon–Fri，破除“只合不发”）

```text
[Mon 周一] 锁卡与瘦身日     [Tue 周二] 发版窗口 #1      [Wed 周三] 核心攻坚日     [Thu 周四] 发版窗口 #2      [Fri 周五] 真样本校准与减熵
┌──────────────────────┐  ┌──────────────────────┐  ┌──────────────────────┐  ┌──────────────────────┐  ┌──────────────────────┐
│1. 跑 dx.mjs hygiene  │  │1. 14:00 冻结主干合入 │  │1. 聚焦高数+408单刀口 │  │1. 14:00 发版窗口 #2  │  │1. D7 人工金标盲审校准│
│2. 核 STATUS 发布落差 │─►│2. Owner 5min真机走查 │─►│   纵向切片 (≤2车道)  │─►│   (确保主干滞后≤48h) │─►│2. 免费Gemini双脑扫死 │
│3. 锁本周 ≤5 张内聚卡 │  │3. Forward-Only 发生产│  │2. 当日开PR当日清零   │  │2. 核线上盲转录/验算  │  │   代码，净删 ≥500 行 │
└──────────────────────┘  └──────────────────────┘  └──────────────────────┘  └──────────────────────┘  └──────────────────────┘
```

- **周二 & 周四双固定发布日铁律**：主干 `feat/opening-release` 滞后生产超过 **72 小时**，或未上线已合入 PR 累计超过 **15 个**（可在 `dx.mjs release:check` 一键比对线上 `/api/opening/capabilities` 返回的 `AISTUDY_COMMIT` 与 `HEAD` 提交距离），**全仓自动触发 Feature Freeze 熔断**——在积压排空上生产前，拒绝派发与合入任何 `feat:` 类新卡片，只允许合入发布修复（`fix:` / `ops:`）。
- **周五强制“负代码日”（Net-Negative LOC Friday）**：每周五下午不写新特性，用免费 `gemini-app` MCP（`Carbon`×`Neon`）对本周触碰过的模块做一次减法扫描，清理废弃分支逻辑、冗余 DTO 转换与低价值测试，确保代码库随着业务收敛**越改越薄**。

### 5.2 单张高吞吐任务卡模板（`≤15` 行，确保子 Agent 一次过）

彻底废弃旧版 14 字段长篇大论，T3 主控调用 `delegate_task` 时仅投喂以下 **12 行高信噪比结构化 Brief**：

```markdown
### [TASK] <一句话用户可感知结果，如：拆解 tutor-graph 假接线并落地 3 级持久化提示阶梯>
- **车道与模型**：Lane 1 | `gpt-6.2-sol` (`high`) | `isolation: "worktree"` | Base: `feat/opening-release`
- **唯一可写路径（Allowlist）**：`packages/ai/src/tutor-graph/**`, `apps/worker/src/jobs/tutor-turn.ts`（严禁越界写契约/锁文件）
- **宪章锚点**：仅服务 18+ 考研高数+408；严禁碰 B 层冻结区（`epistemic/calibration` 等）；不为假想边角加冗余 hash/fallback。
- **输入 → 预期行为**：作答受阻请求提示时，从 DB 读取当前题目已用提示级数（`0→1→2→3`）并写回持久化，废除内存即弃的 `createMinEntropyBudget` 与 72h 冷却硬锁；一旦触发 `level >= 1`，严格标记 `E1` 受助零权不入独立掌握账本。
- **必防反例**：并发双击请求提示不得越级跳步或把 `E1` 误记为 `E2/E3` 实心掌握。
- **定向验证（<10s，禁跑全套）**：`npx eslint <changed>` + `npm run typecheck -w @aistudy/ai` + `npx vitest run packages/ai/src/tutor-graph/runtime-bridge.test.ts --project unit`
- **交回清单**：精确 Commit SHA、实跑命令与 Exit Code、未验边界（代码行数预算：净增删 ≤ 400 行，测试行数净增 ≤ 150 行）。
```

### 5.3 必须顺手做的高 ROI 重构 Top 5 vs 严禁现在碰的低 ROI 陷阱 Top 5

#### 必须顺手做的高 ROI 重构 Top 5（直接服务 P0/P1 生死线）
1. **前端可见路由 `38 → ≤8` 页物理收口（立砍 75% UI 维护面）**：在 `apps/web/src/app` 仅保留 `/try`、`/login`、`/opening/today`、`/opening/agent`、`/opening/courses/[id]/study`、`/opening/review`、`/opening/library/[id]`、`/opening/settings`；其余 30 个页面路由（`map`、`assistant`、`suggestions`、`matrix`、`span`、`escalations`、`teachback`、雅思专属入口等）在 Next.js 配置或路由层统一 `301/307` 重定向至 `/opening/agent` 或 `/opening/today`，并移除壳层导航入口。
2. **修复 `packages/ai/src/tutor-graph/runtime-bridge.ts:30-77` 生产假接线**：删掉每次内存新建即丢的 `createMinEntropyBudget(...)`、单节点 `"作答"` 压缩拼接与反人类的 72h 锁死逻辑；替换为绑定题目会话的持久化轻量 **3 级提示阶梯（思路点拨 → 关键公式/不变量 → 分步纠错）**，并把 `0116` 挫败峰值微探针弹窗默认设为静默（`silent: true`）。
3. **用结构化 Tool Calling 替换 `super-agent-router.ts` 硬编码正则切句器**：基于 `0117` 已就绪的 `agent_runs` 幂等底座，将脆弱的中英文正则意图匹配替换为网关原生 Schema-validated Tool Calling，根治考生自然提问误路由。
4. **从 `apps/worker` 注册表彻底摘除企业连接器**：移除 `dingtalk-*`、`imap-*`、`feishu-reminder.ts` 定时轮询与队列处理器，消灭后台无效连接报错、测试噪音与安全攻击面。
5. **收敛 5 套平行复习 API 与 4 个对话入口**：围绕“前 3 分钟精准纠错 + 空心环（`E1` 受助通关），48h–7d 推送 `0109` 保密同族变式盲测点亮实心章（`E2/E3`）”单一闭环，将散落在课内 7 页的对话与复习请求收口至统一 Application Service。

#### 严禁现在碰的低 ROI 陷阱 Top 5（谁碰谁掉进无底洞）
1. **严禁解冻、重构或调参 `epistemic` 高阶数学簇与 4 个空转引擎**：在积累满 **3,000 条真实考研生跨日复测样本**前，严禁触碰 `calibration.ts`（私课 `humanCount≤1` 永远达不到 50 人门槛）、`fsrs-bistable-shadow.ts`、`bellman-scheduler.ts`、`prerequisite-dag-evidence.ts`、`stage0-simulator`、`cartridge-compiler`、`diagnostic-placement`、`exam-forecast`。
2. **严禁合入 Vellum / Continuum 本地换肤脏分支或启动任何 UI 视觉体系重写**：主干 `v3` 已足够干净可用；在 50 名真实考研种子用户跑出 `≥30%` D14 留存前，一切全局 CSS/Tailwind 换肤都是逃避真题实战的毒药。
3. **严禁为 `7ff0ee5a`（`0107`）编写跨 10 个迁移的反向 Down-Migration 回滚框架**：当前零外部付费生产流量，按 `D-03` 拍板执行 **Staging 脱敏快照预检 + 4 表逻辑备份 + 三批连续编号 Forward-Only** 即可，造反向 SQL 回滚器纯属高危无用功。
4. **严禁扩写雅思、中学生（K12）或泛人文学科兼容逻辑**：`D7` 契约与 `symbolic-equivalence` / 408 C 字节码验算器 100% 为理工确定性推导定制，任何为兼容主观作文/口语而软化 `E2/E3` 账本准入的改动都会摧毁核心壁垒。
5. **严禁搞包管理器/构建器大迁徙（如 npm → pnpm/Bun、自研脚本 → Turborepo/Nx）或继续维护 Open-Core 抽取器**：上文第 3 章的 `tsconfig` `incremental` + 剥离 CI Python 寄生步骤 + 移除 `spikes/*` 只需改几十行配置就能拿走 85% 的提速收益；底层工具链大换血会引爆全仓 Docker/CI 锁文件雪崩。

### 5.4 防 AI 代码腐化的 5 条硬防线（可直接写入新版 `≤60` 行 `AGENTS.md`）

```markdown
## AI 研发反膨胀五条铁律（违反任一条 PR 直接打回）
1. **测试净零膨胀预算（Anti-Test-Bloat）**：全仓测试/源码比已超警戒线（1.16:1）。新增测试必须验证真实业务行为与边界失败；**严禁编写读取源码文本（`readFileSync`）、锁定 Prompt 字面措辞或重复 Mock 内部私有函数的脆弱测试**。每新增 100 行测试，优先在同模块清理或合并等量冗余旧测试。
2. **信任内部类型，只在物理边界设防（Anti-Over-Defense）**：仅在 HTTP 入参、环境变量、DB JSONB/外部文件、LLM/子进程输出处做 Schema 校验；内部已类型化函数之间直传，**严禁叠套防御性深拷贝、无故障依据的 fallback/retry、自造 hash/baseline/gate**。
3. **先查后写禁造轮子（Zero-Reinvention）**：新建任何工具函数、脚本、组件或路由前，必先用 `git grep -n`（或按需查 `graphify`）检索现有实现；`scripts/` 根目录冻结新增独立脚本，运维子命令统一挂入 `scripts/dx.mjs`。
4. **发布落差硬熔断（Ship-or-Freeze）**：主干 `feat/opening-release` 滞后线上生产 `>72h` 或未发已合入 PR `>15` 个时，自动冻结一切 `feat:` 新特性合入，全员转入发布排障与线上核验。
5. **楔子与表面积死锁（Wedge & Surface Lock）**：页面总数硬上限 `≤8` 页；唯一目标场景锁死「18+ 考研高数 + 计算机 408」；`epistemic` 高阶簇等 B 层冻结目录与 `docs/archive/**` 未经 Owner L2 显式解锁严禁触碰。
```

## 6. 立即执行的 7 天效率改造蓝图（Day 1 – Day 7）

### 6.1 七天精确到路径与命令的落地排期表

| Day | 改造事项 | 精确触达路径 / 执行命令 | 预计耗时 | 避坑红线 | 可验证提效指标 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Day 1** | **全仓冰封清场 + 规则换代（切入开发流 v3）** | ① 运行 4.1 节 `pwsh` 无损冷备脚本（生成 `full-repo-478-branches.bundle` + 18 棵脏树 patch/zip 至仓库外 `E:/Backups/`），清理 worktree 与死分支；<br>② 重写根 `AGENTS.md`（压至 `≤60` 行，对齐 `CORE.md`）；<br>③ `git mv docs/operations/agent-workflow.md docs/archive/2026-12/`，精简 `.agents/skills/aistudy-{autopilot,git-workflow}/SKILL.md` 废除 `integration/opening` 与 Opus 补审条款。 | 2.5 小时 | **必须先 `git bundle verify` 通过且核对 18 棵脏树补丁非空后**再跑 `git worktree remove --force`；绝不碰 `7ff0ee5a` 与 `adac01ea4` 提交对象。 | 本地分支 `478 → ≤2`；活跃 worktree `20 → 1`；规则阅读 Token 开销直降 **85%**。 |
| **Day 2** | **本地 `<10s` 极速内环硬改造** | ① `package.json`：移除 `"spikes/*"` workspace，更新 `package-lock.json`；<br>② `tsconfig.base.json` + 各包 `tsconfig.json`：开启 `incremental: true` 与 `.local/tsbuildinfo/`，新增 `tsconfig.tests.json`，改 `scripts/typecheck.mjs` 支持 `--jobs 4 --affected`；<br>③ `scripts/run-heavy.mjs`：`HERMES_HEAVY_MIN_FREE_MB` 降为 `384`，落地脱锁 `scripts/dx.mjs check:fast`；<br>④ `vitest.config.ts`：解锁本地多核 `maxWorkers`，剔除 `spikes/*` 与 `notion-pipeline`，隔离 `frozen-b-tier`。 | 3.5 小时 | `tsbuildinfo` 必须指入已被 Git 忽略的 `.local/tsbuildinfo/`，防止污染工作树触发脏树告警。 | 单文件改动运行 `node scripts/dx.mjs check:fast` 实测耗时 **`< 8s`**，2 棵 worktree 并发验证 **0 次 `exit 75`**。 |
| **Day 3** | **P0 生产拆弹预检 + 第一、二批迁移上线（`0108–0114`）** | ① 在隔离 Staging 库导入脱敏快照，实跑 `node scripts/migration-preflight-0108-0117.mjs`（PR `#559`），核实 `btree_gist` 扩展权限与 `0115` `opening_privacy_exclusions` 命中行数；<br>② 经 Owner L2 审批后，严格按连续编号执行 **Batch 1（`0108–0112`）** → 探针核验 `opening-readiness.mjs` → **Batch 2（`0113–0114`）**（确保 `0113` 建好 `v3_workspaces_id_owner_key` 唯一约束）。 | 4.0 小时 | **严禁跳号把 `0116` 排在 `0113` 前**（外键必炸）；**严禁临改任何已合入的 `0108–0117` SQL 文件**；严禁新增 `0118` 迁移。 | Staging 预检 100% 绿灯；生产库平稳推进至 `0114`，线上 P0 事故 = `0`。 |
| **Day 4** | **第三批迁移追平主干（`0115–0117`）+ CI 瘦身手术** | ① 低峰期排空生产 `opening_jobs` 队列，运行 `tsx scripts/opening-backup.ts` 逻辑备份 4 张核心表，经 Owner 审批上线 **Batch 3（`0115–0117`）**，生产正式追平主干！<br>② 修改 `.github/workflows/ci.yml` 与 `scripts/ci/checks.py`：剥离 `integration-shard` 内 Python/HF 预热步骤，8 Shards 缩至 3 Shards，接入四级 Path-Filter，摘除 Open-Core AST 门禁与 `browser-spikes`。 | 4.5 小时 | `0115` 含跨表 `DELETE`，执行前若预检命中非预期真实学习记录必须先停步核对；修改 `checks.py gate` 时确保与动态 skipped job 状态严格匹配，防死锁分支保护。 | **积压 `150+` PR 与 `10` 个迁移彻底清零**；前端单包 PR CI 耗时降至 **`≤ 6 min`**，全量 CI 降至 **`≤ 9.5 min`**。 |
| **Day 5** | **表面积大瘦身（38→≤8 页、砍连接器/杂包、收口 Docs/Scripts）** | ① `apps/web`：保留 8 个核心路由，其余 30 页切 301/折叠，精简 `next.config.mjs` `transpilePackages`；<br>② `apps/worker`：摘除 `dingtalk-*`/`imap-*`/`feishu-reminder.ts`；<br>③ 物理清理 `packages/senseweave`、`spikes/*`、`scripts/notion-meeting-pipeline/**`、`scripts/community-edition/**` 及对应 ~9.5 万行废测试；<br>④ 525 篇历史文档归入 `docs/archive/2026-12/`，立起 `PROJECT_CHARTER.md`（修正 18+ 与高数/408 口径）、`STATUS.md`、`DECISIONS.md`、`RUNBOOK_RELEASE.md`。 | 5.0 小时 | 派 2 个零重叠 `isolation: "worktree"` 子 Agent 并行推进（Web 路由收敛 ∥ Worker/Scripts 清理），每次合并后验证 `/try` 与 `/login` 核心链路不破。 | 活跃页面 `38 → ≤8`；`scripts/` `106 → ≤32`；活文档 `535 → 4`；日常活跃单测行数下降 **`>50%`**。 |
| **Day 6** | **`tutor-graph` 真接线修复 + 黄金漏斗端到端贯通** | ① 重构 `packages/ai/src/tutor-graph/runtime-bridge.ts:30-77`：移除内存即弃预算与 72h 锁，落地持久化 3 级提示阶梯 + `E1` 受助零权打标，默认静默 `0116` 弹窗；<br>② 编写唯一核心 Playwright Smoke `tests/e2e/kaoyan-golden-wedge.spec.ts` 接入 CI `e2e-golden-wedge`；<br>③ 周四/Day 6 发版窗口将瘦身与真接线版本一键无迁移直发生产。 | 4.0 小时 | 确保 `E0/E1` 受助作答必走 `gauss-hermite.ts:183-201` 的 `noEvidence` 短路，绝不污染独立掌握稳定性 $S$。 | 真实生产账号连跑 **10 次**「高数/408 PDF 解析 → 手写盲转录 → 确定性验算 → 复习入池」失败率 **`< 2%`**、P95 **`< 15s`**。 |
| **Day 7** | **卫生成果固化 + P1 考研种子实战就绪** | ① 在 `scripts/dx.mjs` 中固化 `hygiene` 与 `release:check`（>72h / >15 PR 熔断探针），配置周期 0-Token 巡检；<br>② 免费 `gemini-app` MCP（`Carbon`×`Neon`）对瘦身后的主干做一次全量死代码与安全边界复核，结果登记 `docs/RESEARCH_INDEX.md`；<br>③ 准备高数/408 首日体验题包，正式切入 P1（50–100 名外部真实考生招募）。 | 2.0 小时 | 0-Token 巡检严守 `CORE.md` §4：无越界时脚本直接退出码 0，绝不周期性唤醒付费大模型空转。 | `/try` 首题真实交互验算中位耗时 **`≤ 90s`**；仓库进入「周发 2 次、单次修改 `<10s` 反馈、零分支积压」稳态。 |

### 6.2 动工前必须由 Owner 拍板的 3 个取舍开关

在启动 Day 1 脚本前，只需确认以下 **3 个布尔级开关**（如无异议，直接回复“全部按默认执行”即可一键贯通）：

1. **开关 1：`spikes/*`（6 个实验包）与 `scripts/notion-meeting-pipeline/**`（30 个文件）的去留方式**
   - **推荐默认值（A - 彻底移出主仓）**：依赖 Day 1 的 `full-repo-478-branches.bundle` + `pre-cleanup-20261208` Git Tag 留底后，直接从主干 `git rm -rf` 物理删除（若后续个人仍需用 Notion 会议管线，单独导出为一个独立小仓库）。
   - **反面代价（若选 B - 留在仓库子目录只移出 workspaces）**：虽不占 `npm ci`，但仍持续污染全仓 `git grep`、Graphify 图谱节点与 AI 目录打包体积，且残留的未维护代码半年后必成幽灵包袱。

2. **开关 2：GitHub 分支保护（Branch Protection）与 `integration/opening` 双干线废除**
   - **推荐默认值（A - 单主干直合 + Required Checks 瘦身）**：立即废除 `integration/opening` 中转分支与 `Claude Opus 5.5 high` 后补审台账；GitHub 分支保护只锁唯一主干 `feat/opening-release`，Required Status Checks 仅保留汇总门禁 `lint-typecheck-test-build`（内部由 `checks.py gate` 动态适配四级 Path-Filter）与 `e2e-golden-wedge`。
   - **反面代价（若选 B - 保留 `integration/opening` 或在 GitHub 硬勾选全部 8 个旧 `integration-shard-1..8` 为必填项）**：任何被 Path-Filter 智能跳过的 Shard 在 GitHub 侧显示 `Skipped` 会卡死 PR 合并按钮，且每个低风险小修仍要被迫跑两遍全套 CI。

3. **开关 3：30 个非核心页面（如 `/opening/map`、`/opening/teachback`、雅思工作台）的处置粒度**
   - **推荐默认值（A - 路由 301 重定向 + 隐藏导航，保留底层纯领域函数不强删，仅删死 UI 胶水测试）**：在 `apps/web` 路由层一键 `307/301` 收口至 `/opening/agent` 与 `/opening/today`，保证考生只看到纯净的 `≤8` 页考研高数+408 漏斗，同时避免深挖跨层依赖引发 P0 期回归。
   - **反面代价（若选 B - 在 P0 期连根物理删除全部 30 个特性目录的底层 Service 与 DB 表引用）**：删除面将波及上百个交叉引用文件与历史 SQL 视图，极易把原本 1 天搞定的前端表面积止血拖成 1 周的重构泥潭。
