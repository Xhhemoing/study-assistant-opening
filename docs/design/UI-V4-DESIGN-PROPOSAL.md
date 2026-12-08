# AIstudy 现有前端模板：特效、UI/UX 与交互方式全面升级方案（原地精进版）

> **核心原则：不重构画面，不推翻现有布局骨架**  
> AIstudy 现有的暖宣纸 × 墨翠视觉基底、`AppShell`、`TodayDashboard`、`ContinueCard`、`BookCourseCard`、`CourseDetail`、`AssistantView` / `AssistantDrawer`、`CardStack`、`BlockRenderer`、`SourceReader`、`SplitView`、`CommandPalette` 已经具备清晰的信息架构。  
> 本方案针对**现有代码里的 10 处真实交互与特效断点**，把 [VibeDesign Tips](https://vibedesign.tips/zh/)、[BoardUI](https://github.com/BoardUI/boardui)、[Memoh](https://memoh.ai/) 及同类 AI 工艺库的**源码级技法**直接注入现有模板，让整站手感从“能用的表单/聊天界面”跃升为“手工打磨的 AI 原生研习工坊”。

---

## 一、全局底层特效与交互基础设施升级（改 1 处，全站受益）

> 全部遵循仓库规范：所有自定义 `@keyframes`、`@utility`、`@custom-variant` 写入 [apps/web/src/app/tailwind.css](file:///E:/Project/study-assistant/apps/web/src/app/tailwind.css)，**零新增 CSS 文件，零 inline `style`**。

### 1. 触屏悬停防御变体 `can-hover:`（← Memoh）
- **现状问题**：大量次要操作若用 `opacity-0 group-hover:opacity-100`，在 iPad/触屏笔记本/手机上会因 `@media (hover: hover)` 不匹配而永久隐身。
- **升级做法**：在 `tailwind.css` 新增 `@custom-variant can-hover (@media (hover: hover));`。全站“悬停才显现”的控件统一写 `can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100`——键鼠极净、触屏常显、零布局抖动。

### 2. 中英文混排视觉等高与等重微调（← Memoh + VibeDesign Tip 007）
- **现状问题**：`tailwind.css` 虽已开启 `text-autospace` 与 `text-spacing-trim`，但在 13–15px 控件与公式混排中，中文字形天生占满 em 框且粗体偏黑，视觉上比相邻的 `Inter` 英文和 KaTeX 符号大一圈。
- **升级做法**：校准按钮/标签字重层级（常规 UI 强调收敛在 `500/550`，仅标题与核心数字用 `600`），并为阅读区与公式/代码相邻处补齐统一基线与局部横向安全滚动（移动端防止公式撑破视口）。

### 3. 容器查询逐级退让 `@container`（← Memoh）
- **现状问题**：`AssistantDrawer` 收窄或 `SplitView` 拖拽变窄时，内部元素按视口宽度响应，容易挤压变形或裁切核心输入框。
- **升级做法**：为 `AssistantDrawer` 主区与 `SplitView` 工具栏声明 Tailwind v4 原生 `@container`，在窄/矮容器下按优先级自动隐藏“示范提问 → 次要装饰留白 → 副标题”，**始终保住核心对话流与输入框完整可用**。

---

## 二、十大现有模板的“原地特效 × UIUX × 交互方式”精确改造方案

### 改造 1：AI 输入框工作态流光边框 + `@`/`/` 令牌触发（← BoardUI `ComposerLoader` + `TokenInput` + VibeDesign Tip 020）
- **改造目标模板**：
  - [composer.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/composer.tsx)
  - [today-dashboard.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/planning/today-dashboard.tsx)（`TodayAskBar`）
  - [assistant-drawer.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/assistant-drawer.tsx)
- **现状断点**：
  1. AI 思考/生成期间，输入框仅变灰禁用，缺少“智能体正在运转”的高级视觉反馈；
  2. `composer.tsx:152-155` 把“保存对话 / 临时对话”藏在 `<details><summary>` 展开的原生 `<select>` 里；`assistant-drawer.tsx:225` 切换会话也是原生 `<select>`；
  3. 挂载参考材料需点击回形针跳转面板勾选，打断输入心流。
- **原地升级方案（不改输入框位置）**：
  - **特效（`ComposerLoader`）**：在 `Composer` 外壳叠一层 `pointer-events-none` 的 SVG 圆角轨道流光（3 层 `pathLength` 归一化描边：领航细光 + 紧晕光 + 向内扩散柔光，色值取 `--color-ai-1/2/3` 与 `--color-accent`，`pending` 开关时 450ms 平滑淡入淡出，`data-motion="reduce"` 时退化为柔和静光边）。
  - **交互（原地 `@` / `/` 浮层）**：在现有 `textarea` 中键入 `@` 即刻在光标上方浮出本课讲义/页码/笔记选择列表，回车直接写入现有 `contextChips`；键入 `/` 浮出学习意图快捷指令（`/提示` `/讲解` `/例题` `/变式` `/查记录`），直接写入现有 `modePrefill/purposePrefill`。
  - **控件微创（Tip 020）**：原地把 `<details>+<select>` 替换为双态滑动分段胶囊（`保存` / `临时`，配合 `runIndicatorTransition` 指示块滑动）；把 `assistant-drawer` 的 `<select>` 改为顶部紧凑横向会话胶囊切换条；发送按钮 `↑` 与停止按钮 `■` 之间做原地圆角/缩放形态过渡（morph）。

---

### 改造 2：AI 思考波前点阵 + 生长式查询轨迹 + 柔焦流式落字（← BoardUI `AgentThinking` / `AgentLog` / `AgentMessage`）
- **改造目标模板**：
  - [ai-response.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/ai-response.tsx)（`ThinkingText` / `StreamText`）
  - [feedback.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/v3/motion/feedback.tsx)（`ThinkingLine`）
  - [message-list.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/message-list.tsx)（`querySteps` & 引用 chip）
  - [message-actions.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/message-actions.tsx)
- **现状断点**：
  1. `ThinkingText` 只有静态图标 + 单调灰光；无已等待秒数感知；
  2. `message-list.tsx:163` 的查询步骤只是裸 `<details><ol>`，无动态揭示与树形脉络；
  3. `StreamText` 用 `opacity-0 → opacity-100` 硬闪显现，缺乏阅读质感；
  4. `MessageActions` 在末条回答下常驻一排厚边按钮，且复制成功只是硬切图标。
- **原地升级方案**：
  - **点阵波前思考器（`AgentThinking`）**：升级 `ThinkingLine` / `ThinkingText`，内置 **3×3 点阵波前**（`wave` 对角扫描光波，纯 SVG + CSS animation-delay，80ms 节拍 + 余晖），旁配服务端真实阶段流光词 + 轻量 `tabular-nums` 耗时计时器（如 `1.4s`）。
  - **生长式查询轨迹（`AgentLog`）**：把 `querySteps` 升级为带左侧 SVG 树形引导线的轨迹组件——每步落入时采用**容器先撑开（380ms）+ 文字 `blur(6px) + y(4px) → 0`（420ms）+ 底部柔边遮罩（22px→0）**，完成态可一键折叠为单行摘要胶囊（`已核查 2 处依据 · 1.2s ▸`）。
  - **段落级柔焦落字**：把 `StreamText` 的 `ReplyTextGroup` 从硬切换 `opacity-0/100` 改为 `blur(4px) + translateY(3px) → none` 的柔和浮现（已出现段落永不重播，点击/按键立即全显）。
  - **轻量化动作栏 + 描边勾号（← Memoh `CheckDrawIcon`）**：`MessageActions` 改用轻量 ghost 按钮组，在历史消息上应用 `can-hover:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`（零布局抖动），复制/保存成功用 `pathLength="1"` 路径自绘制勾号动画（`0.3s`）。

---

### 改造 3：全局无缝文件拖放遮罩（← Memoh `FileDropOverlay`）
- **改造目标模板**：
  - [upload-dropzone.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/inbox/upload-dropzone.tsx)
  - [today-dashboard.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/planning/today-dashboard.tsx)（`TodayAskBar`）
  - [composer.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/composer.tsx)
- **现状断点**：`UploadDropzone` 缺少 `dragDepth` 计数，拖文件经过内部文字或图标时频繁闪退 `dragging` 态；在 `TodayAskBar` / `Composer` 拖入文件时只有小框细边高亮，容易拖丢。
- **原地升级方案**：
  - 封装共享 `FileDropOverlay`（`createPortal(..., document.body)` + `pointer-events-none`）：当文件拖入窗口时，全屏铺开半透明磨砂层并将落点引导卡片视觉锚定在当前可用投放区；
  - 遵循 Memoh 关键细节：**进出场零渐变过渡（硬切）** 配合严格 `dragDepth` 计数，确保拖入零迟疑、跨区域移动绝不出现双层叠加暗闪。

---

### 改造 4：3D 实体翻卡 + 语义方向离场 + 底卡上浮（← VibeDesign Tip 014 & Tip 018 克制版）
- **改造目标模板**：
  - [card-stack.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/cards/card-stack.tsx)
- **现状断点**：当前 `CardStack` 翻面是直接硬换 `{flipped ? back : front}`，评分后只是 `-translate-x-12 opacity-0` 机械平移，后方牌堆是静止死框。
- **原地升级方案（保留全部快捷键与焦点恢复逻辑）**：
  - **真 3D 翻面**：使用 `perspective: 1200px` + 双面 `backface-visibility: hidden` + `rotateY(180deg)`（`420ms --ease-spring`），翻面过半时顶部掠过一道极淡暖纸高光；减少动效时降级为原地 `text-in` 柔焦切换。
  - **四档评分语义退场**：
    - `1 重来`：轻度水平衰减抖动后微缩滑入牌堆底部；
    - `2 困难 / 3 记得 / 4 轻松`：向右上方轻旋飞出（`translateX + rotate(4deg) + opacity 0`），同时后方 2 层叠卡用 `--ease-out-expo` 顺滑放大上浮接位（`scale(0.96) translateY(8px) → scale(1) translateY(0)`），形成真实手工抽牌手感。

---

### 改造 5：书本卡防误触延时 + 引用悬停摘录预览（← VibeDesign Tip 002 & Tip 025 + NotebookLM）
- **改造目标模板**：
  - [tailwind.css](file:///E:/Project/study-assistant/apps/web/src/app/tailwind.css)（`.book-card` 行 510–517）
  - [today-course-list.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/planning/today-course-list.tsx)
  - [message-list.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/message-list.tsx)（出处 chip 行 179–194）
  - [source-reader.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/inbox/source-reader.tsx)
- **现状断点**：
  1. `.book-card:hover` 进入延时 `0ms`，鼠标滑过课程列表时每本书瞬间乱翻，视觉躁动；
  2. `today-course-list` 的更多菜单用裸 `<details>`，点空白不会关闭；
  3. 出处引用只能点击进入全屏阅读器，无法先快速瞟一眼原文摘录；跳入阅读器后目标段落缺乏视觉高亮落点。
- **原地升级方案**：
  - `.book-card:hover` 封面与内页扇形翻开统一加入 **`120ms` hover-intent 进入延时**（离开立即 `0ms` 顺滑合拢），扫过不触发、停驻才优雅翻开；
  - 课程卡更多菜单改为带安全退出延时的轻量 Radix Popover；
  - 对话引用 chip `[1]` 增加 **`180ms` 进入 / `120ms` 离开** 悬停意图气泡，预览对应页码与摘要片段；点击跳转阅读器后，给命中的原文段落播放一次现有的 `animate-settle`（翠绿微光 600ms 温和淡出），明确“你正停在这里”。

---

### 改造 6：选区浮动条“真正就近锚定” + 教学反馈动效打通（← VibeDesign Tip 009 & Tip 011）
- **改造目标模板**：
  - [selection-ask.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/teaching/selection-ask.tsx)
  - [feedback-panel.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/teaching/feedback-panel.tsx)
  - [hint-ladder.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/teaching/hint-ladder.tsx)
  - [lesson-flow.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/teaching/lesson-flow.tsx)
- **现状断点**：
  1. `selection-ask.tsx:47` 已打了 `[anchor-name:--lesson-selection]`，但第 79 行浮条却写死了 `fixed bottom-20 right-5`，离文字选区极远；
  2. `feedback-panel.tsx` 用静态 `<CheckCircle2>`，没有复用 `v3/motion/feedback.tsx` 写好的 `SuccessCheck` 描边勾号和 `useReplay` 错误轻抖；
  3. `hint-ladder.tsx` 展开新提示缺少平滑高度展开与提示点 `badge-pop`；
  4. `lesson-flow.tsx` 只是 5 个纯文本 `<li>`，阶段切换毫无连续感。
- **原地升级方案**：
  - **就近锚定浮条**：对齐 `source-reader.tsx:154` 的 CSS Anchor Positioning（`[position-anchor:--lesson-selection] [position-area:block-end] [position-try-fallbacks:flip-block,flip-inline]`），配 `glass` 材质与原点贴近选区的 `animate-pop`，选中文字瞬间在指尖下方轻盈浮出「我没懂 / 记笔记 / 制成卡片」（不支持 Anchor 的浏览器平滑回退到现有定位）；
  - **反馈情感打通**：答对由“提交中→正确”时播放 `SuccessCheck` 描边勾号 + 轻触觉 `haptics`（恢复历史状态不播）；答错触发一次克制 `animate-shake` 并自动聚焦到下一步操作；
  - **提示阶梯与学习步骤轨**：`HintLadder` 新增提示用 `Collapse` 平滑撑高 + 进度点 `animate-badge-pop`；`LessonFlow` 升级为带 `runIndicatorTransition` 滑动底块的步骤胶囊轨。

---

### 改造 7：待办与 AI 提案的“两段式平滑离场”（← VibeDesign Tip 014）
- **改造目标模板**：
  - [today-progress.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/planning/today-progress.tsx)
  - [proposal-panel.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/proposal-panel.tsx)
  - [review-hub.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/review/review-hub.tsx)
- **现状断点**：勾选完成待办、顺延任务、采纳/忽略 AI 提案时，对应列表项瞬间从 DOM 消失，下方元素生硬上跳，缺乏“动作已生效”的物理确认感。
- **原地升级方案**：
  - 引入轻量 `ExitCollapse` 组合封装（复用现有 `usePresence` + `Collapse` 的 `grid-rows`）：触发完成/忽略后，先给条目播放 `150ms` 轻微左移/微缩淡出 + 勾选描边，再 `220ms` 平滑折叠行高至 `0`，最后卸载节点；减少动效时瞬时完成。

---

### 改造 8：打通 `SplitView` 弹簧吸附与 `CommandPalette` 滑动跟随高亮（← Rauno Craft + transitions.dev）
- **改造目标模板**：
  - [split-view.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/v3/workspace/split-view.tsx)
  - [command-palette.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/search/command-palette.tsx)
- **现状断点**：
  1. `tailwind.css:694` 早已写好 `[data-split-group][data-settling="true"] > [data-panel]` 的弹簧吸附动画，但 `split-view.tsx` 从未在拖拽结束或快捷开关时打上 `data-settling="true"`！工具页签切换也没调用 `runIndicatorTransition`；
  2. `command-palette.tsx` 用 `↑/↓` 移动选中项时背景色生硬跳格，结果刷新无平滑过渡。
- **原地升级方案**：
  - 在 `SplitView` 切换工具栏/双击分隔线复原默认比例时短暂置 `data-settling="true"`（拖动中移除，保证 100% 跟手、松手/开关带弹簧感），给工具 `tablist` 接上 `runIndicatorTransition`；
  - 在 `CommandPalette` 选项切换时加入极速微过渡 + 选中行左侧翠绿激活细条滑动指示 + 搜索结果区 `stagger` 微错峰显现（`≤20ms` 步长，不拖慢快操作）。

---

### 改造 9：四类等待态与 Toast / 异步反馈统一（← VibeDesign Tip 016 & Tip 017）
- **改造目标模板**：
  - [v3/ui/toast.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/v3/ui/toast.tsx)
  - [today-progress.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/planning/today-progress.tsx)
  - [course-detail.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/courses/course-detail.tsx)
- **现状断点**：多个页面仍用裸 `<p>正在查看…</p>` 或 `LoadingRows` 导致加载前后高度剧烈跳动；后台解析状态和瞬时操作反馈混杂。
- **原地升级方案**：
  - 为 `TodayProgress`、`CourseAssets`、`AgentWorkspace` 会话列补上与真实行高严格一致的柔和脉动 `Skeleton`（消灭 CLS 跳动）；
  - 升级 `StatusToastProvider` 支持轻量图标态（成功描边勾 / 后台进行中点阵 / 警告提示），并支持队列堆叠与悬停暂停倒计时（已有悬停暂停，补齐视觉态与退场手感）。

---

### 改造 10：可交互数学/图示画布的阻尼微交互增强（← VibeDesign + 现有 `LinearMapCanvas` & `SenseWeave`）
- **改造目标模板**：
  - [linear-map-canvas.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/v3/canvas/linear-map-canvas.tsx)
  - [senseweave-answer.tsx](file:///E:/Project/study-assistant/apps/web/src/features/opening/assistant/senseweave-answer.tsx)
- **现状断点**：`LinearMapCanvas` 已有极棒的 `useTween` SVG 逐帧补间，但滑块交互缺少“关键秩值（如 det=0 奇异矩阵）”的轻触觉/视觉吸附提示，且预设按钮切换时缺少激活态标识；`SenseWeaveAnswer` 图示展开/“改回文字”是瞬间硬切换。
- **原地升级方案**：
  - 当矩阵变化跨越 `det = 0`（秩退化为线/点）或 `det < 0`（定向翻转）时，面积读数用 `TextSwap` 原地柔焦换字 + 一次轻量视觉脉冲反馈；
  - `SenseWeaveAnswer` 图示与“改回文字”之间用 `runViewTransition(..., "local")` 平滑过渡，消除阅读视野突变。

---

## 三、分批落地顺序（按用户体感 ROI 从高到低，全部可独立验证与回滚）

| 批次 | 聚焦体验 | 涉及现有文件（原地改造，不拆页面骨架） | 预估体感提升 |
|---|---|---|---|
| **Batch 1：全局手感底座 + 防误触 + 拖放** | `can-hover:`、中英字重校准、`.book-card` 120ms hover-intent、`FileDropOverlay` 全窗无闪拖放、`CheckDrawIcon`、`ExitCollapse` | `tailwind.css`、`upload-dropzone.tsx`、`today-dashboard.tsx`、`v3/motion/*` | ★★★★★ 全站立刻显得细腻跟手 |
| **Batch 2：AI 伴学核心特效与交互跃迁** | `ComposerLoader` 流光边框、`AgentThinking` 3×3 波前点阵+计时、`AgentLog` 柔边生长轨迹、`StreamText` 柔焦落字、`MessageActions` 轻量化、`Composer` 淘汰 `<details>+<select>` + `@`/`/` 令牌触发 | `composer.tsx`、`ai-response.tsx`、`message-list.tsx`、`message-actions.tsx`、`assistant-drawer.tsx`、`v3/motion/feedback.tsx` | ★★★★★ AI 核心体验质变 |
| **Batch 3：复习闪卡 3D 物理 + 教学闭环打通** | `CardStack` 真 3D 翻卡与方向退场/底卡上浮、`SelectionAsk` 真正就近锚定、`FeedbackPanel` 接通 `SuccessCheck`/`shake`、`HintLadder` 平滑展开、`LessonFlow` 滑动步轨 | `card-stack.tsx`、`selection-ask.tsx`、`feedback-panel.tsx`、`hint-ladder.tsx`、`lesson-flow.tsx` | ★★★★★ 刷卡与做题心流大幅提升 |
| **Batch 4：工作区微交互收口** | `SplitView` 弹簧吸附与页签滑块、`CommandPalette` 顺滑高亮、引用 `[1]` 悬停摘录预览 + 阅读器 `settle` 高亮、`SenseWeave` 与 `LinearMapCanvas` 细腻化、骨架屏防抖 | `split-view.tsx`、`command-palette.tsx`、`source-reader.tsx`、`senseweave-answer.tsx`、`linear-map-canvas.tsx` | ★★★★☆ 细节无短板 |
