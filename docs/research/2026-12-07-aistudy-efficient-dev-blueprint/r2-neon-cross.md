<!--
- Model: 4 Neon
-->

---

## 1. 互评盲区与硬伤拆解

### 挑刺模型 A（Carbon）的 5 个具体硬伤与过度设计

1. **Windows `npm scripts` 语法直接报错 + `--affected` 漏检未提交改动（`r1-carbon.md` §3.2 改造 A、B）**
   - Carbon 在根 `package.json` 写入 `"typecheck:fast": "TYPECHECK_JOBS=4 HERMES_HEAVY_ENABLED=0 node scripts/typecheck.mjs --affected"`。这是 POSIX Shell 写法，在 Windows 默认的 `cmd.exe` / `pwsh` 下执行 `npm run typecheck:fast` 会直接抛出 `'TYPECHECK_JOBS' is not recognized`。
   - 其 `--affected` 仅基于 `git diff --name-only feat/opening-release...HEAD`，完全忽略本地**未提交的 staged/unstaged/untracked 改动**——开发者改完代码还没 commit 跑内环验证，直接零命中、假绿放行。
   - 同时 `tsconfig.base.json` 写了 `"incremental": true, "declaration": true, "noEmit": true`，在 `noEmit: true` 下 `declaration: true` 是纯废配置，属于典型没跑过就写进方案的纸面配置。

2. **把源码直出型内部包塞进 Next.js `serverExternalPackages`，会直接炸掉生产构建（`r1-carbon.md` §3.2 改造 C）**
   - Carbon 提议将 `@aistudy/database` 与 `@aistudy/ai` 从 `apps/web/next.config.mjs` 的 `transpilePackages` 移出，塞进 `serverExternalPackages`。
   - 对照 `dx-efficiency-dossier.md` §4 可知：本仓 `tsconfig.base.json` 设为 `"declaration": false, "noEmit": true`，且 `vitest.config.ts` 直接映射 `packages/database/src/index.ts` 与 `packages/ai/src/index.ts`——这两个包没有预编译 JS `dist/`，全靠 Next.js 通过 `transpilePackages` 转译 TS 源码。移入 `serverExternalPackages` 后，Node.js 运行时直接加载 `.ts` 入口会立刻 `ERR_UNKNOWN_FILE_EXTENSION` / `Cannot find module` 崩溃。

3. **Windows `pwsh` 清理脚本藏着 3 颗丢数据/中断雷（`r1-carbon.md` §4.1 第二步）**
   - `git diff --binary | Out-File -Encoding utf8` 会经由 PowerShell 管道改写换行符为 CRLF 并可能带 BOM，生成的 `.patch` 后续 `git apply` 直接 `corrupt patch` 报废（必须用 `git diff --output=` 原生落盘）。
   - `$untracked | ForEach-Object { Join-Path $wt $_ } | Compress-Archive` 在本仓必炸：`apps/web/src/app` 下大量 Next.js 动态路由目录含方括号 `[id]`，`Compress-Archive -Path` 会将其当通配符解析报错，且管道扁平化会把不同目录下的 `page.tsx` 压成同名文件冲突。
   - 未合入分支直接无条件 `git tag` 且开着 `$ErrorActionPreference = 'Stop'`，遇到重名 tag 或含特殊 ref 字符立刻半路崩盘。

4. **用新官僚替代旧官僚：强拆 `scripts/` 为 5 个子目录 + 造 `scripts/dx.mjs` 大管家（`r1-carbon.md` §4.1 第三步 & §4.2）**
   - Carbon 要求把 106 个 `scripts/` 按 `guards/`、`db/`、`ops/`、`qa/`、`ci/` 搬家重组，并新建 `scripts/dx.mjs` 统一 CLI（还要加“脚本加一删一制”和调线上 API 比对 `AISTUDY_COMMIT` 的自研熔断）。
   - `package.json`、`.github/workflows/ci.yml`、`scripts/verify-ci.mjs`、`vitest.config.ts`（`opening-test-db.mjs`）写死了大量根路径引用。强行搬家没有任何提速收益，反而引发全仓路径大重构，属于典型的为了目录审美制造维护债。

5. **无实测数据却把拍脑袋估算写成“实测”，且放开本地浏览器禁令（`r1-carbon.md` §2.1、§3.3、§3.5）**
   - `dx-efficiency-dossier.md` §6 的 `gh run list` 为空，全仓也没有各目录测试行数统计。Carbon 却在 §3.3 给出“第一刀砍 9.5 万行、第二刀免跑 12.5 万行、保留 18 万行”的精确假账，在 §3.5 把纯估算的“14–22 分钟 / 18–28 分钟”标成“改造前实测现状”。
   - §2.1 允许主控在本地跑无头 Playwright Smoke，违背 `AGENTS.md` 禁止 Agent 本地起浏览器的宿主机保命约束（Windows 下 Chromium 子进程残留和内存尖峰正是诱发 `run-heavy.mjs` 报 `exit 75` 的元凶之一）。

### 自我纠偏模型 B（Neon）的 3 个不足与可吸收自 Carbon 的更优解

1. **TypeScript `composite: true` + `emitDeclarationOnly: true` 改造过重，会在单日内引爆全仓编译雷（`r1-neon.md` §3.3）**
   - Neon 试图给所有 `packages/*` 开 `composite: true` 并改用 `tsc -b` 输出 `.d.ts`。在本仓当前无构建源码直出架构下，开启 `composite` 会立刻触发大量 `TS4023`（导出类型不可命名）和 `rootDir`/`references` 连锁报错，还会往源码树里吐 `.d.ts`。
   - **吸收 Carbon 并纠偏**：保持 `noEmit: true` 与 `declaration: false` 不变，仅开启 `"incremental": true` 并把 `tsBuildInfoFile` 指向已被 `.gitignore` 忽略的 `.local/tsbuildinfo/<pkg>.tsbuildinfo`。零 `.d.ts` 污染、零重构成本，10 分钟即可拿到增量缓存提速。

2. **Worktree 清理脚本只导出了未跟踪文件名清单，存在永久丢文件风险（`r1-neon.md` §4.1）**
   - Neon 的脚本只把 `git ls-files --others` 的路径写进了 `untracked.txt`，**没有把未跟踪文件实体拷走**，一旦执行 `git worktree remove --force`，18 棵脏树里新建未 `git add` 的代码会永久丢失；且漏掉了整仓 `git bundle` 兜底与 `7ff0ee5a` 生产基线 tag。
   - **吸收 Carbon 并加固**：先给 `7ff0ee5a` 打 `prod-baseline-0107` 永久 tag + 全仓 `git bundle create --all` + `git bundle verify`，再对每棵脏树用 `git diff --output=` 导补丁，并用保留目录结构的 `Copy-Item -LiteralPath` 完整拷走所有未跟踪文件。

3. **漏掉 `tests/integration` / `tests/contract` 类型检查盲区，且 `next.config.mjs` 跳过开关范围过宽（`r1-neon.md` §3.3）**
   - Neon 漏了把 `tests/integration/**/*.ts` 和 `tests/contract/**/*.ts` 补进类型检查（吸收 Carbon 的 `tsconfig.tests.json` 挂入 `package.json` `aistudy.typecheck.extraProjects`）。
   - Neon 提议在 `apps/web/next.config.mjs` 加 `|| process.env.CI === "true"` 来跳过 `next build` 内的 TS/ESLint，范围过宽——若某条路径跳过 `static-tooling` 会漏检。更优解是**零改动 `next.config.mjs`**，直接在 `.github/workflows/ci.yml` 的 `build` Job（令其 `needs: [changes, static-unit, static-tooling]`）中复用现有环境变量 `AISTUDY_RELEASE_VERIFIED_SHA: "1"`。

## 2. 核心分歧裁决表（`[DISPUTE]`）

| 分歧项 | Carbon 主张 | Neon 主张 | 实盘事实核验 | 终局裁决与理由 |
| :--- | :--- | :--- | :--- | :--- |
| **工作流瘦身程度** | 废除 `integration/opening` 与 Opus 队列，但允许主控跑本地无头 Playwright，并新增 `scripts/dx.mjs` 中央 CLI 与远程 API 熔断检查 | 废除双干线与 Opus 队列，保持禁止 Agent 本地跑浏览器，复用 `package.json` 原生命令入口 | `AGENTS.md` 明确浏览器验收归用户；宿主机内存紧张，多进程易撞 `run-heavy` 锁；新造大管家 CLI 是新增维护面 | **裁决：采用 Neon 极简路线（禁本地浏览器、不造 `dx.mjs` 大管家）**。`package.json` 直接挂最小增量脚本，E2E 跑在 CI 或由 Owner 发版前 5 分钟真机走查。 |
| **CI 与测试删减方式** | 物理删除 ~9.5 万行废测试；8 个集成 shard 缩至 3 个，把调用 Python 的 TS 测试塞进 `integration-parser`；`browser-spikes` 合并为单 Job `e2e-golden-wedge` | 先用 Vitest `unit-frozen` 隔离 B 层冻结测试；8 个集成 shard 缩至 4 个纯 Node + 1 个专属 Docling shard，剥离 8 次 Python 冷启；`browser-spikes-2` 迁入 Nightly | `ci.yml` 显示 8 个 `integration-shard-*` 全部重复跑 5 步 Python/HF 预热；`integration-parser` 本身不挂 PG/Redis/MinIO 服务；目前仓内 Browser E2E 独立文件为 `0` | **裁决：采用 Neon 分层隔离 + 剥离 Python 冷启**。先停血（`unit-frozen` + 4 路无 Python 集成 shard + 1 路专属 Docling shard + `build` 复用 `AISTUDY_RELEASE_VERIFIED_SHA=1`），物理删测试只在随业务清理 PR 顺手删，绝不在 Day 2–4 盲删引发回归。 |
| **TypeScript 提速改法** | `tsconfig.base.json` 开 `incremental: true` + `declaration: true` + `noEmit: true`；`typecheck.mjs` 默认 `jobs=4` + `--affected`（仅查 commit diff）；新增 `tsconfig.tests.json` | `tsconfig.base.json` 开 `incremental` + `composite: true`，各包改为 `emitDeclarationOnly: true` + `tsc -b`；`typecheck.mjs` 默认 `jobs=2` + `--changed` | 本仓全部内部包均为无构建源码直出（`noEmit: true`），`tsconfig.json` 甚至漏列了 `apps/web`；Windows 宿主机同时可能跑 2 棵 worktree | **裁决：折中收敛**。采用 **Carbon 的 `noEmit: true` + `incremental: true` + `.local/tsbuildinfo/` + `tsconfig.tests.json`**，结合 **Neon 的默认 `--jobs 2`（防 2 棵树并发把 CPU/内存打满）**，且 `--changed` 必须同时覆盖工作树未提交改动 + 分支提交改动。 |
| **分支与 Worktree 清理策略** | 打 `prod-baseline-0107` Tag + `git bundle --all` + 导出 patch 和 zip，随后一次性清空 19 棵 worktree 与 476 分支 | 导出脏树 `status/diff/untracked.txt` 清单，Dry-Run 删已合入分支，未合入分支打 `archive/` Tag，保留 `≤3` 棵树 | 当前 478 分支、20 worktree（18 脏），Vellum/Continuum 等含未提交修改；PowerShell 管道和 `Compress-Archive` 有编码/通配符坑 | **裁决：采用 Carbon 的全量 `bundle` + `prod-baseline-0107` 保险底座，修正为原生 `git diff --output=` + `Copy-Item -LiteralPath` 实文件备份**，先 Dry-Run 核验再清理，保留主干 1 棵树。 |
| **多 Agent 并发数与审查门禁** | 总并发 `≤3`（实现 `≤2` + 盲审 `≤1`）；Lane 0 阈值 `≤3` 文件免审，Lane 1 1 路异构审，Lane 2 双核异构审；严格 2 轮熔断 | 总并发 `≤3`（实现 `≤2` + 盲审 `≤1`）；Lane A 阈值 `≤5` 文件免审，Lane B 1 路异构审，Lane C 异构审；严格 2 轮熔断 | `CORE.md` 明确总并发 `≤3`、盲审 `≤2` 轮熔断；`aistudy-autopilot` 实盘经验已验证 `≤5` 文件由主控直修最高效 | **裁决：采用 Neon 阈值（微修 `≤5` 文件 / `≤150` 行主控直修免子 Agent），高危迁移车道加 Carbon 的“动工前先跑免费 `gemini-app` R1+R2 定稿”**。全部非微修 PR 统一 1 路异构盲审（仅拦 P0/P1，严格 2 轮熔断），拒绝双核串行叠床架屋。 |
| **后续迭代节拍** | 周二/周四双发版，周五设“负代码日（净删 ≥500 行）”，滞后 `>72h` 或 `>15 PR` 自动 Feature Freeze | 周二 17:00 / 周五 11:00 双发版，周三深水攻坚/减法，周四 18:00 冻结，滞后 `>72h` 或 `>15 PR` 自动 Feature Freeze | 线上滞后 150+ PR 的根因是周末/周五合入大 PR 后没人盯线上；强行要求每周净删 ≥500 行易沦为刷指标 | **裁决：采用周二 + 周四双发版（避开周五发版无人值守风险），保留周五“减熵与真样本校准日”（不设死板净删行数 KPI），保留 `>72h` 或 `>15 PR` 硬冻结红线**。 |

## 3. 去水收敛后的《AIstudy 高效开发操作系统 v3（终稿核心）》

### 3.1 人机协同三车道速查表

| 维度 | Lane 0：微修直通 | Lane 1：常规单包功能（占日常 ~80%） | Lane 2：高危契约与迁移 |
| :--- | :--- | :--- | :--- |
| **准入条件** | 文档、文案、样式、死代码/死测试清理、局部 Bug；**`≤5` 文件且净增删 `≤150` 行**，零契约/零迁移 | 单一 `apps/*` 或 `packages/*` 内聚功能；**`≤12` 文件且净增删 `≤800` 行**，不改 SQL 与跨包公开契约 | 触碰 `packages/database/migrations`、`packages/contracts`、鉴权/隐私/双账本零权、`model-gateway` 或跨包 `>300` 行 |
| **并发上限** | **0 子 Agent**（T3 主控当前树直修） | 全仓并发实现子 Agent **`≤2`**（文件集合物理零重叠，`isolation: "worktree"`） | **严格 = 1 唯一写者**（冻结同域其他写入） |
| **模型路由** | T3 主控直修 | 后端/判分/Worker：`gpt-6.2-sol` (`high`)；前端/UI/多模态：`gemini-4-neon` / `carbon` (`high`) | 先免费 `gemini-app` MCP（`Carbon`×`Neon` R1+R2 定稿）→ `gpt-6.2-sol` 实现（连败 2 次/锁序攻坚临升 `astra`，完事即降回） |
| **本地验证命令** | `npm run check:fast`（`<8s`，零锁） | `npm run check:fast` + 命中目录边界脚本（`<15s`） | `npm run check:fast` + 本地隔离 PG 迁移预检与对应 `integration` 单文件 |
| **盲审与熔断** | **免子 Agent 盲审**（主控自核 `git diff`） | Push Ready PR 并发 **1 路异构盲审**（`sol` ↔ `carbon/neon`，仅拦 P0/P1，**2 轮硬熔断**） | Push Ready PR 并发 **1 路异构盲审**（`sol`/`astra` ↔ `carbon`，仅拦 P0/P1，**2 轮硬熔断**） |
| **合入与发布** | 精确 Head CI 绿 → 主控 Squash 合入 `feat/opening-release` | 0 P0/P1 + CI 绿 → 主控 Squash 合入主干，随周二/周四窗口发布 | 0 P0/P1 + 全量 CI 绿 → 主控 Squash 合入主干；**含 SQL 迁移发布须 Owner L2 审批** |

### 3.2 本地 `<10s` 内环 + CI `<6min` 精确配置改造清单（最小增量，零大重构）

| 文件路径 | 精确最小改法（Windows `pwsh` / Linux 通用） | 解决的实盘病灶 |
| :--- | :--- | :--- |
| `tsconfig.base.json` | 仅新增 `"incremental": true`（保持 `"declaration": false`, `"noEmit": true` 不动）。 | 零报错开启 TS 增量缓存，不触发 `composite`/`TS4023` 重构雷。 |
| 各 `apps/*/tsconfig.json` & `packages/*/tsconfig.json` | 仅加 1 行 `"tsBuildInfoFile": "../../.local/tsbuildinfo/<pkg>.tsbuildinfo"`；根目录新增 `tsconfig.tests.json` 覆盖 `tests/{integration,contract}/**/*.ts` 并挂入 `package.json` 的 `aistudy.typecheck.extraProjects`。 | 缓存落在已忽略的 `.local/` 不污染工作树；同时堵上集成测试无类型检查盲区。 |
| `scripts/typecheck.mjs` | ① 新增 `--changed`（合并 `git diff origin/feat/opening-release...HEAD` + `git diff` + `git diff --cached` + `git ls-files --others --exclude-standard` 映射命中包及下游）、`--no-heavy` 两个 CLI 参数；② 默认并发从 `1` 改为 `2`；③ 传 `--no-heavy` 时跳过 `run-heavy.mjs` 重入。 | 彻底解决 Windows `npm scripts` 不能写 `ENV=1 cmd` 与漏检未提交改动的坑。 |
| `scripts/run-heavy.mjs` | ① 第 561 行 `HERMES_HEAVY_MIN_FREE_MB` 默认值 `1024 → 512`（对齐 500 MiB 实盘红线，消除 Windows Standby 假性 `exit 75`）；② 新增 `--lock-scope=db\|build` 参数分锁，隔离 PG 测试与 `next build`。 | 消除 2 棵 worktree 并发验证撞单槽锁报 `exit 75`。 |
| `package.json` | ① `workspaces` 删除 `"spikes/*"` 后跑 `npm install --package-lock-only`；② 新增脱锁内环脚本（纯 CLI 参数，无 POSIX 环境变量）：<br>`"typecheck:fast": "node scripts/typecheck.mjs --changed --jobs 2 --no-heavy"`<br>`"test:unit:fast": "vitest run --project unit --changed"`<br>`"check:fast": "node scripts/fast-check.mjs"`（内部串联改动文件 `eslint` + `typecheck:fast` + `test:unit:fast`）。 | 单次本地验证压至 `<8s`，2 棵树并发零锁冲突，且跨平台 100% 跑通。 |
| `vitest.config.ts` | ① 删除 `"spikes/*/vitest.config.ts"` 与 `notion-pipeline` project；② `maxWorkers: process.env.CI === "true" ? 4 : 2`（`handler`/`integration` 保持 `fileParallelism: false`）；③ 拆出 `unit-frozen` project，将 B 层冻结区单测（`epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`, `stage0-simulator`, `cartridge-compiler`, `diagnostic-placement`, `exam-forecast`）移入 `unit` 的 `exclude`。 | 解锁本地双核，PR 单测立砍 B 层冻结噪音，不盲删测试代码。 |
| `.github/workflows/ci.yml` & `scripts/ci/checks.py` | ① `checks.py classify` 从二元 `docs_only` 升级为路径标签：`docs_only`, `run_parser`, `run_integration`, `run_web`（仅改 `apps/web/src/features/**` 或 `packages/ui/**` 时 `run_parser=false`、`run_integration=false`），`checks.py gate` 按标签放行合理 `skipped` Job；<br>② **核心提速**：`integration-shard-1..8` 合并为 `integration-shard-1..4`，**彻底删掉这 4 个 Job 里的 `*setup-parser-python` / `*cache-parser-venv` / `*install-parser` / `*cache-parser-models` / `*prepare-parser-models` 5 步**；另设 1 个专属 `integration-docling`（仅 `run_parser == 'true'` 或涉 parser 桥接时跑）；<br>③ `build` Job 设 `needs: [changes, static-unit, static-tooling]` 并传 `AISTUDY_RELEASE_VERIFIED_SHA: "1"`（**零改 `next.config.mjs`**，直接跳过重复 `eslint`/`tsc`）；<br>④ 摘除 `static-tooling` 的 Open-Core AST 扫描；将 `unit-frozen` 与 `browser-spikes-2` 迁入 `nightly-qa.yml`。 | 消除 8 倍 Python/Docling 重复冷启与 `next build` 重复检查；前端/单包 PR CI 压至 `<6min`，全量 DB PR 压至 `~10min`。 |

### 3.3 仓库减熵与卫生铁律（零丢失一键清理 + 防复发）

#### 零丢失 `pwsh` 清场脚本（解决 BOM/CRLF 与 `[id]` 通配符坑）

```powershell
$ErrorActionPreference = 'Stop'
$BackupDir = "E:\Backups\aistudy-freeze-20261208"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

# 1. 锁定线上 0107 锚点与清理前主干锚点，并打全仓离线 bundle 兜底（覆盖全部 478 分支）
git tag -f prod-baseline-0107 7ff0ee5a
git tag -f pre-cleanup-20261208 adac01ea4
git push study-assistant-opening prod-baseline-0107 pre-cleanup-20261208
git bundle create "$BackupDir\full-repo-478-branches.bundle" --all
git bundle verify "$BackupDir\full-repo-478-branches.bundle"

# 2. 逐棵无损备份非主干 Worktree 的脏改（原生 --output 防 CRLF/BOM 破坏，LiteralPath 防 [id] 崩溃）
$MainRoot = (git rev-parse --show-toplevel).Replace('\', '/')
$Worktrees = git worktree list --porcelain | Where-Object { $_ -like "worktree *" } | ForEach-Object { $_.Substring(9).Replace('\', '/') }
foreach ($wt in $Worktrees) {
  if ($wt -eq $MainRoot) { continue }
  $slug = (Split-Path $wt -Leaf) -replace '[^a-zA-Z0-9._-]', '_'
  $dirty = git -C $wt status --porcelain
  if ($dirty) {
    $out = Join-Path $BackupDir "wt\$slug"
    New-Item -ItemType Directory -Force -Path $out | Out-Null
    git -C $wt status --short --branch | Set-Content -Encoding utf8 (Join-Path $out "status.txt")
    git -C $wt diff HEAD --binary --full-index --output=(Join-Path $out "tracked.patch")
    $untracked = git -C $wt ls-files --others --exclude-standard
    foreach ($rel in $untracked) {
      $src = Join-Path $wt $rel
      $dst = Join-Path (Join-Path $out "untracked") $rel
      New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
      Copy-Item -LiteralPath $src -Destination $dst -Force
    }
    Write-Host "[BACKED UP] $wt -> $out"
  }
}
# 人工抽检 $BackupDir\wt 非空后，再执行卸载：
# foreach ($wt in $Worktrees) { if ($wt -ne $MainRoot) { git worktree remove --force $wt } }
# git worktree prune

# 3. 批量删已 100% 合入主干的本地分支；未合入分支强制打 archive tag 后删分支
git branch --merged feat/opening-release | ForEach-Object { $_.Trim() } |
  Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' } |
  ForEach-Object { git branch -d $_ }

git branch --no-merged feat/opening-release | ForEach-Object { $_.Trim() } |
  Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' } |
  ForEach-Object {
    $tag = "archive/202612/$($_ -replace '[^a-zA-Z0-9._/-]', '-')"
    git tag -f $tag $_
    git branch -D $_
  }
git fetch study-assistant-opening --prune
```

#### 106 `scripts/` & 535 `docs/` 收口与 4 条防复发红线

- **`scripts/` 原地瘦身（不搞目录大搬家）**：物理移除 `scripts/notion-meeting-pipeline/**`（29 文件，迁出独立仓库）、`scripts/community-edition/**` + `export-community-edition.ts`（6 文件）、`scripts/local-dev-{flow,watch,worker}.mjs`（3 文件）、`scripts/check-senseweave-vendor.mjs`；其余在用脚本保持原路径不动，立减 ~40 文件且零破坏引用链。
- **`docs/` 3+1 活文档收口**：根目录仅留 `PROJECT_CHARTER.md`（18+ 考研高数+408 与 `≤8` 页真源，替代矛盾 `PRD.md`）、`STATUS.md`（生产/主干水位，≤120 行）、`DECISIONS.md`（已拍板与已否决账本）、`RESEARCH_INDEX.md`；其余 ~530 篇（含 42KB `agent-workflow.md`）一次性 `git mv` 入 `docs/archive/2026-12/`。
- **4 条防复发红线**：① GitHub 开启 `Automatically delete head branches`，分支寿命 `≤48h`；② 活跃 worktree 硬上限 `≤3` 棵，PR 合入同回合 `git worktree remove`；③ `scripts/` 根目录冻结新增散落 CLI，一次性脚本跑完即删；④ 除 `docs/research/YYYY-MM-DD-*.md` 外，禁止新建计划书/验收单，并在 `scripts/ci/checks.py` 禁止常规 PR 引用或修改 `docs/archive/**`。

### 3.4 新版瘦身 `AGENTS.md`（50 行，可直接覆盖根文件，与 `CORE.md` 零冲突）

```markdown
# AIstudy Repository Rules (Project-Specific Only)

Model routing, concurrency limits (<=3 subagents), 2-round blind-review circuit breaker, and `gemini-app` R1/R2 rules are governed exclusively by `~/.agents/rules/CORE.md`. Do not duplicate or override them here.

## 1. Product Wedge & Surface Lock
- Single target: 18+ Kaoyan Advanced Math + CS 408 (`docs/PROJECT_CHARTER.md`).
- Active web routes cap: <=8 core pages (`/try`, `/login`, `/opening/{today,agent,courses/[id]/study,review,library/[id],settings}`).
- Frozen B-tier (do not edit/unfreeze without Owner L2 approval): `epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`, `stage0-simulator`, `cartridge-compiler`, `diagnostic-placement`, `exam-forecast`.
- Active docs: only `docs/{PROJECT_CHARTER,STATUS,DECISIONS,RESEARCH_INDEX}.md`. Never edit or cite `docs/archive/**`.

## 2. Hard Architecture & Security Boundaries
- Follow `eslint.config.mjs` layering: `apps/web/src/app` calls services (never imports `@aistudy/database`/drivers directly); `packages/{domain,contracts,ui}` stay pure; in-app links use `TransitionLink`; all LLM calls go through `apps/worker/src/runtime/model-gateway.ts`.
- Dual-mastery zero-pollution: assisted attempts (`E0`/`E1`) must take the `noEvidence` short-circuit and never write to independent mastery stability.
- Trust boundaries only: validate HTTP inputs, env vars, external LLM/subprocess outputs, and untrusted JSONB/files. Do not add defensive deep clones, speculative fallbacks, or synthetic hash/baseline gates for typed internal calls.
- Public repo hygiene: never commit secrets, tokens, personal paths, or real user data. Never run `git reset --hard` or force-push; preserve user working-tree edits.

## 3. Git, PR & Release Discipline
- Single trunk: `feat/opening-release` on remote `study-assistant-opening`. No staging/integration branches.
- PR size cap: Lane 0 `<=5` files / `<=150` LOC (main thread direct fix, skip subagent); Lane 1 `<=12` files / `<=800` LOC.
- Ship-or-Freeze: if `feat/opening-release` lags production by `>72h` or `>15` PRs, freeze all `feat:` merges until deployed.
- Production deploys containing SQL migrations require explicit Owner approval. Never modify already-merged migrations or add `0118+` before `0108–0117` are live.

## 4. Local Verification & Anti-Bloat
- Fast inner loop (`<10s`, lock-free): `npm run check:fast` (or `npm run typecheck:fast` + `npm run test:unit:fast`).
- Full/DB checks (locked via `run-heavy.mjs`): `npm run test:handler`, `npm run test:integration`, `npm run build`.
- Browser rule: Agents never launch local Playwright/browsers; UI visual acceptance is owned by the user on real devices or CI.
- Anti-test-bloat: new PR test LOC must be `<=0.6x` new source LOC. Never write `readFileSync` source-text/prompt-freezing tests.
- Scripts rule: do not add standalone CLI scripts to `scripts/` root; delete one-off scripts after use.
```

## 4. 后续开发最佳实践：每周 5 天发版节拍 + 单卡模板 + Top5 做与不做

### 4.1 标准 5 天发版节拍（围绕 `0108–0117` 清淤、`38→≤8` 页瘦身、考研高数+408 单楔子）

```text
Mon 锁卡与外脑定调     Tue 发版窗口 #1        Wed 攻坚与减法日       Thu 发版窗口 #2        Fri 真样本校准与减熵
+------------------+  +------------------+  +------------------+  +------------------+  +------------------+
| 核 STATUS 水位   |  | 14:00 冻结主干   |  | 串行攻坚 Lane 2  |  | 14:00 冻结主干   |  | D7 金标盲审校准  |
| 锁本周 <=5 张卡  |->| Owner 5m 真机测  |->| (如 tutor-graph) |->| Owner 5m 真机测  |->| 跑 t3-hygiene.py |
| 复杂设计跑免费   |  | Forward-Only 上线|  | 并行砍旧页/死测  |  | Forward-Only 上线|  | 清理分支/worktree|
| gemini-app R1+R2 |  | (避开周五无人值守)|  | 严控 <=800行/PR  |  | 确保周末滞后=0h  |  | 更新 STATUS <=10行|
+------------------+  +------------------+  +------------------+  +------------------+  +------------------+
```

- **硬熔断**：`feat/opening-release` 滞后线上 `>72h` 或积压 `>15` 个 PR，自动冻结所有 `feat:` 合入，全员转排障上线。

### 4.2 子 Agent 任务卡模板（10 行，严格 `≤12` 行，确保一次过）

```markdown
### [TASK] <一句话用户可感知结果，如：落地 tutor-graph 持久化 3 级提示阶梯>
- 车道/模型：Lane 1 | `gpt-6.2-sol` (`high`) | `isolation: "worktree"` | Base: `feat/opening-release`
- 唯一可写：`packages/ai/src/tutor-graph/runtime-bridge.ts`, `apps/worker/src/jobs/tutor-turn.ts`
- 禁碰红线：禁改 `migrations/*`、`package-lock.json`、B 层 `epistemic/*`、其他页面路由
- 目标行为：从 DB 读写当前题提示级数（`0→1→2→3`），废除内存即弃 `createMinEntropyBudget` 与 72h 锁
- 核心不变量：`level >= 1` 严格标记 `E1` 走 `noEvidence` 短路，绝不污染独立掌握稳定性 S
- 必测反例：并发连点提示不越级跳步；第 4 次请求稳态停在 L3 且不报错
- 本地验证：`npm run check:fast` + `npx vitest run --project unit packages/ai/src/tutor-graph/runtime-bridge.test.ts`
- 体量预算：改动 `<=8` 文件、净增删 `<=500` 行；新增测试 `<=0.6x` 源码行，禁写源码文本冻结测试
- 交回格式：Ready PR 链接 + Commit SHA + 实跑命令与退出码 + 未验边界（严禁写长篇总结）
```

### 4.3 高 ROI 必做 Top 5 vs 低 ROI 严禁碰 Top 5

| 必须顺手做的高 ROI 重构 Top 5 | 严禁现在碰的低 ROI 陷阱 Top 5 |
| :--- | :--- |
| **1. 可见页 `38 → ≤8` 页 301 收口**：其余 30 页（`map`/`matrix`/`span`/`escalations`/`teachback`/雅思壳）统一 301 至 `/opening/agent` 或 `/opening/today` 并摘除导航入口，先减前端心智与回归面。 | **1. 合并 Vellum/Continuum 脏分支或换肤**：在 50 名真实考研生跑出 `≥30%` D14 留存前，主干 `v3` 为唯一视觉基座，严禁碰 `tailwind.css` 换肤。 |
| **2. 修复 `tutor-graph/runtime-bridge.ts` 假接线**：删掉内存即弃预算与 72h 锁，复用现有字段落地持久化 3 级提示，默认静默 `0116` 微探针弹窗。 | **2. 触碰或调参 B 层冻结引擎**：积累满 3,000 条真实跨日复测样本前，严禁碰 `epistemic` 高阶簇、`stage0-simulator`、`cartridge-compiler`、`diagnostic-placement`、`exam-forecast`。 |
| **3. `super-agent-router.ts` 正则切句改结构化 Tool Calling**：依托 `0117` `agent_runs` 底座，消除考生自然提问误路由。 | **3. 造 `0108–0117` 反向 Down-Migration 回滚基建**：零外部付费流量下只做脱敏 Staging 预检 + 4 表逻辑备份 + 三批 Forward-Only。 |
| **4. 物理摘除企业连接器与 `packages/senseweave`**：删 `dingtalk-*`/`imap-*`/`feishu-reminder.ts` 及 `senseweave`（75 文件 1 `src_ts`）和其在 `next.config.mjs` 的条目。 | **4. 维护 Open-Core 抽取管线或扩写雅思/K12**：战略已锁死闭源 18+ 考研高数+408，禁止为非目标人群写任何兼容分支或保留社区版 AST 扫描。 |
| **5. 5 套平行复习 API 收口至单一 `/opening/review` 服务**：围绕“3 分钟纠错+空心环 → 48h 无提示变式点亮实心章”收拢入口，顺手删重复制造的源码冻结单测。 | **5. 换包管理器/构建器或目录大搬家**：严禁现在搞 npm→pnpm、引入 Turborepo/Nx 或把 `scripts/` 拆成 5 个子目录大搬家。 |

## 5. Day 1 – Day 7 零返工执行排期 + 3 个 Owner 拍板开关

### 5.1 七天原子化执行排期表

| Day | 原子动作（每天 1~2 项） | 精确触达文件 / 命令 | 预期可测指标 |
| :--- | :--- | :--- | :--- |
| **Day 1** | ① 零丢失冰封清场（478 分支 + 20 worktree）；<br>② 规则换代切入 v3。 | ① 运行 §3.3 `pwsh` 脚本（先打 `prod-baseline-0107`、`git bundle verify` 与实文件备份，核验后再删 worktree/分支）；GitHub 开自动删分支；<br>② 用 §3.4 50 行草稿覆盖 `AGENTS.md`，`git mv docs/operations/agent-workflow.md docs/archive/2026-12/`，精简 `aistudy-autopilot/SKILL.md`。 | 本地分支 `478 → ≤2`；活跃 worktree `20 → 1`；`AGENTS.md` `≤60` 行；彻底废除 `integration/opening`。 |
| **Day 2** | 本地 `<10s` 极速内环硬改造。 | 按 §3.2 改动 `tsconfig.base.json`、各包 `tsconfig.json`、新增 `tsconfig.tests.json`、改 `scripts/typecheck.mjs`（`--changed --jobs 2 --no-heavy`）、`scripts/run-heavy.mjs`（`512MB` + `--lock-scope`）、`vitest.config.ts`（`maxWorkers: 2` + `unit-frozen`）、`package.json`（移出 `spikes/*` + 加 `check:fast`）。 | 单文件修改跑 `npm run check:fast` 实测 **`<8s`**；2 棵 worktree 并发预检 **`0` 次 `exit 75`**。 |
| **Day 3** | CI `<6min` 瘦身手术（先给后续发布清淤提速）。 | 升级 `scripts/ci/checks.py`（多路路径标签 + `gate` 动态豁免）；改 `.github/workflows/ci.yml`（8 shard 压至 4 无 Python shard + 1 专属 `integration-docling`；`build` 依赖静态检查并传 `AISTUDY_RELEASE_VERIFIED_SHA=1`；删 Open-Core 扫描）；`unit-frozen` 与 `browser-spikes-2` 迁入 `nightly-qa.yml`。 | 纯前端/单包 PR CI 实测 **`≤6 min`**；含 DB 高危 PR CI **`≤10 min`**；Runner 消耗直降 `>55%`。 |
| **Day 4** | Staging 预演 + 生产推进 Batch 1–2（`0108–0114`）。 | 脱敏 Staging 实跑 `node scripts/migration-preflight-0108-0117.mjs`，核实 `btree_gist` 与 `0115` 隐私表影响行数；经 Owner L2 审批，按连续编号上线 `0108–0112` → `opening-readiness.mjs` 探针 → `0113–0114`（严禁跳号把 `0116` 排在 `0113` 前）。 | Staging 预检 100% 绿；生产平稳推进至 `0114`，P0 事故 `= 0`。 |
| **Day 5** | 生产追平 Batch 3（`0115–0117`）+ Docs/Scripts 原地减熵。 | 低峰排空 `opening_jobs` + `tsx scripts/opening-backup.ts` 备份 4 表 → 审批上线 `0115–0117`；物理删除 `scripts/notion-meeting-pipeline/**`、`scripts/community-edition/**`、`scripts/local-dev-*.mjs`、`spikes/*`；530 篇旧文档 `git mv` 入 `docs/archive/2026-12/`，立起 3+1 活文档。 | **150+ PR 与 10 迁移积压清零（滞后 `= 0h`）**；活文档 `535 → 4`；`scripts/` 减负 `~40` 文件。 |
| **Day 6** | 表面积瘦身（`38→≤8` 页 + 摘除企业连接器与 `senseweave`）。 | 派 2 个零重叠 `worktree` 子 Agent 并行：① `apps/web` 保留 8 核心页、其余 30 页 301 重定向并精简导航；② `apps/worker` 删钉钉/IMAP/飞书连接器，删 `packages/senseweave` 并从 `next.config.mjs` `transpilePackages` 移除。 | 活跃页面 `38 → ≤8`；当日周四窗口无迁移直发生产；`/try` 首题交互中位耗时 `≤90s`。 |
| **Day 7** | `tutor-graph` 真接线修复 + 首批源码冻结单测清理 + 闭环验收。 | 重构 `packages/ai/src/tutor-graph/runtime-bridge.ts`（复用现表落地持久化 3 级提示，拆 72h 锁，静默 `0116` 弹窗）；`git grep "readFileSync"` 清理首批源码冻结伪单测；跑 `python ~/.agents/scripts/t3-hygiene.py` 验收并交付周复盘。 | 生产真账号连跑 10 次高数/408「拍题→盲转录→验算→入复习池」失败率 `<2%`；新流 v3 全链路跑通。 |

### 5.2 需要 Owner 拍板的 3 个二选一开关

1. **开关 1（Branch Protection 与单主干）**：立即废除 `integration/opening` 双干线与 Opus 后补审台账，GitHub 分支保护仅锁 `feat/opening-release` 且 Required Check 只勾选汇总门禁 `lint-typecheck-test-build`（由 `checks.py gate` 动态适配路径跳过）？
   - **推荐默认：选 A（开启）**。选 B（继续保留双干线或在 GitHub 硬勾选 8 个旧 shard）会导致路径过滤跳过的 shard 永久卡死 PR 合并按钮，且小修继续吃双倍 CI 税。
2. **开关 2（`spikes/*` 与 `scripts/notion-meeting-pipeline/**` 处置）**：依赖 Day 1 全仓 `bundle` + tag 兜底后直接从主仓 `git rm` 物理移除（Notion 会议工具如需自用另拆独立小仓），还是仅从 `workspaces` 移出但文件留在主仓？
   - **推荐默认：选 A（物理移出主仓）**。选 B 虽不拖 `npm ci`，但 30 个会议脚本和 6 个实验目录仍会持续污染 `git grep` 与 AI 上下文检索。
3. **开关 3（30 个非核心页面的删减粒度）**：在 P0 期先做前端路由 301 重定向 + 导航隐藏 + 删除其纯 UI 胶水测试，还是连根物理删除底层 30 套 Service 与 DB 引用？
   - **推荐默认：选 A（先路由 301 封口，底层不动）**。选 B 会牵动上百个跨层引用与历史 SQL 视图，极易把 1 天的表面积止血拖成 1 周的回归泥潭。
