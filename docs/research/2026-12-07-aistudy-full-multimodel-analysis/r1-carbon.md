<!--
- Model: 4 Carbon
-->

---

## 1. 项目本质穿透与真假护城河分层

剥掉“终身 AI 学习空间”、“HSRS-FIRe-DCM 认知信念”、“双时态错因图谱”等学术概念包装，截至主干 `adac01ea4`（PR `#584`），AIstudy 的真实工程本体是：**一套以“防流利度幻觉（受助 vs 独立证据硬隔离）”为核心状态机契约、底层挂接 BullMQ 13 类异步作业管线与 PostgreSQL 强约束账本的重型单用户工作区（`1 User : 1 Workspace`）成人备考与资料精读单体系统**。

更直白地说，它当前处于**“数据库不变量与算法防御武装到牙齿，但主干尚未经历 100 名真实考生长周期数据闭环检验的超级原型巨石（Hyper-Engineered Pre-PMF Monolith）”**状态。将其现有能力按代码实体与真实用户价值严格拆为三层：

| 分层 | 核心定性 | 锚定模块 / 文件路径 / 迁移编号 | 架构与产品红队判词 |
| :--- | :--- | :--- | :--- |
| **A 层：真护城河** | 稀缺、有完整代码闭环、通用大模型原生聊天框无法靠 Prompt 复制 | `pedagogical-retrieval`、`0109`/`0114` 保密题库、手写二阶段盲转录（`#543`）、`symbolic-equivalence`、`w3-*`、`anti-sycophancy-gate.ts`、双账本 + 冷暂存箱（`#542`/`#492`/`#550`）、`model-gateway.ts` | **真正的立身之本**。将“防剧透、防看答案脑补批改、防施压改判、防受助虚增记忆稳定性、防复习债务雪崩”做成了跨 DB 约束、AST 切块与符号验算器的物理边界。 |
| **B 层：纸面复杂度** | 数学上极度自洽，但零真实样本喂养、生产桥接断层或小样本统计失灵 | `epistemic/{belief,gauss-hermite,calibration,fsrs-bistable-shadow,rolling-memory-*,prerequisite-dag-*}`、`tutor-graph/*`、`0113` `btree_gist` 双时态表、`stage0-simulator`、`gepa-optimizer.ts` | **自我证成型过度工程**。大量算法硬编码 `calibrated: false`，或在 `runtime-bridge.ts` 退化为两句静态提示词后缀，用离线数学推演替代了真实用户投放验证。 |
| **C 层：商品化包袱** | 已被 2026 基座模型原生免费吞噬，或严重偏离个人备考主航道 | `super-agent-router.ts`（正则切句路由）、`worker/src/connectors/{dingtalk-*,imap-*}`、`channels/feishu-*`、`features/opening/{editor,asset-graph}`、`/opening/map` | **负资产与维护黑洞**。企业连接器扩大安全攻击面，自研块编辑器双链与自由画布正面硬撞 Notion/Obsidian/Gemini Notebook 红海，持续稀释核心研发带宽。 |

### A 层深剖：真正稀缺的四道物理防线
1. **端到端反剧透与盲核验链路**：从资料解析层的 `public | hint_gated | sealed` 语篇 AST 预切分，到 `0109_opening_course_reserved_questions.sql` 私密题库（配合 `0114` 的 `opening_reserved_question_immutable()` 触发器锁死题面不可变），再到手写拍照第一阶段**物理禁传标准答案与评分量规**的盲转录契约（`multimodal-grading-bridge.ts`，置信度低于 `0.88` 强制落入符号确认锁），从根源上掐断了多模态大模型“看着标准答案把学生潦草错步脑补成正确推导”的行业通病。
2. **理工科确定性判分与反迎合门禁**：`packages/domain/src/symbolic-equivalence`（Sturm 定理实根隔离、二次根式化简、原函数残差核验、线代子空间秩相等、408 受限类型化 C 字节码解释器）与 `packages/ai/src/opening/anti-sycophancy-gate.ts`（对多项式求导、开闭区间集合等价、操作系统 LRU 页面置换缺页数做确定性重放，且对 `event.type === "pressure"` 学生嘴硬抗辩保持对数几率 `logOdds` 零漂移）构成了硬核 STEM 判分底座。
3. **诚实双账本与 FSRS 防污染铁律**：`epistemic/gauss-hermite.ts:183-201` 对 `hinted | assisted | multi-draft | hintsOrExposures` 严格执行 `noEvidence` 短路，确保领过提示（`E1`）或对照自核（`E0`）只推进操作流转，绝不污染权威间隔重复稳定性 $S$；配合冷暂存箱（`scratch → candidate` 零初始到期负债）、FSRS-6.0 每日 30% 恢复上限与休眠诚实减记，精准解决了传统 Anki 断签一周即雪崩弃用的顽疾。
4. **异家族盲解与工作区级成本/合规闸门**：`apps/worker/src/runtime/model-gateway.ts:62-75` 在 `teaching.solve` 任务上强制校验 `independentTeachingSolver`（拒绝同模型家族自编自解假题），叠加 `0115` 三档区域隐私擦除与 GB 45438-2025 显隐双标识（PR `#558`），在架构层面锁住了内容质量与合规底线。

---

## 2. 全栈架构与代码健康度解剖（锚定实测数字）

在 4,021 个 TS/TSX 文件（345,929 行源码 / 401,227 行测试）的庞大体量下，仓库正面临严重的**架构熵增与多轨叠床架屋**：

1. **测试重力场反噬研发吞吐（测试/源码行数比 `1.16 : 1`）**：
   40.1 万行测试看似稳固，实则存在严重的“内卷式单测膨胀”——例如 `tutor-graph.test.ts` 单文件近 800 行代码围绕未在生产跨轮生效的熵预算做了 17 轮对抗测试；`epistemic.test.ts:479` 甚至在测 IRT 斜率 `a = 1e308` 的极端浮点下溢。代价是 CI 集成测试在短短一周内被迫从 4 分片扩至 6 分片再到 8 分片（PR `#532`、`#538`、`#565`、`#569`），任何跨层契约收敛都要拖着 74.7 万行 TypeScript 重编译。
2. **234 个 API Handler 与 46 个前端模块命名空间失控**：
   - **API 双代并存**：根路径仍挂着旧代 `courses/[id]`（3）、`cards/route.ts`、`reviews/route.ts`、`attempts/route.ts`、`practice/[id]`（3）、`documents/[id]`（9）、`explorations/[id]`（5），同时 `/api/opening/*` 又平行长出 `opening/courses`（23）、`opening/attempts`（5）、`opening/practice`（2），以及**五个平行的复习相关路由组**（`reviews/route.ts`、`reviews/count`、`opening/review`、`opening/reviews`、`opening/review-practice`）。
   - **前端巨石包**：`apps/web` 单包吞下 1,846 个文件（占全仓 45.9%），其中 `features/opening/teaching` 单目录高达 **214 个文件**，`planning` **130 个**，`assistant` **126 个**，`learning` **89 个**，`courses` **84 个**，`exam-sprint` **68 个**。而 `packages/senseweave` 占了 75 个文件却只有 `1` 个 TS 源码文件与 `0` 个测试；6 个早期 `spikes/*` 目录至今仍挂在根 `package.json` 的 `workspaces` 中参与构建拓扑。
3. **117 个 SQL 迁移中的“DDL+DML 混写”与“单向不可回滚死锁”**：
   - `packages/database` 膨胀至 694 个文件。更危险的是 `0108` 与 `0111` 注释直接坦白：**旧版迁移执行器遇到更高版本的 `schema_migrations` 记录会直接报 `MIGRATION_UNKNOWN_HISTORY` 阻断启动，且跨版本应用回滚规程至今未写出**。
   - `0114` 在迁移内直接卸载 6 张高频核心表上的触发器并用硬编码正则在 PL/pgSQL 函数 `opening_removed_question_inputs` 中做算术词法解析；`0115` 在 DDL 迁移中直接对 `opening_source_chunks`、`opening_pdf_parse_segments`、`opening_jobs` 执行跨表 `DELETE` 与状态刷失败（`PARSE_POLICY_CHANGED`）。这种把重型业务清洗逻辑写死在一次性迁移脚本里的做法，在生产大表上是标准的锁表炸弹。
4. **`database → ai` 的 8 文件反向依赖债**：
   `ADR-v3` 明确规定 `@aistudy/database` 与 `@aistudy/ai` 互为平级节点、严禁互引，但当前仓储层仍保留 8 个文件反向依赖 `@aistudy/ai`（原本承诺在 `#460`/`#469`/`#474` 拆干净，实际拖到 `#584` 仍见于 `ARCHITECTURE.md` 债单），导致持久化层与模型/检索实现无法干净剥离。
5. **535 篇 docs 的“文档通胀与真相失真”**：
   每 4 个源码文件就背负 1 篇文档，直接后果是核心架构文档全部过期：`ARCHITECTURE.md`（11-28）仍写着 35 页、217 handler、12 个队列、迁移 `0113`；`STATUS.md`（11-25）停在 `#508`；而主干（12-06）早已变成 **38 页、234 handler、13 类作业（`0117` 新增 `agent-step`）、迁移 `0117`、PR `#584`**。文档越多，真实可信度越低。
6. **本地三套前端路线并发分叉的合并灾难**：
   主干 `v3`（45 文件）之外，本地同时躺着 `feat/low-attention-vellum-studio-20261207`（50 文件）、`feat/continuum-studio-and-media-density-20261207`（15 文件）以及落后主干 **282 个提交却修改了 227 个文件**的 `wip/local-main-snapshot-20261207`。其中 Vellum 与 Continuum 同时高频改动全局 `tailwind.css` 与主干 38 页路由表中尚不存在的 `/opening/studio`，正面违背 `FRONTEND_UX_STANDARD_V46.md` §7.1“唯一扩展 `v3` 语义变量、严禁第二套色板”的门禁，强行合并必将引发样式 Token 污染与状态机撕裂。

---

## 3. 核心算法与 AI 引擎的“代码实盘 vs 生产实效”验真

深入 `packages/domain/src/epistemic`（14 文件）与 `packages/ai/src/tutor-graph`（7 文件）逐行核验，可以清晰看到**顶级局部数学实现**与**系统级生产悬空**之间的剧烈反差：

### 代码级精妙设计（值得保留的工程资产）
- **星型扇出守恒与学科门控的 FIRe 传播（`epistemic/fire-credit.ts:86-148`）**：不同于市面上粗糙的“父节点做对就给所有子节点加分”，`propagateFireCredit` 要求同时满足边权重、步骤覆盖（`covered`）、步骤通过（`stepPassed`）、目标技能曾有直接回忆历史（`lastDirectRecallAtMs != null`）、无强制复测挂起、无近期失误且当前直接可提取性不低于 `0.1` 七重门禁；且对单次综合题扇出实施总预算守恒（`scale = eventBudget / totalRaw`，总隐式增益上限锁定为 $\ln(1.2)$），并对非 STEM 学科硬性返回 `non_stem_domain_forbidden`。
- **物理防刷题作弊（Anti-Cramming）的时间动力学（`fsrs-bistable-shadow.ts:311-334` & `rolling-memory-and-week-repair.ts:15-31`）**：同一分钟内连刷 18 次正确（`elapsedDays = 0`），由于 `desirableDifficulty = 1 - R = 0`，双稳态巩固冲量 `consolidationImpulse` 严格为 `0`，长期巩固稳定性 `consolidatedStabilityDays` 纹丝不动；`rolling-memory` 则通过围绕 $R \approx 0.8$ 的三角窗口函数与 `stockCap = 0.4` 锁死 48 小时滚动长期稳定性增幅。
- **零填充抗退化的有限时域 Bellman 规划（`bellman-scheduler.ts:171-225`）**：在进入 `EXACT_ACTION_LIMIT = 16` 的状态压缩动态规划前，先滤除任意槽位上综合收益非正的填充任务（`positiveActions`），避免无意义候选把精确 DP 挤退化为贪心策略；且在 128 个动作集下中位耗时低于 `5ms`（`epistemic.test.ts:312-328`）。

### 致命假设漏洞、桥接断层与交互反噬
1. **`TutorGraph` 的“核潜艇舱门接玩具开关”断层（全场最刺眼的实盘落差）**：
   - 翻开 `tutor-graph/graph.ts` 与 `min-entropy-budget.ts`，代码用 `WeakMap` 隔离句柄、`Object.freeze`、16 层递归键值扫描和 `runPure` 作用域锁，严防验证器通过微任务、`Promise` 或 `setTimeout` 偷改预算，甚至将 `providerCalls: 0` 写死在类型签名 `types.ts:47` 中（所谓“四节点图”根本没有独立 LLM 节点，纯属单函数规则状态机）。
   - **但翻开真正接入生产导师回合的 `tutor-graph/runtime-bridge.ts:30-77`**：① 它每次调用都在第 `34` 行或第 `71` 行**现场新建一个内存态 `createMinEntropyBudget(...)` 实例**，用完即弃！这意味着 `min-entropy-budget.ts` 里精心编写的跨轮 `leakageBits` 累加、`1.5 bit` 纯净阈值与 **72 小时冷却期（`PURE_COOLDOWN_HOURS = 72`）** 在生产回合桥接层**每轮归零，从未跨轮生效**；② 它未接入多步符号验算，而是把学生整段回答硬塞进单一节点 `learnerStepId = "作答"`，跑完整个图后仅仅往 Prompt 末尾拼上一句静态字符串 `"\n教学引导：请用一个相关概念引导学习者复核自己的作答。"`。
2. **私课场景下永远跨不过的 Tier 2 校准门槛（`epistemic/calibration.ts:251-293`）**：
   `calibrateItemRevision` 规定独立首答不同真人数 `humanCount === 0` 为 Tier 0（直接回退到固定区分度 `1` 与标签难度 `-1 / 0 / 1`），`1 ≤ humanCount ≤ 49` 为 Tier 1（截断在先验 `±0.6` 内），满 **50 名独立真人**才进入 Tier 2 生成 `ParameterSnapshotV1`。然而 AIstudy 主打用户上传个人讲义生成工作区隔离的 `0109` 私密题库（`UNIQUE(workspace_id, owner_user_id, ...)`），单工作区只有 `1` 名用户，`humanCount` 永远停在 `0` 或 `1`！整套复杂的双峰网格搜索 + 二阶导有界细分全局 MAP 求解器（`estimateMap`）在个人私课上 100% 空转。
3. **未标定先验与硬编码超参的失真风险**：
   - `gauss-hermite.ts:226` 将干扰项/步骤失败的默认似然比硬编码为 `misconceptionLikelihoodRatio = 8`（命中 1 次就把 `5%` 先验推高至 `29.6%`，连续 2 次推至 `77.1%`），在 AI 自动生成的未经心理测量学校验的选择题干扰项上，极易制造大量假阳性错因写入 `0113` 双时态表。
   - `fsrs-bistable-shadow.ts:31-52` 的 20 个双势阱参数（`bistableThreshold: 0.38`、`synapticTagCoupling: 0.42` 等）没有任何人类拟合依据，全量标记 `calibrated: false, writebackAllowed: false`，却在 `shadow-v2.ts` 里陪跑消耗计算与维护心智。
4. **违背备考人性的交互阻力设计**：
   - 若未来真把 `min-entropy-budget.ts` 的 **72 小时硬冷却**持久化接通，考前一周深夜刷题卡壳的学生领完两次提示就被锁死 72 小时且禁止切换新变式（`cooldown_active` 抛错），只会逼用户立刻切回豆包/Kimi/Gemini；
   - `0116_opening_tutor_anomaly_escalations.sql` 在学生连续做错、停留过久（Wheel-Spinning）的情绪崩溃点，弹出微探针让其自我诊断归类（`prerequisite_gap | prompt_misread | cognitive_overload`），在挫败峰值叠加盘问摩擦；
   - `super-agent-router.ts:39-61` 仍用中文标点与“以及/并且”切句配正则触发 5 类固定作业，用户说“帮我看看这章有哪些容易踩坑的地方并抽两道考考我”一旦未命中精确词表就会退化为普通 `cited_answer`，造成严重预期违背。

---

## 4. 产品体验、信息架构与用户心智毒舌诊断

切换到一个真实场景：**晚上 22:00，距考研还有 18 天的大四学生（或两周后考雅思的在职烤鸭），身心俱疲打开 AIstudy，只想花 35 分钟搞懂今晚做错的一道高数含参极限 / 408 PV 信号量真题，顺手把易错点存下来后天复测。**

他遭遇的是四重系统性体验坍塌：

1. **顶层导航与真实路由的“障眼法式折叠”**：
   看 `apps/web/src/features/opening/shell/navigation.ts:14-33`，顶层主导航看似收敛成了 3 个词（`今日` / `探索` / `资料`），实则用 `navigationIsActive` 把 `/opening/courses`、`/opening/review`、`/opening/cards`、`/opening/sprint`、`/opening/practice` **整整 5 套功能迥异的一级子系统硬塞进 `/opening/today` 的高亮归属下**；同时 `ARCHITECTURE.md` §6 记录着 `studySessionV2` 开关切换会导致主导航在“学习/复习/资料（无探索）”与“今日/课程/探索/资料（无复习）”之间反复横跳。用户在 38 个页面间跳转时，连“复习”和“卡带”的固定锚点都抓不住。
2. **同义工作台裂变：4 个对话入口 × 7 种课内学习页**：
   - 想找 AI 提问：全站同时存在 `/opening/agent`、`/opening/assistant`、`/opening/suggestions` 以及随时盖在屏幕上的全局“问 AI”抽屉；
   - 想进一门课做题：路由表裂变为 `/courses/[id]`、`/study`、`/study/span`、`/study/matrix`、`/handouts/[activityId]`、`/teachback`、`/exam`、`/escalations`，课外还有独立的 `/opening/practice`、`/opening/sprint` 与 `/opening/courses/cartridges/stack-408`。`span` 与 `matrix` 是典型的内部研发数据结构命名直接外溢成用户路由，晚 10 点的考生根本没有认知预算去理解这套内部分类学。
3. **“9 类人群全部同等对待”引发的价值主张失焦**：
   `PRD.md` §2 宣称从大学生、考研考公、雅思托福、海外课程、职场技能、兴趣自学、研究写作、关闭计划终身学习者到中学生**“全部人群同等对待、全部试用”**。结果就是：
   - 考研理工学生被迫背负双链块编辑器、多稿润色、自由知识画布（`/opening/map`）、WOOP 心理执行意图微卡和 14 天 Capstone 综合作品的界面与概念噪音；
   - 雅思学习者走进产品，却发现由于 `D7` 铁律（仅确定性判分可入 `E2/E3` 独立掌握账本）以及缺乏音素级声学模型，自己的写作多稿与口语录音**永远无法获得核心“稳固/可用”掌握晋升**（只能停在 `未测 / 辅助评语`），核心激励闭环对文科与语言类人群天然残缺！
4. **“高完成度代码 ≠ 可用体验”的病根**：
   研发长期以“合入新 Wave PR + 跑通 Vitest/Playwright 分片”作为进度标尺，而缺乏真人每天高频使用的摩擦力修剪。`FRONTEND_UX_STANDARD_V46.md` 之所以要在 12 月初紧急立下 7 条 PR 阻断反模式（禁 3~4 栏并排挤压、禁单条回复 15+ 按钮、禁 3 条系统状态条叠罗汉吃光首屏、禁 `/opening/today` 塞重型聊天框），恰恰证明此前冲刺合入的 `#533`–`#571` 已经在界面上堆出了严重的认知灾难；加之 12-04 前端审计暴露的 `course-add-materials.tsx` 刷新死锁、8 处 `sessionStorage` SSR 水合异常与纯 HTTP 下 `navigator.locks` 锁死，代码行数越厚，真实首屏可用性反而越脆弱。

---

## 5. 发布梗阻与“只合不发”的系统性拆弹方案

### “研发狂飙、生产冰封”的致命危害
当前线上生产停在 `7ff0ee5a`（迁移 `0107`），而主干已冲至 `adac01ea4`（PR `#584`，迁移 `0117`），`STATUS.md` 停在 11-25（迁移 `0113`）。这 **150+ 个未发 PR + 10 个未上生产迁移** 构成了三颗连环雷：
1. **无回滚退路的单向门（Fatal Rollback Lockout）**：如 `0108` 与 `0111` 迁移文件尾部注释所警告，只要新迁移写入生产库 `schema_migrations`，旧版 `7ff0ee5a` 镜像在部署预检跑 `npm run db:migrate` 时就会因 `MIGRATION_UNKNOWN_HISTORY` 直接启动失败。一旦新代码上线后出现 Worker 内存泄漏或流式死锁，**运维无法秒级切回旧镜像**。
2. **线上数据静默破坏与锁表风险**：`0113` 需在生产 PostgreSQL 安装 `btree_gist` 扩展并在 `workspaces` 主表加唯一约束；`0114` 批量卸载 6 张核心表触发器；`0115` 直接在迁移事务中跨表删除 `read_only` 资料的 `opening_source_chunks` 并把已上传资料刷成 `parse_state = 'failed'`；`0117` `DROP` 并重建核心队列表 `opening_jobs` 的 `kind` 检查约束（在有活跃积压作业时直接锁 `opening_jobs` 表）。
3. **爆炸半径不可归因**：150+ PR 同时改了认证漏斗、模型网关、流式协议、Super-Agent 执行器与壳层导航，一把梭哈上线等于在黑盒中盲飞。

### 四步零停机分批拆弹规程

http://googleusercontent.com/lmdx_content/zMYJnaadjSKeONmWLToSoPGOhcgodSBGkEQNdLadKKEqhOgRmrzeJZPAecXiJrgnylZCQjEFXVWAVYXbqFXPbxNGlPtuAuaNRHiMoBzJcrfTLtPLJUtcaaRbegFEbtnNkOPfKlinqZbAvWDxaeNjBytrqRoDsFcARbLBUtPvklSzxJoHztleNCdLTNqLzxRhUbnQbwjZmfYWLdBrTdxmPNqXRmAbdNJOjLGKtBishCFOOmWQWREELQHPeorjIBfWBgPOiumrsrEyECtfOIjwYIiIwoGMfLYHMQXUfzKRmbNzRHjZdotlmBtKWVAlZxvvwMlIWNyyhmKJXmwKlQjFFXiPAPqqBSITBrSWAJbRSwSqutjTlESzYLFsbvujvZmHBFetSVZePuCIRyPqJcFSUfDHCzGSrwZSwWlPsWDkzFkJHwtSHZIBYaGVhCdVFjZFNPARglUBjspWghiQmXbCDTEndTbkfVwFlTZpqiwSpaKYTAsFuemooGQBUnudXLhWqoFHfQWjrcdFHlTcxIqEezLPJpGJhdXOUkEasUwVRnxEiYZCNqSehihVVexOKHbzBCZayWIweZUNAPvbJkkbtqtGzLpzjVWYngtPEkOcBxnKZUNEaPCeVeoQzrCYSegaOqOTtZBMakZmTMQbRZgUHKNocLRbSJZYJhlehxWLfWofefnZEqWLJYYKHqCyCFtLweQYStiHFMgMYipJOooCsFktrvMbAbrmnYqZNrEkzMrhUoMIGMWqgLZAVDQPmLgTkfeRaWoWOPKxGsWMtUtflJLUWSeheOCIgkhKMehKENhLknkLRBnjrvMQOfOKCwZlBYPnGVfEDAmrdlXxcQrjiepDyEfFWCnUmokHkICcTyyslQvnafwbFxTTZrtQXwuUhzJhvykdpRmDlnkuAlItfQBoOGUDkycgbDavVjtNqgsgbecmzvJJEvwhWAXzfnzUhWVpKqxiRbxMLfrcPHmXVlMxHWjmVjsbuYCsIkOBtmWHRZNvDRfdKygotJMrqvqBGBDKTiAnlftfugjUWHRJTRhZJXaCABToYbhyVlYjpgcvvQPMmWjvgMqTXzulDkqsZTRulwnCJIQeGBqOAWtLCvLfhxpBDUzcxkWKpQogESiPNgSLmZNRRhZTcEhwRQztRlcCdNrDYCxqdKgnZLuILFGXBJXmTNhsoKhUnrfaicxLkmdNgoSpTperSIdMQbqYjaFsxXWKkKXPtORiOkKorqXjj178619

各迁移批次的具体风险焦点与准出校验对照如下：

| 拆弹批次 | 包含迁移编号 | 核心数据库风险动作 | 必过准出核验（Gate） |
| :--- | :--- | :--- | :--- |
| **Batch A（纯增量层）** | `0108`, `0109`, `0110`, `0111`, `0112`, `0116` | 新建 4 张独立业务表 + `course_asset_memberships` / `opening_sources` 新增可空列 | 锁等待低于 `200ms`；旧版 `7ff0ee5a` 读写核心链路 100% 绿灯 |
| **Batch B（扩展与触发器）** | `0113`, `0114`, `0115` | 安装 `btree_gist`、`workspaces` 复合唯一键、卸载 6 表旧触发器、隐私块治理 | `pg_stat_activity` 无阻塞长事务；存量已上传 PDF `parse_state='ready'` 零意外跌落 |
| **Batch C（队列内核层）** | `0117` | 新建 `agent_runs`，修改 `opening_jobs` 增列并重建 `opening_jobs_kind_check` | 趁低峰排空 `running` 作业后执行；`agent-step` 幂等唯一索引写入与取消回收（`#566`）正常 |

---

## 6. 2026 外部市场与竞品坐标系

经联网核实 2026 年下半年真实市场格局，AIstudy 所处的外部水位已发生剧变：**“传资料问答”与“苏格拉底追问”两大赛道已被科技巨头彻底压成免费或白菜价基建**。

| 竞品（2026 实况） | 2026 定价与商业水位 | 核心统治区 | 致命盲区（AIstudy 可切入缝隙） |
| :--- | :--- | :--- | :--- |
| **[Gemini Notebook](https://notebook.google/)（原 NotebookLM）** | 免费版充足；Google AI Plus 仅 `\$4.99`/月（含 400GB 存储，大学生免一年），Pro `\$19.99`/月（[2026 定价核实](https://glasp.co/articles/notebooklm-2026)） | 3,000 万+用户；100 万上下文、百语种实时语音对话、1 小时课堂录音、OpenStax 教材直连、自动闪卡与音视频概览 | 各 Notebook 仍是孤岛；无跨月 FSRS 遗忘调度、**无带答案资料毛玻璃防剧透封印**、无手写推导确定性验算与受助/独立双账本 |
| **[Gemini Guided Learning](https://blog.google/products-and-platforms/products/gemini/guided-learning-google-gemini/) / [Claude Learning Mode](https://www.anthropic.com/news/introducing-claude-for-education)** | 基础免费 / 个人 Pro `\$20`/月 / 高校全校打包采购（[2026 行业盘点](https://www.forasoft.com/blog/article/ai-tutors-adaptive-learning-2026)） | 原生内置分步引导、拒绝直接吐答案、长上下文论文与代码辅导，彻底免费商品化了泛苏格拉底对话 | 不懂具体本地考纲权重、无持久化逐考点独立掌握证据账本、学生随时可另开窗口要答案导致“流利度幻觉”无解 |
| **[Math Academy](https://www.mathacademy.com/)** | `\$49`/月 或 `\$500`/年（无月付低价档，[社区价格争议](https://finance.biggo.com/news/202508150714_Math_Academy_Price_Debate)） | 人工精编细粒度数学 DAG + FIRe 隐式间隔重复 + 强制高密度无废话做题，硬核提分口碑极强 | **完全封闭课程库**（不支持上传用户自有中文教材/考研真题 PDF），无手写拍照批改，排行榜游戏化易令成人倦怠 |
| **[Anki FSRS](https://docs.ankiweb.net/manual/deck-options) & [RemNote](https://www.remnote.com/blog/remnote-vs-anki)** | Anki 桌面/安卓免费（iOS `\$24.99` 买断）；RemNote Pro `\$8`/月，Pro+AI `\$18`/月（[2026 价格核对](https://www.mindomax.com/remnote-vs-anki)） | 成熟的块笔记 + PDF 标注制卡 + FSRS-6 间隔调度与考前排程，医学/法学背诵人群统治力极强 | 本质停留在**陈述性记忆抽认卡（自评记得/忘记）**，缺乏理工科多步推导确定性验算、同族未见变式复测与受助防污染机制 |
| **[Khanmigo](https://www.khanmigo.ai/pricing)** | 教师免费；学习者/家长仅 `\$4`/月 或 `\$44`/年（2026 已接入 [Gemini 动态交互图解](https://blog.google/products-and-platforms/products/education/khan-academy-back-to-school/)） | 极低价格门槛 + 绑定可汗学院权威题库与交互式数理图形辅助 | 严格锁定美国 K-12 体系与美国账单地址，无法承载中国高校期末/考研 408/高数等高难度非标资料 |

### 生态位标定与商业化三大死穴

1. **AIstudy 唯一不可替代的生态位**：
   绝不是“全人群终身笔记+聊天空间”（那会被 `\$4.99` 的 Gemini Notebook 和 `\$18` 的 RemNote 碾碎），而是**“支持自有讲义/真题导入（BYO-Syllabus）的中文硬核理工备考版 Math Academy”**——专攻**“高风险闭卷大考（考研数学 / 408 / 大学硬核理工期末）中【看得懂解析、上考场不会独立算】的真痛点”**。
2. **商业化死穴一：Open-Core 开发者变现幻觉**：
   `ADR-v3` 投入巨大工程量构建 TypeScript AST 传递图扫描器去拆分 Apache-2.0 社区版（`jingwei`、`domain/native`、`cartridge-sdk-lite`）。但教育产品不是基础设施中间件：备考学生不会去 GitHub 拉一套不含 AI 与题库的 CLI 自托管，教培机构更不会为一个尚未验证提分留存的开源壳买单。现阶段维护双仓抽取纯属战略失焦。
3. **商业化死穴二：单账号算力毛利倒挂（[Cursor 2025-2026 计费风暴](https://cursor.com/blog/teams-pricing-june-2026)的前车之鉴）**：
   连 `\$20`/月的 Cursor 都被重度 Agent 用户的第三方前沿模型调用打穿配额，被迫拆分为“自研轻模型池 + 第三方 API 计费池”（[Cursor Pro 定价说明](https://cursor.com/blog/june-2025-pricing)）。而 AIstudy 单个活跃备考用户背后挂着：**PDF 解析 + 向量化 + 知识图抽取 + 教学单元编译 + 异家族双模型盲解（`teaching.solve` 双倍推理费）+ 手写照片 VLM 盲转录 + 多步 `agent-step`**。国内学生对学习工具的月付天花板通常在 `¥39–¥69`/月（低于 `\$10`），若每个用户上传同一本《王道 408》或《张宇高数十八讲》都各自独立跑一遍大模型抽取与异家族盲解，**重度用户越多，平台亏损越快**。
4. **破局锚点**：
   - **供给侧降本**：建立**公共教材/历年真题 SHA-256 全局预编译缓存层（Tier-G）** + 官方旗舰精编卡带（408 四科 / 数一数二核心题族），让 80% 的高频考纲骨架与确定性验算探针只编译一次、全平台零边际推理成本复用；大模型算力只花在学生个性化“手写盲转录 + 卡点微追问”刀刃上。
   - **收费侧破局**：抛弃“泛月度无限量 AI 会员”，采用**“备考季通行证（如 90 天 408/高数冲刺卡 ¥128–¥198，含固定高阶核验额度）+ 手写精批算力加油包 + 支持极客用户 BYOK 自带 API Key 免算力费只收软件功能费”**的三层毛利自保模型（用好 `commercial-resilience` 三账本毛利护栏）。

---

## 7. 大刀阔斧做减法清单 + 90 天最高 ROI 行动路线

### 一、立刻冻结 / 封存 / 砍掉清单与前端分叉铁腕裁决

#### 1. 本地四套前端路线终极裁决
- **`wip/local-main-snapshot-20261207`（落后 282 提交、227 文件修改）**：**立即物理归档销毁**。打一个冷备 `tar.gz` 后直接移除 worktree，严禁从中手工 cherry-pick 任何组件污染主干。
- **`feat/continuum-studio-and-media-density-20261207`（15 文件高媒体密度方案）**：**立即否决封存**。高媒体密度与备考深夜低认知负荷诉求背道而驰，且与单一单流画布冲突。
- **`feat/low-attention-vellum-studio-20261207`（50 文件 Vellum 方案） vs 主干 `v3`**：**严禁合入独立 `/opening/studio` 路由或第二套 Tailwind 主题体系**！以主干 `v3` + `FRONTEND_UX_STANDARD_V46.md` 的唯一规范路由（`/opening/today`、`/opening/agent`、`/opening/library`）为唯一存活基座；仅允许将 Vellum 分支中的柔和纸本明暗色值（Day Vellum / Night Ink）以 CSS 变量形式映射进 `v3` 既有语义 Token（`bg-bg` / `bg-surface`），在 48 小时内终结多工作树并行分裂。

#### 2. 代码仓立刻砍除 / 冻结模块清单
- **物理下线（从运行时与 Worker 注册表摘除）**：
  - 企业连接器与外部推送：`apps/worker/src/connectors/{dingtalk-client,dingtalk-policy,imap-command-guard,imap-endpoint,imap-sync}.ts`、`jobs/{sync-dingtalk,sync-mail}.ts`、`channels/feishu-reminder.ts`；
  - 僵尸包与探针目录：移除根 `workspaces` 中的 `spikes/*`（6 个包），清理或彻底内联 `packages/senseweave`（75 文件仅 1 个 TS 源码）；
  - 冗余前端页面（38 页砍至 `≤ 12` 个核心页）：将 `/opening/assistant`、`/opening/suggestions` 永久 301 重定向至 `/opening/agent`；将课内 `/study/span`、`/study/matrix`、`/escalations` 收敛回单一 `/courses/[id]/study` 流内产物卡；隐藏 `/opening/map` 自由画布顶层暴露。
- **冻结研发 6 个月（保留现有代码不删，但严禁新增 PR 迭代）**：
  - Open-Core 社区版抽取器 `scripts/export-community-edition.ts` 与跨仓双许可证发版工程；
  - 全部未校准阴影算法分支：`fsrs-bistable-shadow.ts`、`rolling-memory-and-week-repair.ts`、`cold-start-kt-64-128`、`stage0-simulator`、`gepa-optimizer.ts`、`prerequisite-dag-evidence.ts` / `repair.ts`；
  - 自研块编辑器高级属性库/多版本合并（`features/opening/editor` 仅保留纯净 Markdown + LaTeX 阅读与轻量笔记沉淀）及非 STEM 泛人群模板（雅思工作台降级为实验室 Beta 卡带，不占首波主宣发与首页首屏）。

### 二、5 条反共识硬判断（配代码证据与可证伪条件）

1. **硬判断一：团队当前最大的系统性风险，是用“编写高难度确定性算法与对抗单测”来逃避“直面真实考生的冷启动粗糙期”。**
   - **代码证据**：全仓测试高达 401,227 行（超过源码 5.5 万行），连异步微任务偷改熵预算都写了专门单测（`tutor-graph.test.ts:436`），而线上生产却停在 150+ PR 之前的 `0107`，连 `STATUS.md` 里列出的 **D7 10 道人工金标校准样本**与**整课高数真资料定样**至今未执行。
   - **反证条件**：若团队能在 **零新增领域子包、零新增 `0118+` 迁移**的前提下，14 天内打通生产发布并让 50 名非亲友真实考生连续使用 7 天且留存率不低于 `30%`，本判断即刻证伪。
2. **硬判断二：在单课真实独立复测样本突破 5,000 条前，`epistemic` 中复杂的 IRT-DCM 高斯求积与双稳态 FSRS-7，实际教学收益不会跑赢“原生 `ts-fsrs` + 受助不更稳定性硬规则”。**
   - **代码证据**：私课单工作区 `humanCount` 恒为 `0` 或 `1`，`calibration.ts:251` 直接退化为固定区分度 `1` 与拍脑袋标签难度；`fsrs-bistable-shadow.ts:31` 全部 20 个动力学参数均为无经验拟合的常数且 `writebackAllowed: false`。
   - **反证条件**：在 `shadow-v2.ts` 严格时间前向留出集（不少于 `2,000` 条真实人类跨日独立复测样本）上，若 `hsrs-fire-dcm-v1` 或 `fsrs-7-bistable` 相比 `ts-fsrs` 的 Brier Score 改善达到统计显著（95% 置信区间上界改善幅度超过 `0.015`），则推翻本判断。
3. **硬判断三：“三入口平等 + 9 类人群同等对待”是转化毒药；首屏不替用户做减法，新用户就会在 60 秒内流失。**
   - **代码证据**：`PRD.md` §2 要求 9 类人群全覆盖，注册就要选“默认入口三选一”，而 `D7` 规则天然决定了无确定性判分的文科/语言写作无法进入 `E2/E3` 核心掌握账本，导致产品承诺与底层引擎能力自相矛盾。
   - **反证条件**：线上 A/B 实验中，若“三入口全开 + 9 类场景任选”组的新用户 15 分钟首个闭环完成率不低于“单一考研高数/408 拍题或选卡带直达单流工作台”组，则反证成立。
4. **硬判断四：`TutorGraph` 的 1.5-bit 熵上限与 72 小时硬冷却（`min-entropy-budget.ts`）一旦修好持久化接通生产，会立刻重创考前留存。**
   - **代码证据**：当前之所以没引发用户投诉，完全因为 `runtime-bridge.ts:34,71` 每轮新建内存预算对象导致 72 小时锁根本没生效；一旦对备考冲刺学生真锁 72 小时且抛 `cooldown_active` 禁止重置新题，等于直接赶客。
   - **反证条件**：持久化接通后，若“超熵锁 72 小时冷却”组相比“超熵仅诚实记入 `E1` 受助账本 + 立即解锁同族新变式自证”组，其 7 日回访率与 `48h–7d` 延迟独立通过率均未出现高于 `15%` 的下跌，则推翻本判断。
5. **硬判断五：在当前阶段维护 `ADR-v3` Open-Core 双仓社区版抽取体系，商业与生态 ROI 为负。**
   - **代码证据**：`ADR-v3` 开放的仅是剥离了所有规则见证、AI、题库与调度的空壳（`jingwei` 渲染器 + `native` 备份 + L1/L2 基础契约），对 C 端考生零直接可用价值，却迫使内部每次改包导出都要过严苛的 CommonJS/AST 逃逸扫描门禁。
   - **反证条件**：若社区版仓库发布 60 天内，在零资金补贴下获得不少于 `15` 个外部开发者提交的可用学科卡带 PR 或带来 `100` 名托管版真实付费用户，则证明 Open-Core 值得继续投入。

### 三、未来 90 天唯一最重要的 3 件必做之事（P0 / P1 / P2）

#### P0（Day 1–21）：生产拆弹上线与全栈收敛止血
- **核心动作**：落地第 5 节四步拆弹方案，将线上从 `7ff0ee5a`（`0107`）安全推进至最新主干（`0117`），严格锁定 **D16 零新增 `0118+` 迁移**；清理本地三套分叉工作树；摘除企业连接器与多余路由；修复 `database → ai` 8 文件反向依赖、`tutor-graph/runtime-bridge.ts` 伪桥接（改为真实单题提示阶梯回执驱动，废除 72h 硬锁死）、SSR `sessionStorage` 与非 HTTPS 存储/锁降级漏洞。
- **可量化真实验收标准**：
  1. 生产环境在迁移 `0117` 上连续稳定运行 `14` 天，P0 级丢数据/锁表/白屏事故 = `0` 次，且实测旧镜像回滚演练耗时不超过 `3 分钟`；
  2. 真人可达页面从 `38` 个压降至 `12` 个以内，桌面 1440px 与手机 390px 核心路径横向溢出 = `0px`；
  3. 未登录用户打开 `/try` 到完成第一道真实题目交互验算的实测中位耗时（P50）不超过 `90 秒`。

#### P1（Day 22–55）：单点打透“考研高数 + 408”黄金闭环与真样本校准
- **核心动作**：彻底收起泛人群口号，招募 **100–200 名真实备考考研数学或计算机 408 的高校学生**；把全部前端与 AI 精力砸向唯一一条闭环：**“上传真题/讲义 PDF 毛玻璃封印答案 → 手机拍手写草稿 3 步盲转录确认 → 符号等价 / C 字节码 / W3 确定性判分 → `E1` 受助与 `E2` 独立双账本诚实回执 → 48h–7d `E3` 同族变式延迟复测”**；用真实学生产生的前 1,000 次作答完成 D7 人工金标核验（不少于 `100` 道核心题族），并用真实结构化工具调用替换 `super-agent-router.ts` 的硬编码正则。
- **可量化真实验收标准**：
  1. 至少 `100` 名真实外部考研种子用户走完注册与首日核心学习活动，首日真实激活率（完成至少 1 次 `E1/E2` 闭环）达到 `45%` 以上；
  2. 真实手机拍摄草稿纸的二阶段手写盲转录一次可用率（不超过 2 处低置信符号点选确认即顺利进入判分）达到 `80%` 以上；对比人工金标，将错误推导误判为“独立全对（`E2/E3`）”的致命误判率控制在 `3%` 以内；
  3. 种子用户第 14 天真实留存率不低于 `30%`，且受助做对（`E1`）后在 `48h–7d` 窗口回来完成无 AI 提示独立变式复测（`E3`）的真实转化率达到 `25%` 以上。

#### P2（Day 56–90）：跑通单位经济毛利护栏与首波真实付费验证
- **核心动作**：上线公共教材/历年真题 SHA-256 跨工作区预编译缓存（同版王道四科 / 同济高数 / 历年统考真题卷只做一次解析与盲解验算，全站共享不可变题族骨架，严守 `0115` 私有资料隔离边界）；开启工作区精细化成本账本监控，推出“考研 408 / 高数冲刺季卡 + 手写精批算力包 + BYOK 极客档”，在活跃种子用户中做**真金白银的收款验证**（拒绝虚假问卷调研）。
- **可量化真实验收标准**：
  1. 高频活跃考生（日均有效学习不少于 `40 分钟`）的单账号月度大模型与多模态 API 硬成本 P95 控制在 `¥12/月` 以内（公共教材与真题解析/编译缓存命中率达到 `60%` 以上）；
  2. 在至少完成过 2 次 `E3` 延迟复测的活跃种子用户群中，真实付款转化率达到 `8%` 以上，扣除全部推理与解析变动成本后的单用户毛利率不低于 `65%`；
  3. 积累不少于 `3,000` 条真实人类跨时段独立复测样本输入 `shadow-v2`，基于实测 Brier / ECE 数据对所有阴影认知模型做一次“留一砍五”的终局清理。

http://googleusercontent.com/lmdx_content/bQulSdaLiQStmLTGAkWNQLLMBZHYIIdSsejPEusRdHqdLtoHZkdOtCEgEDopNDNsCNxwOOuTGPIVdGxhIBcRiYmYjBsYAgwpgPvviLUsUQIUcZLSxvPWNatRMOSogmfnETQwchlWNjLJPDcujMURciLlNJpmXsltNMoaeEZITozaOuGqEreXybFTTSfZgVwVnymTktvNpCaOAVibxlltHjYiBfjikbKeUMlhjMmSkfcfbhbzycUWUZzJIpJACoPUEudhBooCEhrwOcapzhCvPlWFYVsldUIXQXjMnPxvDBBsGFGWhoEIJzsRlNTGtEmMxuLxHwwOLJKYnhGJNpDjkgnbqoHJiYNeNfFaxVExBdKMgWSddIDnPWNfrSzBWOeTZYiBNleMYAgWHtXfNRMKWwbsiEeNLShZKmbxpDNMpINUjRFGwbSWagWbzcBrtYVFBHUBDcRNLgnfwHlRMWYhLrdBEfEstvujaOTDmxqWAepNLGDKqWGwzfkZZnvjbIINtWUGIlLoDnFmtylKFPKYfrPTIeUtahoTFHiLtQrxaEkYqGHrMNXrdFSHFSqNSGvaHbiWhAMaNaipCyCPxOuWlhFOKBeK178620
