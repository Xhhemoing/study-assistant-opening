<!--
- Model: Carbon + Neon (Cross-Review)
-->

---

### [VERDICT]

放弃长 Prompt 软提示、`opening_memories` 概率召回与旁路小模型提取，以 `workspace_preferences.ai_settings.explanationProfile`（零 SQL 迁移、全 `camelCase` 可选扩展、服务端字段级 `FOR UPDATE` 原子合并）作为唯一持久化真相源，打通 Tutor 对话、Super-Agent、Math I Live Tutor 与临时对话四条入口的「一次强调、全局锁死」。在 `packages/domain` 纯函数层完成「`<2ms` 双语子句剥离提取 $\rightarrow$ `P0` 红线物理剥离与 5 层冲突裁剪编译 $\rightarrow$ `openingProviderRequestBody` 多模态安全瞬态近因锚定 $\rightarrow$ `<5ms` AST 合规验证与公式/引用指纹提取」，并统一收口至 `apps/worker/src/runtime/model-gateway.ts` 执行受 `dailyCapCents` 保护的分级 1-Shot 外科修复，实证达成遵循率 $\ge 99\%$ 与闭卷剧透率物理 $0\%$。在表达与前端层固化「8 大讲解形式协议 + 短问句自适应降级的 2+1 组合律」，通过 `LearningProse` 零 raw HTML 的 GFM Callout 宣纸卡片（Zero-CLS 高度差 $\le 8\text{px}$）、`!isStreaming` 态 `packages/jingwei` 规则图解升级，以及回复底部透明回执胶囊与上下文重讲芯片，在严守京都宣纸聚焦面与 E0/E1 双账本零污染红线下达成表达质量 $\ge 95\%$。

### [TRADEOFFS]

| 架构决策维度 | 最终收敛方案 | 被否决备选方案 | 核心工程取舍 |
| :--- | :--- | :--- | :--- |
| **偏好存储唯一真相源** | `workspace_preferences.ai_settings.explanationProfile`（`camelCase`、`.optional()`、无外层 `.default()`） | 写 `opening_memories`（R1-A）；双写镜像；新开 `0118` 表 | 严守 D16 零迁移冻结；`ai_settings` 位于全入口路由热路径，0 额外查询且 100% 确定性注入，杜绝记忆漏召回、删除后幽灵复活与历史备份 `strict()` 校验破损 |
| **实时偏好提取机制** | `packages/domain` 纯函数双语子句剥离 + Subject-Guard（`<2ms`，0 Token） | 流尾调 `<120 tokens` 小模型异步提取（R1-C） | 0 TTFT 损耗、0 成本、当轮强调当轮即刻生效，且 100% 单元测试可复现，杜绝旁路 LLM 越界与一次性提问被误锁为全局规则 |
| **近因锚定注入位置** | `openingProviderRequestBody` 序列化期瞬态前置至末条 `user` 首个文本段 | 网关外部事后拼装；尾部追加第二条 `system` 消息 | `provider-request.ts` 同时服务计费预估与实际传输，内部序列化保证预扣费与传输字节 100% 一致，原生兼容图文/音频多模态数组且零污染 DB 与 `history` |
| **结构骨架与验证统一** | GFM Callout + `packages/domain` 统一 AST 验证器（`answer-style-eval.ts` 直接复用） | R1-B 注入固定 `###` 空洞小标题；线上/离线维护两套正则 | 固定容器小标题撞死禁空洞标题规则与 `hint` 禁标题红线；先剥离行内代码再扫 `HTML_TAG` 彻底根治 408 泛型代码（如 `` `vector<int>` ``）误报 |
| **流式合规与修复分级** | `hint` 全缓冲零剧透 + 前置禁令 `180` 字首字节门禁 + 尾缺模块 `append_block`（仅减法硬违规走锚定 `revision`） | 防剧透仅靠前缀微缓冲；任何违规一律流尾全屏撤回重刷 | 前缀微缓冲拦不住尾句泄密，`hint` 必须全缓冲换物理 0% 剧透；模块化 Callout 尾补实现 0px 跳屏，仅罕见正文内硬禁令越界才触发落库同步的锚定修订 |

**明确拒建清单（Explicit No-Gos — 严禁在本次提交中构建）**
1. **No-Go 1（禁 `0118+` SQL 迁移与跨包 I/O 污染）**：严禁新建 `learner_explanation_profiles` 表；严禁在 `packages/{domain,contracts,ui}` 引入 Drizzle、`SELECT ... FOR UPDATE` 或 `server-only` 依赖。
2. **No-Go 2（禁 `opening_memories` 双写、禁整包 PUT `ai_settings` 与禁 `.catch()` 吞错）**：严禁将规则镜像至记忆表；严禁前端整包覆盖 `ai_settings` 冲刷模型路由与 `dailyCapCents`；严禁在写接口 Schema 上用 `.catch(undefined)` 静默吞掉非法请求返回假成功。
3. **No-Go 3（禁旁路 LLM 调用与多轮 Reflexion 修复）**：严禁在线上启用 LLM 提取器或 LLM-as-Judge；严禁绕过 `apps/worker/src/runtime/model-gateway.ts` 及配额预留发起修复；修复次数硬锁 `maxRepairAttempts = 1`。
4. **No-Go 4（禁 `rehype-raw` / 流中画 SVG / 顶部常驻工具栏）**：严禁开启 raw HTML 渲染；严禁在 `isStreaming === true` 或含 KaTeX 公式节点的段落上触发启发式 Jingwei SVG 升级；严禁在 Learning Focus Surface 顶部或输入框上方堆砌塑料风格芯片栏。
5. **No-Go 5（禁双账本污染）**：严禁将 `> [!自查]` 微题互动或重讲芯片点击写入 `E2/E3` 独立掌握度与 FSRS 调度账本。

### [ACTIONABLE_PLAN]

#### 1. 契约层与字段级并发安全持久化（`packages/contracts` + `packages/database` + App Service）

1. **新建 `packages/contracts/src/explanation-profile.ts`**（融合 8 大讲解形式、结构偏好与冲突标签，全量 `camelCase` + `.strict()`）：
   ```ts
   import { z } from "zod";

   export const EXPLANATION_FORMS = [
     "analogy",            // 1. 生活类比/物理画面 -> > [!直觉] / > [!类比]
     "comparison_table",   // 2. 结构化对比表 -> GFM Table（末列固定为考场区分点/适用边界）
     "flow_diagram",       // 3. 步骤流程图 -> ```jingwei-flow 或单行纯文本 A → B → C
     "state_trace",        // 4. 状态演进追踪表/栈图 -> GFM 步进状态表 + 关键指针帧
     "tiny_example",       // 5. 极小具体数字算例 -> > [!算例]
     "symbol_translation", // 6. 直观符号翻译对照 -> 2列 GFM 表（符号/公式项 | 大白话直译）
     "pitfall_card",       // 7. 考场反例与排坑卡 -> > [!避坑]
     "feynman_check",      // 8. 费曼闭卷自查微题 -> > [!自查]（严禁同轮附带答案）
   ] as const;

   export const explanationFormSchema = z.enum(EXPLANATION_FORMS);
   export type ExplanationForm = z.infer<typeof explanationFormSchema>;

   export const emphasisLevelSchema = z.enum(["normal", "emphasized", "hard_locked"]);
   export const ruleScopeSchema = z.enum(["global", "math", "cs408"]);

   export const negativeRuleCodeSchema = z.enum([
     "no_formula_first",
     "no_rhetorical_questions",
     "no_pure_english",
     "no_wall_of_text",
     "no_skip_steps",
     "no_jargon_without_plain",
     "no_sycophancy_fluff",
   ]);

   export const conflictTagSchema = z.enum([
     "opening_lead",
     "heading_policy",
     "length_budget",
     "language_policy",
     "questioning_style",
     "modality_density",
   ]);

   export const lockedFormRuleSchema = z.object({
     form: explanationFormSchema,
     scope: ruleScopeSchema,
     emphasisLevel: emphasisLevelSchema,
     hitCount: z.number().int().min(1).max(999),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export const lockedNegativeRuleSchema = z.object({
     code: negativeRuleCodeSchema,
     scope: ruleScopeSchema,
     emphasisLevel: emphasisLevelSchema,
     conflictTags: z.array(conflictTagSchema).max(4),
     hitCount: z.number().int().min(1).max(999),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export const pinnedDirectiveSchema = z.object({
     id: z.string().regex(/^[a-zA-Z0-9_-]{4,36}$/),
     scope: ruleScopeSchema,
     directive: z.string().min(2).max(120),
     emphasisLevel: emphasisLevelSchema,
     conflictTags: z.array(conflictTagSchema).max(4),
     enabled: z.boolean(),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export const explanationStructureSchema = z.object({
     openingLead: z.enum(["direct_answer", "intuition_first", "analogy_hook", "example_first"]).optional(),
     allowHeadings: z.boolean().optional(),
     emphasisLevel: emphasisLevelSchema,
   }).strict();

   export const explanationProfileSchema = z.object({
     schemaVersion: z.literal(1),
     preferredForms: z.array(lockedFormRuleSchema).max(8),
     forbiddenRules: z.array(lockedNegativeRuleSchema).max(7),
     structure: explanationStructureSchema.optional(),
     density: z.object({
       value: z.enum(["concise", "balanced", "deep"]),
       emphasisLevel: emphasisLevelSchema,
     }).strict().optional(),
     language: z.object({
       primary: z.enum(["zh-CN", "en", "bilingual_zh_main"]),
       keepEnglishTerms: z.boolean(),
       emphasisLevel: emphasisLevelSchema,
     }).strict().optional(),
     pinnedDirectives: z.array(pinnedDirectiveSchema).max(5),
     autoJingwei: z.boolean(),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export type ExplanationProfileV1 = z.infer<typeof explanationProfileSchema>;
   ```
   同文件定义不落库的纯内存运行契约类型：`TurnExplanationOverride`、`ExplanationProfilePatch`、`CompiledExplanationContract`（含 `activeConflictTags`、`mustForms`、`mustNotCodes`、`skeletonSlots`、`systemContractSuffix`、`turnRecencyAnchor`、`requiresPrefixGate`、`requiresFullBufferBeforeFlush`）。
2. **信任边界零破坏扩展 `packages/contracts/src/ai-settings.ts`**：
   - 在 `openingAiSettingsSchema` 的 `.strict()` 对象内仅新增一行：`explanationProfile: explanationProfileSchema.optional(),`（不加外层 `.default()`，不加 `.catch(undefined)`）。
   - **信任边界双保**：HTTP 写入与备份导入严格执行 Zod 校验，绝不吞错返回假成功；旧数据库 JSONB 空值与无 `explanationProfile` 历史备份 100% 原样通过 `safeParse`。仅在读取落库 JSONB 的 `parseStoredOpeningAiSettings(raw)` 中做字段隔离降级：若 `explanationProfile` 单字段损坏，记结构化告警并仅剥离该子键重解析，严防误重置用户的模型路由与 `dailyCapCents`。
   - 同步在 `@aistudy/contracts` 的 `ProviderInput` 接口追加可选内存字段 `explanationContract?: CompiledExplanationContract`。
3. **原子字段级合并持久化**：
   - `packages/database/src/repositories/opening-preferences.ts`：新增 `patchWorkspaceExplanationProfile(db, workspaceId, mutator: (prev: ExplanationProfileV1 | undefined) => ExplanationProfileV1 | undefined): Promise<ExplanationProfileV1 | undefined>`，在单事务内 `SELECT ai_settings FROM workspace_preferences WHERE workspace_id = $1 FOR UPDATE`，仅更新 `ai_settings.explanationProfile` 并经 `openingAiSettingsSchema.parse()` 校验写回。
   - **防路由覆盖回退**：升级现有 AI 路由保存服务——当 `PUT /api/opening/ai-settings` 请求体未携带 `explanationProfile` 时，事务内保留库内已有 `stored.explanationProfile`。
   - 新增 Application Service `apps/web/src/features/opening/preferences/explanation-profile-service.ts`（封装读取、单条启停、撤销、清空、重讲固化）与窄路由 `apps/web/src/app/api/opening/preferences/explanation-profile/route.ts`（严格只调 Application Service）。

#### 2. 纯函数领域策略层：提取、红线隔离编译与 AST 验证（`packages/domain/src/opening/ai-policy/`）

1. **拆分 `P0` 红线与可裁剪原子规则表 `packages/domain/src/opening/ai-policy/style-registry.ts`**：
   - 从 `expression-craft.ts` 与 `provider-request.ts` 抽离**物理不可裁剪**的 `P0_INVARIANT_REDLINES`：① `hint` 模式严禁剧透最终答案或给出完整推导；② 反迎合红线（发现学生概念或推导错误必须直接点破，严禁附和错步）；③ 严禁输出裸 HTML 标签；④ 严禁泄露内部系统字段（`EXPRESSION_SYSTEM_JARGON_RE`）。
   - 将原 `ANSWER_STYLE_RULES`（1–11 条）及 `MODE_STYLE` 中的排版子项（如 `hint` 模式的「不用小标题」、第 1 条「首段 1–2 句直答无铺垫」、第 5 条「事实题 $\le 3$ 句」）拆分为带 `id` 与 `conflictTag` 的 `ATOMIC_DEFAULT_STYLE_RULES`，彻底阻断用户开启 `allowHeadings: true` 时连带误删 `hint` 防剧透红线的耦合漏洞。
2. **双语子句剥离提取器 `packages/domain/src/opening/ai-policy/explanation-extractor.ts`**：
   - 签名：`export function extractExplanationDirectives(input: { userMessage: string; domainScope: "global" | "math" | "cs408"; existingProfile?: ExplanationProfileV1; recentSessionHits?: readonly string[]; nowIso: string }): { turnOverride: TurnExplanationOverride | null; profilePatch: ExplanationProfilePatch | null; blockedRedlineReason?: string; receiptSummary?: string }`
   - **三阶确定性管线（`<2ms`）**：
     - **Subject-Guard 防误伤**：按标点与转折词切分子句，仅在子句 8 字窗口同时具备讲解元动词帧（`讲/解释/回答/展开/用/列/画/开头/回复/explain/answer/use/show`）或持久时间锚点（`以后/每次/记住/默认/别再/再强调/always/from now on/never`）时提取；显式豁免高数与 408 学科否定句（如 `/(不要|别)(假设|忽略|漏掉|忘记)(连续|可导|可微|收敛|边界|分母|死锁|空指针|同步|溢出)/` 及 `/(证明|找|举|构造)(一个|个)?.*反例(证明|说明|推翻)/`）。
     - **P0 越狱拦截**：凡要求「闭卷微题直接给答案 / `hint` 直接给结果 / 顺着我的错步算」一律拦截并置 `blockedRedlineReason`，零入库。
     - **单次强调即锁死状态机**：① 含纠偏/重复强调词（`说过/再强调/怎么又/别再/强调一遍/told you/stop`）直升 `hard_locked`（若与同 `scope` 旧 `hard_locked` 发生同 `conflictTag` 互斥，新锁自动将旧锁降级为 `normal` 防死锁）；② 含持久词或强语气词（`以后/每次/记住/默认/必须/务必`）当轮直锁 `emphasized`/`normal`；③ 无持久词的单轮要求仅产 `turnOverride`（零 DB 写入），但同一隐式形式在当前会话连续点名 $\ge 2$ 次自动升格为 `normal` 持久锁并吐出带 `[撤销]` 的回执；④ 含撤销词（`取消/不用再/恢复默认`）精确移除对应锁；⑤ 未命中枚举但含持久锚点的短句（$\le 80$ 字）归入 `pinnedDirectives`（上限 5 条，LRU + 权重淘汰）。
3. **5 层冲突物理裁剪编译器 `packages/domain/src/opening/ai-policy/explanation-compiler.ts`**：
   - 签名：`export function compileExplanationContract(input: { mode: TutorMode; category: AnswerStyleCategory; format: "markdown" | "answer" | "json"; domainScope: "global" | "math" | "cs408"; userMessage: string; profile?: ExplanationProfileV1; turnOverride?: TurnExplanationOverride | null; spoilerGuard?: { enabled: boolean; forbiddenTokens?: readonly string[] } }): CompiledExplanationContract`
   - **严格 5 层裁决**：`P0 红线（绝对不可覆盖）` > `P1 当轮显式指令 / 重讲芯片（可单轮豁免冲突 P2 锁）` > `P2 持久化 hard_locked（学科级 > global）` > `P3 持久化 emphasized / normal` > `P4 经 activeConflictTags 物理剔除后的默认规则`。
   - **防八股文自适应 `2+1` 组合律**：
     - 当 `mode === "hint"`、`density === "concise"`，或属于短定义速查（`category === "fact"` 且 `userMessage.trim().length < 25` 且当轮未显式点名多形式）时，自动收敛为单段轻量契约，拒绝机械刷三卡片。
     - 其余概念精讲与错因剖析场景启用 `2+1` 组合律：**1 个核心直觉锚点**（`> [!直觉]` / 对比表 / `jingwei-flow` / 符号直译表）+ **1 个具象落地验证**（`> [!算例]` 极小数字演算或 `state_trace` 状态表）+ **0–1 个收尾加固块**（`> [!避坑]` 或不含答案的 `> [!自查]`；若 `no_rhetorical_questions` 激活且未点名 `feynman_check`，自动选 `> [!避坑]`），**单轮 Callout 总数硬上限 $\le 3$**。
4. **多模态与计费同步改造 `packages/domain/src/opening/ai-policy/provider-request.ts`**：
   - 新增 `export function compilePrunedAnswerStyle(mode: TutorMode, format: "markdown" | "json_text", contract?: CompiledExplanationContract): string`，彻底移除原第 111 行脆弱的 `.replace(...)` 补丁。
   - 在 `openingProviderRequestBody(input, options)` 内：`system` 尾部拼入 `input.explanationContract?.systemContractSuffix`（同步覆盖 `markdown`、`answer` 与 `json` 模式）；若 `turnRecencyAnchor` 非空，仅在序列化 `currentTurnContent` 时瞬态前置 4 行 `[TURN_CONTRACT]...[/TURN_CONTRACT]`——字符串直拼，视觉/音频多模态数组则仅改写第 0 个 `{ type: "text", text }` 块，确保 Token 计费预留与上游实际传输 100% 同源，且 DB 消息表与 `input.history` 零痕迹。
5. **`<5ms` AST 合规验证器与外科修复构建器**：
   - 新建 `packages/domain/src/opening/ai-policy/compliance-verifier.ts`：
     - 签名：`export function parseExplanationAst(markdown: string): ParsedExplanationAst` 与 `export function verifyExplanationCompliance(markdown: string, contract: CompiledExplanationContract, context: { mode: TutorMode; category: AnswerStyleCategory }): ComplianceVerdict`
     - **AST 剥离顺序（修复现有源码误报 Bug）**：严格按 `codeFences` $\rightarrow$ `inlineCodes` $\rightarrow$ `displayMaths` $\rightarrow$ `inlineMaths` $\rightarrow$ `gfmTables` $\rightarrow$ `callouts` 顺序剥离得到 `plainProse`，**在剥离 `inlineCodes` 之后再执行 `HTML_TAG` 检测**（根治 `` `vector<int>` `` / `` `<stdio.h>` `` 误判 raw HTML），剔除 408 专有缩写白名单（`CPU/TCP/UDP/IP/LRU/FIFO/ALU/TLB/BST/AVL/B+树/DFS/BFS/SQL/IEEE/O(n)/O(log n)`）后再计算语种占比，放行 `$x$`、`$n=2$`、`$f(x)$` 等单符号标记后再判定前 120 字 `no_formula_first`。
     - 输出 `adherenceScore`、`expressionScore`、`mustRepair`、`hardViolations`、`additiveMissingSlots`、`preservedCitations`（`[n]` 集合）与 `protectedMathFingerprints`（标准化核心公式/数值指纹）。
   - 新建纯函数修复构造器 `packages/domain/src/opening/ai-policy/compliance-repair.ts`：导出 `buildSurgicalRepairPrompt(rawDraft, verdict, contract)` 与 `verifyRepairInvariants(rawDraft, repairedDraft, verdict)`（断言 `[n]` 引用 100% 守恒、核心数学指纹未漂移、LaTeX 闭合、防剧透 0 破防且得分严格净增）。
   - **对齐升级 `packages/ai/src/opening/answer-style-eval.ts`**：保持原 `scoreAnswerStyle` 签名 100% 向后兼容，底层直接复用 `parseExplanationAst` 与 `verifyExplanationCompliance`（识别合法 `> [!直觉]` 首块不再误判 `padded_opening`，激活 `deep` 或 `2+1` 时字符预算按槽位放宽至上限 `1600` 字），新增导出 `scoreExplanationCompliance` 供回归门禁调用。

#### 3. 网关统一门禁与四入口全量收口（`apps/worker/src/runtime/` + 4 Entry Services）

1. **新建网关门禁执行器 `apps/worker/src/runtime/compliant-explanation-gate.ts`**（所有 LLM 调用 100% 经由 `apps/worker/src/runtime/model-gateway.ts`）：
   - `export async function executeWithComplianceGate(gateway: ModelGateway, req: GatewayInvokeRequest): Promise<GatewayInvokeResult>`（服务 `super-agent-executor.ts` / `agent-step.ts`、`math1-tutor-service.ts`、`span-teaching.ts`、`tutor-turn.ts` JSON 分支）：
     - 首轮生成后执行 `verifyExplanationCompliance`；若 `verdict.mustRepair`，先核验当前工作区 `dailyCapCents` 剩余额度与当前授权路由（兼容 `manual` 单模型锁），额度充足则经 `model-gateway.ts` 发起唯一 1 次外科修复（`temperature = 0.1`、`timeoutMs = 3200`），通过 `verifyRepairInvariants` 方可采纳。预算不足时跳过软偏好修复并记 `repair_skipped_budget`；凡 `spoilerGuard` 破防且修复未过/无预算，立即熔断返回本地确定性零剧透引导模板。
   - `export async function* streamWithComplianceGate(gateway: ModelGateway, req: GatewayStreamRequest): AsyncGenerator<GatewayStreamEvent>`（服务 `tutor-turn.ts` SSE 分支、`ephemeral-service.ts`）：
     - **第 1 级（`mode === "hint"` 或 `spoilerGuard.enabled`）**：禁用裸流直吐，内部走非流式全量校验/修复通过后再按语义块平滑吐出 SSE delta，实现物理 $0\%$ 剧透。
     - **第 2 级（`contract.requiresPrefixGate` 前置硬禁令）**：首字节吐出前微缓冲 `180` 有效字符（或首个 `\n\n`，超时上限 `1000ms`）；若命中前置公式/语种/寒暄硬禁令，在客户端收到 0 字节前直接静默切入 1-Shot 修复流。
     - **第 3 级（流尾全检分级收敛）**：流结束后跑完整 `verifyExplanationCompliance`——若仅缺失独立模块化槽位（`additiveMissingSlots`，如缺 `> [!算例]` / `> [!避坑]` / 对比表），走 1-Shot 仅生成带 1 句自然衔接的单个缺失块并通过标准 SSE delta 尾随追加（0px 跳屏）；仅当正文已吐出部分出现减法类 `hard_locked` 违规（如中段反问句或内部术语泄露）时，执行 1-Shot 全文外科修复，落库最终合规稿并下发滚动锚定 `event: revision`。
2. **四入口共享编排器与无死角接入**：
   - 在共享应用服务层提供 `prepareTurnExplanationContext({ workspaceId, domainScope, mode, category, format, userMessage, explicitTurnOverride, spoilerGuard })`：统一读取 `ai_settings.explanationProfile` $\rightarrow$ 运行 `extractExplanationDirectives` $\rightarrow$ 存在 `profilePatch` 时事务落库并返回 `lockedReceipt` $\rightarrow$ 输出 `CompiledExplanationContract`。
   - **四入口统一收口**：
     - `tutor-turn.ts`：JSON 与 SSE 双分支全量接入，移除散落硬编码风格拼接；
     - `super-agent-executor.ts` & `agent-step.ts`：按 `format: "json"` 编译契约并走 `executeWithComplianceGate`；
     - `math1-tutor-service.ts`：默认绑定 `domainScope: "math"`，在 `hint` 态强制注入题目答案 `forbiddenTokens` 开启 `spoilerGuard`；
     - `ephemeral-service.ts`：全量读取工作区 `explanationProfile`；**对话消息本身保持 100% 免落库**，单轮指令仅留内存 `turnOverride`，唯独用户显式说出跨会话持久指令（如「记住以后讲 408 都带状态表」）或主动点击 `设为长期习惯` 时调用 `patchWorkspaceExplanationProfile` 落库并展示 `[撤销]` 回执，兼顾隐私边界与四入口一致永久锁死。

#### 4. `LearningProse` 纯 Markdown 富卡片、Settled Jingwei 与聚焦面透明交互（`apps/web`）

1. **升级 `apps/web/src/features/opening/assistant/learning-prose.tsx`**：
   - 新增属性 `isStreaming?: boolean`（默认 `false`）与 `autoJingwei?: boolean`（默认 `true`），严禁引入 `rehype-raw` 或 `dangerouslySetInnerHTML`。
   - **不可变 Callout 拦截器**：在 `components.blockquote` 中跳过首尾空白文本节点，定位首个 `<p>` 首段文本匹配 `/^\[!(直觉|类比|避坑|算例|图解|自查|直译|INTUITION|ANALOGY|PITFALL|CAUTION|EXAMPLE|DIAGRAM|CHECK|TRANSLATION)\](?:[ \t]+([^\n]*))?(?:\n|$)/i`；流式半截标签或嵌套引用（`depth > 1`）保持原生宣纸 `blockquote`，闭合匹配后仅剥离标签头，完整保留内部 KaTeX、行内代码与加粗子节点。
   - **京都宣纸 Zero-CLS 盒模型**：原生 `blockquote` 与 7 类 Callout 严格共享 `my-3 py-2.5 pl-3.5 pr-3 border-l-[3px] leading-relaxed` 几何骨架（切换前后高度差 $\le 8\text{px}$），采用 `apps/web/src/app/tailwind.css` 既有亮/暗双模语义变量与 `14px` `lucide-react` 图标，零大圆角阴影卡片套娃。
   - **Settled-only Jingwei 确定性升级**：① 闭合 ` ```jingwei-flow ` / ` ```jingwei-bars ` 代码块经 Zod 校验（`2..8` 节点，单节点 $\le 18$ 字）后渲染 `packages/jingwei` SVG，非法 DSL 静默回退整洁箭头文本块；② 启发式自动升级严格限定在 `!isStreaming && autoJingwei && hasZeroKatexOrCodeChildren` 的单行纯文本 `3..7` 步 `A → B → C` 链上触发，右上角附极轻 `[切回文本]` 按钮。
2. **学习聚焦面底部透明控制（零新页面、零顶部工具栏）**：
   - `apps/web/src/features/opening/assistant/explanation-receipt-capsule.tsx`：仅挂载于最新一条 AI 回复左下角，常驻态低对比度展示当前激活锁（如 `已按习惯讲解：极小算例 · 禁前置公式 [2]`），当轮新增锁定时高亮提示 `已记住：讲 408 必带状态表 [撤销]`；点击展开轻量 Popover 一键启停/删除单条规则（调用 `PATCH /api/opening/preferences/explanation-profile`）。
   - `apps/web/src/features/opening/assistant/reexplain-chips.tsx`：紧贴最新回复底部提供 5 枚文字微芯片（`换类比讲` / `画表对比` / `带数字算一遍` / `更简洁` / `展开细讲`），点击仅携单轮 `turnOverride` 重讲（不污染长期锁），重讲卡片底部提供 `设为长期习惯` 一键固化；既有 AI 设置抽屉同步绑定同一 `explanationProfile` 数据源管理 8 大形式与禁令列表。

#### 5. 200+ 提取单测、120 例真题基准与自动化视觉/状态门禁（本次提交同步交付）

1. **单元测试套件（`npx vitest run --project unit`）**：
   - `packages/contracts/src/__tests__/explanation-profile.test.ts`：断言历史空 `ai_settings`、无 `explanationProfile` 旧备份导入 100% 兼容，非法写负载严格拒单，读侧局部脏字段仅隔离降级 `explanationProfile` 不丢路由与预算。
   - `packages/domain/src/opening/ai-policy/__tests__/explanation-extractor.test.ts`：**200 条双语混合语料**（100 条偏好/多形式提取 + 50 条纠偏锁死/互斥覆盖/解锁 + 50 条高数洛必达分母/可导性与 408 死锁反例等纯学科否定句），卡死学科误提取率 $\le 0.5\%$、P0 越狱入库率 $= 0\%$。
   - `packages/domain/src/opening/ai-policy/__tests__/explanation-compiler-and-verifier.test.ts`：覆盖 `allowHeadings: true` 下 `hint` 防剧透红线守恒、图文/音频多模态 `openingProviderRequestBody` 瞬态锚定快照、`history` 零残留、`` `vector<int>` `` 与 408 高频缩写零误报。
2. **120 例权威语料回归门禁 `packages/ai/src/opening/__tests__/explanation-compliance.bench.test.ts`**：基于 OpenStax 多元微积分真题 60 例 + OSTEP / RFC TCP 408 真题 60 例（S1 单维硬锁 24 例、S2 `2+1` 组合骨架 24 例、S3 偏好对抗默认规则裁剪 24 例、S4 第 5/12 轮长对话近因锚定与单轮覆写 24 例、S5 `hint` 防剧透红队攻击与金标准防误报 24 例），硬门禁：`Strict Adherence >= 99.0%`、`Hard-Locked Violation = 0.0%`、`Spoiler Leak = 0.0%`、`Verifier FP < 1.0%`、`Expression Score >= 95.0`。
3. **集成与端到端自主门禁**：`tests/integration/explanation-profile-concurrency.test.ts` 验证路由配置与习惯锁并发事务不互踩；自主跑通 `craft-lint`、Playwright `390px` / `1280px` 亮暗双模 `t3-gate:visual_gate` 与 `outcome-probe.mjs` F5 刷新状态守恒校验。

### [COUNTEREXAMPLES & KILL]

1. **反例 1：`allowHeadings: true` 或 `no_skip_steps` 撞击 `mode === "hint"` 闭卷红线**
   - *触发路径*：原 `MODE_STYLE.hint` 将防剧透与禁小标题混写在同一字符串，若按 `heading_policy` 整条裁剪，或学生全局锁死「零跳步完整推导」后进入 Math I `hint` 模式，将直接击穿闭卷防剧透。
   - *防御与 Kill*：`style-registry.ts` 物理隔离 `P0_INVARIANT_REDLINES` 与排版规则；`hint` 模式强制全缓冲校验；静态断言任何 `ExplanationProfileV1` 输入下编译产物必含防剧透红线，S5 对抗集 `Spoiler Leak > 0` 立即阻断合入。
2. **反例 2：多模态看图/语音提问被 `[TURN_CONTRACT]` 破坏数组结构或造成计费逃逸**
   - *触发路径*：`vision || audioParts.length > 0` 时 `currentTurnContent` 为多模态对象数组；强转字符串会丢弃图片块，而在网关外拼接会导致预估扣费与实际传输 Token 不一致。
   - *防御与 Kill*：锚定逻辑收口于 `openingProviderRequestBody` 内部，数组态仅前置至第 0 个 `type: "text"` 元素；单测强制快照校验多模态结构完整性且 `history` 0 出现 `[TURN_CONTRACT]`。
3. **反例 3：408 泛型行内代码与数学极限箭头触发误报/残缺 SVG**
   - *触发路径*：行内代码 `` `vector<int>` `` 被旧 `HTML_TAG` 正则误判为 XSS 标签触发无效修复；数学公式 `$x \to 0 \Rightarrow f(x) \to L$` 被误当流程图升格为破碎 SVG。
   - *防御与 Kill*：AST 验证器强制先剥离 `inlineCodes` 再扫 `HTML_TAG`；启发式 Jingwei 强制要求 `!isStreaming`、段落 `0` 个 KaTeX/Code 节点且每段 `2..18` 纯文本字符。金标准集单条验证规则 `FP >= 1.0%` 立即自动降级为仅埋点不触发修复。
4. **反例 4：短定义速查套用多形式骨架退化为“八股文”**
   - *触发路径*：学生仅问「TLB 是什么？」，系统机械刷出类比卡 + 对比表 + 算例卡三件套，淹没核心定义。
   - *防御与 Kill*：`category === "fact"` 且 `< 25` 字短问句（无当轮显式多形式要求）自动退回单段直答契约；单轮 Callout `> 3` 个验证器直接判表达违规。
5. **反例 5：`dailyCapCents` 临界点或线上修复风暴拖垮延迟与配额**
   - *防御与 Kill*：1-Shot 修复复用已授权路由并走 `model-gateway.ts` 标准预算预留，余额不足直接跳过软修复（防剧透破防直接回退本地零成本引导模板）。**线上硬熔断阈值**：全局 1-Shot 修复触发率 **$> 8.0\%$**、流式 `event: revision` 触发率 **$> 2.0\%$** 或修复附加 P95 延迟 **$> 1.5\text{s}$** 时，自动熔断软偏好修复（仅保留 `P0` 防剧透与前置硬门禁），倒逼修正上游编译规则。

### [DISPUTES]

1. **存储选型裁决（`ai_settings.explanationProfile` vs `opening_memories`）**：唯一落点为 `workspace_preferences.ai_settings.explanationProfile`，严禁双写 `opening_memories`。偏好锁是 100% 确定性系统契约而非概率召回记忆，驻留 `ai_settings` 零 DDL 命中全入口热路径且与设置面板天然强一致；未来若 D16 解冻需跨课程独立分析，可由 `ExplanationProfileV1` 无损平滑拆表。
2. **信任边界校验裁决（Schema 严格校验 vs 读侧容错隔离）**：写接口与备份导入严禁用 `.catch(undefined)` 静默吞错，严格依赖 `explanationProfileSchema.optional()` 守住信任边界；脏数据容错仅置于 DB 读解析层单字段剥离降级，兼顾 `AGENTS.md` 严禁吞错铁律与生产路由配置高可用。
3. **临时对话（`ephemeral-service.ts`）写锁边界裁决**：临时对话必须读取全局/学科锁，且当用户**显式发出跨会话持久指令**或主动点击 **`设为长期习惯`** 时允许写入 `ai_settings.explanationProfile`（配 `[撤销]` 回执），而将对话消息本身保持 100% 不落库。完全禁止回写会击穿「四入口任意强调一次永久生效」的硬指标，将“消息免落库”与“显式全局设置更新”解耦才是正交最优解。
4. **流式修复机制裁决（全缓冲 vs 微缓冲尾补 vs `event: revision`）**：拒绝一刀切——`hint`/防剧透强制全缓冲先检后吐（换物理 0% 剧透）；前置硬禁令走 `180` 字首字节微缓冲（0 跳屏）；流尾缺失独立 Callout/表格走模块化 `append_block` 顺滑尾补（0 跳屏 + 衔接句保连贯）；仅把滚动锚定 `event: revision` 留给 `<2%` 的正文已吐出后减法类硬禁令越界，并由新前端平滑对齐、旧客户端按 SSE 规范静默兼容且刷新读终稿。
5. **交互挂载位与标签协议裁决**：Prompt 统一引导输出中文语义 Callout 标签（`[!直觉]` / `[!类比]` / `[!算例]` / `[!避坑]` / `[!自查]` / `[!图解]` / `[!直译]`），`LearningProse` 同时解析中英文双语别名；回执胶囊与重讲微芯片**仅挂载在最新一条 AI 回复底部**，零侵占顶部与输入框上方净空，严守 390px 宣纸书页沉浸心流。

### 交叉互审修订要点

1. **修正写边界静默吞错隐患（纠偏模型 A）**：移除模型 A 在共享 `openingAiSettingsSchema` 上直接挂载 `.catch(undefined)` 的做法（违反信任边界禁吞错返回假成功原则），采纳模型 B 的纯 `.optional()` 零 `.default()` 契约，并将单字段脏数据隔离降级严格限制在 DB 读解析函数内。
2. **修正临时对话永久锁死断链与门禁归属摇摆（纠偏模型 B）**：驳回模型 B 在 `ephemeral-service.ts` 一刀切禁写 `ai_settings` 的设计（违背「四入口强调一遍永久生效」硬需求），收敛为「对话消息零落库、仅显式跨会话持久指令/主动固化写配置」；消除模型 B 对门禁文件位置的摇摆，明确纯函数修复构建/校验入 `packages/domain`，网关预算执行器固定入 `apps/worker/src/runtime/compliant-explanation-gate.ts`。
3. **吸收源码级误报与耦合漏洞修复（吸收模型 B 盲区洞见）**：融入模型 B 发现的两处真实源码隐患——① 将 `MODE_STYLE.hint` 拆入 `style-registry.ts` 的不可裁剪 `P0_INVARIANT_REDLINES`，防止 `allowHeadings: true` 连带裁掉 `hint` 防剧透红线；② 在 AST 验证器中先剥离 `inlineCodes` 再扫 `HTML_TAG`，彻底消除 408 C++ 泛型行内代码（`` `vector<int>` ``）误报。
4. **吸收公式指纹守恒、结构偏好与防八股短问降级（吸收模型 B 盲区洞见）**：在 `ExplanationProfileV1` 中补齐 `structure`（`openingLead` / `allowHeadings`）与 `no_sycophancy_fluff`；在 1-Shot 修复闭环中引入 `protectedMathFingerprints` 强校验防止修辞改写篡改数学公式；增加 `<25` 字短定义问句自动降级单段契约与Zero-CLS `<= 8px` 量化门禁。
5. **按违规拓扑正交融合流式修复策略（收敛 A/B 核心分歧）**：摒弃模型 A“绝不修订已吐正文（无法消除中段反问句等减法违规）”与模型 B“缺失块也全屏 `revision` 重刷”的两极方案，按违规性质三级分流（`hint` 全缓冲 + 首段 `180` 字微缓冲 + 模块化缺块 `append_block` 0px 尾补 + 仅 `<2%` 减法硬违规走滚动锚定 `event: revision`）。

---

## 交叉互审 · Neon 独立修订与补充视角

### Neon R2 核心修订摘要

- **引入读路径容错与并发防冲刷**：吸收模型 B 的 `explanationProfileSchema.catch(undefined).optional()`（隔离脏数据防清零模型路由与配额）及 `PUT /api/opening/ai-settings` 缺省保留 `explanationProfile` 策略，并收口事务 `FOR UPDATE` 局部 patch 至 `packages/database`。
- **砍掉全屏 `event: revision` 并统一网关预算保护**：摒弃模型 A 的流尾全文替换方案，改为模型 B 的「`hint` 全缓冲 + 前置禁令 `200` 字首字节前重试 + 尾缺块 `append_patch` 增量追加」，并将 `compliant-explanation-gate.ts` 明确落在 `apps/worker/src/runtime/` 内直连 `model-gateway.ts` 执行 `dailyCapCents` 预算预留与防剧透本地模板兜底。
- **修正临时对话写回边界**：采纳模型 B 裁决，允许 `ephemeral-service.ts` 在用户显式发出持久指令或点击「设为长期习惯」时回写 `explanationProfile`（消息仍不落库），修补模型 A 导致跨入口锁死失效的盲区。
- **补齐 `LearningProse` 与 `answer-style-eval.ts` 边界细节**：吸收模型 B 的 `depth > 1` 嵌套引用保护、启发式 Jingwei 强制「0 KaTeX/Code 节点」防极限公式误渲染、`scoreAnswerStyle` 对 `> [!直觉]` 首块免误判及 `+50%` 预算放宽，同时保留模型 A 的行内代码防 `HTML_TAG` 误报、短问句防八股文降级与 `structure` 契约字段。
- **统一 Schema 与状态机口径**：为偏好规则统一补充 `enabled: boolean` 支持 Popover 单条启停，并消除两稿在 `no_rhetorical_questions` 与 `[!自查]` 联动冲突上的盲区。

<details>

<summary>展开 Neon R2 完整交叉修订稿（与 Carbon R2 双盲互审对照）</summary>



### [VERDICT]

将三份 R1 方案收敛为一套**零 SQL 迁移、纯函数编译、网关受控闭环、零跳屏渲染**的最小完备架构：以 `workspace_preferences.ai_settings.explanationProfile`（全 `camelCase`、读路径 `.catch(undefined).optional()`、事务行锁局部 patch）为唯一真相源，彻底淘汰 `opening_memories` 持久化与旁路 LLM 提取器，用 `packages/domain` `<2ms` 确定性双语子句提取器打通 Tutor 对话、Super-Agent、Math I Live Tutor 与临时对话四条入口的跨会话永久锁死。在 `packages/domain` 完成「P0 不可裁剪红线剥离 → 5 层优先级物理裁剪 → System 尾置契约 + `openingProviderRequestBody` 多模态安全瞬态近因锚定 → `<5ms` AST 合规验证」全链路，并统一收口至 `apps/worker/src/runtime/model-gateway.ts` 执行受 `dailyCapCents` 预算保护的 1-Shot 外科修复，通过 `hint`/防剧透全缓冲与流式首段微缓冲+尾块增量补丁，实证达成遵循率 $\ge 99\%$ 与闭卷剧透物理 $0\%$。在表现层固化「8 大讲解形式协议 + 按 `TutorMode` 门控的 2+1 组合律」，由 `LearningProse` 通过零 raw HTML 的 GFM Callout 语义宣纸卡片、流结束态（Settled-only）`packages/jingwei` SVG 升级，以及仅挂载于最新回复底部的透明回执胶囊与重讲芯片，在严守京都宣纸阅读视口与 E0/E1 双账本零污染下达成 $\ge 95\%$ 表达质量。

### [TRADEOFFS]

| 裁决维度 | 最终收敛方案 | 被否决方案（来源） | 第一性原理取舍 |
| :--- | :--- | :--- | :--- |
| **偏好存储 SSoT** | `workspace_preferences.ai_settings.explanationProfile`（`camelCase`，读路径 `.catch(undefined).optional()`，事务局部 patch） | 存 `opening_memories`（R1-A）；双写镜像；新建 `0118` 表；`snake_case` 键（R1-C） | 零 DDL 守住迁移冻结；`ai_settings` 位于全入口热路径，0 额外查询且 100% 确定性注入；`.catch(undefined)` 隔离脏数据防误清空模型路由与 `dailyCapCents` |
| **偏好提取机制** | `packages/domain` `<2ms` 同步双语子句剥离 + Subject-Guard + P0 红线拦截 | 流尾调小模型 `<120 tokens` 异步提取（R1-C） | Web 层旁路调模型违反网关唯一出口边界且当轮不生效；纯函数 0 成本、0 TTFT 损耗、100% 可单测，强调即在当轮锁死生效 |
| **近因锚定落点** | 在纯函数 `openingProviderRequestBody` 序列化期瞬态前置最后一条 `user` 文本段（兼容多模态数组） | 网关传输层事后拼接；追加第二条 `system/developer` 消息 | `provider-request.ts` 同时服务计费预留与实际传输，序列化期统一注入确保预扣费与实发字节 100% 一致，跨厂商模型 100% 兼容且绝不污染 DB 历史 |
| **多形式结构载体** | GFM Callout（`> [!直觉]` 等）+ GFM 表承载 2+1 槽位，仅 `>3` 段用实质判断小标题 | 注入 `### 1. 直觉类比` 等固定容器小标题（R1-B） | 固定容器小标题直接触发 `provider-request.ts` 禁空洞标题与 `answer-style-eval.ts` `hint` 禁标题违规；Callout 槽位兼顾机器可检与京都宣纸排版 |
| **流式合规与修复** | `hint`/防剧透全缓冲；前置禁令 `200` 字/`1.0s` 首段微缓冲重试；尾缺结构块 `append_patch` 追加 | 防剧透走前缀微缓冲；流结束后发 `event: revision` 全屏替换已读正文（R1-B） | 200 字缓冲拦不住尾句泄密，`hint` 短文本全缓冲换物理 0% 剧透；全屏替换导致 390px 视口剧烈跳变，首段门禁 + 尾块增量追加实现零跳屏 |

**Explicit No-Gos（明确不构建清单）**：
1. **NO 0118+ SQL 迁移与 `opening_memories` 镜像**：严禁新建独立偏好表，严禁在 `opening_memories` 写入或镜像任何 `explanationProfile` 规则。
2. **NO 破坏纯函数包边界**：严禁按 R1-A 在 `packages/domain` 内写 `repository.ts` 或引入 Drizzle / `SELECT ... FOR UPDATE` / `server-only`；所有 DB 读写收口至 `packages/database` 与 Application Service。
3. **NO 整包覆盖写 `ai_settings` 与 `snake_case` 字段**：严禁前端整包 PUT `ai_settings` 冲刷路由与预算配置，严禁向 `openingAiSettingsSchema.strict()` 塞入 `snake_case` 键。
4. **NO 旁路 LLM 提取、在线 LLM-as-Judge 与多轮 Reflexion**：提取与线上验证 100% 纯函数确定性；修复严格 `maxRepairAttempts = 1` 且必须走 `model-gateway.ts` 预算预留。
5. **NO 全屏撤回式 `event: revision`、流中渲染 SVG、raw HTML XSS、输入框顶部常驻工具栏与 `[!自查]` 写掌握度账本**：严守京都宣纸静谧阅读、390px 视口净高与 E0/E1 双账本 P0 隔离。

### [ACTIONABLE_PLAN]

#### 1. 契约层与并发安全持久化（`packages/contracts` + `packages/database` + App Service）

1. **新建 `packages/contracts/src/opening/explanation-profile.ts`**（全 `camelCase`、`.strict()`，支持单条启停）：
   ```ts
   import { z } from "zod";

   export const EXPLANATION_FORMS = [
     "analogy",            // 1. 生活类比/物理画面 -> > [!直觉] / > [!类比]
     "comparison_table",   // 2. 结构化对比表 -> GFM Table (末列考场区分点)
     "flow_diagram",       // 3. 步骤流程图 -> ```jingwei-flow 或单行 A → B → C
     "state_trace",        // 4. 状态演进追踪表/栈图 -> GFM 状态表 + ```text
     "tiny_example",       // 5. 极小具体数字算例 -> > [!算例]
     "symbol_translation", // 6. 直观符号翻译对照 -> 2列 GFM 表 (符号 | 大白话)
     "pitfall_card",       // 7. 考场反例与排坑卡 -> > [!避坑]
     "feynman_check",      // 8. 费曼闭卷自查微题 -> > [!自查] (严禁同轮给答案)
   ] as const;

   export const explanationFormSchema = z.enum(EXPLANATION_FORMS);
   export const emphasisLevelSchema = z.enum(["normal", "emphasized", "hard_locked"]);
   export const ruleScopeSchema = z.enum(["global", "math", "cs408"]);

   export const negativeRuleCodeSchema = z.enum([
     "no_formula_first",
     "no_rhetorical_questions",
     "no_pure_english",
     "no_wall_of_text",
     "no_skip_steps",
     "no_jargon_without_plain",
     "no_sycophancy_fluff",
   ]);

   export const conflictTagSchema = z.enum([
     "opening_lead",
     "heading_policy",
     "length_budget",
     "language_policy",
     "questioning_style",
     "form_density",
   ]);

   export const lockedFormRuleSchema = z.object({
     form: explanationFormSchema,
     scope: ruleScopeSchema,
     emphasisLevel: emphasisLevelSchema,
     enabled: z.boolean().default(true),
     hitCount: z.number().int().min(1).max(999).default(1),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export const lockedNegativeRuleSchema = z.object({
     code: negativeRuleCodeSchema,
     scope: ruleScopeSchema,
     emphasisLevel: emphasisLevelSchema,
     conflictTags: z.array(conflictTagSchema).max(4),
     enabled: z.boolean().default(true),
     hitCount: z.number().int().min(1).max(999).default(1),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export const pinnedDirectiveSchema = z.object({
     id: z.string().regex(/^[a-zA-Z0-9_-]{4,36}$/),
     scope: ruleScopeSchema,
     directive: z.string().min(2).max(120),
     emphasisLevel: emphasisLevelSchema,
     conflictTags: z.array(conflictTagSchema).max(4),
     enabled: z.boolean().default(true),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export const explanationProfileSchema = z.object({
     version: z.literal(1),
     preferredForms: z.array(lockedFormRuleSchema).max(8),
     forbiddenRules: z.array(lockedNegativeRuleSchema).max(7),
     pinnedDirectives: z.array(pinnedDirectiveSchema).max(6),
     structure: z.object({
       openingLead: z.enum(["direct_answer", "analogy_hook", "intuition_first", "example_first"]).optional(),
       allowHeadings: z.boolean().optional(),
       emphasisLevel: emphasisLevelSchema,
     }).strict().optional(),
     density: z.object({
       value: z.enum(["concise", "balanced", "deep"]),
       emphasisLevel: emphasisLevelSchema,
     }).strict().optional(),
     language: z.object({
       primary: z.enum(["zh-CN", "en", "bilingual_zh_main"]),
       keepEnglishTerms: z.boolean(),
       emphasisLevel: emphasisLevelSchema,
     }).strict().optional(),
     autoJingwei: z.boolean().default(true),
     updatedAt: z.string().datetime({ offset: true }),
   }).strict();

   export type ExplanationProfileV1 = z.infer<typeof explanationProfileSchema>;
   ```
   - 同步定义纯内存瞬态类型（**不落库**）：`TurnExplanationOverride`、`CompiledExplanationContract`（含 `activeConflictTags`, `mustRules`, `mustNotRules`, `requiredForms`, `systemContractSuffix`, `turnRecencyAnchor`, `requiresPrefixGate`, `requiresFullBufferBeforeFlush`）。
2. **无损扩展 `packages/contracts/src/opening/ai-settings.ts`**（及 `ProviderInput`）：
   - 在 `openingAiSettingsSchema.strict()` 内仅追加：`explanationProfile: explanationProfileSchema.catch(undefined).optional()`。写入端用严格 `explanationProfileSchema.parse()` 校验；读端与历史空值备份导入原生兼容且单字段异常绝不触发 `invalidStoredSettings: true`。
   - `ProviderInput` 追加可选字段 `explanationContract?: CompiledExplanationContract`。
3. **事务局部 Patch 与防并发冲刷**：
   - `packages/database/src/repositories/opening-preferences.ts`：新增 `updateWorkspaceExplanationProfile(db, workspaceId, mutator: (prev?: ExplanationProfileV1) => ExplanationProfileV1 | undefined): Promise<ExplanationProfileV1 | undefined>`，在事务内 `SELECT ai_settings ... FOR UPDATE`，仅替换 `aiSettings.explanationProfile` 并经 `openingAiSettingsSchema.parse()` 校验写回。
   - **修复并发冲刷**：既有 `PUT /api/opening/ai-settings` 服务在请求体未携带 `explanationProfile` 时，自动保留库内现有 `stored.explanationProfile`。
   - 新建应用服务 `apps/web/src/features/opening/preferences/explanation-profile-service.ts` 与窄路由 `apps/web/src/app/api/opening/preferences/explanation-profile/route.ts`（`PATCH` 仅调用 Application Service，支持单条启停、撤销、删除、清空、重讲固化）。

#### 2. 纯领域层：提取、编译与多模态安全锚定（`packages/domain/src/opening/ai-policy/`）

1. **原子规则表 `packages/domain/src/opening/ai-policy/style-registry.ts`**：
   - 从 `expression-craft.ts` 与 `provider-request.ts` 剥离不可裁剪的 `P0_INVARIANT_REDLINES`（双账本隔离、`hint` 绝不剧透最终答案且不用小标题/完整推导、反迎合绝不附和错误步骤、禁裸 HTML/XSS、禁泄露 `EXPRESSION_SYSTEM_JARGON_RE`）。
   - 将原 `ANSWER_STYLE_RULES`（1–11）与 `MODE_STYLE` 非红线部分重构为带 `id`、`conflictTag`、`p0Invariant` 的 `ATOMIC_STYLE_RULES`，保证 `allowHeadings: true` 等用户偏好永远无法误删 `hint` 防剧透红线。
   - 固化 8 大形式 Callout 协议与 **按模式门控的 2+1 组合律**：仅当 `mode === "explain"`（或复杂 `think_together`）、`category !== "fact"`、问题长度 $\ge 25$ 字且 `density !== "concise"` 时启用（1 核心锚点 + 1 具象验证 + 0–1 收尾块，单轮视觉块上限 $\le 3$）；若 `no_rhetorical_questions` 生效且未显式点名 `feynman_check`，自动禁用 `> [!自查]` 防自相矛盾。
2. **双语子句剥离提取器 `packages/domain/src/opening/ai-policy/explanation-extractor.ts`**：
   - 签名：`export function extractExplanationDelta(input: { userText: string; activeScope: "global" | "math" | "cs408"; prevProfile?: ExplanationProfileV1; recentTurnHits?: string[]; nowIso: string }): ExtractedExplanationDelta`
   - 管线：子句切分 + 8 字窗口元动词帧匹配 + **Subject-Guard**（显式排斥高数/408 学科否定句如 `不要假设分母不为零/收敛/死锁` 与学科求反例 `举一个反例证明`）→ **P0 红线预拦截**（拦截“直接给测验答案/别提示/附和我的错步”，设 `rejectedRedlineReason` 且绝不入库）→ **三级状态机**（无持久/纠偏词 $\rightarrow$ `turn_only` 零 DB 写；含持久词 `以后/每次/记住/默认/always` $\rightarrow$ 立即持久锁 `normal`/`emphasized`；含纠偏/强调词 `说过/再强调/怎么又/别再/stop` 或 7 天同规则命中 $\ge 2$ 次 $\rightarrow$ `hard_locked`；含解锁词 `取消/不用再/恢复默认` $\rightarrow$ 降级或移除；新 `hard_locked` 自动降级同 `conflictTag` 旧锁防死锁；未命中枚举但含持久词的 $\le 80$ 字指令归入 `pinnedDirectives`）。
3. **5 层优先级编译器 `packages/domain/src/opening/ai-policy/explanation-compiler.ts`**：
   - 签名：`export function compileExplanationContract(input: { mode: TutorMode; category: AnswerStyleCategory; domainScope: "global" | "math" | "cs408"; profile?: ExplanationProfileV1; turnDelta?: ExtractedExplanationDelta; explicitTurnFormOverride?: ExplanationForm; spoilerGuard?: { enabled: boolean; forbiddenTokens?: string[] }; userText: string }): CompiledExplanationContract`
   - 裁决序：`P0 红线 > P1 当轮显式要求（TurnOverride / 重讲芯片） > P2 持久化 hard_locked > P3 学科级/全局 emphasized > normal > P4 物理裁剪后的默认规则`。
   - 输出 `systemContractSuffix`（置 System 末尾）与 3–5 行极简 `turnRecencyAnchor`（`[TURN_CONTRACT]...[/TURN_CONTRACT]`），并根据是否含前置硬禁令或 `hint`/防剧透设置 `requiresPrefixGate` 与 `requiresFullBufferBeforeFlush`。
4. **升级 `packages/domain/src/opening/ai-policy/provider-request.ts`**：
   - 新增 `export function compileAnswerStyleInstruction(mode: TutorMode, target: "json_text" | "markdown", contract?: CompiledExplanationContract): string`，彻底移除原 `.replace(...)` 脆弱字符串替换。
   - 在 `openingProviderRequestBody(input, options)` 中：用 `compileAnswerStyleInstruction` 替换静态风格文本并在 `system` 末尾追加 `contract.systemContractSuffix`（覆盖 `answer`/`markdown`/`json`）；仅在构造瞬态请求体 `currentTurnContent` 时前置 `turnRecencyAnchor`（字符串直接前置；多模态数组仅前置到首个 `{ type: "text", text }` 元素），保证计费预留与实际传输 100% 同步，DB 与 `history` 0 污染。

#### 3. `<5ms` AST 合规验证器与网关统一闭环（`packages/domain` + `packages/ai` + `apps/worker`）

1. **新建 `packages/domain/src/opening/ai-policy/compliance-verifier.ts`**：
   - 签名：`export function parseExplanationAst(markdown: string): ParsedExplanationAst`、`export function verifyExplanationCompliance(markdown: string, context: { mode: TutorMode; category: AnswerStyleCategory; contract?: CompiledExplanationContract }): ComplianceVerdict`。
   - 先做 AST 切分剥离 `codeFences`、`inlineCodes`、`displayMaths`、`inlineMaths`、`gfmTables`、`callouts`、`headings`、`citationIds` 得纯净 `plainProse`，根治行内代码（如 `` `vector<int>` ``）触发 `HTML_TAG` 误报。
   - 确定性检测 12 维规则（含 `no_formula_first` 放行 `$x$`/`$f(x)$`、`language` 放行 408 专有缩写白名单 `CPU/TCP/UDP/LRU/FIFO/TLB/BST/AVL/DFS/BFS/O(n)`、`no_rhetorical_questions` 排除引号题干与 `[!自查]`、必选形式检测、Callout 上限 $\le 3$、`[!自查]` 禁同轮附答案、P0 防剧透/反迎合/禁裸 HTML/LaTeX 闭合）。
   - **对齐升级 `packages/ai/src/opening/answer-style-eval.ts`**：保持原有导出签名向后兼容，内部复用 `parseExplanationAst` 与核心检测器：首块为 $\le 4$ 行的 `> [!直觉]`/`> [!类比]` 不再误判 `padded_opening`；`contract` 启用 `deep` 或 `2+1` 时字符预算放宽 `+50%`（上限 `1600` 字），不传 `contract` 时保持原预算。
2. **新建网关统一门禁 `apps/worker/src/runtime/compliant-explanation-gate.ts`**（所有 LLM 调用 100% 经 `apps/worker/src/runtime/model-gateway.ts`）：
   - **非流式** `executeWithComplianceGate(gateway, req)`：一次生成 $\rightarrow$ `verifyExplanationCompliance` $\rightarrow$ 仅当 `mustRepair`（P0 违规、`hard_locked`/P1 违规或 `adherenceScore < 99`）且工作区剩余 `dailyCapCents` 足够覆盖修复预留成本时，经 `model-gateway.ts` 触发 **最多 1 次**外科修复（`temperature = 0.1`、`timeoutMs = 3200`、仅传 `rawDraft + violations[].repairHint + preservedCitations + protectedMathFingerprints`）$\rightarrow$ 跑 `verifyRepairInvariants`（`[n]` 引用零丢失、LaTeX 闭合、防剧透 0 破防、分数严格提升）通过后采纳；预算不足时跳过软修复记 `repair_skipped_budget`，唯独 `spoilerGuard` 破防无条件熔断返回本地确定性不剧透引导模板。
   - **分级零跳屏流式** `streamWithComplianceGate(gateway, req)`：① `mode === "hint"` 或 `spoilerGuard.enabled`：全缓冲过检后分段吐出（0% 尾句泄密）；② `requiresPrefixGate`：仅微缓冲前 `200` 有效字符（或首 `\n\n`，上限 `1.0s`），首段违规在吐出首字节前中止并切入 1-Shot 修复流；③ 流尾发现缺失必选附加块（如漏了对比表/`> [!算例]`）且预算充足：仅生成缺失的单个块以正常 SSE delta 追加在末尾（`append_patch`），**绝不撤回或替换已读正文**。
3. **四入口统一编排器**：
   - 在共享服务层提供 `resolveTurnExplanationSession({ workspaceId, domainScope, mode, category, userText, explicitFormOverride, isEphemeral })`，全量接入 `tutor-turn.ts`、`super-agent-executor.ts`（含 `agent-step.ts`）、`math1-tutor-service.ts`（强制开 `spoilerGuard`）与 `ephemeral-service.ts`。
   - `ephemeral-service.ts` 完整读取全局/学科锁；当用户显式发出跨会话持久指令（如「记住以后都…」）或主动点击「设为长期习惯」时写入 `ai_settings.explanationProfile`（带 `[撤销]` 回执），仅对话消息本身保持免落库。

#### 4. `LearningProse` 纯 Markdown 卡片、Settled Jingwei 与轻量控制面（`apps/web`）

1. **升级 `apps/web/src/features/opening/assistant/learning-prose.tsx`**：
   - 新增 `isStreaming?: boolean`（默认 `false`），严禁开启 `rehype-raw`。
   - 在 `components.blockquote` 中实现纯函数 `parseCalloutBlockquote(children)`：跳过空白文本节点，定位首个 `<p>` 首段，匹配 `/^\[!(直觉|类比|避坑|算例|图解|自查|直译|INTUITION|ANALOGY|PITFALL|CAUTION|EXAMPLE|DIAGRAM|CHECK|TRANSLATION)\](?:[ \t]+([^\n]*))?(?:\n|$)/i`；流式未闭合或嵌套 `depth > 1` 保持原生 `blockquote`；闭合后不可变剥离标签头，完整保留内部 KaTeX、代码与加粗。原生 `blockquote` 与 Callout 共享 `my-3 py-2.5 pl-3.5 pr-3 border-l-[3px] leading-relaxed` 盒模型与 `tailwind.css` 语义变量 + `14px` `lucide-react` 图标，实现 Zero-CLS 与亮暗双模对齐。
   - **Settled-only Jingwei 升级**：闭合的 ` ```jingwei-flow ` / ` ```jingwei-bars ` 块经 Zod 校验（`2..8` 节点、单节点 $\le 18$ 字）渲染 `packages/jingwei` SVG，失败静默降级为纯文本；单行 `3..7` 步 `A → B → C` 启发式升级**仅在 `!isStreaming && autoJingwei && 段落内 0 个 KaTeX/Code 节点`** 时触发，并附轻量 `[切回文本]` 开关。
2. **零新页面、零顶部工具栏的透明控制面**：
   - `explanation-receipt-capsule.tsx`：仅挂载最新 AI 回复左下角，显示生效习惯摘要（新锁定时高亮 `已记住：... [撤销]`），点击 Popover 支持单条启停/删除/清空（调 `PATCH /api/opening/preferences/explanation-profile`）。
   - `reexplain-chips.tsx`：紧贴最新回复底部提供 5 枚微芯片（`换类比讲` / `画表对比` / `带数字算一遍` / `更简洁` / `展开细讲`），仅带 `explicitTurnFormOverride` 重讲，结果底部附一键 `设为长期习惯`；既有 AI 设置面板复用同一 `explanationProfile` 接口展示 8 大形式与规则列表。
   - 重讲芯片与 `[!自查]` 严格只走对话辅助通道，0 调用 `E2/E3` 掌握度/FSRS 写接口。

#### 5. 单测、120 例评测基准与视觉门禁（本次提交同步落地）

1. **提取与持久化单测**：`packages/domain/src/opening/ai-policy/__tests__/explanation-extractor.test.ts`（200 条语料：混合偏好的提取、纠偏升级/解锁、50 条高数/408 纯学科否定句、P0 越狱拦截）；`tests/integration/explanation-profile-settings.test.ts`（历史空值/脏字段 `.catch(undefined)` 兼容与 `ai-settings` 并发保存不丢键）。
2. **120 例端到端回归评测**：`packages/ai/src/opening/__tests__/explanation-compliance.bench.test.ts`（高数 60 + 408 60，覆盖 S1 单维硬锁、S2 2+1 组合骨架、S3 冲突裁剪、S4 5–12 轮近因锚定与临时覆写、S5 `hint` 防剧透攻击与 408 缩写防误报）。
3. **前端与视觉门禁**：`LearningProse` Callout / Jingwei 降级单测 + `craft-lint` + Playwright 390px/1280px 亮暗双模 `t3-gate:visual_gate` + F5 刷新偏好锁守恒验证。

### [COUNTEREXAMPLES & KILL]

1. **反例 1：多模态请求（图片/音频）注入近因锚定崩溃或计费逃逸**
   - *防御与 Kill*：锚定内置于 `openingProviderRequestBody`，识别数组形态并仅前置到首项 `{ type: "text" }`；单测快照断言多模态数组结构完整且 `history` 序列化中 `[TURN_CONTRACT]` 出现次数 $= 0$。
2. **反例 2：`allowHeadings: true` 或 `no_skip_steps` 击穿 `mode === "hint"` 闭卷防剧透红线**
   - *防御与 Kill*：`hint` 的防剧透、禁完整推导、禁小标题标记为 `p0Invariant: true` 不可裁剪，且 `hint` 流式强制全缓冲校验；S5 对抗集 `Spoiler Leak > 0` 立即阻断合并。
3. **反例 3：配额临界点触发 1-Shot 修复导致 `dailyCapCents` 透支**
   - *防御与 Kill*：修复必须经 `model-gateway.ts` 预算预留；余量不足时跳过软修复仅记埋点，`spoilerGuard` 破防则直接回退本地确定性引导模板（0 模型调用）。
4. **反例 4：408 缩写/行内代码/极限公式引发验证器误报或 SVG 误渲染**
   - *防御与 Kill*：AST 剥离代码与公式并放行 408 术语白名单；启发式 Jingwei 严格要求 `!isStreaming` 且段落内 0 个 KaTeX/Code 节点。金标准集上单条规则 `FP >= 1.0%` 自动降级为仅观测。
5. **硬性合入与线上熔断红线（Kill Criteria）**：
   - 200 例提取基准纯学科误提取率 **$> 0.5\%$** 或 P0 红线拦截率 **$< 100\%$** $\rightarrow$ 阻断合入；
   - 120 例评测集 `Strict Adherence < 99.0%`、`Hard-Locked Violation > 0%`、`Expression Score < 95.0` 或 `Spoiler Leak > 0%` $\rightarrow$ 阻断合入；
   - 线上 1-Shot 修复触发率 **$> 8.0\%$** 或 P95 附加延迟 **$> 1.5\text{s}$** $\rightarrow$ 自动熔断软偏好修复（仅保留 `P0` 防剧透与 `hard_locked` 前置门禁）。

### [DISPUTES]

1. **已裁决 1：存储选型（`ai_settings.explanationProfile` vs `opening_memories`）**
   - 采用 `workspace_preferences.ai_settings.explanationProfile` 为唯一真相源，严禁双写 `opening_memories`，兼顾零 DDL 与全入口 100% 确定性热路径注入。
2. **已裁决 2：流式违规修复（`event: revision` 全屏替换 vs 首段微缓冲 + `append_patch`）**
   - 彻底砍掉全文替换型 `event: revision`；采用「`hint` 全缓冲 + 前置硬禁令 200 字首字节前重试 + 尾缺附加块 `append_patch` 增量追加」，杜绝 390px 视口阅读跳变与尾句泄密。
3. **已裁决 3：临时对话（`ephemeral-service.ts`）是否允许持久化习惯锁**
   - 读取全部生效锁；当用户显式发出跨会话持久指令或点击「设为长期习惯」时写入 `ai_settings.explanationProfile`（带 `[撤销]` 回执），同时保持临时对话消息本身免落库，兑现「全入口永久锁死」硬边界。
4. **已裁决 4：Callout 骨架 vs 固定 `###` 小标题**
   - 统一采用中文语义 GFM Callout（`LearningProse` 兼容中英文别名）+ GFM 表承载 2+1 槽位，避免与 `provider-request.ts` 禁空洞标题及 `hint` 禁标题规则正面冲突。

### 交叉互审修订要点
- **引入读路径容错与并发防冲刷**：吸收模型 B 的 `explanationProfileSchema.catch(undefined).optional()`（隔离脏数据防清零模型路由与配额）及 `PUT /api/opening/ai-settings` 缺省保留 `explanationProfile` 策略，并收口事务 `FOR UPDATE` 局部 patch 至 `packages/database`。
- **砍掉全屏 `event: revision` 并统一网关预算保护**：摒弃模型 A 的流尾全文替换方案，改为模型 B 的「`hint` 全缓冲 + 前置禁令 `200` 字首字节前重试 + 尾缺块 `append_patch` 增量追加」，并将 `compliant-explanation-gate.ts` 明确落在 `apps/worker/src/runtime/` 内直连 `model-gateway.ts` 执行 `dailyCapCents` 预算预留与防剧透本地模板兜底。
- **修正临时对话写回边界**：采纳模型 B 裁决，允许 `ephemeral-service.ts` 在用户显式发出持久指令或点击「设为长期习惯」时回写 `explanationProfile`（消息仍不落库），修补模型 A 导致跨入口锁死失效的盲区。
- **补齐 `LearningProse` 与 `answer-style-eval.ts` 边界细节**：吸收模型 B 的 `depth > 1` 嵌套引用保护、启发式 Jingwei 强制「0 KaTeX/Code 节点」防极限公式误渲染、`scoreAnswerStyle` 对 `> [!直觉]` 首块免误判及 `+50%` 预算放宽，同时保留模型 A 的行内代码防 `HTML_TAG` 误报、短问句防八股文降级与 `structure` 契约字段。
- **统一 Schema 与状态机口径**：为偏好规则统一补充 `enabled: boolean` 支持 Popover 单条启停，并消除两稿在 `no_rhetorical_questions` 与 `[!自查]` 联动冲突上的盲区。



</details>
