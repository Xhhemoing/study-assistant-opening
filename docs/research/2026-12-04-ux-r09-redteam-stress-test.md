<!--
- Round: R9 (Adversarial Red-Team Stress-Test)
- Execution Mode: Code-grounded local red-team audit (after server restart dropped gemini-app MCP connection following R1–R8)
- Target: docs/product/FRONTEND_UX_STANDARD_V46.md (v1.5 pre-convergence draft) vs real codebase (Next.js 15.5.21 / React 19.1.9 / Tailwind v4.1.11)
-->

# 第 9 轮深度调研：对抗性红队压力测试（v1.5 规范 × 真实仓库代码）

> **审查立场**：Staff Frontend Architect + 认知科学审稿人 + QA 红队。本轮不作任何客套，基于 18 个极端真实场景与 `apps/web` 现有代码实盘核验，揪出 v1.5 预收敛稿中全部 **P0 致命矛盾/必然翻车（10 项）** 与 **P1 关键缺口/规范漂移（8 项）**，为第 10 轮终极收敛提供 100% 闭环靶点。

---

## 一、P0 致命矛盾 / 必然翻车清单（`RT-01` ~ `RT-10`）

### `RT-01` [P0] 双栏红线破裂：`SPLIT_WORKBENCH` × `Layer 2 抽屉` × 既有 `AssistantDrawer (⌘J)` × 历史抽屉四重碰撞
- **冲突定位**：v1.5 第 1.2 节（严格 ≤2 栏）、第 2.2 节（`SPLIT_WORKBENCH` 左 40% + 右 60%）、第 3.2 节（Layer 2 三段抽屉）、以及真实代码 `apps/web/src/features/opening/shell/opening-shell-v3.tsx`（内置全局右侧 `AssistantDrawer` `⌘J`）。
- **真实翻车路径**：
  1. 用户在 1440px 打开 `/opening/agent` 的右侧 `SPLIT_WORKBENCH`（雅思写作台或 PDF 阅读器）→ 已占满 2 栏；
  2. 此时点击任意 `MasteryBadge` 触发 Layer 2 抽屉，或按 `⌘J` 唤起全局 `AssistantDrawer`，或点顶栏打开历史抽屉 → 画面瞬间出现 3 栏挤压，或右侧抽屉直接遮死用户正在对照的公式/作文。
- **精确修复方案**：
  - 建立 **全局单一覆盖仲裁协议（Single Overlay Slot Arbitration）**：
    1. 在 `/opening/agent` 路由下，**强制禁用全局 `AssistantDrawer (⌘J)`**（已在学习台主画布内，严禁“在助手里再开一个助手抽屉”）；
    2. 顶栏历史抽屉（左侧 `Overlay`）与 Layer 2 三段抽屉（右侧 `Overlay Sheet`）在任意时刻**全局互斥（至多开启 1 个）**，且以 `fixed` 覆盖层 + 半透明遮罩呈现，**绝不参与主视口分栏挤压**（内容栏仍严格 = 2）；
    3. 点击 Layer 2 抽屉内的行动按钮（如「去 2 分钟闭卷复核」）时，先自动关闭抽屉再切换工作台内容，杜绝残影。

### `RT-02` [P0] D16 跨设备状态割裂：把 7 天重启计划 / Snooze / WOOP / 休眠放进 `localStorage` 必然在换设备时雪崩
- **冲突定位**：v1.5 第 4.3、4.4 节（R5/R6 将当日 `snoozed_cards`、`ReentryPlanState`、`woopCooldownUntil`、`DraftVersion[]` 大量寄存在 `localStorage`）。
- **真实翻车路径**：用户早上在公司 1440px 电脑选了「7 天温和重启（今日 15 项）」、推迟了第 3 张行动卡、写完雅思 Draft 2、休眠了《高数上》；中午地铁上打开 390px 手机——如果存在 `localStorage`，手机会再次弹出 120 项断联分诊卡、重新展示已推迟任务、丢失 Draft 2、且《高数上》仍在推送复习！
- **实盘代码核验（重大发现）**：仓库后端 **已经内置** 对应零迁移持久化接口，完全不需要用 `localStorage` 硬扛跨设备状态：
  - 断联恢复与分片计划 → `/api/opening/planning/long-term/recovery` + `/api/opening/planning/long-term/card-session`
  - 课程休眠与唤醒生命周期 → `/api/opening/planning/long-term/lifecycle`
  - 冷暂存箱与候选卡分诊 → `/api/opening/sources/[id]/staging` + `/api/opening/candidates`
  - 雅思多稿持久化 → `/api/opening/writing` + `/api/opening/writing/[documentId]`
  - 费曼反讲记录 → `/api/opening/courses/[id]/teachback`
  - 跨设备偏好 / WOOP / Snooze 策略 → `/api/opening/planning-settings` + `/api/opening/intervention-settings` + `/api/opening/plans/day-adjustment`
- **精确修复方案**：建立 **双层持久化分界红线**：凡涉及跨端学习连续性的状态（重启计划、冷暂存、休眠、多稿、Snooze、WOOP 冷却）**100% 落入既有后端 API（仍遵守 D16 0 新迁移）**；仅本机瞬态（未发送输入框草稿、PDF 滚动像素、3 秒口语录音分片、离线待同步队列、匿名 `/try` 暂存）留存客户端存储。

### `RT-03` [P0] `G-01`（零 `style={{}}`）在动态几何坐标与三方渲染器下必然大面积误伤，逼迫开发者造假绕过
- **冲突定位**：v1.5 第 7.1 节 `G-01`（绝对禁止 JSX `style={{`） vs 第 4.1 节手写拍照原图 `bbox` 动态坐标框叠加、PDF.js 缩放画布、KaTeX 输出、`react-resizable-panels`（仓库已安装 `^4.14.8`）以及 200 轮长对话虚拟列表（`transform: translateY(Npx)`）。
- **真实翻车路径**：手写 OCR 返回任意浮点坐标 `(x=0.143, y=0.382, w=0.215, h=0.048)`，Tailwind 静态类名根本不可能覆盖连续实数坐标！若 `G-01` 一刀切禁 `style={{}}`，开发者要么放弃原图精准联动高亮，要么用丑陋的 `ref.current.style.left = ...` 绕过 ESLint 反而更脏。
- **精确修复方案**：
  - 将 `G-01` 升级为 **精准可执行规则**：
    1. **禁止**在业务组件中新增自定义 `.css`/`.scss` 文件（仅允许全局唯一主题入口 `globals.css` / `tailwind.css` 维护语义变量）；
    2. **图形坐标优先用原生几何载体**：手写 `bbox` 高亮框与 3× 局部框选强制使用与原图同尺寸的 `<svg viewBox="0 0 1000 1000">`（`<rect x={...} y={...} width={...} height={...} />`，0 `style={{}}` 即可精确到 0.1% 坐标！）；声波条仍用 Tailwind 8 档静态高度类；
    3. **有限白名单（仅限 2 类物理几何属性）**：仅允许 `apps/web/src/features/opening/v3/primitives/` 下的虚拟滚动定位与三方库（`react-resizable-panels` / `pdfjs-dist` / `katex`）在显式 `// style-lint-allow: dynamic-geometry` 注释下设置 `--vvh` 或 `transform/width/height`，严禁业务组件写任何视觉颜色/字体/间距 `style={{}}`。

### `RT-04` [P0] 技术栈版本与既有设计系统 Token 失配（React 19.1.9 + Tailwind v4.1.11 + `v3` 语义主题）
- **冲突定位**：v1.5 第 5.2 节写了「React 18 JSX 不支持 `inert={true}` 必须用 `useEffect` 命令式操作」，第 6.1 节写了新建 `src/design-system/tokens.ts` 硬编码 `bg-stone-50 / border-stone-200 / dark:bg-zinc-950`。
- **实盘代码核验**：
  1. `apps/web/package.json` 实际运行 **`react: 19.1.9`** + **`next: 15.5.21`** + **`tailwindcss: 4.1.11`**！React 19 原生支持 JSX `inert={boolean}`（`app-shell.tsx:102` 已在使用 `inert={compact}`）；
  2. 仓库现有 `v3` 壳层（`apps/web/src/features/opening/v3/`）已经建立了一套完整的 Tailwind v4 语义变量体系（`bg-bg`、`bg-surface`、`bg-surface-2`、`border-line`、`text-text`、`text-text-2`、`text-text-3`、`min-h-(--control-h-sm)`、`duration-(--duration-micro)`、`data-ui="v3"`）。如果再凭空造一套写死 `bg-stone-50 / dark:bg-zinc-950` 的第二套皮肤，页面之间会出现明显的色温撕裂与暗黑模式不同步。
- **精确修复方案**：
  - 废除“React 18 命令式 `inert`”陈旧要求，统一使用 **React 19 原生 `inert={isOpen}`**；
  - 视觉 Token 唯一真源收敛为 **扩展现有 `v3` 语义主题层**（`bg-bg` / `bg-surface` / `border-line` / `text-text*`），仅在 `features/opening/v3/ui/semantic-badges.ts` 中新增 **Layer 1 四状态词、三态证据徽章、双模式顶边线、L0/L1/L2 反馈容器** 的标准导出，确保全站明暗双模与既有壳层 100% 同源。

### `RT-05` [P0] 390px 移动端顶部横幅雪崩：离线 + 无痕 + 断联 10 天 + WOOP 叠加直接吃光首屏
- **冲突定位**：v1.5 第 4.3、4.4、5.4 节分别独立定义了 4 个顶部/首屏提示元素，未做垂直预算仲裁。
- **真实翻车路径**：手机 `390×844` 无痕模式 + 弱网断网 + 10 天回归访问 `/opening/today`：顶栏（48px）+ 离线胶囊（40px）+ 无痕琥珀提示条（68px）+ 简报（48px）+ 断联重启分诊卡（460px）+ WOOP 微卡（280px）+ 48px 启动条 + 底部 3-Tab 栏（56px）= **首屏还没滑到底就已经塞满系统提示，主行动按钮被挤出视口**！
- **精确修复方案**：建立 **全局系统状态条单槽合并协议（Single System Strip Budget，高度 ≤40px）**：
  1. 任意页面顶栏下方**同时最多只允许渲染 1 条系统状态条**，按紧急度合并：
     `无痕/存储降级 + 离线` 合并为单行可点击胶囊 `离线 · 本次无痕暂存（点此查看影响）`，点击展开内联详情，绝不上下堆 2~3 条横幅；
  2. **断联重启分诊卡激活期间，WOOP 微卡强制静默退让（互斥）**，且 `/opening/today` 处于断联分诊态时总行动卡数收敛为「1 张主分诊卡 + ≤1 张紧急未完/Capstone 提醒（总计 ≤2 张）」，保证 390px 首屏 100% 可见主 CTA。

### `RT-06` [P0] `G-03`（单条 AI 回复默认按钮 ≤3）DOM 计数口径模糊，必在真实页面大面积误报
- **冲突定位**：v1.5 第 7.1 节 `G-03`（`expect(visibleButtons.length).toBeLessThanOrEqual(3)`）。
- **真实翻车路径**：单条 `AssistantMessage` 内部天然包含 4 个正交区域：① 顶部 `≤36px` 执行轨迹折叠按钮（1 个）；② 正文内嵌 `Inline Artifact`（如盲测卡内有 4 个选项按钮 + 1 个提交按钮）；③ 断流时的 L1 恢复条（2 个按钮）；④ 回复底部的 **主操作栏**（`继续追问` / `考考我` / `存笔记或闪卡` + `···` 溢出触发器）。机械统计整条消息的 `<button>` 数量必然得到 8~10 个，CI 永远挂红！
- **精确修复方案**：
  - 将 `G-03` 精确锁定到 **消息主操作栏语义槽位** `[data-testid="assistant-primary-actions"]`：
    - 默认态下 `primaryActions` 内直接可见的核心动作按钮严格 **`≤ 3`**（不含 `···` 溢出菜单触发按钮，且 `···` 最多 1 个；即主操作栏可见 `<button>` 总数严格 `≤ 4`，其中核心动作 `≤ 3`）；
    - 正文内嵌 `Inline Artifact` 自身单独遵守「每张卡片主操作 `≤ 3`」规则；
    - 轨迹胶囊为 1 个独立折叠触发器（`h <= 36px`），与主操作栏解耦计数。

### `RT-07` [P0] 跨轮次路由、组件与文案口径漂移（必须统一为仓库真实规范路由）
- **冲突定位**：R4/R5/R6/R8 之间以及与真实仓库 `features.ts` 之间存在 6 处命名/路由冲突：
  1. 登录路由：R5 写了 `/auth/signin`，仓库真实路由为 `/login`（注册为 `/register`）；
  2. 冷暂存箱路由：R6 写了 `/library?tab=staging`，仓库真实路由为 `/opening/library?tab=staging`（或 `/opening/review?tab=staging`，必须二选一锁定单一真源！）；
  3. 复习工作台路由：R6 写了 `/workbench?mode=review` 和 `/workbench?mode=probe`，仓库真实路由为 `/opening/review` 与 `/opening/review/session`；
  4. 今日页现状：仓库真实 `apps/web/src/app/(opening)/opening/today/page.tsx` 当前错误挂载 `<SuperAgentWorkspace mode="today" />`，必须拆离为纯粹 `TodayBriefingWorkspace`；
  5. 断联文案口径冲突：R6 写「距上次复习已过 10 天，为你把待巩固内容整理成了可消化的节奏」，R8 表第 24 条写「欢迎回来。上次学习在 {n} 天前，建议从以下 3 个核心节点中任选 1 个恢复节奏」——二者对同一场景给出不同“唯一标准文案”；
  6. 慢响应阈值漂移：R7 定义 `3–15s` 为 `DEEP_REASONING`、`>15s` 为 `STALLED_STREAM`，R8 表第 5 条写了 `慢响应（>5 秒）`。
- **精确修复方案**：第 10 轮建立 **单一路由真源表（全部以 `/opening/*` 及 `/try`、`/login`、`/register` 为准）**、**单一时间轴表（`0–0.2s` / `0.2–3s` / `3–15s` / `>15s`）** 与 **去重合并后的唯一标准文案表**，冷暂存箱统一收敛至 `/opening/review?tab=staging`（与到期复习同源，资料库提供快捷直达入口，消除两头找卡）。

### `RT-08` [P0] 手写盲转录未锁定 × Steer 插话 / 切会话的并发状态碰撞
- **冲突定位**：v1.5 第 2.1 节（`ACK_PENDING` 允许随时 Steer 插话）× 第 4.1 节（Step 2 `🔒 盲转录阶段 · 未接入标准答案` 必须由用户确认后再解锁验算）。
- **真实翻车路径**：用户拍完高数题，在 Step 2 盲转录卡片上改了 3 个低置信度符号，还没点「确认并验算」，顺手在底部输入框发了一句“顺便帮我看下第二步洛必达对不对”或切换到会话 B。如果此时输入框把未确认草稿直接送进普通对话流，后端可能绕过盲转录锁直接出标准答案导致剧透，或者刷新/切会话直接丢失刚手动改好的 3 个符号。
- **精确修复方案**：
  - 在 Step 2 未锁定态期间：
    1. 每次点选修改低置信度符号立即节流（`300ms`）写入后端草稿/前端会话草稿表（按 `turnId` 隔离），切会话/刷新 100% 保留已改符号；
    2. `ArtifactContextBridge` 显式携带 `blindLock: true` 状态；若用户未点确认就直接发文字追问，Agent **仍遵守盲转录物理锁（不注入标准答案）**，仅围绕用户提问作概念讨论，并在卡片上保持温和置顶提示「手写核对尚未确认 · 确认后即可开始验算」；
    3. 只有显式点击 `确认手写内容并验算`（调用现有 `/api/opening/practice/recognition` 确认态），才解除 `blindLock` 并进入 Step 3 验算。

### `RT-09` [P0] 独立验证态遇 8 秒验算超时 / 断网时，双账本悬空导致“闭卷白写”
- **冲突定位**：v1.5 第 4.1 节（8 秒验算超时降级 `⚠ 未核验`）× 第 3.2 节（独立验证通过记 `E2/E3`）。
- **真实翻车路径**：学习者老老实实闭卷花 25 分钟做完一道高数综合大题（或 Capstone），点击提交后恰逢符号计算服务超时 8 秒或短时断网 → 系统直接降级成 `⚠ 未核验`，既没给 `E2`，也没说后面怎么补审；学习者误以为 25 分钟白费，心态直接崩掉。
- **精确修复方案**：
  - 在双账本 UI 引入 **临时挂起回执态（不新增 Layer 1 第 5 词，仍显示原状态 + 挂起徽标）**：
    - `⚠ 已收卷待核验 · 你的独立作答已安全锁定并保存`（注明提交时间戳与独立态指纹，绝不要求重做！）；
    - 客户端保留原始闭卷快照并在后台自动静默重试核验（最多 3 次指数退避）或提供 `[立即重新核验]`；
    - 核验补通过后，按原始闭卷指纹正常结算 `E2/E3`，并在下次打开时给出静默回执；若确定性引擎仍无法判定，允许用户进入「对照标准解析诚实自核（带原稿锁定对比）」，并标明自核来源。

### `RT-10` [P0] 多标签页并发打开同一 Agent 会话导致 `StreamManager` 写覆盖与状态撕裂
- **冲突定位**：v1.5 第 4.3 节（`StreamManager` 为单标签页内存单例）× 第 5.4 节（仅对复习页做了多标签页 Web Locks + `BroadcastChannel` 接管，漏掉了 `/opening/agent`）。
- **真实翻车路径**：用户在桌面端 Tab A 发起长推理流式生成，随后从书签或通知在 Tab B 打开同一会话并发送追问 → Tab A 与 Tab B 的内存流互不知晓，SSE 消息乱序、本地草稿相互覆盖。
- **精确修复方案**：
  - 将 `BroadcastChannel('aistudy_agent_bus')` 扩展至 `/opening/agent`（复用既有 `/api/opening/conversations/[id]/pending-job` 后端真源）：
    1. 任一标签页开启某 `sessionId` 的流式任务时，广播 `{ type: 'SESSION_STREAM_START', sessionId, runId, tabId }`；
    2. 另一标签页监听到同一 `sessionId` 正在运行，自动将该会话输入框切换为只读跟随态（`另一窗口正在接收本轮回复 · [在此接管查看]`），流结束广播 `SESSION_STREAM_DONE` 后自动同步拉取最新 turns，彻底消灭跨标签写冲突。

---

## 二、P1 关键缺口与逻辑精修清单（`RT-11` ~ `RT-18`）

### `RT-11` [P1] Today 4 路极端并发的确定性仲裁冲突（10 天断联 + 8 天前 Draft 2 + Capstone Day 12 + WOOP）
- **冲突点**：v1.5 第 4.3 节（P1 未完成半成品仅看近 48h，P4 Capstone 替换第 3 槽）× 第 4.4 节（断联 10 天接管第 1 槽 + WOOP 计入 3 卡上限）。
- **翻车路径**：8 天前的 Draft 2 掉出 48h 窗口被直接遗忘，而断联卡 + 到期卡 + Capstone + WOOP 四个撞在 3 槽上限上，没有明确互斥表。
- **修复方案**：第 10 轮固化 **严格优先级与互斥仲裁表**：
  1. `Reentry Triage Card`（断联重启卡）激活时 **取代 P2 常规到期卡**（二者绝不同时出现！），占 **槽位 1**，并**静默屏蔽 WOOP 微卡**；
  2. `P4 Capstone 窗口（≤3 天）` 优先级高于常规 P3，必保 **1 槽**；
  3. 超过 48h 但 ≤14 天未闭环的重大草稿（如雅思 Draft 2）收进底部折叠余项的首条（标 `上次未完`），不与断联重启抢首屏。

### `RT-12` [P1] 独立验证态离场 / 切页 / 刷新的诚实边界（不搞监考流氓软件，也不污染账本）
- **冲突点**：v1.5 第 3.1 节未定义用户在独立验证中途按 `⌘K`、切去资料库翻笔记或刷新页面的处理。
- **翻车路径**：如果强制禁用 `⌘K` 和切页，体验像流氓监考软件激怒成年人；如果完全不管，用户切去看完答案再回来提交，账本失真。
- **修复方案**：坚持 **「成人契约 + 诚实记录，零流氓锁屏」**：
  - 独立验证期间允许刷新（本地草稿 100% 自动恢复，绝不丢题），也允许用户自由切页或按 `⌘K`；
  - 若用户在同账号下**主动打开了关联课程笔记/PDF 解析页**或按 `⌘K` 检索了本知识点，不阻止，仅在返回答题页时以 1 条平和内联条告知：「检测到你刚才查阅了相关资料，本轮已自动转为「辅助练习」以保持账本准确（草稿完好）」，提供 `[没查答案，继续独立验证]` 的成人诚实申诉按钮（尊重成年人自驱，不搞反作弊军备竞赛）。

### `RT-13` [P1] 雅思粘贴 `>40` 词重叠 `>60%` 的误伤与猫鼠游戏隐患
- **冲突点**：v1.5 第 4.2 节（单次粘贴 >40 词且与示范卡重叠 >60% 记辅助）。
- **翻车路径**：用户在本地 Word 自己写完粘贴不会与 AI 示范卡重叠（安全），但如果用户分 3 次每次复制示范卡 35 词就能绕过；或者过度宣传检测机制会显得不信任成年人。
- **修复方案**：改为 **文档级 N-gram 相似度比对（仅对比本会话中 AI 曾展示过的参考示范卡文本，绝不误伤用户从本地 Word 粘贴的原创稿！）**；提交完稿时若与参考示范卡累计 5-gram 重叠率 `>45%`，仅在回执平静标注「本稿与参考示范重叠较高，本次记为辅助改写练习」，无需限制单次粘贴字数。

### `RT-14` [P1] 资深用户导入整本教材后 50 个 `未测` 节点的“批量免修”瓶颈
- **冲突点**：v1.5 第 3.2 节「我其实很熟了」仅支持单点路由至 2 分钟闭卷快测。
- **翻车路径**：高数二战/考研老手导入全书目录，50 个基础知识点全是 `未测`，不可能逐个点 50 次快测。
- **修复方案**：在课程空间页提供 **「快速定位已知基础（批量免修摸底）」** 入口（与休眠唤醒摸底复用同一组件！）：用户多选已掌握的章节 → 系统按知识图谱依赖关系抽取 **5–8 题代表性高阶锚点题（≤10 分钟）** → 独立闭卷通过高阶锚点后，前置基础节点批量晋升为 `E2 可用`（并在 Layer 2 诚实注明「经章节摸底锚点推导，后续延迟复测后升为稳固」）。

### `RT-15` [P1] 屏幕阅读器（Screen Reader）在高速流式 Token 输出时的语音轰炸
- **冲突点**：v1.5 未规定流式气泡的 ARIA 播报协议。
- **翻车路径**：若给流式正文容器直接加 `aria-live="polite"`，每秒 30 个 token 会让 NVDA / VoiceOver 疯狂重读打断。
- **修复方案**：
  - 流式正文容器**禁止**挂载 `aria-live`；
  - 单独挂载一个 `sr-only` 状态播报节点（`role="status" aria-live="polite" aria-atomic="true"`），**仅在离散里程碑播报**：① 开始生成（`正在思考与检索资料`）；② 停顿 >15 秒（`响应较慢，可选择等待或停止`）；③ 生成完成或中断（`回复已生成，共约 N 字，可按 Tab 浏览操作`）。

### `RT-16` [P1] 200 轮超长对话与多张手写原图的 DOM / 内存泄漏防线
- **冲突点**：v1.5 仅在上传端做了 `bitmap.close()`，未限制长会话 DOM 节点数与 `ObjectURL` 驻留。
- **翻车路径**：连续刷高数 2 小时（150+ 轮对话 + 25 张高分辨率手写图 + KaTeX DOM），移动端 Safari 直接 OOM 闪退。
- **修复方案**：
  1. 对话消息数 `> 40` 轮时自动启用 **窗口化渲染（Windowed / Virtualized List）**，非视口消息仅保高度占位；
  2. 对话流内的手写题图默认展示 `≤480px` 缩略图，仅在展开 `SPLIT_WORKBENCH` / 3× 放大镜时加载原图；所有客户端生成的 `URL.createObjectURL` 必须在 `useEffect` 清理函数与卸载时 100% `revokeObjectURL`，历史图片切换后主动释放离屏 Canvas。

### `RT-17` [P1] 既有壳层 `OpeningShellV3` 快捷键散落未统一收口
- **实盘代码核验**：`apps/web/src/features/opening/shell/opening-shell-v3.tsx:61-82` 仍直接在 `document` 与 `window` 上分散监听 `⌘K` 与 `Escape`，使用脆弱的 `document.querySelector('dialog[open]...')` 判定，且缺少 Safari `100ms` IME 竞态保护。
- **修复方案**：Phase 1 优先落地全局唯一的 `ShortcutRegistry` + `useEscapeLayer` + `useImeSafeComposition` Provider，直接替换 `OpeningShellV3`、`AgentWorkspace`、`CommandPalette`、`Sheet` 中所有分散的 `keydown` 监听。

### `RT-18` [P1] 匿名 `/try` 交接与现有 `/api/opening/public-try/misconception-handoff` 衔接缺失
- **实盘代码核验**：仓库已有 `/api/opening/public-try/misconception-handoff` 接口，且登录页是 `/login?next=...`（非 `/auth/signin?returnTo=...`）。
- **修复方案**：第 10 轮将 `/try` 交接协议直接对齐到真实路由 `/login?next=/opening/agent%3Fhandoff%3D<id>` 并复用既有 `public-try` 交接通道，零重复造轮子。

---

## 三、《第 10 轮终极收敛必解清单》（8 项硬交付）

1. **统一真源路由与 API 映射表**：全站路线严格收敛至 `/try`、`/login`、`/register`、`/opening/today`、`/opening/agent`、`/opening/library`、`/opening/library/[id]`、`/opening/review`、`/opening/courses/[id]/study`、`/opening/settings`，冷暂存箱唯一落点 `/opening/review?tab=staging`。
2. **全局覆盖层与系统条仲裁矩阵**：解决 `SPLIT_WORKBENCH` × `Layer 2` × `历史抽屉` × `禁用 Agent 页 ⌘J` 以及 390px 单槽系统状态条（≤40px）与 Today 4 路并发互斥。
3. **D16 跨设备持久化分级表**：逐项标明哪些落入既有后端 API（`/long-term/recovery`, `/lifecycle`, `/writing`, `/staging`, `/planning-settings`），哪些属本机瞬态。
4. **并发状态机安全契约**：盲转录 `blindLock` × Steer、多标签页 `BroadcastChannel('aistudy_agent_bus')`、独立验证中途查资料诚实降级与 8 秒超时挂起补验算。
5. **诚实教育增强项**：雅思文档级 5-gram 仅比对 AI 参考卡、高数/408 章节批量免修锚点摸底。
6. **精确可落地 CI 门禁（修正 `G-01` & `G-03`）**：React 19 原生 `inert`、扩展 `v3` 语义主题而非造第二套色板、SVG `viewBox` 解决 `bbox` 坐标 + 有限几何白名单、`G-03` 锁定 `[data-testid="assistant-primary-actions"]`。
7. **无障碍与性能底线**：流式 `sr-only` 里程碑播报、>40 轮对话虚拟化与 `ObjectURL` 全生命周期回收。
8. **精确仓库文件级 Phase 1 → Phase 2 实施蓝图**：逐文件映射现有 `apps/web/src` 待改造模块与共享原语清单。
