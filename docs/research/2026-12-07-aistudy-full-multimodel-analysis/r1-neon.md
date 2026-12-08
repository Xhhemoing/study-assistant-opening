<!--
- Model: 4 Neon
-->

---

AIstudy（`study-assistant`，主干 `adac01ea4`）当前的真实处境可以用一句话穿透：**你用金融级风控与学术论文级的工程自律，在真空里造了一座 34.6 万行源码、40.1 万行测试、117 个数据库迁移的“认知科学大教堂”，但它至今停留在零真实生产流量的实验室状态，且正在被自身的架构熵增、UI 分叉与教育洁癖拖垮。**

以下基于全仓源码实盘、迁移脚本 `0108`–`0117`、`epistemic` 与 `tutor-graph` 真实代码以及 2026 年 12 月外部市场现状，按 7 个维度做全量红队解剖。

## 1. 项目本质穿透与真假护城河分层

剥掉“终身学习 OS / 学习观 v4.6”的概念包装，AIstudy 在代码实体上是一个**“以确定性教育测量学和防作弊/防依赖协议为内核、强行套上全能笔记+通用 Agent+多人群课程外壳的重型单体 Web/Worker 系统”**。将全仓能力按稀缺性与生产实效严格切分为三层：

| 层级 | 定义 | 锚定代码实体 / 迁移 / 模块 | 红队定性 |
| :--- | :--- | :--- | :--- |
| **A. 真护城河** | 稀缺、有代码实体、1 个用户即刻生效 | `0109` 保密题库不可变状态机；`anti-sycophancy-gate.ts` + `w3-*.ts` + `symbolic-equivalence`（Sturm/根式/408 C 字节码）；手写盲转录隔离（`#543`）；`tutor-graph` 能力隔离；双账本硬分离（E0/E1 vs E2/E3）；`0113` `btree_gist` 双时态错因记忆；冷暂存箱与休眠不篡改稳定性（`#542`/`#550`） | **唯一能让你在 2026 年活下来的核心资产**。巨头通用 LLM 不会做、也不敢做强约束的确定性验算与防剧透闭环。 |
| **B. 纸面复杂度** | 理论优美、工程极重、但零真实数据喂养导致空转 | `epistemic` 全家桶（GH3/GH15/GL8 自适应积分、`calibration.ts` 三档经验贝叶斯、`fsrs-bistable-shadow.ts` 20 超参双稳态、`bellman-scheduler.ts`、`prerequisite-dag-evidence/repair`、`shadow-v2.ts`）；`stage0-simulator`（768 幕）；`cartridge-compiler`（GEPA）；`diagnostic-placement`（KST）；`exam-forecast`（Split CQR）；`commercial-resilience`；`resilience-canary-shredding`；`ADR-v3` AST 社区版提取门禁 | **典型的过早优化与论文驱动开发**。在没有数千名真实做题者日志之前，全是 `calibrated=false` 的死算力与维护黑洞。 |
| **C. 商品化包袱** | 已被 2026 大模型/成熟产品原生吃透，纯拖累 | `super-agent-router.ts` 正则路由 + `0117` `agent_runs` 通用 Agent 框架；`editor`（38 文件）/ `asset-graph`（20 文件）/ `/opening/map` 自由画布；`connectors/`（钉钉/IMAP/飞书）；`#571` 互动听讲与脉络图；`packages/senseweave`（75 文件仅 1 个 `src_ts`） | **立刻止血对象**。你花 40% 精力维护的“自由探索+笔记+Agent 外壳”，体验连 Gemini Notebook 和 RemNote 的尾灯都看不到。 |

## 2. 全栈架构与代码健康度解剖

### 2.1 “单测幻觉”与 CI 重力井
全仓 4,021 个 TS/TSX 文件中，源码 2,171 文件（~34.6 万行）、测试 1,850 文件（~40.1 万行），**测试/源码行数比高达 1.16:1**。这绝非健康信号，而是典型的**AI 代理驱动下的“单测幻觉（Unit-Test Mirage）”**：
- 编码代理极擅长为纯函数批量生成对抗性单测（仅 `tutor-graph.test.ts` 就堆了 Round-10/13/14/16/17 针对假想恶意 Verifier 的上百个边缘用例），把 CI 撑爆到必须把 integration 拆成 8 shards（`#538`）、拆分 handler/browser/static-tooling（`#569`）。
- 与之形成刺眼反差的是：`STATUS.md` 里从 M0 到 M4 的**几乎每一条端到端链路都标注“待用户浏览器验收”**。40 万行测试锁死了重构灵活性，却连“线上有没有跑通”都没验证过。

### 2.2 命名空间爆炸与双轨遗留
- **前端目录失控**：`apps/web`（1,846 文件）塞进 38 个页面、234 个 API Handler 和 46 个 `opening` 特性目录。仅“学习与教学”这一概念就裂变出 `teaching`（214 文件）、`planning`（130）、`assistant`（126）、`learning`（89）、`courses`（84）、`exam-sprint`（68）、`inbox`（58）、`v3`（45）、`review`（27）、`cards`（18）、`tutor`（17）、`study-session`（14）、`practice`（3）、`study`（2）共 **14 个平级重叠目录**。
- **API 与表结构双轨并行**：234 个 Handler 中，新域 `/api/opening/*` 与旧根路由 `documents/[id]`（9）、`explorations/[id]`（5）、`practice/[id]`（3）、`courses/[id]`（3）、`cards/*`（2）、`reviews/*`（2）、`assessment/*`（2）共存；数据库层旧表 `learning_events`、`practice_*` 仍未清理。
- **未还清的架构债**：`ADR-v3` 承诺在 `#460`/`#469`/`#474` 清除的 `database -> ai` 8 文件反向兼容依赖，截至 `ARCHITECTURE.md`（11-28）仍未拆净；根目录滞留 6 个 `spikes/*` workspace；`packages/senseweave` 塞了 75 个文件却只有 1 个 `src_ts` 和 0 个测试，属于高危 vendored 黑盒。

### 2.3 117 个 SQL 迁移与逻辑倒灌数据库
最危险的架构熵增发生在 `packages/database/src/migrations/`：
- **业务逻辑严重倒灌 PL/pgSQL**：`0114_opening_course_reserved_exposure_forward.sql` 删除了 6 张核心表的旧触发器，并在数据库里硬写了 `opening_removed_question_inputs(body jsonb)`——用 PL/pgSQL 拼接 ECMAScript Unicode 空白字符与中英文数学前缀正则（`example|例题|计算|求值`）去解析题目表达式。一旦正则需要调整或遇到多语言边界，你必须再发一次数据库迁移，彻底破坏了领域层与持久层的边界。
- **不可逆的迁移链锁死**：`0108` 与 `0111` 注释明确承认，老代码启动时执行 `npm run db:migrate` 会因 `MIGRATION_UNKNOWN_HISTORY` 直接报错退出，且“跨迁移回滚的登记流程尚未编写和批准”。

### 2.4 文档通胀与前端三线分叉黑洞
- **535 篇 `docs` 已经引发真源分裂**：`PRD.md` §2 写 9 类人群含中学生全部同等对待；`ARCHITECTURE.md` §7 写无 i18n、无年龄/监护人字段；`FRONTEND_UX_STANDARD_V46.md`（D17）却宣布“仅面向 18+ 成年自主学习者”且“D16 零新增 `0118+` 迁移”。文档体量已超过任何人类维护者的认知容量。
- **本地三套前端并行分叉**：主干 `feat/opening-release` 刚在 `#556`/`#562`/`#563`/`#571` 重做过 V3 工作台，本地又同时长出 `feat/low-attention-vellum-studio-20261207`（50 文件 Vellum）、`feat/continuum-studio-and-media-density-20261207`（15 文件 Continuum）和滞后 282 提交的 `wip/local-main-snapshot-20261207`（227 文件修改），且 Vellum 与 Continuum 均直接改写 `/opening/studio` 与 `tailwind.css`。这是工程心理学的典型逃避症状：**当主干不敢发生产、也不敢面对真实用户反馈时，团队/开发者会本能地去重画下一版更优雅的 UI。**

## 3. 核心算法与 AI 引擎的“代码实盘 vs 生产实效”验真

### 3.1 真正达到顶刊/工业级水准的亮点
1. **数值稳定性与防作弊不变量（`epistemic/quadrature.ts`、`gauss-hermite.ts`、`fire-credit.ts`）**：全 log-space 计算（`logSumExp`/`logSigmoid`/`logIrt`），在 IRT 斜率陡峭（`|a|*sd > 2`）时自动从 GH3 切入自适应 GL8 分段积分并带解析尾界；受助通道（`hinted`/`assisted`/`multi-draft`）严格零权返回原 `belief`；`fire-credit.ts` 物理禁止非 STEM 学科传播隐式信用（`isFireCreditAllowedForDiscipline`），并对星形扇出做总预算守恒（`scale = eventBudget / totalRaw`），上限锁死 `Math.log(1.2)`。
2. **反迎合确定性门禁（`packages/ai/src/opening/anti-sycophancy-gate.ts`）**：学生无论如何施压质疑，`if (event.type === "pressure") return state;` 直接无视情绪压力；仅信任确定性探针（`BigInt` 多项式求导、区间相等、LRU 缺页重放、`w3-probe`）和按模型家族去重的异家族盲解投票。
3. **防侧信道密码学级隔离（`packages/ai/src/tutor-graph/graph.ts`、`min-entropy-budget.ts`、`budget-isolation.ts`）**：用 `WeakMap` 隐藏内部控制句柄，对外暴露 `Object.freeze` 视图；在 `pure` 模式下预扣 1 bit 并把输出形态强行收敛为二元（`released` / `unverified`），连 Verifier 抛异常或异步微任务篡改预算都无法构造 0-bit 猜答案 oracle。

### 3.2 致命的实盘漏洞：“高射炮打蚊子”与系统性空转
1. **最震撼的代码穿帮：`tutor-graph` 在生产桥接层被彻底降维且预算失效**。翻看 `packages/ai/src/tutor-graph/runtime-bridge.ts` 第 30–84 行：
   - 核心引擎写了上千行极端严谨的多步错误传播、信息熵计数和 72h 冷静期逻辑；
   - 结果接入真实导师回合的 `runTutorGraphForTurn` 做了两件毁灭性的事：① 在 `practice` 模式下把学生的全部作答硬压成 **1 个步骤**（`id: "作答"`），跑完整个 `TutorGraph` 后只拼出两句写死的中文提示后缀之一（`"请用一个相关概念引导学习者复核自己的作答"` 或 `"请邀请学习者写出下一步并说明依据"`）塞给 LLM；② **每次调用都在函数内部重新 `createMinEntropyBudget(...)`，没有任何跨轮次持久化**！也就是说，耗费无数测试轮次打磨的 1.5-bit 预算和 72h 冷静期，在当前生产入口里根本没有跨回合生效。
2. **零真实样本下的 `calibrated=false` 全线空转**：
   - `fsrs-bistable-shadow.ts` 从类型定义上就焊死了 `mode: "shadow", calibrated: false, writebackAllowed: false`，内置 20 个神经突触超参（`bistableThreshold: 0.38`、`synapticTagCoupling: 0.42` 等）全靠拍脑袋设定；
   - `calibration.ts` 需要 ≥50 名去重真人独立首答才进入 Tier 2，1–49 人被截断在 `prior ± 0.6`，当前 0 真人样本下永远停在 Tier 0（直接退回人工标签 `easy=-1 / medium=0 / hard=1`）；
   - `prerequisite-dag-evidence.ts` 要求外部充分分层（`sufficient-external`）才能判定先修边方向，否则一律返回 `unadjusted` 并在 `prerequisite-dag-repair.ts` 的 `reconcile` 中被全部隔离丢弃；
   - `bellman-scheduler.ts` 用精确位掩码 DP（≤16 动作）去优化 `retentionGain` 和 `diagnosticInformationGain`，但冷启动期这两个输入本身都是未校准的虚数——**用精确动态规划优化噪声，只会得到“精确的错误”**。
3. **规则路由与网关脆性**：`super-agent-router.ts` 的 `deterministicRoute` 用硬编码中英文正则按标点切句做意图分发（`测验|出题|考我` 映射 `blind_quiz`），口语化表达极易漏判；`apps/worker/src/runtime/model-gateway.ts` 明确声明不自动 fallback，且 `teaching.solve` 未配置独立异家族环境变量时直接抛 `OpeningModelRoutingError`，一旦单个供应商接口抖动，编译与批改队列将成片失败。
4. **反直觉的用户阻力**：`tutor-graph` 纯验证态为了守住 1.5-bit 熵上限，哪怕学生写了 3 步详细推导，系统也只会复读 `"请先复查本题条件与已有步骤的推导依据，你会先检查哪一步？"` 甚至 `"Attempt recorded."`，触发上限直接锁死 72 小时。这在信息论上是优雅的，在真实学习交互中则是**灾难性的冷漠与卡死**。

## 4. 产品体验、信息架构与用户心智毒舌诊断

代入一个真实场景：**晚上 10:15，一位刚学完一天考研高数/408 或备考雅思的学生，带着疲劳和焦虑打开 AIstudy，只想赶紧搞懂今天卡住的一道极限题或一段 Task 2 作文。**

1. **战略失焦：“9 类人群全部同等对待”等于没有用户**。`PRD.md` §2 把考研考公、大学课程、雅思、海外学生、职场技能、研究写作、兴趣自学、终身学习、中学生全部列为同等目标人群。这直接催生了 38 个页面与 46 个特性模块：高数刷题需要极速拍题判错与错题复刷，研究写作需要自由块编辑与双链，把它们塞进同一个壳层，结果谁打开都像进了航空驾驶舱。
2. **路由与导航的精神分裂**：
   - `navigation.ts` 表面上只留了 3 个顶层入口（今日 / 探索 / 资料），实则是**强行扫进地毯下**：`今日` 吞并了 `today`、`courses`、`review`、`cards`、`sprint`、`practice` 6 个独立心智空间；`探索` 吞并了 `agent`、`assistant`、`suggestions` 3 个入口；单门课程内部又分裂出 `study`、`study/span`、`study/matrix`、`handouts`、`teachback`、`exam`、`escalations` 7 条平级路由。
   - 更糟的是 `ARCHITECTURE.md` §6 暴露出开关分裂：`studySessionV2` 关闭时导航是“学习/复习/资料”（没有探索），开启时变成“今日/课程/探索/资料”（复习入口消失）。晚 10 点的用户根本分不清自己该去 `agent`、`assistant`、`study`、`span` 还是 `practice`。
3. **高完成度代码 ≠ 可用体验（教育洁癖反噬首日激活）**：你的产品把大量交互设计建立在**“预设用户随时想偷懒作弊”**的防御心态上——拍完手写题先锁在盲转录界面核对低置信度符号；PDF 解析被毛玻璃封印，单击打不开必须长按 600ms；求助 AI 被反问定义域；好不容易在提示下做对了，系统冷冰冰地标上 `E1 受助 · 不计入独立掌握`；想重新批改还要弹窗签一份防双扣费协议（`0111` `double-charge-v1`）。**在用户还没体验到 1 次“这工具太懂我、帮我省了半小时”的爽感之前，先给他套上 5 道学术道德枷锁，90% 的真实用户会在第 3 分钟关闭标签页回到 ChatGPT 或豆包。**

## 5. 发布梗阻与“只合不发”的系统性拆弹方案

当前线上停留在 `7ff0ee5a`（迁移 `0107`），而主干已推进到 `adac01ea4`（PR `#584`，迁移 `0117`），**积压 10 个未上生产迁移 + 150+ 已合入 PR**，连唯一真源状态表 `docs/STATUS.md` 都停留在 2026-11-25（迁移 `0113`），落后近两周。

### 5.1 “研发狂飙、生产冰封”的 4 大致命危害
1. **迁移爆炸半径失控**：`0115_opening_source_processing_policy.sql` 并非纯增量迁移，它直接在迁移事务内对 `read_only` 资料执行**破坏性 `DELETE`**（删除 `opening_source_chunks`、`opening_source_visual_recognitions`、`opening_pdf_parse_segments`、`opening_jobs` 并把 `parse_state` 置为 `failed`）；`0113` 依赖 `btree_gist` 扩展；`0114` 删改 6 张核心表触发器；`0117` 重写 `opening_jobs_kind_check` 约束。10 个迁移一把梭上线，任何一环失败都会陷入“前进失败、老代码又因 `MIGRATION_UNKNOWN_HISTORY` 无法回滚”的死锁。
2. **闭环反馈彻底断链**：150+ PR 在零生产数据下盲飞，连 `#448`/`#477`/`#499` 等“等待指定模型后补审”这类自设流程卡点，都在不断延长冰封期。
3. **本地分叉持续腐烂**：线上不动，主干和 Vellum/Continuum 越走越远，合并冲突成本呈指数上升。

### 5.2 低风险三批拆弹上线方案（严格锚定 `0108`–`0117`）

| 阶段 | 时间窗 | 精确范围 | 拆弹要点与硬门禁 |
| :--- | :--- | :--- | :--- |
| **Step 0：冻结与镜像预检** | Day 1–2 | 全仓 Feature Freeze；生产库脱敏快照恢复至隔离 Staging | 跑通 PR `#559` 预检 SQL，**重点核查生产库 `opening_privacy_exclusions` 命中行数**（评估 `0115` 删除面）；确认生产 PostgreSQL 具备 `CREATE EXTENSION btree_gist` 权限；书面确立“只进不退 + 向前兼容”发版原则，彻底放弃跨迁移回滚老代码的幻想。 |
| **Batch 1：纯增量安全表** | Day 3–4 | 迁移 `0108`、`0109`、`0110`、`0111`、`0112`（均为新表或可空列） | 先在维护窗执行迁移，发布保持 `studySessionV2` 与新特性开关**默认关闭**的构建版本；验证现有 `0107` 老链路（登录、PDF 解析、基础问答、复习）100% 无回归。 |
| **Batch 2：扩展与触发器** | Day 5–7 | 迁移 `0113`（`btree_gist` 双时态表）、`0114`（触发器替换） | 优先在 Staging 压测 `0114` 的 `opening_removed_question_inputs` 性能（如存在锁表风险，立即剥离 PL/pgSQL 解析逻辑移回 TS 应用层）；上线后仅对开发者与 3 个内部账号开白名单验证。 |
| **Batch 3：破坏性策略与运行态** | Day 8–10 | 迁移 `0115`（先逻辑备份受影响 4 张表）、`0116`、`0117` | 上线后默认关闭 `agent-step` 自动扇出与 `anomaly_escalations` 写入；白名单跑通 10 次完整端到端流程（PDF 解析 → 拍照盲转录 → 确定性判分 → 复习），并立下铁律：**此后每周固定发版 2 次，单次发版包含迁移 ≤ 2 个，禁止再次积压超过 15 个 PR。** |

## 6. 2026 外部市场与竞品坐标系（联网核实现状）

对照 2026 年底真实市场格局，AIstudy 的通用壳层已被巨头与成熟工具夹死，但垂直硬核闭环仍存在清晰生态位：

| 竞品 | 2026 真实产品与定价现状 | 对 AIstudy 的杀伤点 | 竞品的真实死穴（AIstudy 切口） |
| :--- | :--- | :--- | :--- |
| **Gemini Notebook（原 NotebookLM）** | 2026 年 7 月正式更名；免费版即给 100 笔记本 × 50 资料，原生支持闪卡、测验、思维导图、PPT、离线 Audio/Video Overviews；Pro 约 `\$20/月`（[Gemini Notebook](https://notebook.google/students)，[Studyflash 2026 评测](https://studyflash.com/blog/notebooklm-vs-study-apps)） | **彻底杀死** AIstudy 的“资料库 + 引用问答 + 自动出闪卡/脉络图”叙事。 | **至今无间隔重复调度（无到期日/遗忘曲线）**，无独立验证账本，无法阻断流利度幻觉。 |
| **ChatGPT Study Mode / Claude Learning / Gemini Guided Learning** | 2026 年三大实验室全量标配苏格拉底引导模式；ChatGPT Study Mode 全计划免费，Gemini 学生免费期于 2026 年 3 月结束改为 `\$9.99/月`（[AI Study Modes 2026](https://www.youtube.com/watch?v=mQUXc1Dim50)，[iatroX 2026 评测](https://www.iatrox.com/blog/chatgpt-study-mode-vs-gemini-guided-learning-vs-claude-learning-mode-medical)） | **彻底商品化**通用对话伴学与分步提示，零新订阅门槛。 | ① 均有“逃生舱”，用户一句“直接给答案”即破功；② **无跨天记忆与延迟复测**，周二错题周五不会回来考你。 |
| **Math Academy** | 坚持 `\$49/月`（年付 `\$500`）无免费试用，覆盖 4 年级至大学微积分/线代/概统/ML 数学，靠人工知识图谱 + FIRe 封神（[Math Academy](https://www.mathacademy.com/)，[Courses](https://www.mathacademy.com/courses)） | 证明硬核备考者愿为**真实提效**支付高溢价，而非为聊天框买单。 | **仅限纯数学、封闭内容、不支持自带讲义/真题**，新课产出极慢。 |
| **RemNote** | Free / Pro `\$8/月` / Pro+AI `\$18/月`（年付，2 万 AI 积分），打通 PDF 标注、闪卡、Exam Scheduler、手写、录音转写与 AI 批改（[RemNote Pricing](https://www.remnote.com/pricing)） | 与 AIstudy“笔记+PDF+闪卡+考试排程”重叠度最高，定价极卷。 | 缺乏符号级确定性验算器、盲转录防幻觉和严格的受助/独立双账本。 |
| **Anki + FSRS / Khanmigo** | Anki 生态 FSRS-6 已成标配并向 FSRS-7/RWKV 演进（[r/Anki 2026-11](https://www.reddit.com/r/Anki/comments/1y97cl9/now_you_can_contribute_to_the_next_generation_srs/)）；Khanmigo 教师免费、学生 `\$4/月`（[Khanmigo Pricing](https://www.khanmigo.ai/pricing)） | 封死了“纯刷卡工具”和“低价通用 K12 辅导”的商业天花板。 | Anki 制卡门槛高、无解题过程诊断；Khanmigo 强绑定可汗内容库。 |

### 不可替代生态位与商业化死穴
- **唯一可打的生态位**：**「自带真题/讲义（BYO Materials）+ 高利害硬核考试（考研高数/408 或 雅思写作）的确定性防幻觉验算 + 不可自欺的 7 天延迟复测闭环」**——本质上是做 **BYO 版的 Math Academy**。
- **Open-Core 战略死穴**：对 2C 备考产品搞 Apache-2.0 Open-Core 是严重的路径误判。99.9% 的考研/雅思学生不可能自己部署 Postgres + pgvector + Redis + BullMQ + Docling + 异家族盲解模型。为社区版维护 `ADR-v3` 和 AST 泄漏扫描纯属消耗核心研发带宽。
- **单价与毛利死穴**：你的一条完整教学链路要串联 `parse` + `embedding` + `knowledge.extract` + `teaching.compile` + 异家族盲解 `teaching.solve` + 手写视觉盲转录 + 多轮 Tutor。若卖 `\$8–\$18/月`（或国内 ¥29–¥59/月）给重度刷题用户，推理成本会直接击穿毛利。**破局锚点**不是在代码里写 `commercial-resilience` 降级模型（降级会毁掉数学/408 判分准确率），而是：① 用确定性验算器（W3 / 符号等价 / 408 字节码）前置拦截 70%+ 常规步骤判分，把 LLM 仅留给自然语言解释；② 放弃月付低价笔记定位，切入**按考季收费的垂直提分冲刺包**（锚定 Math Academy `\$49/月` 或线下真题批改/1v1 纠错心智）。

## 7. 大刀阔斧做减法清单 + 90 天最高 ROI 行动路线

### 7.1 立刻冻结 / 封存 / 砍掉清单
1. **前端三线分叉终极裁决**：**立刻归档冻结 `feat/low-attention-vellum-studio-20261207`、`feat/continuum-studio-and-media-density-20261207` 与 `wip/local-main-snapshot-20261207`**。坚守主干 `feat/opening-release` 既有 `v3` 壳层，最多从中人工挑出 ≤300 行纯排版/留白 CSS 补丁合入主干，**严禁在拿到 30 个真实活跃用户前再做任何 UI 重写**。
2. **页面从 38 个砍至 ≤8 个可见主入口**：仅保留 `/try`、`/login`、`/opening/today`、`/opening/agent`、`/opening/courses/[id]/study`、`/opening/review`、`/opening/library/[id]`、`/opening/settings`。下线或隐藏路由：`/opening/map`、`/opening/assistant`、`/opening/suggestions`、`/opening/courses/[id]/study/matrix` & `span`、`/opening/courses/[id]/escalations`、`/opening/courses/[id]/teachback`（保留对话内形态即可）。
3. **冻结空转算法与周边模块**：冻结 `epistemic`（`fsrs-bistable-shadow`、`prerequisite-dag-*`、`bellman-scheduler`、`shadow-v2`、`calibration`）、`stage0-simulator`、`cartridge-compiler (GEPA)`、`diagnostic-placement (KST)`、`exam-forecast (Split CQR)`、`commercial-resilience`、`resilience-canary-shredding`、`offline-companion-bridge`。生产只跑标准 `ts-fsrs` + 双账本硬门槛。
4. **砍掉非核心外围债务**：停止开发和维护 `connectors/`（钉钉、IMAP、飞书）、Open-Core 社区版提取与 `ADR-v3` 扩展；清理根目录 6 个 `spikes/*` workspace；将 535 篇 `docs` 中 95% 的研究稿移入 `archive/`，全仓只维护 3 份活文档（产品真源、生产架构、上线 Runbook）。

### 7.2 五条反共识硬判断

1. **40 万行单测当前是项目的最大阻力，而非质量护城河**
   - **证据**：1.16:1 的测试/源码比、8 shards 集成 CI、150+ PR 积压却 0 真人线上验收，说明测试体系已经沦为“让 AI 代理自我感觉良好”的仪式，而非保护真实用户流量的防线。
   - **反证条件**：上线后连续 30 天保持每周 ≥2 次小步生产发布、CI 总耗时 < 6 分钟且线上 P0 故障为 0。
2. **“教育洁癖”在冷启动期会杀死激活，必须先给爽感、后上锁链**
   - **证据**：`tutor-graph` 纯验证态为守 1.5-bit 只复读保守句、手写先锁盲转录、PDF 答案长按 600ms 才露一行、受助做对零掌握反馈，直接对抗晚间备考者的即时负反馈耐受度。
   - **反证条件**：50 名真实考研/雅思陌生用户盲测中，强约束组的 14 天留存率与主动复测率显著高于“先给清晰纠错、48h 后再无提示突袭检验”的渐进组。
3. **AIstudy 真正值钱的不是贝叶斯认知模型（`epistemic`），而是“确定性验算 + 盲转录 + 双账本”**
   - **证据**：`epistemic` 全线 `calibrated=false` 且依赖大样本，0→100 用户阶段毫无优势；而 `symbolic-equivalence`、`w3-*`、`anti-sycophancy-gate`、盲转录和 `0109` 保密题库在服务第 1 个真实用户时就能提供 ChatGPT/NotebookLM 绝对给不了的零幻觉判分。
   - **反证条件**：积累 ≥10 万条真实独立作答后，`hsrs-fire-dcm-v1` 在 7 天未见题 Holdout 上相对 `ts-fsrs` 取得 >5% 的 Brier/LogLoss 优势并带来可测量的考试提分。
4. **Open-Core 社区版是战略负资产，应彻底转向闭源垂直 SaaS（保留免费导出，停建社区版）**
   - **证据**：`ADR-v3` 消耗极高 AST 静态分析与包解耦成本，而目标 C 端备考者完全没有自托管重型全栈服务的能力与动机。
   - **反证条件**：在不投入核心研发推广的情况下，90 天内有 ≥20 名外部开发者/机构基于 `cartridge-sdk-lite` 贡献高质量题库卡带并带来可观自然注册。
5. **只切单一人群单一刀口（二选一：考研高数+408 或 雅思写作），存活率比“三入口九人群”高一个数量级**
   - **证据**：通用资料学习已被 Gemini Notebook（免费）和 RemNote（`\$8–\$18/月`）封死，而 Math Academy 靠单一硬核学科做到 `\$49/月` 高口碑复购。
   - **反证条件**：不做任何垂类收敛，当前三入口通用形态在自然流量的 100 名新用户中跑出 ≥25% 的第 4 周留存。

### 7.3 未来 90 天唯一最重要的 3 件事（P0 / P1 / P2）

- **P0（Day 1–14）：拆弹发生产，彻底终结“只合不发”**
  - **动作**：按第 5 节三批方案跑完 `0108`–`0117` 上线；封存所有本地 UI 分叉；修复 `tutor-graph/runtime-bridge.ts` 预算未持久化与单步压缩等假接线问题。
  - **真实验收标准**：生产环境 SHA 追平主干且此后滞后 ≤ 3 天；线上真实账号跑通 10 次连续“PDF 上传（含公式）→ 拍照手写盲转录 → 确定性验算 → 复习队列入池”全链路，失败率 < 2%、P95 延迟 < 15 秒。
- **P1（Day 15–45）：单刀口引入 30–50 名真实高利害考生，拿到真实人类数据与 D7 金标**
  - **动作**：二选一锁死单一旗舰刀口（优先推荐**高数 + 408**，因为你的确定性符号验算与 C 字节码解释器壁垒最厚）；把新用户首日路径压缩至 3 分钟内完成“上传/选题 → 独立作答 → 确定性精准纠错 → 48h 后无提示复测”；同步收集 ≥100 道真实作答的 D7 人工金标校准批改准确率。
  - **真实验收标准**：入驻 ≥30 名非开发者真实考生；首日激活率（10 分钟内完成首个有效作答）≥ 60%；第 2 周自然留存 ≥ 35%；人工金标抽检批改误判率 < 5%。
- **P2（Day 46–90）：核算真实单位经济模型并验证真金白银付费**
  - **动作**：基于前 45 天真实生产日志，统计每活跃用户月均模型成本，把能用确定性引擎拦截的判分彻底剥离出高价 LLM 路径；打破 PRD 中“Beta 期绝不测付费”的舒适区，对高价值冲刺闭环上线最小季卡/月卡收款验证。
  - **真实验收标准**：单活跃用户月均 AI 推理成本压至 ≤ ¥15（或 `\$2.5`），毛利率 ≥ 70%；跑通至少 **10–20 名陌生真实用户的真金白银付费转化**（客单价 ≥ ¥49/月或 `\$19/月`）。只有拿到这 10–20 笔真实付款，才有资格讨论是否解冻 `epistemic` 的高阶算法。
