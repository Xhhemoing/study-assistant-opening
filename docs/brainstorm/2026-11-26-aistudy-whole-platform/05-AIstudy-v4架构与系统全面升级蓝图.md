# AIstudy v4.5 架构与系统升级蓝图

> 本版合并 v4.5 包的四轮研讨和 11 月 27 日对研究、学生入口与数据库约束的核查。下表中的“已有”均指 Git 提交 `03e9b3de749ff67662ea6ea1a865841d8a0f5afa`，后续路线为设计提案。学生侧的理由见学习观，算法、资料处理和试点细节见专论。[学习观](04-最新AI+learn学习观.md) · [研究与实施指引](06-从真实学习到产品取舍.md) · [v4.5 四项研讨](07-v4.5全学科认知与异构资料.md)

---

## 一、从哪些已有入口接着做

11 月 25 日的主干已有图谱、作答修订、写作恢复、导师回合、符号判定与复习能力。下面按实际用户动作说明缺口。有关部署的最近交接记录见项目 STATUS，本轮依据是合并后的代码。[项目状态][status]

| 用户任务 | 主干可核实的行为 | v4 候选与决定依据 |
|---|---|---|
| 写笔记、问导师后继续练习 | 0109 在 12 张表的指定行变更上设置历史失效标记。导师完成时写入回复文本也有相应触发条件。已有覆盖行一旦失效，此协议中的扫描无法复原；旧工作区没有自动补建起点。 | 隔离验证通用精确算术供应。线代另按专项历史选题，分别检查普通练习、未知和题池耗尽。[迁移][migration] · [扫描][scan] · [算术][selection] · [线代][span] |
| 从上次的学习意图继续 | 现有续学和无课程写作可复用；空课程、无写作目标、已有草稿、已有课程有不同入口。[活动恢复][resume] | 分别走查三种返回路径，能恢复原活动就复用。导航合并以真实找回失败为依据。 |
| 做题中途改看帮助 | 导师适配层对 `exam_help` 走 `pure` 短路，其余练习走 `practice`，每回合按模式建预算。代码里的 1.5 bit 和 72 小时不能推出全局持续禁言。[导师适配][tutor] | 核对学习者点到的具体入口，测试保留草稿、记录已发放的帮助、继续普通练习。 |
| 把短文交给另一个人 | Markdown 导出启用答案脱敏，读取文档关系但在损失清单中报告省略。当前服务不会把这些关系自动输出为可读出处。[导出服务][export] | 先给有权分发且可定位的引文附版本和页段。无权分享或版本缺失时，明确范围，避免带出私稿或题底。 |
| 看懂数学反馈 | 后端已有符号判定，前端有经纬注册与线代专项组件。单题判对、能复算一个反例、会解释原因是三个不同结果。 | 选一个能由学生亲自复算的反例，测试来自判定结果的参数、键盘操作及上下文切换，再考虑更多组件。 |
| 对开放问题求反馈 | 现有校准量规有具体学科锚点。停滞判定公式把重复失败与多个信号组合，停留时长单独不足以触发。[停滞规则][wheel] | 先用一份中文论证进行双人盲评，比较有依据的建议和应当弃判的样本。慢速输入、读屏及休息均不构成心理判断。 |
| 问为什么、回到记录、提出更正 | 普通进展卡已有记录数与建议，单题状态说明在诊断设置内。修订表单要求填写原因。助手及申诉回执生成 `?tab=records`，所核主干把这个值落到概览。[单题面板][panel] · [回执][receipt] · [课程标签][tabs] | 首批让普通学生查看单条作答依据，同时兼容旧回执到进展页。精确定位具体作答、回到原版讲义和更正后的同屏更新接着做。 |
| 与教师分享指定作品 | 分享卡与私稿不同，教师定向收取、勘误和撤回在线访问仍是独立需求。 | 先让教师试着重用一份任务，比较第一次和第二次净工时，再决定投入多少协作功能。 |
| 用同一张卡准备考试和长期复习 | 卡片评分可缩短下次到期时间。冲刺预算页还会根据周分钟、课表与已占时段预估现有待办。 | 先量出同一要求在建议队列里反复出现的次数、预计分钟与实际花时，再试“本轮已过目”。[评分][grade] · [调度][scheduler] · [预算预览](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/exam-sprint/sprint-budget-service.ts#L18) |
| 从一份扫描讲义找回公式出处 | 解析器的本地 OCR 默认关闭，提供配置模型后的可选路径。Worker 已有按页视觉识别；来源还有用途及隐私检查。 | 新资料优先读原生文本。高难页在获准后送云端，返回版本、物理页与区域。用原有材料测手工回源、错识和全程成本，再安排退出可选本地路径。[解析器][parser] · [视觉识别][vision] · [来源用途][purpose] |

---

## 二、v4.5 的目标与约束

学习者可以用同一份带版本出处的资料备考、追问或创作，随时决定这一次是否需要独立检验。

### 五项目标

- **G1　跨活动续接。** 从错题转去追问，之后带着自己选定的原文继续写作。第 5 天观察邀请数、返回数和找回正确版本的人数，另记操作步数。
- **G2　自愿求助和验证。** 在普通练习中能随时问，转求助时保存草稿和发放记录。历史未知者可以继续学习。正式结果须符合本学科、题型和版本的条件。
- **G3　看懂与纠正判断。** 单题说明自己独立完成了什么、用了什么帮助或哪里尚待核对。开放任务给可引用的评语或交人复核。申诉沿用已有修订历史。
- **G4　作品可以交给别人核对。** 导出的选定版本带可读出处，私稿和未获许可的来源受原有权限保护。协作价值看读者能否回源，以及教师二次复用是否节省工时。
- **G5　同一份知识可用于不同期限。** 长期知识保留出处、修订和作者的判断。一门课的截止日、考纲权重和短期复习量由目标透镜管理。考后收起队列，给学生决定保留哪些作品与反例的入口。

### 实施约束

1. 版本和展示历史共同决定哪些证据可用。在课程、探索和创作中保留原出处；作者草稿可提出问题，经学科核实后才可提升为参照答案。
2. 学生可主动选择帮助；关键线索已放行而展示回执丢失时保留未知。通过其他活动看见同题或同族的解法，应交给原题型的曝光规则处理。
3. 确定性计算给可复算的见证，开放任务给有文本依据的学科评语，证据不足时说明限制。单次核对只说明该次表现。
4. 单题依据按需展开，课程级推断才展示样本范围和时间。修订追加保存，学生自报的帮助与线下练习有各自的证据来源。
5. 首批改动沿用模块化单体、现有授权和应用入口。导出仅附有权分发的资料。拓展存储、公开接口和多人协作之前，各用一个真实失败场景验证需要。[工程与试点顺序][guide]
6. 把资料版本、个人作品、作答记录和排期分别交给当前负责它的模块。允许手调支架与目标，记录当时的选择；当次活动如何计入独立、受助、延迟或迁移证据，仍由核验该任务的模块决定。图谱关系、模型预测和短期刷题次数都可用于提出建议。

**这条链怎样接起来。** 资料读取产生有版本的位置；学生从题卡、探索地图或编辑器选一个目标；教学端只取当前位置附近的概念、可用证据和本次允许的帮助。答题后，领域核验写明本次结果和帮助来源，学习者可更正或撤回。小结读取仍有效的证据，短期目标调整排期，作品导出再按接收者可获得的出处组装。源文件改版只使相应定位、教学清单或当期资格需要复核。含历史证据的旧作品在仍获准时应能回到原版。

---

## 三、怎样判断架构需要调整

首期用现有模块完成单题说明、记录回访和带出处的作品。下表延续前版按职责分析系统的方法，给出重新划分模块之前应当遇到的具体问题。

| 现有职责 | 先用真实任务检查 | 值得进一步调整的条件 |
|---|---|---|
| 资料、图谱与创作 | 从同一份讲义的两版各选一段，保存疑问，导出有权分享的作品。 | 读者反复无法定位对应版本，先修复断开的引用，再判断资料与作品之间需要什么接口。 |
| 课程、教学与推荐 | 从课堂作答查看帮助、核对原因、纠正原判，再从建议回到记录。 | 两个入口对同一条有效记录给出矛盾结论时，沿现有领域判断和修订链统一解释。 |
| 模型回复与确定性核对 | 对一对具体矩阵生成可复算的理由，再读一份有独立见解的史料作答。 | 模型覆盖了验算结果、向独立验证透露题底或把有依据的异解直接判错时，定位失误发生在哪个调用点。 |
| 导出、访问与协作 | 将选定版本交给另一位读者，核对能否回源；编辑原稿和撤回在线分享后再次检查。 | 若读者拿到私稿、题底或错误版本，先修正现有访问或导出路径，再讨论扩展格式及多人接口。 |

部署和队列继续沿用现有运行方式。只有在上述任务中找到了可重现的依赖或事务问题，才为相关部分另拟拆包方案。

---

## 四、八项系统升级与验收

### 升级 1：信息架构与跨模式无感流转（落地主张 2）
- **升级方法**：
  1. **先按三个意图检查导航。** 启用新版会话时，主导航已有今日、课程、探索、资料四项。先观察无课程的读者能否起步和返回。调整入口时给随文追问、建议复核和 AI 记忆管理保留可达路径，后两项目前在建议页。[主导航][nav] · [建议与记忆入口][suggestions]
  2. **从已有活动继续。** 优先检查 `today-resume-view.tsx`、既有写作恢复和 `resume-service.ts` 的调用者。观察未完练习、两条相冲突的出处、正在改写的稿子能否回到原处。先接已经有身份和版本的活动，发现无法表达的状态后再决定是否扩展接口。
  3. **三种模式原地升级/降级（零副本）**：
     - 探索 → 创作：选中两段冲突原文与疑问，一键“转为笔记草稿”原地进双栏编辑器；
     - 探索或创作转入课程时，带入所选出处与疑问，可由此生成普通练习。另作独立检验时，由相应题型的历史记录决定可否使用。
     - 做题时可以保存已有步骤，转去追问。普通练习记录给过的相关帮助。独立验证中要查看同题关键提示时，先说明本题将转为练习，再显示提示。无关追问照常，历史覆盖不足时保留未知。
  4. **考前时间由学生安排。** 复用已有的冲刺预算预览。它按单课周预算除以七估算待办，计入已确认占用，其他课尚未确认的待办可能争用同一小时。给定今晚 45 分钟，先扣掉 15 分钟已约时段，用剩余 30 分钟安排本人选择的必修缺口、错题或先修项，标明未排项目和理由。跨课程合计只用一次这 30 分钟。超时可提前收工，实际用时另记。详见升级 3 与四项研讨。
- **验收**：无课程使用者能直接写稿或追问，有课程的使用者能继续练习。隔几天回来，观察用了多久、是否找对原版本。30 秒或三步可作可用性走查目标，独立学习结果另测。

### 升级 2：统一资产、不可变来源锚点与单轨写作工作台（落地主张 1、2、5）
- **升级方法**：
  1. **采用已有来源定位。** 先复用资料 ID、明确版本和页、段落或媒体时间位置，打开对应版本再核对文本。遇到已删除或不再获准访问的资料，保留可说明的缺口；资料修订后仍可对照历史。出现现有定位无法区分的具体实例，再决定是否需要新的跨包表示。
  2. **让作者对着原文采纳建议。** 先保存作者手改的段落，再按最新版本核对拟替换的段落，通过已有的 `adopt_suggestion` 采纳。它在同一事务内写入新修订和这条 AI 建议的采纳时间、修订号。用“改第一段、采纳第二段、另一设备又改了第二段”检验草稿、冲突提示和采纳记录。未来若想一次保存并采纳，两项写入也要共同成功或回滚。是否合并页面取决于两个入口是否确实造成写作断点。[编辑器][editor] · [采纳建议][adopt] · [服务端采纳事务][adopt-tx]
  3. **保留自由画布和问题的实际含义。** 优先验证换设备后能否回到相同资料、两条矛盾依据与自己的问题。节点坐标表达个人排布；若布局暂存于本机，就如实说明。只有用户确实需要跨设备恢复排布时，才评估同步方案。
- **验收条件。** 作者能一边对照原文，一边决定怎样改这一段。换设备后仍能找回自己的问题和两处有权访问的出处。教材改版时优先打开当时引用的版本；若该版已删除或访问已撤回，保留作者的问题，说明引用缺口。

### 升级 3：按证据保护自愿的独立复测

**哪些作答可以解释，哪些题能够发出，是两个工程问题。** 指定提交从有效基线到本次开始之间，按同人、课程、要求检索其他已启动尝试，得到 `recordedIntervalPractice`。它能识别“中间开过练习”，无法由此推出对方做完或得到了帮助。已核实答错、受助、间隔练习与最后的独立通过分支有明确次序。读取还核基线有效头、要求版本与首次曝光，课程面板另有正式结果词表。[复测记录读取](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-course-route-retest-state.ts#L54) · [结果判定](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/opening/course-route-retest.ts#L3) · [课程标签](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/courses/course-route-panel.tsx#L47)

1. **本次回执先用原始作答和帮助事实。** 帮助、同题及题族历史、原作答的核对来源、在给定新资料下完成、最近有记录的相关练习和正式协议结果分别可读。“本次独立答对，周四有同要求练习，这次无法回答无再练保持问题”是完整结果。原字段继续服务旧读者，展示先组合已有事实；涉及新字段时核对契约、读取、课程聚合、旧回执与缺值样例。独立性证据不足就明说，有效的正确作答仍可回顾。更正、撤回或版本改变要重新解释它能支持的用途。
2. **精确算术先做有对照的隔离回放。** 用同一题池给每种写入单设一个新工作区，先完成扫描、证实有可用候选；另设无操作对照与迁移前旧区。分别完成一次导师回复、修改无关笔记块、归档卡片、保存长期会话进度。每次读取覆盖及其水位、供应状态及原因，再选题。串行使用同一已失效工作区无法区分第二种写入的影响。普通保存、普通练习与线代专项各从自己的入口再验。[导师完成写入](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-tutor-jobs.ts#L2153) · [卡片更新](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/cards.ts#L131) · [进度保存](https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-long-term-card-session.ts#L443)
3. **若无关写入确实耗尽可信供应，先保住会消失的旧证据。** 比较“在同一事务记录旧内容的最少必要曝光、再改内容”与维持当前保守回落。把无关笔记、含 `137 × 19` 且后被替换的旧讲义、同题族换参数、含图片而无法提取的题逐一配对。旧讲义从未发过题也可能暴露题底。仅在归属及处理均可证时缩小未知范围；其他写入途径、历史缺口、插入与扫描并发、同事务多行、部分失败与回滚都要覆盖。事务级“已扫”标志无法替某条未扫描的旧行作证。隐私删除另遵当下授权，不保留原稿补历史。按构造换数可作普通巩固，正式的未见声明仍须按协议核题及题族。[覆盖扫描][scan] · [失效与锁序][migration]
4. **让时间窗口服务具体目标。** 若协议规定基线后无相关练习，继续单报符合、受助、曾练、缺测等分母，邀请所有分派者做共同后测。最近一次已知学习与真实间隔可能不同；离线行为、已发放但未确认阅读和不明题族分别说明。24 小时、72 小时至 14 天只能在明确的任务协议中使用。自愿检验想求助时先保存草稿、记录所给帮助，回到普通练习。

**验收例。** 同一个人在同要求上周四加练、周六无提示答对新题，当次正确仍可见，严格复测条件单列。换成读指定新资料后解出，回执写明资源；换成曾放行过同题解法，题目新颖性随后改变；换成旧历史未知，允许普通练习。更改正式协议或 0109 要以隔离回放和兼容性结果另作决定。

### 升级 4　让学习者可以复算一个反例，给开放论证留下复核空间

1. **先交付一个可核对的数学解释。** 现有子空间核对给出秩、行操作和部分线性相关系数。`pivotTrace` 拼接参考矩阵、学生矩阵和组合矩阵的行操作；要交给 `subspaceRowTrace` 展示，还需分清三份矩阵并生成每一步的矩阵快照。若两边张成空间不同，下一项候选是从输入构造一个仅属于其中一方的向量。例如学生写下由 (1,1) 张成的直线，参考答案是由 (1,0) 张成的直线，可以亲手验证 (1,0) 只在后者中。来自同一空间的两组不同基应判等；要求提交一组基时，多给了相关向量可用相关系数解释。参数不合法或超出计算能力时说明原因。交互展示和纯文本说明应取自同一次计算。[子空间核对][subspace] · [经纬现有结构][witness]
2. **按真实调用点安排导师职责。** 仓室端口分物流与教学。进程配置还支持 `parser`、`learning` 和 `all`，其中解析队列有单独归属。若导师遗漏确定性核对，或取到了本次验证不应展示的内容，沿具体输入、取数、回复和帮助记录查找原因，在失败处补限制或解释。只有多个调用点反复出现相同问题时，再提议拆分导师模块。[仓室端口][chambers] · [进程角色与队列][worker-role]
3. **无教师时也能结束一次核对。** 输入能形式验算时给条件、方法和可复算结果；开放论证按“引文能否定位、原句能支持多强的结论、转述是否独立”逐项核。给学生原稿、已核部分、具体缺口、可选动作。自核样例或小矩阵只支持其范围。有人具名接手且学生愿意分享时才转人工。用同一材料交换用户立场，再加入新记录、旧文纠错和反例，两人独立评分。[任务和锚例](试点材料-学生与导师.md)

验收时，学习者能用键盘和文字复算给定矩阵的结论，教师能说清对一份陌生史料持不同意见的原因。两类任务分别保留原作与核对依据。

### 升级 5：人人可读、可查账、可反驳的开放学习者模型（OLM）与规划收敛（落地主张 5、6）
- **升级方法**：
1. **优先解释刚完成的这一题。** 首期点验课程讲解中的 `InlineAttempt` 题块，以及线代活动进入 `SpanPractice` 时的反馈。普通设置下也应能分清本次答案、帮助与仍待核对的地方。同页“独立练习／独立补测”走专用表单；启用 `studySessionV2` 且会话适配器可用时，线代走新版反馈。两条后续入口各按自己的作答流程验证。课程汇总另由 `LearnerStateCard` 负责。[教学题块][inline] · [独立练习入口][practice] · [线代分支][span-session] · [新版反馈][span-v2]
2. **从一句课程建议回到那次作答。** 打开建议的依据，给出相应记录、时间和材料版本。下一步让新回执携带已有的记录 ID；学生从旧消息回来时，题目可能已更正两次，也可能在每页 50 条的首页之外。按原记录读取修订历史，指出当前有效记录，必要时说明撤回。若有权，打开当时那版讲义；资料已删除或访问权已收回时，只说明无法回看，不显示标题。学生在本页更正后，让上方课程摘要读取同一次更正的结果。验收用一条位于第二页、已两次更正且讲义刚改版的作答，核对从消息、原答、历史原文到新摘要的每一步。[回执][receipt] · [记录分页][history-page] · [修订历史][history-read] · [版本阅读器][source-version]
3. **课程反馈不应一次复刻成人诊断工具。** 高级校准数字留在有需要的人能主动展开的进阶层，并先研究何人如何使用。先验证简单文字是否读懂、能否发现例外和正确跳去解决问题。样本和更新不确定时不出百分比。
4. **保留正式协议的既有结果和下游消费者。** 将“本次自己做了什么”的说明接在作答证据上，将“是否符合该次延迟检验”留给课程协议。“借新材料解题”另标任务条件；期间练习的修订先通过成对样例验证，再决定是否有必要扩充领域枚举。FSRS 用于排期。
5. **计划作为建议。** 已有任务可接受或修改。评估采用、修改、忽略和延后情况，以分母为全部展示的建议，访谈理由。没有可用数据时，不升级为自动计划评价。

本轮提议入口统一用学生能执行的动作，题卡使用“本次在提示后完成”等事实句，课程建议显示统计范围和依据。现行交互政策使用“稳固、可用、薄弱、未测”。先请学生按一次错点、一次纸上练习、一次换版解释帮助和证据，再决定哪些汇总词值得保留及如何迁移旧读者。新用户可从任一动作开始。[现行政策][ux-policy] · [分学科例子](07-v4.5全学科认知与异构资料.md)

### 升级 6：出处随行的可携带体系与轻量协作闭环（落地主张 5、6）
- **升级方法**：
  1. **先让一份 Markdown 在应用外可核查。** 现行服务对作者能读的文档启用答案脱敏，文档关系被列入损失；正文手写的出处可能仍在。拟将获准的引用关系编为可读脚注，含公开可识别的书名、版次、物理页或段、短原句及必要上下文。离线时随稿附允许转交的片段。对正文、脚注、摘要、缩略图、图片链接和附件清单用同一接收者用途复核。只靠受限材料得知的具体结论也可能泄露内容，预览时应标出并让作者删节或补上公开证据。公开稿示例见[读者交接试验](试点材料-学生与导师.md)。
  2. **完整备份与空环境重绑清单**：
     从引用随稿导出开始。确有迁移需求时，让作者选择携带哪些获准导出的原件和修订。在空环境恢复后列出缺失原件，重新绑定须对上原版本和位置，并检查当下的访问权。后来撤回的分享或研究同意沿用当前状态。
  3. **轻量师生协作与同伴三态分享**：
     - 教师可先只收学生选定的一版短文和两处获准引据，勘误保留旧判与修订原因。记录初次准备、核稿、勘误和第二次复用实际工时，再决定专门的课程协作对象。私稿、未选择的聊天和个人排布只对作者可见。
     - **公开体验 `/try` 与分享 `/s/[token]` 升级**：分享除现有“避雷卡”外，新增**“争议对撞卡”**（两份冲突原文 + 你的留白问题，适合发进同学群讨论）与**“带出处短文卡”**；`/try` 新增“1 分钟双文献挑刺 / 留原稿改写体验”，让访客注册前就能看见“AI 不代答、出处可核对”的差异。
- **验收条件。** 让另一位读者只拿导出的 Markdown，找到两处获准分发的引用并指出各自支持哪句话。已删除或受限来源只留下可公开的缺口说明。教师收到作者选定的稿件后，撤权应能终止后续在线读取。已交出的下载副本需在分享前向作者说明。

### 升级 7　按用途评估现有模块

| 模块 | 何时值得调整 | 要保留的行为 |
|---|---|---|
| 商业账本及资源预算 | 实际收费或教师复用需要新的结算方式时，核对账本调用方、责任与取消流程。首期学习试点可取活动成本，无须改支付。 | 预扣、幂等结算、所有权与隐私。 |
| 模拟器、自动优化与发布选择 | 仿真能发现串题或恢复失败；若据此要改变真实教学策略，先用共同后测检验。涉及发布的模块先查实际调用和启用配置。 | 离线回归、现有撤回和发布审批。 |
| 学情估计、间隔复习、考试预测 | 按各自输出分别比较简单基线和校准误差，只有责任重复才整合。 | 原始作答、复测资格、建议与预测分别解释。 |
| 导师冷却与停滞规则 | 实走普通练习、独立验证和中途求助，观察是否阻断了本应可用的帮助。预算分支和停滞公式均有具体触发条件。[适配层][tutor] · [信号公式][wheel] | 服务端发放、学习者选择求助、未知保守处理。 |
| 包依赖、仓储与开源边界 | 按正在修改的调用链整理，先确认实际跨包依赖及授权边界，再评估抽离。 | 同一事务的锁序、历史兼容、私有数据和现有许可边界。 |

---

### 升级 8　异构资料摄入与双向回源

先以原生 PDF、扫描页或手填页码和两条可分享的引文走完整条路。按来源版本与物理页处理识别结果，并在实际模型发送、缓存读取、结果采用、收件人打开和离线导出时分别核当前用途。“允许教学引用”与“可向第三方传送原页”所需授权不同。读回旧版、内容迁移但语义更改、重复文字、作业题底、撤权后历史缓存分别做对照。读者能从表值回到行及单位，从影像回到原页，从音频回到时间段。模型转写与人工核实的原文分别标明。见[用途与衍生资料](07-v4.5全学科认知与异构资料.md)。

## 五、开发与验证顺序

先在真实任务中区分失败发生在哪一步。接稿人找不到 4 月 10 日稿件引用的旧版，应查版本定位。找得到，却把“计划九时闭馆”写成“当晚九时关门”，应改教学材料。来源只许作者自己读，交接时连独有事实都要复查。这三种结果对应不同开发工作。可先用文末来源表与逐句版本脚注完成同一次改稿，再决定是否投入自动重绑。[接稿题、对照与评分](08-AIstudy-v4.5-学习观综合修订.md#experiments)

| 次序 | 可交给人的结果 | 失败时怎样改排 |
|---|---|---|
| 近期 | 单题反馈默认安静，按需展开能说明本次依据。同期用合成材料约定共同后测的分母、失访与时点。 | 若普通使用者把文案误读为长期掌握，先改文案及状态对应。UI 走用户浏览器验收。 |
| 一个学习循环 | 助手链接回到原记录，更正后上下两张卡可同步更新。相同材料的追问可在版本变化后找回，导出的稿件可在软件外核查。 | 先兼容历史链接、分页与权限，再决定是否重构页面。读者无法回源则优先修出处。 |
| 一个学期 | 备考、探索、写作分别有共同新题、找回原文、读者盲核这三种结果。小班教师可判断第二次复用到底省了多少时间。 | 预先确定最小有意义的差异与可招人数，按原始分派和缺失区间读结果。若其他学习活动被挤占或教师工时上升，重新配时。 |
| 跨学期 | 根据有效任务的成本、跨课复用与独立表现，选择适合的模型、离线功能和协作范围。 | 只有对明确的人群和任务有实益，才增加自动决策；跨系统迁移和生产操作仍按已有审批与恢复办法。 |

---

首批本地候选包含单题依据和旧回执到课程进展的兼容。后续回访还要定位具体记录、打开可访问的历史讲义，在更正后更新同屏摘要。可带走的作品、独立复测和教师试点各按上表验收。路线图状态为 `proposed`。

**近期四份交付，分别判定。**

| 可交回的结果 | 现有入口 | 最小可证伪的验收 |
|---|---|---|
| 学生能解释一条作答 | 普通教学块、Span 题卡、小结和课程历史 | 同一条作答依次经历受助、后续独立、撤回、暂时读失败和真正拒读。能看时给出上次核实事实和本次读取情况，有效 B 仍可推荐。旧回执先到课程进展；原记录在第二页、且两次更正的精确定位单独验。 |
| 教学能给帮助，正式检验仍可信 | 课程通用算术与独立的线代选题路径 | 保存无关笔记后可继续练习；旧讲义曾出现原题，后被替换、从未正式派题，也不能认证未见。按原读写入口验证并发、回滚和历史缺口，再评估变更 0109。指定提交中，0109 对 12 张表声明同名历史失效触发器；算术与线代的适用范围各查各的选择器。[触发器][migration] · [算术][selection] · [线代][span] |
| 一份别人可核查的短文 | 无课程探索、版本阅读器和 Markdown 导出 | 学生保留双源分歧，导出两条有权转交的出处。第二位读者在应用外对照原段和表值。含限制用途的扫描页不得因视觉识别、缓存或打包而被外发。 |
| 一个可调整且可比较的考前计划 | 既有卡片评分、期限排期和冲刺预算预览 | 在同一时间轨迹分别给出当前计划与“本轮已过目”候选预览。比较重复提取数、总分钟、漏掉的必修、考后排期与共同延迟新题。学生能调回项目或缩时收工。 |

全学科支架的首轮选矩阵消去和史料转述两种任务，再加一项口语流利度任务检验边界。讨论 2 保留试验身份。异构识别与双状态排期分别用现行路径比较成本和错误，跨学期才评估带倾向分日志的受约束策略。先后关系是工程依赖；每阶段的工时和学习收益需由走查及试点取得。[完整试点与改向条件](07-v4.5全学科认知与异构资料.md)

## 版本沿革

前版保留了 Neon 的架构整合、Carbon 对学习科学和证据范围的审辨，以及 Hydrogen 对学生与教师体验的补充。本轮回查论文和发布分支，修正了工作区失效、求助冷却和单题依据的适用范围，并将独立后测与可携带作品提前。[研究依据][guide] 11 月 28 日的两份外审促成本次正文修订。复测的启动记录、算术历史失效、考前预算预览和用途复核均按指定提交解释。每项争议及后续证据见[二审取舍](../2026-11-28-v45-二审修订/两份审阅的取舍.md)。

[guide]: 06-从真实学习到产品取舍.md
[ux-policy]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/docs/product/UX_AND_AI_POLICY.md
[grade]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/cards-grade.ts
[scheduler]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/srs/scheduler.ts
[parser]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/services/parser/opening_parser/__main__.py
[vision]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/worker/src/runtime/source-visual-recognition.ts
[purpose]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-course-ready-sources.ts
[status]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/docs/STATUS.md
[migration]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/migrations/0109_opening_course_reserved_questions.sql#L173
[scan]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-course-question-exposure.ts#L67
[selection]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-course-reserved-selection.ts#L141
[span]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-span-reserved-selection.ts#L7
[tutor]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/ai/src/tutor-graph/runtime-bridge.ts#L34
[wheel]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/metacognition/wheel-spinning-guard.ts#L204
[resume]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-current-learning-activity.ts
[export]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/library/markdown-export-service.ts
[panel]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/teaching/learner-state-panel.tsx
[receipt]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-system-query-learning.ts#L35
[tabs]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/courses/course-tabs-route.ts#L28
[nav]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/shell/navigation.ts#L10
[suggestions]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/planning/suggestions-view.tsx#L11
[requirements]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/contracts/src/opening/course-route.ts#L15
[exam-picker]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/asset-graph/asset-graph-exam-picker.ts#L94
[editor]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/editor/document-editor.tsx#L407
[adopt]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/editor/writing-variants-panel.tsx#L263
[adopt-tx]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/database/src/repositories/opening-writing-workspace.ts#L1103
[worker-role]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/worker/src/runtime/worker-role.ts#L21
[practice]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/courses/course-study-workspace.tsx#L168
[history-page]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/learning/course-history.tsx#L54
[history-read]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/learning/observation-revision-card.tsx#L102
[source-version]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/inbox/source-viewer.tsx#L40
[subspace]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/domain/src/symbolic-equivalence/subspace.ts#L119
[witness]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/packages/jingwei/src/capabilities/rule-witness.ts#L17
[chambers]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/worker/src/chambers/chamber-ports.ts#L5
[inline]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/teaching/inline-attempt.tsx#L406
[span-session]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/teaching/span/span-lesson-session.tsx#L129
[span-v2]: https://github.com/Xhhemoing/study-assistant-opening/blob/03e9b3de749ff67662ea6ea1a865841d8a0f5afa/apps/web/src/features/opening/study-session/adapters/span.ts#L144
