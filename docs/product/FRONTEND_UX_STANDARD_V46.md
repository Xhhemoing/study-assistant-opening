# AIstudy v4.6 严格前端交互标准（v2.0 终审定稿 · 单一规范真源）

> **版本与状态**：v2.0 终审定稿（历经 10 轮系统调研、真实场景推演与代码级红队压力测试全量收敛）  
> **上位依据**：[学习观实证主张 v4.6](THESIS.md) · [信息层级与 AI 交互规则](UX_AND_AI_POLICY.md) · [决策登记](../decisions/DECISIONS.md)  
> **执行口径**：本文为前端设计与代码评审的**PR 阻断级硬性门禁**。凡违背以下红线、量化预算或教育诚实契约的界面变更一律不得合并。  
> **技术栈与合规基线**：Next.js 15.5 · React 19.1（原生支持 JSX `inert`）· Tailwind CSS v4.1（扩展既有 `v3` 语义变量主题）｜**D16 零新增 `0118+` 数据库迁移**｜**D17 仅面向 18+ 成年自主学习者**｜**GB 45438-2025 显隐式双标识**。

---

## 一、核心原则与全局量化硬预算（超标即 PR 阻断）

### 1.1 三大不可妥协原则
1. **前厅极简（Calm Academic Minimalism）**：参考 Linear / Notion / Stripe 文档级克制美学；用户每天打开只面对最少决策与最干净的阅读/作答纸面，严禁把后台协议、算法参数或正则工具条平铺成满屏按钮。
2. **后厨隐身（Invisible Orchestration）**：记忆检索、答案封印隔离（`spoiler_fence`）、LLM 工具规划、FSRS 5-Band 队列分诊、双账本写入、离线幂等与后台保流全部在后台静默运转；仅在需要人类拍板或遇到真实环境边界时，用一句日常中文浮出。
3. **证据诚实（Honest Dual-Ledger & Visual Tri-Separation）**：严禁把「跟 AI 看懂了 / 领提示做对了 / 看了范文」包装成「已掌握」；严禁在无音素级声学引擎时伪造口语发音分；视觉上严格实施 **「AI 生成」/「✓ 已验算」/「个人原创」三权分立**。

### 1.2 全局量化硬预算与空间仲裁矩阵

| 维度 | 桌面端 1440px 硬上限 | 移动端 390px 硬上限 | 绝对禁止反例 ❌ |
| :--- | :--- | :--- | :--- |
| **主视口内容栏数** | **≤ 2 栏**（`SINGLE_STREAM` 或 `SPLIT_WORKBENCH`；展开右栏时左侧导航自动收起至 `compact` 图标轨） | **1 栏**（工作台转为顶部 2-Tab 或全屏 Sheet，严禁双栏挤压） | 历史栏 + 对话 + 工作台 + 抽屉 3~4 栏并排 |
| **覆盖层全局仲裁** | 历史抽屉（左）与 Layer 2 抽屉（右）全局互斥（至多 1 个 `fixed` 覆盖层，不挤压内容栏）；`/opening/agent` **禁用全局 `⌘J` 抽屉** | 同左（全屏/半屏 Sheet，全局互斥） | 在学习台内再叠开第二个助手抽屉或 2 个抽屉同时遮屏 |
| **顶栏直接可见控件** | **≤ 4 个**（历史/标题、返回、快搜 `⌘K`、账号） | **≤ 3 个**（抽屉、标题、快搜或新建） | 顶栏塞 6~7 个按钮或重复 `⌘K` |
| **顶栏下系统状态条** | **单槽合并 `≤ 40px`**（离线、无痕存储降级、连接异常合并为 1 条高优胶囊，点开看详情） | **同左（严格单条 `≤ 40px`）** | 离线条 + 无痕条 + 连接警告上下连叠吃光首屏 |
| **一级主导航入口** | **3 个**（`今日` / `学习台` / `资料库`）+ 折叠空间目录 | 底部 **3 Tab**（键盘弹起或独立验证时自动隐藏） | 课程/复习/闪卡/助手/资料库 6 入口打架；右下角悬浮 AI 球 |
| **单条 AI 回复主操作** | `[data-testid="assistant-primary-actions"]` 内默认核心动作 **≤ 3 个**（`继续追问` / `考考我` / `存笔记或闪卡`）+ 至多 1 个 `···` | 同左（≤ 3 核心动作 + `···`） | 常驻正则概念芯片 / 互动听讲 / 脉络图 / 15+ 按钮 |
| **今日首页行动卡** | **≤ 3 张**（1 句简报 + ≤3 卡 + 48px 轻启动条 + 1 行折叠余项；断联分诊态收敛至 ≤2 卡并静音 WOOP） | 同左（纵向单列，首屏必见主 CTA） | 在 `/opening/today` 塞重型聊天框、连胜火焰、XP 或仪表盘 |
| **执行轨迹胶囊高度** | **≤ 36px** 单行折叠胶囊（默认收起内部步骤） | 同左（`truncate` 单行） | 满屏展开 JSON / 日志 / 伪造百分比进度条 |
| **高频核心直达步数** | **≤ 3 步**（拍手写题盲转录、PDF 划词、盲测自检、暂存分诊） | 同左，且高频触控热区 **`≥ 44px/48px`** | 拍照先去资料库上传 → 再建课 → 再进作答页选图 |
| **溢出与工程黑话** | 整页横向溢出 **`0px`**；默认前厅工程黑话 **`0 处`** | `scrollWidth <= 390`；工程黑话 **`0 处`** | LaTeX/宽表撑破整页；透出 `FSRS`/`R(t)`/`UUID`/`502` |

---

## 二、全站唯一规范路由与 D16 跨设备持久化分界

### 2.1 规范路由单一真源（对齐 `features/opening/v3/shell/features.ts`）

| 一级归属 | 唯一规范路由 | 页面职责边界 |
| :--- | :--- | :--- |
| **今日** | `/opening/today` | 纯粹「1 句平静简报 + ≤3 张行动卡 + 48px 轻启动条 + 1 行折叠余项」（彻底剥离重型聊天台） |
| **学习台** | `/opening/agent` | 唯一连续单流画布 + 流内产物卡 + 按需右侧 `SPLIT_WORKBENCH`（`/opening/assistant` 与 `/opening/suggestions` 重定向收敛至此） |
| **资料库** | `/opening/library` · `/opening/library/[id]` | 课程空间总览、PDF/照片阅读（含答案封印）、笔记与 14 天 Capstone 归档 |
| **复习闭环** | `/opening/review`（`?tab=due\|staging\|weak`）· `/opening/review/session` | 到期刷卡（Due-Before-New）、**冷暂存箱唯一主落点**、断联回归分诊、离线刷卡租约 |
| **课程深学** | `/opening/courses/[id]/study` · `/teachback` · `/exam` | 单元深学、费曼反讲、课程休眠与批量免修摸底、14 天 Capstone 独立交付 |
| **设置合规** | `/opening/settings`（`/learning` · `/export` · `/advanced`） | 三级隐私人类语言模式、一键导出（GB 45438）、无暗黑模式 L2 注销、Layer 3 诊断开关 |
| **试用认证** | `/try` · `/login` · `/register` | 零漏斗 60 秒冷启动体验；登录后 `/login?next=/opening/agent%3Fhandoff%3D<id>` 无损交接 |

### 2.2 D16 零新增迁移：后端跨设备持久化 vs 本机瞬态红线
为彻底杜绝“电脑端操作完、手机端打开重弹/丢失”的跨设备割裂，所有状态严格按以下两层存储，**0 新增 `0118+` 数据库迁移**：

| 存储层级 | 状态内容 | 真实承载介质（复用既有能力） |
| :--- | :--- | :--- |
| **后端跨设备持久化（必同步）** | 7 天重启分诊计划与当日分片、课程休眠与唤醒快照、冷暂存箱状态、雅思不可变多稿历史、费曼反讲记录、当日 Snooze、WOOP 14 天冷却、手写盲转录确认、活跃流任务态 | 分别落入既有后端 API：`/api/opening/planning/long-term/recovery` · `/card-session` · `/lifecycle`、`/api/opening/sources/[id]/staging` · `/candidates`、`/api/opening/writing/[documentId]`、`/api/opening/courses/[id]/teachback`、`/api/opening/plans/day-adjustment`、`/api/opening/intervention-settings`、`/api/opening/practice/recognition`、`/api/opening/conversations/[id]/pending-job` |
| **客户端本机瞬态（+联网对账）** | 未发送输入框草稿、PDF 阅读页码/缩放/滚动像素、3 秒口语录音本地分片、`/try` 匿名试用暂存（72h TTL / 50MB）、离线刷卡待同步回执队列 | `SafeStorageAdapter`（`IndexedDB → localStorage → 内存 Map` 三级降级），其中离线刷卡经 `/api/opening/review/offline-lease/reconcile` 联网幂等对账 |

---

## 三、统一 Agent 单流画布与按需工作台（`/opening/agent`）

### 3.1 单流有限状态机（FSM）与多标签页协同
彻底移除「对话深挖 / 多步编排」双模式切换，由后端真实 LLM 工具规划驱动（替换硬编码正则），全流程在同一连续对话流内完成：

```text
IDLE
  → ACK_PENDING (0–0.2s：乐观插入用户气泡，输入框立解，支持 Steer 插话)
  → THINKING_CAPSULE (0.2–3s：≤36px 单行折叠真实阶段胶囊，如「正在检索你的资料…」)
  → DEEP_REASONING (3–15s：按 SSE stage 推进文案 + 显性 [停止] / Level 4 Esc)
  → STREAMING (逐字渲染 + 48px 防滚动劫持 + sr-only 离散里程碑播报；>15s 无新 chunk → STALLED_STREAM)
  → RENDERING_ARTIFACT (内联产物卡 或 按需展开右侧 SPLIT_WORKBENCH)
  → INTERACTIVE_READY (ArtifactContextBridge 自动将卡片局部修改同步至下一轮对话)
```

- **后台保流与多标签防冲突（`StreamManager`）**：
  - 挂载于 App Shell 单例：切会话绝不 `abort()` 生成中的回复，后台续收 SSE，完成时在历史抽屉点亮 6px 静默圆点，且隔离各会话草稿；
  - 跨标签页经 `BroadcastChannel('aistudy_agent_bus')` + `/api/opening/conversations/[id]/pending-job` 协同：Tab A 流式输出期间，Tab B 同一会话自动进入只读跟随态（`另一窗口正在接收本轮回复 · [在此接管查看]`），流结束广播同步最新轮次，杜绝覆盖。

### 3.2 `Inline Artifact` vs `SPLIT_WORKBENCH` 分流与风险分层 HITL
- **`Inline Artifact`（≤90 秒，≤60% 视口）**：单题盲测、候选闪卡/笔记确认、WOOP 20 秒微卡、Part 1/3 口语、费曼反讲（≤3 轮）、1~2 步验算，直接嵌在对话流内，下方可无缝追问。
- **`SPLIT_WORKBENCH`（>90 秒或长参照任务）**：PDF 精读、雅思多稿写作、手写长推导、408 代码/数据结构追踪、14 天 Capstone；桌面端左 `40%` 对话 + 右 `60%` 工作台（左侧导航自动折叠至 `compact` 保 **≤2 栏**），移动端转为顶部 2-Tab / 全屏 Sheet；关闭再开状态零丢失。
- **L0 / L1 / L2 风险分层**：`L0`（只读检索）折入 `≤36px` 胶囊 0 打断；`L1`（可逆写入：存冷暂存箱、改计划、原地纠错、课程休眠）禁用模态框，走内联红绿 Diff 或单行胶囊回执 + **8 秒 Undo**；`L2`（不可逆删除/注销）走高对比模态框 + 影响清单 + 导出前哨 + 手动短语确认。
- **7 条 PR 阻断反模式**：`AP-01` 模式分裂、`AP-02` 3+ 栏挤压、`AP-03` 正则假工具条、`AP-04` L1 滥用模态框、`AP-05` 卡片改动不回传上下文、`AP-06` 断流清屏、`AP-07` 假百分比进度条与不可中断流。

---

## 四、v4.6 教育实证与防依赖硬契约

### 4.1 双态显式契约：学习辅助态 vs 独立验证 / 撤梯态
全站练习、自测、复测、反讲与写作复盘均严格处于二态之一（严禁监考红警或羞辱文案）：

| 维度 | 学习辅助态 | 独立验证 / 撤梯态（点「考考我」/ 延迟复测 / `>80% 且 ≥5` 触发撤梯） |
| :--- | :--- | :--- |
| **视觉边界** | 顶栏透明底线 + 默认语义画布 `bg-bg` | 顶部 `2px` 深板岩细线（`border-t-slate-700 dark:border-t-slate-300`）+ 纯净专注面 + 胶囊 `独立验证中 · 辅助提示已收起` |
| **行为与降级** | 随时展开 1~4 级受限阶梯提示；仅实际送达计受助曝光 | 隐藏提示、答案封印、禁止代写；撤梯时温和提示并允许点 `再练一会` 退出；卡住点 `卡住了，要提示` **保留已写半截草稿**展开 1 条最小线索，降级为辅助练习（绝不判失败） |
| **连续失误软回退** | — | 撤梯态连续 2 次独立失误，弹出非阻塞内联建议「这两题跨度偏大，要暂时恢复分步提示吗？」+ `[恢复提示]` `[不用，继续无提示]` |
| **离场与查资料契约** | — | **零流氓锁屏**；刷新 100% 恢复本地草稿；若同账号主动打开关联笔记/PDF 解析，返回时平和切为「辅助练习」保账本准确，并提供 `[没查答案，继续独立验证]` 成人自驱入口 |
| **8 秒验算超时挂起** | — | 独立闭卷提交遇引擎超时/断网时，显示 `⚠ 已收卷待核验 · 你的独立作答已安全锁定并保存`（保留闭卷指纹），后台 3 次指数退避自动补验算通过即补记 `E2/E3`，仍超时提供对照解析诚实自核 |

### 4.2 诚实双账本与三层信息架构（Layer 1 / 2 / 3）
- **三档诚实回执**：`E0/E1`（辅助练习，不计独立掌握）｜`E2`（独立首答通过，记为 `可用`）｜`E3`（跨周期独立迁移复测通过，记为 `稳固`，配 3 格进度阶梯，零伪精确百分比）。
- **Layer 1（全站前厅严格锁定 4 词 + 4 独立色盲友好几何图标 + `aria-label`）**：
  - `稳固`（`SquareCheck` 实边方+勾）｜`可用`（`CircleDot` 圆形靶点）｜`薄弱`（`TriangleAlert` 锐角三角）｜`未测`（`CircleDashed` 虚线空心圆，含仅受助记录与休眠超 30 天诚实减记项）。
- **Layer 2（点击任意状态词展开的全局互斥 3 段式覆盖抽屉）**：
  1. **为什么**（≤3 条基于真实证据的短句；休眠减记项标注 `待复测（原稳固 · 休眠 N 天自然衰减）`）；
  2. **怎么提升**（1~2 个带真实预估分钟数的行动按钮）；
  3. **其他操作**（「我其实很熟了」严禁直接改账本，路由至 2 分钟闭卷快测；课程页同步提供 **「快速定位已知基础（批量免修摸底）」**：多选章节 → 5~8 题高阶锚点闭卷测验 ≤10 分钟 → 通过后前置节点批量晋升 `E2 可用` 并标注锚点推导来源）。
- **Layer 3（完全隐藏）**：原始事件、FSRS $R(t)/S/D$、5-Band 内部档位、模型 trace 全锁死在 `/opening/settings/advanced` 诊断开关之后，前厅 0 暴露。

---

## 五、四大真实学习场景交互契约

### 5.1 场景 A：高数 / 408 理工硬核刷题
1. **PDF 答案封印与 `spoiler_fence`**：解析区默认毛玻璃封印，单击绝不误开；长按 `600ms` 偷看 1 行提示；`+1 步` 逐行揭露；全开需二次确认；封印状态下划词问助手，`spoiler_fence` 物理剥离封印区文本不送入模型。
2. **3 步手写拍照盲转录（0 手写 LaTeX 门槛）**：
   - **Step 1**：`capture="environment"` 直拍或拖拽，前端 `createImageBitmap`（`imageOrientation: 'from-image'`）压缩至长边 `≤2048px` / `≤1.5MB` 并立即 `bitmap.close()`（原图 `>20MB` 拦截）；
   - **Step 2**：顶部锁态 `🔒 盲转录阶段 · 未接入标准答案`；原图高亮与 3× 局部框选通过同比例 `<svg viewBox="0 0 1000 1000">` 精准映射 `bbox`（零 inline `style`）；仅置信度 `<0.88` 符号标琥珀虚线下划线，点击弹 3× 放大裁剪 + Top-3 候选胶囊一键选定；极模糊行标 `unverified` 支持单行补拍/语音/行内简写；**盲转录锁 × Steer 保护**：每次改符号 `300ms` 节流存草稿，未显式确认前 `ArtifactContextBridge` 保持 `blindLock: true`，允许插话谈概念但物理禁止解锁答案；
   - **Step 3**：确认后调用 `/api/opening/practice/recognition` 锁定并解锁验算；结果严格标三态证据徽章（`✓ 已验算` / `✦ AI 辅助评语·未验算` / `⚠ 未核验`）；1 键原地纠错（L1 Diff + Undo）。
3. **三合一理工输入与 408 卡片**：自然混输即时渲染公式 + 按语境浮现 `≤40px` 轻符号条 + 转拍照；408 二叉树/Cache/TCP 网格卡、PV 信号量块胶囊与 C/伪代码切换。

### 5.2 场景 B：雅思写作 / 口语与费曼反讲
1. **雅思不可变多稿与反代写工作台（`SPLIT_WORKBENCH`）**：
   - 接入 `/api/opening/writing/[documentId]` 持久化不可变版本数组，历史版只读并支持「基于此版新建草稿」；右栏顶条 `≤3` 控件（版本下拉、`编辑/对比变更` 原地切换、低焦虑计时器），对比变更在右栏原地渲染红绿内联 Diff，**严禁裂变 3 栏**；
   - 默认纯白正文仅标「优先改进 ≤3 处」虚线下划线，支持 TR/CC/LR/GRA 单维切换（单时刻最多 1 色系）；点击句子原地弹 Popover 并经 `ArtifactContextBridge` 一键带入左栏追问；
   - **反代写红线与零误伤诚实校验**：禁「一键润色全文」；用户主动要求看示范时，左栏出虚线只读参考卡（标 `✦ 参考示范 · 不计入个人独立写作证据`，无插入按钮）；提交完稿时仅将正文与**本会话展示过的 AI 参考示范卡**做文档级 5-gram 比对（绝不误伤用户本地 Word 原创粘贴），累计重叠 `>45%` 仅在回执诚实记为辅助改写练习；
   - 低焦虑计时器支持正计时折叠为静默圆点与可暂停模考倒计时，剩 `≤5` 分钟仅变温和琥珀色，到点不锁框。
2. **雅思口语与 Web 麦克风录音（6 大生产兜底）**：
   - Part 1/3 用 `Inline Card`，Part 2（1 分钟速记便签 + 2 分钟陈述）支持工作台；实时声波用 Tailwind 8 档静态高度类（`h-1.5`..`h-8`）；
   - ① 非 HTTPS / 拒权自动切 `FALLBACK_MODE`（上传音频或打字模拟，零英文错误码）；② `MediaRecorder.start(3000)` 每 3 秒分片写 IndexedDB，监听 `visibilitychange`/`pagehide`/`track.onended` 自动保片，刷新内联恢复条零丢音轨；③ 静音 >5 秒或高底噪温和提示不打断录音；④ 停录即刻本地 `Blob` 可回放，转写超时保留音轨支持重试/下载；⑤ 先经 `TRANSCRIPT_REVIEW` 修正专有名词误听再评估；⑥ **声学诚实锁**：`acousticEngine: "none"` 时强制标 `✦ AI 辅助评语 · 基于转写文本（未做发音音素校验）`，仅展语速 WPM、长停顿、词汇与衔接，**严禁伪造 `Pronunciation: 7.5`**。
3. **费曼反讲演练场（Feynman Teach-Back）**：
   - 对话流内 `Inline Card`（语音+打字混排），卡头 `闭卷反讲`（默认）/ `开卷看笔记`；AI 扮演抓逻辑跳步的好奇同行，严格 **3 轮封顶**；中途点 `卡壳了？看个线索` 保留全部已讲内容并诚实记为 `E1 辅助梳理`，可带上下文无缝转入对话细聊。

### 5.3 场景 C：零漏斗 60 秒冷启动、纯粹今日简报与三入口无损流转
1. **零漏斗 60 秒冷启动（`/try` 与 0 数据新账号）**：
   - 0 强制问卷墙；单栏居中 `max-w-[760px]`：1 句导语（`放进你的题、课件或草稿，直接开始。`）+ 全画布 Dropzone 输入框 + **3 张双旗舰真实样本卡**（高数含参极限 / 408 PV 同步 / 雅思 Task 2 段落重构，点即触发真实推理流）；
   - 首轮真实闭环后仅插 1 条非阻塞 L1 渐进建档确认条（拒后本会话静默）；
   - `/try` → 登录采用 5 步幂等交接至 `/login?next=/opening/agent%3Fhandoff%3D<id>`（72h TTL / 50MB 上限，失败绝不清空本地数据并提供重试）。
2. **纯粹 `/opening/today`（「1 句简报 + ≤3 张行动卡 + 48px 轻启动条」）**：
   - 顶部 1 句平静简报（≤42 字，零火焰/连胜/XP/愧疚词）；
   - **确定性 3 卡并发仲裁矩阵**：
     1. 若触发 **断联重启分诊（`≥7 天` 或 `≥40` 到期）**：分诊卡**直接替代 P2 到期卡**占槽位 1，并**自动静音 WOOP 微卡**，总卡数收敛为 `≤2`（槽 2 仅保留临近 ≤3 天 Capstone 或 48h 内紧急半成品）；
     2. 常规态按序填满 ≤3 槽：`P1` 近 48h 未完成半成品（≤1 槽）→ `P2` 到期复习 Due-Before-New 聚合卡（有则必占 1 槽，封顶 20 题）→ `P4` 距 14 天 Capstone ≤3 天（必保 1 槽，优先于常规 P3）→ `P3` 薄弱/待独立验证项填满至 3 槽 → `P5` 清零态平静状态卡；
     3. 超出 3 项及 48h–14d 未完重大草稿收进底部单行折叠条 `还有 N 项排队中 · 查看全部`。
   - 单卡严格 5 槽位（空间眉标 + 真实耗时 + 主标题 ≤20 字 + 真实证据理由 ≤36 字 + 主 CTA + `···` 含 `明天再做` 落后端 `/plans/day-adjustment` / `换一项`）；
   - 48px 轻启动条输入/贴图/拖 PDF 回车写入 `intakeId`，100ms 内直达 `/opening/agent?intake=...` 开跑。
3. **3 条高频无损往返闭环**：
   - `Library` PDF 划词去 `Agent` 后点返回：100% 恢复页码、缩放、`scrollTop` 与 `spoiler_fence`；
   - `Agent` 存笔记/闪卡默认不跳转，给 L1 内联回执（`去查看` + `撤销`），返回恢复锚点与草稿；
   - `Today` 行动卡执行完点 `返回今日简报`：客户端首帧乐观置完成（0ms 零闪烁），后台静默同步。

### 5.4 场景 D：防复习雪崩、冷暂存箱、课程休眠与 WOOP + 14 天 Capstone
1. **冷暂存箱（`/opening/review?tab=staging`）**：新存闪卡默认落冷池不污染明日复习量（L1 回执 + 8 秒 Undo）；以双段平静节奏条和人类语言呈现 Due-Before-New + 每日 30% 新卡上限（零公式/百分比），到期未清前柔和锁定并允许成年人经 L1 确认 `仍要提前加入`，超额自动顺延次日；支持来源分组批量操作、`1/2/3/4` 键盘极速分诊及 30 天陈旧自动折叠。
2. **断联 7–14 天无愧疚回归分诊（接 `/planning/long-term/recovery`）**：前厅抽象为 3 选 1 策略卡（温和重启 15 项 7 天平摊 / 3 天考前冲刺 35 项 / 批量搁置减负），零红警、零“逾期/欠债/断签”；**分母隔离铁律**：进度条永远只显示今日分片（`8 / 15`），绝不暴露 `/ 120`，清完今日分片即平静庆祝达标。
3. **课程休眠与诚实减记（接 `/planning/long-term/lifecycle`）**：一键休眠（L1 确认，停推复习，100% 保笔记草稿）；休眠 `>30` 天唤醒原 `E2/E3` 诚实回落为 Layer 1 `未测`（唤醒条与 Layer 2 注明 `待复测 · 原稳固`），提供 3~5 题 5 分钟闭卷摸底抽检，锚点通过直接恢复档位。
4. **反鸡汤 WOOP 微卡与 14 天 Capstone**：WOOP 仅在 Day 1 或连推 2 次核心卡时触发（与断联卡互斥，14 天冷却落 `/intervention-settings`），≤20 秒点选障碍胶囊自动生成 1 条 If-Then 兜底规则挂为 Today 轻启动条下 1 行灰字微注；14 天 Capstone（高数/408 易错定理一页纸或限时 2 题推演；雅思限时 Task 2 + Part 2 双件套）Day 11–13 预热 → Day 14 在 `SPLIT_WORKBENCH` 独立验证交付 → 归档资料库晋升 `E3 稳固`（0 彩带/XP）。

---

## 六、跨端人体工学、键盘焦点、流式与极端边界工程契约

### 6.1 Mobile 390px vs Desktop 1440px（断点 `lg: 1024px`）与长对话性能
- **热区与视口避让**：390px 高频控件 `min-h-[44px]`，主提交/录音/评分 `min-h-[48px]`；App Layout 导出 `viewportFit: 'cover'` + `interactiveWidget: 'resizes-content'`，配 `useVisualViewport` 写 `--vvh` 与 `data-kb-open`；根容器 `overflow-x-clip`（保 `sticky`），超长公式/宽表/代码块置独立 `overflow-x-auto` 容器配右渐隐提示；滚动区 `overscroll-y-contain`，严禁左滑直接删除。
- **长对话内存防线**：消息 `>40` 轮自动启用窗口化虚拟渲染；流内手写图默认 `≤480px` 缩略图，展开工作台才载高清原图；客户端 `URL.createObjectURL` 必须在 `useEffect` 清理函数 100% 执行 `revokeObjectURL`。

### 6.2 单一快捷键注册表、6 级 `Escape` 栈、React 19 `inert` 与 Safari IME 安全
- **全局 `ShortcutRegistry`**：替换所有散落 `keydown` 监听；经 `isEditableTarget()` 在输入态 100% 静默屏蔽单键刷卡热键（`Space`/`1-4`）。
- **6 级 `Escape` 栈（单次仅消费最顶层 1 层）**：`L1 IME 候选窗（零响应）` > `L2 Popover/··· 菜单` > `L3 录音/脏表单（原位二次确认条，绝不直删）` > `L4 流式中止（保正文）` > `L5 抽屉/⌘K/模态/移动 Sheet` > `L6 收起 SPLIT_WORKBENCH`。
- **无障碍与焦点闭环**：覆盖层打开时对主内容树设置 **React 19 原生 `inert={isOpen}`**；关闭时 `rAF` 100% 归还焦点至原触发按钮（已卸载回退语义父标题）。流式正文严禁直接挂 `aria-live`，由独立 `sr-only` `role="status"` 仅在「开始 / 停顿 >15s / 完成或中断」离散里程碑播报。
- **CJK IME 绝对安全（`useImeSafeComposition`）**：同时守卫 `native.isComposing`、`keyCode === 229`、`isComposingRef` 与 `compositionend` 后 `100ms` 窗口，根治 macOS/iOS Safari 拼音回车选词误发送。

### 6.3 透明流式等待、离线租约、纯 HTTP 与无痕模式降级
- **零清空断流与防滚动劫持**：单条消息 `content` 与 `interruption` 正交建模，502/断网 100% 保留已生成正文并追加 L1 恢复条；`>15s` 无新 chunk 弹 `[继续等待]` `[停止并保留]` `[重新发送]`；`useAutoFollowScroll` 48px 底部阈值，用户主动上滚即解绑跟随并浮现 `↓ 回到最新`。
- **离线与纯 HTTP 四项降级**：断网经单槽系统条温和提示，缓存闪卡/草稿正常可用，多标签页由 Web Locks + `BroadcastChannel` 文明接管，联网自动幂等对账；纯 HTTP 环境完整降级剪贴板（离屏 `textarea` / 手动复制框）、麦克风（上传音频/打字）、`safeRandomUUID()` 与心跳锁；无痕/配额满切至内存 Map 时必经单槽系统条诚实告知。

---

## 七、冷静学术视觉 Token、文案禁用词典与合规契约

### 7.1 同源扩展 `v3` 语义视觉 Token（WCAG AA/AAA 明暗双模）
- **唯一主题源**：严禁另起第二套硬编码色板！画布、壳层、卡片与文字统一复用既有 `v3` Tailwind v4 语义变量（`bg-bg` / `bg-surface` / `bg-surface-2` / `border-line` / `text-text` / `text-text-2` / `text-text-3` / `min-h-(--control-h-sm)`）；在 `features/opening/v3/ui/semantic-badges.ts` 集中导出 Layer 1 四状态词、三态证据徽章（`✓ 已验算` 实线翠绿 / `✦ AI 辅助评语·未验算` 虚线靛蓝 / `⚠ 未核验` 实线琥珀）、双模式 2px 顶边线与 L0/L1/L2 反馈容器。
- **排版与动效**：主阅读流 `max-w-[760px]`，计时/分数/题号强制 `tabular-nums`；所有过渡 `≤200ms` 且配对 `motion-reduce:transition-none`；严禁 `animate-bounce`、`animate-ping`、霓虹渐变、`shadow-lg+` 与彩带。

### 7.2 全站五类禁用模式（CI `G-02` 扫描阻断）
1. **工程/算法黑话**：`pipeline`、`RAG`、`prompt`、`token`、`FSRS`、`R(t)`、`5-Band`、`leaseId`、`SecureContext`、`NotAllowedError`、`HTTP 502`、`UUID`、`artifactId`、`step-planner`、`super-agent`、`workflow`、`null/undefined`。
2. **游戏化/愧疚 PUA/幼态化**：`连胜`、`断签`、`逾期`、`欠债`、`XP`、`学霸`、`击败了 XX%`、`你真棒`、`加油冲呀`、`挑战失败`、`打卡`、`段位`。
3. **虚假精确/越权代写**：`掌握度 XX.X%`、`Pronunciation: 7.5`、`一键润色替换全文`、`已彻底学会`、`100% 正确`。
4. **爹味说教**：`为了防止你偷懒`、`请先认真复习再来`、`禁止使用 AI`、`你漏了第三点`。
5. **甩锅/黑盒报错**：`操作失败`、`未知错误`、`暂无数据`、`系统繁忙请稍后再试`。
*(完整 28 条唯一标准替换词典见 `docs/research/2026-12-04-ux-r08-copywriting-compliance-visual-system.md` 第 2.2 节，并已按 R10 统一断联与 `0–0.2s / 0.2–3s / 3–15s / >15s` 时间轴口径)*

### 7.3 合规与数据主权（0 污染前厅）
- **GB 45438-2025 显隐双标识**：前厅三权分立显式微标（气泡底角 `AI 生成` / 整理卡 `AI 生成·整理` / 评语卡 `✦ AI 辅助评语·未验算` vs `✓ 已验算` vs `个人原创`）；Markdown / PDF / Web Share 导出自动写入显式来源声明与隐式 `aistudy-ai-provenance` / PDF XMP `AIGC=` 元数据，不提供剥离开关。
- **18+ 边界（D17）与数据主权**：注册单行成年声明 + 设置页静态说明；「设置 · 数据与隐私」将 `read_only` / `local_only` / `regional_cloud` 翻译为 `仅本地阅览` / `本地优先` / `区域云端同步`（DOM 零枚举泄露），并列提供一键导出（`readable/` Markdown + `structured/account_export.json`）与无暗黑模式 L2 注销（内置导出前哨 + 手动确认短语 + 72 小时清除说明）。

---

## 八、PR 阻断级 CI 自动化门禁与分阶段实施路线

### 8.1 CI 门禁总表（`G-01` ~ `G-07`，精准零误伤）
- **`G-01`**：严禁新增 `.css`/`.scss`（除唯一全局主题入口）；严禁业务组件视觉类 `style={{}}`（`bbox` 用 `<svg viewBox>`，仅 `v3/primitives/` 虚拟滚动/三方画布允许显式 `// style-lint-allow: dynamic-geometry` 几何白名单）。
- **`G-02`**：前厅文案 5 类禁用模式正则扫描阻断。
- **`G-03`**：`[data-testid="assistant-primary-actions"]` 默认可见核心动作按钮 **`≤ 3`**（`···` 至多 1 个，独立于轨迹胶囊与内嵌产物卡）。
- **`G-04`**：1440px 顶栏 `≤ 4`、内容栏 `≤ 2`；390px 顶栏 `≤ 3`、内容栏 `= 1`、`scrollWidth <= 390`、系统条 `≤ 40px`、核心热区 `≥ 44/48px`。
- **`G-05`**：纯图标按钮必含 `aria-label`；覆盖层 React 19 `inert` + 焦点归还；流式正文禁直挂 `aria-live`；输入组件全量接入 `useImeSafeComposition`。
- **`G-06`**：导出与分享产物必含 GB 45438-2025 显隐双标识；设置页 DOM 零隐私枚举泄露；L2 注销含导出前哨与短语确认。
- **`G-07`**：禁 `animate-bounce`/`animate-ping`/`shadow-lg+`/超 `200ms` 过渡，必配 `motion-reduce`；D16 校验 **`0` 个新增 `0118+` 数据库迁移**。

### 8.2 分阶段仓库级实施路线（映射真实 `apps/web/src`）
- **Phase 1（优先打透核心体验）**：
  1. 落地共享原语：`v3/input/keyboard-system.tsx`、`v3/ui/semantic-badges.ts`、`v3/ui/mastery-drawer.tsx`、`v3/layout/system-strip.tsx`、`v3/storage/safe-storage.ts`，并收口 `OpeningShellV3` & `AppShell`（统一键盘/Esc、单槽系统条、Agent 页禁用 `⌘J`、工作台自动折叠左轨）；
  2. 升级后端 `lib/server/super-agent/` 真实 LLM 工具规划与 `conversationId` 绑定；
  3. 重构 `/opening/agent`（`agent-workspace.tsx`、`assistant-view.tsx`、`composer.tsx`、`message-actions.tsx`、`ai-response.tsx`）实现单流合一、清除正则噪声条、落地 `StreamManager`（保流+多标签广播+零清空+防劫持）、流内产物卡与按需 `SPLIT_WORKBENCH`；
  4. 剥离 `/opening/today/page.tsx` 对 `SuperAgentWorkspace` 的挂载，落地纯粹 `TodayBriefingWorkspace`（1 句简报 + ≤3 行动卡 + 48px 轻启动条）；
  5. 对齐 `/try` 60 秒零漏斗冷启动与 `/login?next=...` 无损交接。
- **Phase 2（全站一致性与双旗舰深度闭环收口）**：
  1. `/opening/review` 落地冷暂存箱（`?tab=staging`）、Due-Before-New + 30% 节奏条、断联 ≥7 天 3 选 1 重启分诊（接 `/long-term/recovery`）与休眠 5 分钟摸底（接 `/long-term/lifecycle`）；
  2. `SPLIT_WORKBENCH` 收口 PDF 答案封印阅读器、雅思不可变多稿原地 Diff + 5-gram 隔离、3s 分片口语录音器（声学诚实锁）与 14 天 Capstone 归档；
  3. 推广 `MasteryBadge` / `StudyModeBanner` / 批量免修摸底 / 反鸡汤 WOOP 至课程与教学页，并在 `/opening/settings` 收口三级隐私人类语言、GB 45438 导出管线与 L2 注销。
