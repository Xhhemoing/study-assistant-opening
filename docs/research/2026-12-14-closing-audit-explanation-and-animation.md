<!--
- Model: Carbon + Neon (Cross-Review)
-->

---

### [VERDICT]

**终审裁决：有条件放行（Conditional Go）——拒绝 R1 报告中的扩编重构与重复防御，先完成 7 项合计新增/修改约 245 LOC（扣除删减冗余代码后全仓净增约 175 LOC）的阻断级小手术，随后按 5 个严格符合 Lane 1 规范的 PR（`PR1 -> PR2 -> PR3a/PR3b -> PR4`）合入并启动 7 天考研真人试住。**

结合 Track B 当时未见的 `compliant-explanation-gate.ts` 源码交叉核验，R1 三份审计报告中**约 40% 的高危告警属于已被门控层物理拦截的误报或低收益过度工程**，直接剔除；但仍有 **7 项跨栈耦合的真实 P0/P1 硬伤**会直接引发闭卷泄题、切流后修复必败、P95 延迟翻倍或移动端渲染崩坏，必须在合入前定点清除。

**一、基于 `compliant-explanation-gate.ts` 源码证伪并剔除的 R1 误报与过度防御**

1. **[证伪 Track B P0-4 主结论 & 反例 3 & Dispute #1] “Repair 预算耗尽/限流/超时反杀已流式输出的主回答，或误吞权限撤回异常”**：`compliant-explanation-gate.ts` 已在 `enforceExplanationComplianceOnce` 与 `generateMissingSlotAppend` 双路径内置 `BENIGN_REPAIR_ERROR_CODES` 与 `isSwallowableRepairError` 白名单，精确吞没 `BUDGET_EXCEEDED`、`DAILY_BUDGET_EXCEEDED`、`REQUEST_CAP_EXCEEDED`、`PARENT_BUDGET_EXCEEDED`、`PARENT_BUDGET_CALL_LIMIT`、`MODEL_FAILOVER_EXHAUSTED`、`RATE_LIMITED`、`PROVIDER_TIMEOUT`、`TIMEOUT` 共 9 类良性降级错误并保留主回答；同时对 `BudgetReplayError`、`disposition !== undefined`（未知账本态）、`PRIVACY_CHANGED`、`ABORTED`、`AgentStepRejection` 与租约失效保持原样重抛（Fail-Closed）。严禁按 R1 建议在 4 个业务入口重复包裹 `try/catch`，仅需向单点白名单补入上游非超时 5xx 错误码。
2. **[证伪 Track B P0-1 次生推论] “静态 `hintLeadFallback` 自身含禁用词导致二次剧透”**：`enforceExplanationComplianceOnce` 已实现双保险回退——首次调用 `deterministicHintSpoilerFallback(input.hintLeadFallback)` 后会二次执行 `verifyExplanationCompliance`，若仍命中 `spoilerLeaked` 则强制退回无参 `deterministicHintSpoilerFallback(undefined)`，门控层回退剧透率为 0%。
3. **[证伪 Track C 全局严重度夸大] “后端同步链路将非法 `jingwei-scene` 原始 JSON 直接推给终态页面”**：缓冲/同步路径已由 `enforceExplanationComplianceOnce` 末尾的 `stripUnsafeSceneBlocks` 剥离畸形块与未闭合残片；流式尾插路径在 `generateMissingSlotAppend` 中受 `afterVerdict.adherenceScore > verdict.adherenceScore` 门控，非法 JSON 直接返回 `addition: null`。前端裸露深色 `<pre>` JSON **仅发生在非缓冲流式直出窗口或未走门禁的历史/旁路消息**。
4. **[证伪 Track B P1 部分推论] “偏好读取 `NOT_FOUND` 阻断主对话，或写库失败仍向用户发送已锁定回执”**：`prepareTurnExplanationContract` 对 `store.get` 与 `store.patch` 均做了异常隔离，且严格以 `persisted` 布尔值门控 `receiptSummary` 与 `newlyLockedLabels`，写库失败仅降级为单轮内存生效，绝不发送虚假锁定回执。
5. **[剔除 R1 过度工程建议]**：禁止合入前突击补写 5 种未实现的 `jingwei-scene` SVG 渲染引擎、禁止重写 `no_jargon_without_plain` 语义检测器、禁止提前接通 `recentSessionHits` 跨会话隐式升级、禁止合入前建立跨轮 `scopeHash` 采样库或强拆存量 `jingwei-flow`/`jingwei-bars` 与 7 套 Callout 样式表。

**二、交叉确认必须在合入前手术修复的 7 项真实硬伤**

1. **[P0 生产可用性] `withModelFallback` 切流后粘滞故障主模型 + 单模型上游 5xx 穿透白名单**：`tutor-turn.ts` 与 `ephemeral-service.ts` 在主模型 `not_sent` 切备用模型后，外层 `selected` 仍指向故障主模型导致 repair 必败；且上游直接抛出 `PROVIDER_ERROR` / `PROVIDER_UNAVAILABLE` 时会穿透 `isSwallowableRepairError` 反杀已成功的主回答。
2. **[P0 流式与连接稳定性] `emitText` 单 Token 5 次串行 DB 校验 + 全缓冲抛错漏封口 + Redis 断连永久静默**：`ephemeral-service.ts:emitText` 无节流导致高并发打爆连接池；`tutor-turn.ts` 在 `shouldBufferStream` 开启 `beginStream()` 后若首字前抛错漏调 `sealStreamOnError` 致客户端 SSE 悬空；`agent-step.ts:publishAgentEvent` 在 `streamRedis` 进入 `end` 状态后永不重连。
3. **[P0 闭卷防剧透与误杀] Math1 `GET` 明文下发答案 + 单字符 `forbiddenAnswerTokens` 误杀 + 摘录/盲测旁路**：`math1-exam/route.ts:GET` 直接暴露标准答案；答案为 `0`/`1` 时子串黑名单把合法步骤编号 `"1."` 误判为剧透并压成静态废话；`hint` 模式未剥离 `citation.excerpt`，`agent-step` 的 `blind_quiz` 缺省 `mode` 漏开 `spoilerGuard`。
4. **[P0 延迟税与修复失真] `expressionScore < 95` 软节奏触发全量重写 + `verifyRepairInvariants` 误杀新增算例赋值 + 动画尾插必截断**：单句超 42 字即扣分触发 1-shot 全量重写；补 `tiny_example`/`state_trace` 引入新变量赋值被当作篡改原稿拒收；`buildAdditiveSlotPrompt` 漏传 `JINGWEI_SCENE_SCHEMA_GUIDE` 且 `maxOutputTokens: 480` 必然截断动画 JSON。
5. **[P1 指令提取失准] 逗号短子句断链漏提 + 单次限定词污染永久画像**：`explanation-extractor.ts` 按逗号切分后丢弃无独立动词的短偏好子句，且未识别 `这次/本轮/先用` 等单次限定词，直接写入持久化 `profilePatch`。
6. **[P0 前端体感与图解失真] `rehypeReplyReveal` 击穿全部 Callout + 幽灵 Schema 图不对文 + 390px 窄屏/深色模式翻车**：流式渐显把 `[!直觉]` 拆成双字符 `<span>` 致 `parseCalloutFromBlockquote` 100% 失效；Schema 暴露 6 个未实现字段诱使模型画出错误格林图，`CLOCK` 算法丢失访问位 `R` 与分步字幕；390px 屏下 SVG 缩放后字号跌破 9px 且写死浅色背景在暗色主题下白底白字。
7. **[P1 鉴权竞态与账本边界] 鉴权前抢跑写画像 + 独立刷题/快捷芯片污染全局 + 断连白跑计费**：`prepareTurnExplanationContract` 在 `authorizeSend`/`assertCurrent` 前写库，且空空间清除后被误物化为 `saved: true`；`math1-tutor-service` 未隔离持久化且漏传 `request.signal` 与 `parentBudget`（客户端断连后仍白跑 35s 计费）；前端 `REEXPLAIN_CHIPS` 未打单轮临时标记，习惯设置弹窗缺失 `pinnedDirectives`/`density`/`language` 删除入口。

### [TRADEOFFS]

1. **幽灵动画契约“删 Schema 保真” vs. “突击补渲染引擎”**
   收尾期补齐 `divergence_flux`、`linear_eigen`、`tangent`、`partition_area` 等 SVG 几何引擎至少膨胀 400+ LOC 且极易引入窄屏越界缺陷。**裁决：严禁扩写新图形引擎**，直接从 `jingwei-scene.ts` 与 `JINGWEI_SCENE_SCHEMA_GUIDE` 删净 6 项未实现字段及 `memory_frames` 双轨字幕歧义，仅用 ~15 LOC 补齐 408 刚需 `CLOCK` 置换的 `R=0/1` 角标与 `steps[i].caption` 透传，确保“模型可见 Schema = 前端 100% 可渲染能力”。
2. **表达节奏规则“硬拦截重写” vs. “仅记分观测”**
   `inspectEffortlessProseRhythm`（42 字句长阈值）与名词化/“的”字链正则在高数、408 标准定义句中误报率极高，直接把 >20% 的合格回复拖入全量重写。**裁决：软文风扣分保留在 `explanation_gate_audit` 日志中供观测，全部移出 `mustRepair` 触发条件**；仅未闭合公式、裸 LaTeX、AI 寒暄套话、空标题等硬格式缺陷与硬槽位缺失允许触发 repair。
3. **跨 PR 合并窗口期“提前开启隐式记忆” vs. “UI 就绪 + 24h 零翻车后再开”**
   后端门控（`PR3a`）早于前端习惯撤销控件（`PR4`）合入；若提前开启隐式写库，用户一旦被误锁习惯将无处查看与删除。**裁决：后端默认置 `EXPLANATION_PROFILE_IMPLICIT_PERSIST=false`（对话内单轮指令照常生效，显式 REST API 可测），待 `PR4` 上线且线上稳定运行 24 小时零翻车后再开启隐式持久化**。

### [ACTIONABLE_PLAN]

**一、合入前最小手术清单（Pre-Merge Surgical Patch，新增/修改 ~245 LOC，删减冗余 ~70 LOC，全仓净增 ~175 LOC）**

| 级别 | 精确文件与符号 | 改动估算 | 最小手术动作 | 不修的真实生产后果 |
| --- | --- | --- | --- | --- |
| **P0** | `tutor-turn.ts` (`runBoundedRepair`), `ephemeral-service.ts` (`runEphemeralRepair`), `agent-step.ts`, `compliant-explanation-gate.ts` (`BENIGN_REPAIR_ERROR_CODES`) | ~32 LOC | `withModelFallback` 回调捕获实际命中的 `resolvedModel`/`resolvedOpId` 供 repair 路由并附 `:fallback:compliance-repair` 幂等键；白名单补齐 `PROVIDER_ERROR`/`PROVIDER_UNAVAILABLE`；补全 `ephemeral` repair token 累加、`agent-step` `USAGE_MISSING` 校验与门控出口单行无 PII `explanation_gate_audit` JSON 日志 | 主模型切流后 repair 仍打向故障模型必败；单次非标准 5xx 反杀已输出主回答；repair 漏记账且线上遵循率盲飞 |
| **P0** | `ephemeral-service.ts` (`emitText`), `tutor-turn.ts` (`sealStreamOnError`), `agent-step.ts` (`publishAgentEvent`) | ~35 LOC | `emitText` 改为批次/时间窗口节流合并 5 次 DB/epoch 校验；`tutor-turn` 外层 `catch` 补 `await sealStreamOnError(error)` 且全缓冲态保留 `onThinkingDelta` 心跳；`streamRedis` 在 `end`/`error` 时置空并退避重连 | 高并发流式打爆 DB 连接池；全缓冲报错致客户端 SSE 悬空假死；Redis 闪断后 Agent 实时事件永久静默 |
| **P0** | `math1-exam/route.ts` (`GET`, `POST`), `tutor-turn.ts`, `ephemeral-service.ts`, `agent-step.ts` | ~28 LOC | `GET` 响应投影剔除 `expectedAnswerExpr`/`expectedNumeric`/`acceptedEquivalents`；`forbiddenAnswerTokens` 过滤 `<3` 字符纯数字/单字母（改用定界答案表达式匹配）；`hint` 分支删除 `citation.excerpt`；`blind_quiz` 强制开启 `spoilerGuard` | 闭卷题库抓包明文拿答案；答案为 `0`/`1` 时正常分步提示全被误杀成静态兜底；引用摘录旁路泄题 |
| **P0** | `compliance-verifier.ts` (`verifyExplanationCompliance`, `hasFormulaFirstViolation`), `compliance-repair.ts` (`verifyRepairInvariants`, `buildAdditiveSlotPrompt`), `compliant-explanation-gate.ts` (`generateMissingSlotAppend`) | ~36 LOC | 软节奏扣分与超长字幕移出 `mustRepair`；`hasFormulaFirstViolation` 仅扫前 120 字；补 `tiny_example`/`state_trace` 时放行新增变量赋值（仅拦覆写原稿已有常量）；`buildAdditiveSlotPrompt` 按需注入 `JINGWEI_SCENE_SCHEMA_GUIDE` 且动画尾插 `maxOutputTokens` 升至 `900` | 正常中文讲题 >20% 触发无效全量重写致延迟与成本翻倍；合法算例修复被误判篡改拒收；流式尾插轻动画近 100% 截断丢弃 |
| **P1** | `explanation-extractor.ts` (`extractExplanationDirectives`, `splitClauses`) | ~20 LOC | 句级命中 `META_EXPLAIN_VERB_RE` 时允许 `<=12` 字短子句继承元指令上下文；子句含 `这次/本轮/先用` 等单次限定词时仅写 `turnOverride` 不写 `profilePatch` | “讲下格林公式，生活类比，别太长”漏提后两项；“这次先用英文”被永久锁入全局画像 |
| **P0** | `learning-prose.tsx` (`rehypeReplyReveal`, `parseCalloutFromBlockquote`, `language-jingwei-scene`), `jingwei-scene.ts`, `scene.ts`, `jingwei-scene-player.tsx` | +54 / -70 LOC | `rehypeReplyReveal` 跳过 `[!...]` 标记头并删掉 `parseInlinePlainFlowArtifact`；非法 `jingwei-scene` 提取 `title/steps[].caption` 降级为单行折叠提示禁出 `<pre>`；删重复 `scene.ts` 与 6 项幽灵字段；SVG 最小字号提至 `16`、`>6` 步改细进度轨、移除写死浅色 `#f8fafc`/`#f3f4f6` 回退、补 `CLOCK` 的 `R` 位与 `steps[i].caption` | 流式渐显下所有 `[!直觉]`/`[!避坑]` 崩溃裸露源码；模型调幽灵字段画错图或砸出深色 JSON；390px 手机字号仅 8.1px 且深色模式白底白字 |
| **P1** | `opening-ai-settings.ts` (`patchExplanationProfile`), `explanation-profile-service.ts`, `math1-tutor-service.ts`, `tutor-turn.ts`, `agent-step.ts`, `explanation-habit-controls.tsx` | ~40 LOC | 持久化延后至 `authorizeSend`/`assertCurrent` 通过后；原未保存空间清除 `explanationProfile` 时写回 `null` 保住 `saved: false`；`NOT_FOUND` 映射 404；`math1` 强设 `allowPersist: false` 并透传 `request.signal` 与 `parentBudget`；快捷重讲芯片打 `ephemeral: true`，设置弹窗补齐 `pinnedDirectives`/`density`/`language` 删除项 | 越权/取消竞态脏写设置；刷单题或点快捷芯片篡改长期习惯且弹窗删不掉；客户端断连后仍白跑 35s 计费 |

**二、严格遵循 Lane 1（`<=12 文件 / <=800 LOC`，0 SQL 迁移）的 5-PR 无环切分**

将删除重复 `scene.ts` 后的 41 个有效文件按依赖拓扑切分为 5 个独立绿灯 PR（避免把契约、领域引擎与单测硬塞进单个 PR 突破 12 文件 / 800 LOC 红线）：

1. **PR1：契约单一真源与 DB 偏好存储（`<=8 文件 / ~420 LOC / 0 SQL`）**
   - 范围：`@aistudy/contracts`（`explanationProfileSchema`、裁净幽灵字段的单一 `jingwei-scene.ts`、可选 `ProviderInput.explanationContract`）与 `@aistudy/database`（`opening-ai-settings.ts` 空配置 `null` 写回修复）。
   - 门禁与回滚：校验主干 `openingAiSettingsSchema` 非 `.strict()`；零业务消费方，随时可独立 `git revert`。
2. **PR2：领域层确定性策略引擎（`<=10 文件 / ~680 LOC / 0 SQL`）**
   - 范围：`@aistudy/domain/opening/ai-policy`（修复后的 `explanation-extractor.ts`、`explanation-compiler.ts`、`compliance-verifier.ts`、`compliance-repair.ts`、`expression-craft.ts` Emoji 正则单一真源）及纯函数单测。
   - 门禁与回滚：纯内存 `<5ms` 计算，零数据库/网络耦合。
3. **PR3a：门控引擎与 Worker 持久对话/Agent 主链（`<=10 文件 / ~660 LOC / 0 SQL`）**
   - 范围：`compliant-explanation-gate.ts`（含 `explanation_gate_audit` 结构化日志）、`model-gateway.ts`、`@aistudy/ai` 透传、`tutor-turn.ts`、`agent-step.ts` 及切流/封口单测。
   - 门禁与回滚：默认 `EXPLANATION_PROFILE_IMPLICIT_PERSIST=false`，单轮生效零静默写库。
4. **PR3b：轻量入口、Math1 闭卷加固与 Profile API（`<=7 文件 / ~530 LOC / 0 SQL`）**
   - 范围：`ephemeral-service.ts`、`math1-tutor-service.ts`、`math1-exam/route.ts`、`explanation-profile-service.ts` 及 REST 路由与防剧透集成测试。
   - 门禁与回滚：仅依赖 PR1+PR2，与 PR3a 解耦，可并行评审、独立回滚。
5. **PR4：Web 轻动画播放器、Prose 修复与习惯控件 UI（`<=7 文件 / ~640 LOC / 0 SQL`）**
   - 范围：`jingwei-scene-player.tsx`、`learning-prose.tsx`、`explanation-habit-controls.tsx` 及前端渲染单测。
   - 状态切换：PR4 上线并通过 24 小时线上零翻车验证后，开启 `EXPLANATION_PROFILE_IMPLICIT_PERSIST=true`。

**三、7 天考研真人试住验收方案（8–10 名高数+408 备考学生，>=4 人用 390px 手机，>=3 人常开深色模式）**

全程仅凭 `explanation_gate_audit` 单行日志、前端真实交互埋点与 Day 3/Day 7 各 5 分钟语音回访裁决，严禁以离线 LLM 跑分替代：

| 试住阶段 | 核心观测信号（外部行为与生产指标） | 硬性验收与熔断红线（触发即降级或裁剪） |
| --- | --- | --- |
| **Day 1–2 零翻车门禁** | 裸露原始 JSON 次数、裸露 `[!直觉]` 次数、深色模式白底白字次数、闭卷 `GET` 答案泄露、`SceneStrippedRate` | 显性视觉/泄题翻车必须全部为 **0 例**；`SceneStrippedRate > 15%` 立即关闭自动推图 |
| **Day 1–7 系统成本税** | `RepairTriggerRate`、`RepairAcceptRate`、`FullBuffer` 规则引起的 P95 TTFT 增量 | `RepairTriggerRate > 20%` 或 `RepairAcceptRate < 55%` 或 P95 TTFT 恶化 `> 5s`，立即将非防剧透规则移出全缓冲 |
| **Day 3–4 轻动画消费** | 有效步进率（点击“下一步” `>=2` 次占比）、文字逃逸率（未步进直接点“看文字总览”占比）、自动播放 5s 内打断率 | 有效步进率 `< 40%` 或逃逸率 `> 35%` 判定该 `kind` 失效并下线；播放 5s 打断率 `> 50%` 直接删除自动播放按钮 |
| **Day 5–7 习惯锁收益** | 同用户 T+1 重复纠正率（次轮再命中 `HARD_EMPHASIS_RE` 占比）、24h 误锁手动撤销率、单题“没看懂/说人话”追问轮次 | 快捷芯片误写持久化必须为 **0 次**；重复纠正率下降 `< 70%` 或 24h 撤销率 `> 20%` 收紧至仅显式“以后都…”落库；7 天零有效交互的控件/scene 子模式在 Day 7 直接移除 |

### [COUNTEREXAMPLES & KILL]

**一、合入前直接删除的冗余与有害设计（Pre-Merge Kill List）**

1. **删除 `learning-prose.tsx` 的 `parseInlinePlainFlowArtifact`**：正文中写一句正常推导 `"等价无穷小 → 洛必达 → 泰勒"` 会被强行劫持成带切换按钮的独立大卡片，打断数学阅读流，整函数移除。
2. **删除重复 `scene.ts` 与 `jingwei-scene.ts` 中的 6 项幽灵契约及双轨字幕**：立即移除渲染器未兑现的 `divergence_flux`、`linear_eigen`、`matrix`、`tangent`、`marker_x`、`partition_area`，废除 `memory_frames` 中 `captions` 与 `steps` 双轨输入。
3. **剥夺软文风正则的 `mustRepair` 阻断权**：`inspectEffortlessProseRhythm`、`EXPRESSION_NOMINALIZATION_RE`、`EXPRESSION_DE_CHAIN_RE` 严禁触发线上重写。
4. **砍掉预合入重型分析管道**：不建跨轮流式 Join 引擎与 10% 脱敏草稿采样表，仅靠 `compliant-explanation-gate.ts` 单行 JSON 日志支撑 7 天试住。

**二、合入前必过的 4 条 CI 自动化阻断用例（CI Kill Gates）**

1. **主模型切流 + 软节奏免误杀复合用例**：注入主模型 A 恒抛 `not_sent` 切备用模型 B：当首稿含 46 字长句时断言**不触发** repair；当首稿缺失硬槽位时，断言 repair 100% 路由至备用模型 B、携带 `:fallback:compliance-repair` 幂等键，且备用模型若抛 `PROVIDER_ERROR` 时主回答仍完好落库。
2. **闭卷 `GET` 零答案 + 答案 `0`/`1` 免误杀用例**：递归扫描 `GET /api/.../math1-exam` 响应树断言零敏感答案键；对 `expectedNumeric: 1` 的题目输入提示 `"1. 先判断极限存在条件"`，断言 `spoilerLeaked === false`。
3. **动画尾插预算 + 流式渐显 Callout 兼容用例**：断言动画槽位尾插 prompt 含 `JINGWEI_SCENE_SCHEMA_GUIDE` 且 `maxOutputTokens >= 900`；在 `ReplyRevealEnabled = true` 下渲染 `> [!避坑]\n> 注意定义域`，断言输出语义化 Callout 容器且正文无裸 `[!` 标记。
4. **全缓冲失败封口 + 越权/取消零脏写用例**：在 `shouldBufferStream = true` 执行 `beginStream()` 后注入超时异常，断言必调 `deps.stream.seal`；模拟 `authorizeSend` 拒绝或 `signal.aborted` 竞态，断言 `workspace_preferences.ai_settings` 写库次数为 0，且空空间写入再清空 `explanationProfile` 后 `saved` 仍为 `false`。

### [DISPUTES]

1. **`requiresFullBufferBeforeFlush` 全缓冲导致的 TTFT 恶化 vs. 首稿违规不可撤回**
   - **冲突**：用户锁定 `concise` 或 `no_skip_steps` 后，全缓冲会将首字延迟拉长至数秒；但合入前若直接放开流式直出，首稿一旦违规前端无法撤回已推文字。
   - **终审拍板**：**合入前维持现有缓冲规则集合，但必须在 `tutor-turn.ts` 全缓冲分支透传 `onThinkingDelta` 思考心跳消除假死感**，配合剥离软文风重写先行削减 80% 无效二次耗时；7 天试住结束时将真实首稿一次通过率 `>= 98%` 的规则移出全缓冲，若试住期 P95 TTFT 恶化 `> 5s` 则立即熔断降级为仅全缓冲防剧透规则。
2. **`math1-exam` 产品契约是否严格锁定为服务端闭卷判题**
   - **冲突**：若未来某个练习子模式需要前端离线秒判，对 `GET` 彻底剥离答案会阻断纯前端验题；但保留明文下发则服务端 `spoilerGuard` 形同虚设。
   - **终审拍板**：**默认按严格闭卷考试契约合入（`GET` 彻底脱敏，判分统一收口至 `POST`）**；若后续新增开卷自测模式，必须显式走独立 DTO 并在该模式下关闭 `spoilerGuard`，严禁把单字符答案塞进子串黑名单。
3. **存量视觉冗余（`jingwei-flow`/`jingwei-bars`、7 套 `CALLOUT_META` 样式、轻动画自动播放按钮）何时收口**
   - **冲突**：多套图解容器与同质 Callout 并存增加了视觉与维护噪音，但合入前强改样式表或删旧渲染分支会扩大 PR4 变更面并破坏历史消息兼容。
   - **终审拍板**：**合入前冻结旧容器与 7 套 Callout 渲染兼容不改（新编译 Prompt 仅引导生成 `jingwei-scene` 或标准 Markdown 表格），自动播放按钮暂留原位**；统一延后至 Day 7 依据真实逃逸率、5s 打断率与点击热力一次性做减法清理。

### 交叉互审修订要点

1. **修正 PR 切分容量失真并吸收 DAG 解耦结构**：纠正模型 B 将「契约 + 领域 5 模块 + DB + 单测」塞入单个 PR1 导致实际突破 Lane 1（`>12 文件 / >800 LOC`）的容量漏算，保留 5-PR 体量拆分；同时吸收模型 B 将 Worker 主链（`PR3a`）与 Ephemeral/Math1/Profile API（`PR3b`）解耦并行及「`PR4` 上线稳定 24 小时后再开隐式持久化开关」的上线门控。
2. **修正 `verifyRepairInvariants` 豁免逻辑与净行数核算**：纠正模型 A“豁免新增同名变量值”可能放过原稿已知常量篡改的表述漏洞，收紧为“补 `tiny_example`/`state_trace` 时仅放行新增变量赋值、严拦覆写原稿已有赋值”；同步吸收模型 B 的负向代码精简核算，明确各模块增删明细（新增/修改 ~245 LOC、删冗余 ~70 LOC、全仓净增 ~175 LOC）。
3. **剥离初稿自相矛盾的合入前样式美化项**：模型 A 初稿在 Kill List 中要求合入前重绘合并 7 套 `CALLOUT_META` 样式与隐藏内部枚举文案，既未计入手术行数又违背“只动生产阻断硬伤”原则；现吸收模型 B 的边界划分，将 7 套 Callout 与旧图解收口统一移交 Day 7 数据驱动清理，合入前仅保留会劫持正常推导文本的 `parseInlinePlainFlowArtifact` 删除动作。
4. **互补融合跨栈关键技术盲区**：向模型 B 补入其遗漏的 408 刚需 `CLOCK` 页面置换 `R` 访问位与 `steps[i].caption` 透传修复、以及全缓冲分支 `onThinkingDelta` 思考心跳透传；向模型 A 吸收模型 B 捕捉到的 `AgentStepRejection` 原样重抛验证、`:fallback:compliance-repair` 幂等键、`math1` 透传 `request.signal`/`parentBudget` 阻断断连后 35s 白跑计费、以及空空间清除时写回 `null` 保住 `saved: false` 等精确机制。
5. **补齐 7 天试住的门控有效性与退化熔断指标**：在模型 A 原有行为指标基础上，吸收模型 B 的 `SceneStrippedRate > 15%`（量化线上坏 JSON 剥离率）、`RepairAcceptRate < 55%`（防止触发修复却被不变量高频拒收的白烧钱陷阱）及 `HARD_EMPHASIS_RE` T+1 重复纠正率下降 `>= 70%` 量化红线，并补入 `math1-exam` 闭卷契约边界争议拍板。

---

## 交叉互审 · Neon 独立修订与补充视角

### Neon R2 核心修订摘要

1. **修正 Lane 1 PR 切分违规**：淘汰模型 A 将“契约 + 领域引擎 + DB”合入单一 PR1 的 4-PR 方案（实测会突破 800 LOC 且与 41/42 文件总数自相矛盾），吸收模型 B 的无环 5-PR 切分，确保每单严守 `<=12 文件 / <=800 LOC`。
2. **补全门控层证伪精度**：吸收模型 B 对 `compliant-explanation-gate.ts` 的细粒度核验，补充 `generateMissingSlotAppend` 依赖 `afterVerdict.adherenceScore` 拦截非法尾插 JSON、`isSwallowableRepairError` 9 类良性错误码明细及 `store.get`/`store.patch` 双重隔离证伪。
3. **吸收 3 项高杠杆小手术缺口**：纳入 `tutor-turn.ts` 全缓冲态透传 `onThinkingDelta` 心跳（消除 6–15s 前端假死）、`CLOCK` 补齐 408 刚需的 `R=0/1` 角标与 `steps[i].caption` 透传、以及清理 `memory_frames` 的 `captions`/`steps` 双轨歧义。
4. **剔除合入前非必要体验扩编**：驳回模型 B 将 7 种 Callout 合并、隐藏 `hard_locked` 术语、压缩快捷芯片塞进合入前 Kill List 的做法，将其统一收口至 7 天试住后的减法迭代，严守合入前最小手术边界。
5. **对齐试住熔断阈值**：统一收紧线上成本熔断线（`RepairTriggerRate > 20%`、P95 TTFT 增量 `> 4s`、24h 误锁撤销率 `> 20%`），并显式纳入快捷重讲芯片 0 误锁红线。

<details>

<summary>展开 Neon R2 完整交叉修订稿（与 Carbon R2 双盲互审对照）</summary>



### [VERDICT]

**终审裁决：条件阻断（修完约 225 净增 LOC 的合入前最小手术后放行），按 5 个严格符合 Lane 1（`<=12 文件 / <=800 LOC / 0 SQL`）的 PR 顺序合入，随后进入 7 天考研真人试住。**

结合 `compliant-explanation-gate.ts` 源码交叉核验，R1 三份报告的噪音剔除与真实硬伤边界如下：

1. **已被源码实际拦截的误报 / 过度工程（直接剔除，禁止返工）**
   - **Track B P0-4 主结论 & Dispute #1（repair 预算耗尽/超时反杀主回答，或误吞权限异常）**：**已证伪**。`compliant-explanation-gate.ts` 在 `enforceExplanationComplianceOnce` 与 `generateMissingSlotAppend` 双路径均内置 `isSwallowableRepairError` 白名单，精确吞没 `BUDGET_EXCEEDED`、`DAILY_BUDGET_EXCEEDED`、`REQUEST_CAP_EXCEEDED`、`PARENT_BUDGET_EXCEEDED`、`PARENT_BUDGET_CALL_LIMIT`、`MODEL_FAILOVER_EXHAUSTED`、`RATE_LIMITED`、`PROVIDER_TIMEOUT`、`TIMEOUT` 共 9 类良性降级错误并保留主回答；同时对 `BudgetReplayError`、`disposition !== undefined`、`PRIVACY_CHANGED`、`ABORTED` 与租约失效保持原样重抛。仅需补入非超时上游 5xx 错误码，禁止在调用入口重复套宽泛 `try/catch`。
   - **Track B P0-1 次生推论（`hintLeadFallback` 二次剧透）**：**已拦截**。`enforceExplanationComplianceOnce` 已做双保险复检，若自定义 `hintLeadFallback` 仍命中 `spoilerLeaked`，自动强制回退至无参 `deterministicHintSpoilerFallback(undefined)`。
   - **Track B P1 局部（偏好读写失败阻断主对话或误发锁定回执）**：**已拦截**。`prepareTurnExplanationContract` 已对 `store.get` 与 `store.patch` 做 `try/catch` 隔离，并以 `persisted` 严格门控 `receiptSummary` 与 `newlyLockedLabels`。
   - **Track C 全局严重度夸大（所有非法 `jingwei-scene` 均在终态裸露 `<pre>` 原始 JSON）**：**部分证伪**。缓冲路径已由 `stripUnsafeSceneBlocks` 剥离非法闭合块与未闭合残片；流式尾插路径受 `afterVerdict.adherenceScore > verdict.adherenceScore` 拦截，非法 JSON 会直接返回 `addition: null`。真实暴露仅发生在非缓冲流式直出窗口（仍需前端降级，但非全链路失守）。
   - **拒绝合入的过度工程**：合入前补齐 6 项未实现 `jingwei-scene` 渲染引擎、重写 `no_jargon_without_plain` 语义检测器、搭建 Track A 提议的跨轮 `scopeHash` 流式 Join 与 10% 脱敏草稿采样管道、提前接通 `recentSessionHits` 隐式升级、合入前强改 Callout 样式表与强拆旧 `jingwei-flow`/`jingwei-bars` 容器。

2. **合入前必须立刻手术的 7 类真实硬伤（P0/P1）**
   - **P0 切流粘滞与上游 5xx 穿透**：`tutor-turn.ts` / `ephemeral-service.ts` 在 `withModelFallback` 发生 `not_sent` 切流后，repair 仍打向故障主模型；且非超时 `PROVIDER_ERROR` / 5xx 未在良性白名单内。
   - **P0 流式放大与连接/封口缺陷**：`ephemeral-service.ts:emitText` 单 token 触发 5 次串行 DB 校验；`tutor-turn.ts` 缓冲前报错漏调 `sealStreamOnError` 致 SSE 悬空且缓冲态丢失 `onThinkingDelta` 心跳；`agent-step.ts` 的 `streamRedis` 进入 `end` 后永久失联。
   - **P0 闭卷答案泄露与单字符误杀**：`math1-exam/route.ts:GET` 明文下发答案字段；`forbiddenAnswerTokens` 将 `"0"`/`"1"` 作子串黑名单误杀正常步骤；`hint` 模式漏删 `citation.excerpt`、`blind_quiz` 漏开 `spoilerGuard`。
   - **P0 真实模型遵循率与延迟/成本翻倍**：`expressionScore < 95` 将长句/的字链等软节奏瑕疵拖入全量重写；`verifyRepairInvariants` 误杀合法算例新增变量；`buildAdditiveSlotPrompt` 漏传 `JINGWEI_SCENE_SCHEMA_GUIDE` 且 `maxOutputTokens: 480` 必然截断动画 JSON。
   - **P0 前端排版击穿与图解契约失真**：`rehypeReplyReveal` 拆词击穿全部 `[!直觉]` Callout；`parseInlinePlainFlowArtifact` 劫持正常箭头推导句；`jingwei-scene` 存在 6 项未实现幽灵字段及 `memory_frames` 双轨歧义；`CLOCK` 丢失 `R` 位与 `steps[i].caption`；390px 窄屏字号跌破 9px 且暗色模式白底白字。
   - **P1 语义提取漏提与单次指令误锁**：短子句断链漏提，且“这次/本轮/先用”等单次限定词污染长期画像。
   - **P1 鉴权竞态写库、场景污染与账本缺口**：`prepareTurnExplanationContract` 先写库后鉴权；`math1` 与快捷重讲芯片污染全局习惯；空工作区清除后误标 `saved: true`；`math1` 漏传 `signal`/`parentBudget`、`agent-step` repair 缺 `USAGE_MISSING`、`ephemeral` 漏累加 repair token。

### [TRADEOFFS]

1. **幽灵动画契约做减法 vs. 补写渲染引擎**
   - **裁决：严格做减法，仅补 408 刚需缺口**。合入前补写 `divergence_flux`、`linear_eigen`、`matrix`、`tangent`、`marker_x`、`partition_area` 至少新增 400+ LOC 且移动端极易越界。直接从 Schema 与 Prompt 剔除全部未实现字段及 `memory_frames` 双轨歧义，确保“模型所见 Schema = 前端 100% 可渲染能力”；仅用 ~25 行补齐 408 操作系统刚需的 `CLOCK` 访问位 `R=0/1` 角标与 `steps[i].caption` 透传。
2. **表达节奏门禁强拦截 vs. 降级为可观测信号**
   - **裁决：硬格式拦截，软文风仅记分观测**。高数与 408 术语天然高频触发 42 字句长、`EXPRESSION_NOMINALIZATION_RE` 与 `EXPRESSION_DE_CHAIN_RE`。保留记分日志，将其移出 `mustRepair` 条件，仅保留未闭合公式、裸 LaTeX、AI 套话与剧透等硬缺陷触发重写，直接消除 >20% 的无效全量重写与延迟翻倍。
3. **4 PR 压缩合入 vs. 严格 Lane 1 5 PR 无环切分**
   - **裁决：采用 5 PR 顺序合入（PR1 → PR2 → PR3 → PR4 → PR5）**。将契约、领域策略引擎与 DB 硬塞入同一 PR 必然突破 `<=12 文件 / <=800 LOC` 红线；拆分独立 PR2（纯内存领域引擎）后每单均严守 Lane 1 上限。同时在 PR3/PR4 默认关闭隐式写库开关，待 PR5 习惯管理 UI 上线验证后再开启，彻底消除无设置入口窗口期的静默脏写。

### [ACTIONABLE_PLAN]

#### 一、合入前最小手术清单（Pre-Merge Surgical Patch，合计约 225 净增 LOC）

| 优先级 | 精确文件与符号 | 最小手术动作 | 估算改动 | 不修的真实后果 |
| --- | --- | --- | --- | --- |
| **P0** | `tutor-turn.ts` (`runBoundedRepair`), `ephemeral-service.ts` (`runEphemeralRepair`), `compliant-explanation-gate.ts` (`BENIGN_REPAIR_ERROR_CODES`), `agent-step.ts` | `withModelFallback` 记录实际命中的 `resolvedModel`/`resolvedOpId` 供 repair 复用；白名单补入 `PROVIDER_ERROR`/`PROVIDER_UNAVAILABLE`；补齐 `ephemeral` repair token 累加与 `agent-step` repair `USAGE_MISSING` 校验 | ~28 LOC | 主模型切流后 repair 仍打向故障主模型；非超时上游 5xx 穿透反杀已成功主回答；账本漏记 |
| **P0** | `ephemeral-service.ts` (`emitText`), `tutor-turn.ts` (外层 `catch` / 缓冲分支), `agent-step.ts` (`publishAgentEvent`) | `emitText` 改为批次/时间窗口节流合并 5 次 DB/epoch 校验；`tutor-turn` 外层 `catch` 补 `await sealStreamOnError(error)` 且缓冲分支透传 `onThinkingDelta` 心跳；`streamRedis` 在 `end`/`error` 时置 `null` 允许退避重连 | ~35 LOC | 单 token 5 次 DB 往返打爆连接池；全缓冲失败致 SSE 悬空或前端假死 6–15s；Redis 闪断后 Worker 永久丢事件 |
| **P0** | `math1-exam/route.ts` (`GET`, `POST:ask_tutor`), `tutor-turn.ts`, `ephemeral-service.ts`, `agent-step.ts` | `GET` 题库脱敏剔除 `expectedAnswerExpr`/`expectedNumeric`/`acceptedEquivalents`；`forbiddenAnswerTokens` 禁将 `<3` 字符纯数字/单字母作子串匹配（改定界匹配）；`hint` 分支删 `citation.excerpt`；`blind_quiz` 强制开启 `spoilerGuard` | ~30 LOC | 抓包明文泄题；答案为 `0`/`1` 时正常步骤编号被误判剧透退化为静态兜底；引用摘录旁路泄题 |
| **P0** | `compliance-verifier.ts` (`verifyExplanationCompliance`, `hasFormulaFirstViolation`), `compliance-repair.ts` (`verifyRepairInvariants`, `buildAdditiveSlotPrompt`), `compliant-explanation-gate.ts` (`generateMissingSlotAppend`) | 软节奏/的字链/超长字幕移出 `mustRepair`；`hasFormulaFirstViolation` 仅扫前 120 字；补 `tiny_example`/`state_trace` 时放行新增变量赋值；`buildAdditiveSlotPrompt` 按需注入 `JINGWEI_SCENE_SCHEMA_GUIDE` 且动画尾插 `maxOutputTokens` 升至 `900` | ~38 LOC | 正常中文讲题 20%+ 被拖入无效全量重写导致延迟与费用翻倍；流式尾插轻动画因缺 Schema 与 480 token 上限近 100% 失败丢弃 |
| **P0** | `learning-prose.tsx` (`rehypeReplyReveal`, `parseCalloutFromBlockquote`, `language-jingwei-scene`, `parseInlinePlainFlowArtifact`), `jingwei-scene.ts`, `scene.ts`, `jingwei-scene-player.tsx` | Callout 解析前移或 `rehypeReplyReveal` 跳过 `[!...]` 标记头；删除 `parseInlinePlainFlowArtifact`；非法 `jingwei-scene` 提取 `title`/`steps[].caption` 降级为折叠文本禁出 `<pre>`；删重复 `scene.ts`、裁掉 6 个幽灵字段及 `captions`/`steps` 双轨；SVG 最小字号提至 `16px`、`>6` 步改细进度轨、移除浅色硬编码 `#f8fafc`/`#f3f4f6`、补 `CLOCK` 的 `R=0/1` 角标与 `steps[i].caption` | ~22 LOC（净增） | 流式渐显击穿全部 Callout 裸露原文；正常箭头推导被劫持；模型画错图或砸出 `<pre>` JSON；390px 字号跌破 9px 且暗色白底白字 |
| **P1** | `explanation-extractor.ts` (`extractExplanationDirectives`, `splitClauses`) | 句级含 `META_EXPLAIN_VERB_RE` 时允许 `<=12` 字短子句继承提取；命中“这次/本轮/先用”等单次限定词时仅写 `turnOverride` 不写 `profilePatch` | ~20 LOC | “讲下格林公式，生活类比，别太长”后两项漏提；“这次先用英文”永久锁死全局语言 |
| **P1** | `tutor-turn.ts`, `agent-step.ts`, `math1-tutor-service.ts`, `opening-ai-settings.ts` (`patchExplanationProfile`), `explanation-profile-service.ts`, `explanation-habit-controls.tsx`, `compliant-explanation-gate.ts` | 持久化延后至 `authorizeSend`/`assertCurrent` 后；`math1` 强设 `allowPersist: false` 并透传 `request.signal`/`parentBudget`，快捷重讲芯片传 `ephemeral: true`；空空间清空写回 `null` 保持 `saved: false` 且 `NOT_FOUND` 映 404；习惯弹窗补齐 `pinnedDirectives`/`density`/`language` 移除项；门控出口加单行无 PII `explanation_gate_audit` JSON 日志 | ~52 LOC | 越权/取消竞态脏写；单题练习或快捷重讲篡改长期习惯且删不掉；未保存空间被误物化；断连后白跑计费且线上不可观测 |

#### 二、Lane 1 合入顺序（41 有效文件，严格 `<=12 文件 / <=800 LOC / 0 SQL 迁移`）

1. **PR1：契约单一真源 + DB 偏好读写（`<=8 文件 / ~450 LOC / 0 SQL`）**
   - 范围：`@aistudy/contracts`（裁净后的单一 `jingwei-scene.ts`、可选 `explanationProfile`/`explanationContract`）与 `@aistudy/database`（`opening-ai-settings.ts` 修复 `saved: false` 空值物化）。
   - 回滚门禁：确认主干 `openingAiSettingsSchema` 非 `.strict()`；纯增量零消费方，可随时裸 `git revert`。
2. **PR2：领域层确定性策略引擎（`<=10 文件 / ~700 LOC / 0 SQL`）**
   - 范围：`@aistudy/domain/opening/ai-policy`（修复后的 extractor / compiler / verifier / repair 与单一 Emoji 真源）及纯函数单测。
   - 边界：纯内存确定性计算，零 I/O 与 Worker 耦合。
3. **PR3：门控引擎 + Worker 持久主链（`<=10 文件 / ~680 LOC / 0 SQL`）**
   - 范围：`compliant-explanation-gate.ts`（含单行 `explanation_gate_audit` 日志）、`model-gateway.ts`、`@aistudy/ai` 透传、`tutor-turn.ts`、`agent-step.ts` 及切流/封口单测。
   - 开关门禁：环境变量默认置 `EXPLANATION_PROFILE_IMPLICIT_PERSIST=false`（仅单轮生效，禁止无 UI 静默写库）。
4. **PR4：轻量入口 + Math1 闭卷加固 + Profile API（`<=7 文件 / ~520 LOC / 0 SQL`）**
   - 范围：`ephemeral-service.ts`、`math1-tutor-service.ts`、`math1-exam/route.ts`、`explanation-profile-service.ts` 及路由与防剧透集成测试。
5. **PR5：Web 轻动画播放器 + Prose 修复 + 习惯控件 UI（`<=7 文件 / ~680 LOC / 0 SQL`）**
   - 范围：`jingwei-scene-player.tsx`、`learning-prose.tsx`、`explanation-habit-controls.tsx` 及前端单测。
   - 放量切换：PR5 上线并通过 24 小时零翻车验证后，再打开后端隐式习惯持久化开关。

#### 三、7 天考研真人试住方案（8–10 名真实高数+408 学生，`>=4` 人 390px 手机端，`>=3` 人常开深色模式）

以无迁移 `explanation_gate_audit` 日志 + 轻量前端交互埋点 + Day 7 5 分钟语音回访为准，禁止依赖离线跑分：

| 阶段 | 真实观测信号 | 硬性验收与熔断红线 |
| --- | --- | --- |
| **Day 1–2（零翻车门禁）** | 原始 JSON 裸露次数、裸 `[!直觉]` 次数、暗色白底白字、闭卷抓包答案泄露；`SceneStrippedRate`、`RepairTriggerRate`、`RepairAcceptRate`、P95 TTFT 增量 | 显性翻车与闭卷泄题必须为 **0 例**；`SceneStrippedRate > 15%` 立即下线自动推图；`RepairTriggerRate > 20%` 或 `RepairAcceptRate < 55%` 或 TTFT 增量 `> 4s` 立即降级为仅拦硬缺陷与剧透 |
| **Day 3–4（轻动画有效性）** | 有效步进率（点“下一步” `>=2` 次占比）、文字逃逸率（未步进直接点“看文字总览”占比）、自动播放 5 秒内打断率 | 有效步进率 `< 40%` 或逃逸率 `> 35%` 判定该 `kind` 失效并下线；播放打断率 `> 50%` 直接砍掉自动播放 |
| **Day 5–6（习惯锁准度）** | 快捷重讲芯片误锁次数、T+1 跨轮重复纠正率（再次命中 `HARD_EMPHASIS_RE`）、24h 误锁撤销率（主动打开弹窗删除占比） | 快捷芯片误触发长期锁必须为 **0 次**；24h 误锁撤销率 `> 20%` 收紧为仅显式“以后都…”触发；重复纠正率须下降 `>= 70%` |
| **Day 7（减法收口）** | 单题“没看懂/说人话”追问次数变化、各控件与 scene 子模式 7 天点击频次、语音回访体感 | 连续 7 天零有效交互的控件或 scene 子模式直接从代码库裁剪 |

### [COUNTEREXAMPLES & KILL]

#### 一、合入前主动裁剪项（Kill List）

1. **删除 `learning-prose.tsx` 的 `parseInlinePlainFlowArtifact`**：避免把正文中正常的箭头推导句劫持成独立代码块卡片，直接恢复阅读连续性。
2. **删除 `jingwei-scene.ts` 6 项幽灵契约与 `scene.ts` 重复定义**：移除 `divergence_flux`、`linear_eigen`、`matrix`、`tangent`、`marker_x`、`partition_area` 及 `memory_frames` 的 `captions`/`steps` 双轨歧义。
3. **剥离 `EXPRESSION_NOMINALIZATION_RE` / `EXPRESSION_DE_CHAIN_RE` 与 42 字句长的硬门禁资格**：禁止用通用文风正则拦截理工科标准定义句。
4. **砍掉预合入重型日志管道**：不建跨轮 `scopeHash` 流式 Join 与 10% 脱敏草稿采样库，仅保留单行 JSON 审计日志。

#### 二、合入前必过 CI 阻断用例（Kill Gates）

1. **切流粘滞 + 软节奏复合爆雷用例**：注入主模型 A 恒抛 `not_sent` 切流至模型 B，首稿含 46 字长句时断言不触发 repair；若首稿缺硬槽位，断言 `runBoundedRepair`/`runEphemeralRepair` 100% 路由至备用模型 B 且带 `:fallback` 幂等键，同时验证非超时 `PROVIDER_ERROR` 被白名单吞没且主回答成功落库。
2. **闭卷脱敏 + 答案 `0`/`1` 免误杀用例**：递归断言 `GET /api/.../math1-exam` 响应零敏感答案键；对 `expectedNumeric: 1` 的题目输入 `"1. 先判断极限存在条件"`，断言 `spoilerLeaked === false`。
3. **尾插动画 + 流式渐显 Callout 兼容用例**：断言动画尾插 prompt 包含 `JINGWEI_SCENE_SCHEMA_GUIDE` 且 `maxOutputTokens >= 900`；断言 `ReplyRevealEnabled=true` 渲染 `> [!直觉]` 时输出 Callout 容器且正文零 `[!` 原文。
4. **缓冲封口 + 越权/取消零写库用例**：断言 `beginStream()` 后任意阶段抛错必调 `deps.stream.seal`；模拟 `authorizeSend` 拒绝或 `signal.aborted` 竞态，断言 `workspace_preferences.ai_settings` 写入次数为 0，且空空间清空 `explanationProfile` 后 `saved` 仍为 `false`。

### [DISPUTES]

以下 3 项不阻断最小手术执行，由 Owner 在对应节点按数据拍板：

1. **`math1-exam` 闭卷定位**：若产品承诺严格闭卷防剧透，必须执行上述 `GET` 脱敏（推荐）；若允许客户端离线验题，则无需脱敏且应直接移除 `forbiddenAnswerTokens` 消除误杀风险。
2. **`requiresFullBufferBeforeFlush` 放宽时机**：合入前不盲目放开全缓冲规则列表（避免首稿违规无法撤回），而是先通过 `tutor-turn.ts` 透传 `onThinkingDelta` 消除假死感并切掉软节奏重写；待 7 天试住拿到各规则真实首稿合规率后，将首稿合规率 `>= 98%` 的规则移出全缓冲。
3. **Callout 样式收敛与旧图解容器归档**：7 种 Callout 合并为 3 套高区分度样式、隐藏内部 `hard_locked` 术语及 `jingwei-flow`/`jingwei-bars` 合并均非生产阻断项；本轮冻结旧组件保历史消息兼容、新 Prompt 仅引导 `jingwei-scene`/Markdown 表格，7 天试住结束后依据真实点击与逃逸数据一次性做减法收口。

### 交叉互审修订要点

1. **修正 Lane 1 PR 切分违规**：淘汰模型 A 将“契约 + 领域引擎 + DB”合入单一 PR1 的 4-PR 方案（实测会突破 800 LOC 且与 41/42 文件总数自相矛盾），吸收模型 B 的无环 5-PR 切分，确保每单严守 `<=12 文件 / <=800 LOC`。
2. **补全门控层证伪精度**：吸收模型 B 对 `compliant-explanation-gate.ts` 的细粒度核验，补充 `generateMissingSlotAppend` 依赖 `afterVerdict.adherenceScore` 拦截非法尾插 JSON、`isSwallowableRepairError` 9 类良性错误码明细及 `store.get`/`store.patch` 双重隔离证伪。
3. **吸收 3 项高杠杆小手术缺口**：纳入 `tutor-turn.ts` 全缓冲态透传 `onThinkingDelta` 心跳（消除 6–15s 前端假死）、`CLOCK` 补齐 408 刚需的 `R=0/1` 角标与 `steps[i].caption` 透传、以及清理 `memory_frames` 的 `captions`/`steps` 双轨歧义。
4. **剔除合入前非必要体验扩编**：驳回模型 B 将 7 种 Callout 合并、隐藏 `hard_locked` 术语、压缩快捷芯片塞进合入前 Kill List 的做法，将其统一收口至 7 天试住后的减法迭代，严守合入前最小手术边界。
5. **对齐试住熔断阈值**：统一收紧线上成本熔断线（`RepairTriggerRate > 20%`、P95 TTFT 增量 `> 4s`、24h 误锁撤销率 `> 20%`），并显式纳入快捷重讲芯片 0 误锁红线。



</details>
