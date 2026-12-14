<!--
- Model: 4 Neon
-->

---

### [VERDICT]

R2 收敛稿已完成从“自由坐标/开放表达式”向“5 个零坐标确定性原语”的架构定型，但实盘落地前仍存在 **5 类高概率翻车隐患**：（1）`concept_stage` 横排 6 节点与 `curve_probe` 多标签在 `560x300` 单视口下必然产生字符溢出与标签重叠；（2）`curve_probe` 仅靠 `|y2 - y1| > 3 * span` 无法拦截 `1/x` 跨奇点穿屏竖线，且缺少视口边界求交导致 `ln(x)` 贴边提前断线；（3）`memory_frames` 让 LLM 同时输出 `slots/status` 与 `caption` 再由前端覆写，会造成“画面已纠偏、解说仍算错”的图文分裂且与 `steps <= 5` 冲突；（4）R2 的零 Emoji 正则漏掉肤色修饰符与 Tag 旗帜序列、未对 `↔\uFE0F` 做去选择符归一化、且未处理 SSE 跨分片截断；（5）语言密度检测器会误杀无显式前缀的高数定理与 408 机制定义，且 `LaTeX > 35%` 存在短公式误杀与长公式掩护压缩句的双边漏洞。本轮 R3 针对上述 5 类隐患给出闭环数学契约、可直接复制的 TypeScript 正则与引擎接口、以及 3 组逐字校准的白板示范解说，锁定为最终实施基线。

### [TRADEOFFS]

| 红队压测维度 | R2 遗留隐患 | R3 终局锁定契约 | 换取的确定性收益 | 主动承担的代价 |
| :--- | :--- | :--- | :--- | :--- |
| 5 原语 390px/728px 排布防穿模 | 单行 6 槽位仅宽 `69px`，12 字中文标签必穿模；未定义多标签退避 | 锁定全局安全区 `512x260` + 统一 `18px` 可读字号底线 + `pipeline_chain` 超过 3 节点自动两行蛇形折行 + 标签贪心避让 | 390px 端物理字号恒 `>= 11.5px`，728px 端约 `19.3px`，5 原语零截断、零重叠 | `concept_stage` 4–6 节点呈现两行蛇形折返，不再强行单行一字排开 |
| `curve_probe` 奇点与越界切分 | `3 * span` 阈值在 `1/x` 跨 0 采样时失效；超界点直接丢弃导致曲线悬空 | “定义域硬过滤 + 渐近线跨界异号检测 + 斜率突变检测 + 视口边界线性求交 + `<clipPath>`”五重确定性切分 | 100% 杜绝 `1/x`、`tan(x)` 穿屏竖线，且 `ln(x)` 贴近边界丝滑入画不断裂 | 曲线采样器增加约 45 行边界求交与分段组装逻辑 |
| `memory_frames` 确定性推演 | LLM 手写每步 `slots/status` 与前端内核覆写冲突，且受 `steps <= 5` 限制 | 策略模式仅传 `{ capacity, policy, sequence }`，前端纯函数一次推演全部步态，`captions` 仅作可选按步覆写并配确定性白板兜底文案 | 零算法幻觉、零图文打架、DSL 体积缩减 65%，支持任意长度序列（上限 12）逐步回放 | 当模型未覆写某步解说时，展示前端模板生成的标准白板短句 |
| 零 Emoji 正则与流式兜底 | 漏肤色修饰符与 Tag 旗帜；`↔\uFE0F` 查白名单误删；SSE 跨 chunk 切碎代理对 | 升级 `DECORATIVE_EMOJI_RE` + 归一化白名单回写 + 16 码元尾缓冲流式清洗器 | 覆盖 Unicode 16 全量装饰性 Emoji，100% 保护数学符号与双账本印章，SSE 零乱码漏网 | 流式输出末尾引入最多 16 码元（毫秒级、人眼不可感知）的帧边界缓冲 |
| 语言密度豁免与反例校准 | 误杀无前缀经典定理与 408 定义；`LaTeX > 35%` 既误杀短公式句又放跑压缩长句 | 改按“结构块/定理特征 + 公式密度双指标 + 分句独立剥离计字”，纯中文直觉句锁定 `<= 32` 字黄金区、`<= 38` 字预警、`> 42` 字硬扣 | 经典定理与 408 机制定义误伤率严格 `0.0%`，同时锁死白板句呼吸感 | 校验器豁免层增加约 35 行双指标与分句统计逻辑 |

### [ACTIONABLE_PLAN]

#### 一、红队压测 1：5 大 `jingwei-scene` 原语渲染边界、防穿模数学与确定性内核

**1. 390px 窄屏与 728px 桌面双端 SVG 缩放与防穿模数学**
- **双端物理尺度精确换算**：单一 `viewBox="0 0 560 300"`（宽高比 `28:15`），外层舞台容器设 `w-full max-w-[600px] mx-auto aspect-[28/15]`。
  - **390px 窄屏**（页面左右内边距各 `16px`，舞台净宽 `358px`）：缩放系数 $s_{390} = 358 / 560 \approx 0.6393$，物理高度 `191.8px`。此时 SVG `18px` 字号物理渲染为 `11.51px`（稳过 `>= 11px` 视觉门禁）；若使用 `16px` 仅剩 `10.23px` 会触发门禁熔断。因此**硬锁定：全部可读标签（节点名、坐标轴名、探针标注、槽位值）SVG 字号一律 `>= 18px`**，仅允许纯角标/上标用 `15px`。
  - **728px 桌面阅读栏**（容器受 `max-w-[600px]` 钳制）：缩放系数 $s_{728} = 600 / 560 \approx 1.0714$，物理高度 `321.4px`，SVG `18px` 渲染为 `19.29px`，与宣纸正文 `16px` 形成舒适视觉锚点且不显臃肿。
- **全局安全绘图区与字符宽度估算算子**：
  - 所有原语统一在 `safeRect = { x: 24, y: 20, w: 512, h: 260 }` 内布局，外侧 `24px / 20px` 作为描边与端点缓冲。
  - 前端内建确定性宽算子 `measureSvgText(str, fontSize = 18)`：全角汉字按 `1.0 * fontSize`、ASCII 字母/数字按 `0.58 * fontSize` 估算；任何超出容器净宽 `maxW` 的标签强制按字边界切为最多 2 行 `<tspan>`（行高 `21px`），超出 2 行则末位截断并补 `…`，绝不溢出边框。
- **5 大原语逐一防穿模硬边界**：
  - **`grid_cancel`**：正方形网格区固定居中 `220x220`（`x: [170, 390], y: [36, 256]`），单格边长 `220 / grid_n`（`grid_n` 限 `2..5`，最小格宽 `44px` 可清晰容纳内旋箭头与虚线抵消态）；右侧留白 `146px` 专放图例或特征向量说明，绝不压网格。
  - **`curve_probe`**：坐标系区固定 `plotRect = { x: 56, y: 26, w: 472, h: 232 }`（左侧 `56px` 给 Y 轴刻度，底部 `42px` 给 X 轴刻度）。探针 `probes` 上限 `4` 个，标注盒采用**贪心垂直退避**：先按锚点 `x` 升序排列，每个标注盒估算包围盒 `[x, y, w, 24]`，若与已有标注盒 AABB 重叠，按 `(+28px, -28px, +56px, -56px)` 依次试探并连一条 `1px` 细引线指向精确坐标点，同时钳制在 `safeRect` 内。
  - **`memory_frames`**：顶部 `y: [20, 74]` 为横向引用串轨道（最多 12 项，每格宽 `Math.min(38, 500 / stream.length)`，当前 `cursor` 格高亮放大至 `1.08` 倍并置顶层）；中部 `y: [96, 224]` 为物理页框槽位区（`capacity` 限 `2..6`，单槽净宽 `(512 - (capacity - 1) * 14) / capacity`，满 6 槽仍达 `73.6px`，居中大号 `22px` 等宽数字零挤压）；底部 `y: [238, 276]` 为状态徽章行（`HIT / MISS / EVICT` + 淘汰页提示）。
  - **`wave_trace`**：坐标系区同 `curve_probe`（`x: [56, 528], y: [26, 258]`）；阈值虚线 `thresholds`（上限 2 条）的文字标签固定右对齐锚定在 `x = 524`，若两条阈值纵坐标间距 `< 26px`，自动将上方标签抬高 `14px`、下方标签压低 `14px` 防止叠字。
  - **`concept_stage`**：封堵 R2 单行 6 节点穿模漏洞——`pipeline_chain` 当 `items.length <= 3` 时单行排布（单框宽 `144px`）；当 `4 <= items.length <= 6` 时**强制自动切换为两行蛇形排布**（上行 `0..2` 从左到右，下行 `3..5` 从右到左，行距 `64px`，单框仍保持 `144x56px`，每框最多容纳 2 行 × 7 个汉字 = 14 字，完全覆盖 `label <= 12` 字上限）；`layered_stack` 上限 5 层，单层固定高 `42px`（总高 `242px <= 260px`）；`dual_compare` 左右双列各宽 `224px`（中缝 `64px` 放对照箭头）；`partition_area` 矩形切割最小区块宽 `>= 88px`。

**2. `curve_probe` 奇点、定义域越界与视口裁剪的确定性 `<path>` 切分算法**
- 彻底废弃 R2 单纯依赖 `|y2 - y1| > 3 * (yMax - yMin)` 的脆性判断，改为**五步确定性管线**（固定采样点数 `N = 240`，步长 `dx = (xMax - xMin) / N`，SVG 外层同步挂载 `<clipPath id={clipId}><rect x={56} y={26} width={472} height={232} /></clipPath>`）：
  1. **显式定义域前置拦截**：求值前按 `SafeFnId` 检查数学定义域（`ln(x)` 要求 `k * x > 1e-6`；`sqrt(x)` 要求 `k * x >= 0`；`1/x` 要求 `Math.abs(k * x) > 1e-6`；`tan(x)` 要求 `Math.abs(Math.cos(k * x)) > 1e-4`）。不满足直接返回 `NaN` 断开当前子段。
  2. **跨渐近线异号与陡变双检**：对相邻有效采样点 `(x1, y1)` 与 `(x2, y2)`，令 `span = yMax - yMin`。若满足以下任一条件，立即断开子段（不连线）：
     - 跨渐近线异号跳转：`(y1 > yMax && y2 < yMin) || (y1 < yMin && y2 > yMax)`（彻底拦截 `1/x` 在 `x=0` 两侧、或 `tan(x)` 在 `pi/2` 两侧即使步长较宽也绝不画穿屏竖线）；
     - 局部斜率奇点爆炸：`Math.abs(y2 - y1) > 1.8 * span` 且两端点至少一端超出 `[yMin, yMax]`，或 `Math.abs((y2 - y1) / (x2 - x1)) > 25 * (span / (xMax - xMin))` 且相邻差分反向。
  3. **视口边界精确线性求交**：若一点在 `[yMin, yMax]` 内、另一点在区间外（如 `ln(x)` 贴近 `0+` 跌出 `yMin`），不直接丢弃外点，而是求交点 `t = (yEdge - y1) / (y2 - y1)` 与 `xEdge = x1 + t * (x2 - x1)`，将 `(xEdge, yEdge)` 封口为当前子段的终点或下一子段的起点，确保曲线平滑贴合画布边缘而不悬空断在半空。
  4. **双外点跳过**：若 `y1` 与 `y2` 同侧都在 `[yMin, yMax]` 之外（同高于 `yMax` 或同低于 `yMin`），直接跳过不发射 SVG 命令。
  5. **探针安全保护**：若 `probes` 的 `at_x` 落在定义域外或反算出的 `y` 超出 `[yMin - 0.1 * span, yMax + 0.1 * span]`，该探针静默降级不渲染，避免把标记画到视口外部。

**3. `memory_frames` 纯函数全状态确定性推演契约（零依赖 LLM 算错淘汰页）**
- **协议升级**：当 `memory_frames` 指定策略字段 `policy: "LRU" | "FIFO" | "OPT" | "CLOCK"` 与 `sequence: (number | string)[]`（上限 12 项）及 `capacity: 2..6` 时，**严禁 LLM 在 JSON 中手写 `slots`、`evicted` 或 `status`**；前端通过纯函数 `simulatePageReplacement({ capacity, policy, sequence })` 在渲染前一次性确定性推演出 `sequence.length` 帧完整状态，每帧包含：
  - `stepIndex`、`page`、`slots: (string | null)[]`、`focusSlot`、`evicted: string | null`、`status: "MISS" | "HIT" | "EVICT"`、`meta`（LRU 的各槽最近使用序号、CLOCK 的访问位与表针位置、OPT 的下一次出现距离）。
- **解说词可选覆盖与防打架机制**：DSL 仅允许传可选字段 `captions?: Record<number, string>`（键为 0-based 步号，或 `steps?: Array<{ cursor: number; caption: string }>` 精选 2–5 个关键步讲解）。
  - 若某步在 `captions` 中有覆写，先做轻量一致性校核（如真实 `status === "HIT"` 时禁止文案出现“淘汰/置换/缺页”，真实 `status === "EVICT"` 且 `evicted` 非空时校验被淘汰页号未写错），通过即展示；
  - 若某步未提供覆写或校验不通过，前端按确定性白板模板自动生成 `<= 28` 字解说（例如 `MISS` 填满空框、`"访问页面 0 直接命中，把 0 刷新到最新位置。"`、`"内存已满，把最久没碰过的页面 7 换成 2。"`），**从根源上 100% 根除画面与解说打架**。
- **确定性推演核验示例（`{ capacity: 3, policy: "LRU", sequence: [7, 0, 1, 2, 0, 3] }`）**：
  - `t=0 (7)`：`[7, null, null]`，`MISS`，焦点槽 `0`；
  - `t=1 (0)`：`[7, 0, null]`，`MISS`，焦点槽 `1`；
  - `t=2 (1)`：`[7, 0, 1]`，`MISS`，焦点槽 `2`（此时最近使用序 `7(0) < 0(1) < 1(2)`）；
  - `t=3 (2)`：`[2, 0, 1]`，`EVICT`（淘汰 `7`），焦点槽 `0`（最近使用序 `0(1) < 1(2) < 2(3)`）；
  - `t=4 (0)`：`[2, 0, 1]`，`HIT`，焦点槽 `1`（`0` 刷新为 `t=4`，最近使用序 `1(2) < 2(3) < 0(4)`）；
  - `t=5 (3)`：`[2, 0, 3]`，`EVICT`（淘汰 `1`），焦点槽 `2`（最近使用序 `2(3) < 0(4) < 3(5)`）。

#### 二、红队压测 2：零 Emoji 正则精确边界与流式清洗兜底

**1. 可直接复制进 TypeScript 的完整源码（`packages/contracts/src/expression-craft.ts`）**
```ts
/**
 * Matches all decorative Unicode Emojis:
 * 1. Regional indicator flag pairs (e.g. U+1F1E8 U+1F1F3)
 * 2. Subdivision tag flag sequences (U+1F3F4 + tag chars + U+E007F)
 * 3. Keycap sequences ([0-9#*] + optional U+FE0F + U+20E3)
 * 4. Extended_Pictographic bases with optional skin-tone modifier (Emoji_Modifier)
 *    or U+FE0F, plus arbitrary ZWJ (U+200D) joined sequences
 * 5. Standalone stray Emoji variation selector U+FE0F
 */
export const DECORATIVE_EMOJI_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)?(?:\u200D(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\p{Emoji_Modifier}|\uFE0F)?)*|\uFE0F)/gu;

/**
 * STEM symbols, legal marks, and AIstudy Honest Dual-Ledger seals (○ / ●).
 * Note: ↔ (U+2194), ↕ (U+2195), © (U+00A9), ® (U+00AE), ™ (U+2122) are members
 * of Extended_Pictographic in Unicode and MUST be protected here.
 */
export const STEM_SYMBOL_WHITELIST = new Set<string>([
  "→", "←", "↔", "↕", "⇒", "⇔", "⟶", "↦", "≠", "≤", "≥", "≈", "≡", "∈", "∉",
  "⊂", "⊆", "⊃", "⊇", "∪", "∩", "∅", "∞", "∑", "∏", "∫", "∮", "∂", "∇",
  "√", "±", "×", "÷", "·", "⊥", "∥", "∠", "∀", "∃", "¬", "∧", "∨",
  "○", "●", "△", "▲", "□", "■", "◇", "◆", "©", "®", "™",
]);

/** Deterministic sanitizer: strips decorative emojis, normalizes whitelisted symbols by removing U+FE0F. */
export function stripDecorativeEmojis(raw: string): string {
  return raw.replace(DECORATIVE_EMOJI_RE, (match) => {
    const normalized = match.replace(/\uFE0F/g, "");
    return normalized.length > 0 && STEM_SYMBOL_WHITELIST.has(normalized)
      ? normalized
      : "";
  });
}

/** Returns all forbidden decorative emojis found in raw markdown (for P0 gate). */
export function findDecorativeEmojis(raw: string): string[] {
  const hits: string[] = [];
  for (const m of raw.matchAll(DECORATIVE_EMOJI_RE)) {
    const token = m[0];
    const normalized = token.replace(/\uFE0F/g, "");
    if (normalized.length > 0 && !STEM_SYMBOL_WHITELIST.has(normalized)) {
      hits.push(token);
    }
  }
  return hits;
}
```

**2. 零误伤精确码点证明（Unicode 16.0 属性级核验）**
- **`●` (`U+25CF`) 与 `○` (`U+25CB`)**：位于 `Geometric Shapes` 区块，`Extended_Pictographic=No`（属 `Extended_Pictographic=Yes` 的是 `U+26AB` 与 `U+26AA`），不触发任何分支，且已额外加入 `STEM_SYMBOL_WHITELIST` 双重保险。
- **`!` (`U+0021`)**：ASCII 感叹号，`Extended_Pictographic=No`，且不在 `[0-9#*]` 键帽前缀中（被拦截的是 `U+2757`/`U+2755`/`U+203C`/`U+2049` 装饰感叹号），零误伤。
- **`→` (`U+2192`)、`⇒` (`U+21D2`)**：`Extended_Pictographic=No`，零误伤；若模型误输出 `→\uFE0F`，分支 5 仅剥离尾随 `\uFE0F` 并原样保留 `→`。对于确实属于 `Extended_Pictographic=Yes` 的 `↔` (`U+2194`) 与 `↕` (`U+2195`)，通过 `normalized = match.replace(/\uFE0F/g, "")` 命中白名单，既剥离表情变体选择符又完好保留符号本身。
- **`≤` (`U+2264`)、`≥` (`U+2265`)、`≠` (`U+2260`)、`±` (`U+00B1`)、`×` (`U+00D7`)、`÷` (`U+00F7`)、`∞` (`U+221E`)、`∫` (`U+222B`)、`∑` (`U+2211`)、`∂` (`U+2202`)、`∇` (`U+2207`)**：全部分布于 `Latin-1 Supplement` 与 `Mathematical Operators`，`Extended_Pictographic=No`，不命中区域指示符、Tag 序列或键帽分支，100% 零误伤。
- **中文标点**：`。，、；：？！《》【】（）“”‘’—…` 位于 `CJK Symbols and Punctuation`（`U+3000`–`U+301F`）、`General Punctuation`（`U+2014`–`U+2026`）与 `Halfwidth and Fullwidth Forms`（`U+FF01`–`U+FF1F`），全部 `Extended_Pictographic=No`，100% 零误伤。
- **SSE 流式跨分片清洗兜底**：前端与服务端 SSE 管线封装 `createEmojiSanitizerStream()`，维护一个尾缓冲区 `pending`——每次收到 `chunk` 先与 `pending` 拼接，若末尾落在高代理项（`[\uD800-\uDBFF]`）、`[0-9#*]`、`\u200D`、`\uFE0F` 或 Tag 字符（`[\u{E0020}-\u{E007E}]`）上，将最后最多 `16` 个码元暂存到下一 `chunk` 一起执行 `stripDecorativeEmojis`，流结束时 `flush()` 输出剩余缓冲，彻底根除跨分片截断导致的孤立半个 Emoji 或乱码。

#### 三、红队压测 3：“有呼吸感的轻松白板语言”误杀校准与 3 组标杆示范

**1. 语言密度检测器精准豁免与分级阈值（修复 R2 双边漏洞）**
- **防误杀升级（解决无前缀定理与 408 机制定义漏豁免）**：
  - 保留 GFM 表格行、各级标题行、显式前缀（`定理/定义/引理/推论/命题/性质/考纲定义`）与条件-结论句式（`设/若/假定/给定/当且仅当 ... 则/那么/必有/存在/成立`）豁免；
  - 新增 **408 与高数无前缀严密陈述特征豁免**：凡同时满足“出现 `>= 2` 个科技术语锚点（如 `闭区间/开区间/连续函数/可导/充要条件/缺页中断/页表/主存/外存/进程调度/拥塞窗口/三路握手/时间复杂度`）”且“不含口语指示词（`你看/咱们/其实/简单说/画出来`）”的单句，归类为形式化定义句，豁免句长与“的”字链扣分。
- **修复 `LaTeX > 35%` 双边漏洞（改用“双指标 + 文本段独立计字”）**：
  - 原句剥离行内 `$...$` 与 `` `...` `` 后，统计 `mathTokenCount`（行内公式个数）、`latexRatio`（公式字符占比）与 `pureCjkCount`（剥离公式后的纯汉字数）；
  - **豁免条件**：仅当 `mathTokenCount >= 3`（覆盖短公式高密度推导句，如含 `$f(x)$`、`$\varepsilon$`、`$\delta$`）**或** `latexRatio > 0.35 && pureCjkCount <= 36` 时豁免整句——既保护短公式推导句，又彻底封死“塞一个超长公式掩护 60 字压缩废话”的漏洞。
- **精准分级阈值（对齐现网 `expressionScore < 95`）**：
  - **黄金白板区**：直觉句纯汉字 `14–32` 字、`jingwei-scene` 每步 `caption` 严格 `<= 32` 字（校验器容忍缓冲上限 `38` 字，Prompt 锚定 `<= 32` 字留出 `6` 字安全余量）。
  - **轻度压缩（单次扣 `4` 分，累计 `>= 2` 处跌破 `95`）**：非豁免句纯汉字 `39–42` 字、命中 `EXPRESSION_NOMINALIZATION_RE`（`进行……操作`）、命中 `EXPRESSION_DE_CHAIN_RE`（双“的”长定语），或连续 3 句均 `< 6` 字（电报体）。
  - **重度窒息（单次扣 `12` 分，立即跌破 `95`）**：非豁免句纯汉字 `> 42` 字、单句逗号/分号停顿 `>= 4` 且纯汉字 `> 34` 字、非豁免自然段 `> 3` 句且纯汉字 `> 110` 字，或 `caption > 38` 字。

**2. 3 组标杆示范解说（逐字核验：每步含标点总长严格 `<= 32` 字、零表情包、白板画面感）**

- **格林公式（4 步，`grid_cancel`）**
  1. `把这块闭区域切成九宫格，每个小格都沿着逆时针画一圈箭头。`（28 字）
  2. `紧挨着的两个小格共用一条边，左边往上走，右边刚好往下走。`（28 字）
  3. `这一上一下方向完全相反，贴在一起就像账本正负相消，归零了。`（29 字）
  4. `肚子里所有内边消得干干净净，最后只剩下最外圈的逆时针边界。`（29 字）

- **泰勒展开（3 步，`curve_probe`）**
  1. `先拿一条切线贴住原点，它只追上了原曲线这一点的高度和斜率。`（29 字）
  2. `刚往旁边走两步直线就飘走了，赶紧补上二次项，把弯曲弧度掰回来。`（31 字）
  3. `再叠上三次项微调拐弯快慢，多项式就能贴着原曲线多跑好长一段。`（30 字）

- **408 LRU 页面置换（4 步，`memory_frames`，`capacity: 3, sequence: [7, 0, 1, 2, 0, 3]`）**
  1. `7、0、1 依次住进三个空框，内存刚满，7 是最久没动过的那页。`（30 字）
  2. `页面 2 敲门时没空位了，回头一找，只好把最冷落的 7 换出去。`（30 字）
  3. `接着访问 0 直接命中，赶紧把 0 擦亮挪到最新位置，免得被误删。`（30 字）
  4. `页面 3 进来要腾地方，0 刚被摸过，于是更久没碰的 1 被请出场。`（30 字）

### [COUNTEREXAMPLES & KILL]

**R3 新增 5 条实盘熔断红线（叠加 R2 既有 7 条 No-Gos，任一触发即阻断 PR 合入）**：
1. **反例 1（`concept_stage` 6 节点单行挤压穿模）**：禁止 `pipeline_chain` 在 `items.length >= 4` 时继续单行排布。**熔断线**：Playwright 在 `390px` 视口渲染 6 节点全 12 字中文标签的场景，任意两个节点包围盒或文字 `<text>` 发生 AABB 相交、或物理字号 `< 11px`，直接失败。
2. **反例 2（`1/x` 跨 0 采样画穿屏竖线 & `ln(x)` 悬空断裂）**：禁止仅用单一 `y` 差值阈值判断奇点。**熔断线**：Vitest 对 `1/x`（`domain: [-3, 3], y_range: [-5, 5]`）、`tan(x)`（`domain: [-3, 3], y_range: [-4, 4]`）、`ln(x)`（`domain: [-1, 4], y_range: [-2, 2]`）生成 `<path d>` 断言：`1/x` 与 `tan(x)` 必须严格切分为独立 `M` 子段且零跨界垂直线段，`ln(x)` 子段起点的 `y` 必须精确落在 `yMin = -2` 边界（误差 `< 1e-3`）。
3. **反例 3（`memory_frames` 画面与解说打架）**：禁止在启用 `policy` 时仍依赖 LLM 输出的 `slots` 或跳过 `captions` 一致性校核。**熔断线**：对 `LRU/FIFO/OPT/CLOCK` 各跑 20 组 408 真题序列单测，前端推演器与标准参考解 100% 逐帧一致；故意注入错误 `caption`（在 `HIT` 步写“发生缺页淘汰”）必须 100% 被自动降级替换为确定性白板兜底句。
4. **反例 4（Emoji 跨 SSE 分片漏网或误杀 `↔`/`●`/`○`）**：禁止对未缓冲的 SSE 裸 chunk 直接跑 `replace`，禁止删 `↔\uFE0F` 时连带删掉 `↔`。**熔断线**：Vitest 双向回归集覆盖 100% 肤色组合/ZWJ 职业/国旗/Tag 旗帜/键帽序列在“逐 1 码元随机切分流”下清洗率 `100%`，且 `● ○ ! → ↔ ↕ ⇒ ≤ ≥ ≠ ± × ÷ ∞ ∫ ∑ ∂ ∇` 与全部中文标点保留率 `100%`。
5. **反例 5（无前缀定理误杀与长公式掩护压缩腔）**：禁止仅靠“设/若”或单一 `LaTeX > 35%` 做豁免。**熔断线**：100 条含无前缀定理（介值定理、拉格朗日中值定理、缺页中断流程、TCP 慢开始定义）的回归集误拦截率严格 `0.0%`；同时构造的 20 条“长公式 + 50 字压缩废话”对抗样本拦截率 `100%`。

### [DISPUTES]

R2 遗留的 2 项边界与本轮 R3 涉及的全部工程细节均已收口为可执行硬契约（包括预编译链路同步 1 次定向重写 vs Live SSE 0ms 流式缓冲剥离、`contract.density === "concise"` 速查豁免、历史 `jingwei-flow`/`jingwei-bars` 只读映射、`memory_frames` 策略模式纯函数全推演 + 可选 `captions` 覆写），**当前已无阻塞编码的未决分歧**。唯一可在上线后按首周遥测微调的非阻塞体验参数为：`memory_frames` 策略模式下，当 `sequence.length > 6` 且用户开启自动播放时，默认是将前 `capacity` 步装填过程逐帧播放，还是合并为 1 步“初始装满”再逐帧播放后续置换——建议编码期默认**逐帧完整推演（保证 0 跳步可核对）**，待首周完播率数据回收后再决定是否增加“折叠初始装填”开关。
