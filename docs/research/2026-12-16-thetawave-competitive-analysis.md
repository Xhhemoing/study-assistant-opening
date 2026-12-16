# ThetaWave AI (`thetawave.ai/zh`) 一手生产包逆向与 AIstudy 战略对标报告

> **这是啥 + 解决啥实际问题**：这是一份基于 `thetawave.ai/zh` 生产前端 RSC 包（35 个业务模块）、4,113 条 SEO 站点地图与公开融资报道的一手竞品深度拆解报告，用来回答「10 人 00 后团队凭什么 9 个月做到 100 万美元 ARR」以及「当前零流量的 AIstudy（`#601`）该立刻借什么力、绝对不能跟风跳什么坑」。  
> **方法论**：一手生产包逆向取证 + 本地主干源码交叉核对 + `3×Neon` 正交扇出（R1）→ `Carbon × Neon` 双盲互审归约（R2）→ 未决项独立核验建议（R3）。

---

## 0. 三句硬结论摘要

1. **物种错位（价值链一前一后）**：ThetaWave 官方自定位为**「复习前一步的整门课源文档转资产工厂」**（把录音/课件/YouTube 字幕秒转笔记、SM-2 翻面闪卡、测验、播客与信息图），靠**百人付费学生短视频军团（2 亿+ 播放）+ 4,113 页多语 SEO + 3MB 免费墙/考季周卡**在海外重记忆考证市场跑通 `$1M+ ARR`；AIstudy 则是**「复习后半程的 18+ 考研高数/408 确定性验算与防假学会闭环」**。
2. **它赢在分发与变现漏斗，虚在理工闭卷内核**：ThetaWave 在公域冷启动、整课生成延迟掩蔽（`warmupCards` 预热卡）和短期考季定价（`$30/6周` 期末冲刺卡）上全面碾压当前 0 外部流量的 AIstudy；但其底层写死 **1987 年 SM-2 自评翻卡 + 同一静态原卡连对 3 次即标「已掌握」**，且直调通用 LLM 无符号/字节码验算、无手写盲转录、无真题防剧透封印与受助零权双账本，在考研高数推导与 408 闭卷大题上存在结构性失真。
3. **AIstudy 破局铁律（P0 零新代码反元建造）**：严禁因眼红竞品 ARR 而扩学科、造播客/信息图、搞 SEO 站群、写自动计费/裂变解锁系统或塞 `aiPersona` 假学伴；必须在 **0 新增功能代码**前提下先跑通 `#601` 线上 10 题真机 D7 金标测试，直接降维吸收**「30–60 秒真机痛点对比短视频钩子」**与**「手工收款考研冲刺周期包（底层靠既有 1,150 分三桶防火墙封顶成本）」**拿回首批 50 名种子与 15 笔真付款。

---

## 1. `[VERDICT]` 实证拆解：区分已验证事实、审慎推测与未知项

### 1.1 已验证一手事实（生产包 RSC 逆向 + 公开工商融资 + 本仓源码）

#### A. 公司主体、团队与融资（交叉核实 PR 截图与创投报道）
- **主体与团队**：国内主体为**北京智备科技有限责任公司**（海外主体 `ThetaWave AI Inc.`），2023 年 9 月成立，核心团队约 10 人且全员 00 后。CEO 兼 CTO **李文轩**（2003 年生，国际物理奥赛金牌、17 岁参与腾讯推荐算法研究、UC Berkeley CS 与统计系大一辍学）；COO 兼 CMO **钟子湫**（2003 年生，高中线上售卖自制学习笔记营收十余万元、具早期 VC 与增长背景、NYU Stern 金融与数据科学辍学）。
- **融资进度**：种子/天使轮获**奇绩创坛**投资；2026 年 1 月宣布完成**数百万美元 Pre-A 轮融资**，由 **BAI 资本、高瓴创投（GL Ventures）、The MBA Fund** 联合投资，奇绩创坛持续加注。
- **增长披露与口径交叉**：首页 `<meta>` 与 PR 稿披露覆盖 150+ 国家/地区、累计注册近 **100 万**、月社媒曝光破 **1 亿次**（`/zh/creator-program` 披露创作者累计 `200M+` 观看）、付费上线 9 个月（2025 下半年）**ARR 突破 100 万美元**并覆盖约 10 人团队日常开支；但实测抓取发现 `/zh/comparison/thetawave-vs-asksia` 与 `/zh/use-case/for-stem-students` 正文仍残留旧口径 `300,000+ 名学生`，印证其百万注册主要由 2025 下半年短视频裂变脉冲拉动。

#### B. 生产前端包（`thetawave_messages.json` 共 35 模块）揭示的三大商业引擎
1. **工业化学生 UGC 短视频买量军团（`_creatorProgram`）**：
   - 并非自然佛系口碑，而是标准化投放工厂：在北美、**韩国（明确标为今年战略重点，配专属韩国审核/教练团队与韩元 `KRW` 结算）**及全球招募 `100+` 在校生 Creator，每周发 `3–5` 条 `15–60s` TikTok / Instagram Reels。
   - 官方直接提供「累计带来 2 亿+ 观看的验证爆款角度与钩子模板库」+ 百万粉教练 1 对 1 改脚本，按**「每条过审基础底薪 + 10万/50万/100万播放阶梯奖金 + 月度排行榜奖金池」**三路叠加结算（Top Creator 月入 `$5,500–$10,000`），附赠 VC 背书实习证明与推荐信，换取 90%+ 自然社媒获客。
2. **程序化多语种 SEO 截流网（`sitemap-seo.xml` = 4,113 条 URL × 13 语种）**：
   - 去重语种前缀后共 `410` 个母版页：批量将 **OpenStax 开源教材**（解剖生理学 31 页、生物 26 页、经济学 26 页、微积分 21 页）与 **YouTube 高播放备考长视频**（北美护理 `NCLEX` / `ATI TEAS 7` / `CNA`、AP 生物与心理、韩国史、托业 `TOEIC`）生成公开学习笔记页，外加 12 个竞品对比截流页（`vs-chatgpt`、`vs-notebooklm`、`vs-anki`、`vs-quizlet`、`vs-asksia`、`vs-remnote` 及韩国本土竞品 `vs-clova-note`、`vs-lilys-ai`、`vs-daglo`）。
3. **极度饥饿的免费墙 + 锁笔记裂变 + 考季冲刺卡 + 5 折退订拦截（`/zh/pricing`、`pricingPlan`、`noteLock`、`billingRetention`、`_activity`）**：
   - **免费层卡死容量**：实测 `/zh/pricing` 免费版限制**每天 3 篇笔记、每条笔记 1 个来源、单文件上限仅 `3 MB`、录音 15 分钟、0 次测验生成、0 次学习播客、禁止导出**（普通扫描版大学课件或真题 PDF 动辄 `10–50 MB`，首传即撞墙）。
   - **锁笔记裂变赎金**：被锁笔记可通过 `noteLock` / `getFreeNotes`「邀请新用户注册得笔记解锁券」「社媒发贴截图送 5 篇免费笔记」「邀请 3 位好友永久解锁自习室森林猎人小屋场景」「校园代理赚 `$150+`」解锁。
   - **高客单订阅与考季短期卡并存**：Pro 年付 `$118.80/年`（学生认证当日倒计时 7 折首年 `$83.16/年`），月付约 `$19.90–$24.99`；同时 `_activity.finalPromotion` 专门设计了 **`$5/周 × 6 周 = $30` 的「6 周期末冲刺卡」** + 微信群小助手私域立减 `20 RMB`。
   - **刚性退费门槛与挽留漏斗**：`pricingFAQ.refund` 规定**账户全生命周期使用少于 2 篇笔记才可申请退款**；点击取消订阅时触发 `billingRetention`，先弹沉没成本提醒（`目前您在 Thetawave 上已有 {count} 篇学习笔记`），再当场给 **限时 5 折续订优惠**。

#### C. 产品交互真亮点与理工闭卷硬伤（代码级实证）
- **交互真亮点（`_exam.warmupCards` 预热卡）**：上传整份教材生成正式考试卡组需等待 60–90 秒，ThetaWave 先流式吐出少量「预热卡」（`先刷预热卡进入状态，等生成完成后再开始正式版`），把枯燥进度条转化为即时刷卡体感。
- **底层认知与理工架构真相**：
  - **记忆算法与掌握定义**：`_exam.stats.forgettingCurve` 写明**「基于每张卡片的 SM-2 参数计算记忆保持趋势」**，`_exam.cardsDetail` 写明**「连续答对 3 次即可掌握（`已答对 {count} / 3 次`）」**——即同一张正反面静态记忆卡靠主观翻转自评（`Again/Hard/Good/Easy`）连过 3 次即标为 `mastered`。
  - **模型与解析管线**：`_responseMessage` 暴露其直接封装 OpenAI API / Google API + Whisper 语音转录；YouTube 链接仅抓既有字幕（无字幕直接报错 `CAPTION_NOT_FOUND`），且不支持微信公众号网页提取（`WEIXIN_NOT_SUPPORTED`，典型纯出海底座）。
  - **STEM 深度边界**：`/zh/use-case/for-stem-students` 的多元微积分官方案例仅为「把蝴蝶曲线 $f(t)=\sin(t)(e^{\cos t}-2\cos 4t-\sin^5(t/12))$ 的课堂讲解转成定义、公式、对称性质笔记与记忆卡」。**零符号代数等价验算、零代码/字节码沙箱执行、零手写推导二阶段盲转录、零带解析真题防剧透隔离、零「受助通关 vs 无提示异题复测」双账本**。Reddit 与应用商店负面反馈集中于：① 复杂理工推导偶发幻觉与过度简化，备考仍须人工核对原书；② 订阅自动扣款与退订路径摩擦。
  - **灰区陪伴机制（`admin.aiPersona`）**：生产包意外暴露后台 `admin.aiPersona` 管理面板——支持按国家 ISO 代码、名字池（`Momo / Kiki / 小鹿同学`）、学习目标、语气范例与人设 Prompt **批量生成随机头像的 AI 虚拟「学伴分身」注入 GoFocus 自习室**，人为填充「N 人在线一起专注」氛围。

---

### 1.2 审慎推测（有交叉旁证，但非内部账单实证）
- **核心付费人群分布**：由 `sitemap-seo.xml` 中 OpenStax 医护解剖/生物/经管高占比、NCLEX/TEAS 护理考证专题及韩国专职团队配置反推，其最高付费转化人群大概率集中于**北美医护/生医/文商重背诵考证学生与韩国托业/考证人群**，而非中国考研数一/408 这类纯闭卷多步推导演算人群。
- **脉冲营收与单位经济差异**：ThetaWave 包含 3–20 分钟双主持人播客与 AI 信息图等高成本多模态生成，倒逼其设置 `3 MB` 硬墙与 `$83–$118/年` 高定价，且营收高度依赖考季短期脉冲转化与自动续费；AIstudy 砍掉音频/生图多模态工厂、聚焦单题符号/字节码确定性验算并通过 [opening-monthly-firewall.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/database/src/repositories/opening-monthly-firewall.ts#L35-L87) 实施 `1,150` 分自然月三桶硬封顶，具备在国内低客单考研市场守住单客月均 AI 成本 `≤¥12` 的架构条件。

### 1.3 未知项（外部证据不足，严禁脑补）
- ThetaWave 的真实月活（MAU）、免费转付费转化率、M1/M3 队列净留存率、扣除大模型 API 与学生 Creator 奖金池后的真实净毛利率及退款/拒付率：**未知**。
- AIstudy 生产版 `#601`（`42f06a1af`）在真实考研学生手机端跑 `/try` 与 `/try?mode=math1` 的实测中位耗时（目标 `≤90s`）、手写盲转录首轮可用率（目标 `≥80%`）及单题实测分值消耗：**未知**（待 [STATUS.md](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/docs/STATUS.md#L15-L17) D7 金标真机实测填补）。

---

## 2. `[TRADEOFFS]` 全维代码级对标表（ThetaWave 生产包 vs AIstudy 主干 `#601`）

| 对标维度 | ThetaWave AI（`thetawave.ai/zh` 生产包实证） | AIstudy（主干 `feat/opening-release` 源码真源） | 胜负判定与战略含义 |
| :--- | :--- | :--- | :--- |
| **核心价值链卡位** | **复习前一步**：把冗长课堂录音/PDF/视频压缩成笔记、闪卡、播客、导图（自己在 `/zh/comparison/thetawave-vs-anki` 明言「把长期排程留给 Anki」） | **做题与真掌握闭环**：拍一题 → 盲转录 → 符号/408 字节码确定性验算 → 受助零权分步提示 → 48h 变式盲测（[PROJECT_CHARTER.md](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/docs/PROJECT_CHARTER.md#L5-L10)） | **错位互补**：考研高数/408 不缺 B 站名师讲义，缺的是「自己动手算对、不看答案也能独立解出变式」 |
| **公域获客与裂变** | `100+` 学生 Creator 短视频军团（`200M+` 播放）+ `4,113` 页多语 SEO + `noteLock` 锁笔记邀新解锁 | 已有免登录排错台 [try/page.tsx](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/apps/web/src/app/try/page.tsx#L104-L145)、社团/老师分群 [partner-cohort.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/apps/web/src/features/opening/public-try/partner-cohort.ts#L39-L52) 与避雷分享卡 [s/[token]/page.tsx](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/apps/web/src/app/s/%5Btoken%5D/page.tsx#L38-L50)，但外部投放与真实种子仍为 **0** | **ThetaWave 完胜**：AIstudy 工程底座已备好分群短链，唯缺真实外部发声与种子投放 |
| **等待体感与冷启动** | `_exam.warmupCards`：整课生成正式卡组期间秒推「预热卡」掩蔽 60–90s 等待 | `/try` 内置 6 道高数/408 秒开错步挑战（[challenges.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/apps/web/src/features/opening/public-try/challenges.ts#L3-L180)），但自传手写图/大卷时的真机体感耗时待 D7 实测 | **ThetaWave 胜（整课场景）**：但单题排错严禁盲抄随机刷卡（见反例 1） |
| **商业定价与成本护栏** | `3 MB` 免费墙 + `$83–$118/年` Pro + **`$30/6周` 期末冲刺卡** + 微信群减 `20 RMB` + 退订 5 折挽留 | 已落地 `1,150` 分自然月三桶（`ingest/blind/companion`）数据库锁防火墙 [opening-monthly-firewall.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/database/src/repositories/opening-monthly-firewall.ts#L73-L87)，但线上真实收款为 **0** | **ThetaWave 完胜商业验证**：其 6 周冲刺卡直接验证了学生极愿为考前确定窗口付费 |
| **理工判分与反迎合** | `_responseMessage.call_ai` 直调通用 LLM；无符号验算或代码执行沙箱 | 纯函数符号等价 + 408 C 子集指针/内存字节码沙箱 [c-subset-408.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/domain/src/symbolic-equivalence/c-subset-408.ts#L21-L36) + 抗施压反迎合探针 [anti-sycophancy-gate.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/ai/src/opening/anti-sycophancy-gate.ts#L24-L69) | **AIstudy 完胜**：闭卷理工判错一步即彻底丧失考生信任，此为不可替代壁垒 |
| **手写草稿与真题防剧透** | 无答案隔离（传带解析真题即汇总剧透）；无手写推导分步盲转录 | AST 级三态防剧透检索 [pedagogical-retrieval/types.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/domain/src/pedagogical-retrieval/types.ts#L6-L23)（`public|hint_gated|sealed`）+ 一阶段物理禁传答案的手写盲转录桥 [multimodal-grading-bridge.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/ai/src/opening/multimodal-grading-bridge.ts#L33-L87) | **AIstudy 完胜**：精准切中中国考研生「刷带解析真题怕偷看答案、拍草稿被 AI 看答案脑补对步」两大死穴 |
| **真掌握与防复习债** | 1987 年 SM-2 + 同一翻面卡自评连对 3 次即标「已掌握」；无入池流量防雪崩 | Fail-close 证据分级 [universal-study-kernel.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/domain/src/opening/universal-study-kernel.ts#L67-L90) + 受助 `noEvidence` 短路 + 冷暂存箱日上限 `8` 张防雪崩 [staging-inbox-policy.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/domain/src/srs/staging-inbox-policy.ts#L15-L85) + 48h 未曝光同族变式复测 | **AIstudy 完胜**：根治「看懂解析=以为会了，上考场换参数就挂」的考研头号假学会幻觉 |
| **学习心流与诚实陪伴** | GoFocus 自习室配后台 `admin.aiPersona` 随机生成假学伴充在线人数；偏重聊天问答 | 铁律锁死「日常学习不要求和 AI 对话，默认直接看内容和练习，答题后直接反馈」；严守证据诚实 | **AIstudy 胜在克制与公信力**：408 计算机考生极易识破假人分身，一旦穿帮直接摧毁学术信任 |

---

## 3. `[ACTIONABLE_PLAN]` 严守四行契约的吸收动作（零元建造）

严格遵守 [PROJECT_CHARTER.md](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/docs/PROJECT_CHARTER.md) 与 [DECISIONS.md](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/docs/DECISIONS.md) 硬边界（不扩人群、不破 `≤8` 页上限、0 新增 `0118+` 迁移、不碰 B 层冻结区、不搞未阻塞外部交付的框架扩建）。**以下均为拟议下一步动作，本次竞品分析未改动任何业务代码。**

### P0（当前唯一阻断主线 · 0 新增代码，直取外部真值）
1. **完成 10 题真机 D7 金标实测（填补 3 项未知基线）**：
   - 按 [STATUS.md](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/docs/STATUS.md#L15-L17) 在正式域名/HTTPS 收口后，用真实手机跑完 10 道高数/408 题（含手写草稿与带解析 PDF）在生产 `#601` `/try` 与 `/try?mode=math1` 的端到端闭环，实测记录：① 首题排错中位总耗时（核验 `≤90s`）与盲转录+验算等待秒数；② 盲转录首轮可用率（核验 `≥80%`）；③ 单题通过 `model-gateway.ts` 的实际分值消耗。
2. **吸收 ThetaWave 短视频「痛点钩子法」（0 代码复用 `partner-cohort.ts`）**：
   - 不建 Creator 分佣后台、不招百人兼职；直接复用已上线的分群统计入口（`/try?ref=club_math`、`/try?ref=club_408` 及 `?view=report` 漏步排行榜，见 [partner-cohort.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/apps/web/src/features/opening/public-try/partner-cohort.ts#L39-L52)），手工录制 3–5 条 `30–60s` 真机分屏实测短视频直投小红书/B 站考研高数与 408 圈：
     - **钩子 1（防脑补）**：同一张算错积分限的手写草稿，通用 AI 看标准答案把错步圆成对步 vs AIstudy 盲转录当场揪出第 3 步未换元上限。
     - **钩子 2（防剧透+48h 验真）**：带解析真题 PDF 自动毛玻璃封印答案，当天靠提示做对只给「空心环」，48 小时后换参数无提示盲测过关才点亮「实心章」。
3. **吸收 ThetaWave「考季冲刺短周期定价」（0 代码手工收款跑通首批 15 单）**：
   - ThetaWave 的 `$30/6周` 期末冲刺卡 + 微信群立减 `20 RMB` 证明：**备考学生抗拒跨寒暑假的昂贵年卡，但对「覆盖考前 6–12 周的冲刺通行证」付费意愿极强**。
   - **首题与首次 48h 变式盲测 100% 免费零裂变放行**（确保种子用户先完整走完「空心环 → 实心章」核心钩子）；随后在 50 名种子群内用「考研冲刺周期包 + 研友群立减」手工收款并走既有配额/防火墙（[opening-monthly-firewall.ts](file:///C:/Users/86080/.t3/worktrees/study-assistant/t3-715b9353-88458b1f7a0b0d66/packages/database/src/repositories/opening-monthly-firewall.ts#L73-L87) `1,150` 分上限）开通，零新路由、零支付表迁移先拿回 `≥15` 笔真实陌生人付款。

### P1（仅在 P0 真机实测证实等待跳失后按需触发 · Lane 0 `≤5` 文件小修）
- **无状态阶段进度微反馈（降维版延迟掩蔽）**：仅当 P0 实测手写盲转录+确定性验算等待确实造成跳失时，在现有学习台等待态展示只读三步进度（`盲转录字迹校验 → 符号/字节码验算 → 生成防剧透提示`）及当前题型的 1 句静态前提自检（如极限题提醒「先核对是否为 $0/0$ 或 $\infty/\infty$ 未定式」），**0 写库、0 新路由、严禁弹交互刷题卡**。

---

## 4. `[COUNTEREXAMPLES & KILL]` 3 条退化反例与 5 项绝对禁止跟风清单

### 3 条「看似学竞品、实则毁产品」的反例（R2 双盲交叉证伪）
1. **反例 1：在单题拍题等待期照搬交互式「预热闪卡」 → 撕裂推导工作记忆 + 污染双账本**  
   ThetaWave 用户传整本 PPT 等 90 秒是为了批量产记忆卡，顺手刷卡符合预期；AIstudy 考生刚在草稿纸算完半页高数积分或 408 二级页表访存，工作记忆正高度紧绷在当前错步上，此时弹出另一道无关概念题让考生作答会瞬间打断推导心流，若接入 `noEvidence` 链路更会污染复习池证据纯度。
2. **反例 2：在 0 流量种子期照搬 `3 MB` 文件硬墙与 `noteLock` 锁结果逼裂变 → 种子漏斗当场归零**  
   ThetaWave 靠每月上亿短视频曝光承受高淘汰率硬墙；AIstudy 当前最珍贵的是让前 50 名真实考研种子顺畅跑完「Day 1 空心环 → 48h 变式盲测实心章」。若首份真题 PDF 因 `>3 MB` 被拦或 48h 复测被锁住要求拉新，跨日留存样本将直接断流。
3. **反例 3：为学「期末冲刺卡」提前排期自建 Stripe/微信支付网关、优惠券表与 5 折退订挽留弹窗 → 典型元建造逃避市场检验**  
   在未拿到 15 笔手工真实付款前，写任何自动计费、优惠券核销或退订挽留状态机，均不移除当前任何外部获客阻塞点，直接亮黄牌劝停。

### Explicit Kill List（5 项永久否决盲抄项）
1. **禁抄 `GoFocus` 虚拟自习室与 `admin.aiPersona` 假学伴分身**：违背「日常学习不要求和 AI 对话」铁律、突破 `≤8` 页上限，且假人穿帮在计算机 408 圈层会引发公信力雪崩。
2. **禁造双主持人 AI 播客（`_note.podcast`）、信息图（`infographic`）与泛课堂录音器**：文商医护背诵才吃音频磨耳朵；考研高数换元积分与 408 指针地址翻译靠听播客无法提分，且已被 NotebookLM 免费商品化，还会击穿单客 `≤¥12/月` 成本红线。
3. **禁扩写泛大学生 10+ 学科与多语 SEO 站群（`4,113` 页护理/法学/商科/托业）**：死守 18+ 考研高数 + 计算机 408 唯一楔子，未验证单点留存与付费前扩科即自杀。
4. **禁将掌握标准降级为「SM-2 同一张翻面卡连对 3 次 = 已掌握」**：双账本受助零权与 48h 未曝光变式盲测是 AIstudy 区别于市面上所有套壳闪卡工具的核心命脉。
5. **禁抄「用满 2 篇不退费」等高摩擦扣费套路**：国内考研社群口碑高度集中，早期必须靠确定性准度与透明考季包立住硬核口碑。

---

## 5. `[DISPUTES]` 证据诚实未决项（待 P0 真实外部反馈裁决）

1. **等待态微反馈触发阈值（`>4s` vs `>10s` vs 不做）**：维持**未决**，待 Owner 完成生产 `#601` 10 题真机 D7 金标实测、拿到真实手机端盲转录+验算 P50/P90 秒数后再定做或砍。
2. **国内考研冲刺包最优客单价（对标海外 `$30/6周` 的本土化折算）**：维持**未决**，待 P0 实测单题 `model-gateway.ts` 分值消耗并在 50 名种子用户中测试 `¥98 / ¥128 / ¥168` 考季冲刺包真实付款转化率后锁定。
3. **ThetaWave 考后留存与长期净毛利健康度**：维持**未知**，外部无法观测其考季结束后的退订潮与 API+Creator 分成后净利，严禁将其 `$1M ARR` 简单等同于长期留存护城河。

---

## 附：破隐士闭环 · 5 行无 AI 腔外部发声底卡（直投考研社群/小红书可用）

1. 市面上 90% 的 AI 学习工具都在帮你把几百页课件浓缩成漂亮笔记和闪卡，看着满屏重点特别有安全感，可一合上书换道真题还是不会下笔。
2. 考研高数和 408 真正拉分的地方从来不是「整理了多少笔记」，而是草稿纸算到第三步卡住时，有没有人能不剧透标准答案、只点破你漏掉的那个前提条件。
3. 我们测过太多通用大模型批改手写数学题：一旦后台喂了标准答案，哪怕你积分上下限忘了跟着换元，它也会顺着答案把你的错步硬圆成对步。
4. 所以我做了一个只盯考研高数和 408 的排错台：拍草稿先盲认字迹再跑符号和字节码验算，当天看提示做对只记空心环，48 小时后换道同族新题独立做对才算真过关。
5. 免登录就能先闯 3 道高数和 408 必挂错步题（`/try`），正在找 50 位今年真备考的同学内测挑刺——你觉得哪道真题最容易「看懂答案却一做就废」，直接丢给我测。
