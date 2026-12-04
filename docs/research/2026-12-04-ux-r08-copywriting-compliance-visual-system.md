<!--
- Model: 4 Neon
-->

---

以下内容可直接作为 **《前端交互标准 v4.6》第 8 章（视觉 Token 体系、全站文案与禁用词词典、合规交互契约及 CI 门禁基线）** 合入工程规范。全章严格继承 R1–R7 锁定结论，遵循 **Tailwind CSS Only（零 `.css`、零 JSX `style={{}}`）**、**D16 零新增 DB 迁移** 与 **D17 18+ 成年自主学习者** 约束。

## 1. 冷静学术视觉 Token 体系（Tailwind-Only）

### 1.1 美学定位与硬性禁令
- **视觉基调**：参考 Linear / Notion / Stripe 文档级冷静克制美学，以高可读中性灰阶（`stone` / `slate` / `zinc`）为底，功能色仅作为语义信号而非装饰。
- **工程实现方式**：所有 Token 以只读常量表导出于 `src/design-system/tokens.ts`，组件仅引用导出字符串组合 Tailwind utility classes；严禁新建或修改任何 `.css` 文件，严禁在 JSX 中出现 `style={{...}}`。
- **绝对禁令**：禁止霓虹渐变（`from-fuchsia-*`、`from-cyan-*` 等）、禁止多层重阴影（仅允许 `shadow-none` / `shadow-xs` / `shadow-sm`）、禁止彩虹高亮墙、禁止游戏化弹跳/闪烁/彩带动效。

### 1.2 语义化色板与明暗双模对等表（WCAG AA/AAA）

#### A. 画布与文字层级（正文对比度 ≥ 7:1 AAA，辅助文字 ≥ 4.5:1 AA）

| 语义角色 | Token 键名 | Light 模式 Tailwind Class | Dark 模式 Tailwind Class | 用途与对比度基线 |
| :--- | :--- | :--- | :--- | :--- |
| 主画布背景 | `canvas.base` | `bg-stone-50` | `dark:bg-zinc-950` | 单流主阅读区底色，低眩光纸感 |
| 工作台底板 | `canvas.shell` | `bg-stone-100/80` | `dark:bg-zinc-900` | 顶栏、侧栏/抽屉外框底板 |
| 卡片/浮层表面 | `surface.card` | `bg-white` | `dark:bg-zinc-900/95` | 简报卡、参考卡、L2 模态框 |
| 弱边界分隔线 | `border.subtle` | `border-stone-200/90` | `dark:border-zinc-800` | 卡片描边、区域分割（≥ 3:1 非文本） |
| 强交互描边 | `border.strong` | `border-stone-300` | `dark:border-zinc-700` | 输入框、按钮默认边框 |
| 主正文文字 | `text.primary` | `text-zinc-900` | `dark:text-zinc-100` | 题目、公式、长文阅读（AAA） |
| 次级说明文字 | `text.secondary` | `text-zinc-600` | `dark:text-zinc-400` | 时间戳、元数据、副标题（AA） |
| 辅助静默文字 | `text.muted` | `text-zinc-500` | `dark:text-zinc-500` | 占位符、角标提示（≥ 4.5:1 限 ≥12px 加粗或纯装饰外） |
| 键盘聚焦环 | `focus.ring` | `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2` | `dark:focus-visible:ring-zinc-200 dark:focus-visible:ring-offset-zinc-950` | 全站统一无障碍焦点指示 |

#### B. Layer 1 四状态词与色盲友好独立几何图标（严格锁定 4 词）

| Layer 1 状态词 | 账本映射 | `lucide-react` 图标 | 几何特征（无色可辨） | Light + Dark Tailwind Class | 强制 `aria-label` 模板 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **稳固** | `E3` | `SquareCheck` | 实边方形+对勾 | `bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80` | `掌握状态：稳固，已通过独立验证` |
| **可用** | `E2` | `CircleDot` | 圆形靶点 | `bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/80` | `掌握状态：可用，建议安排独立复测` |
| **薄弱** | `E0/E1` 失误 | `TriangleAlert` | 锐角三角形 | `bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/80` | `掌握状态：薄弱，存在未闭环缺口` |
| **未测** | 无记录/休眠减记 | `CircleDashed` | 虚线空心圆 | `bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-800/80 dark:text-zinc-300 dark:border-zinc-700` | `掌握状态：未测，尚无独立验证记录` |

#### C. 三态证据诚实徽章（客观验算 vs AI 评语 vs 未核验）

| 证据徽章文案 | `lucide-react` 图标 | 视觉区分策略 | Light + Dark Tailwind Class |
| :--- | :--- | :--- | :--- |
| **`✓ 已验算`** | `Check` | **实线冷翠绿边框**，代表确定性代码/符号计算引擎通过 | `inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200` |
| **`✦ AI 辅助评语·未验算`** | `Sparkles` | **虚线冷靛蓝边框**，一眼区分非确定性模型生成评语 | `inline-flex items-center gap-1 rounded-md border border-dashed border-indigo-300 bg-indigo-50/70 px-2 py-0.5 text-xs font-medium text-indigo-900 dark:border-indigo-700/80 dark:bg-indigo-950/50 dark:text-indigo-200` |
| **`⚠ 未核验`** | `AlertTriangle` | **实线琥珀警示边框**，代表验算超时、 OCR 存疑或无权威锚点 | `inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200` |

#### D. 双模式环境标识（低焦虑视觉边界）

| 学习模式 | 顶栏边界与背景（严禁红色警报） | 模式状态胶囊 Tailwind Class | 视觉心理预期 |
| :--- | :--- | :--- | :--- |
| **学习辅助态** | `border-t-2 border-t-transparent bg-stone-50 dark:bg-zinc-950` | `rounded-full border border-stone-200 bg-white px-2.5 py-0.5 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300` | 温和日常研究台，提示与拆解随时可用 |
| **独立验证 / 撤梯态** | `border-t-2 border-t-slate-700 dark:border-t-slate-300 bg-white dark:bg-zinc-950` | `rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-white dark:border-slate-300 dark:bg-slate-100 dark:text-slate-950` | 纯白考卷专注感，顶部 2px 深板岩细线冷静提示「当前计入独立账本」 |

#### E. L0 / L1 / L2 风险分层反馈容器

| 风险层级 | 组件形态 | Light + Dark Tailwind Class |
| :--- | :--- | :--- |
| **L0 执行轨迹** | `≤36px` 单行静默胶囊 | `inline-flex h-8 max-h-9 max-w-full items-center gap-2 truncate rounded-full border border-stone-200 bg-stone-100/80 px-3 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400` |
| **L1 内联 Diff** | 增删双编码（颜色+下划线/删除线） | 删除行：`bg-rose-50/80 text-rose-900 line-through decoration-rose-400 dark:bg-rose-950/40 dark:text-rose-200`；新增行：`bg-emerald-50/80 text-emerald-900 underline decoration-emerald-500/70 underline-offset-4 dark:bg-emerald-950/40 dark:text-emerald-200` |
| **L2 不可逆确认框** | 高对比模态框+危险主按钮 | 容器：`w-full max-w-md rounded-xl border border-stone-300 bg-white p-6 shadow-sm dark:border-zinc-700 dark:bg-zinc-900`；危险确认键：`rounded-lg bg-rose-700 px-4 py-2 text-sm font-medium text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-rose-600 dark:hover:bg-rose-500` |

### 1.3 排版、阅读节奏与动效克制契约
- **阅读最大行宽**：主内容流容器统一约束 `mx-auto w-full max-w-[760px] px-4 sm:px-6`，避免宽屏下视线扫视疲劳。
- **混排与专有元素尺度**：
  - **正文（中英文混排）**：`font-sans text-[15px] leading-7 tracking-normal text-zinc-900 dark:text-zinc-100`（段间距 `space-y-4`）。
  - **章节标题**：H1 `text-xl font-semibold leading-7 tracking-tight`；H2 `text-base font-semibold leading-6`；卡片标题 `text-sm font-semibold leading-5`。
  - **数学公式（KaTeX）**：块级公式包裹容器 `my-3 overflow-x-auto max-w-full py-1 text-[15px] leading-relaxed`（390px 端支持局部横向滚动，不撑破外层画布）；行内公式继承正文基准线。
  - **代码块（408 / 算法）**：`font-mono text-[13px] leading-6 rounded-lg border border-stone-200 bg-stone-100/70 p-3.5 overflow-x-auto dark:border-zinc-800 dark:bg-zinc-900/90`。
  - **计时、题号、分数、字数统计**：强制添加 `tabular-nums`（如 `font-mono text-xs tabular-nums`），防止数字跳动造成布局抖动。
- **动效与 `prefers-reduced-motion` 契约**：
  - 所有状态过渡仅限透明度与微位移，时长严格 `≤200ms`：`motion-safe:transition-colors motion-safe:duration-150` 或 `motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-out`。
  - 必须显式配对降级类：`motion-reduce:transition-none motion-reduce:animate-none`。
  - 严禁使用 `animate-bounce`、`animate-ping`、连续闪烁动画、彩带/烟花特效。加载指示器仅允许静态呼吸点或单向柔和进度条（`motion-reduce` 下退化为静态文案）。

## 2. 全站文案风格指南与禁用词 / 替换词总词典

### 2.1 五类全局禁用模式（CI PR 门禁阻断）
面向用户的前厅文本（`src/app/**`、`src/components/**`、`src/copy/**` 中的可见字符串）严禁出现以下 5 类表达：

1. **工程与算法黑话**：`pipeline`、`JSON`（设置页导出格式说明除外）、`RAG`、`prompt`、`token`、`FSRS`、`R(t)`、`5-Band`、`leaseId`、`SecureContext`、`NotAllowedError`、`HTTP 502`、`UUID`、`artifactId`、`step-planner`、`super-agent`、`workflow`、`embedding`、`temperature`、`null`、`undefined`。
2. **游戏化、愧疚 PUA 与幼态化**：`连胜`、`断签`、`逾期`、`欠债`、`XP`、`经验值`、`学霸`、`击败了 \d+%`、`你真棒`、`加油冲呀`、`太厉害啦`、`挑战失败`、`打卡`、`勋章`、`段位`。
3. **虚假精确与越权代写**：`掌握度 \d+(\.\d+)?%`、`Pronunciation:\s*\d`、`一键润色替换全文`、`一键改写全文`、`已彻底学会`、`100% 正确`、`必过`、`保分`。
4. **爹味说教与命令语气**：`为了防止你偷懒`、`请先认真复习再来`、`禁止使用 AI`、`你漏了第三点`、`你必须`、`你应该先`、`不要偷懒`。
5. **甩锅与黑盒报错**：`操作失败`、`未知错误`、`暂无数据`、`系统繁忙请稍后再试`、`出错了`、`网络异常`。

### 2.2 全站高频 UI 状态唯一标准替换词典（28 条）

| # | 场景 | ❌ 禁用写法 | ✅ 唯一标准文案 |
| :--- | :--- | :--- | :--- |
| 1 | 新空间空态（无对话） | 暂无数据，快来开启学习之旅吧！ | 粘贴题目、上传讲义或直接提问，即可开始本次学习。 |
| 2 | 错题本/薄弱项空态 | 暂无错题，你真棒！ | 当前没有待闭环的薄弱项。完成一次独立验证后，缺口会自动归集到这里。 |
| 3 | 闪卡/复习队列空态 | 今日打卡已完成，连胜 +1！ | 今日待复测项已全部处理完毕。 |
| 4 | 常规加载态 | 正在加载中，请稍候… | 正在读取学习记录… |
| 5 | 慢响应（>5 秒） | 系统繁忙请稍后再试 | 正在核对推理步骤，耗时略长；你可继续浏览或随时中止生成。 |
| 6 | 流式输出断流（零清空） | 网络异常，操作失败 | 连接已中断，已生成的 {n} 字内容已保留。点击「继续生成」从断点续写。 |
| 7 | 离线租约生效 | 离线模式（leaseId 有效），请勿刷新 | 当前处于离线状态，笔记与草稿将暂存本地，恢复联网后自动同步。 |
| 8 | 离线不可用动作 | HTTP 502 / 请求失败 | 联网后即可使用 AI 批注与验算；当前可继续离线作答与整理笔记。 |
| 9 | 麦克风权限受限 | NotAllowedError: 无法调用麦克风 | 未获得麦克风权限。请在浏览器地址栏开启麦克风，或改用文字输入继续练习。 |
| 10 | 相机/拍照权限受限 | 相机调用失败，未知错误 | 未获得相机权限。你可直接从本地相册上传手写照片。 |
| 11 | 纯 HTTP / 无痕模式降级 | 非 SecureContext，本地存储不可用 | 当前浏览器环境不支持本地缓存或录音，内容仅在本次会话中保留，建议离开前导出。 |
| 12 | 手写拍照盲转录中 | 正在调用 OCR pipeline… | 正在识别手写推导过程，完成后请核对关键公式。 |
| 13 | 手写识别低置信度 | 识别失败，请重拍 | 有 {n} 处手写符号无法确认，已高亮标出，请核对后再进入验算。 |
| 14 | PDF 答案封印状态 | 为了防止你偷懒，答案已隐藏 | 解析与答案已收起。完成独立作答后可随时展开对照。 |
| 15 | 进入独立验证/撤梯态 | 禁止使用 AI，挑战开始！ | 已切换至独立验证模式：本次不提供分步提示，提交结果将记入掌握账本。 |
| 16 | 独立验证中途退出 | 挑战失败，已放弃本次作答 | 已退出独立验证，草稿已保存至暂存箱，本次不计入账本记录。 |
| 17 | 双账本结算：仅辅助完成 | 你还没学会，仅完成 E1 | 本次在辅助提示下完成，已记为「练习记录」；完成一次独立验证后将更新为「可用」。 |
| 18 | 双账本结算：升级可用 | 掌握度 78.4%，继续加油冲呀！ | 独立验证通过，该知识点已更新为「可用」。间隔复测稳定后将进入「稳固」。 |
| 19 | 双账本结算：升级稳固 | 已彻底学会，击败了 92% 的人！ | 跨周期独立复测通过，该知识点已更新为「稳固」。 |
| 20 | 雅思反代写参考卡 | 一键润色替换全文 | 以下为针对该句的表达对照参考，原稿保持不变，供你自行改写吸收。 |
| 21 | 口语无音素引擎诚实边界 | Pronunciation: 7.5（声学评分） | 当前仅基于转写文本评估内容、连贯性与词汇，不包含音素级发音或语调打分。 |
| 22 | 费曼反讲追问 | 你漏了第三点，请重新回答 | 刚才的讲解覆盖了核心定义；如果去掉「边界条件」这一假设，结论还成立吗？ |
| 23 | 冷暂存箱收纳提示 | 已存入临时队列（artifactId） | 已收入暂存箱，需要时可随时取回继续。 |
| 24 | 断联 7 天回归分诊 | 你已断签 7 天，逾期 42 项欠债！ | 欢迎回来。上次学习在 {n} 天前，建议从以下 3 个核心节点中任选 1 个恢复节奏。 |
| 25 | 课程休眠与诚实减记 | 课程已过期，FSRS R(t) 衰减 | 该空间已休眠 {n} 天，原「稳固」项已诚实下调为「未测」，复测后将按实际表现恢复。 |
| 26 | WOOP 计划微卡 | 制定目标，每日打卡坚持到底！ | 写下本周最想攻克的 1 个具体障碍，以及遇到它时的应对动作。 |
| 27 | 14 天 Capstone 阶段提示 | 终极 Boss 挑战即将开启 | 已完成 14 天累计练习，现在可用一次综合独立验证检验整体掌握情况。 |
| 28 | L2 高危删除/注销确认 | 确定要删除吗？此操作不可逆 | 确认后将永久删除该空间的全部笔记、多稿记录与验证账本，且无法恢复。删除前可先一键导出备份。 |

## 3. 前厅零污染的合规交互契约

### 3.1 GB 45438-2025 合规落地与「视觉三权分立」
依据《人工智能生成合成内容标识办法》（[中国网信网](https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm)）与强制性国家标准《网络安全技术 人工智能生成合成内容标识方法》（[GB 45438-2025](https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=F32EA2A561F1886CD8D606513512D547)），文本类生成合成内容须在适当位置或交互界面周边提供清晰可辨的**显式标识**（包含“AI”及“生成/合成”等要素，[普华永道中国合规解码](https://www.pwccn.com/zh/tmt/method-identifying-synthetic-content-generated-ai-sep2025.pdf)），并在导出文件元数据中写入**隐式标识**（含 `Label`、`ContentProducer`、`ProduceID`、`ReserveCode1` 等字段，[阿里云文档](https://help.aliyun.com/zh/sase/getting-started/aicg-audio-logo-add-guide)）。严禁以红色警告横幅污染阅读流。

#### A. 全场景显式标识矩阵与视觉三权分立

| 内容来源权属 | 适用场景 | 显式标识文案 | 呈现位置与 Tailwind 样式 | 视觉区分核心 |
| :--- | :--- | :--- | :--- | :--- |
| **一权：AI 生成内容** | 对话流 AI 回复 | `AI 生成` | 气泡底角操作栏最左侧：`text-[11px] text-zinc-500 dark:text-zinc-400 select-none` | 低饱和中性小字，始终可见、零视觉噪音 |
| **一权：AI 生成内容** | AI 提炼笔记 / 闪卡 | `AI 生成·整理` | 卡片右上角微徽章：`rounded border border-dashed border-zinc-300 px-1.5 py-0.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-400` | 虚线描边，明确区别于用户手写笔记 |
| **一权：AI 生成内容** | AI 雅思批注 / 反代写参考卡 | `✦ AI 辅助评语·未验算` | 卡片顶部标题行右侧（复用 1.2.C 靛蓝虚线徽章） | 同时满足合规显式标识与诚实证据分级 |
| **一权：AI 生成内容** | AI 语音转写 / 费曼追问 | `AI 转写` / `AI 生成` | 转写块左下角或追问气泡底角（同对话流低饱和样式） | 区分原始录音与识别文本、区分人工与模型追问 |
| **二权：确定性程序验算** | 高数/408 符号计算与代码沙箱通过 | `✓ 已验算` | 结论行尾或验算块卡头（复用 1.2.C 实线翠绿徽章） | **实线翠绿**，仅可由确定性执行器签发，模型不可自称 |
| **三权：个人原创内容** | 用户手写笔记 / 雅思不可变草稿 | `个人原创`（仅在混排对照或导出时显现） | 仅在与 AI 参考卡并排展示时标注：`text-[11px] font-medium text-zinc-700 dark:text-zinc-300` | 纯净无修饰，默认创作区不贴冗余标签 |

#### B. 对外分享与导出合规规范（Markdown / PDF / 分享链接）
所有包含 AI 生成内容的导出与分享，由统一导出管线自动注入显式与隐式双标识，且用户端不提供剥离隐式元数据的开关：

1. **Markdown 导出（`.md`）**：
   - **显式标识**（文件顶部精简声明，不破坏正文层级）：
     ```markdown
     > 来源说明：本文档包含由 AIstudy 平台 AI 生成或辅助整理的内容，对应段落已标注来源，仅供参考与学习复盘。
     ```
   - **隐式标识**（文件末尾 HTML 注释，符合 GB 45438-2025 核心字段映射）：
     ```html
     <!-- aistudy-ai-provenance: {"Label":"1","ContentProducer":"<PLATFORM_CODE>","ProduceID":"<EXPORT_ID>","ReserveCode1":"<SHA256_DIGEST>"} -->
     ```
2. **PDF 导出（`.pdf`）**：
   - **显式标识**：每页页脚右对齐 `9pt` 中性灰小字 `AIstudy 导出 · 含 AI 生成辅助内容`。
   - **隐式标识**：写入 PDF Info Dictionary / XMP 扩展字段 `AIGC`（值格式：`AIGC={"Label":"1","ContentProducer":"<PLATFORM_CODE>","ProduceID":"<EXPORT_ID>","ReserveCode1":"<SHA256_DIGEST>"}`）。
3. **只读分享链接（Web Share）**：
   - **显式标识**：页面底栏固定单行细条（`border-t border-stone-200 py-3 text-xs text-zinc-500`）显示 `本页包含 AI 生成内容，已按段落区分个人原创与 AI 辅助`。
   - **隐式标识**：HTML `<head>` 注入 `<meta name="aistudy-ai-provenance" content='{"Label":"1","ContentProducer":"<PLATFORM_CODE>","ProduceID":"<SHARE_ID>","ReserveCode1":"<SHA256_DIGEST>"}' />`。

### 3.2 18+ 成年自主学习者边界（D17 & D16）
- **注册/首次登录页**：在提交按钮上方提供单行静默确认勾选框：`我已年满 18 周岁，知悉本平台面向成年自主学习者，并同意《用户协议》与《隐私政策》`。勾选态写入现有用户配置字段（不新增独立 DB 表，满足 D16）。
- **设置页静态声明**：位于「设置 · 账号与合规」底部一行灰字：`服务定位：本平台仅面向 18+ 成年自主学习者提供自我驱动式学习工具，不设家长监护、学龄防沉迷或第三方督学模式。`
- **前厅零污染**：主画布、顶栏、简报卡与学习空间内严禁出现任何年龄弹窗、家长入口或 K-12 话术。

### 3.3 数据主权、三级隐私模式与 1 键导出/注销（收纳于「设置 · 数据与隐私」）

#### A. 三级数据处理模式（严禁向用户暴露底层枚举名）

| 内部枚举（严禁外露） | 用户可见名称 | 人类语言透明说明 | 功能边界提示 |
| :--- | :--- | :--- | :--- |
| `read_only` | **仅本地阅览（暂停云端同步）** | 你的新笔记与草稿仅保留在当前设备，不会上传至云端，也不会用于任何云端计算。 | 可离线阅读与编辑历史记录；暂不可发起新的 AI 批注或跨设备同步。 |
| `local_only` | **本地优先（最小化请求）** | 原始手写图、录音分片与完整草稿默认留存在本地，仅在主动点击分析时发送当前题干或文本片段，服务端不持久留存原始媒体。 | 支持常规提问与文本批注；切换设备不会自动同步未导出的本地原始媒体。 |
| `regional_cloud` | **区域云端同步（默认）** | 学习笔记、多稿版本与双账本记录加密存储于当前服务区域的数据中心，便于跨设备连续学习；你的私人学习数据不用于公开模型训练。 | 支持跨端无缝续写、完整历史追溯与一键打包导出。 |

#### B. 一键完整导出
- **入口位置**：「设置 · 数据与隐私 · 导出我的数据」，支持 **「导出单个学习空间」** 与 **「导出全部账号数据」**。
- **交付包结构**（单次点击打包下载 `.zip`）：
  1. `readable/`：人类可读的 Markdown 目录树（按空间/日期组织，保留不可变多稿历史与 GB 45438 标识）；
  2. `structured/account_export.json`：结构化机器可读档案（含双账本记录、错题索引与元数据）。
- **状态反馈**：展示明确清单（空间数、笔记数、多稿数）与单行进度条，完成后提供 24 小时有效下载链接并提示本地妥善保管。

#### C. 隐私撤回与账号注销（L2 不可逆确认 · No Dark Patterns）
- **无暗黑模式原则**：注销入口与「一键导出」在同一卡片并列，字体清晰可见；严禁使用情感挽留弹窗、严禁隐藏在多级折叠菜单或强迫联系人工客服。
- **二次确认流程（L2 模态框）**：
  1. **清晰影响清单**：分两栏列出「将被永久清除的数据（所有学习空间、笔记、不可变多稿、双账本、本地同步密钥）」与「建议先执行的操作（直接内置「注销前一键导出全部数据」次级按钮）」。
  2. **显式输入确认**：用户须在输入框手动键入账号邮箱或固定确认短语 `确认永久注销`，危险按钮方由 `disabled` 转为可点击。
  3. **明确生效时间**：提交后立即登出并锁定账号，明确告知「数据将在 72 小时内从生产存储彻底清除，清除完成后不可恢复；若在生效前重新登录可主动中止注销」。

## 4. 可自动化执行的 CI 前端静态门禁与 PR 阻断级验收标准

### 4.1 CI 前端静态门禁清单（ESLint / Vitest / CI Script）

| 门禁编号 | 检查项 | 执行阶段 | 自动化实现与阻断规则 |
| :--- | :--- | :--- | :--- |
| **G-01** | 零原生 CSS 与零内联样式 | CI Lint（阻断） | 1. Shell 检查：`git diff --name-only \| grep -E '\.(css\|scss\|sass\|less)$'` 命中即失败（仅白名单允许全局入口 `globals.css` 零新增规则）；<br>2. ESLint `react/forbid-dom-props` 禁止 `style` 属性（`style={{` 静态正则同步兜底）。 |
| **G-02** | 前厅禁用词静态扫描 | CI Lint（阻断） | 自定义脚本扫描 `src/app/**`、`src/components/**`、`src/copy/**` 的字符串字面量与 JSX 文本，命中 2.1 节 5 类禁用正则即阻断合并（允许单测文件与导出格式常量加行级 `// copy-lint-ignore` 备注并需 Review）。 |
| **G-03** | 单条 AI 回复默认按钮 ≤ 3 | Vitest + RTL（阻断） | 渲染 `AssistantMessage` 组件，断言默认非展开状态下可见 `<button>` 数量 `expect(visibleButtons.length).toBeLessThanOrEqual(3)`。 |
| **G-04** | 顶栏控件 ≤ 4 | Vitest + RTL（阻断） | 渲染 `TopNavBar`（覆盖 390px 与 1440px 视图），断言顶栏直接可见交互控件（`button` / `a` / `input`）总数 `<= 4`。 |
| **G-05** | 纯图标按钮无障碍检查 | ESLint `jsx-a11y` + Vitest（阻断） | 扫描所有含 `lucide-react` 图标且无可见文本子节点的 `<button>`，强制要求非空 `aria-label` 或 `aria-labelledby`。 |
| **G-06** | GB 45438-2025 导出标识校验 | Vitest 单元测试（阻断） | 对 `exportMarkdown()`、`exportPdfMetadata()`、`renderSharePage()` 执行快照/正则断言：必须同时包含显式 `AI 生成` 声明及隐式 `aistudy-ai-provenance` / `AIGC=` 元数据字段（`Label`、`ContentProducer`、`ProduceID` 非空）。 |
| **G-07** | 视觉 Token 与动效克制检查 | CI Lint（阻断） | 静态正则禁止在组件中出现 `animate-bounce`、`animate-ping`、`duration-(300\|500\|700\|1000)`、`from-fuchsia-`、`shadow-(lg\|xl\|2xl)`；凡使用 `transition-*` 类必须配对 `motion-reduce:transition-none` 或引用 `src/design-system/tokens.ts` 封装常量。 |

### 4.2 PR 阻断级 Given-When-Then 验收标准（8 条）

1. **AC-01（Tailwind-Only 硬约束）**
   - **Given** 开发者提交任意前端 PR；
   - **When** CI 运行静态门禁 G-01；
   - **Then** 变更集中不包含任何新增 `.css`/`.scss` 文件，且所有 `.tsx` 组件中 `style={{` 出现次数为 `0`，否则 PR 自动阻断。
2. **AC-02（Layer 1 四状态色盲独立可辨）**
   - **Given** 学习者在灰阶模拟（无色彩）环境下查看知识点列表；
   - **When** 页面同时渲染 `稳固`、`可用`、`薄弱`、`未测` 四个状态徽章；
   - **Then** 四者分别渲染为 `SquareCheck`、`CircleDot`、`TriangleAlert`、`CircleDashed` 四种互不相同的几何图形，且每个徽章均带有对应中文状态词与 `aria-label`，无需依赖颜色即可 100% 区分。
3. **AC-03（三权分立与证据诚实边界）**
   - **Given** 一条高数解答同时包含「符号计算验算结论」与「AI 思路评语」；
   - **When** 回复渲染到单流画布；
   - **Then** 确定性验算块仅显示实线翠绿 `✓ 已验算` 徽章，模型评语块显示虚线靛蓝 `✦ AI 辅助评语·未验算` 徽章，气泡底角显示低饱和 `AI 生成` 标识，且默认可见操作按钮数量 `≤ 3`。
4. **AC-04（全站文案零黑话与零愧疚 PUA）**
   - **Given** 发生断流、麦克风权限被拒或断联 7 天回归场景；
   - **When** 前端渲染对应提示文案与回归分诊卡；
   - **Then** 界面文案与 2.2 节唯一标准文案一致，不包含 `HTTP 502`、`NotAllowedError`、`断签`、`逾期`、`欠债`、`FSRS` 等任何 2.1 节禁用词，且断流时已生成文本保留率为 `100%`。
5. **AC-05（GB 45438-2025 导出双标识不可缺失）**
   - **Given** 学习者在包含 AI 批注的空间内点击导出 Markdown 或 PDF；
   - **When** 导出文件生成完成；
   - **Then** Markdown 顶部含显式来源声明且末尾含合法 JSON 结构的 `<!-- aistudy-ai-provenance: ... -->` 注释；PDF 页脚含 `9pt` 显式来源声明且文件元数据含 `AIGC=` 隐式字段。
6. **AC-06（隐私三级模式零枚举泄露）**
   - **Given** 学习者进入「设置 · 数据与隐私」切换数据处理模式；
   - **When** 页面渲染三个模式选项；
   - **Then** 界面仅展示人类语言标题（`仅本地阅览` / `本地优先` / `区域云端同步`）及功能边界说明，DOM 中不出现 `read_only`、`local_only`、`regional_cloud` 等原始枚举字符串，且前厅主画布零隐私横幅污染。
7. **AC-07（L2 账号注销无暗黑模式）**
   - **Given** 学习者在「设置 · 数据与隐私」点击「注销账号」；
   - **When** L2 确认模态框弹出；
   - **Then** 模态框内清晰列出永久删除清单并内置「注销前一键导出」快捷按钮；在未正确输入确认短语前，危险确认按钮保持 `disabled` 状态；全程无情感挽留弹窗或隐藏冷却入口。
8. **AC-08（暗黑模式对比度与动效降级）**
   - **Given** 操作系统开启暗黑模式（`dark`）及减弱动态效果（`prefers-reduced-motion: reduce`）；
   - **When** 学习者切换「学习辅助态」与「独立验证/撤梯态」并展开 Layer 2 抽屉；
   - **Then** 所有正文文字对比度达到 WCAG AA/AAA，双模式通过顶栏 2px 细线与模式胶囊清晰区分（无红色警报），且所有过渡动画与加载动效均即时静默切换（无 `>200ms` 延迟或弹跳闪烁）。
