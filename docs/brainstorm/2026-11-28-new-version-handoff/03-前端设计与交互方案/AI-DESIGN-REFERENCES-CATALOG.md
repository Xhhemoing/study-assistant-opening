# AI 设计网站源码级特效、交互与微细节参考库

> **维护状态**：深度源码拆解版（2026-11-27）  
> **定位**：不泛谈“布局风格”或“重画页面”，专门提炼外部 AI 设计站与开源前沿项目在**视觉特效、动效物理、微交互手感、AI 状态表达、排版度量与响应式退让**上的**工程级可复用技法**，精确映射到 AIstudy **现有前端模板**（不重构画面骨架，原地升维）。  
> **仓库约束**：所有移植必须遵守仅 Tailwind v4 工具类（统一收敛在 `apps/web/src/app/tailwind.css`）、无新增原生 CSS 文件、无 inline `style`、严格支持 `prefers-reduced-motion` 与 `data-motion="reduce"`，并服从 [UX_AND_AI_POLICY.md](../product/UX_AND_AI_POLICY.md)。

---

## 1. 三大指定参考源的源码级核心亮点拆解

### 1.1 Vibe Design Tips（`https://vibedesign.tips/zh/`）

> **本质**：专注“让软件拥有手工打磨感”的 25+ 微交互与特效工程技巧库。  
> **AIstudy 现状**：`apps/web/src/app/tailwind.css` 已落地 4 项（Tip 001 `keycap` 顶光按压键帽、Tip 004 `desk-mat/desk-sheet` 递进圆角、Tip 006 `.book-card` 3D 翻书卡、Tip 007 `text-autospace` 中英文排版），但**最关键的交互手感、防误触延时、离场动效、等待态分流与控件治理尚未接入现有模板**。

| 技巧编号 & 主题 | 核心技术原理（怎么实现的） | 适合 AIstudy 现有模板的原地落点 | 刻意不搬的部分 |
|---|---|---|---|
| **Tip 025：悬停与切换延时** | Hover Intent：进入延时 `110–180ms`（过滤快速扫过），离开 `0ms`（书本）或 `100–140ms` 安全缓冲（预览气泡） | `.book-card:hover`（`tailwind.css:510` 当前 `0ms` 导致扫过乱抖）；出处引用 `[1]` 悬停摘录预览 | 不给普通按钮加进入延时（点击反馈必须瞬时） |
| **Tip 002：级联菜单安全三角区** | 鼠标从父项斜向移向子浮层时，用延时缓冲或安全几何区防止浮层意外关闭 | 课程卡片「更多操作」弹层、设置与资源用途切换浮层 | 不引入复杂多级桌面右键树 |
| **Tip 014：卡片删除/完成 4 种离场动效** | 两段式退场：① 元素轻缩淡出/沿方向滑出（`150ms`）② 容器高度平滑折叠到 `0`（`grid-template-rows: 1fr→0fr`, `220ms`），彻底消除下方列表瞬间跳变 | `CardStack` 评分切卡、`TodayProgress` 待办划掉、`ProposalPanel` 采纳/忽略提案 | 不做夸张碎裂/爆炸粒子特效 |
| **Tip 017：四种等待状态选型** | ① 瞬时操作（<1s）：按钮原宽内旋防抖；② 结构已知加载：同形骨架屏；③ AI 推理/生成：点阵+流光阶段词；④ 长后台任务：真实阶段进度条 | 替换零散的“正在读取…”纯文本，统一 `TodayProgress`、`AssistantView`、`UploadDropzone`、`CourseDetail` | 严禁编造假进度百分比 |
| **Tip 011：按场景选缓动曲线与节奏** | 开慢关快（入 `220–260ms out-expo`、出 `140–160ms ease-in`）；回弹仅用于确认/吸附（`spring`）；错误用非对称衰减抖动（`8→6→4→2px`） | 统一全站零散的 `duration-150/200`，把 `FeedbackPanel` 接上已有的 `SuccessCheck` 与 `useReplay` 抖动 | 禁止给高频列表滚动加慢速弹簧 |
| **Tip 012：消息气泡材质与动效** | 用户气泡轻度内凹/微光边缘 + 锚定右下角的微缩弹入；AI 回复无厚重气泡框、用排版与微柔焦渐显区分 | `MessageList`（`message-list.tsx:161`）与 `ThreadView`（`thread-view.tsx:94`） | 不做夸张渐变聊天气泡 |
| **Tip 015：界面连续性（Continuity）** | 共享元素命名过渡 + 滑动指示条（Tab / Segmented / Nav），保持空间记忆 | 打通 `SplitView` 工具页签、`ReviewHub` 分类胶囊、`LessonFlow` 步骤轨的 `runIndicatorTransition` | 浏览器后退/减少动效时不阻塞切换 |
| **Tip 018：3D 翻转卡片（克制版）** | `perspective: 1200px` + `preserve-3d` + `backface-visibility: hidden` + 翻面瞬时高光掠过 | **`CardStack` 复习闪卡**（`card-stack.tsx:20` 目前仅硬切文字，无翻面质感） | **不要**全息镭射彩虹贴图与鼠标跟随过度倾斜 |
| **Tip 020：选择类控件诊断** | 2–4 项互斥用 `Segmented`；即时开关用 `Switch`；多实体搜索挂载用 `Popover/Token`；淘汰隐藏在 `<details>` 里的 `<select>` | `composer.tsx:152`（隐私切换）、`assistant-drawer.tsx:225`（会话切换）、`today-course-list.tsx:34` | 不做无谓表单大重构 |
| **Tip 009 & 016：浮层与通知边界** | 选区操作用**就近锚定 Popover**；瞬时确认用 `StatusToast`；异步完成/错误用可回溯 `Notification` | 修复 `selection-ask.tsx:79`（已设 `anchor-name` 却硬编码 `fixed bottom-20 right-5`！） | 不做弹窗套弹窗 |
| **Tip 022 & 023：空状态与移动端 4 细节** | 空状态给清晰线框示意+一步直达；移动端保障安全区、44px 触控、软键盘顶起输入框、公式局部横滑 | 课程/资料/搜索空态 + 移动 `Composer` 与 KaTeX 块 | 不塞大体积位图插画 |

---

### 1.2 BoardUI（`https://github.com/BoardUI/boardui`）——源码直读提炼

> **本质**：面向 Agentic 界面的 Tailwind v4 源码设计系统。直读其 `components/application/` 源码后，提炼出 **5 项极高含金量的 AI 交互与视觉特效实现**：

| 源码组件 | 核心实现机制（源码级细节） | 直接适配到 AIstudy 现有模板 |
|---|---|---|
| **`ComposerLoader`**<br>`composer-loader.tsx` | **AI 工作时的输入框轨道流光特效**：沿圆角容器外缘用 SVG `pathLength` 归一化路径绘制 3 层同轨光带（领航锐线 + 紧邻晕光 + 向内扩散柔光 `bloom`，头尾渐隐 `taper`），`active` 切换时 `450ms` 淡入淡出，彻底取代呆板的“禁用灰框” | 包裹现有 `Composer`（`composer.tsx:150`）与 `TodayAskBar`（`today-dashboard.tsx:124`），配色使用 AIstudy 自有 `--color-ai-1/2/3` + `--color-accent`，任务排队/流式生成时点亮 |
| **`AgentThinking`**<br>`agent-thinking.tsx` | **3×3 点阵波前思考器 + 实时读秒**：4 种精选微观光阵（`wave` 对角波前 / `spin` 顺时针巡航 / `stars` 错峰微星 / `infinity` 彗尾），`80ms` 节拍 + `220ms` 余晖淡出，搭配流光状态词与 `tabular-nums` 实耗时计时器（如 `1.8s`），减少动效锁定为静态首帧 | 直接升级 `ThinkingText`（`ai-response.tsx:21`）与 `ThinkingLine`（`v3/motion/feedback.tsx:17`），保留服务端真实阶段文案，不伪造进度 |
| **`AgentLog`**<br>`agent-log.tsx` | **生长式查询轨迹 + 柔边遮罩防裁切**：① 容器高度展开略快于文字锐化（`380ms` vs `420ms`），先腾空间再显字零跳变；② 展开期间叠加底部 `22px→0px` 渐变 `mask-image`，避免 `overflow-hidden` 硬切文字底部，落地后立即卸载遮罩释放合成层；③ 左侧 SVG 树形引导线随步骤自绘制 | 直接升级 `MessageList` 中的 `querySteps`（`message-list.tsx:163-170`），替代当前死板的 `<details><ol>` |
| **`AgentMessage`**<br>`agent-chat-message.tsx` | **段落级柔焦落字 + 零抖动悬停操作栏**：① 流式回答按段从 `blur(6px) + y(4px)` 柔和落地，已落地的段落永不重播；② 消息操作条始终挂载占高、仅在 `hover`/`focus-within` 显现（零布局抖动 + 完整键盘可达） | 升级 `StreamText`（`ai-response.tsx:26`，取代生硬 `opacity-0/100` 闪烁）与 `MessageActions`（`message-actions.tsx:25`，减轻常驻边框视觉噪音） |
| **`TokenInput`**<br>`components/base/token-input/` | **行内 `@` / `/` 实体令牌触发器**：输入触发字符即时弹出实体列表，选中后插入原子化 inline chip（含撤回栈与光标保持） | 在现有 `Composer` 与 `TodayAskBar` 上叠加轻量 `@`（选讲义/页码/课程）与 `/`（选提示/讲解/变式）弹层，直接写入现有 `contextChips` 与 `modePrefill` |

> **刻意不搬**：不引入 React Aria（沿用现有 Radix）、不引入 Framer Motion 运行时（用纯 Tailwind v4 `@keyframes` + CSS 过渡 + 轻量 SVG 属性实现）、不照搬其冷灰蓝商业色调。

---

### 1.3 Memoh（`https://memoh.ai/` · `felinics/Memoh`）——源码直读提炼

> **本质**：开源多智能体工作台（Vue 3 + Tailwind v4）。直读其 `apps/web/src/` 源码后，发现 **4 项教科书级的交互工程细节**，与 AIstudy 的 Tailwind v4 + 中文学习场景天作之合：

| 源码模块 | 核心工程洞察（为什么这么写） | 直接适配到 AIstudy 现有模板 |
|---|---|---|
| **`FileDropOverlay`**<br>`components/file-drop-overlay/index.vue` | **全窗零闪烁拖放浮层**：① Portal 到 `<body>`（避免被祖先 `overflow-hidden` 或 `transform` 裁断导致亮色模式色缝）；② `pointer-events-none` 贯穿全程，视觉提示锚定在当前目标区上方；③ **刻意取消进出场淡入淡出**（拖着文件悬停时渐显显得迟钝，跨区渐隐会叠出双层暗闪）；配合严格 `dragDepth` 计数 | 统一改造 `UploadDropzone`（`upload-dropzone.tsx:55` 缺 `dragDepth`）、`TodayAskBar` 与 `Composer` 的拖入上传体验 |
| **`@custom-variant can-hover`**<br>`apps/web/src/style.css` | **触屏悬停防御机制**：Tailwind v4 会把 `hover:` 包在 `@media (hover: hover)` 里，若写了 `opacity-0 group-hover:opacity-100`，触屏设备上按钮将永久隐身不可点！用 `@custom-variant can-hover (@media (hover: hover))` 只在键鼠设备隐藏（`can-hover:opacity-0 can-hover:group-hover:opacity-100`），触屏端默认常显 | 写入 `apps/web/src/app/tailwind.css`，用于 `MessageActions`、卡片次要操作、引用快捷下载按钮，彻底修补平板/手机盲区 |
| **CJK 字体度量精调**<br>`apps/web/src/style.css` | **解决中英文视觉不等高/不等重**：中文字形占满 em 框且笔画密，同字号下比 Inter 显得更大更粗；对中文字体采用 `size-adjust: 96%` + 字重上限收敛（如 600/700 压柔），让中英混排在 13–15px 控件与公式旁达到极致均衡 | 优化 `tailwind.css` 的字体声明与字重层级（标题/按钮/正文不再出现中文压倒拉丁文与公式的失衡感） |
| **`@container` 面板逐级退让 + `CheckDrawIcon`**<br>`style.css` & `check-draw-icon/index.vue` | ① 对分栏/抽屉启用 CSS Container Queries，随面板自身高度变矮按优先级隐去“示例建议 → 留白 → 次要提示”，永不裁切核心输入框；② 复制/保存完成用 SVG `pathLength="1"` 路径自绘制勾号（`0.3s cubic-bezier(0.65,0,0.35,1)`） | ① 给 `AssistantDrawer`、`SplitView` 右栏、`StartComposer` 加容器高度/宽度降级；② 升级 `MessageActions` 复制按钮与 `SelectionAsk` 制卡保存确认 |

> **刻意不搬**：不做多 Bot 隔离管理，不引入桌面虚拟机/容器运维隐喻。

---

### 1.4 同类前沿 AI 交互与特效参考补充

| 来源 | 核心可借鉴技法 | AIstudy 原地映射 |
|---|---|---|
| **[transitions.dev](https://transitions.dev/) & [animations.dev](https://animations.dev/)**（Emil Kowalski） | 弹簧中断可逆性（未播完再次操作立即接管，不排队卡顿）；微位移 `4–8px` + 轻模糊 `2–4px` 取代大幅滑动；弹出层 `transform-origin` 贴近触发按钮 | 深化现有 `v3/motion/`（`view-transition.tsx`、`use-presence.ts`），把抽屉/气泡弹出原点与触发点对齐 |
| **[Rauno Craft](https://rauno.me/craft)** | 声音/触觉/物理阻尼一致性；指针接近时的克制微光与磁性吸附感；可拖拽分隔线松手弹簧回位 | 打通 `SplitView` 分隔线松手吸附（`tailwind.css:694` 已写 CSS 未在 TSX 触发！）与 `CommandPalette` 键盘跟随高亮 |
| **[Vercel AI Elements](https://elements.ai-sdk.dev/) / [Prompt-Kit](https://www.prompt-kit.com/)** | 思考链折叠态显示精简摘要 + 展开态流式滚动；停止生成按钮从发送键原地形态变换（morph）；代码块一键复制+语言徽标+折叠 | `MessageList`、`LearningProse` 代码与公式块、`Composer` 发送/停止态平滑形变 |
| **[NotebookLM](https://notebooklm.google/)** | 回答内联引用 `[1]` 悬停即时预览摘录、点击平滑滚至右侧/阅读器对应页并闪亮目标段落（2s 暖色淡出高亮 `settle`） | `MessageList` 引用 chip → `SourceReader` / `CitationReaderHost` 目标段落高亮落地 |

---

## 2. 持续沉淀规则（后续追加新网站时沿用）

后续你提供新的 AI 设计参考站时，统一按 **4 栏工程卡片** 追加进本文档，避免泛泛总结：
1. **具体特效/交互机制**（精确到 CSS/SVG/DOM/事件原理与参数）
2. **AIstudy 对应现有文件与行号断点**（明确改哪个现成模板，不重构整页）
3. **约束兼容性核验**（纯 Tailwind v4、无 inline `style`、暗色与减少动效退化）
4. **红线过滤**（明确不照搬的炫技项）
