# AIstudy（study-assistant）双模型同题全仓深析与交叉终裁报告

> **分析基准**：主干 `study-assistant-opening/feat/opening-release` @ `adac01ea4`（2026-12-06，PR `#572` + `#584`）  
> **方法论（永久铁律落地）**：**R1 双盲同题并发**（`Gemini 4 Carbon High` 21,810 字 × `Gemini 4 Neon High` 15,321 字，投喂同一份 10 项源码与架构实证包）→ **R2 双向交叉互审去水纠偏**（Carbon 批改 Neon 16,328 字 × Neon 批改 Carbon 10,176 字）→ **R3 实盘代码复核终裁**。  
> **原始过程件**：[r1-carbon.md](./r1-carbon.md) · [r1-neon.md](./r1-neon.md) · [r2-carbon-cross.md](./r2-carbon-cross.md) · [r2-neon-cross.md](./r2-neon-cross.md)

---

## 一句话穿透判词

AIstudy 当前是一座**在零外部生产流量真空中、用 34.6 万行源码 + 40.1 万行测试 + 117 个 SQL 迁移雕琢而成的“确定性教育风控大教堂”**。其底层**防剧透、手写盲转录、符号/字节码确定性验算、反迎合与双账本隔离**五件套在 2026 年具备真实稀缺壁垒；但项目正被**“150+ PR 只合不发、1.16:1 代理单测重力场、三线本地 UI 分叉逃避症、以及 9 类人群全接的壳层膨胀”**推向工程与商业双重窒息。

---

## 1. 全仓硬事实快照（`adac01ea4`）

| 维度 | 实测基线 | 关键异常信号 |
| :--- | :--- | :--- |
| **代码体量** | 4,021 个 TS/TSX（源码 2,171 文件 ~345,929 行 / 测试 1,850 文件 ~401,227 行） | **测试/源码行数比 1.16:1**，集成 CI 被迫扩至 8 shards（`#538`），但 `STATUS.md` 端到端全标“待用户浏览器验收” |
| **前端表面积** | 38 个页面路由 · 234 个 API Handler · 46 个 `opening` 特性目录 | `teaching` 214 / `planning` 130 / `assistant` 126 / `learning` 89；4 个对话入口 × 7 个课内页 + 5 套平行复习 API |
| **生产与主干落差** | 线上停在 `7ff0ee5a`（迁移 `0107`）；主干达 `adac01ea4`（PR `#584`，迁移 `0117`） | **积压 10 个未上生产迁移 + 150+ 已合入 PR**；`STATUS.md` 停在 11-25（`0113`），`ARCHITECTURE.md` 停在 11-28 |
| **文档与真源分裂** | 全仓 535 篇 `docs/` | `PRD.md` §2 写含中学生 9 类全接，而 PR `#558` / `D17` 已上线 18+ 成人门禁且库无监护人字段 |
| **本地分支分裂** | 主干之外并存 3 个未合入脏树（今日已无损快照推至 GitHub） | Vellum（50 文件）与 Continuum（15 文件）冲突改写 `/opening/studio` 与 `tailwind.css`；`E:/Project/study-assistant` 滞后 282 提交 |

---

## 2. 真假护城河三层定性（R2 交叉终裁）

### A 层：必须死守的 5 项核心真资产（1 个用户即刻生效）
1. **理工确定性验算与反迎合门禁**：`packages/domain/src/symbolic-equivalence/*`（Sturm 实根隔离、根式化简、原函数残差、子空间秩、408 受限 C 字节码解释器）+ `packages/ai/src/opening/{anti-sycophancy-gate.ts,w3-*.ts}`（无视 `event.type === "pressure"` 嘴硬施压 + 异家族盲解投票）。
2. **二阶段手写盲转录与多模态批改桥**：`packages/ai/src/opening/multimodal-grading-bridge.ts`（`#543`）+ `apps/worker/src/jobs/{recognize-photo-question.ts,grade-observation.ts}`，第一阶段物理禁传标准答案与量规，根治 VLM 看答案把错步脑补成对步。
3. **端到端防剧透与不可变保密复测题库**：`packages/domain/src/pedagogical-retrieval/*`（`public | hint_gated | sealed`）+ `0109_opening_course_reserved_questions.sql` + `0114` 不可变触发器，支撑带解析真题 PDF 遮罩与 48h–7d 未曝光同族变式抽题。
4. **诚实双账本零污染铁律与防雪崩复习**：`packages/domain/src/srs/*`（标准 `ts-fsrs` + 冷暂存箱零初始负债 + 30% 日上限 + 休眠诚实减记）+ `epistemic/gauss-hermite.ts:183-201` 的 `noEvidence` 短路（`E0/E1` 受助绝不拉长权威稳定性 $S$）。
5. **异家族盲解协议与工作区预算/合规底座**：`apps/worker/src/runtime/{model-gateway.ts,privacy-guard.ts}`（`teaching.solve` 硬校验 `independentTeachingSolver`，常规任务保留 `resolveFallback`/`resolveAlternates` 容灾）+ `budgeted-call.ts` / `effective-cap.ts` + `0115` 区域隐私策略 + GB 45438-2025 双标识（`#558`）+ `0117` `agent_runs` 异步幂等底座。

### B 层：纸面复杂度（零真实数据空转或生产悬空，立刻冻结）
- **`tutor-graph` 生产假接线（双模型共同检出的最大穿帮）**：`packages/ai/src/tutor-graph/runtime-bridge.ts:30-77` 每次调用都在内存新建 `createMinEntropyBudget(...)` 用完即弃（1.5-bit 预算与 72h 冷却从未跨轮持久化），并把整段作答压缩成单节点 `"作答"` 后仅拼接 1 句静态中文提示后缀。
- **`epistemic` 高阶数学簇结构性空转**：`0109` 私密题库带 `UNIQUE(workspace_id, owner_user_id)`，单工作区用户 `humanCount` 永远停在 `0` 或 `1`，永远达不到 `calibration.ts:251` 的 50 人 Tier 2 门槛；`fsrs-bistable-shadow.ts` 20 个超参写死 `calibrated: false, writebackAllowed: false`；`bellman-scheduler.ts` 用精确位掩码 DP 优化未校准噪声；`prerequisite-dag-evidence.ts` 缺外部充分分层一律回退 `unadjusted`。
- **其他空转引擎**：`stage0-simulator`（768 幕）、`cartridge-compiler`（GEPA）、`diagnostic-placement`（KST）、`exam-forecast`（Split CQR）、`0113` 金融级双时间轴（上游接未校准 `LR=8` 易写假阳性错因，暂降级为扁平 `active/resolved` 错因表）、`0116` 挫败峰值微探针升级台。

### C 层：商品化包袱（已被 2026 巨头免费吞噬，立刻止血）
- 2026 年底 **Gemini Notebook（原 NotebookLM，免费 / `$4.99` AI Plus）**、**ChatGPT Study Mode（免费）**、**Claude Learning**、**RemNote（`$8–$18/月`）** 已将“传资料问答 + 通用苏格拉底对话 + 笔记双链”打成免费/低价基础设施。
- AIstudy 必须立刻剥离的包袱：`connectors/`（钉钉/IMAP/飞书）、`super-agent-router.ts` 硬编码正则切句路由、自研块编辑器高级属性库与 `/opening/map` 自由画布、6 个滞留 `spikes/*` workspace、`packages/senseweave`（75 文件仅 1 个 `src_ts`）、以及 `ADR-v3` Open-Core 社区版抽取管线。

---

## 3. R2 双向交叉互审：关键纠偏与 5 大 `[DISPUTE]` 终裁

### 相互抓出的 4 处致命盲点（交叉验证含金量）
1. **Neon 揪出 Carbon 的生产必炸 SQL 错误**：Carbon R1 将 `0116` 排进 Batch A（早于 `0113`）；Neon 实盘核查指出 `0116` 的 `FOREIGN KEY (workspace_id, learner_user_id) REFERENCES workspaces(id, owner_user_id)` **硬依赖 `0113` 新建的 `v3_workspaces_id_owner_key` 唯一约束**，跳号必炸。
2. **Carbon 揪出 Neon 对 `model-gateway.ts` 与 `0117` 的两处误读**：`model-gateway.ts:82-113` 对所有常规任务均实现了 `resolveFallback` + `resolveAlternates` 级联容灾，仅对 `teaching.solve` 硬返 `null` 防同家族自编自解；`0117` `agent_runs` 唯一索引是支撑 `/opening/agent` 大 PDF 解析中异步续跑的底座，应替换的仅是 `super-agent-router.ts` 的正则切句器。
3. **Carbon 用 `D7` 契约一刀终结“高数+408 vs 雅思”摇摆**：`D7` 要求仅确定性判分可入 `E2/E3` 独立掌握账本，且 `fire-credit` 禁非 STEM 传播，雅思写作/口语天然无法跑通核心掌握闭环。
4. **Neon 刺穿 Carbon 的“学术洁癖”与“旧镜像回滚执念”**：前 3 分钟连套 5 道防作弊枷锁必杀晚 10 点考生首日激活；在零外部付费用户阶段为 `7ff0ee5a` 另造 3 分钟旧镜像回滚体系属典型过度防御，应改用**逻辑快照 + Forward-Only**。

### 5 大核心分歧 `[DISPUTE]` 终裁表

| 议题 | R2 终局拍板 | 核心实盘依据 |
| :--- | :--- | :--- |
| **`D-01` `0113` / `tutor-graph` / `epistemic` 分层** | **仅“受助零权短路”留 A 层；其余全归 B 层冻结或降维** | `runtime-bridge.ts` 预算未持久化且压缩单步；私课 `humanCount≤1` 令 `calibration` 永久空转；废除 72h 硬锁改用持久化 3 级提示计数 |
| **`D-02` 本地三套 UI 分叉去留** | **100% 归档冻结旁路分支，主干 `v3` 为唯一基座；P0 禁合换肤代码** | Vellum/Continuum 冲突改写 `/opening/studio` 与 `tailwind.css`；在 30 名真活用户反馈前严禁任何 UI 重写 |
| **`D-03` `0108`–`0117` 上线方式** | **严格按连续编号三批 Forward-Only 上线：`0108–0112` → `0113–0114` → `0115–0117`（低峰排空 `opening_jobs` + 逻辑备份 4 表），严禁临改已合入 SQL** | `0116` 外键硬依赖 `0113` 不可跳号；`0115` 含跨表 `DELETE` 须先预检 `opening_privacy_exclusions` 命中数并备份；零外部付费用户不为老镜像造跨迁移回滚基建 |
| **`D-04` Open-Core（`ADR-v3`）去留** | **战略彻底反转：闭源垂直 SaaS + 永久免费数据导出；立刻从 CI 摘除 AST 社区版门禁** | 2C 考生零自托管意愿；保留 `/api/exports/{anki,markdown}` 即可兑现不绑架承诺，立刻停缴跨包扫描研发税 |
| **`D-05` 目标人群收缩** | **彻底废止“9 类同等对待”与中学生口径，唯一死锁“考研数学 + 计算机 408”** | 全仓确定性武器 100% 为理工闭卷推导而生；雅思移出首屏降级隐藏，并立即修正 `PRD.md` 与 `D17` 的 18+ 合规冲突 |

---

## 4. Top 8 立刻减法清单 & 5 条反共识铁律

### Top 8 减法清单（立减 >35% 活跃维护面积）
1. **物理清理本地 3 个分叉工作树**（今日已完成无损远端分支快照备份，确认后可安全清理本地目录，彻底消除 292 文件冲突黑洞）。
2. **前端可见页面从 38 页砍至 `≤ 8` 页**：仅保留 `/try`、`/login`、`/opening/today`、`/opening/agent`、`/opening/courses/[id]/study`、`/opening/review`、`/opening/library/[id]`、`/opening/settings`；其余 30 页（`map`、`assistant`、`suggestions`、`matrix`、`span`、`escalations`、`teachback` 等）301 重定向或折叠为流内卡片。
3. **冻结 `epistemic` 高阶簇与 4 个空转子包 6 个月**：停止 `fsrs-bistable-shadow`、`calibration`、`bellman-scheduler`、`prerequisite-dag-*`、`stage0-simulator`、`gepa-optimizer`、`diagnostic-placement`、`exam-forecast` 一切新增 PR 与单测扩写。
4. **拆解 `tutor-graph` 假接线与 `0116` 弹窗摩擦**：废除 72h 冷却锁死与 `WeakMap` 沙箱，改为持久化轻量 3 级提示阶梯；默认静默 `0116` 挫败峰值自我归因弹窗。
5. **下线企业连接器**：从 Worker 注册表摘除 `dingtalk-*`、`imap-*`、`feishu-reminder.ts` 及对应同步任务。
6. **摘除 Open-Core CI 强制门禁**：停止社区版抽取管线维护，代码暂封存不耗工时强删。
7. **清理构建与文档噪音**：将 6 个 `spikes/*` 移出根 `workspaces`，清理 `packages/senseweave` 黑盒，将 535 篇 docs 中 95% 迁入 `archive/`（全仓只留产品真源、生产架构、上线 Runbook 3 份活文档）。
8. **收敛编辑器与替换正则路由**：`editor` 退化为纯净 Markdown + LaTeX 轻笔记；隐藏雅思首屏；用结构化 Tool Calling 替换 `super-agent-router.ts` 正则切句。

### 终版 5 条反共识铁律
1. **40 万行单测当前是项目最大阻力而非护城河**：测试/源码 `1.16:1` 撑爆 8-shard CI 却 0 真人线上验收；立下硬门禁——主干滞后线上 >72h 或积压 >15 PR 自动触发新特性熔断。
2. **账本铁面无私，首屏绝不当监考老师**：前 3 分钟必须先给“精准秒懂 + 空心环（受助通关）即时正反馈”，把严肃的 `E2/E3` 无提示变式盲测后置到 48 小时后，破除“五道道德枷锁”劝退。
3. **单用户私课下 `epistemic` 全家桶跑不赢“标准 `ts-fsrs` + 受助零权硬门槛”**：积累满 3,000 条真实人类跨日复测前，严禁开启任何高阶认知模型 `writebackAllowed`。
4. **宁卖考季通行证，绝不靠“模型降智”省算力**：理工科判错一题即丧失信任；用**官方预置考纲/历年真题旗舰卡带 + 确定性验算前置拦截 + 考季包（¥128–¥198/90 天）+ 手写算力包 / BYOK**守住 ≥65% 毛利，保留 `budgeted-call` 硬配额但严禁判分静默降智。
5. **放弃“9 类全接”死锁“考研高数 + 408”，存活率高一个数量级**：在单楔子跑通 30% 第 14 天留存与 ≥15 笔陌生人真实付款前，多接任何泛人群都是自杀。

---

## 5. 90 天唯一 P0 / P1 / P2 行动路线图

| 阶段 | 周期 | 唯一核心动作（禁夹带私货） | 非单测真实验收硬指标 |
| :--- | :--- | :--- | :--- |
| **P0：拆弹上线 & 表面积止血** | **Week 1–2**<br>（Day 1–14） | 全仓 Feature Freeze；脱敏快照在 Staging 跑 `#559` 预检并核查 `0115` 命中行数与 `btree_gist` 权限；严格按连续编号三批 Forward-Only 上线 `0108–0112` → `0113–0114` → 低峰排空 `opening_jobs` + 备份 4 表后上 `0115–0117`；可见页压至 `≤ 8`；拆掉 `runtime-bridge.ts` 假接线与 72h 锁、摘除企业连接器与 Open-Core 强制 CI 门禁；修正 `PRD.md` 18+ 合规口径。**严守零新增 `0118+` 迁移。** | ① 生产库稳跑 `0117` 追平主干，此后周发 ≥2 次、单次迁移 ≤2、滞后 ≤3 天；<br>② 真实账号连跑 10 次“PDF 解析 → 手写盲转录 → 确定性验算 → 复习入池”失败率 `< 2%`、P95 `< 15s`；<br>③ `/try` 首题真实交互验算中位耗时 `≤ 90s`，线上 P0 事故 = 0。 |
| **P1：单刀口真样本实战** | **Week 3–7**<br>（Day 15–49） | 只打**考研高数 + 计算机 408**；招募 50–100 名非亲友真实考生连续使用 3 周；首日降摩擦给“精准纠错 + 空心环”爽感，48h–7d 推无提示同族变式点亮实心掌握章；用结构化 Tool Calling 替换 `super-agent-router.ts` 正则；用前 1,000 次真实作答完成 ≥100 道核心题族 D7 人工金标盲审校准。 | ① 入驻 `≥ 50` 名外部真实考研种子用户，首日激活率 `≥ 45%`；<br>② 手机拍草稿盲转录一次可用率（`≤ 2` 处低置信点选即判分）`≥ 80%`；<br>③ 错解误判为独立全对（`E2/E3`）致命误判率 `< 3%`；<br>④ 第 14 天真实留存 `≥ 30%`，`E1` 转 48h–7d `E3` 无提示独立复测转化率 `≥ 25%`。 |
| **P2：毛利护栏 & 真实收款** | **Week 8–13**<br>（Day 50–90） | 上线官方预置高数/408 历年真题与公开考纲卡带（零重复解析成本）+ 公开白名单页级文本指纹缓存；把常规代数/408 判分彻底切入确定性零 Token 路径；打破 Beta 不测付费惯性，上线**90 天考季冲刺通行证（¥128–¥198）+ 手写精批算力包 + BYOK 极客档**；满 3,000 条跨日真样本后在 `shadow-v2` 跑一次离线 Brier 终审决定 B 层模型“留一砍五”。 | ① 高频活跃考生（日均 `≥ 40` 分钟）单账号月均 AI 硬成本 P95 `≤ ¥12/月`，毛利率 `≥ 65%`；<br>② 在活跃种子用户中跑通 **`≥ 15` 笔陌生真实用户付款**（或完成 `≥ 2` 次 `E3` 复测人群转化率 `≥ 8%`）。未达标前严禁解冻任何 B 层高阶算法。 |
