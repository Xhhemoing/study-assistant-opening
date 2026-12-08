# AIstudy 终局产品、架构与全端设计总纲语录（Master Bible · v3.0 生产开工终版）

> **文档性质**：AIstudy 全项目唯一单一事实总纲（纯 Markdown 工程与产品语录，非网页格式，已达 D16 生产冻结标准：零新增 `0118+` DDL 表、零 `SRS_VERSION` 迁移、零增加人类手动负担）。
> **双阶重度会审演进**：
> - **v1.0 → v2.0（四家异构源码盲审）**：`GPT-6.2-Astra` × `Gemini 4 Carbon` × `GLM-5.3` × `DeepSeek V4.1`（档案：`docs/research/master-bible-audits/`）；
> - **v2.0 → v3.0（Gemini App `TIER2` 5 轮红蓝重度推演 + 2027-03 线上验尸压测）**：REAL `4 Carbon` × REAL `4 Neon`（含云端 Python 单位经济压测，9 份全过程档案：`docs/research/master-bible-gemini-deep/`）。
> **锚定代码基线**：`apps/web`、`apps/worker`、`packages/ai`、`packages/contracts`、`packages/domain`、`packages/database`（迁移 `0085`–`0117`）。

---

## 一、核心定论与十条不可违背红线（Product Thesis & Iron Laws）

### 核心语录
1. **一个本质产品，而非多人群拼装菜单**：自由探索大学生、刷题考试党、强引导新手与离网高中生，差异不在功能割裂，而在「主导权光谱（人主导 ⇄ Agent 主导）」与「介质节律（实时在线 ⇄ 离线/周级纸电脉冲）」。前台永远是一间安静的暖纸书房，通过首屏动作隐式塑形，严禁进门弹出“身份选择墙”。
2. **首启 3 秒零素材冷启动**：新用户零素材打开，首屏呈「万能暖纸书案（拖入/拍卷/选文件）+ 4 张起手纸笺」，必须支持 **3 秒内一键点入内置预解析示例论文的沉浸精读**（随包预载、免上传、内置活体公式微实验与 1 枚已印证青瓷笔记），上传与后台解析永远异步并行，绝不让新用户面对空白书房。
3. **纸面之静，精机之内（Vellum Surface, Precision Engine）**：日常阅读与推导遵循京都暖纸出版物美学（呼吸留白、低对比次墨、零按钮墙）；所有工程重器（多助手协作、MCP 权限治理、Skill 渐进披露、协议审计）按需显影，开发者接口实测台收进 `?dev=1` 开发者模式。
4. **零羞辱的诚实双账本（Zero-Shame Honest Dual-Ledger · 调度与印记解耦）**：彻底废除“考官式强制阻断”（不锁死 AI 总结、不逼写 3 分钟作文、不强行遮黑原文），**同时严禁使用 `0.5×S / 1.25×S` 篡改 FSRS `stability`（避免“先看再证 = 0.625×S”反向惩罚与到期雪崩）**：
   - **调度唯一真源**：FSRS 沿用仓库现有 `packages/domain/src/srs/scheduler.ts` 调度（V1.0 不触碰 `SRS_VERSION` 迁移），`assisted` 仅作为只读影子暴露记录，永不向前推挤 `dueAt`；
   - **三态视觉印记**：未核验（浅灰圆点）→ 受助/速览（**空心青瓷环**，凡当次会话已看译文/提示/AI 解析，同日合卷复述亦仅归受助并排期 `≥24h` 冷变式）→ 独立印证（**实心青瓷印**，普通 `quiz-check` 仅给即时反馈不盖实印；**唯一由服务端变式作答证据 `opening-card-variant-grade.ts` 在「零暴露初见盲测通过」或「跨 `≥24h` + 同原子 `familyKey` 不重皮冷变式通过」时授予**，同次重试只计一次，触发 `300ms` 纯 GPU 落印）。
5. **双一等公民主场，单一暖纸壳层**：完整 Agent 工作台与完整纸面/论文舞台共栖于同一个 `VellumWorkspaceShell`，共享同一条顶栏、同一份底层认知状态、同一套焦点游标与同一套服务端围栏裁决。

### 十条一票否决红线
1. **亲写主权不可侵犯**：遵循 `packages/ai/src/roles.ts` 的 `allowFormalAssetMutation: false` 铁律；正式文档块（`documents` `confirmed` = `HUMAN_SOVEREIGN`）对 Agent 物理只读，Agent 只产出候选提案（`candidates / assistant_proposals / revision-proposals` = `AGENT_CANDIDATE`），经显式采纳才洇墨转正并支持单次 `Cmd/Ctrl+Z` 原子撤回。
2. **真实封卷与隐私围栏全通道一致**：废除不存在的 `EXAM_SEALED` 虚构代号，写死仓库真实三件套——`opening_privacy_exclusions` 排除 + `course_asset_memberships.purpose = 'mock_exam'` 整源隔离 + `list_review_cards` 剥离 `back` 与 `blindQuizReference/quiz-check` 闭卷回执；同时覆盖文件、子步骤与外部工具通道。因 `mock_exam` 为整源排除，**合卷态 UI 必须显式置灰页边伴学与沙箱按钮并给行内理由「合卷中不可验算」**，杜绝静默失明。
3. **静态缓存前缀零污染与输入脱敏**：`SKILL.md` 热加载只以尾部 `tool_result` 渐进披露注入，严禁改写 System Prompt 击穿 KV-Cache；文件与 PDF 正文注入上下文前必须执行内容级凭据/高熵密钥扫描脱敏。
4. **持久审批门与分级落盘**：审批门由服务端 `agent_runs` 步级 `awaiting_approval` 持久化驱动（刷新无损恢复，替代纯内存 Promise）；V1.0 唯一写落盘通道为云端正式笔记与复习卡（`execute-agent-action.ts`），本地文件仅供只读+差异预览+「另存应用内笔记」；真实本地磁盘 Diff 写回与撤回归 V1.1 Local Companion；沉浸态下待审提案收拢为页脚单行微胶囊（按 `A` 展开）。
5. **1280px 单轨接管与物理互斥**：工作台接管全局单层左轨（严禁与旧壳层双左栏嵌套）；`<1440px` 下左抽屉（`268px`）与右伴学抽屉（`340px`）严禁同开，进入 `◫ 并排研学` 时左轨自动收拢为 `48px` 图标脊柱，扣除 `scrollbar-gutter: stable` 后主纸面净宽恒定 `≥892px`。
6. **390px 单底栏、软键盘零遮挡与零裁切**：进入单篇研学/论文态自动隐藏全局 `MobileTabBar`，底部仅留唯一 `48px` 拇指胶囊（含 `safe-area-inset-bottom`）；`visualViewport` 软键盘弹起时自动收起底栏胶囊；通知走流内非覆盖条，严禁横向溢出（`overflowPx === 0`）或遮挡输入框/按钮。
7. **废除高频误触悬停与显式 `Esc` 层级栈**：跨页公式、图注与引文透视统一采「点击原位折叠卡（`INPLACE_PORTAL`）」，严禁 `250ms` 悬停闪烁；`Esc` 严格按层级栈逐层关闭最内层（模态/透视卡 → 合卷抽屉 → 侧边抽屉 → 沉浸模式 → 回 V14 工作区），绝不跨层跳退。
8. **10 秒评级撤销与极简草稿防丢**：复习评级提交后 **10 秒内可撤销**（追加补偿记录不篡改历史），防手滑误点永久弄脏账本；费曼口述、自述与笔记草稿 `800ms` debounce 写本地 `localStorage`（Last-Write-Wins + 满额自动淘汰最旧 5 条，零弹窗），刷新或断网后自动轻提示恢复。
9. **零焦虑透明计量**：阅读、编辑、已解析页引用、FSRS 复习、浏览器 WebWorker Pyodide 轻量验真与 SHA-256 命中缓存永久 `0 单位`；高消耗动作前温柔预估，失败重试绝不重复扣费。
10. **前台零工程黑话**：默认视图严禁裸露 `0117`、`0113`、`JSONRPC`、`privacy_epoch`、`Checkpoint` 等后台实现词，技术与接口实测台统一收进 `?dev=1` 开发者模式与可展开的「写入详情 / 协议审计」抽屉。

---

## 二、Kyoto Vellum 视觉、暗色与无障碍工艺（Design System）

### 1. 昼夜双主题令牌（以 `data-skin="vellum"` 接管旧 `frost`，全量通过 WCAG AA ≥ 4.5:1）
- **昼间暖纸（Day Vellum）**：主纸基 `#F8F5EE`（叠 `0.02` 和纸微噪）、侧轨 `#F1ECE1`、浮卡 `#FDFBF7`、代码/公式底 `#EFEAE0`、细发丝边 `rgba(34,30,26,0.09)`。
- **夜间墨玉（Night Ink）**：主背景 `#141513`、侧轨 `#1A1C19`、浮卡 `#1D1F1C`、代码/公式底 `#20221E`、细边 `rgba(234,229,217,0.10)`；扫描 PDF 与拍卷白底在夜间采纸基柔暗映射至 `#1D1F1C`，**豁免插图、热力图与红笔批注反相**。
- **六级矿物墨色语义**：
  1. 原书铅字 / 英文正文：`#221E1A`（夜 `#EAE5D9`，`14.6:1 / 14.1:1`），衬线体 `Newsreader / Source Serif 4` `16.5px / 1.72`；人类亲写笔记以左侧 `2px` 浓墨边线 + 暖白卡片底显式区分所有权；
  2. 松烟次墨 / 中文对照：`#585148`（夜 `#B8B1A5`，`5.6:1`），`Noto Serif SC` `15px / 1.76`；
  3. 青瓷 `#236752`（夜 `#3D997A`）：独立实印、采纳洇墨、正向 Diff、验证通过；
  4. 朱砂 `#B33C2E`（夜 `#E07465`）：卡壳、负向 Diff、闭卷火漆、逾期高危；
  5. **校准琥珀 `#915510`**（夜 `#D48B35`，在四类昼底均达 `4.99:1–5.79:1` ≥ AA）：待人工审批、低置信 OCR `1.5px` 手绘波浪线、双时态金缮纹；
  6. 蓝染 `#33527F`（夜 `#7FA3DC`）：多助手协同、Sioyek 原位透视、外部文献与 `2px` 键盘焦点环。

### 2. 学术排版、金缮预算与无障碍硬约束
- **印刷级数学排版**：定积分上下限叠排、分式实体横线、斜体变量与规范下标（`√dₖ`、`O(n²)`），严禁原始 `^`/`_` 直出正文。
- **金缮纹显示预算**：曾犯错并攻克的段落，左缘实心青瓷印下方**最多画 1 道 `1.5px` 琥珀竖纹 + 数字角标**（点开才看完整双时态修正史），防多次修正变成条形码。
- **无障碍与 IME 防误触**：Diff/待校强制配 `+ / - / 待校` 文本标与 `aria-label`；单键快捷键（`F/L/J/K/B/E/R/A`）在输入框与中文 IME 组合态（`isComposing / keyCode === 229`）硬屏蔽；响应 `prefers-reduced-motion / transparency` 降级模糊与渐变动效。

---

## 三、统一五原子认知内核与三切片前端架构

### 1. 五原子最小内核（零新建平行表，1:1 映射现有仓储）
1. **`SourceAnchor`（V1.0 极简 4 字段子集）**：V1.0 仅含 `{ srcId, page, segId?, eqHash? }`，按 `data-eq-hash → data-seg-id → data-page` 同步 DOM 直跳（`<15ms`、跨形态视线位移 `p95 ≤ 12px`）；`v / bbox / t / sheet / TextQuoteSelector` 保留为 `@aistudy/contracts` 可选槽位于 V1.1 启用。
2. **`KnowledgeAtom` & `Micro-Trap`**：单科收敛 `150–300` 个骨干原子，细碎变式/坑点作子陷阱挂载其下。
3. **`ArtifactBlock`**：直接映射本仓 `documents`（`confirmed` = `HUMAN_SOVEREIGN`）与 `candidates / assistant_proposals / revision-proposals`（`AGENT_CANDIDATE`）。
4. **`CognitiveEvent`**：只追加双账本事件流，驱动 `card_review_states`（`0085`）与 `v3_bitemporal_misconception_edges`（`0113`）。双时态修正目前闭合旧错因边并标受影响卡片待复核；V1.1 如引入回溯重放，强制单调到期下限 `dueAt' = max(dueAt, now + 24h)` 与确定性排序 `(lower(tx_range), revision_id)`。
5. **`WorkspaceContext`（三切片隔离）**：① URL 锚点真源（主视图/纸面子形态/全介质锚点）；② `ShellViewportReducer` 纯函数视口互斥机；③ 服务端 `agent_runs`（`0117`）/`privacy_epoch`/预算只读投影——严禁高频滚动触发全树重绘。

### 2. 五个跨场景共享 UI 原语（彻底消灭 V14/V15 双套代码）
在 `apps/web/src/features/opening/` 下仅建 **1 个统一壳层 `VellumWorkspaceShell` + 5 个共享原语**：
1. **`MediumStage`**：按 `source.kind` 原地插拔纸面舞台（论文 PDF、活页笔记、拍卷、音视频），顶栏恒定，纸面子形态下沉为舞台顶部 `36px` 内嵌眉栏；
2. **`InplacePortal`**：统管点击式 Sioyek 引文/公式透视卡、Tier 1 纯前端确定性微实验（含通用降级路径：无内置实验公式自动提供「复制 LaTeX」）与低置信切图纠偏；
3. **`InkDiffCard`**：统一承载云端 `AgentAppAction` 提案与 V1.1 本地 Hunk Diff（沉浸态收拢为页脚单行微胶囊）；
4. **`SealVerifyDrawer`**：统一承载闭卷抽考、30 秒费曼讲回与变式独立核验（去监考化诚实合卷：拉起即 `AbortController` 断流伴学 + 请求头 `X-Seal-Session: 1` 物理剥离答案 + 双语停留 `≥5s` 暴露心跳，不设易死锁的跨标签 TTL 监考锁）；
5. **`OmniComposer`**：自适应中央执行流、340px 页边伴学与移动端底栏，复用 `/` 技能、`@` 锚点与 `/steer` 实时转向。

---

## 四、统一暖纸壳层与端到端交互剧本（V14 × V15 无缝缝合）

### 1. 唯一顶栏与导航缝合契约
- **48px 单一顶栏**：左（侧栏开关 + 印章 + 课程切换 `list_courses`）· 中（工作区三态 **`[ ✦ 助手台 | ◫ 并排研学 | ◈ 资料 ]`**）· 右（服务与待复习脉搏胶囊 + `沉浸学习 F` + 昼夜切换）。
- **V14 ⇄ V15 原地无损缝合**：在 V14 任意位置点开一篇 PDF 论文，**不跳页、不换壳**，直接在纸面舞台（并排右栏或全宽纸面）原地激活 `36px` 论文眉栏——收敛为 **3 形态（`原页 / 精读 / 图谱[V1.1全量]`）× `双语开关`（行锁死网格只写一次，大公式 `grid-column: 1 / -1` 跨列居中）**；按 `F` 将当前纸面舞台原地推入全屏沉浸态，`Esc` 按层级栈逐层退回。
- **左侧四页签单轨（`协作 / 文件 / 扩展 / 计划`）**：桌面进入 `◫ 并排研学` 自动收拢为 `48px` 图标脊柱（底部附 `4px` 全篇掌握度热力 Minimap），点击任意图标按需以浮层展开 `268px`（与右 `340px` 页边伴学物理互斥）。
- **资料页去黑话**：`◈ 资料` 页默认仅展示用户可理解的「记忆保持曲线、到期队列、错因修正史、解析覆盖率与资料围栏状态」；7 个仓库真实接口实测台与原始协议日志统一收进 `?dev=1` 开发者模式。

### 2. 全屏「沉浸学习面板（Immersive Learning Panel）」体验闭环
- **禅意静室**：按 `F` 隐藏双侧栏与顶栏杂音，仅留顶部 `3px` 青瓷进度丝带 + 极简禅意条（左侧印章与小节名；右侧聚光 `L` + 退出 `Esc`；番茄钟默认隐去按需可开），`J/K` 逐段切焦（当前段 `1.0` vs 上下文 `0.32`）。
- **活体公式与沙箱两层分级**：Tier 1 为纯前端确定性微交互（如《Attention Is All You Need》Eq.(1) `4×4` 自注意力热力图 + `d_k=4→64→512` 缩放切换，其它无内置实验公式优雅降级为复制 LaTeX）；Tier 2（V1.1）显式派发受控 `python-sandbox` 脚本验算并回挂证据卡。
- **自愿合卷费曼 & 变式核验**：底部非遮挡常驻条（`R`）拉起 `SealVerifyDrawer`，背景纸面淡退至 `0.12` 进入物理合卷态；提交即时反馈，仅经服务端变式作答证据确认「独立且正确」方盖实心青瓷印。

---

## 五、实质 Study Agent 运行时与 1:1 仓库后端精确契约

### 1. 单运行多步骤与现有事务锁对齐（修正源码级冲突）
- **`0117` 运行约束**：遵循 `0117_opening_agent_runs.sql` 的 `source_turn_id` 唯一键，V1.0 每个来源轮次保留唯一运行，内置协作助手（符号验算 / 证据核查）作为该运行下的独立步骤（step/job）执行并共享 `margin-guardrail` 父预算，不另起子运行。
- **读工具事务约束**：沿用 `apps/worker/src/jobs/agent-step.ts`（`FOR SHARE` 锁运行/工作区/作业）与 `agent-step-sources.ts`（`FOR UPDATE` 锁来源）现有行锁机制，**严禁把整段事务设为 `SET TRANSACTION READ ONLY`**；只读安全约束落在工具业务操作白名单与隐私/模考围栏上。
- **流式恢复与幂等边界**：`GET /api/opening/agent-runs/[id]/stream` 首次连接与重连均在 **Redis 订阅就绪后校准持久化运行快照**（解决快照→订阅竞态，逐事件回放延期 V1.1）；`POST /api/opening/agent-runs/[id]/actions` 保持同作业同动作事务内 `executedAppActions` 幂等回执与 `privacy_epoch` 锁（7 类 DB 写动作 + `open_route`），`POST /api/opening/agent-runs/[id]/steer` 承接实时转向。
- **纠偏接口正交分离**：音视频时间轴纠偏沿用 `POST /api/opening/sources/[id]/segments/corrections`（含 `startMs/endMs`）；PDF/拍卷无时间戳块级 OCR 纠偏在 V1.1 走独立轻量 `chunk-corrections` 局部覆写接口，严禁调用音视频整包 S3 复制链路。

### 2. 五大实质能力与浏览器降级
- **文件访问**：桌面 Chromium 支持 File System Access API 只读挂载；Safari / Firefox / 移动端统一无缝降级为单文件选择 + 拖拽上传（同一入口文案，零能力差异暴露）；V1.1 通过 `127.0.0.1` + `Origin` 校验 + `realpath` 防逃逸的 Local Companion 解锁本地写回。
- **`SKILL.md` 与 MCP**：`agentskills.io` 三层渐进披露（尾部 `tool_result` 注入）；MCP `2026-07-28` 无状态 Streamable HTTP + Tool Annotations 三态策略（`自动 / 需确认 / 禁用`），严禁 Web 传任意命令行拉起本地进程；V1.0 接通 1 个受控 Remote MCP 只读连接，V1.1 开放本机 `stdio` 伴侣桥与外部 A2A v1.0.1 发现/恢复。
- **离网人群真实接线**：显式复用仓库既有 `review/offline-lease`（离线租约 + outbox 幂等回放）承接离网复习与弱网同步。

---

## 六、现实单位经济、国内合规前置与三期作战排期

### 1. 成本现实核算与合规四件套前置
- **数据管线与单位经济**：PaddleOCR-VL / FireRedASR2S / SigLIP 2 虽为 Apache-2.0 类宽松协议，但缺乏成熟公有云按量 API；**V1.0 必须基于「CPU 侧 PyMuPDF + 轻量云端 OCR/VLM API + SHA-256 秒开缓存」核算真实单位经济**，并为付费高档位设定月度公平使用上限以守住 ≥75% 毛利；GPU 自托管音视频/深度视觉链路待毛利模型实测验证后于 V1.1 引入。
- **CN 合规四件套前置**：GB 45438 显式+隐式 AI 标识、生成式 AI 服务备案、算法备案入口公示、深度合成内容标识为 CN 商业收费的前置硬门槛，**备案材料随 2026-12 V1.0 封板同步启动准备**，绝不拖延至 2027-02。

### 2. 务实三期作战排期（12 月 24 天极度聚焦单条闭环）
- **2026 年 12 月 · V1.0 封板（24 天 · CN 邀请制内测 + GLOBAL Waitlist）**：
  - **唯一必达闭环**：3 秒内置示例论文 + 用户自传 PDF/纯文本导入（1 深 2 轻）→ 统一 `VellumWorkspaceShell`（V14 助手与并排 × V15 论文原页/精读×双语 + 沉浸面板 + Tier 1 活体公式）→ 助手举证与云端笔记/复习卡幂等落盘 → 服务端变式独立复习与 10 秒撤销 → 刷新后持久化回看 + 4:5 免登录可试做分享卡 + 1 个受控 Remote MCP + 内置步骤协作 + `review/offline-lease`；
  - **明确移出 12 月封板**：双区支付、音视频 GPU 管线、手写拍卷光刀、全量论文五泳道图谱标注、本地磁盘写回与外部 A2A。
- **2027 年 1 月 · V1.1 公测、评测、支付与生态进阶**：
  - 接入双区支付（CN ¥39/¥79 微信支付宝 × GLOBAL $12/$24 Stripe/LemonSqueezy）、Langfuse v3 / Promptfoo 200 题正确率与防剧透红线评测、D7 留存追踪；
  - 上线 Local Companion（本地 `stdio` 桥接 Obsidian/Zotero/Anki + 本地 Diff 写回）、PDF 轻量 `chunk-corrections`、Tier 2 `python-sandbox`、外部 A2A v1.0.1 持久任务与音视频/拍卷按需扩展。
- **2027 年 2 月 · 正式商业化放量**：
  - CN 四件套备案落地后双区正式放量，启动高中生 A4 微码纸电桥（激光打印折痕/重拍实测后开放）与校园/机构渠道。

---

## 七、极简工程落地契约与 12 条硬验收门禁（v3.0 生产锁版）

### 1. 七大核心工程与安全契约
- **40 页长文原生 `Ctrl+F` 与防灰闪渲染**：精读态全文语义 `<p>` 一次挂齐（`<2.5MB` DOM，严禁对正文段落套 `content-visibility: auto`），确保 100% 响应浏览器原生 `Ctrl+F`；仅行间大公式提前 `1200px` 懒水合；原页 PDF `<canvas>` 驻留视口 `±3` 页，回收前存 `<20KB` `0.25x` 暖纸缩略图贴底防灰闪再置 `canvas.width = 0`；`<768px` 或 `<4GB` 内存设备硬禁用 Pyodide 预载。
- **10 行 `localStorage` 草稿自愈**：`800ms` debounce 写 `vellum:draft:{key}`（`{ text, ts }`）；捕获 `QuotaExceededError` 自动按 `ts` 淘汰最旧 5 条重试，零冲突弹窗打断心流。
- **先订后读 SSE、步级审批与主权撤回**：SSE 路由先订阅 Redis 缓冲再读 PG 快照，过滤 `frame.seq <= snapshot.lastFlushedSeq` 消除漏帧/重复帧；步级切入 `awaiting_approval` 当场结算已跑步数并清零 `reserved_dcu`；采纳落盘存 `inversePatch` 与 `rev`，仅当用户未二次手改时支持 `Cmd/Ctrl+Z` 服务端逆事务退回 `draft`，一旦手改 1 字即锁死人类主权不回滚。
- **`dCU` 单行账本、僵尸自愈与滚动账期**：底层用整数 `dCU`（`1 CU = 10 dCU`：未缓存 VLM 页 `15 dCU`、快模型单轮 `≤16k/3步` `10 dCU`、深度推理/变式核验 `15 dCU`、分享卡首烘 `10 dCU`）；月度推理子池硬锁 `≤25% limit_dcu`；上游挂 `12s TTFT / 45s 总长` 硬超时（超时 `actual_dcu = 0` 全退），每次预留同事务顺带惰性回收本工作区 `>120s` 未结算僵尸运行；配额键改为 `(workspace_id, cycle_start_utc)` 对齐支付网关真实滚动账期（免费档锚定首登 IANA 时区），独立 `topup_dcu` 跨期不过期且豁免 25% 推理锁。
- **PDF 不可信隔离防注入**：PyMuPDF 入库物理剥除 `<4pt`、透明度 `<0.05`、与背景色差 `ΔE < 3` 或越出 `CropBox` 的幽灵隐藏字，正文包裹随机边界 `<untrusted_source_text>`；`open_route` 仅允许 `/opening/*` 手点导航芯片；含私有上下文时非白名单 Remote MCP 降为 `需确认` 且限制 `query <= 100` 字符；`InkDiffCard` 摘要一律由服务端按实算增删字数模板生成（严禁采信 LLM 自由摘要）。
- **两级 SHA-256 隐私隔离与 `AnonSealClaimTicket` 高水位保护**：`Tier-G` 仅收录官方签名 `arXiv / CC-BY / 内置双范例`（全局只读 `0 dCU`）；用户自传严格锁在 `Tier-W`（`workspace_id + sha256`）且严禁跨租户回显“他人已传”。匿名 3s 范例与 4:5 分享卡（每原子终身烘焙 1 次上 CDN）走 Edge 无状态验题签发带随机 `jti` 单次票据（Redis `SET NX EX 86400` + `IP/24+UA` 弱绑定，单号终身封顶认领 2 枚破冰印），认领 SQL 执行 `ON CONFLICT (user_id, card_id) DO NOTHING` 绝不覆写老用户 FSRS 高水位或当日暴露戳。
- **5 项上线必看零依赖探针**：Worker 终态直写 `agent_runs` 统计 JSONB 并由 100 轮内存滑窗守护——① `ttft_ms`（告警线 `p95 > 4.5s`）；② KV-Cache 命中率 `cached_tokens / prompt_tokens`（告警线 `< 40%`）；③ 单 `dCU` 实算成本（告警线 `> $0.00052` 或 `> ¥0.0021`）；④ `120s` 僵尸预留回收率（告警线 `> 2%`）；⑤ CI 静态快照门禁（跨文档连续两轮 System Prompt 前缀 SHA-256 100% 恒等）。

### 2. V1.0 封板 12 条端到端硬验收门禁
1. **`E2E-01` 冷启动**：未登录点入内置双范例至微实验可交互 `≤3.0s`，盲测落印全程 `PG 写行数 === 0`，登录后 `≤1s` 认领首印且重放同票据幂等跳过。
2. **`E2E-02` 桌面互斥与弹栈**：`1280px` 并排态左轨自动收 `48px`、主纸面净宽 `≥892px`；`Esc` 按「透视卡→合卷抽屉→侧栏→沉浸→助手台」严格单步弹栈。
3. **`E2E-03` 移动真机与输入法**：`390px` 隐藏全局底栏、`overflowPx === 0`、软键盘弹起底栏退让；中文拼音 `isComposing / 229` 敲 `F/R/L/J/K` 零误触。
4. **`E2E-04` 长文查找与内存**：40 页 200 公式 PDF 原生 `Ctrl+F` 100% 命中尾页；跨形态跳 20 次位移 `p95 ≤ 12px` 零灰闪；iOS Safari 快滚 3 分钟内存 `<220MB`。
5. **`E2E-05` 扫描件救生**：50MB 无字层扫描 PDF `≤2.0s` 铺开首页并弹「随框随解」笺，局部框选单题 `≤6s` 返回拆解。
6. **`E2E-06` 草稿自愈**：输入停顿 `900ms` 强杀重开自动恢复；塞满 5MB `localStorage` 自动淘汰旧草稿零报错。
7. **`E2E-07` 审批与主权**：`awaiting_approval` 强刷恢复且双击采纳零双写；未手改可 `Cmd/Ctrl+Z` 退回 `draft`，手改 1 字后服务端拒绝回滚保留亲写内容。
8. **`E2E-08` 真合卷零泄露**：`mock_exam` 或按 `R`（`X-Seal-Session: 1` + `abort` 伴学流）时伴学置灰明示理由，三通道抓包 `back`/答案泄露 `=== 0`。
9. **`E2E-09` 算力自愈与哈希隔离**：注入上游超时/`503` 验证 `used_dcu` 零扣且僵尸预留自动归还；跨账号传同一私有 PDF 零缓存复用、零侧信道提示。
10. **`E2E-10` 双账本防洗白**：开双语停留 `6s` 后刷新答题仅得空心环且不推 `dueAt`；满 `24h` 通过同 `familyKey` 新冷变式方落实心青瓷印。
11. **`E2E-11` 10 秒撤销**：评级后 7 秒撤销，`card_review_states` 精确还原且审计流保留原事件与补偿事件。
12. **`E2E-12` 分享零黑洞 + 防注入**：4:5 分享卡未登录压测 `10,000` 次 `LLM Token === 0`；含 `0.1pt` 白字注入指令的恶意 PDF 无法触发外跳、MCP 外带或篡改提案摘要。

---

## 八、量化单位经济、留存闭环律与中英微文案规范（v3.0 生产锁版）

### 1. 四档订阅 SKU 与考期弹药包毛利锁死表（Python 0%–35% 缓存压测）

| 档位与定价 | 滚动账期配额（深度推演上限） | 0% / 35% 缓存综合成本 | 综合毛利率 | 100% 打满底线毛利 |
| :--- | :--- | :--- | :--- | :--- |
| **CN 标准版 ¥39/月** | `8,000 dCU` / 800 算力（推演 ≤200） | ¥7.93 / ¥7.43 | **79.7% – 81.0%** | **51.7%**（封顶 ¥18.83） |
| **CN 进阶版 ¥79/月** | `20,000 dCU` / 2,000 算力（推演 ≤500） | ¥17.01 / ¥15.75 | **78.5% – 80.1%** | **44.0%**（封顶 ¥44.27） |
| **GLOBAL Std $12/mo** | `6,000 dCU` / 600 Credits（Deep ≤150） | $2.64 / $2.57 | **78.0% – 78.6%** | **64.1%**（封顶 $4.31） |
| **GLOBAL Pro $24/mo** | `16,000 dCU` / 1,600 Credits（Deep ≤400） | $4.88 / $4.71 | **79.7% – 80.4%** | **61.1%**（封顶 $9.34） |
| **14 天考期纯推理包** | `5,000 dCU`（CN **¥19** / GLOBAL **$6**） | ¥10.20 / $2.55 | **≥46.3% / ≥52.0%** | **跨期不作废·100% 直通推理** |

### 2. 五大留存与信任闭环律
1. **双范例 3s 破冰 × 自传 PDF「90 秒符号破冰律」**：首屏免登录秒开 CN《格林公式奇点挖洞法》或 GLOBAL《Transformer Eq.1》活体实验；用户自传普通 PDF 前 3 页解析完即由快模型自动织入 **3 枚符号定义 `InplacePortal` 透视锚点 + 1 张最隐蔽前提起手盲测卡**，消除从精装范例切到普通讲义的体验断崖。
2. **24h 零打扰重逢律**：仅当存在待转正空心环时，离席引导轻订阅（GLOBAL 产 `.ics` + 满 24h 发内嵌首题题干暖纸邮件一键直达抽屉；CN 绑微信服务号周限 2 条 + PWA 图标）；无空心环零触达，点一次暂停静默 7 天。
3. **透明三元评分尺、15 秒微追问与笔误分离律**：核验公开锁定 **核心机制 / 边界前提 / 直觉解释** 3 踩分点并引原话举证；中 2 漏 1 当场给 **1 次 15 秒定向微追问**（补齐即授实印）；严格区分「笔误 Slip（不入错因库）」与「概念错因（写入 `0113` 生成金缮纹）」。
4. **考前 48h 急救琥珀热印律**：开启考前 48h 急救模式后，允许在**间隔 `≥30min` 且穿插 `≥2` 个其他知识原子**后提前解锁同 `familyKey` 异皮变式，通过即授 **「热态通关·琥珀印」**（明示考场可战，考后满 24h 复核再转长期实心青瓷印），救急且绝不稀释长期实印含金量。
5. **资产永不挟持与峰值付费跃迁律**：亲写笔记、历史印记、FSRS 复习与阅读终身免费可读可导出；新客赠 **1 篇完整 PDF + 100 试航算力**，订阅引导精准卡在**「自有资料拿下第 3 枚实心青瓷印」成就峰值**或传第 2 篇资料时；推理子池达 80% 温和预告，触顶**诚实标注轻量速览模式**（绝不伪装推理模型硬算高难证明）。

### 3. 中英双语核心微文案规范（零工程黑话）

| 场景锚点 | 中文微文案（京都暖纸语感） | English Micro-Copy |
| :--- | :--- | :--- |
| **3s 冷启动笺** | 暂未备好资料？3 秒打开内置精读，亲手拉动活体公式。 | No file handy? Open a 3-second interactive paper and move the math yourself. |
| **自传 90s 破冰** | 前 3 页核心符号已织好透视锚点，点任意希腊字母即看前文定义。 | Key symbols in pages 1–3 are linked—tap any notation to see its definition in place. |
| **空心环提示** | 已记为受助速览；24 小时后换道冷变式，等你亲手落实印。 | Marked as assisted · A fresh blind variant unlocks in 24h to seal it for real. |
| **15s 微追问** | 核心机制已抓准！只差一步边界前提：若此处奇点在域内还成立吗？ | Core mechanism nailed! One quick boundary check: does it still hold if the singularity lies inside? |
| **考前 48h 琥珀印** | 热态通关 · 考场作答把握已就绪（考后满 24h 复核转长期青瓷实印）。 | Exam-ready amber seal · Short-term mastery confirmed (re-verify in 24h for a permanent celadon seal). |
| **合卷伴学置灰** | 合卷静思中，伴学与验算暂歇；交卷后立刻为你展开。 | Sealed recall in progress — companion and sandbox pause until you submit. |
| **诚实轻量降级** | 深度推演席位已满，当前为轻量速览模式；复杂证明建议加墨或明日再推。 | Deep-reasoning allowance reached. Now in fast-overview mode; top up for rigorous proofs. |
| **4:5 分享卡底栏** | 我已零提示独立印证此题 · 扫码免登录，挑战同源变式 | Sealed blind with zero hints · Scan to try a fresh variant (no login required) |

---

## 九、最终 24 天 W1–W4 精简作战表（已扣除 8 人日冗余）

| 周次 | 核心锁定交付物（0 新增表） | 周末一票否决硬门禁 |
| :--- | :--- | :--- |
| **W1 (D1–D6)** 壳层与 3s 双范例 | `VellumWorkspaceShell` + `ShellViewportReducer`（昼夜 AA 令牌、`1280px` 互斥、`390px` 退让、`Esc` 栈）；CN 格林公式 + GLOBAL Eq.1 静态双范例与 Edge `jti` 认领票据 | `E2E-01`、`E2E-02`、`E2E-03` 全绿 |
| **W2 (D7–D12)** 精读舞台与 90s 破冰 | 4 字段 `SourceAnchorV1`；双语行锁 Grid + 全文 DOM `Ctrl+F` + `0.25x` 暖纸防闪；扫描件 2s 随框随解；自传 PDF 90s 符号透视锚点；10 行 `localStorage` 草稿防丢 | `E2E-04`、`E2E-05`、`E2E-06` 全绿 |
| **W3 (D13–D18)** 审批、防注入与算力账本 | `0117` 步级持久审批 + 先订后读 `seq` SSE；`InkDiffCard` 主权撤回；PDF 幽灵字清洗 + 模板摘要 + 只读 MCP 裁剪；`X-Seal-Session: 1`；`dCU` 滚动账期/僵尸自愈 + 两级 SHA-256 + 5 探针 | `E2E-07`、`E2E-08`、`E2E-09` + CI 前缀快照全绿 |
| **W4 (D19–D24)** 双账本、裂变卡与封板 | 原生 FSRS + `5s` 暴露心跳 + 三元尺/15s 微追问/考前 48h 琥珀印 + 10s 撤销；4:5 静态烘焙分享卡；24h 重逢轻订阅；中英微文案与 GB 45438 标识封板 | `E2E-10`、`E2E-11`、`E2E-12` 真机与万次压测全绿 |
