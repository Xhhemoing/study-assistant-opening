<!--
- Model: 4 Neon
-->

---

### ① 野外真痛点与土办法

- **开放式 AI 问答制造“懂了的错觉”且拉低闭卷分**：CMU 团队对 153 名本科数学证明课学生的随机实验（[arXiv:2610.31481v1](https://arxiv.org/html/2610.31481v1)）显示，提前接入开放式 AI 聊天机器人的学生作业高出 **2.56 分**，但闭卷考无显著优势，低自我效能学生越依赖 AI 闭卷分越低。
- **考研 408/高数“背卡≠会做题”与制卡高摩擦**：公开 408 牌组约 **90%** 因颗粒度错配、PDF 粗暴复制而不可直接用，且原子闪卡只能固记忆、练不出综合题推导（[CSDN 实战复盘](https://www.csdn.net/detail/webblog_64858116/57110)）。学生被迫用“GoodNotes 刷题 + 截图丢 AI + 手动拼 Anki”土办法。
- **All-in-One 笔记与画布的“伪整理拖延”+ 性能崩溃**：[r/remNote](https://www.reddit.com/r/remNote/comments/1qmsbde/remnote_is_a_genius_idea_but_performance_is_a/) 重度用户 2.8 GB 知识库在 iPad 每 **<5 分钟** 闪退，被迫退回“Google Docs 记笔记再粘贴进 RemNote”（[r/remNote](https://www.reddit.com/r/remNote/comments/1kn4ogm/why_is_remnote_so_slow/)）；[r/heptabase](https://www.reddit.com/r/heptabase/comments/1vjv53c/the_problems_ive_been_experiencing_with_heptabase/) 用户吐槽 AI 编辑白板失控烧掉 **~700 额度** 且卡片一多就卡顿，只能手动拆白板。
- **NotebookLM 公式炸裂与等待断流**：[r/notebooklm](https://www.reddit.com/r/notebooklm/comments/1xgs1jc/notebooklm_was_able_to_display_formulas_without/) 实测引用角标插进公式或多行块公式即触发 LaTeX 渲染失败；导出 Word 变重复 KaTeX 乱码，逼出第三方本地解析插件 [FolioMark](https://www.reddit.com/r/notebooklm/comments/1yf6a84/i_got_tired_of_notebooklm_equations_turning_into/)；音频/导图生成耗时打断心流，学生只能提前跑好存进 OneNote（[r/notebooklm](https://www.reddit.com/r/notebooklm/comments/1wbcyd9/how_can_i_use_notebooklm_effectively_for_midterms/)）。

### ② 标杆方案硬对比

| 标杆 | 核心提分引擎 | 实测优势 | 野外硬伤（1–3 星高频吐槽） |
|---|---|---|---|
| **Math Academy** | FIRe 隐式间隔重复 + 先修权重图谱 | 做新题自动核销旧知识点复习（[Justin Skycak](https://www.justinmath.com/how-math-academy-creates-its-knowledge-graph/)） | 断更 1 个月或跨课切换时，复习积压占 **~90%** 时间（[r/mathacademy](https://www.reddit.com/r/mathacademy/comments/1hv9twt/reviews_gone_wild_on_ma/)）；图谱全靠人工精编 |
| **Anki + FSRS-6** | DSR 三变量 + 个性化遗忘曲线平缓度 | 比 SM-2 少 **20%–30%** 复习量，大牌组预测 RMSE 低至 **2.33%**（[r/Anki](https://www.reddit.com/r/Anki/comments/1w65kzr/fsrs_is_scarily_accurate/) / [srs-benchmark](https://github.com/open-spaced-repetition/srs-benchmark)） | 原生无“考期倒计时”压缩；脱离书页上下文的孤立卡难练高数/408 综合推导 |
| **NotebookLM**（2026 改名 Gemini Notebook） | 1M 上下文源锁定 + 闪卡/测验/导图 | 单本资料内切换源开关精准出题（[r/AISEOInsider](https://www.reddit.com/r/AISEOInsider/comments/1t1vewn/how_to_use_notebooklm_new_upgraded_flashcards_and/)） | 无长期 FSRS 调度；不支持跨笔记本检索（[Atlas](https://www.atlasworkspace.ai/blog/notebooklm-limitations)）；公式渲染与导出脆弱 |
| **Heptabase / Excalidraw** | 空间无限画布 + 卡片双链 | 适合全局结构梳理 | 千级节点 CPU 掉帧（[excalidraw#2867](https://github.com/zsviczian/obsidian-excalidraw-plugin/issues/2867)）；易陷入“理卡片不刷题”的整理幻觉 |

### ③ 平台/技术真限制

- **无限画布渲染天花板**：DOM 渲染（Obsidian Canvas / React Flow）与纯 CPU Canvas 2D（Excalidraw）在千级节点、LaTeX 与 PDF 嵌入下必然严重掉帧，仅 GPU/WebGL 分块（Figma）或信号驱动引擎（tldraw）能扛住重负载（[cmux#7850](https://github.com/manaflow-ai/cmux/issues/7850)、[excalidraw#2867](https://github.com/zsviczian/obsidian-excalidraw-plugin/issues/2867)）。
- **知识图谱无法靠 LLM 廉价自动化**：Math Academy 约 **2,500** 主题 × 3–4 知识点的先修包含权重全由教研专家手工打磨，Skycak 明确指出无现成自动捷径（[Justin Skycak](https://www.justinmath.com/how-math-academy-creates-its-knowledge-graph/)）。
- **云端 Studio 算力配额与隔离墙**：Gemini Notebook 标准版限 **50** 源（单源 50 万词/200 MB），多媒体与导图受 **5 小时滚动算力窗** 限流且跨本隔离（[Fast.io](https://fast.io/resources/notebooklm-limits/)、[Atlas](https://www.atlasworkspace.ai/blog/notebooklm-limitations)）。
- **端侧 FSRS-6 已彻底商品化**：[ts-fsrs v6](https://github.com/open-spaced-repetition/ts-fsrs) 与 [Pomki](https://github.com/open-spaced-repetition/awesome-fsrs) 已验证“本地+服务端同构 FSRS-6 + 按考试日倒排新卡/复习拦截”，且 Anki 社区正推进 **2 键极简评分（Again/Good）** 降低刷卡心智摩擦（[r/medicalschoolanki](https://www.reddit.com/r/medicalschoolanki/comments/1jafiva/the_ultimate_2025_anki_settings_latest_updates/)）。

### ④ 2 条非共识发现（直指 study-assistant 杀手级交互与废案否决）

1. **“拟人语音播客/AI 陪聊”是典型伪精致废案，真正的提分杠杆是“先作答后验真”的结构化门禁**
   波士顿大学 2026 年随机田野实验（[arXiv:2609.23958v1](https://arxiv.org/html/2609.23958v1)）证明：结构化教学使成绩高出 **6.63 分**（p=.007）、深度书面推理占比从 8% 跃升至 **49%**；而语音交互虽让对话翻倍、成本暴涨 **2.8×**，学习效果却与纯文本无统计学差异。叠加 CMU 证明课实验结论，**一票否决**：Audio Overview 播客、开放式 AI 聊天窗、重型无限白板。**锁定杀手交互 ①**：在宣纸书页划词深解中默认开启“**3 秒首步试答门禁**”——先让学生手写/敲出 1 行思路或选关键定理，再触发逐步验真内核逐行批改，杜绝认知卸载。
2. **高数/408 不需要全量重绘无限画布，只需“2 键考期 FSRS + 错题子技能隐式核销”**
   借鉴 Math Academy 的 FIRe 思想但避开 2,500 节点手工图谱重资产：**锁定杀手交互 ②**——将 FSRS-6（`ts-fsrs`）从“4 键孤立闪卡”极简为 **2 键（会/卡壳）+ 考研倒计时硬截止日**（到期日落于考后的卡片自动前移至考前）；**锁定杀手交互 ③**——当学生在书页分栏做对一道 408/高数综合大题且通过逐步验真，后台自动为该题关联的 2–3 个原子薄弱卡记一次隐式复习（类似轻量 FIRe），并强制每 3–4 张复习卡插 1 道新题防积压崩盘，前厅零新增按钮、心流零打断。
