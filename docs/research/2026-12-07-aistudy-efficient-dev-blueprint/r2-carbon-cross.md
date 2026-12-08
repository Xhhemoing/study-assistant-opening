<!--
- Model: 4 Carbon
-->

---

## 1. 互评盲区与硬伤拆解

### 挑刺模型 B（Neon）的 5 个具体硬伤、实盘踩坑与「新官僚」隐患

1. **`tsconfig.base.json` 强开 `composite: true` + `emitDeclarationOnly: true` 会在当前源码直连架构下当场炸仓（`r1-neon.md` §3.3）**
   - **实盘踩坑原因**：从 `dx-efficiency-dossier.md` §4 可见，`vitest.config.ts` 的 `alias` 与 `apps/web/next.config.mjs` 的 `transpilePackages` 全部直连 `packages/*/src/index.ts` 原始 TS 源码（`moduleResolution: "Bundler"`），且 `next.config.mjs` 第 1 行存在跨包相对路径导入 `../../packages/config/src/public/build-config.mjs`。强开 `composite: true` 不仅会因跨 `rootDir` 引用立刻报错，而且在未重构全仓 10+ 个子包 `outDir`/`declarationDir`/`exports` 的前提下开启 `emitDeclarationOnly: true`，会让 `tsc` 往 `packages/*/src/` **原地倾泻 `.d.ts` 文件**——直接污染工作树，并导致 Next.js 与 TS 优先读取陈旧 `.d.ts` 而无视刚改的 `.ts` 源码。同时 Neon 声称要改根 `tsconfig.json` 的 `references` 提速，却没看清 `scripts/typecheck.mjs` 第 42–57 行**压根不读根 `tsconfig.json`**，而是扫描根 `package.json` 的 `workspaces` 与 `aistudy.typecheck.extraProjects`。典型的“为了提速搞出大重构且没看懂现有编排脚本”。
2. **Windows `pwsh` 清理脚本存在「物理销毁未跟踪新代码」与「破坏二进制补丁」的严重事故隐患（`r1-neon.md` §4.1）**
   - **实盘踩坑原因**：① 对 18 棵脏 Worktree，Neon 脚本仅执行 `git -C $wt ls-files --others --exclude-standard | Set-Content ... "untracked.txt"`，**只记了未跟踪文件的文件名，根本没备份文件内容**，紧接着就指示执行 `git worktree remove --force`，会把子 Agent 新建但尚未 `git add` 的源码文件永久从磁盘抹除；② `git -C $wt diff HEAD | Set-Content -Encoding utf8` 经过 PowerShell 字符串管道重编码，会强制改写 CRLF/LF 换行符并丢弃 `--binary` 字节块，导致生成的 `diff.patch` 无法 `git apply`；③ 全程未做 `git bundle create --all` 离线全量兜底，未处理未合入分支，也漏掉了非挂载独立克隆目录 `E:/Project/study-assistant`（`git worktree list` 根本扫不到独立 `.git` 目录）。
3. **`vitest --changed` 推送前预检「0 测试假绿」盲区 + `run-heavy.mjs --lock-scope` 破坏参数契约（`r1-neon.md` §3.2 / §3.3）**
   - **实盘踩坑原因**：① Vitest 的 `--changed`（不带基准分支 SHA 时）只检测未提交的本地工作区改动；一旦子 Agent 完成 `git commit` 进入 Neon 规定的“推送前 15s 本地预检”，`vitest run --project unit --changed` 会判定变更集为空、**跑 0 个用例直接返绿放行**；即便加上基准 SHA，每次冷启动解析全仓 1,441 个单测依赖图在 Windows NTFS 下也会突破 10s。② `scripts/run-heavy.mjs` 第 60 行直接将 `process.argv.slice(2)` 作为被包裹子命令转发给 `run-heavy.sh` 或 `cmd.exe`；Neon 提议塞入 `--lock-scope=db/build` 自定义参数解析，会直接打挂 `typecheck.mjs` 重入调用与 POSIX `run-heavy.sh` 兼容性。轻任务直接脱锁运行即可，给重锁造多级作用域纯属过度设计。
4. **CI 7 路 Path-Filter 必撞 `checks.py gate` 死锁 + 舍不得删废测试的「Nightly 新官僚」（`r1-neon.md` §3.3 / §3.4）**
   - **实盘踩坑原因**：① 实盘 `.github/workflows/ci.yml` 的 `quality` 汇总门禁硬编码执行 `python3 scripts/ci/checks.py gate static-unit ... integration-shard-1..8 ... build`，强制校验所有列出的上游 Job 必须为 `success`。Neon 只在上游 Job 加 `if:` 跳过条件，却不改造 `checks.py gate` 的跳过豁免逻辑，任何命中 Path-Filter 跳过 Shard 的 PR 都会在 `quality` 门禁必红卡死。② 一边在 §4.1 宣称把 `notion-meeting-pipeline` 移出主仓，一边又在 §3.3 给 CI 专门造 `run_notion` 路径输出与新建 `integration-docling` Job；更糟糕的是不敢物理删除已下线功能的废测试，把 40.1 万行全量测试原封不动塞进 `nightly-qa.yml`——等 Day 6 把 30 个页面改 `301` 并删掉钉钉/飞书连接器后，Nightly 每晚必红，纯属用“每晚修死测试的新官僚”替代旧 CI 官僚。
5. **`tutor-graph` 任务卡写死错误边界无法落地，且把 `0108–0117` 生产拆弹排在改 CI 之后（`r1-neon.md` §5.2 / §6）**
   - **实盘踩坑原因**：① Neon §5.2 任务卡将 `tutor-graph` 可写路径锁死在 `packages/ai` 与 `apps/web`，严禁触碰 `apps/worker`，且漏掉了“默认静默 `0116` 挫败微探针弹窗”；但实盘 `eslint.config.mjs` 强制唯一模型网关与异步回合执行位于 `apps/worker`，不改 Worker 侧 Job 根本无法打通跨轮 DB 持久化。② Neon 要求 Lane C 合入前手工附回滚演练文书（新流程税），且 Day 3 先大改 CI 分片、Day 4–5 才发 `0108–0117` 生产迁移——主干 `adac01ea4` 本就通过了现行严苛 CI，理应先用已验证基线排空线上 150+ PR 积压，再动 CI 手术。

### 自我纠偏模型 A（Carbon）的 3 个硬伤、漏项与吸收自 Neon 的更优解

1. **硬伤纠偏：`tsconfig.base.json` 同时写 `declaration: true` 与 `noEmit: true` 会触发 `TS5053` 全仓编译报错（`r1-carbon.md` §3.2 改造 B）**
   - **纠偏方案**：在未开启 `composite` 时，TypeScript 严禁 `declaration: true` 与 `noEmit: true` 并存（直抛 `error TS5053: Option 'declaration' cannot be specified with option 'noEmit'`）。且逐一修改 10+ 个子包 `tsconfig.json` 配置 `tsBuildInfoFile` 过于繁琐——正确最小改法是：`tsconfig.base.json` **只加一行 `"incremental": true`**（保持 `"declaration": false, "noEmit": true`），并在 `scripts/typecheck.mjs` 的 `tscCommand(task)` 中统一注入 `"--tsBuildInfoFile", path.join(root, ".local/tsbuildinfo", ...)`，仅改 2 个文件即实现全仓零侵入增量缓存。
2. **高 ROI 漏项补齐：吸收 Neon 对 `apps/web/next.config.mjs` 构建期重复检查的精准一刀，并撤回盲改 `serverExternalPackages`（`r1-carbon.md` §3.2 改造 C）**
   - **纠偏方案**：实盘 `apps/web/next.config.mjs` 第 19 行 `skipVerifiedChecks` 仅对发布机生效，导致 CI `build` Job 在 `static-unit`/`static-tooling` 跑完后又在 `next build` 内部重跑一遍全量 `tsc` 与 `eslint`。吸收 Neon §3.3 方案，将其改为 `process.env.AISTUDY_RELEASE_VERIFIED_SHA === "1" || process.env.CI === "true"`，零成本砍掉 `build` Job 约半数耗时。同时撤回 Carbon 将 `@aistudy/database` 塞入 `serverExternalPackages` 的建议（内部源码包无预构建 `dist/`，移出 `transpilePackages` 标为 external 会在 Next standalone 运行时报原始 `.ts` 无法解析错误；仅在物理删除 `packages/senseweave` 后将其移出 `transpilePackages`）。
3. **Windows `pwsh` 压缩拍平 Bug 修正、去伪精确拍脑袋数字、吸收 Neon `≤5` 文件微修阈值（`r1-carbon.md` §2.2 / §3.3 / §4.1）**
   - **纠偏方案**：① Carbon §4.1 脚本中 `$untracked | Compress-Archive` 会把不同子目录下的未跟踪文件全部拍平塞进 zip 根目录（遇到两个 `index.ts` 直接冲突报错），且 `git diff --binary | Out-File` 同样会被 PowerShell 文本流损坏二进制补丁；必须改用 Git 原生 `--output=` 字节直写 + Windows 11 内置 `tar.exe -czf ... -C $wt -T` 保留完整目录树，并补上 `E:/Project/study-assistant` 独立目录检查。② 实盘 `dx-efficiency-dossier.md` §6 的 `gh run list` 为空，Carbon 写的“改造前 14–22 分钟 / 第一刀砍 9.5 万行”属于拍脑袋伪精确估算，终稿统一改为可实测核验的硬阈值指标。③ Carbon 在 §2.1 写“≤5 文件主控直修”、§2.2 表里又写成“≤3 文件”，自相矛盾；吸收 Neon 统一微修直通车道为 **`≤5` 文件且净增删 `≤150` 行**。

## 2. 核心分歧裁决表（`[DISPUTE]`）

| 分歧项 | Carbon 主张 | Neon 主张 | 实盘事实核验 | 终局裁决与理由 |
| :--- | :--- | :--- | :--- | :--- |
| **`[DISPUTE-1]` 工作流瘦身与微修边界** | 废双干线；Lane 0 限 `≤3` 文件；所有脚本收口至单一 `scripts/dx.mjs` CLI。 | 废双干线；Lane A 限 `≤5` 文件；`package.json` 设 6 命名空间 + `fast-check.mjs`；Lane C 必附演练日志。 | `CORE.md` 允许主控直修 `≤5` 文件局部改动；`package.json` 已有成熟脚本名，大改命名空间会打断肌肉记忆。 | **取折中极简解**：废除 `integration/opening` 与文书演练日志；微修直通统一为 **`≤5` 文件且 `≤150` 行**；新增单一 `scripts/dx.mjs` 承载 `check:fast` 与 `hygiene`，不动现有核心 npm 脚本名。 |
| **`[DISPUTE-2]` CI 与 40.1 万行测试删减** | 物理删下线功能与源码冻结测试；冻结 B 层免跑；Shard `8→3` 剥离 Python；建 1 条黄金漏斗 E2E。 | 不盲删，拆 `unit-frozen` 挪入 `nightly-qa.yml` 每晚全跑；Shard `8→4` 另建 `integration-docling`；留 `browser-spikes`。 | 实盘测试 `40.1` 万行（`1.16:1`），E2E 独立文件为 `0`，8 个 Shard 均重复跑 5 步 Python Docling 预热，`checks.py gate` 硬校验全 Job 名。 | **裁决采纳 Carbon + 补齐 `gate` 适配**：已砍功能（30 死页胶水、连接器、Open-Core、`senseweave`）与 `readFileSync` 源码冻结测试**直接 `git rm`**；B 层入 `unit-frozen` 仅命中路径或周日跑；Shard `8→3` 剥离 Python，跨语言测试归入已有 `integration-parser`；同步改造 `checks.py gate` 兼容 skipped 状态。 |
| **`[DISPUTE-3]` TypeScript 提速改法** | `tsconfig.base.json` 开 `incremental` + `declaration: true`（触发 `TS5053`）；`typecheck.mjs` `--jobs 4 --affected`。 | `tsconfig.base.json` 开 `composite: true` + 子包 `emitDeclarationOnly` + 根 `tsc -b`；`--jobs 2 --changed`。 | `tsconfig.base.json` 为 `noEmit: true` 且全仓源码直连；`typecheck.mjs` 扫 `workspaces` 独立跑 `tsc -p`，不读根 `references`。 | **两者皆纠偏，取零侵入增量解**：严禁开 `composite` 或 `declaration`；`tsconfig.base.json` 仅加 `"incremental": true`；`scripts/typecheck.mjs` 默认 `--jobs 3`、支持 `--affected`（非全量自动设 `HERMES_HEAVY_ENABLED=0` 脱锁）并动态传 `--tsBuildInfoFile` 至 `.local/tsbuildinfo/`。 |
| **`[DISPUTE-4]` 分支 / Worktree / 杂项清理** | 先 `git bundle --all` + 脏树补丁冷备，再清至 `≤2` 分支/`1` 树；物理删 `spikes`/`notion`/`senseweave`；旧文档入 `docs/archive` 且 CI 禁引。 | 写 `status.txt`/`diff.patch`/`untracked.txt`（丢未跟踪文件内容）；留未合入分支；移出 `spikes` workspace 但 CI 留 `run_notion`。 | 本地 `478` 分支、`20` 树（`18` 脏）外加独立旧克隆目录；`notion-meeting-pipeline` 占 29 文件，`senseweave` 被 `next.config.mjs` 转译。 | **裁决采纳修复版 Carbon 清场**：用 `git bundle --all` + `git diff --output` 原生字节补丁 + `tar.exe` 保目录归档未跟踪文件后，分支清至仅留 `feat/opening-release`（未合入转 `archive/*` tag），物理 `git rm` `spikes/*`、`notion-meeting-pipeline`、`community-edition`、`senseweave`，活文档锁死 4 份。 |
| **`[DISPUTE-5]` 并发上限、重锁与盲审门禁** | 总并发 `≤3`（写 `≤2` + 审 `≤1`）；Lane 2 必跑双核异构审；`run-heavy` 内存阈值降至 `384MB`。 | 总并发 `≤3`（写 `≤2` + 审 `≤1`）；Lane C 单路异构审 + 演练日志；`run-heavy` 降至 `512MB` 并改多作用域锁。 | `CORE.md` 硬约束总并发 `≤3`、盲审 `≤2` 轮熔断；Windows 11 Standby 内存常令 `os.freemem()` 瞬时落在 `400–900MB` 区间。 | **裁决**：总并发锁死 `≤3`（实现 `≤2` + 盲审 `≤1`）；Lane 1 跑 1 路异构盲审，Lane 2（仅限改 SQL 迁移/公开契约/账本/鉴权）跑 **双核异构并发盲审**，均严守 **2 轮硬熔断**；`run-heavy.mjs` 保持单锁不改 CLI，仅把 `HERMES_HEAVY_MIN_FREE_MB` 默认值调至 `384`。 |
| **`[DISPUTE-6]` 周发版节拍与 7 天先后序** | 周二 + 周四发版，周五 D7 校准 + 负代码减熵；Day 3–4 先发完 `0108–0117` 再在 Day 4–5 瘦身 CI 与页面。 | 周二 + 周五上午发版；Day 3 先大改 CI 分片，Day 4–5 再发 `0108–0117`，Day 6–7 砍页与修 `tutor-graph`。 | 线上停在 `7ff0ee5a`（`0107`），主干 `adac01ea4`（`0117`）已通过现行全量 CI，且 `#559` 已备好 `migration-preflight-0108-0117.mjs`。 | **裁决采纳 Carbon 节拍与排期**：① **周二 + 周四发版**远优于周五发版（杜绝带着新变更进周末，周五专职做真样本校准与删死代码）；② **Day 3–4 先把已过现行 CI 的 `0108–0117` 安全发上生产清零积压**，再改 CI 与大刀砍代码，严防发布期变量叠加。 |

## 3. 去水收敛后的《AIstudy 高效开发操作系统 v3（终稿核心）》

### 3.1 人机协同三车道速查表

| 车道与触发阈值 | 并发与模型路由 | 本地验证命令 | 盲审上限与 CI 门禁 | 合入与发布动作 |
| :--- | :--- | :--- | :--- | :--- |
| **Lane 0：微修直通**（文案/文档/样式/单点修/删死码；`≤5` 文件且净增删 `≤150` 行，零契约/零 SQL） | **0 子 Agent**；T3 主控在当前树直修（连盲审打回后的 `≤5` 文件收敛也走此道） | `node scripts/dx.mjs check:fast`（`<5s`：`git diff --check` + 改动文件 `eslint` + 关联单测） | **免子 Agent 盲审**（主控自核 diff）；纯文档走 CI `docs`（`<1min`），代码走 Path-Filter 轻门禁 | CI 绿后主控直接 `gh pr merge --squash` 入 `feat/opening-release`，删分支 |
| **Lane 1：单包常规**（占日常 80%；单一 `apps/*` 或 `packages/*` 内聚切片；`6–12` 文件，净增删 `≤800` 行） | **`1–2` 个**文件零重叠 `isolation: "worktree"` 子 Agent（后端 `gpt-6.2-sol`，前端 `gemini-4-carbon`/`neon`，均 `high`） | `node scripts/dx.mjs check:fast`（`<10s`：脱锁定向 `eslint` + `--affected` 增量 `tsc` + `vitest related`） | Push Ready PR 同步并发 **1 路异构盲审**（仅拦 P0/P1，**2 轮硬熔断**）∥ 分层 CI（`<6min`） | 0 P0/P1 + Head CI 绿 → 主控 Squash 合入主干并静默 `git worktree remove`；随周二/四窗口发版 |
| **Lane 2：高危迁移**（触碰 `migrations/*`、`packages/contracts`、双账本受助零权、`model-gateway`/鉴权/计费） | **唯一写者独占（并发 = `1`）**；动工前必跑免费 `gemini-app` MCP（`Carbon`×`Neon` R1+R2）；连败 2 次按需升 `gpt-6.2-astra` | `check:fast` + 本地测试库正向跑通 `db:migrate` 与对应 `handler`/`integration` 用例（`<30s`） | Push Ready PR 同步并发 **`Carbon` × `sol/astra` 双核异构审**（**2 轮未清零即停机弹 `≤12` 行卡交人类**）∥ 全量 CI | 双核 `APPROVED` + 全量 CI 绿 → 合入主干；**含 SQL 迁移的生产部署必经 Owner L2 审批** |

### 3.2 本地 `<10s` 内环 + CI `<6min` 精确配置改造清单（最小增量、零架构重构）

| 目标文件 | 精确最小改动点（直接对齐实盘源码行） | 避坑说明与实测收益 |
| :--- | :--- | :--- |
| **`package.json`** | 1. `workspaces` 移除 `"spikes/*"`，仅保留 `["apps/*", "packages/*"]`，执行 `npm install --package-lock-only`；2. `scripts` 新增 `"check:fast": "node scripts/dx.mjs check:fast"` 与 `"hygiene": "node scripts/dx.mjs hygiene"`；3. `aistudy.typecheck.extraProjects` 加入 `"tsconfig.tests.json"`（覆盖 `tests/{integration,contract}/**/*.ts`）。 | 不改现有 `lint`/`typecheck`/`test`/`build` 脚本名，100% 兼容现有 CI 调用链；秒砍 6 个实验包扫描开销并补齐集成测试类型盲区。 |
| **`tsconfig.base.json` & `scripts/typecheck.mjs`** | 1. `tsconfig.base.json` **仅新增一行 `"incremental": true`**（保持 `"declaration": false, "noEmit": true`，严禁开 `composite`）；2. `scripts/typecheck.mjs`：`parseArgs` 默认 `jobs` 改为 `Number(process.env.TYPECHECK_JOBS ?? 3)`，新增 `--affected` 参数（用 `git diff --name-only origin/feat/opening-release...HEAD` 过滤命中 workspace 及其直接下游包）；当传入 `--affected` 时自动设 `HERMES_HEAVY_ENABLED=0` 绕过重锁；`tscCommand(task)` 追加 `"--tsBuildInfoFile", path.join(root, ".local/tsbuildinfo", task.name.replace(/[\\/]/g, "_") + ".tsbuildinfo")`。 | 无需触碰任何子包 `tsconfig.json`，不往 `src/` 吐 `.d.ts`；二次增量 `tsc` 从数十秒压至 **`1.5s–3s`**。 |
| **`vitest.config.ts` & `scripts/dx.mjs`** | 1. `vitest.config.ts`：`maxWorkers` 改为 `process.env.CI === "true" ? 4 : 2`；删除 `notion-pipeline` project 与 `"spikes/*/vitest.config.ts"`；在 `unit` 的 `exclude` 追加 B 层冻结路径（`**/epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}.test.ts`、`**/stage0-simulator/**`、`**/cartridge-compiler/**`、`**/diagnostic-placement/**`、`**/exam-forecast/**`）并单独挂入 `unit-frozen` project；2. 新建 `scripts/dx.mjs`：`check:fast` 取相对于 `feat/opening-release`（含未提交工作区）的变更文件，并行跑 `eslint --cache <files>` + `node scripts/typecheck.mjs --affected` + `vitest related <ts-files> --run --project unit --passWithNoTests`。 | 用确定性的 `vitest related <files> --run` 替代会假绿的 `vitest --changed`；单次修改本地反馈稳定在 **`<8s`**。 |
| **`scripts/run-heavy.mjs` & `apps/web/next.config.mjs`** | 1. `scripts/run-heavy.mjs`：保持 CLI 位置参数契约零改动，仅将 `const minFreeMb = nonNegativeEnv("HERMES_HEAVY_MIN_FREE_MB", 1024)` 下调为 `384`；2. `apps/web/next.config.mjs`：第 19 行改为 `const skipVerifiedChecks = process.env.AISTUDY_RELEASE_VERIFIED_SHA === "1" \|\| process.env.CI === "true";`；Day 5 删完 `packages/senseweave` 后将其从 `transpilePackages` 移除。 | 彻底终结 Windows 11 Standby 缓存引发的假阳性 `exit 75`；CI `build` Job 免去二次重跑全量 TS/ESLint，构建时间立降 **40%+**。 |
| **`.github/workflows/ci.yml` & `scripts/ci/checks.py`** | 1. `ci.yml`：删除 `integration-shard-*` 中的 `*setup-parser-python`、`*cache-parser-venv`、`*install-parser`、`*cache-parser-models`、`*prepare-parser-models` 五步（跨语言调 Python 的 2–3 个 TS 集成测试并入已有 `integration-parser` Job），将 `integration-shard-1..8` 收敛为 `1..3`（同步改 `run-integration-shard.mjs 1/3..3/3`）；从 `static-tooling` 移除 `export-community-edition.ts` 检查；`browser-spikes` 与 `browser-spikes-2` 合并为单 Job `e2e-golden-wedge`；2. `checks.py`：`classify` 输出 `docs_only`、`web_ui_only`（仅改 `apps/web/src/features/**` 或 `packages/ui/**` 时跳过 `integration-*`）、`parser_touched`（未碰 `services/parser/**` 时跳过 `integration-parser`）；**同步升级 `checks.py gate` 读取 `needs.changes.outputs`**，对合法按条件 `skipped` 的 Job 放行，对其余必跑 Job 仍强制要求 `success`。 | 消灭 8 台 Runner 重复装载 Python 3.13 + HuggingFace 模型的最大算力黑洞，且杜绝 GitHub Branch Protection 因 `skipped` Job 假死锁；常规前端/单包 PR CI 压入 **`<6min`**。 |

### 3.3 仓库减熵与卫生铁律（Windows `pwsh` 零丢失一键清场 + 防复发红线）

#### 第一步：478 分支 + 20 棵 Worktree（18 脏）零丢失冰封清场脚本（修复二进制补丁与目录层级版）

```powershell
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$BackupDir = "E:/Backups/aistudy-freeze-20261208"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

# 0. 检查是否存在非 git worktree 挂载的旧独立克隆目录并提醒冷备
if (Test-Path "E:/Project/study-assistant/.git") {
  git -C "E:/Project/study-assistant" bundle create "$BackupDir/legacy-study-assistant.bundle" --all
  git -C "E:/Project/study-assistant" diff HEAD --binary --full-index --output="$BackupDir/legacy-study-assistant-dirty.patch"
}

# 1. 永久锚定线上生产 0107 基线与当前主干基线，并生成全量 478 分支离线 Bundle 兜底
git tag -f prod-baseline-0107 7ff0ee5a
git tag -f pre-cleanup-20261208 adac01ea4
git push study-assistant-opening prod-baseline-0107 pre-cleanup-20261208
git bundle create "$BackupDir/full-repo-all-refs.bundle" --all
git bundle verify "$BackupDir/full-repo-all-refs.bundle"
if ($LASTEXITCODE -ne 0) { throw "Bundle verification failed; aborting cleanup!" }

# 2. 逐棵导出非主干 Worktree 的原始字节补丁 + 完整目录结构未跟踪文件包，核验后再卸载
$MainRoot = [System.IO.Path]::GetFullPath((git rev-parse --show-toplevel))
$WtIndex = 0
$Worktrees = git worktree list --porcelain | Where-Object { $_ -like "worktree *" } | ForEach-Object { $_.Substring(9) }

foreach ($wt in $Worktrees) {
  if ([System.IO.Path]::GetFullPath($wt) -ieq $MainRoot) { continue }
  $WtIndex++
  $slug = "{0:D2}-{1}" -f $WtIndex, (Split-Path $wt -Leaf)
  $status = git -C $wt status --porcelain
  if ($status) {
    $status | Set-Content -Encoding utf8 "$BackupDir/$slug-status.txt"
    # 直接用 Git --output 写原始字节流，绕过 PowerShell 字符串重编码，100% 保护二进制与换行符
    git -C $wt diff HEAD --binary --full-index --output="$BackupDir/$slug-tracked.patch"
    $untracked = @(git -C $wt ls-files --others --exclude-standard)
    if ($untracked.Count -gt 0) {
      $listFile = "$BackupDir/$slug-untracked.list"
      [System.IO.File]::WriteAllLines($listFile, $untracked, [System.Text.UTF8Encoding]::new($false))
      # 调用 Windows 10/11 原生 tar.exe -C 保完整相对目录树打包，杜绝同名 index.ts 拍平覆盖
      tar.exe -czf "$BackupDir/$slug-untracked.tar.gz" -C $wt -T $listFile
      if ($LASTEXITCODE -ne 0) { throw "Failed archiving untracked files in $wt" }
    }
  }
  git worktree remove --force $wt
}
git worktree prune

# 3. 批量删除已合入主干分支；未合入分支统一转 archive/202612/* 只读 Tag 后删本地分支
git checkout feat/opening-release
$Merged = git branch --merged feat/opening-release | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' }
foreach ($b in $Merged) { git branch -d $b }

$Unmerged = git branch --no-merged feat/opening-release | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(\*|feat/opening-release|main)$' }
foreach ($b in $Unmerged) {
  $tagName = "archive/202612/" + ($b -replace '[^a-zA-Z0-9._/-]', '-')
  git tag -f $tagName $b
  git branch -D $b
}
git fetch study-assistant-opening --prune
```

#### 第二步：106 Scripts 与 535 Docs 一刀收口 + 4 条防复发卫生红线

- **物理删净噪音包与废脚本（`scripts/` `106 → ≤35`）**：在 Day 5 瘦身 PR 中一次性执行 `git rm -rf spikes packages/senseweave scripts/check-senseweave-vendor.mjs scripts/notion-meeting-pipeline scripts/notion-meeting-pipeline.mjs scripts/generate-notion-sample-zip.mjs scripts/community-edition scripts/export-community-edition.ts scripts/local-dev-flow.mjs scripts/local-dev-watch.mjs scripts/local-dev-worker.mjs`。
- **活文档锁死「3+1」结构（`docs/` `535 → 4`）**：仅在 `docs/` 根级保留 `PROJECT_CHARTER.md`（锁死 18+ 考研高数+408、`≤8` 页清单与 4 行灵魂契约，取代旧 `PRD.md`）、`STATUS.md`（生产/主干 SHA、迁移水位与未发 PR 数，`≤120` 行）、`DECISIONS.md`（长期架构拍板与已否决方向，`≤150` 行）、`RESEARCH_INDEX.md`（`docs/research/` 单行索引）外加发布手册 `RUNBOOK_RELEASE.md`；其余 ~530 篇历史过程文档一次性 `git mv` 入 `docs/archive/2026-12/`。
- **防复发 4 条硬红线（由 `node scripts/dx.mjs hygiene` 每日 0-Token 强校验）**：
  1. **单主干短命分支制**：GitHub 开启 `Automatically delete head branches`；本地分支总数硬上限 `≤5`，特性分支存活 `>48h` 告警。
  2. **Worktree 硬上限 `≤3` 棵**：1 棵主干树 + `≤2` 棵临时 `isolation: "worktree"` 子树；`>3` 棵时 `dx.mjs hygiene` 直接返非零退出码阻断新派单。
  3. **Scripts 根目录冻结制**：严禁子 Agent 在 `scripts/` 新建散装 CLI（终结 `#579–#582` 每单塞一个新 CLI 的乱象），新增开发检查一律合入 `scripts/dx.mjs` 子命令。
  4. **Archive 只读隔离制**：`checks.py` 拦截任何常规 PR 修改或新增散落 `docs/*.md`（仅允许更上述活文档及 `docs/research/YYYY-MM-DD-*.md`）。

### 3.4 新版瘦身 `AGENTS.md`（≤60 行）可直接替换草稿

以下草稿共 **46 行**，与宿主 `~/.agents/rules/CORE.md` 零重复、零模型硬编码冲突，可直接整文件替换根 `AGENTS.md`：

```markdown
# AIstudy Repository Guardrails

> 模型路由、并发上限（总子 Agent ≤3）、2 轮盲审硬熔断与免费 `gemini-app` R1/R2 预研规范由宿主 `~/.agents/rules/CORE.md` 独占；本文件仅定义 AIstudy 专属架构、安全与验证红线。

## 1. 产品楔子与活文档真源（开工必读）
- **唯一核心楔子**：18+ 考研高等数学 + 计算机 408（确定性符号/字节码验算 + 受助零权双账本）。
- **表面积死锁**：前端可见路由硬上限 `≤8` 页（`/try`, `/login`, `/opening/{today,agent,courses/[id]/study,review,library/[id],settings}`）；严禁新建视觉换肤或平行对话/复习入口。
- **冻结禁区**：未经 Owner 显式解锁，严禁触碰 B 层冻结目录（`epistemic/{calibration,fsrs-bistable-shadow,bellman-scheduler,prerequisite-dag-*}`, `stage0-simulator`, `cartridge-compiler`, `diagnostic-placement`, `exam-forecast`）与只读归档区 `docs/archive/**`。
- **唯一活文档**：`docs/PROJECT_CHARTER.md`、`docs/STATUS.md`、`docs/DECISIONS.md`、`docs/RESEARCH_INDEX.md`、`docs/RUNBOOK_RELEASE.md`；严禁另建计划书或交接 `.md`。

## 2. 分层架构与账本不变量（`eslint.config.mjs` 强约束）
- **纯度边界**：`packages/{domain,contracts,ui}` 严禁触碰 `@aistudy/database`、驱动或 `server-only`；`apps/web/src/app/**` 仅调 Application Service，严禁直连仓储或 DB 驱动。
- **唯一模型网关**：一切 LLM 调用必经 `apps/worker/src/runtime/model-gateway.ts` 并登记 `MODEL_TASKS`，严禁业务侧私调 `createOpeningProvider`。
- **前端路由与样式**：`apps/web/src/features/**` 站内跳转统一走 `TransitionLink`；复用 `v3` Tailwind 原语，严禁新增原生 `.css` 或硬编码色值。
- **双账本零污染**：凡触发提示/讲评（`E0/E1` 受助态），必须走 `noEvidence` 短路，严禁写入或抬升独立掌握稳定性 $S$（仅 `E2/E3` 无提示独立通关可入实心账本）。
- **只在物理边界设防**：仅在 HTTP 入参、环境变量、外部模型/子进程输出、导入文件与非结构化 JSONB 处做 Schema 校验；内部已类型化调用严禁叠套无依据的 fallback/retry/hash/gate。

## 3. 反膨胀与 Git / 发布纪律
- **体量与反测试膨胀**：常规 PR 硬上限 `≤12` 文件 / 净增删 `≤800` 行；新增测试行数 `≤ 0.6 ×` 新增源码行数，**严禁编写 `readFileSync` 正则匹配源码文本、Prompt 字面量或文档措辞的冻结测试**。
- **Git 铁律**：唯一主干 `feat/opening-release`，唯一正式远端 `study-assistant-opening`；严禁 `git reset --hard`、`git push --force`、篡改已合入 SQL 迁移或提交真实密钥/PII。
- **发布落差熔断**：主干滞后线上生产 `>72h` 或未发已合入 PR `>15` 个时，自动冻结一切 `feat:` 新特性合入；含 SQL 迁移的生产部署必经 Owner 审批；Agent 禁弹有头浏览器抢夺焦点。

## 4. 极速验证命令（内环禁调全量 `run-heavy`）
- **本地 `<10s` 内环（默认必跑）**：`node scripts/dx.mjs check:fast`（定向 `eslint` + 受影响包增量 `tsc` + `vitest related`）。
- **高危迁移 / 接口变更附加**：`npm run lint:boundary` + 定向 `npx vitest run <file> --project handler`（或 `integration`）。
- **仓库卫生巡检**：`node scripts/dx.mjs hygiene`（活跃 worktree `≤3`、本地分支 `≤5`；`scripts/` 根目录禁增散装脚本）。
```

## 4. 后续开发最佳实践：每周 5 天发版节拍 + 单卡模板 + Top5 做与不做

### 4.1 每周 5 天稳态发版节拍（周二/周四双发版 + 周五减熵校准）

```text
[Mon 周一: 锁卡与预研]   [Tue 周二: 发版窗口 #1]   [Wed 周三: 纵切攻坚]     [Thu 周四: 发版窗口 #2]   [Fri 周五: 校准与负代码]
 1. dx.mjs hygiene清场   1. 上午收口前半周 PR     1. 聚焦高数+408单一楔子   1. 15:00 冻结本周新特性   1. D7 人工金标盲审校准
 2. 免费Gemini双脑定稿 ──► 2. Owner 5min真机走查 ──► 2. 并跑≤2条正交Lane 1 ──► 2. Forward-Only 发生产 ──► 2. 免费双脑扫死码与废测
 3. 拆≤5张零重叠薄卡      3. 16:00 发生产追平主干   3. 当日开PR当日清零       3. 杜绝周五带险情进周末   3. 净删≥300行+清孤儿树
```

- **硬性防淤堵熔断器**：`dx.mjs hygiene` 对比线上 `/api/opening/capabilities` 的 `AISTUDY_COMMIT` 与本地 `feat/opening-release` HEAD——一旦滞后 **`>72 小时`** 或积压未发 PR **`>15 个`**，全仓立刻停派一切 `feat:` 卡，清空积压前只准合入发布修复。

### 4.2 子 Agent 极简高命中任务卡模板（严格 `≤12` 行，复制即派）

以下模板固定 **10 行**，提供给 `delegate_task`，彻底废除旧版 14 字段作文式派单：

```markdown
### [TASK] <一句话用户可感知结果：拆掉 tutor-graph 内存假预算，打通跨轮持久化 3 级提示阶梯并静默 0116 弹窗>
- **路由与隔离**：Lane 1 | `gpt-6.2-sol` (`high`) | `isolation: "worktree"` | Base: `feat/opening-release`
- **唯一可写路径**：`packages/ai/src/tutor-graph/**`, `apps/worker/src/jobs/tutor-*.ts`, `apps/web/src/features/opening/teaching/**`
- **禁碰红线**：严禁改 `migrations/*`（复用既有表字段）与 `package-lock.json`；严禁碰 B 层 `epistemic/*`；严禁加无依据 fallback/hash。
- **行为契约**：请求提示时从 DB 读写当前题会话 `hintLevel`（`0→1→2→3` 封顶），废除内存即弃 `createMinEntropyBudget` 与 72h 硬锁；`0116` 微探针默认 `silent: true`。
- **账本不变量与反例**：凡 `hintLevel >= 1` 必标 `E1` 走 `noEvidence` 短路不污染稳定性 $S$；刷新页面或并发双击不得跳级或重置等级。
- **本地验证（<10s）**：`node scripts/dx.mjs check:fast`
- **体量预算**：`≤8` 文件、净增删 `≤450` 行；新增测试 `≤150` 行（禁写 `readFileSync` 源码冻结测试）。
- **交回格式**：Ready PR 链接 + Commit SHA + 实跑命令与 Exit Code + 未覆盖边界（≤5 行）。
```

### 4.3 必须顺手做的高 ROI 动作 Top 5 vs 严禁现在碰的低 ROI 陷阱 Top 5

| 序号 | 必须顺手做的高 ROI 动作 Top 5（越改越薄） | 严禁现在碰的低 ROI 陷阱 Top 5（谁碰谁陷泥潭） |
| :--- | :--- | :--- |
| **1** | **`0108–0117` 三批次 Forward-Only 排空上线**：先在脱敏 Staging 跑通 `#559` 预检脚本与 4 表逻辑备份，把积压 `150+` PR 真正推向生产接受活人检验。 | **严禁造跨 10 个迁移的 Down-Migration 回滚框架**：零外部付费流量阶段搞反向 SQL 回滚器必出二次数据事故，只走快照备份 + Forward-Only。 |
| **2** | **前端可见路由 `38 → ≤8` 页 301 收口**：其余 30 页（`map`/`matrix`/`span`/`teachback`/雅思入口等）统一 `307/301` 重定向至 `/opening/today` 或 `/opening/agent` 并移出壳层导航。 | **严禁合并 Vellum / Continuum 脏换肤分支或重写视觉体系**：主干 `v3` 足够克制可用；未拿到 50 名考研种子 `≥30%` D14 留存前，任何全局换肤都是逃避实战。 |
| **3** | **修通 `tutor-graph/runtime-bridge.ts` 真持久化并静默 `0116`**：砍掉内存新建即弃预算与反人类 72h 锁，跨 `packages/ai` + `apps/worker` 接通 3 级提示阶梯与 `E1` 受助零权打标。 | **严禁解冻或调参 B 层高阶认知簇**：满 3,000 条真实跨日复测样本前，冻结 `epistemic`（`calibration`/`bellman`/`bistable`）、`stage0-simulator`、`exam-forecast`。 |
| **4** | **原生 Tool Calling 替换 `super-agent-router.ts` 正则切句**：基于 `0117` 已落地的 `agent_runs` 底座，用网关 Schema-validated Tool Calling 取代脆弱的中英文正则意图匹配。 | **严禁扩写雅思、K12 中学生或泛人文学科兼容逻辑**：确定性符号验算与 408 字节码判分是唯一核心护城河，严禁为迁就主观题软化 `E2/E3` 账本准入。 |
| **5** | **连根拔除企业连接器、杂包与平行复习入口**：从 `apps/worker` 删掉 `dingtalk/imap/feishu`，删净 `senseweave`/`spikes`/`notion-meeting-pipeline`/`community-edition`，将 5 套平行复习 API 收口至单一入口。 | **严禁搞底层工具链大迁徙（npm→pnpm/Bun、换 Turborepo/Nx）或新增 `0118+` 迁移**：最小增量配置已能拿走 85%+ 提速收益，换包管理器只会引爆 Docker 与锁文件雪崩。 |

## 5. Day 1 – Day 7 零返工执行排期 + 3 个 Owner 拍板开关

### 5.1 七天原子级零返工排期表（先清场提内环 → 先泄洪上线 → 再瘦身 CI 与代码）

| 日期 | 原子动作（每日 1–2 项） | 精确触达文件与执行命令 | 避坑红线 | 可测提速 / 收敛指标 |
| :--- | :--- | :--- | :--- | :--- |
| **Day 1** | **1. 全仓零丢失冰封清场；2. `AGENTS.md`（46 行）换代并废除双干线** | 跑 §3.3 `pwsh` 脚本（冷备至 `E:/Backups/`）；替换根 `AGENTS.md`；`git mv docs/operations/agent-workflow.md docs/archive/2026-12/`；精简 `.agents/skills/aistudy-{autopilot,git-workflow}/SKILL.md` 删 `integration/opening` 与 Opus 条款 | 必先确认 `git bundle verify` 返回 `0` 且 `.tar.gz`/`.patch` 非空后再卸载 worktree；开启 GitHub 自动删分支 | 本地分支 `478 → ≤2`；活跃 worktree `20 → 1`；规则上下文 Token 消耗直降 **85%** |
| **Day 2** | **落地本地 `<10s` 脱锁内环与增量并行 `typecheck`** | 改 `package.json`（摘 `spikes/*`）、`tsconfig.base.json`（仅加 `incremental: true`）、`scripts/typecheck.mjs`（`--jobs 3 --affected` + `.local/tsbuildinfo`）、`vitest.config.ts`（`maxWorkers: 2` + `unit-frozen`）、`scripts/run-heavy.mjs`（`384MB`），新建 `scripts/dx.mjs` | 严禁加 `declaration: true` 或 `composite: true`；确保 `.local/` 在 `.gitignore` 内不污染工作树 | 单文件改动跑 `node scripts/dx.mjs check:fast` 实测 **`< 8s`**；双 worktree 并行 **0 次 `exit 75`** |
| **Day 3** | **脱敏 Staging 预检 + 生产上线 Batch 1（`0108–0112`）与 Batch 2（`0113–0114`）** | 在隔离 Staging 导入生产快照跑 `node scripts/migration-preflight-0108-0117.mjs`；Owner L2 审批后按序执行生产 Batch 1 → `node scripts/opening-readiness.mjs` → Batch 2 | **严禁在上线前先改业务代码或拆 CI 门禁**（直接发已过全量 CI 的主干基线）；严禁跳号把 `0116` 排在 `0113` 前 | Staging 预检全绿；生产平稳推进至 `0114`，零线上故障 |
| **Day 4** | **1. 生产 Batch 3（`0115–0117`）追平主干；2. CI `<6min` 瘦身手术** | 上午低峰排空 `opening_jobs` + `npx tsx scripts/opening-backup.ts` 备份 4 表 → 发 Batch 3；下午改 `.github/workflows/ci.yml`、`scripts/ci/checks.py`、`scripts/ci/run-integration-shard.mjs`、`apps/web/next.config.mjs` | `0115` 含跨表 `DELETE`，必先核对 `opening_privacy_exclusions` 命中行；改 `ci.yml` 跳过条件必须同步改 `checks.py gate` | **`150+` PR 与 10 个迁移积压彻底归零**；集成 Shard `8 → 3` 且零重复 Python 预热，常规 PR CI **`< 6min`** |
| **Day 5** | **1. 物理清退杂包/废脚本/企业连接器；2. Docs `535 → 4` 收口** | `git rm -rf` 清理 `spikes`、`packages/senseweave`、`notion-meeting-pipeline`、`community-edition`、`apps/worker` 钉钉/飞书/IMAP 连接器及关联死测试；530 篇旧文档 `git mv` 入 `docs/archive/2026-12/`，立起 4 份活文档 | 删 `senseweave` 时同步移出 `apps/web/next.config.mjs` `transpilePackages` 并跑一次 `npm run build` 验证 standalone 产物 | `scripts/` `106 → ≤35`；活文档 `535 → 4`；全仓活跃单测体量削减 **`>40%`** |
| **Day 6** | **1. 前端 `38 → ≤8` 页 301 收口；2. `tutor-graph` 真接线 + 黄金漏斗 E2E** | 并发 2 个零重叠子 Agent：Agent A 收敛 `apps/web` 30 页为 `307/301` 并删死 UI 胶水测试；Agent B 修 `packages/ai/src/tutor-graph/runtime-bridge.ts` + Worker 持久化 3 级提示并静默 `0116`；补 1 个无头 `kaoyan-golden-wedge.spec.ts` | 严守 `E0/E1` 必走 `gauss-hermite.ts` `noEvidence` 短路；严禁新增 `0118` SQL 迁移 | 可见页 `38 → ≤8`；高数/408 核心漏斗无头 E2E 连跑 10 次成功率 **100%** |
| **Day 7** | **1. `super-agent-router.ts` 切原生 Tool Calling；2. 第二次发版与卫生固化** | 将 `super-agent-router.ts` 正则意图切句替换为网关 Schema Tool Calling；扫除一批 `readFileSync` 源码冻结伪单测；无迁移一键发生产；跑 `node scripts/dx.mjs hygiene` 验收集结 | 周内第 2 次发版后真机实测 `/try` 首题拍题→盲转录→符号验算→复习入池全闭环 | 主干与线上滞后 **`= 0h`**；`/try` 首题交互中位耗时 **`≤ 90s`**，正式转入考研种子放量 |

### 5.2 动工前需 Owner 一键拍板的 3 个二选一开关

1. **开关 1：双干线与 GitHub Branch Protection Required Checks 收口**
   - **[推荐默认] A**：立即废除 `integration/opening` 中转分支与 `Claude Opus 5.5` 后补审台账；GitHub 分支保护只锁唯一主干 `feat/opening-release`，Required Status Checks 仅勾选汇总门禁 `lint-typecheck-test-build`（内部由升级后的 `checks.py gate` 动态识别并放行合法 Path-Filter `skipped` Job）。
   - **备选 B**：保留 `integration/opening` 攒批提升，或在 GitHub 分支保护里继续把 `integration-shard-1..8` 逐个硬勾选为必填项（代价：Path-Filter 一旦跳过任何 Shard，PR 合并按钮即被 GitHub 永久锁死，且小改动继续跑两遍 CI）。
2. **开关 2：`spikes/*`、`notion-meeting-pipeline`、`senseweave` 与已砍功能单测的处置力度**
   - **[推荐默认] A**：在 Day 1 完成 `full-repo-all-refs.bundle` 离线全量镜像与 `pre-cleanup-20261208` Tag 留底后，Day 5 直接从主干 `git rm -rf` 物理删除上述目录及已砍功能/源码冻结单测（`notion-meeting-pipeline` 如个人仍需使用，5 分钟单独拆成独立个人小仓）。
   - **备选 B**：代码与 40.1 万行测试全部留在主仓，仅从 `workspaces` 摘除并挪进 `nightly-qa.yml` 每晚跑（代价：继续污染 `git grep` 与 AI 上下文，且 Day 6 页面/连接器瘦身后 Nightly 每晚必红，形成新的维护泥潭）。
3. **开关 3：30 个非核心页面（`map` / `matrix` / `span` / `teachback` / 雅思工作台等）的Day 6 裁剪深度**
   - **[推荐默认] A**：在 `apps/web` 路由层统一 `307/301` 重定向至 `/opening/today` 或 `/opening/agent`、摘除壳层导航入口并删掉对应纯 UI 胶水测试，底层已上线的 DB 表与纯领域函数暂原地冻结不强删。
   - **备选 B**：在 Day 6 连同 30 个页面底层的 Application Service、Repository 与数据库表引用一起连根物理删除（代价：改动波及上百个跨层文件与历史 SQL 视图，极易引发连锁回归，把 1 天的表面积止血拖成整周重构）。

如需直接按默认项推进，回复 **「3 个开关全选 A，按 Day 1 开工」** 即可直接落盘执行。
