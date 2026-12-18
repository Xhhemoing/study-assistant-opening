# ThetaWave `/app/dashboard` 前端交互深度解剖、2026 理工竞品矩阵对标与 AIstudy 首波超越升级报告

> **这是什么 + 解决什么实际问题**：这是一份针对 `thetawave.ai/app/dashboard` 登录后 35 个生产前端模块、2026 年主流理工备考工具（Asksia、Gizmo、RemNote、PrairieLearn、Gradescope）以及 AIstudy 主干 `#610` 真实前端代码的深度体验对比与优化落盘报告。它直接解决「竞品首屏为什么 30 秒就能让大学生顺手用起来、它在硬核高数与计算机 408 闭卷考试里哪里会失灵，以及我们如何在不扩学科、不破 8 页上限的前提下把首屏吸引力与闭卷专业度同时拉超竞品」这一核心问题。  
> **多模型协同链路**：一手生产模块字典（179 KB）提取 → `3×Neon` 正交深挖（Track A Dashboard 交互解剖 / Track B 2026 理工竞品横向矩阵 / Track C AIstudy `#610` 逐组件差距扫描）→ `Carbon × Neon` 双模型 R1+R2 交叉红队评审（Track D）→ 首波 5 组件优化落地与反例回归验真。

---

## 0. 三句硬结论摘要

1. **竞品前端吸引力的本质是「消费级零空白心流」，而非判题深度**：`thetawave.ai/app/dashboard` 靠首屏双主卡 + 三合一粘贴框（`_app.dashboard`）、三层异步进度与边等边刷预热卡（`progressiveNote` / `warmupCards`）、免打字意图与追问胶囊（`_chatV4.responseMode` / `tweak`）以及非破坏性内联术语/图解块（`_editor`），把原本枯燥的资料导入变成了零死等、低打字门槛的即时反馈体验。
2. **泛笔记工厂在 18+ 理工闭卷考试存在 6 处结构性失真，而 AIstudy `#610` 此前输在「首屏干瘪与交互摩擦」**：ThetaWave 硬编码 SM-2 同一原卡连对 3 次即标掌握、允许零作答直看答案剧透、缺手写草稿盲认与符号/字节码硬验算、外链无字幕即报错且带 3–5MB 免费体积墙；反观 AIstudy 虽握有「无答案盲认 + 符号/408 内存沙盒 + `○ → 48h ●` 双账本」真壁垒，但 `#610` 在 `/opening/today` 入口过于扁平、`/try` 看不出错步时逼访客瞎猜污染统计、拍题弹窗缺外链拦截与防剧透剥离、盲认等待期仅单行静态提示且高潮收银弹窗把购卡主按钮藏在卡密框下方。
3. **全链路 13 组件「降维吸收 + 理工反超」已分三波零迁移落地并过反例门禁**：在 0 新增路由、0 SQL 迁移前提下，完整覆盖匿名 `/try`（`PartnerGauntletSheet`）、今日总控（`TodayPracticeEntry`）、全局拍贴题（`GlobalCaptureOverlay`）、闭卷手写盲批与反差海报（`ClosedBookShutter` + `ExamConfidenceContrastCard` + `SprintPassClimaxModal`）、新建课程与考季目标速配（`CourseCreate` + `CourseGoalForm`）、讲义与做题伴读（`StudyContextTools`）、资料库渐进解析与一键分流（`LiveTaskCard` + `MaterialLibrary`）、间隔复习真掌握阶梯（`ReviewHub`）与 Agent 冷启动防剧透切口（`AgentWorkspace`）。

---

## 1. `[VERDICT]` 竞品前端深度解剖与 2026 理工备考产品矩阵

### 1.1 ThetaWave `/app/dashboard` 让人前 30 秒顺手用起来的 6 个微观前端机制（生产包实证）

1. **首屏动作卡片收敛与零阻力摄入（`_app.dashboard` / `_app.create`）**  
   登录后首屏不做复杂菜单说明，直接收敛为「实时课堂转录（`liveLecture`）」与「上传学习资源（`uploadSources`）」两张高识别度视觉卡片，叠加全局拖拽（`dropToUpload`）与三合一粘贴输入框（`pasteInputPlaceholder`）。更关键的是把 Prompt 门槛折叠成 4 个学习目标预设（`examPresetLabel` / `paperPresetLabel` / `topicPresetLabel` / `notesPresetLabel`），并在顶栏用 `pendingRecordingPrompt` / `pendingFilePrompt` 兜住中断任务。
2. **三层异步状态机消除 60 秒黑盒等待焦虑（`progressiveNote` / `generationTask` / `warmupCards`）**  
   生成长资产时通过 `statusPending → statusTranscribing → statusGenerating → statusCompleted` 与 `enhancedLoading.steps`（`parse → extract → build → synthesize`）公开内部工序；用 `_chatV4.generationTask.queued` 明确承诺「离开页面后后台继续生成」；并在生成考试卡组时用 `_exam.warmupCards` + `reviewStatus.ready` 让用户边等边刷已就绪卡片。
3. **零打字追问胶囊与深度调节器（`_chatV4` / `_controlPanel`）**  
   在手机和平板上打字提问阻力极高。ThetaWave 用 `_controlPanel.quickSuggestions` 消除空白框冷启动，用 `_chatV4.responseMode`（`coach` 教我理解 / `direct` 直接解答 / `drill` 深入练习）和 `chatBox.tweak.buttons`（`step` 分步 / `simpler` 更通俗 / `detail` 展开 / `example` 举例）实现一键改写讲解颗粒度，并在测验错题旁挂 `quiz.explain`（「讲讲我错的」）一键拉回对话。
4. **阅读流非破坏性内联加工（`_editor` / `_whatsNew`）**  
   不逼用户切去独立聊天页：划词原地展开 `_editor.termExplanation` 术语卡、选段插入 `expansionBlock`、AI 改写走 `_controlPanel.diffPreview` 红绿审阅确认，并支持 `_editor.tooltips.traceSource` 跳回原 PDF 页码及一键导出考前速查表（`exportCheatsheet`）。
5. **刷题进度条与阶梯成就感（`_exam` / `_feed`）**  
   顶部常驻 `_exam.topProgress`，章节树 `_exam.cardsTree` 用 `new / learning / reviewing / mastered` 四色进度条呈现推进感，辅以 `_exam.stats.forgettingCurve` 跌破 70% 保持率时的 `miniDrop` 提醒。
6. **高强度试用紧迫感与「先产后锁」沉没成本挽留（`_activity` / `_controlPanel`）**  
   悬浮 30 分钟全功能试用倒计时（`TrialCountdownFloat`）、期末 6 周冲刺卡横幅（`finalPromotion`）、超额后先生成标题再加锁（`noteLock`：「已积累 `{count}` 篇待解锁」）以及退订时展示历史笔记数并弹出限时 5 折/35% OFF 挽留（`billingRetention`）。

### 1.2 2026 全球理工备考竞品横向对标矩阵（为什么泛笔记工厂在闭卷理工考前会失灵）

| 产品与代表阵营 | 首屏 10 秒冷启动体验 | 手写推导与代码判分深度 | 防剧透与苏格拉底提示 | 复习防假会闭环 | 18+ 理工闭卷致命短板 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **泛笔记闪卡工厂**<br>ThetaWave / TurboLearn | **极强**：拖 PDF/贴链接即刻流式出笔记、闪卡与播客 | **弱**：`mathInput` 仅基础手敲模板，`codeBlock` 纯静态复制，黑盒 LLM 判简答 | **无**：`showAnswer` 允许零作答直看解析，甚至引导「20–60s 卡住先看答案」 | **虚**：SM-2 同一静态卡主观自评连对 3 次即标 `mastered` | 把微积分/408 训练降级为「看懂漂亮笔记 = 以为会做」，换参数上考场即挂 |
| **主动回忆知识图谱**<br>Gizmo.ai / RemNote | **强**：Gizmo 极速导入闯关；RemNote 双链大纲 + PDF 划词制卡 | **中弱**：支持公式渲染与文本 AI 评语，无 CAS 符号等价或内存/页表沙盒 | **中**：闪卡遮罩答案，但缺多步推导「首错步」红框隔离 | **中高**：内置 FSRS 长期排程与考期倒计时，但仍以固定原卡记忆为主 | 适合定义、定理与医护法商记忆，撑不起长链条积分换元与指针跟踪 |
| **STEM 搜题分步辅导**<br>Asksia / Gauth | **强**：拍照/截图 1.5 秒进入解题流，支持 OCR 识别复述 | **中**：多模态公式/图表 OCR 较强，但判分仍依赖大模型推理无确定性沙盒 | **弱**：默认瀑布式吐出完整步骤与最终答案，视线极易提前扫到结论 | **弱**：偏单次搜题救急，缺跨 48 小时脱拐异题复测 | 喂入标准答案后易顺着答案把学生错步硬圆成对步，极易沦为抄作业工具 |
| **高校参数化判分系统**<br>PrairieLearn / Gradescope | **弱**：重 B 端教师建课配置，学生个人无法零门槛开练 | **极强**：容器沙盒实跑代码、CAS 符号/数值等价校验与细粒度给分点 | **强**：作业态严格隐藏标准解，按测试点或步骤约束给局部反馈 | **极强**：`server.py` 随机参数生成无限同构变式，杜绝背答案 | 缺 C 端学生自拍草稿零门槛入口与免打字苏格拉底自然语言点拨 |
| **AIstudy（目标态）** | `/try` 免登录 3 题排雷 + `/opening/today` 3 张理工视觉主卡 + `Ctrl+V` 截图直传 | 一阶段**无答案手写盲转录** + 纯函数符号等价 + 408 页表/C 子集/TCP 确定性沙盒 | 真题答案毛玻璃封印 + 剪贴板一键剥离解析段 + 仅框**首个根因错步** + 免打字零剧透胶囊 | 受助一律走 `noEvidence` 记空心环 `○`，48h 换参变式独立盲测过关才升实心章 `●` | **外部真实流量与种子仍为 0**，急需真机 D7 实测与痛点短视频破冷启动 |

---

## 2. `[TRADEOFFS]` AIstudy 主干 `#610` 对照竞品的 6 大前端不足与优先级裁决

基于 Gemini MCP Track C 对本地代码的逐文件扫描与 Track D（`Carbon × Neon` R1+R2）交叉评审，AIstudy `#610` 此前阻碍「首屏 30 秒看懂上瘾」与「首单顺畅转化」的 6 处具体短板如下：

| 编号 | 现有不足（锚定 `#610` 真实代码） | 对比竞品差距 | 优化优先级与处置状态 |
| :--- | :--- | :--- | :--- |
| **G1** | [today-practice-entry.tsx](../../apps/web/src/features/opening/planning/today-practice-entry.tsx) 将核心高数盲批、408 沙盒与建课挤成同一卡片右侧 3 个 `ui.secondary` 平铺小按钮，无视觉主次与能力直觉 | 远逊于 ThetaWave `_app.dashboard` 首屏 `<0.5s` 即可识别的动作主卡 | **Wave 1 已落地**：升级为 3 张语义化 `<TransitionLink>` 视觉主卡 + 理工微图示（移动端自动折叠纯装饰块保复测首屏） |
| **G2** | [partner-gauntlet-sheet.tsx](../../apps/web/src/features/opening/public-try/partner-gauntlet-sheet.tsx) 在访客看不出错步时锁死提交按钮逼其瞎蒙（直接污染 `postCohortEvent` 阵亡率），且揭晓后只有静态诊断无免打字追问 | 缺少 ThetaWave 低挫败引导与 `_chatV4` 零打字胶囊，导致匿名访客卡壳即关页 | **Wave 1 已落地**：新增「没看出来，不瞎猜直接点破」（`step: -1, reason: -1` 零幽灵勾选、零统计污染）+ 3 枚静态苏格拉底切口胶囊 |
| **G3** | [global-capture-overlay.tsx](../../apps/web/src/features/opening/practice/global-capture-overlay.tsx) 用单行 `<input>` 接多行公式、未前置拦截裸 URL、未检测粘贴题干末尾附带的「【解析】/换行答案：」剧透段 | 用户常从题库连题带解析一起复制或误贴外链，进做题台一眼看到答案即毁掉闭卷测试 | **Wave 1 已落地**：多行 `<textarea>` + 裸 URL/极小图零扣费前置拦截 + 严锚定一键剥离解析（含「恢复原文」撤销与焦点归还） |
| **G4** | [closed-book-shutter.tsx](../../apps/web/src/features/opening/practice/v19/closed-book-shutter.tsx) 在 `photoBlindBusy` 手写盲认等待数秒期间仅有 1 行静态字且**未禁用主提交按钮**；判错后仅 2 个数学固定链接，在 408 页表/TCP 题下语义错位 | 对比 ThetaWave `progressiveNote` 分阶段可视化与 `_chatV4` 场景胶囊显得黑盒且生硬 | **Wave 1 已落地**：4 步诚实盲认管线（换图自动重置）+ 盲认期锁提交防空交 + 高数/408 双学科自适应 3 枚追问胶囊（带 `askedPills` 防连点） |
| **G5** | [sprint-pass-climax-modal.tsx](../../apps/web/src/features/opening/practice/sprint-pass-climax-modal.tsx) 在第 4 次高潮付费墙（`CLIMAX_PAYWALL`）把 `ASP1.` 卡密粘贴框放最顶层、把购卡链接缩成底部小字，且按 `Esc` 无法关闭弹窗 | 新触达付费墙的用户手里尚无卡密，第一眼找不到买卡主按钮直接损失首单转化 | **Wave 1 已落地**：将「获取 21 天期末排错冲刺卡」提为顶层第一主按钮，卡密框承接其下，补齐 `Escape` 键盘关闭 |
| **G6** | `/try` 公开模式下题卡上方学习空间介绍块占高且终局注册漏传 `?from=try&challenge&step`；`ExamConfidenceContrastCard` 未选预估分时静默消失且缺微信 PNG 海报；建课/复习/Agent 冷启动偏表单化 | 对比 ThetaWave `_app.create` 一键目标预设、`_exam` 进度正反馈与 `_chatV4` 开场胶囊偏冷硬 | **Wave 2 已同轮落地**：`/try` 移动端首屏直出第 1 题并接通 `tryAuthHref` 续接；未自评降级出零事后诸葛亮客观实判卡 + 懒生成微信 PNG 海报；补齐建课 3 大理工模板、复习 `○→48h→●` 阶梯条与 Agent 冷启动 4 枚防剧透胶囊 |

---

## 3. `[ACTIONABLE_PLAN]` 首波已落地优化清单与后续两阶段演进路线

所有优化严守 [PROJECT_CHARTER.md](../PROJECT_CHARTER.md) 四行契约（`≤8` 核心页、0 新增 `0118+` SQL 迁移、不碰 B 层冻结算法、受助一律记 `○` 绝不污染独立掌握 `●`）。

### Wave 1（本轮已在代码树落地并验绿 · 5 源码文件 + 1 反例单测）
1. **`/opening/today` 三卡理工视觉行动台**（[today-practice-entry.tsx](../../apps/web/src/features/opening/planning/today-practice-entry.tsx)）：用朱砂首错步算式卡、408 `TLB / cwnd` 波形轨迹卡与 `○ ── 48h ──▶ ●` 夺章轨迹卡建立 `<0.5s` 视觉锚点；全部采用语义化 `<TransitionLink>` + `aria-labelledby` 精简读屏命名，并在 `<sm` 手机视口自动隐藏纯装饰微图示防止挤压下方 48h 复测列表。
2. **`/try` 诚实揭晓与免打字三切口追问**（[partner-gauntlet-sheet.tsx](../../apps/web/src/features/opening/public-try/partner-gauntlet-sheet.tsx)）：卡壳访客可点「没看出来，不瞎猜直接点破」（以 `step: -1, reason: -1` 彻底杜绝单选框幽灵回显与合作渠道 `topWrongStep` 统计污染），揭晓后以朱砂胶囊标出「断链处」并提供「一句话防坑铁律 / 为什么前面像对的 / 48h 变式怎么考」3 枚零算力静态胶囊。
3. **全局拍题/贴题防剧透与外链/极小图零扣费护栏**（[global-capture-overlay.tsx](../../apps/web/src/features/opening/practice/global-capture-overlay.tsx)）：保持弹窗 `Ctrl/Cmd+V` 截图直传、拦截 `<120×60` 无法盲认的极小图与裸网页 URL（明确提示不扣免费精批次数），对粘贴带 `【答案/解析】` 或换行 `解析：` 的真题提供一键剥离 + 一键「恢复原文」并原地归还输入框键盘焦点。
4. **闭卷手写盲认 4 步透明管线与学科自适应零打字追问**（[closed-book-shutter.tsx](../../apps/web/src/features/opening/practice/v19/closed-book-shutter.tsx)）：`photoBlindBusy` 期间展示「遮住答案防圆谎 → 逐行盲认笔迹 → 标出低把握草书 → 生成待核对盲认草稿」4 步进度并锁定主提交按钮；`first-error` 下按高数与 408（页表/指针/TCP）自动切换 3 枚零剧透追问胶囊，内置 `askedPills` 防重复点击扣减 `0076` 对话预算（服务端 `canStillEarnSolid` 已保证首交报错后 `priorSubmissions.length > 0` 永久锁定为受助 `○`）。
5. **第 4 次高潮冲刺卡收银主次正序化**（[sprint-pass-climax-modal.tsx](../../apps/web/src/features/opening/practice/sprint-pass-climax-modal.tsx)）：顶置买断冲刺卡获取主按钮，下接 `ASP1.` 卡密即时核销与分享战报续额，补齐 `Escape` 退出。

### Wave 2（同轮已连续落地并验绿 · 全链路超越 ThetaWave 剩余 4 大触点）
1. **匿名 `/try` 移动端首屏直出与注册无缝续接**（[partner-gauntlet-sheet.tsx](../../apps/web/src/features/opening/public-try/partner-gauntlet-sheet.tsx)）：在 `<sm` 手机视口压缩顶部入口并折叠 3 栏介绍卡，让第 1 题排雷完整露在首屏折叠线之上；终局注册 CTA 复用 `tryAuthHref` 自动拼接 `?from=try&challenge=...&step=...`（严格过滤 `honestSkipped` 的 `step: -1` 哨兵），无缝接通 `parseTryContinuation`。
2. **零事后诸葛亮客观实判兜底与一键微信 PNG 反差海报**（[exam-confidence-contrast.tsx](../../apps/web/src/features/opening/practice/exam-confidence-contrast.tsx)）：用户未提前选预估分时不再静默消失，改出 `objective-score-card` 客观实判分与根因诊断（且分享文案严禁伪造“自评 10 分”以防事后诸葛亮污染）；新增点击懒生成 `buildWechatPosterPngDataUrl` 微信长按 PNG 海报并在切题时自动释放内存。
3. **建课首屏理工考季一键模板**（[course-create.tsx](../../apps/web/src/features/opening/courses/course-create.tsx)）：零新增 Hook 提供「高数期末 21 天急救」「计算机 408 闭卷排雷」「线性代数真题精推」3 枚一键填充胶囊，消除空白后台表单感。
4. **复习中枢 `○ → 48h 独立复测 → ●` 真掌握阶梯与 Agent 冷启动防剧透切口**（[review-hub.tsx](../../apps/web/src/features/opening/review/review-hub.tsx) · [agent-workspace.tsx](../../apps/web/src/features/opening/assistant/agent-workspace.tsx)）：在复习节奏条内实时展示 48h 独立复测可测/冷却数与清零稳态正反馈；在 Agent 纯新会话冷启动态提供 4 枚防剧透解题切口胶囊（仅在 `!current` 生效，杜绝重挂载丢上下文）。

### Wave 3（两路 Neon 并行补齐 · 课程目标速配、伴读侧栏零打字与资料库渐进式解析）
1. **课程目标 9 字段后台表单减负**（[course-goal-form.tsx](../../apps/web/src/features/opening/courses/course-goal-form.tsx)）：在新建目标态（`!edit.id`，防污染已有目标 `dirty` 锁）提供「期末 21 天急救 / 考研高数·408 排雷 / 日常理解夯实」一键速填，自动映射 `kind`、`learningMode`、`weeklyMinutes` 与本地偏移日期。
2. **讲义与做题侧栏免打字防剧透胶囊**（[study-context-tools.tsx](../../apps/web/src/features/opening/teaching/study-context-tools.tsx)）：按当前上下文（做题态 vs 讲义阅读态）提供 3 枚按 `identity` 隔离的防剧透一键预填胶囊，超越 ThetaWave `_editor.termExplanation` 的直接剧透。
3. **资料库三步解析工序可见性与一键状态分流**（[live-task-card.tsx](../../apps/web/src/features/opening/library/live-task-card.tsx) · [material-library.tsx](../../apps/web/src/features/opening/library/material-library.tsx)）：大体积 PDF 后台解析期显式展示「原件已保存 → 提取章节与公式结构 → 就绪后可锁版本防剧透提问（切页刷题不中断）」；顶栏状态徽章升级为一键筛选胶囊，并在空库态提供大文件防剧透导入指引（彻底超越竞品 3–5MB 免费体积墙）。

---

## 4. `[COUNTEREXAMPLES & KILL]` 双模型抓出并已实测拦截的反例 + 永久禁抄清单

### 本轮实跑验证的 2 个高危反例（编译通过但旧方案实际结果错误）
1. **反例 A（同行术语与选择题干被防剧透正则误斩）**  
   - *输入*：`主机 A 发起递归 DNS 解析：已知缓存为空，求总时延` 及 `下列关于 Ax=0 的叙述中属于正确答案的是（ ）`。  
   - *旧方案故障*：宽松正则 `(?:^|[\s。；;])解析\s*[:：]` 与无边界 `正确答案` 退出码全绿，但点击裁剪会把 408 计网题腰斩成 `主机 A 发起递归 DNS` 且焦点丢失。  
   - *修复后实测*：`inspectCapturedPromptInput` 严格要求 `【答案/解析】` 方括号块或换行/句末标点后的冒号标签，上述两例均稳定判 `clean`，而多行真题末尾 `\n解析：...` 精准剥离并支持一键「恢复原文」。
2. **反例 B（诚实揭晓单选框幽灵勾选与 `brokenStep = 0` 病句）**  
   - *输入*：在 `/try` 点击「没看出来，不瞎猜直接点破」并切换「为什么前面像对的」。  
   - *旧方案故障*：`records` 写入 `reason: currentQuestion.correctReason` 导致原因栏 radio 幽灵勾选正确答案，且首步即错题输出「前 0 步没有算错」病句。  
   - *修复后实测*：统一存哨兵值 `step: -1, reason: -1`，实测 DOM `input[type="radio"]:checked` 恒为 `0`，`< 1` 分支输出自然前提警示。

### Explicit Kill List（永久拒绝跟风竞品的 5 项设计）
1. **禁抄 `warmupCards`「单题等待期弹另一道闪卡刷题」与「20–60 秒卡住先看答案」**：高数/408 考生刚写完半页草稿，插入无关闪卡会瞬间清空工作记忆中的中间变量。
2. **禁抄 `noteLock`「先让用户传完个人讲义再锁住核心结果逼拉新」**：考前高压期锁自有资料会直接引爆理工圈差评；严守前 3 次本人手写精批完整交付反差体检单、第 4 次透明提示买断或分享续额。
3. **禁抄 `_note.podcast` 双人 AI 播客、扩散模型 `highlightDiagram` 画线生图与 22 种娱乐语气（`memeify`）**：听音频解不出积分换元，扩散模型画 B+ 树/函数图像必出坐标幻觉且击穿单客 `≤¥11.50/月` 成本护栏。
4. **禁抄 `_focus` 捏脸自习室、`Dogogo` 喂骨头与 `admin.aiPersona` 虚拟假学伴**：违背「日常学习不要求和 AI 闲聊」铁律，假人在线一旦在计算机 408 圈穿帮即公信力归零。
5. **禁为拦截外链去自建服务端网页/视频抓题爬虫，或为盲认进度条扩建 SSE 轮询后端**：一阶段盲认仅 2–5 秒，客户端零成本护栏与单次挂载阶段反馈足以解决 95% 焦虑，拒绝无外部收益的后端扩建。

---

## 5. `[DISPUTES]` 证据诚实未决项（留待生产真人数据裁决）

1. **交卷前 12 分把握度自评是否设为前 3 次必选**：强必选能将反差体检单触发率拉至 100%，但多 1 次点击；待发版后观测自然自评率是否 `<60%` 再裁决。
2. **第 4 次高潮弹窗中「买断冲刺卡」与「分享领 3 次」的裂变蚕食比**：待首批 50 名种子真实跑完第 4 次拦截，核对面包多成交笔数与分享回流新客比值后微调文案权重。
