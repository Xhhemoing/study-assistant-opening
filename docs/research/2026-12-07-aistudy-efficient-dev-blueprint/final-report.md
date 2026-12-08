# AIstudy 高效开发操作系统 v3：工程优化与后续开发执行蓝图（Carbon High × Neon High 双模型同题交叉终稿）

> **调研日期**：2026-12-07 | **代码库基线**：`feat/opening-release` (`adac01ea4`) | **执行方法**：严格遵循双模型同题必做 + 双向交叉互评铁律——`Carbon` (High) 与 `Neon` (High) 对完全相同的实盘遥测包执行 **R1 独立双盲剖析**，再互交全部内容执行 **R2 双向挑刺、实盘踩坑排雷与去水收敛**，最终形成本终稿。
>
> **原始过程文档**：[r1-carbon.md](./r1-carbon.md) · [r1-neon.md](./r1-neon.md) · [r2-carbon-cross.md](./r2-carbon-cross.md) · [r2-neon-cross.md](./r2-neon-cross.md)

---

## 一、核心定性：为什么 AIstudy 越写越慢、越改越重？

AIstudy 当前的核心矛盾不是“AI 写代码不够快”，而是**单人 + 多 AI Agent 团队套着一套面向大团队的旧流程枷锁，同时在未经清理的 478 分支、20 棵脏树、40.1 万行测试和 8 倍 Python 冷启 CI 上持续堆码却长期只合不发**。

### 七大研发效率真瓶颈（按实盘拖拽成本排序）

| 排名 | 效率瓶颈 | 实盘代码库铁证（`adac01ea4`） | 对每日研发吞吐的具体拖拽 | 治理优先级 |
| :---: | :--- | :--- | :--- | :---: |
| **1** | **CI 8 倍 Python/HF 冷启 + 重复全量检查** | `.github/workflows/ci.yml` 中 `integration-shard-1..8` 全部重复跑 5 步 Python/Docling 预热；`build` Job 未跳过 `next build` 内二次 `tsc/eslint`；`checks.py` 仅二元 `docs_only` | 纯改前端组件或单包逻辑也要陪跑 8 路 Python 环境 + DB 集成测试 + 二次全量构建，单次 PR 反馈漫长 | **P0** |
| **2** | **双规冲突与旧流程官僚税** | `docs/operations/agent-workflow.md`（42 KB）+ `AGENTS.md`（13.8 KB）仍强推 `integration/opening` 双干线、L/H/U 分类、Opus 后补审积压（`#448/#477/#499`）、5–8 伪车道，与宿主 `CORE.md`（总并发 ≤3、2 轮盲审熔断）直接冲突 | 每次开工浪费大量上下文 Token 读旧规；小改也走“开卡→双审→双干线→攒批提升”四段仪式，人类沦为传话筒 | **P0** |
| **3** | **只合不发的发布淤堵** | 生产停在 `7ff0ee5a`（迁移 `0107`），主干已至 `adac01ea4`（迁移 `0117`），积压 `150+` PR 与 10 个未上迁移 | 变更池越滚越大、越不敢发版；所有新功能都活在自嗨里，缺少真实用户反馈闭环 | **P0** |
| **4** | **本地内环缺增量脱锁 + `run-heavy` 误杀** | `tsconfig.base.json` 未开 `incremental`；`scripts/typecheck.mjs` 默认 `--jobs 1` 全量串行且嵌套 `run-heavy.mjs`；`HERMES_HEAVY_MIN_FREE_MB` 默认 `1024`（Windows Standby 缓存下频触发 `exit 75`） | 改一行代码等全仓验证，两棵 worktree 并行干活互撞机器级单锁报 `exit 75` | **P0** |
| **5** | **40.1 万行测试通胀（1.16:1 倒挂）** | 源码 2,171 文件（~34.6 万行）vs 测试 1,850 文件（~40.1 万行）；充斥冻结区 B 层测试、已下线页面胶水测试与 `readFileSync` 源码/文案冻结测试 | 每次精简业务或改文案都要连带修一堆“测试源码长相”的脆性假单测，拖慢迭代 | **P1** |
| **6** | **Git / Worktree / Scripts / Docs 严重熵增** | **478 个本地分支**、**20 棵 worktree（18 棵脏）**、**106 个 `scripts/**`**（含 29 个 Notion 会议脚本与社区版导出脚本）、**535 篇 `docs/**`**、6 个残留 `spikes/*` 与 75 文件 1 源码的 `packages/senseweave` | 污染 `git grep` 与 AI 上下文检索，拖慢 `npm ci` 与 TypeScript/Vitest 扫描，磁盘与心智双爆炸 | **P0** |
| **7** | **前端表面积与并行入口失控** | `apps/web` 占全仓 45.9%（1,846 文件 / 38 页 / 234 API / 46 特性目录 / 5 套平行复习 API），核心 `tutor-graph/runtime-bridge.ts` 却是内存即弃假接线 | AI 频繁误改错页面、重复造平行接口，高价值核心楔子（考研高数 + 408）被稀释 | **P1** |

---

## 二、R2 双模型互相排雷成果（为何必须双模型交叉）

R2 双向互审抓出了 **7 个如果直接按单模型 R1 执行必然踩爆的真实工程大坑**：

| 踩坑点 | 提出方（R1） | 揪错方（R2） | 实盘为什么必炸 | 终局收敛方案 |
| :--- | :---: | :---: | :--- | :--- |
| **`composite: true` + `emitDeclarationOnly`** | Neon | Carbon | 全仓均为无构建 `.ts` 源码直出（`noEmit: true`），`next.config.mjs` 跨 `rootDir` 引用；强开会原地往 `src/` 吐 `.d.ts` 并引爆 `TS4023` | `tsconfig.base.json` **仅加 `"incremental": true`**（保 `declaration: false, noEmit: true`），由 `typecheck.mjs` 统一注入 `--tsBuildInfoFile` 至 `.local/tsbuildinfo/` |
| **`declaration: true` + `noEmit: true` 与 POSIX 环境变量** | Carbon | Neon & Carbon 自纠 | TS 直接抛 `TS5053` 报错；`package.json` 写 `TYPECHECK_JOBS=4 node ...` 在 Windows `cmd/pwsh` 直接崩 | 全用纯 CLI 参数：`node scripts/typecheck.mjs --changed --jobs 2 --no-heavy` |
| **源码包移入 Next.js `serverExternalPackages`** | Carbon | Neon | `@aistudy/database` / `@aistudy/ai` 无预编译 `dist/`，移出 `transpilePackages` 后生产 Node 运行时直报 `.ts` 无法加载 | **撤回该改动**；仅物理删掉 `packages/senseweave` 后将其移出 `transpilePackages` |
| **`git diff \| Out-File`、`Compress-Archive` 与只存 `untracked.txt`** | 双方各自踩坑 | 双向互揪 | `Out-File` 改写 CRLF/BOM 毁坏 `.patch`；`Compress-Archive` 遇 Next.js `[id]` 方括号报错且拍平同名 `index.ts`；只存路径清单会物理删丢未跟踪源码 | 先 `git bundle create --all` + `verify` + `prod-baseline-0107` Tag，再用 `git diff --output=` 原生写字节 + `tar.exe -czf -C $wt -T`（或 `Copy-Item -LiteralPath`）实文件备份 |
| **`vitest --changed` 推送前 0 用例假绿** | Neon | Carbon | `git commit` 后不带基准的 `--changed` 变更集为空，跑 0 个测试直接返回成功 | 新建轻量 `scripts/fast-check.mjs`：合并 `origin/feat/opening-release...HEAD` + 工作区未提交/未跟踪文件，统一传给 `vitest related <files> --run --project unit --passWithNoTests` |
| **`run-heavy.mjs --lock-scope` 破坏参数转发契约** | Neon | Carbon | `run-heavy.mjs` 直接将 `process.argv.slice(2)` 透传给子命令 / `run-heavy.sh`，插自定义参数会打挂脚本 | **不动 `run-heavy.mjs` CLI**，仅将 `HERMES_HEAVY_MIN_FREE_MB` 默认值从 `1024` 调至 `512`（或 `384`）；轻内环通过 `--no-heavy` 直接脱锁 |
| **CI Path-Filter 撞 `checks.py gate` 死锁 + 先发版还是先改 CI** | 双方分歧 | 双向收敛 | `ci.yml` 的 `quality` 汇总门禁硬校验全部 Job 为 `success`，只加 `if:` 会令 PR 永久卡红；且 `adac01ea4` 已过现行 CI，应先清零 150+ PR 积压再动 CI | **Day 3–4 上午先发完 `0108–0117`**，Day 4 下午同步改 `ci.yml` + 升级 `checks.py gate` 放行合法 `skipped`，GitHub 分支保护只勾选单一汇总检查 `lint-typecheck-test-build` |

---

## 三、AIstudy 高效开发操作系统 v3（终稿核心）

### 3.1 人机协同三车道速查表（废除双干线、Opus 补审台账与伪 8 车道）

| 车道 | 准入条件 | 并发与模型路由 | 本地内环验证 | 盲审上限与 CI 门禁 | 合入与发布 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Lane 0：微修直通** | 文档/文案/样式/死代码与死测试清理/单点 Bug；**`≤5` 文件且净增删 `≤150` 行**，零契约/零 SQL | **0 子 Agent**；T3 主控当前树直修（盲审打回后的小修同样走此道） | `npm run check:fast`（`<8s`，零锁） | **免子 Agent 盲审**（主控自核 diff）；纯文档走 CI `docs`（`<1m`），代码走轻门禁 | 精确 Head CI 绿 → `gh pr merge --squash` 直入 `feat/opening-release` 并自动删分支 |
| **Lane 1：单包常规**（占日常 ~80%） | 单一 `apps/*` 或 `packages/*` 内聚切片；**`6–12` 文件且净增删 `≤800` 行**，不改 SQL/跨包契约 | **`1–2` 个**文件零重叠 `isolation: "worktree"` 子 Agent（后端 `gpt-6.2-sol`，前端 `gemini-4-neon/carbon`，均 `high`） | `npm run check:fast`（`<8s`）+ 命中目录边界检查（`<15s`） | Push Ready PR 并发 **1 路异构盲审**（仅拦 P0/P1，**2 轮硬熔断**）∥ 分层 CI（`<6m`） | 0 P0/P1 + CI 绿 → 主控 Squash 合入并立即 `git worktree remove`；随周二/四窗口发版 |
| **Lane 2：高危迁移与契约** | 触碰 `packages/database/migrations`、`packages/contracts`、双账本受助零权、`model-gateway`/鉴权 | **严格 = 1 唯一写者**；动工前先跑免费 `gemini-app`（`Carbon`×`Neon` R1+R2 定稿）；连败 2 次临升 `gpt-6.2-astra`，完事复位 | `check:fast` + 本地隔离库 `db:migrate` 与定向 `handler`/`integration` 单文件 | Push Ready PR 并发 **1 路异构审**（核心账本/迁移升双核，**均 2 轮硬熔断弹 ≤12 行卡**）∥ 全量 CI | 0 P0/P1 + 全量 CI 绿 → 合入主干；**含 SQL 迁移的生产部署必须经 Owner L2 审批** |

> **总并发硬上限**：严格对齐 `CORE.md`，活跃实现者 `≤2`、活跃盲审 `≤1`、总并发子 Agent `≤3`；Agent **严禁**在 Windows 本机起 Playwright/Chromium 浏览器（防内存尖峰与 `exit 75`），UI 真机验收归 Owner 发版前 5 分钟抽查 + 远端 CI。

---

### 3.2 本地 `<10s` 极速内环 + CI `<6min` 最小增量改造清单

不换包管理器（不折腾 pnpm/Turborepo），不改现有核心 npm 脚本名，只做 **6 处高 ROI 最小增量手术**：

1. **`tsconfig.base.json`**：仅新增 1 行 `"incremental": true`（保持 `"declaration": false, "noEmit": true`，**严禁**开 `composite`）。
2. **`scripts/typecheck.mjs` + `tsconfig.tests.json`**：
   - 新增 CLI 参数 `--changed`（同时扫描 `origin/feat/opening-release...HEAD` 提交改动 + 本地 staged/unstaged/untracked 改动，映射命中 workspace 及其直接下游包）与 `--no-heavy`（跳过 `run-heavy.mjs` 重入）；
   - 默认并发从 `1` 改为 `2`（支持 `--jobs N`）；
   - 在 `tscCommand` 中动态注入 `--tsBuildInfoFile .local/tsbuildinfo/<pkg>.tsbuildinfo`（无需手改 10+ 个子包 `tsconfig.json`，零 `.d.ts` 污染）；
   - 根目录补 `tsconfig.tests.json` 覆盖 `tests/{integration,contract}/**/*.ts` 并挂入 `package.json` `aistudy.typecheck.extraProjects`。
3. **`scripts/fast-check.mjs` + `package.json`**：
   - `package.json` 从 `workspaces` 移除 `"spikes/*"` 后跑 `npm install --package-lock-only`；
   - 新增 `"typecheck:fast": "node scripts/typecheck.mjs --changed --jobs 2 --no-heavy"` 与 `"check:fast": "node scripts/fast-check.mjs"`（纯 CLI 参数，Windows/Linux 通用）；
   - `fast-check.mjs`（~60 行）收集分支已提交 + 本地未提交的变更文件并集，并发执行：`eslint --cache <files>` + `typecheck:fast` + `npx vitest related <ts-files> --run --project unit --passWithNoTests`（彻底消除 `vitest --changed` commit 后 0 用例假绿）。
4. **`scripts/run-heavy.mjs`**：CLI 转发契约零改动，仅将第 561 行 `HERMES_HEAVY_MIN_FREE_MB` 默认值从 `1024` 调至 `512`（对齐 500 MiB 实盘红线，消除 Windows 11 Standby 缓存假性 `exit 75`）。
5. **`vitest.config.ts`**：
   - 删除 `"spikes/*/vitest.config.ts"` 与 `notion-pipeline` project；
   - `maxWorkers: process.env.CI === "true" ? 4 : 2`（`handler`/`integration` 保持 `fileParallelism: false`）；
   - 拆出 `unit-frozen` project，将 B 层冻结区测试（`epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`、`stage0-simulator`、`cartridge-compiler`、`diagnostic-placement`、`exam-forecast`）从日常 `unit` 剥离。
6. **`.github/workflows/ci.yml` + `scripts/ci/checks.py`**：
   - **最大一刀（砍 55%+ 算力浪费）**：`integration-shard-1..8` 收敛为 **`integration-shard-1..4`**（纯 Node，**彻底删除全部 5 步 Python/Docling/HF 模型预热**），仅对跨语言调 Python+DB 的极少数集成测试单列 1 个 `integration-docling` Job（仅 `run_parser == 'true'` 时触发）；
   - **零改 `next.config.mjs` 砍半构建时间**：CI `build` Job 设为 `needs: [changes, static-unit, static-tooling]` 并直接复用已有环境变量 `AISTUDY_RELEASE_VERIFIED_SHA: "1"` 跳过 `next build` 内二次 `tsc/eslint`；
   - **路径分层 + `gate` 同步放行**：`checks.py classify` 输出 `docs_only`、`run_parser`、`run_integration`、`run_web`（纯改 `apps/web/src/features/**` 或 `packages/ui/**` 时免跑 `integration-*`）；**同步升级 `checks.py gate`** 按输出标签放行合法 `skipped` Job，杜绝 Branch Protection 死锁；
   - 从 `static-tooling` 摘除 Open-Core 社区版 AST 扫描；`browser-spikes` 与 `browser-spikes-2` 合并为单 Job `e2e-golden-wedge`（专注高数+408 黄金漏斗）。

| 验证场景 | 改造前痛点 | 改造后目标（实测可核验） |
| :--- | :--- | :--- |
| **本地单文件修改内环** | 全量串行 `tsc` + 易撞 `run-heavy` `exit 75` | `npm run check:fast` 稳定 **`< 8s`**，双树并行 **0 次 `exit 75`** |
| **前端 / 单包常规 PR CI** | 陪跑 8 路 Python 冷启 + 全量 DB 集成 + 二次 `next build` 检查 | Path-Filter 跳集成与 Python + 跳过二次检查，压至 **`≤ 6 min`** |
| **含 SQL 迁移 / 全量 DB PR CI** | 8 路重复冷启 Python + 全量构建 | 4 路纯 Node 分片 + 按需 Docling，压至 **`≤ 10 min`** |

---

### 3.3 仓库减熵清场脚本与防复发铁律

#### 零丢失 `pwsh` 冰封清场脚本（已修复 CRLF/BOM、`[id]` 通配符、同名文件拍平与独立克隆盲区）

```powershell
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$BackupDir = "E:/Backups/aistudy-freeze-20261208"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

# 0. 若存在非 git worktree 挂载的独立旧克隆目录，先冷备
if (Test-Path "E:/Project/study-assistant/.git") {
  git -C "E:/Project/study-assistant" bundle create "$BackupDir/legacy-clone.bundle" --all
  git -C "E:/Project/study-assistant" diff HEAD --binary --full-index --output="$BackupDir/legacy-clone-dirty.patch"
}

# 1. 永久锁定 0107 生产锚点与清理前主干锚点，生成全仓 478 分支离线 bundle 并校验
git tag -f prod-baseline-0107 7ff0ee5a
git tag -f pre-cleanup-20261208 adac01ea4
git push study-assistant-opening prod-baseline-0107 pre-cleanup-20261208
git bundle create "$BackupDir/full-repo-478-branches.bundle" --all
git bundle verify "$BackupDir/full-repo-478-branches.bundle"
if ($LASTEXITCODE -ne 0) { throw "Bundle verify failed; aborting!" }

# 2. 逐棵无损导出非主干 Worktree 脏改（原生 --output 保字节，LiteralPath 拷贝保留目录树且免疫 [id] 方括号）
$MainRoot = [System.IO.Path]::GetFullPath((git rev-parse --show-toplevel))
$Idx = 0
$Worktrees = git worktree list --porcelain | Where-Object { $_ -like "worktree *" } | ForEach-Object { $_.Substring(9) }

foreach ($wt in $Worktrees) {
  if ([System.IO.Path]::GetFullPath($wt) -ieq $MainRoot) { continue }
  $Idx++
  $slug = "{0:D2}-{1}" -f $Idx, ((Split-Path $wt -Leaf) -replace '[^a-zA-Z0-9._-]', '_')
  $dirty = git -C $wt status --porcelain
  if ($dirty) {
    $out = Join-Path $BackupDir "wt/$slug"
    New-Item -ItemType Directory -Force -Path $out | Out-Null
    git -C $wt status --short --branch | Set-Content -Encoding utf8 (Join-Path $out "status.txt")
    git -C $wt diff HEAD --binary --full-index --output=(Join-Path $out "tracked.patch")
    $untracked = @(git -C $wt ls-files --others --exclude-standard)
    foreach ($rel in $untracked) {
      $src = Join-Path $wt $rel
      $dst = Join-Path (Join-Path $out "untracked") $rel
      New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
      Copy-Item -LiteralPath $src -Destination $dst -Force
    }
    Write-Host "[BACKED UP] $wt -> $out"
  }
}

# >>> 人工抽检 $BackupDir/wt 与 full-repo-478-branches.bundle 确认无误后，再取消下行注释执行清场 <<<
# foreach ($wt in $Worktrees) { if ([System.IO.Path]::GetFullPath($wt) -ine $MainRoot) { git worktree remove --force $wt } }
# git worktree prune
# git checkout feat/opening-release
# git branch --merged feat/opening-release | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' } | ForEach-Object { git branch -d $_ }
# git branch --no-merged feat/opening-release | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' } | ForEach-Object { $t = "archive/202612/" + ($_ -replace '[^a-zA-Z0-9._/-]', '-'); git tag -f $t $_; git branch -D $_ }
# git fetch study-assistant-opening --prune
```

#### Scripts 与 Docs 原地瘦身（不做无收益目录大搬家）

- **`scripts/` 原地删废（`106 → ~65`，不重排在用路径）**：物理移除 `scripts/notion-meeting-pipeline/**`（29 文件，需要则单拆个人小仓）、`scripts/community-edition/**` + `export-community-edition.ts`（6 文件）、`scripts/local-dev-{flow,watch,worker}.mjs`（3 文件）、`scripts/check-senseweave-vendor.mjs`；其余在用脚本原位保留，零破坏引用链。
- **`docs/` 锁死「4+1」活文档（`535 → 5`）**：根目录只保留 `PROJECT_CHARTER.md`（18+ 考研高数+408 与 `≤8` 页真源）、`STATUS.md`（生产/主干水位，`≤120` 行）、`DECISIONS.md`（拍板与否决账本）、`RESEARCH_INDEX.md`（调研索引）、`RUNBOOK_RELEASE.md`（发布手册）；其余 ~530 篇（含 42 KB `agent-workflow.md`）一次性 `git mv` 入 `docs/archive/2026-12/`。
- **4 条防复发红线**：① GitHub 开启 `Automatically delete head branches`，本地分支 `≤5`、特性分支寿命 `≤48h`；② 活跃 worktree 硬上限 `≤3` 棵（主干 1 + 临时子树 `≤2`），PR 合入同回合删除；③ `scripts/` 根目录冻结新增一次性 CLI；④ `checks.py` 拦截常规 PR 引用或修改 `docs/archive/**`。

---

### 3.4 新版瘦身 `AGENTS.md`（48 行，可直接整文件替换根文件）

```markdown
# AIstudy Repository Guardrails (Project-Specific Only)

Model routing, concurrency limits (<=3 subagents), 2-round blind-review circuit breaker, and `gemini-app` R1/R2 dual-model rules are governed exclusively by `~/.agents/rules/CORE.md`. Do not duplicate or override them here.

## 1. Product Wedge, Surface Cap & Living Docs
- Single target: 18+ Kaoyan Advanced Math + CS 408 (`docs/PROJECT_CHARTER.md`).
- Visible web routes cap: <=8 core pages (`/try`, `/login`, `/opening/{today,agent,courses/[id]/study,review,library/[id],settings}`). Never add parallel UI shells or themes.
- Frozen B-tier (do not edit without explicit Owner L2 approval): `epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`, `stage0-simulator`, `cartridge-compiler`, `diagnostic-placement`, `exam-forecast`.
- Living docs only: `docs/{PROJECT_CHARTER,STATUS,DECISIONS,RESEARCH_INDEX,RUNBOOK_RELEASE}.md` and `docs/research/YYYY-MM-DD-*.md`. Never edit or cite `docs/archive/**`.

## 2. Architecture & Security Boundaries
- Follow `eslint.config.mjs`: `packages/{domain,contracts,ui}` stay pure (no `@aistudy/database`/drivers/`server-only`); `apps/web/src/app/**` calls Application Services only; internal links use `TransitionLink`; all LLM calls go through `apps/worker/src/runtime/model-gateway.ts`.
- Dual-mastery zero-pollution: any assisted/hinted turn (`E0`/`E1`) must take the `noEvidence` short-circuit and never write to independent mastery stability.
- Trust boundaries only: validate HTTP inputs, env vars, external LLM/subprocess outputs, imported files, and untrusted JSONB. Never add defensive fallbacks, synthetic hash/baseline gates, or speculative abstractions for typed internal calls.
- Public repo hygiene: never commit secrets, personal paths, or real user data. Never run `git reset --hard` or force-push; preserve user working-tree edits.

## 3. Git, PR & Ship-or-Freeze Discipline
- Single trunk: `feat/opening-release` on remote `study-assistant-opening`. No staging/integration branches.
- PR size cap: Lane 0 `<=5` files / `<=150` LOC (main thread direct fix, 0 subagents); Lane 1 `<=12` files / `<=800` LOC.
- Ship-or-Freeze: if `feat/opening-release` lags production by `>72h` or `>15` merged PRs, freeze all `feat:` merges until deployed.
- Production deploys with SQL migrations require explicit Owner L2 approval. Never modify merged migrations or add `0118+` before `0108–0117` are live.

## 4. Fast Verification & Anti-Bloat Rules
- Default `<10s` lock-free inner loop: `npm run check:fast` (changed-file eslint + incremental `--changed --no-heavy` typecheck + `vitest related`).
- High-risk / DB checks: `npm run lint:boundary` + targeted `npx vitest run <file> --project handler` (or `integration`).
- Browser rule: Agents never launch local Playwright/browsers; visual acceptance stays with the user on real devices or CI.
- Anti-test-bloat: new PR test LOC `<=0.6x` new source LOC. Never write `readFileSync` source-text/prompt/doc-wording freezing tests.
- Scripts rule: never add one-off CLI files to `scripts/` root; keep active worktrees `<=3` and local branches `<=5`.
```

---

## 四、后续开发最佳实践：每周 5 天节拍、10 行任务卡与 Top 5 取舍

### 4.1 标准 5 天稳态发版节拍（周二 + 周四双发版，避开周五带险情过周末）

```text
[Mon 锁卡与外脑定调]    [Tue 发版窗口 #1]      [Wed 纵切攻坚与减法]   [Thu 发版窗口 #2]      [Fri 真样本校准与减熵]
 1. 核对 STATUS 水位     1. 14:00 冻结主干      1. 攻核心楔子纵切       1. 14:00 冻结主干      1. D7 真实样本盲审校准
 2. 复杂设计跑免费    -> 2. Owner 5m 真机测  -> 2. 并跑<=2个零重叠树 -> 2. Owner 5m 真机测  -> 2. 扫死码/readFileSync测试
    Gemini R1+R2 定稿    3. Forward-Only 上线   3. 当日 PR 当日合入     3. Forward-Only 上线   3. 跑 t3-hygiene 清孤儿树
 3. 锁本周 <=5 张薄卡                           (严控 <=800行/PR)       (确保进周末滞后=0h)    4. 更新 STATUS <=10 行
```

- **铁律熔断**：主干滞后线上 `>72h` 或未发已合入 PR `>15` 个，自动 `Feature Freeze`，清零发布积压前禁合一切 `feat:`。

### 4.2 高命中子 Agent 任务卡模板（固定 9 行，杜绝作文式派单）

```markdown
### [TASK] <一句话用户可感知结果：打通 tutor-graph 持久化 3 级提示阶梯并静默 0116 弹窗>
- 车道与隔离：Lane 1 | `gpt-6.2-sol` (`high`) | `isolation: "worktree"` | Base: `feat/opening-release`
- 唯一可写：`packages/ai/src/tutor-graph/**`, `apps/worker/src/jobs/tutor-*.ts`, `apps/web/src/features/opening/teaching/**`
- 禁碰红线：禁改 `migrations/*`、`package-lock.json`、B 层 `epistemic/*`、其他页面路由
- 目标契约：从 DB 读写会话 `hintLevel`（`0→1→2→3` 封顶），移除内存即弃 `createMinEntropyBudget` 与 72h 锁；`0116` 微探针默认静默
- 不变量与反例：`hintLevel >= 1` 严格标 `E1` 走 `noEvidence` 短路不污染稳定性 S；刷新或连点不跳级、不重置
- 本地验证：`npm run check:fast`（`<10s`）
- 体量预算：`<=8` 文件、净增删 `<=450` 行；新增测试 `<=0.6x` 源码行，禁写 `readFileSync` 源码冻结测试
- 交回格式：Ready PR 链接 + Head SHA + 实跑命令与退出码 + 未验边界（<=5 行）
```

### 4.3 高 ROI 必做 Top 5 vs 严禁现在碰的低 ROI 陷阱 Top 5

| 序号 | 必须顺手做的高 ROI 动作 Top 5 | 严禁现在碰的低 ROI 陷阱 Top 5 |
| :---: | :--- | :--- |
| **1** | **先清淤 `0108–0117` 三批次 Forward-Only 上线**（Staging 跑通 `#559` 预检 + 4 表备份，先把 150+ PR 推给活人） | **严禁造跨 10 个迁移的 Down-Migration 反向回滚器**（零付费流量期只走逻辑备份 + Forward-Only） |
| **2** | **前端可见路由 `38 → ≤8` 页 301 收口**（其余 30 页统一重定向至 `/opening/today` 或 `/opening/agent` 并摘除导航入口） | **严禁合并 Vellum / Continuum 脏分支或重写视觉体系**（未跑出 50 名考研生 `≥30%` D14 留存前死守主干 `v3`） |
| **3** | **打通 `tutor-graph/runtime-bridge.ts` 真持久化并静默 `0116`**（跨 `packages/ai` + `apps/worker` 落地 3 级提示与 `E1` 零权） | **严禁解冻或调参 B 层高阶算法簇**（攒满 3,000 条真实跨日复测样本前全部冻结） |
| **4** | **`super-agent-router.ts` 正则切句改结构化 Tool Calling**（依托 `0117` `agent_runs` 消除自然提问误路由） | **严禁扩写雅思/K12/泛学科逻辑或保留 Open-Core 抽取管线**（唯一楔子锁死 18+ 考研高数 + 408） |
| **5** | **拔除企业连接器（钉钉/飞书/IMAP）+ 删 `senseweave`/`spikes`/`notion` + 5 套复习入口合一** | **严禁换包管理器/构建器（npm→pnpm/Turborepo）或 `scripts/` 目录大搬家**，严禁在 `0117` 上线前新建 `0118+` 迁移 |

---

## 五、Day 1 – Day 7 零返工执行排期 + 3 个拍板开关

### 5.1 原子化 7 天排期（先清场提内环 → 先发版清淤 → 再瘦身 CI 与代码）

| Day | 原子改造动作 | 精确触达文件 / 命令 | 避坑红线 | 可测验收指标 |
| :---: | :--- | :--- | :--- | :--- |
| **Day 1** | **零丢失冰封清场 + 规则换代 v3** | 运行 §3.3 `pwsh` 脚本（先验 `bundle` 与实文件备份再卸树/删分支）；覆盖根 `AGENTS.md`（48 行）；`git mv docs/operations/agent-workflow.md docs/archive/2026-12/`；精简 `aistudy-{autopilot,git-workflow}/SKILL.md` | 必先确认 `git bundle verify` 返回 0 且 `wt/` 备份非空再删树；GitHub 开自动删分支 | 分支 `478 → ≤2`；worktree `20 → 1`；规则上下文降 **85%** |
| **Day 2** | **本地 `<10s` 脱锁极速内环** | 改 `tsconfig.base.json`（仅加 `incremental: true`）、`scripts/typecheck.mjs`（`--changed --jobs 2 --no-heavy` + `.local/tsbuildinfo`）、`tsconfig.tests.json`、`scripts/run-heavy.mjs`（`512MB`）、`vitest.config.ts`（`maxWorkers: 2` + `unit-frozen`）、`package.json`（摘 `spikes/*`）+ 新建 `scripts/fast-check.mjs` | 严禁加 `declaration: true` 或 `composite: true`；纯 CLI 参数禁 POSIX 环境变量 | 单文件修改 `npm run check:fast` **`< 8s`**；双树并发 **0 次 `exit 75`** |
| **Day 3** | **Staging 预演 + 生产上线 Batch 1–2（`0108–0114`）** | 脱敏 Staging 跑 `node scripts/migration-preflight-0108-0117.mjs`；Owner L2 审批后用已过现行 CI 的主干基线连续推进 `0108–0112` → `opening-readiness.mjs` → `0113–0114` | **先用现行 CI 已验基线发版，发完再改 CI**；严禁跳号把 `0116` 排在 `0113` 前 | Staging 全绿；生产稳推至 `0114`，P0 事故 `= 0` |
| **Day 4** | **上午：生产 Batch 3（`0115–0117`）清零积压；下午：CI `<6min` 手术** | 低峰排空 `opening_jobs` + `tsx scripts/opening-backup.ts` 备 4 表 → 审批上 `0115–0117`；下午改 `.github/workflows/ci.yml`（4 纯 Node shard + 1 按需 Docling；`build` 传 `AISTUDY_RELEASE_VERIFIED_SHA=1`）+ 同步升级 `scripts/ci/checks.py`（路径标签 + `gate` 放行 `skipped`） | `0115` 必先核对 `opening_privacy_exclusions` 影响行数；改跳过条件必须同步改 `checks.py gate` | **150+ PR 与 10 迁移积压归零（滞后 `= 0h`）**；常规 PR CI **`≤ 6min`** |
| **Day 5** | **杂包/废脚本/企业连接器清退 + Docs `535 → 5`** | `git rm -rf` 清 `spikes`、`packages/senseweave`（同步从 `next.config.mjs` `transpilePackages` 移除）、`scripts/notion-meeting-pipeline`、`scripts/community-edition`、`scripts/local-dev-*.mjs` 及 `apps/worker` 钉钉/飞书/IMAP 连接器；530 篇旧文档 `git mv` 入 `docs/archive/2026-12/` | 删 `senseweave` 后跑 1 次 `npm run build` 验证产物；保留现用 `scripts/` 路径不搬家 | `scripts/` 减负 `~40` 文件；活文档 `535 → 5` |
| **Day 6** | **并跑双树：`38→≤8` 页收口 + `tutor-graph` 真接线** | 派 2 个零重叠 worktree 子 Agent：① `apps/web` 保留 8 核心页、其余 30 页 301 重定向并删纯 UI 胶水测试；② 跨 `packages/ai` + `apps/worker` + `apps/web` 落地 `tutor-graph` 持久化 3 级提示并静默 `0116` | 严守 `E0/E1` 走 `noEvidence` 短路；严禁新增 `0118` 迁移；30 页底层服务暂不动 | 可见页 `38 → ≤8`；当日周四窗口无迁移直发生产 |
| **Day 7** | **`super-agent-router` 切 Tool Calling + 清首批源码冻结测试 + 复盘** | 用网关 Schema Tool Calling 替换 `super-agent-router.ts` 正则切句；`git grep "readFileSync"` 清理首批源码冻结伪单测；跑 `python ~/.agents/scripts/t3-hygiene.py` 验收集结 | Owner 真机实测 `/try` 首题「拍题→盲转录→符号验算→复习入池」闭环 | 线上滞后 **`= 0h`**；`/try` 首题中位耗时 **`≤ 90s`** |

### 5.2 动工前只需 Owner 一键拍板的 3 个开关

1. **开关 1 — 单主干与 Branch Protection**：废除 `integration/opening` 与 Opus 后补审台账，GitHub 分支保护只锁 `feat/opening-release` 且 Required Check 仅勾选汇总门禁 `lint-typecheck-test-build`？
   - **推荐默认：A（开启）**｜选 B 的代价：Path-Filter 跳过任何分片都会让 GitHub 合并按钮永久卡死，小修继续吃双倍 CI 税。
2. **开关 2 — 杂包与会议脚本处置**：在 Day 1 全仓 `bundle` + tag 兜底后，Day 5 从主干 `git rm` 物理移出 `spikes/*`、`packages/senseweave`、`scripts/notion-meeting-pipeline/**`、`scripts/community-edition/**`（Notion 工具如需自用另拆独立小仓）？
   - **推荐默认：A（物理移出）**｜选 B 的代价：继续污染 `git grep` 与 AI 上下文检索，维护债持续复利。
3. **开关 3 — 30 个非核心页的裁剪深度**：Day 6 先在路由层统一 301 重定向 + 摘除导航 + 删纯 UI 胶水测试，底层已上线服务与 DB 表暂原地不动？
   - **推荐默认：A（路由先封口）**｜选 B 的代价：连根拔底层会牵出上百个跨层引用与 SQL 视图，把 1 天的止血拖成 1 周的回归泥潭。
