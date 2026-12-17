# AIstudy 工作区全面升级与「项目能力 × 现金变现」高产出推进总方案

> **这是啥 + 解决啥实际问题**：这是一份由 **Gemini Prism v6.0（多探针联网深研）** 与 **GPT-6.3 Astra（全仓代码与工作树逐行深审）** 跨家族联合产出的工作区整理与商业冲锋作战图，用来把当前「74.7 万行代码+测试、38 个散乱工作树、0 外部用户、0 收入」的工程存量，在 **零新增数据库迁移、零元建造** 的前提下，最短路径转化为**真实学生提分能力与真金白银现金流**。

---

## 一、 工作区、38 个 Worktree 与 216 篇文档整理结果与分阶回收台账

### 1.1 本轮已执行完成的文档去重与单真源升级
- **物理归档 9 份误导 Agent 的冲突旧文档**（均经 `git grep` 确认零脚本/零单测引用后通过 `git mv` 迁入 `docs/archive/2026-12/`）：
  - 废止的开源抽取契约：`docs/decisions/ADR-v3-open-core-and-engine-boundaries.md`
  - 仍将雅思列为双旗舰的第二套重复决策表：`docs/decisions/DECISIONS.md`
  - 停留在 `0107` 与 Opus 积压口径的旧三件套：`docs/roadmap/{OVERVIEW,ARCHITECTURE_PLAN,ALGORITHM_PLAN}.md`
  - 2026 年 9 月早期设计草稿：`docs/design/{2026-09-20-opening-frontend-review-plan,DAILY-USE-UX-RESEARCH,SAMPLE-BOARD,UIUX-RESEARCH-EVIDENCE}.md`
- **保留 CI 契约固定路径（防误删爆红）**：`docs/brainstorm/2026-11-18-knowledge-assets-examples.json`（被 3 个 `asset-graph` 单测直接导入）以及 `docs/superpowers/plans/opening-release/**`（被 `scripts/validate-opening-plan.mjs` 读取）原地保留并在 [docs/README.md](../README.md) 显式标注“仅作回归兼容，禁作现行方向”。
- **重写 [docs/README.md](../README.md) 与 [docs/STATUS.md](../STATUS.md)**：对齐 `#603` 主干水位、4 处首单代码断点与 6 项外部真值漏斗指标。

### 1.2 全部 38 个 Git Worktree 与 22 个领先分支无损治理清单
经 `git patch-id --stable` 与最近 35 个主干 Squash 提交逐一比对，38 个工作树切分为四级安全账本（**注：`.t3/worktrees/study-assistant/t3-*` 与 T3 侧边栏线程一一绑定，请在 T3 界面归档对应历史线程或核对 `.local` 试用库后再清理，严禁在落后 301 提交的 `E:/Project/study-assistant` 主目录强行 `git reset`**）：

| 分级 | 数量 | 涵盖分支 / 目录 | 处置规程 |
| :--- | ---: | :--- | :--- |
| **A. 已合入且无本地数据（立即可回收）** | **6** | `t3/problem-driven-mini-lessons`、`t3/personalized-six-hour-exam-prep`、`t3/daily-micro-craft-gallery-update`、`t3/b2739870`、`t3/conversational-math-finals-review`、`t3/d4af894d` | `+0` 落后主干且 `git status` 干净、无 `.local` SQLite 目录；在 T3 归档对应旧线程即可安全释放 |
| **B. 补丁等价已合入（核对 `.local` 后回收）** | **7** | `t3/improve-explanation-clarity-and-flow`（等价 `#601`）、`t3/calculus-exam-prep-software-gaps`（等价 `#597`）、`t3/enforce-learner-explanation-preferences`（等价 `#599`）、`t3/improve-generated-text-quality`（等价 `#596`）及 3 个含 `.local` 忽略目录的 detached 树（`t3-1b691f8e`、`t3-5eca16fc`、`t3-wechat-partner-4cuts`） | 代码均已 Squash 进主干；确认 `.local/` 下无需要保留的本地试做 SQLite 记录后即可回收 |
| **C. 含未合入增量特性（择优摘取，禁盲删）** | **5** | ① `t3/ten-project-innovation-ideas`（**高价值**：手机拍题二维码黑盒交接 + 弱项雷达“高置信错觉”高亮）；② `feat/v2-default-and-10x-pulse`；③ `feat/integrate-2026-12-12-night-waves`；④ `feat/v23-week1-core-closures`；⑤ `t3/align-project-goals-and-needs` | 其中①的「电脑看题 + 手机扫码秒传手写草稿」在首批种子测试中极有实战价值，待 PR3 阶段按需 Cherry-pick |
| **D. 含未提交修改 WIP（100% 原地保护）** | **21** | 含当前工作树 `t3/thetawave-competitor-analysis`、主盘 `E:/Project/study-assistant`（`-301` 脏树）及其余 19 个探索树 | 严格保护现场，待首批外部用户反馈明确优先级后再定向提取或封存快照 |

---

## 二、 2026.12 — 2027.06 商业变现新情报与「三波段现金流接力」设计

### 2.1 关键外部新情报（2026-12 联网核实）
1. **收银通道重大避坑（禁碰 LemonSqueezy）**：LemonSqueezy 已于 `2026-11-16` 停止新店注册，并定于 **`2027-03-31` 彻底关停全部支付与订阅处理**（迁移后的 Stripe Managed Payments 仅支持 37 地且不提供原生 License Key 卡密交付）。
2. **竞品付费口碑死穴（AIstudy 的天然信任切口）**：Gauth（`$9.99–$19.99/月`，Trustpilot 仅 `2.1/5`）、StudyFetch（`$10–$20/月`）、Asksia 与 ThetaWave 在 Reddit/应用商店最大的差评集中在两点：**① 暗藏自动续费与退订迷宫；② 复杂微积分推导/C 指针逻辑幻觉且死不认错**。因此，AIstudy 主打**「买断制考季冲刺卡（绝不自动扣费）+ 确定性符号/字节码验算（3 天内判错凭图退全款）」**，能直接把竞品最大差评转化为首单信任背书。
3. **独立开发者最快合规收钱双轨（0 营业执照 / 0 数据库迁移）**：
   - **国内极速线（1 小时内可上线收微信/支付宝）**：采用 **面包多（`mbd.pub`）自动发卡模式**（个人身份证实名即开，无需营业执照，提现至个人银行卡/支付宝，平台费率约 `2%–6%`）。由本地脚本离线用 **Ed25519 私钥**批量签发 200 张加密冲刺卡密（如 `AISTUDY-W1-<payload>.<sig>`）填入面包多后台，学生付款当秒自动拿到卡密，回 AIstudy 输入即可激活开户与限期额度。
   - **海外高客单线（美元 `$14.9–$29` 期末冲刺卡）**：
     - 若无海外公司/港区银行卡：走 **Paddle Billing MoR**（官方支持中国大陆个人 Sumsub 1–3 工作日 KYC，统一 `5% + $0.50` 含国际卡，支持人民币/Payoneer 提现）。
     - 若有香港/海外收款账户：走 **Polar.sh Starter MoR**（`0` 月费，`5% + $0.50`；注意 `@polar-sh/sdk@1.6` 需 `Node>=24` 与本仓 `@types/node@22.15` 冲突，直接 `fetch` 调 `POST https://api.polar.sh/v1/customer-portal/license-keys/validate` 并锁死 `Polar-Version: 2026-10` 请求头即可）。

### 2.2 跨考季「三波段买断冲刺卡」现金流日历（破解 12 月考研单次清零诅咒）

今天是 **2026 年 12 月 16 日**（27 考研初试就在本周末 12 月 19–20 日）。只盯 27 考研会面临下周一需求清零，而顺着同一套高数+408/CS 引擎走**三波段接力**，未来 6 个月月月是旺季：

| 波段 | 时间窗口 | 核心付费人群与紧迫痛点 | 核心交付能力（100% 复用现有底座） | 买断制冲刺定价（零自动续费） |
| :--- | :--- | :--- | :--- | :--- |
| **Wave 1<br>即刻现金流** | **2026.12.18 – 2027.01.20**<br>（黄金 30 天） | **国内高校大一/大二理工期末周**（高等数学上/多元微积分、线性代数、数据结构、操作系统期末保命） | 现成 `Math I` 双模拟卷冲刺台 + `/try` 3 题排雷海报 + 本人期末样卷/手写草稿红框抓漏步 + 48h 变式盲测 | **期末 21 天急救卡：`¥19.9 – ¥29.9`**<br>（面包多自动发卡 / 微信私域） |
| **Wave 2<br>长线基本盘** | **2027.02.01 – 2027.04.15** | **① 28 考研数一/数二 + 408 一轮基础死磕党**<br>**② 北美/英澳/港澳新高校春季 Midterm**（华裔留学生 + 英文生） | 带答案复习全书/真题 PDF 毛玻璃防剧透刮刮乐 + 二阶段手写盲转录 + `noEvidence` 双账本防一轮“看懂答案假学会” | **28 考研一轮早鸟季卡：`¥68 – ¥98`/90天**<br>**海外 Midterm Pass：`$14.9`/30天** |
| **Wave 3<br>高客单爆发** | **2027.04.16 – 2027.06.30** | **① 海外高校 Spring Finals + AP Calculus/CS**<br>**② 28 考研 408 强化期 + 国内高校 6 月春季期末周** | 408 C 指针/页表字节码沙箱动画 + 100 道高频必挂母题公开页 SEO 截流 + 到期只读错因账本复购激活 | **国内强化/期末卡：`¥49 – ¥88`**<br>**海外 Finals Pass：`$19.9 – $29`/45天** |

> **毛利硬护栏**：每一张冲刺卡底层继续受已上线的 `0076` `opening-monthly-firewall.ts`（单客自然月硬顶 `1,150` 分 = `¥11.50`，其中资料解析 `550` 分 + 盲解批改 `400` 分且每日上限 4 次 + 伴学讲解 `200` 分）严格保护。哪怕 `¥29.9` 的期末急救卡被高频刷满，单客 AI 算力硬成本也被物理锁死在 `≤¥11.50`，**毛利率稳守 `≥60%–85%`**。

---

## 三、 Top-5 高产出工程刀法（GPT-6.3 Astra 代码级定位 · 零 SQL 迁移）

彻底禁止任何无外部用户触发的架构重构。以下 5 个手术级 PR 按**「离第一批活人与第一笔收入最近」**严格串行推进，全部严守 `≤8` 核心页面与 B 层冻结红线：

### PR 1（Day 1 · Lane 0，`~115 LOC` / 4 文件）：打通陌生人首屏 `/` → `/try` 与「试试我的题」入口
- **解决断点**：当前未登录打开 [apps/web/src/app/page.tsx](../../apps/web/src/app/page.tsx#L18) 被踢去 `/login`；`/try` 做完单题/三题缺少直达本人题目的顺滑钩子。
- **改动文件**：`apps/web/src/app/page.tsx`、`apps/web/src/features/opening/public-try/{partner-gauntlet-sheet.tsx,public-try-workbench-shell.tsx}` 及对应路由单测。
- **可感知结果**：未登录访问裸域名 `/` 秒进 `/try` 3 题免登录排雷（已登录老用户仍直入个人学习台）；保留渠道 `?ref=` 归因，并在海报导出后主动释放 iOS Canvas 显存防 Safari 崩溃。

### PR 2（Day 1–2 · Lane 1，`~300 LOC` / 8 文件）：零迁移「签名激活码 / 邀请码」开户（打通生产第 2 名用户注册）
- **解决断点**：当前生产环境 [register/route.ts](../../apps/web/src/app/api/auth/register/route.ts#L18) 硬返 `403` 且 [opening-create-owner.ts](../../scripts/opening-create-owner.ts#L62) 拒绝创建第 2 名用户。
- **改动文件**：`apps/web/src/features/opening/access-policy.ts`、`apps/web/src/app/{login,register}/page.tsx`、`apps/web/src/features/auth/{auth-form.tsx,service.ts,invite-policy.ts}`、`apps/web/src/app/api/auth/register/route.ts` + 本地批量发卡小工具。
- **零迁移防白嫖机制**：用服务端 `Ed25519` / `HMAC` 校验签名卡密（内含 `redeemId`、`tier: trial_3 | sprint_21d | sprint_90d`、`expiresAt`），核销时将单次幂等收据原子写入既有 `0076` `opening_parent_interaction_budgets` 表（如 `id = "pass:<redeemId>"` 防一码多群共享白嫖，同时将免费试用卡预算设为 `150` 分 ≈ `¥1.50`、付费冲刺卡设为完整 `1,150` 分），**0 新增 SQL 迁移**即可完美兼容「微信发内测码」与「面包多自动发卡」。

### PR 3（Day 3–6 · Lane 1，`~680 LOC` / 10–12 文件）：贯通「本人手写草稿 → 把握度预热 → 盲转录验算 → 48h 闭卷变式」核心能力链
- **解决断点**：
  1. 公开练习台 [practice-workbench-host.tsx](../../apps/web/src/features/opening/practice/practice-workbench-host.tsx#L1051) 选照片后未接通已登录态的二阶段手写盲转录，导致 `lf1-verifier-service.ts:1457` 拒判；
  2. 普通工作台 [verify/route.ts](../../apps/web/src/app/api/opening/practice/workbench/verify/route.ts#L61) 落账裸 `problemId`（如 `lf1_3_2`），被 [use-sealed-blind-retest.ts](../../apps/web/src/features/opening/practice/use-sealed-blind-retest.ts#L76) 的 `indexOf(":")` 过滤掉，且 `?resume=lk_<hex>` 恢复漏传身份。
- **核心能力跃迁**：
  - 登录后拍草稿直接走私有上传 + 二阶段盲转录（低置信符号琥珀框点选确认），在 10–18 秒等待期顺手复用既有 `0104` `pre_answer_confidence` 字段收集「考场把握度自评」，结果页直出**「自评把握 vs 真实判分 + 根因错步红框」反差诊断单**；
  - 服务端在受助得 `○` 且命中已知题族时原子排入 `family:problemId` 的 48h 闭卷变式，并统一 `?resume=` 身份透传；陌生超纲题保持诚实 `captured_unverified` 边界绝不胡乱判对。

### PR 4（Day 7–9 · Lane 1，`~360 LOC` / 7–9 文件）：高潮截断收银台与 Sprint Pass 限期权益面板
- **解决断点**：[math1-exam/route.ts](../../apps/web/src/app/api/opening/practice/math1-exam/route.ts#L23) 与配额耗尽时静默降级无购买/续卡入口。
- **可感知结果**：新内测用户免费爽完 **3 次**完整手写病因透视后（或冲刺卡到期转只读错因账本时），弹出极简清爽无暗黑套路的**「输入冲刺卡激活码 / 一键购卡（跳面包多或私域二维码）/ 分享反差体检海报续 3 次」**面板，清晰展示剩余天数与「3 天内判错全额退」承诺。

### PR 5（Day 12+，见真分享回流后启动 · Lane 1，`~600 LOC` / 8–10 文件）：100 道高数/408 必挂陷阱题公开获客页
- **零重造基建**：直接从本仓现成的确定性题库生成器 [lf1-generator.ts](../../apps/web/src/features/opening/practice/lf1-generator.ts#L92-L1117)（已内置 176 组极限参数及页表、TCP、LF2/LF3 封印包装）按错因精选 **100 道最高频必挂母题**，通过 `/try?problem=<slug>&ref=...` 开放搜索引擎索引与免登录逐行刮开排错，把技术题库直接变成 24 小时被动获客钩子。

---

## 四、 零预算获客与变现推进 SOP（6 项唯一真值指标）

在达到 `≥15` 笔陌生真实收款前，周报与驾驶舱只盯这 **6 个漏斗数字**，其余一切代码行数或单测数量不再计入政绩：
1. **独立访客数**（分渠道 `?ref=xhs01 / bili01 / club_math`）
2. **3 题排雷完成率 & 海报保存/CTA 点击率**（目标 `≥35%`）
3. **激活开户 & 本人题目有效验算人数**（首日点亮 `○` 空心环率目标 `≥45%`）
4. **48 小时闭卷变式真实回访完成率**（`○ → ●` 转化率目标 `≥25%`）
5. **冲刺卡真实成交笔数与净收款额**（首阶段里程碑：**`≥15` 笔陌生人买断成交**）
6. **老带新海报/体检卡回流新访客占比**

### 明确不建清单（Kill List）
- **不建**自营微信/支付宝企业商户直连收单后台与退款对账微服务（前 200 单全部由面包多卡密 / Paddle 托管）；
- **不建**自动续费连续包月扣款与 5 折挽留迷宫；
- **不建** AI 双人播客、信息图、虚拟自习室或 `aiPersona` 假学伴；
- **不碰** B 层冻结高阶算法（`epistemic/*`、`bellman-scheduler` 等），不写 `0118+` 新数据库迁移。


---

## 五、 2026-12-16 Owner 拍板终裁与零迁移卡密工程契约（`LOCKED`）

Owner 已集中拍板锁定全部 3 项战略与漏斗分叉，后续 PR 1–PR 5 一律按以下不可变契约直通交付，不再中途碎问：

1. **首波战场与三波段接力**：即刻启动 **Wave 1（2026.12.18 – 2027.01.20 大学高数/微积分/OS 期末周 21 天买断急救卡 `¥19.9–¥29.9`）**，2 月无缝接力 **Wave 2（28 考研高数+408 一轮早鸟季卡 + 海外高校春考）**。
2. **收银与生产开户契约（面包多免执照卡密 + `0076` 表幂等核销，0 新增 SQL 迁移）**：
   - **离线发卡格式**：本地发卡工具使用 `OPENING_PASS_SIGNING_PRIVATE_KEY`（Ed25519）批量签发紧凑可读激活码 `ASP1-<base64url(payload)>-<base64url(sig)>`，其中 `payload` 含 `{ id: string, sku: "trial_3" | "finals_21d" | "kaoyan_90d", durationDays: number, issuedAt: number }`，批量导入面包多自动发货商品池（1 小时内即可上架微信/支付宝合规收款）。
   - **服务端验签与单次防共享绑定**：注册接口 `/api/auth/register`（及已登录续卡接口）使用环境变量 `OPENING_PASS_SIGNING_PUBLIC_KEY` 验签；在同一数据库事务内向既有 `0076` `opening_parent_interaction_budgets` 表查重并写入兑换收据记录（防同一张卡密发进百人群重复开户），同时按 `sku` 绑定工作区有效期与预算档位（`trial_3` 锁 `150` 分 / 3 次手写盲转录诊断；付费 `finals_21d` / `kaoyan_90d` 解锁限期内完整 `1,150` 分/自然月三桶额度）。
3. **三层算力风控与高潮截断漏斗**：
   - **第 1 层（未登录 `/` → `/try`）**：纯确定性零 Token 规则排雷 3 题 + 微信 PNG 战报海报（物理杜绝匿名脚本刷爆多模态 VLM 账单）；
   - **第 2 层（凭试用码/冲刺卡一键注册登录）**：开放 **3 次**完整本人手写草稿拍照盲转录 + 考场把握度滑块反差诊断 + 48h 无提示闭卷变式复测；
   - **第 3 层（第 4 次传草稿高潮截断）**：弹出清爽无套路激活面板——支持输入面包多买断冲刺卡密秒开、或分享「假会反差体检海报」邀请研友续 3 次额度，并显著公示「买断零自动续费 · 3 天内判题有数学错误凭截图全额退」。
