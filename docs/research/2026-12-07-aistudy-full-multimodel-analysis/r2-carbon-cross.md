<!--
- Model: 4 Carbon
-->

---

两份 R1 盲跑报告对 AIstudy（主干 `adac01ea4`，PR `#584`）的核心病灶达成了一个残酷共识：**这是一座用 34.6 万行源码、40.1 万行测试和 117 个 SQL 迁移在真空中雕琢出的“确定性教育风控大教堂”，其底层防幻觉与防自欺内核在 2026 年具备真实稀缺性，但正被“150+ PR 只合不发、40 万行代理单测重力场、三线 UI 分叉逃避症、以及 9 类人群全接的壳层膨胀”推向工程与商业双重窒息。**

以下基于全仓源码切片与迁移脚本实证，对 `r1-carbon.md`（本模型 R1）与 `r1-neon.md`（对照模型 R1）执行不留情面的交叉纠偏、分歧终裁与 90 天决战收敛。

## 1. 硬核互撕与纠偏清单

### 1.1 坦诚吸收：`r1-neon.md` 刺穿而 `r1-carbon.md` 漏掉或不够锋利的 4 个核心洞见

1. **戳穿“AI 代理单测幻觉（Unit-Test Mirage）”与“重画 UI 逃避上线”的工程心理学本质**：
   `r1-carbon.md` 仅从 CI 扩至 8 分片的编译吞吐成本批评了 `1.16 : 1` 的测试/源码比；`r1-neon.md` 则直接刺穿了背后的组织行为学病根——**编码代理极擅长为纯函数批量刷出上百个假想恶意攻击的对抗单测（如 `tutor-graph.test.ts` 的 17 轮边缘攻防），却无法替人类做哪怕一次真实生产验收**；而当主干积压 150+ PR 不敢发生产、不敢直面真实考生的粗糙反馈时，研发本能就会逃向舒适区，在本地另起炉灶重画 Vellum 与 Continuum 两套新 Studio。
2. **站在新用户前 3 分钟视角，串联出“五道学术道德枷锁”的连环劝退效应**：
   `r1-carbon.md` 把毛玻璃封印、盲转录确认锁、双账本隔离与 `0111` 重批确认全部当作正面护城河单独表扬；`r1-neon.md` 极其毒舌地还原了晚 10 点新用户的连续受挫体感：**拍完题先被盲转录符号确认拦住 → 想看眼解析要长按 600ms 毛玻璃 → 求助被反问定义域 → 提示下做对了被冷冰冰贴上 `E1 受助 · 不计入独立掌握` → 想重批还要签 `0111`（`double-charge-v1`）防双扣费协议**。在用户尚未拿到哪怕 1 次“帮我省了半小时、真搞懂了”的正向爽感前，先用审讯室流程预设他想偷懒作弊，首日激活必然崩盘。
3. **一针见血指出“用精确动态规划优化未校准噪声 = 精确的错误”**：
   `r1-carbon.md` 仍在肯定 `bellman-scheduler.ts` 位掩码 DP（`EXACT_ACTION_LIMIT = 16`）在 5ms 内滤除零收益填充任务的算法技巧；`r1-neon.md` 直接点破：冷启动 Tier 0 阶段喂给 DP 的 `retentionGain` 与 `diagnosticInformationGain` 全是 `calibrated: false` 的虚数先验，算得越精确，排课越失真；同时补齐了 `prerequisite-dag-evidence.ts` 因缺乏外部充分分层（`sufficient-external`）一律回退 `unadjusted`、并在 `prerequisite-dag-repair.ts` 中被全量隔离丢弃的闭环空转证据。
4. **抓出 535 篇文档中的未成年人合规硬冲突（`PRD.md` 中学生 vs `D17` 18+ 门禁）**：
   `r1-carbon.md` 只盯住了架构文档的页数与迁移号过期；`r1-neon.md` 发现了更致命的法务与产品真源分裂：`PRD.md` §2 至今要求包含**中学生**在内的 9 类人群同等试用，数据库却无年龄与监护人授权字段，而 PR `#558` 与 `FRONTEND_UX_STANDARD_V46.md`（D17）又上线了 **18+ 成人注册门禁**。旧 PRD 不废止，随时引发合规与宣发事故。

### 1.2 源码反驳：`r1-neon.md` 存在的 5 处事实错误、自相矛盾与运维低估

1. **【源码事实硬伤】把 `teaching.solve` 单任务的反作弊禁回退，误读成“全模型网关无自动容灾”**：
   `r1-neon.md` §3.2 声称“`apps/worker/src/runtime/model-gateway.ts` 明确声明不自动 fallback……单个供应商抖动将导致编译与批改队列成片失败”。核对 `apps/worker/src/runtime/model-gateway.ts:82-113` 原文事实恰恰相反：`createDbModelGateway` 不仅接入了工作区显式 `resolveFallback`（第 82–87 行），还在第 89–92 行与第 105–109 行实现了 `resolveAlternates`——自动枚举目录中所有 `availability === "available"` 且满足 `vision/audio` 能力的异源模型做级联故障转移。**全网关唯一被硬编码 `if (task === "teaching.solve") return null;`（第 83 行）禁止回退的只有 `teaching.solve` 异家族盲解**，目的是严防盲解静默退化回与出题器同一模型家族而自编自解假题。Neon 把最核心的反作弊安全不变量误判成了网关架构缺陷。
2. **【战略与引擎契约失察】把“雅思写作”与“考研高数+408”并列为二选一旗舰楔子**：
   `r1-neon.md` 在 §6 与 §7.2 硬判断五中反复提议“考研高数+408 或 雅思写作二选一”。这严重违背源码实力分布与 `D7` 架构铁律：全仓 `features/opening/ielts` 仅有 `9` 个前端壳文件，无音素级口语声学模型；更重要的是，在 `D7`“仅确定性判分可进入 `E2/E3` 独立掌握账本”硬约束及 `fire-credit.ts` `non_stem_domain_forbidden` 门禁下，雅思写作（`humanities-ecd-rubric.ts`）永远无法进入核心掌握晋升闭环，且瞬间废掉了 `symbolic-equivalence`、`w3-*`、`anti-sycophancy-gate` 全部确定性验算壁垒，直接拿短板去撞 ChatGPT/Claude 免费润色红海。这不是二选一，选雅思必死。
3. **【分层自相矛盾】将悬空的 `tutor-graph` 与高假阳性风险的 `0113` 双时态表错误抬入 A 层真护城河**：
   `r1-neon.md` §1 表格把“`tutor-graph` 能力隔离”和“`0113` `btree_gist` 双时态错因记忆”列为 **A 层（1 个用户即刻生效的真护城河）**，却在 §3.2 自己揭露 `tutor-graph/runtime-bridge.ts` 每轮新建内存预算对象、把多步推导压成单步 `"作答"` 且只拼两句写死提示词，自打耳光。事实上，`tutor-graph`（`packages/ai/src/tutor-graph` 6 个源码文件）靠 `WeakMap` 防微任务偷预算纯属防御假想敌，而 `0113` 用 GiST 排他约束维护 `valid_range × tx_range` 金融级双时间轴，上游却接着 `gauss-hermite.ts` 未标定的 `misconceptionLikelihoodRatio = 8`（两次命中干扰项即把 5% 先验推至 77.1%），极易把粗心笔误固化成错因历史。两者在当前阶段均属 **B 层过度工程**。
4. **【严重低估上线锁表与成本击穿风险】主张冻结 `commercial-resilience`、放弃回滚救生艇、并在冻结期动 `0114` SQL**：
   - **成本端**：Neon 主张冻结 `commercial-resilience`。但哪怕常规代数步被确定性探针拦截，重度考生连续上传 300 页扫描教材（触发 `source-visual-recognition.ts`）、高频拍草稿纸 VLM 盲转录及异家族双倍盲解，仍可在数日内击穿几十元月卡毛利。**必须保留工作区预算账本与硬配额熔断（`budgeted-call.ts` + `effective-cap.ts`），只禁用“把数学判分静默降级到弱模型”的策略**。
   - **发布端**：Neon 主张“彻底放弃跨迁移回滚老代码”，在 Batch 3 把跨表 `DELETE` 的 `0115` 与改写核心队列表 `opening_jobs_kind_check` 约束的 `0117` 混发且未要求排空运行中作业，甚至建议在 Batch 2 遇锁表时“立即剥离 `0114` 的 PL/pgSQL 移回 TS”——完全无视 `0114` 已合入主干且当前处于 `D16` 迁移冻结期，上线前擅改已合入迁移脚本会直接打爆 `schema_migrations` 校验。
5. **【一刀切误伤基础设施】把 `0117` `agent_runs` 异步幂等底座与 `super-agent-router.ts` 正则路由混为一谈全砍**：
   Neon 在 §1 把 `0117` `agent_runs` 归入 C 层止血对象，却又在 §7.1 保留 `/opening/agent` 作为 8 个核心主页面之一。源码 `super-agent-router.ts:95-110` 的 `fanOutWhenSourcesReady` 与 `0117` 的 `opening_jobs_agent_run_step_uidx` 唯一索引，核心价值是**当用户刚拖入大 PDF 尚未解析 `ready` 就要求出题/问重点时，持久化挂起并在解析完成后幂等续跑、刷新不丢状态**。该砍的是第 39–61 行的标点切句正则路由器，而不是支撑 `/opening/agent` 异步可靠性的 `0117` 状态表。

### 1.3 自我检讨：`r1-carbon.md` 必须剥离的 3 处学院派盲区

1. **对 `fire-credit.ts` 与 `bellman-scheduler.ts` 心存侥幸**：在单工作区 `humanCount ≤ 1`、先修边权重与题目难度未经真实考生标定前，保留任何跨节点隐式信用传播与动态规划排程都是“垃圾进、精致垃圾出”。R2 彻底纠偏：**冷启动期 `epistemic`（12 个源码文件）除“受助零权重不污染稳定性”这一条铁律外，其余全部冻结，生产仅跑标准 `ts-fsrs`**。
2. **把“底层账本铁面无私”错当成“前端反馈可以冷若冰霜”**：晚 10 点距考研十余天的学生最怕挫败羞辱。账本内部区分 `E1`（受助）与 `E2/E3`（独立）绝不能在 UI 上表现成“做对了也不算分”的惩罚说教，必须重构为**“零羞辱双阶印章”**——提示下做对当场点亮空心环/热态通关反馈（肯定今晚进展），同时自动预约 48 小时后的同族变式盲测来点亮实心掌握章。
3. **高估了野生 PDF 整文件 SHA-256 缓存命中率**：考研学生手里的《王道 408》《张宇十八讲》充斥不同扫描水印、iPad 手写批注导出与分章截断版，整文件二进制 SHA-256 命中率极低，且跨工作区共享解析产物极易触碰 `0115` 隐私红线。供给侧降本必须改为**“官方内置公开考纲/历年统考真题精编卡带（零解析成本）+ 公开白名单教材页级纯文本归一化指纹缓存 + 确定性验算前置拦截 LLM”**。

## 2. 核心分歧项 `[DISPUTE]` 终裁表

| 分歧项 | `r1-carbon` 立场 | `r1-neon` 立场 | R2 终局拍板 | 源码依据与执行硬边界 |
| :--- | :--- | :--- | :--- | :--- |
| **`[DISPUTE-01]`** `0113`、`tutor-graph` 与 `epistemic` 分层 | 全归 B 层纸面复杂度，但保留 `fire-credit` 与 `bellman` | `epistemic` 归 B 层，但把 `0113` 与 `tutor-graph` 抬入 A 层 | **仅“受助零权短路”留 A 层；其余全归 B 层冻结或降维** | 废除 `tutor-graph` 72h 硬冷却与 `WeakMap` 沙箱，改为持久化在回合上的 3 级提示阶梯；`0113` 随迁移建表但暂只作扁平 `active/resolved` 错因记录，满 3,000 样本前停跑 `epistemic` 积分与 DP |
| **`[DISPUTE-02]`** Vellum vs Continuum vs 主线 V3 | 毁 `wip`、封 Continuum；主干 `v3` 仅吸纳 Vellum 明暗色值 | 三套旁路全归档；主干 `v3` 最多挑 `≤ 300` 行排版留白 CSS | **主干 `v3` 唯一存活；物理销毁 `wip`，严禁合入 `/opening/studio`** | 48 小时内删除全部旁路 worktree；仅允许在 1 天内把 Vellum 护眼明暗色值（`≤ 200` 行纯 CSS 变量）映射进主干 `v3` 既有语义 Token，满 50 名周活考生前冻结一切 UI 重构 |
| **`[DISPUTE-03]`** `0108`–`0117` 迁移上线方式 | 禁一把梭；先发旧镜像回滚兼容补丁，再分 3 批（`0117` 独立排空队列） | 禁一把梭；放弃旧代码回滚，分 3 批（`0115`–`0117` 合批，拟临改 `0114`） | **严格“1 救生艇 + 3 批次”拆弹上线；严禁一把梭，严禁临改 `0114` SQL** | 先给 `7ff0ee5a` 打忽略未知高版本迁移号的回滚救生艇镜像；跑 `#559` 预检并逻辑备份 `0115` 涉及的 4 张表；Batch 1（`0108`–`0112`,`0116`）→ Batch 2（`0113`–`0115`）→ Batch 3（排空队列单独上 `0117`） |
| **`[DISPUTE-04]`** Open-Core（`ADR-v3`）去留 | 冻结研发 6 个月，暂留抽取脚本与双仓规划 | 彻底反转，转向闭源垂直 SaaS，仅保留用户免费导出 | **采纳 Neon：彻底反转终止 Open-Core，砍除 AST 抽取门禁** | C 端考生绝无自托管 Postgres+Redis+Docling+双盲解模型的可能；永久保留 `/api/exports/{anki,markdown}` 与 `portability` 兑现数据不绑架承诺，立刻从 CI 移除社区版抽取扫描税 |
| **`[DISPUTE-05]`** 目标人群“9 类全接” vs 单一楔子 | 唯一死锁“考研数学 + 408”，雅思降级隐藏 | 收缩单刀口，但在“考研高数+408”与“雅思写作”间二选一 | **唯一死锁“考研数学 + 计算机 408（含高校同源理工期末）”，否决雅思** | 全仓确定性武器（Sturm/根式/子空间秩、408 C 字节码、LRU/求导反迎合门禁、公式盲转录）100% 为理工闭卷推导而生；雅思在 `D7` 下连独立掌握闭环都走不通，必须从首屏彻底撤下 |

**分歧终裁补充约束（成本护栏与页面粒度收敛）**：
- **路由裁剪采纳 Neon 更激进的 `≤ 8` 核心可见页标准**（比 Carbon 的 `≤ 12` 页更符合晚 10 点零迷航诉求）：仅暴露 `/try`、`/login`（含注册流）、`/opening/today`、`/opening/agent`、`/opening/courses/[id]/study`、`/opening/review`、`/opening/library/[id]`、`/opening/settings`，其余 30 个页面路由隐藏或 301 收敛为流内卡片。
- **成本防线与 Agent 底座采纳 Carbon 的拆细方案**：保留 `0117` `agent_runs` 异步幂等状态机支撑 `/opening/agent`，仅砍除 `super-agent-router.ts` 正则切句；保留 `budgeted-call.ts` 与工作区硬配额熔断防毛利击穿，但严禁对数学/408 判分任务执行自动小模型降智。

## 3. 去水提纯后的“终版 7 维浓缩结论”

### 七维终局判词（一维一铁断）
1. **本质与护城河**：AIstudy 不是“终身学习全能笔记 OS”，而是**“支持自带讲义/真题的中文理工科确定性防幻觉闭卷提分引擎”**；全仓仅“防剧透 + 盲转录 + 符号/字节码验算 + 反迎合 + 双账本隔离”五件套构成真壁垒。
2. **架构与代码健康度**：74.7 万行 TS（测试 `40.1` 万行 vs 源码 `34.6` 万行）、234 个新旧并存 API Handler 与 535 篇相互打架的文档已造成严重重力坍塌，必须立刻停写纯函数防御单测与研究文档，转入删代码与合路由周期。
3. **算法与 AI 实盘**：`epistemic`（12 源码文件）在单用户私课场景下因 `humanCount ≤ 1` 全线停在 Tier 0 空转，`tutor-graph/runtime-bridge.ts` 每轮重置内存预算形同虚设；冷启动期必须全线退回“标准 `ts-fsrs` + 轻量 3 级提示阶梯 + 确定性探针”。
4. **产品交互与心智**：顶层 3 Tab 强塞 38 页是自欺欺人，“首屏五道防作弊枷锁”是首日激活杀手；必须遵循**“先给精准秒懂与空心环即时正反馈，48 小时后再用无提示变式盲测上锁”**的人性化节奏。
5. **生产发布拆弹**：线上 `7ff0ee5a`（`0107`）与主干 `adac01ea4`（`0117`）横亘 10 个迁移与 150+ PR，必须用“旧镜像迁移兼容救生艇 + 三批隔离拆弹 + 周双发（单次 `≤ 2` 迁移 / `≤ 15` PR）”终结冰封。
6. **2026 市场与单位经济**：泛资料问答与苏格拉底伴学已被免费/`\$4.99` 的 Gemini Notebook 与三大基座 Study Mode 碾平，低价无限量月卡必被多模态+双模型盲解打穿毛利；唯一活路是锚定 Math Academy（`\$49`/月）心智，卖**“考季冲刺通行证（¥128–¥198/季）+ 预置旗舰卡带降本 + 手写精批算力包 / BYOK”**。
7. **终局战略纪律**：彻底砍断 Open-Core 幻想、企业连接器、块编辑器双链画布与三线 UI 分叉，90 天内只赌一件事——**让 100 名真实考研数一/数二与 408 考生跑通“拍题盲转录 → 确定性纠错 → 48h 变式独立通关”并掏钱买单**。

### 3.1 必须死守的 5 项核心真资产（锚定代码路径）

1. **理工确定性判分与反迎合引擎**：`packages/domain/src/symbolic-equivalence/*`（6 文件：Sturm 实根隔离、根式化简、原函数残差、子空间秩、408 受限 C 字节码解释器）+ `packages/ai/src/opening/{anti-sycophancy-gate.ts,w3-arithmetic.ts,w3-chain.ts,w3-expression.ts,w3-machines.ts,w3-probe.ts}`。无论学生如何施压质疑（`event.type === "pressure"`），仅凭数学与算法重放铁证改判，这是通用聊天框靠 Prompt 永远做不到的硬底座。
2. **手写草稿二阶段盲转录与多模态批改桥**：`packages/ai/src/opening/multimodal-grading-bridge.ts` + `apps/worker/src/jobs/{recognize-photo-question.ts,grade-observation.ts}`。第一阶段向 VLM 物理屏蔽标准答案与评分量规，从架构根源消灭大模型“看答案把学生错步脑补成对步”的致命幻觉。
3. **反剧透语篇切分与不可变私密复测题库**：`packages/domain/src/pedagogical-retrieval/*`（5 文件：`public | hint_gated | sealed` 分级）+ `packages/database/src/migrations/0109_opening_course_reserved_questions.sql` + `packages/ai/src/opening/reserved-question-producer.ts`。支撑带解析真题 PDF 的防偷看遮罩与 `48h–7d` 未曝光同族变式抽题。
4. **诚实双账本与防雪崩间隔重复核心**：`packages/domain/src/srs/*`（5 文件：冷暂存箱零初始负债、每日恢复上限、课程休眠不虚增不惩罚稳定性）+ `packages/domain/src/epistemic/gauss-hermite.ts` 中的受助零证据短路契约（`hinted | assisted | multi-draft` 绝不污染权威稳定性 $S$）。
5. **异家族盲解校验与工作区预算/合规网关**：`apps/worker/src/runtime/{model-gateway.ts,privacy-guard.ts}` + `packages/ai/src/opening/{teaching-blind-solve.ts,budgeted-call.ts,effective-cap.ts}`。一边用 `independentTeachingSolver` 杜绝同模型自编自解错题，一边锁住工作区推理成本上限与区域隐私边界。

### 3.2 必须立刻冻结 / 砍掉的 Top 8 减法清单

http://googleusercontent.com/lmdx_content/cWvWEGPhUOHXicLRdqlvBsDRQQpqjZrrToaXIXAczsxdusUwkkQWjfJjnDnGflihRzkWGIUkvagAmdZzCsDNJuChiJRuGSVSlatramxnmGiODWpaEcJbMDUOVqewNRGfwhuasRXBMxODjVEUtJBFFvQmpkhUIValieikAlAgpbvfHZXUeXkRgfdrQDGlYODvzbxikJzIWawxJxghvXsMRFVKBaTYjocmQAnxbDawrSaGGGIBOjiQFyZoUbzNbjfQnnAcRSRVxsTixohsFvEiTMMImxgIPVjYcEDehhoGmznIfGeYjNHHAtkdTgXeBvYbvKQRFlFgLyXbqgMXHzBKymcpEpHiqdmTCRxNCuVypCiardwVZgQAKNrDihlYjZHCnwllKzkNveYDLgLMJEFbUCUGElCPfcxScryquwpzsoRMgOUlCFDldBFVjKrXSOoqZAMZZRlljGCRiWXmAtNvqYoysHqaQMEwTsLYzlqXpUeFHNTwNvdRGLwNJigigmidzfzUYuPgZmXMezjndSqSHSKFYDAztMchEhKYLAcAObDzhozDJMwzpCIUpSbxCdWBAoaonXOHgHaHnwouFqelgKWCqnMGAJJGNKpsjUJwWbHCgktCIlUnGpYXqnuNaqWpuFJWDTtNHKnXcXFwEpmBuOAcYKvrmrmGzMyXdDQSSgjDICXLbnjkogwWlMnIOmAwpwUhAhfJHvEONoTwZdXMrwcXXJYjrxCfnXZvRQKiArzpfdrPMpnMLJZjbypHSHDFjXMPaXdlbcoFBeUsjCUBluvMfQDAXHYgNFIGSlPHbELQQPbvUiYgGnYeEofwFcwZoItsAkYvzxMETAGlxJwHJfLqskOjVowmZIRQwGLTWTAVdGIvqKdLawDDAiHwvGHGwHMmoZnnxCcbhtUNdDbIwjGxnEZhSXVIILXTnbOSfPoCmrujCgPWEeyiKPJBkotBLpFwNXiUWcQxusMMRlovwtooNMdTAdvNMmDDhCvknAjoAEOIHUTMzwNQHzTAYQLJlUnKiKNZWOwadNfGcdZQpJdkimGNvjOioHkuCMcBHuZtIpUHfQTFVNwyFXIxMXRVZpiwtHLimPJPMJhPlUhvwUEblPsBlaIMGgvpCpYCTuMnPDETqvuVPGnatLYmndwFfHixOYYeSqLfahMmVfYaxoBgDQxLBlZVfitIldTKwaflUIXkGYuxaYzsYfeGwXbjEbUDvNSDsNGaquCfXQnetYYCpkkUMPAOnvHjtYiXNBOAGuhOKehqUwYnQfDJxPQlppvvlFnjtDehfQuvdSxoiWmJGeqtRzEsIpwOopEcTKvsAKewndVKwxIrgePLBJIBTzaeWvUsUQfFSmuHmQjJawsEdhWxzcifIvAzOfclQflRoElPdezaYsSSOIrdrDhsNOIYXGkfvjYUKNjPZazosCIdHuSLeyGwSejNiaRIwxwHCuUTtWvRqNVVzzmnMWhOWvNcohPClpdRBJuHUBZnLndBufLysaNKVLOLrdVIZHGfNgiAMarqSjZleiGJKOsVVEqSlhbsQUgNPisBksvQpxhchnoKdYLDPRwdvDYoDIrZZzZZNVxBQAOqcVXVqRoWJBIFhjSQrzONtISptBvMBGDhaxuHhwWkkYrZuHqNnQrwEWtWNcJZBnfdojKMeKGJnTiShjGgHrZQymJMeLFCPmeJEGzvdDWJmfXxxLFJZrZmUVRDQeIGZZRceSpotqcetmbQccfvHuFdrKvvAZXdxreOSYCJMxolJtcVuggLmtjomzaiMfrKnconTYCCoZRDkCkpaIhQCqyptDxueHayZusaKjyPmzjzMJBcEyVlDakqoQOfPxfOwkZVuLMNPuunlxjtNTpxmnOPQefzIuXQHELfcUJxLPSbNHnONPvzZoZzQoawPyUfYTrHBBBEZwWEzZGbANcyUnYZfxxAKHtfDqDGeLpJsVGMrPcgAkqOiEqlLazIcUXtCkIpyXMhvLUYFJaWaWNSmIezEkkJGroEpfQmVSGUsbdCPgmcsvchLvJURkyeqQxgkFaYyARDFEGKzRcaHnZqmPMOmNVQQcDuEYzwWgOvxieErRutIhmEpiRBxmFTeuArWqgmEhhXtrHfyQVqaHgBZKCKSpmFUUZUGNrMeZzfZtTqvqzUORxhBYllCjyJCaDWxCDRupxzzYITDhlwFsDjtYcnvAjWIXukapPnQUTqsOgoiTqzHUvSIbbfgLiMVVOGbemZgZDNUkLFlxhLfZuxtIlBQEbjazTJMQtPXcNjCvlWRJraMIklzMswJWJLsBByYDEcNkBNYheSLMwefUrzWBgVIyimkcOCmDTVkAfdSJGqPflaQsMJepPebRsiPXIfYmUETWVtkHKjmxSgtkIiElLwJiyVYEAQydNZjeuoJTWjwTcKHbYqfXEwFlTMxWjfSIHJFGNlDLqCjqhHuYOJRieADPXoXQvxzuBSrVMSrVefICKqMpfoTKEnomkKyydMEFBGmdCTfLDkPhdatdroiSmZpfsFXGtsLuxEdTuKnYsOGFZWpOoyWSvOrFEdzFUAeYvMToBFQNaRfBmvakXsWHRODuulQhzQGMMppSxoBnztrciUHKdHNIvPKPjIXjvKiELppbEehIEdFryJOtVxXseQClDWAPqkYstTYYGOxRZJIYxKEoiAEwqSKjycdagfDxCXMQEvPdSKbzAzLsqJkIaGcsSDRgaSVrhyohKSuqaJQPJJNJaZzgzpYskCIxGQamDbvssPDfuAdtGutHDvm123969

执行完上述 Top 8 减法后，全仓可直接摘除与冻结 **超过 35% 的活跃维护表面积（30 个冗余页面路由、7 个子包、530+ 篇过期文档、90+ 个空转算法/编辑器/连接器模块）**，把原本被双轨兼容和重画 UI 吞噬的研发带宽 100% 夺回生产主航道。

### 3.3 终版 5 条反共识铁律

1. **【测试与上线铁律】零真人流量的 40 万行单测是逃避市场的防空洞；主干滞后线上超过 72 小时或积压超过 15 个 PR，自动触发全仓新特性熔断。**
   严禁再写任何脱离生产流量的算法对抗单测。此后每周固定发版至少 2 次，单次发版包含 SQL 迁移不超过 2 个，把工程荣耀从“合入第 600 个 PR”切换为“线上真实考生零故障完课率”。
2. **【交互人性铁律】账本必须铁面无私，首屏绝不当监考老师——先给“秒懂爽感 + 空心环正反馈”，48 小时后再上无提示盲测大锁。**
   废除 72 小时错题禁闭锁死与挫败峰值弹窗自评（`0116` 微探针默认静默）；首次拍题允许顺畅获得分步纠错并即刻点亮“受助通关·空心环”，把严肃的 `E2/E3` 独立掌握校验后置到 48 小时后的同族变式突袭复测中，消除前 3 分钟道德说教感。
3. **【算法极简铁律】在积累满 3,000 条真实人类跨日独立复测样本前，“确定性验算器 + 标准 `ts-fsrs` + 双账本硬隔离”就是线上唯一允许运行的认知引擎。**
   任何高阶认知模型（IRT-DCM 积分、FSRS-7 双稳态、Bellman DP、FIRe 传播）若无法在真实人类前向留出集（Holdout）上证明 Brier Score 显著优于原生 `ts-fsrs`，永久不得开启 `writebackAllowed`。
4. **【商业毛利铁律】宁可不卖低价月卡，绝不靠“模型降智”省算力；用“预置标准考纲卡带 + 确定性前置拦截 + 考季冲刺包/BYOK”锁死 65% 以上毛利底线。**
   理工科一旦因省钱降级小模型判错一道微积分或 PV 操作题，信任即永久归零。常规步骤优先走 `symbolic-equivalence` 与 `w3-*` 零 Token 验算；高频统考真题靠官方预编译卡带零边际成本复用；超出配额触发诚实算力包加购或引导极客开启 BYOK，绝不静默降智。
5. **【楔子死锁铁律】在“考研数学 + 计算机 408”单一楔子跑出 35% 次留和 20 笔陌生人真实付费前，多接任何一类泛人群都是自杀。**
   首屏默认砍掉“三入口自由选择”与文科/语言模板，未登录打开 `/try` 必须在 90 秒内直接体验一道高数含参极限或 408 操作系统/数据结构真题的“盲转录 → 确定性验算 → 变式预约”闭环。

### 3.4 90 天分阶段唯一 P0 / P1 / P2 行动路线图

http://googleusercontent.com/lmdx_content/UvJWEIfJTrKqdGqxXhGBaHLvWhmPhnRPDepLnzxKXxRzKXznjdijncZuDuJLeSYqmbanviZkUwGIMtZmFcQPuBFRQjhmrmJxObiIEdqajqLaWWWpohtWktCqstCshFxnptqOYeMRWvUDBuIrkshJwWAlRwHtgayPJQNMcTGnJgxEkGcTTlNRVWkzvwiUzFgHcGAGidiUKWnjgybpUGrxtzdRiBgPHRTlEbsFaKsDaWeasHikmweaYyovCeInkINGbugfKmEIhmzjOkIPgtbEefszPEqFEHSQCalwyDZsdPwmcVrpcBVPBbphipQqYrgqVBNWOdjGbnPlJBFebshlSufeTWqzjSWPcnjoyfetvyeYDUkfHMHiEWdDwsvwYMVhkOAswHLlcWIndMiEVIgFfXlMryHGJhmtILeDuHCGppfdvJuoVSMwEdLewJEncuvBhpJKsjQKpThYAnHDcGvRaSJLTEqnlwCcXldvugBxuetxirjQWTvFIVfPOyPeLEFqQVJlVosUcrGUQaboRfIIsYgYNBIBQxMQbxwUzyXxbzuGjmwyRwPezouosdiysfrPaCLogpsxjLdEJDBPtUxcsiOdTUPsHyesmWprzUlxjPjQIzKNEkzUwlmlVDjFIdFRNAgqwnBBAfdYYMZscTtUGOHoKmWtaGuSOtEmCceyYKrVHSsOZvzEkbThpIilqyyVXxDlcguWEJKJqVcBuGntWDXJnkffYDRLessWfGlMknywRYRAMRaSWaSWpjExdNxHDROsFtSJyXeoBTYUdxTXMwwVmyYsjLbHrAfleZHEJFHnWSojDZRwUCauiJVauNjjKoJrOiGkMuFSjmSjumGQfgiqqlhNtNCFknSYLIAouVINFFdtyNlwumlRugaqbcrkpvqsvpFeYZHQoTpfDzOPLcvyLmHZDbMLCAHoIyiBTLbqAiJgfrhjkztyVPLvbWdfFPvvaBqqIGAhFRouRGwOgquuPuEULbqrBbDXrFsQKoijjfUKSpgYYGWKSdAVpGEiczeraFRbvPFcITGoqvLMrMrDknKdTqYmSjLKuefKpdvhmKSsTvLWXxzHqfGUBjCEVdMwhpTEIfVGvKGwdQDUpFoeeZqUTTpILakCWbdyPxdWloMZGidYIXgYuXVKHkhzASFaUYFhTYPvxGbnRdEsmdLOYfzxbzpiciHMKRgBSgtBvoEamftmJIuvtUNfzAlIaIBKrxWNKEBmoPhmXaYuazNIEYbCXfnprcVPJnrDDPuSXjjqyVUEpnIGvutPshqVnuLHdUNJAhBQGPFxcQljUUtqBwErAoMExtgKngMllFEypHfoDNKDkNbofIDcleuEwugpXwXXtZkmGRVLTfcwEZrnHCXoOSlbiVHgXZOELenRfTkNwFHGosNzNieYaWYBVXLnNajDCBdIWnEnJNPqejVeCYUFkfpZTSuyTcegntscCxeLczeAHPzLiDUQsABfvhdeaDHPfpTsXRtOSOPZQyySFNQjDsjljYhheaKTBtOAAzrjntUtEdRomjPTsbnJDhTDSoIQwoAfaURIyJPMNJLoKGUEijLghbEIumgAUCJlUCwdQcEuEFCyppYgHGodlvqvFciVDfczhSAiLviEdYdrPXBMcKDrbuOaxweFXbHAuzvZoXuHiSyhArxXIVTdcVDFwpAflPcRpcOxatrdbujcUkRUhvMMPUAQWEIeODBMHXZAtpFePJQTLXdpUKZdLblHpzCoeCjvZCJyKbgQRuxgVttFleILcJaxBzYuJTKniXQasmbqYKWuZtMbzsYinYsoGEAirYOXjTLQwgqKylskGBMjXqyWKjJGckQJIHINoRMPJKvkAwewFyNQMqLbyGWRqtRGJcgsdMxLYLxcDeZEnXdbNzIoFVPFARjeaQsRQzEfWJSmeQTVEiXdMzLPpgtOhefUFxchUIGxeXhMjGTwtiooLYPRaBIHtwKOVotkLFMLqVWKCeqKsCHEQhZdPVLBVQttmqxjjwEmbxCBLzKUAIOTpPsZNMfuNKpfGQTlsVnNZxKRBbrSvQzRysWDAqEzXaUxKLNDzNXwloicpsmOnTFiFDDGibobpoZPmeuxPBmSHssGFIFFvxLpOtGlaoSvuueMkjidLSMnHBcwrisdSDHwgcuVMICzNeInNERXhzkeEzEXgMMsNYDRQKNTaWjDxifNYVJyxduOeyYnUwhEWMLiVLbQDxqmPPvSXnVawCqPUjnTChmrjqGmpHYQUEVWNDnixtuWXHomwYTJRkvHqevvuYBSmTgqRnREFBsETlXhUwncskbFOZsqIQYvEgjekxXAqOb123970

http://googleusercontent.com/lmdx_content/GTpWbPIwYPAgbqmkVdnxgOFJljPWprIpbTTSVibSdBOcfbRehXjliPGdAeNPnUEZnoyjtSdApMRDZCrcaegzKhMviAtzVXKlNCmlXCKvlFnuHkPFxzAcepMQPKBYIxfnzBdYaRtnqlglGxZlKJbFZhzsvYzQqRukoNNtnweJxzgpRbIPmvHuwXRiEzZEkwKsnkTvcAdMTbaOhBFUcYwQHjUvSetJgNpHgeyFORNNfAYNcQipNNabadILlDTcheIzQGKGWbdGjCNFnIrIXwOmJMrKAgngAkaVMRaOFnJTKgOeJrPsLmqUoJNlkwHsMnBISujujsnmdqyGutfuzNfLbtloaRNzZjFEKpuHzzZdUFsfHidOMLWhRLrPVDpiTkDBlBGIPpebkWuWtctIfKDPgwiaFhLtPWIBBiyhBWbyTytIhTicSoSADmbXKuSzEYabskPuXDrFhvVHQfZFNogtoWdSqsmg123971
