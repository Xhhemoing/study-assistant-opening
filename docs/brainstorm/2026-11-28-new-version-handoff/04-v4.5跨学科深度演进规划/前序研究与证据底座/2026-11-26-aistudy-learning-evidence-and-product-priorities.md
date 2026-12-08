# AIstudy 下一步值得验证什么

**2026 年 11 月 26 日 · 资料包独立研究修订稿 · 供产品与教研决策**

**我的取舍是先做一条学生愿意再走一次、研究者也解释得清的学习路径。** 以现有矩阵消去律挑战为起点，学生先给判断，可以随时要解释、查回讲义、保存笔记。愿意验证的人，几天后再用一个陌生例子解释同一原理。前一次帮助解决了什么，后一次学生自己能做什么，分别呈现。自由阅读和写作的人也能带走作品，无须为了使用产品而参加测验。这个选择同时检验原稿最有价值的两个承诺——学习过程由学生掌握，系统对自己给过的帮助有记忆。[产品目标][prd] · [已有挑战][try]

## 一、把十一份材料读成四个问题

| 原包位置 | 保留的贡献 | 本次修订 |
| --- | --- | --- |
| 00 总目录与 01 理论、全景预测（MD、HTML） | 把学业任务完成与学生能力获得分开，提醒读者注意撤除支持后的表现。 | 五代演进可作历史叙事。五条“定律”改为可反驳的设计判断，市场规模、产品份额和学习增益分别找证据。 |
| 02 总计划（MD、HTML） | 同一人可以在漫游、学期任务、应试之间切换。连续性、调度、材料响应、正式证据四种能力有清楚的分工。 | L1–L4 是活动可提供的能力。一个考生也可以只想写笔记，一位探索者也可以主动要自测。用这一刻的意图选择帮助和验证方式。[卡带接口][spi] |
| 03 源码审计、创新蓝图（两份不同 MD 和一份 HTML） | 找到了公开试用、步骤反馈、图谱、提示放行、评阅校准等可以相接的部位。 | 按库中定义、应用调用、学习者实际接触、可观察学习结果逐层复查。六周蓝图与 180 天总计划对画布内容、公开试用和自动优化的时点有实质冲突。 |
| 04 LearnHarness 研究、两产品对照、改进手册（三份 HTML） | 侧边追问、思路输入、段内回忆都可以在一堂课里观察，能转化成小试验。 | 项目文档说明交互机制，星标衡量开发者关注。评判学习迁移另需真人新题。早期对照稿建议继续整仓 AGPL，与后来已批准的双仓许可决定分开理解。[LearnHarness][lh] · [许可决定][adr] |

两处排期尤其值得分开。03 创新蓝图把自动优化放在第 5–6 周，02 总计划改到第 91–180 天且要求 300 名活跃用户。两处都以“八个经纬能力”作验收，新增名单却一处侧重错因时间线与复测，一处侧重函数、向量和写作画布。下文以学生需要解决的问题排列候选项，舍弃组件数和人数触发器。

这四组使用了不少相同论文、代码与预测。两篇蓝图反复引用同一个数字，证据仍只有一份。以下核对以原包指定的 `03e9b3de749ff67662ea6ea1a865841d8a0f5afa` 为准，11 月 26 日远端发布分支和集成分支均指向它。本地工作区在较早的 `b51cde03` 并有未提交改动，因此直接读取提交对象。项目状态页在 11 月 25 日记载最近发布交接为 `7ff0ee5a / 0107`，明确注明未现场回读。代码可用性、线上开关与真人成效各有自己的证据来源。[固定提交][revision] · [项目状态][status]

## 二、几项足以改写路线图的源码事实

| 原稿判断 | 固定提交中的证据 | 决策影响 |
| --- | --- | --- |
| 经纬只有三个原语，先扩到八个 | 包内 V3 注册表有 **2 个标准能力 + 3 个规则见证 + 1 个提案差异，共 6 个**。Opening 聊天展示宿主注册的是两个标准能力和应用自己的 `matrix-transform@1`。注册、提供渲染器、由实际消息触发又是三步。[包注册表][jw] · [四个扩展][witness] · [宿主][jhost] | 先选一个学生能用上的反例，沿着生成、宿主渲染、文本降级走完。展示“此输入给出了一个反例”或“这段解释出自教材第几页”。单凭 `host` 来源给整段输出盖正确章，会把来源可信与论证有效混为一谈。[来源校验][decide] |
| 删除强制信心表单，停笔七秒后自动推断信心 | `ConfidenceChoice` 在对应 Span 作答路径可选、可取消，提交时仅在已选择的情况下附带自评。原稿所引实验测的是按键按下至松开的时长，任务包括知觉判断和城市人口比较。[自评控件][confidence] · [提交路径][span] · [按键实验][rd] | 保留学生主动说“卡在这里”的入口。没有自评就留空。输入法选词、阅读辅助、在纸上演算都会改变停顿。这项实验没有给出用停顿给个人打“过度自信”标签的依据。 |
| 地图需从局部 40 项推荐改成全课，并重建统一入口 | `/opening/map` 已进入 `AssetGraphWorkspace`。考前挑题器迭代 `snapshot.requirements`，总量来自 `snapshot.summary.total`，建议时长为 15 分钟。[地图入口][map] · [挑题器][picker] | 保留自由摆放。下次验证一个真实任务，例如拖动节点、查回讲义，再回到同一位置，核对课程要求覆盖的分母。截图中的可见节点数不能回答这个问题。 |
| 840 行导师文件意味着尚无分室，应直接改 Web SSE | 文件确有 840 行，已有教学、后勤及解析队列归属与端口白名单。它还协调预算、流式封存、作业租约及计时。角色名和类型约束不能证明线上数据库账号的实际权限。[角色][worker] · [端口][ports] · [导师入口][turn] | 先分开测入队等待、上下文准备、供应商首段、首个学生可用的反馈、结束确认，并区分冷热请求。若等待主要来自模型，改队列对尾延迟的帮助有限。未来的快捷路径也要保留原有授权、费用幂等和未知结算语义。 |
| `/try` 需要从零开放三轨，随后即可测掌握 | 源码默认允许公开挑战，环境变量可关闭。现有三道分别是极限、反常积分、矩阵，按预置的错步和理由判定。公开挑战有登录后的易错点交接。三道覆盖两个学科，尚不能据此称已实现 408 轨或任意证明批改。[入口开关][access] · [挑战与判定][try] · [交接][handoff] | 先观察陌生人能否说清为何某一步错。公开题及已展示的参考答案只作体验，正式验证另备未曝光的题。 |
| 合成学生可以驱动每周自动发布教学策略 | 768 幕来自 **16 个情境 × 6 类画像 × 8 个变体**。优化器有训练、开发、留出隔离及候选比较。这给出了可重复的策略回归素材，真人一周后的成绩仍须独立取得。[情境生成][sim] · [优化器][gepa] | 先用离线反例淘汰退化方案。若优化器和模拟学生共享“什么算好教学”的假设，两者都同意也可能一起错。真实留出题、人工看失败案例、受控试验各回答不同问题。 |
| 54 万行、零验收，所以先冻结全项目 | 113 个产品 SQL 迁移、Opening 下 29 个页面、导师文件 840 行可复核。原稿 3,384 的统计对象是所列模块，各行相加恰为这个数。仅该提交全树 Git 跟踪的 TS/TSX 就有 3,761 个，两个口径都含测试。状态页列了具体待验收能力，没有提供历来的真实用户数。[固定提交][revision] · [项目状态][status] | 工程数量用于估维护面。用学生在哪一步退出、哪项掌握判断缺少证据来定优先级。 |

**先整理公开分发边界。** 11 月 26 日匿名 GitHub 查询返回完整仓为公开。固定提交的根 LICENSE 与 README 写 AGPL，根 manifest 写 `UNLICENSED`。ADR 在 11 月 20 日批准私有主仓与 Apache 社区版分别许可，较细的引擎边界仍带提案状态。优先梳理已经公开的版本、第三方代码、贡献权利和未来可导出的具体内容。GNU AGPL 第 2 节规定，已依该许可授予的权利在满足条款条件时不可撤销。GitHub 说明公有仓转私有后已有公开 fork 仍保留。各文件适用什么授权取决于其权利和分发历史，改一个字段解决不了这个问题。[仓库][repo] · [根许可][license] · [根 manifest][manifest] · [README][readme] · [ADR][adr] · [GNU 原文][gnu] · [GitHub 规则][forks]

## 三、哪些教育研究真的改变产品选择

| 证据 | 作者实际比较了什么 | 我会怎样据此改变设计 |
| --- | --- | --- |
| Bastani 等，PNAS，2025 | 土耳其高中数学随机试验。相对对照组，GPT Base 组练习成绩高 48%，撤掉工具后的考试低 17%。在 0–1 评分上后者约为低 0.054。教师参与设计的 GPT Tutor 组练习高 127%，独立考试与对照组无显著差异。[原论文][bastani] | 分开保存带帮助练习和独立新题。论文中的相对百分数不能直接相减得到个人“支架水分率”，也不能推出固定提示额度会提高成绩。 |
| Kestin 等，Scientific Reports，2025。Contractor 与 Reyes，IZA 工作论文，2026 | 前者是大学物理两堂课、194 名符合纳入条件的学生，线性模型的即时后测效应量为 0.63。后者让本科生学习陌生主题并写文章，安排当场及一周后的独立测验。即时知识测验提高 0.27 SD，一周后仍见收益，独立写作的风格和相关性有所改善。[物理实验][kestin] · [写作实验][writing] | 有些帮助可以促进学习。读写时容许按需解释、修改作品。若要声称写作能力提升，下一次给新材料，让学生自己写。按使用方式划分的事后差异仍可能包含学习者原有差异。 |
| Oreopoulos 与 Low，NBER 工作论文，2026 | 田纳西州 18 所初中、两年整群试验。分配到 Khan Academy 加 Khanmigo 的日常数学补救方案，年成绩增益约 0.06–0.08 SD。学生在做错的练习场次中使用导师的中位比例约 17%。随机分配的对象是整套方案。[原论文][khan] | 统计学生卡住以后是否在合适时刻得到帮助。仅凭这项研究无法分离侧栏设计、AI 本身和平台练习的独立贡献。 |
| Northcutt 等，StudentBench，2026 年预印本 | 2,383 名参与者，任务为 GRE。定量场次中，较快回复、更多学生消息、更多正确练习、较大增益之间呈相关。作者没有将延迟随机分配到 800 毫秒两侧。[原论文][studentbench] | 800 毫秒可作为待测的体验预算。先问学生多久拿到可行动的信息，再问是否影响学习。消息多也可能表示解释不清。 |
| Chi 与 Wylie。随后 Tithi 等的逻辑导师实验 | ICAP 提出认知参与方式的排序假设。原稿给 2014 年理论挂上的 arXiv:2602.16806 实为另一组作者 2026 年的研究，155 名本科生中，找错例对先验较高者更有利，补步骤例对先验较低者更有利。[理论原文][icap] · [原稿实际所链实验][worked] | 可以让学生选“看一个例子”或“让我找错”。固定每升一级提高 8%–10%、依倒计时强制切教学法，都超出了证据。启发是否生效，看下一次学生能解释什么。 |
| Puech 等的 StratL 与 Sinha、Kapur 的生产性失败元分析 | StratL 现场研究有 17 名新加坡高中生，关键观测是导师遵循策略、学生生成的表征与解法。0.87 来自另一项元分析对发表偏差调整后的估计。那项元分析 53 个研究、166 个比较的概念知识与迁移汇总 Hedges’ g 为 0.36，95% 区间 0.20–0.51。[StratL][stratl] · [元分析原文][pf] | 先让有起点的人尝试，再由教学反馈比较不同解法。为入门者备可进入的例题。不能把引用的效应量填进 AIstudy 的收益目标。 |
| Macina 等的教师对话研究。Butler 的延迟迁移实验 | 可追溯的“45% 对话出错”来自特定语言教学对话与模型分析，分母是会话。将它改述成开放数学批改的逐步错误率会错置任务和分母。Butler 在读文实验中，一周后用原题、同领域新推理题和跨领域新推理题区分保持与迁移。[对话论文][macina] · [迁移实验][butler] | 数学评阅应建立自己的漏判、误判、弃判分母。若想评价迁移，用题目的变化来定义迁移距离。把数字换一下，通常只支持同一技能的近距离验证。 |

另一个更接近本产品的对照来自 6,000 多名初中生的 NUMI 随机试验。AI 帮助了错题后的再次作答。一周后，较有希望的信号只集中在掌握学习条件下已练过的一项材料，统计证据也较弱。学生很快纠正同一道题，足以说明反馈有即时用途，仍然值得为换了表征的新题另留一次观察。[NUMI 工作论文][numi]

Takahashi 与 Uesaka 的 2026 年系统综述发现，同时把“先探索”和“先讲解”两种教学方案都设计充分的比较很少。一个公平的对照组也应有好例题和需要理解的练习。让对照组只看答案，会夸大新方法的收益。[系统综述原文][pfbalance]

在理论层面，我会改写原稿的五条判断。**负荷**用“学生是否把时间用在有价值的活动上”来观察，例如减少找讲义的时间，保留自行尝试和回顾理由的时间。**帮助强度**按具体任务记录，是否泄露关键关系取决于题目和此前见过的内容。**判定**限定规则适用域，开放证明和写作允许多种有效答案、人工复核与弃判。**延迟检验**服务于保持与迁移的声明，创作、找回资料和自由探索有各自的完成标准。**群体优化**先保留“其他解释”和学生更正，再用独立样本看错因假设能否预测下一题。原稿的“每个节点有 3–7 个错因”“G4 将达 1.10–1.65 SD”可作为待挑战的设想，尚无本产品数据支持。[ICAP][icap] · [迁移实验][butler] · [卡带证据资格][evidence]

数学证明器、驾驶仿真和软件测试给教育的启发，是给每次判断说清适用条件。这种类比有适用范围。反例可由规则当场重复验证，学生为何犯错却是潜在解释，而且询问本身会改变学生的知识。由此推不出唯一架构。学生可以分别带走自己的作品、有出处的解释，以及在明确条件下取得的一次作答证据。[规则见证][witness] · [课程证据][evidence]

在对标产品上，我会从 **LearnHarness** 借“直接在原文旁追问”和“写下自己卡在哪一步”，它会给侧聊一份学习者已能看到的课文，滤去未完成题的答案键。即便如此，解释仍可能点出解题方法。从 **Orbit** 借可在原文旁自选回忆题，从 **Math Academy** 借高阶题确实练到子技能时的复习安排。一般先修关系缺少“本题此步骤确已练到”的信息。AIstudy 现有 FIRe 代码也要求 `covered`、`stepPassed` 等条件，累计的是有界隐式信用，同时排除有强制复测或近期遗忘的目标。把这些变化先用于比较选题效果，正式复测单独取证。**DeepTutor** 的 10.8% 是带模拟学生的个性化基准指标，适合借来找交互缺陷。[侧聊架构][lharch] · [Orbit][orbit] · [FIRe 方法][mathacademy] · [AIstudy 信用条件][fire] · [TutorBench][deeptutor]

Duolingo 的 Smart Tips 示范了怎样在一个已识别的错误之后给短解释，可与“让学生自己解释错误”的路径做对照。讲义改版或学习者更正误解时，可以借鉴 Graphiti 的时间记录追溯历史。对 AIstudy，验收的问题是学生能否指出“系统为何改了对我的判断”，并查回当时那份作答。[Duolingo 产品说明][smarttips] · [Graphiti 项目说明][graphiti]

## 四、一个学生怎样走完这条路径

以线性代数为例。现有公开题问 `AB = AC` 时能否消去左侧矩阵。学生可能正确地选出错误步骤，却只能说出“老师说矩阵不能除”。这份回答提示教师接着问，哪个信息在映射后消失了。它还不足以说明他理解了单射。[公开示例][try]

1. **第一次接触。** 学生先选错步，也可以直接要例子。反馈可以让他比较两个输入。对角矩阵 `diag(1,0)` 把 `(0,0)` 和 `(0,1)` 变成同一个输出。先预测再揭示结果。学生若能指出“第二个分量丢了”，就保存他自己的表述与出处，供以后接着读。若只想看看，也能结束。
2. **日常使用。** 在地图上连起“核”“单射”“左消去”三个概念，保留学生自己摆放的位置。一周后讲义换版，应能找回当时的笔记和引用，另指出新版本改了哪处定义。学生不愿再测，查回自己那段解释依然有用。课程版的价值可由能否找回原页、恢复工作的时间和下次是否主动沿用笔记来检验。[地图][map] · [覆盖版本][coverage]
3. **独立验证。** 学生明确选择后，从有版本的课程活动取得合格基线。匿名挑战的答题回执不能代替它。正式协议以可信提交时间和记录时间中较晚者为准，在其后 **72 小时至 14 天**有效。拟议研究在第 7 天左右给一道未公开、换了表达形式的题，例如从“能否消去矩阵”转为判断一套测量能否区分所有输入，要求给反例或说明充分条件。这只是命题示意，公开过的例子应另换留出题。报告清楚说明只验证了哪个技能、换了哪些条件。[正式安排][schedule] · [判定][outcome]
4. **不同结果有不同价值。** 独立做对并解释限制，记录这个题族和版本的一次成功。看到提示后答对，记录他在哪个提示之后会做。写出另一种正确证明而规则无从判定，保留原作与待复核状态。若两种错因在一道题上产生同样回答，这道探针无法区分二者。即使预先能区分两种模型，学生也可能走了第三条路。允许他更正解释。单个反例可以推翻全称命题，却不能据此确诊一个人的稳定错因。[探针定义][probe] · [证据资格][evidence] · [符号核验][symbolic]

**同一套底座还需要经得起两种完全不同的使用。** 自由写作者可以把一段文献拆成“作者主张、支持证据、我的异议”，只采纳 AI 建议中的一句。第二天从原段继续，能指出哪句话是自己的。验收看原稿、采纳与引文是否可以找回。学期中的学生说“今晚只剩 15 分钟”，系统应保留这个时间事实，给出可拒绝的改排草案。若目标空档已被占用，学生重新选择时不必再陈述一次，也不应把正式复测塞到窗口前。可在这两种情境观察实际节省的找回与重排时间。[产品约定][prd] · [课程复测时间][schedule]

**提示从何时算起。** 对这道题，页边出现“检查映射是不是单射”，已经把关键桥梁告诉学生。提示放在侧聊、以浅灰字显示、没有按 Tab，都不会把信息从学生记忆里收回来。只读数据库权限可以限制系统读了什么，无法限制学生从一句平常的定义里推断出什么。[提示放行][release] · [客户端确认][ack]

| 发生了什么 | 建议记录与学生界面 |
| --- | --- |
| 内容只在服务端备好，尚未放行 | 允许保留密封候选。自测时可展示“需要提示”这个中性入口，不提前显示提示正文。 |
| 针对本题的提示已放行，或已经可见，学生没有采纳 | 用已有放行事实记录相关帮助。不猜测学生一定看懂。若网络确认丢失，保留已放行的保守判断。采纳另记为编辑行为。 |
| 一般资料、出处或导航与本要求无关 | 正常探索，保留出处，无须整个课程降级。若同一段材料直接揭示当前题关键关系，按相关暴露处理。关联无法确认，显示证据不足。 |
| 等待期间做了另一课程要求下的综合题 | 当前间隔练习查询以课程加顶层 `requirement_key` 为主。同一技能在另一要求的小题里出现时可能漏记。已有综合题首呈时的 `partSnapshot / partRequirements` 可用于核对。历史映射缺失须保留未知。这里只识别了查询口径风险，未据此推断线上已有误记。[间隔查询][interval] · [综合题快照][part] |

把帮助记录清楚，不应让学生害怕求助。练习中可以直接看完整解释。选择验证的人也可随时转回学习，界面说明“这次看过提示，可另约一次新题”。这里的“独立”限定为本次可记录的条件，平台看不见的线下帮助不能被包装成受监考的证明。学生可以更正记录，探索笔记、停顿或尚未表达完的想法无需自动发展为长期画像。[现有放行回执][release] · [产品约定][prd]

## 五、怎样判断值得继续投资

**先问学生是否愿意回来，再问回来学到了什么。** 以下是建议的研究顺序。每一阶段都可以得出缩小范围、换教学方式或结束该方向的结论。

| 阶段 | 工作与对照 | 能据此决定什么 |
| --- | --- | --- |
| 第 1–2 周，整理一个可用样例 | 只取一个明确技能。教研者写清可接受的不同解法、常见但可区分的误解、适用域和独立留出题。用少量自愿学生观察他们首次提交、要解释和回到笔记的过程。探索者另做一次无课程的读写任务。 | 找不回原文先改出处和恢复。第一题读不懂先改题面。后台判对但学生说不出依据先改反馈。这个阶段可以交出演示和失败样例。 |
| 第 3–6 周，比较一种教学改变 | 在同一类大学学习者中，按前测分层，以学生为单位随机分到“相同材料与练习时长、一次标准例解”或“先预测，再看针对性反例并解释”。两组均可求助，对等回访。预先固定主终点为第 7 天未见题上独立解释的得分，盲评同一量规。将题面、讲义和判定版本钉在当批研究内。记录组别、题族、时间、帮助与缺失原因。 | 小试先估计回访、题目难度、评分分歧和负担。正式比较所需人数按值得在产品上采用的最小差异、方差、聚类和流失另算。原稿“50 人、提升 25%”缺少这些前提。 |
| 第 7–12 周，检验可迁移性 | 若前一轮值得继续，换一个不同题族或学科重复保留比较。对写作让两名评阅者盲看新材料下独立写成的论证。在学期任务中，另测次日找回出处和跨周继续创作。 | 数学题改善只支持相应题族。写作价值、学期留存和组间学业收益分别报告。若学生愿意读写却不愿定期考试，保留自主工作区并缩小正式测量入口。 |
| 第 3–6 个月，决定扩展范围 | 先验证教师能否稳定复核、现有入口是否能承受真实调用、学生或机构是否愿意续用。自动生成卡带先交人审，再与当前教学材料做盲比。随时能回到旧版本。 | 当题目质量、独立收益、教研投入与续用同时有依据，再决定第二个旗舰学科、更多画布或机构产品。原稿的“满 300 人”“连续四周零回滚”都不自动证明教学有效。 |

作为教研试验，可把开题判断、给出有效反例、解释一般条件分别按预先写明的量规评分，并准备不依赖标准措辞的等价答案。把观察过的练习题与未见过的迁移题分开。两组练习结束后才开始计算研究回访间隔，教学阶段允许的支持按组记录。正式试验无法取得产品所需的合格基线时，可保留研究结果并标明条件，正式课程记录仍遵守其原协议。[课程基线][schedule] · [迁移实验][butler]

**报告里要留住没有回来的学生。** 招募数、随机分配数、收到回访数、有效作答数和无法判定数逐组列出。正式主分析按原分组。缺失终点说明处理方法，并给出不同缺失假设下的区间。额外报告“按期得到可核验独立成功的人数 / 所有分配人数”，它反映产品触达与学习的合成结果。再报告有合格答卷者的表现，说明选择偏差。两组难度、提醒和评阅规则相同，评阅者看不到组别。保留弃判和人工分歧。若允许随时求助，预先约定独立首答的截点，以后请求帮助的学生仍留在原组，不能事后剔除。[整群试验实例][khan] · [延迟独立作答实例][writing]

**原稿三个指标各有一个反例。**

| 原指标 | 会把产品带偏的情形 | 改成可解释的观测 |
| --- | --- | --- |
| SIG，辅助成绩减延迟独立成绩 | 两项都从 70% 跌至 30% 时，差可以始终为零。两题难度和作答人群不同也会制造差距。 | 并列呈现同一队列两次的绝对水平、题族、帮助、时间、人数与不确定性。组间比较用同一独立终点。 |
| LGLB，每泄露一比特的学习增长 | 工程预算接收的是候选分支的 `worstBranchBits`。侧聊若被默认记零，分母过小就能“优化”出任意大的比值。 | 在固定题族比较不同帮助方式的放行率、关键步骤暴露率及随后独立表现。现有 1.5 是特定模式的代码上限，放行正值时帮助状态已可从 pure 转为 scaffolded。实验不必假定每个学生有同样的信息阈值。[预算实现][bits] |
| GYR，每小时消除的复习债务及预测提升 | 把复习任务删掉就能减少“债务”，调预测器也能改变分数下界。两者都可以发生在学生什么也没学会的时候。 | 分别统计实际学习分钟、独立新题表现、复习次数及被压缩后遗忘的机会。预测准确性另用留出记录检验，训练组和评测组按学习者及题族分开。[影子比较][shadow] · [考试预测校准][cqr] |

**十份金标能找出问题，不能支撑“误判率低于 5%”的总体宣称。** 假设十个样本相互独立、均来自所声称的目标总体，且全部零错，误判概率的单侧 95% 精确上界仍是 `1 − 0.05^(1/10) = 25.89%`。在同一理想假设下至少要 59 个零错样本，上界才低于 5%。如果说的是“错答被判对”，分母须是经人工确认的错答。这 59 个也不能替代按学科、手写识别、模型版本和高低分端的校准。复用现有评估区分误判方向、覆盖与弃判。主观量规还检查尾部偏差、一致性与文字灌水。项目里 D7 是人工校准事项的编号，与本文试验的“第 7 天复测”是两回事。[评阅统计][grading] · [量规门控][calibration] · [主观判分接线][rubric] · [项目待办][status]

![十个独立错答样本零误判时，误判率的单侧 95% 上界是 25.9%。五十九个时约为 4.95%。](2026-11-26-zero-error-upper-bound.png)

## 六、把十年预测改成能做决定的情景

三家机构给出的确实是不同预测。Global Market Insights 估计 2035 年全球 AI 教育市场为 **483 亿美元**，Grand View Research 估计 2033 年为 **572 亿美元**，IMARC 估计 2034 年为 **796 亿美元**。它们的报告年份、分类和建模方法不同，覆盖学校、企业和服务支出。直接拼成一个统计置信区间或推出某类产品 2035 年占 62%，缺少推导基础。NACE 所报的 GPA 筛选从 73% 到 42% 是 2019 与 2026 届雇主问卷结果，不能据此外推 30%–45% 的岗位会采购学习证明。[GMI 原报告][gmi] · [GVR 原报告][gvr] · [IMARC 原报告][imarc] · [NACE 调查][nace]

| 如果未来出现这种情况 | 早期可观察信号 | AIstudy 值得投入的方向 |
| --- | --- | --- |
| 通用助手使解释和出题趋近免费 | 学生愿意试一次，遇到下一份讲义仍回到通用聊天。公开挑战完成者很少主动保存或回来。 | 检验跨周找回自己原稿、出处和疑问是否值得单独付费。若也很少复用，缩小一次性试用投入。 |
| 特定课程愿为可验证反馈付费 | 教师愿意复核一组题、学生愿意回来做新题，且隔批学员的独立结果仍可解释。 | 扩同一课程的覆盖，实际记录每个可用题族的维护与人工复核工时。 |
| 机构愿意采购并采用学习证明 | 能说清谁决定采购、目的是提供教学反馈还是作选拔，愿意试点付款，学习者可审阅和控制分享范围。 | 教学反馈可先行。外部资格认定另需身份、效度、公平性和争议处理。在此之前让学生选择导出自己的作品及其上下文即可。 |

原稿给出了一组可以重算的收入假设。国内个人月订阅 19 元、900 人，机构 50 家、每家每月 799–1,999 元。在全部足额按月支付的假设下，合计月经常性收入为 **57,050–117,050 元**。达到 10 万元，机构平均实收至少约 **1,658 元/月**。年费折扣、流失和退款会影响实收，获客与服务支出还会影响贡献利润。首个商业试验可以只追踪一批到期愿意续费的用户以及帮助他们所花的工时。把模型、OCR、存储、支付、退款和可归属的内容维护都列账，再估算每个付费队列的贡献。“一次答题不调用模型”和“每位活跃学生服务成本为零”是两种核算口径。

算力成本也有两个不同的计量单位。Epoch AI 估计到达给定基准表现的价格在其观察期内平均每季度下降约 47%。Gartner 则预测到 2028 年单个代理工作流的推理成本会升至原来的五倍以上。两者都没有测过 AIstudy 每个学生 28 天发起多少次解析、提示或复核。按真实调用量、缓存比例和使用强度列出中位及高用量用户的服务成本，再讨论原稿的单生价格目标。[Epoch 原研究][epoch] · [Gartner 原预测][gartner]

### 我的优先顺序

如果替换 SenseWeave，可先用一段含公式和引文的回答核对跨图文选取、回到原页及恢复纯文本三件事，再决定删除范围。学生能准确摘回原句，比换用哪个包更能判断迁移是否成功。[原有呈现决定][sense] · [原文渲染入口][learningprose]

**先投入**矩阵这一课的首错反馈、可以自由求助的学习体验、可靠的帮助记录，以及第 7 天的独立新题。同期用一个无需建课的读写任务检验能否找回成果。**有条件投入**一项已存在的经纬规则见证、同一课程的第二个题族、教师复核和轻量收费验证。**等前面有结果再决定**五套动态画布、通用双层 SuperAgent、新的直连 SSE、全自动发布卡带及面向招聘的认知证明。若多数人只愿保存解释，下轮优先做阅读与恢复。若他们愿意回来却仍不会迁移，先改教法和题，而不把钱投入更多入口。

---

**核对范围。** 读取总目录与四组共 11 个文件，包括六份 HTML 的可见文章内容。按上述精确提交复核关键实现和状态记录。本次从该提交直接取出原始 TypeScript，独立运行公开挑战判定（三题各一组正确和错误选择）以及课程复测结果函数（六种合成情形，分别返回通过、受助、证据不足、版本不明时证据不足、未通过与过期），两组断言均通过。这个检查覆盖纯函数。数据库事务、生产权限、浏览器交互、真人学习成效、商业转化仍各需实际证据。本文给出的教学活动、价格演算与试验日程均为研究建议。原包所列动图、生成式插画和趋势示意只作为原稿表达，未作为独立证据。

[prd]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/docs/product/PRD.md#L11-L45
[try]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/public-try/challenges.ts#L1-L55
[spi]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/cartridges/types.ts#L3-L14
[lh]: https://github.com/amosblomqvist/learnharness/tree/v0.7.0
[adr]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/docs/decisions/ADR-v3-open-core-and-engine-boundaries.md#L163-L176
[revision]: https://github.com/Xhhemoing/study-assistant-opening/tree/03e9b3de749ff67662ea6ea1a865841d8a0f5afa
[status]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/docs/STATUS.md#L5-L29
[jw]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/jingwei/src/capabilities/index.ts#L17-L25
[witness]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/jingwei/src/capabilities/rule-witness.ts#L38-L49
[jhost]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/jingwei-host.ts#L5-L10
[decide]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/jingwei/src/decide.ts#L55-L92
[confidence]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/study-session/confidence-choice.tsx#L11-L19
[span]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/study-session/adapters/span.ts#L413-L420
[rd]: https://pmc.ncbi.nlm.nih.gov/articles/PMC13389500/
[map]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/app/%28opening%29/opening/map/page.tsx#L53-L68
[picker]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/asset-graph/asset-graph-exam-picker.ts#L77-L158
[worker]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/worker/src/runtime/worker-role.ts#L10-L42
[ports]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/worker/src/chambers/chamber-ports.ts#L7-L25
[turn]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/worker/src/jobs/tutor-turn.ts
[access]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/access-policy.ts#L10-L15
[handoff]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/public-try/v3-try-misconception-handoff.ts#L40-L61
[sim]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/stage0-simulator/episodes.ts#L10-L16
[gepa]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/ai/src/cartridge-compiler/gepa-optimizer.ts#L460-L485
[repo]: https://github.com/Xhhemoing/study-assistant-opening
[license]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/LICENSE
[manifest]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/package.json#L1-L7
[readme]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/README.md#L74-L76
[gnu]: https://spdx.org/licenses/AGPL-3.0-only.html
[forks]: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility#making-a-repository-private
[bastani]: https://doi.org/10.1073/pnas.2422633122
[kestin]: https://pubmed.ncbi.nlm.nih.gov/40537565/
[writing]: https://www.iza.org/publications/dp/18792/experimental-evidence-on-the-learning-impact-of-generative-ai
[khan]: https://doi.org/10.3386/w35620
[studentbench]: https://arxiv.org/abs/2609.28470v2
[icap]: https://csi.asu.edu/wp-content/uploads/2018/01/ChiWylie2014ICAP.pdf
[worked]: https://arxiv.org/abs/2602.16806
[stratl]: https://arxiv.org/abs/2410.03781v2
[pf]: https://doi.org/10.3102/00346543211019105
[macina]: https://aclanthology.org/2023.eacl-main.173/
[butler]: https://pubmed.ncbi.nlm.nih.gov/20804289/
[numi]: https://edworkingpapers.com/ai26-1552
[pfbalance]: https://doi.org/10.1007/s10648-026-10226-4
[evidence]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/cartridges/evidence-gate.ts#L90-L116
[lharch]: https://github.com/amosblomqvist/learnharness/blob/v0.7.0/docs/architecture.md
[orbit]: https://github.com/andymatuschak/orbit
[mathacademy]: https://www.justinmath.com/individualized-spaced-repetition-in-hierarchical-knowledge-structures/
[fire]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/epistemic/fire-credit.ts#L64-L88
[deeptutor]: https://arxiv.org/abs/2604.26962v3
[smarttips]: https://blog.duolingo.com/duolingo-grammar-skills-improvements-2021/
[graphiti]: https://github.com/getzep/graphiti/blob/main/README.md
[coverage]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-knowledge-snapshot.ts#L21-L35
[schedule]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-course-route-retest.ts#L37-L64
[outcome]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/course-route-retest.ts#L2-L13
[probe]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/cartridges/probe-definition.ts#L70-L95
[symbolic]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/symbolic-answer-bridge.ts#L451-L500
[release]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-study-exposure.ts#L92-L128
[ack]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/assistant/study-exposure-ack.ts#L1-L12
[interval]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-course-route-retest-state.ts#L64-L88
[part]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-exam-integration-attempts.ts#L34-L45
[bits]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/ai/src/tutor-graph/min-entropy-budget.ts#L103-L166
[shadow]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/learner-shadow-predictions.ts#L9-L42
[cqr]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/exam-forecast/cqr-calibration.ts#L192-L237
[grading]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/ai/src/opening/grading-evaluation.ts#L45-L98
[calibration]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/ai/src/rubric-calibration/calibration-gate.ts#L90-L112
[rubric]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/ai/src/opening/rubric-grading-bridge.ts#L45-L91
[gmi]: https://www.gminsights.com/industry-analysis/artificial-intelligence-ai-in-education-market
[gvr]: https://www.grandviewresearch.com/industry-analysis/artificial-intelligence-ai-education-market-report
[imarc]: https://www.imarcgroup.com/ai-in-education-market
[nace]: https://www.naceweb.org/about-us/press/2026/skills-based-hiring-grows-but-college-students-dont-fully-understand-it
[epoch]: https://epoch.ai/publications/the-plunging-price-of-thought
[gartner]: https://www.gartner.com/en/newsroom/press-releases/2026-08-17-gartner-predicts-ai-inference-costs-per-agentic-workflow-will-increase-more-than-fivefold-through-2028
[sense]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/docs/decisions/ADR-015-senseweave-chat-fragments.md
[learningprose]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/assistant/learning-prose.tsx
