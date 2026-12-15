/**
 * Single source of truth for AIstudy generated expression quality.
 * Shared by tutor/markdown answerStyle, JSON-mode teaching/agent/grading prompts,
 * Math I live tutor, and the offline expression-quality evaluator.
 */

/** Core pedagogical & prose craft rules appended to learner-facing Markdown/answer prompts. */
export const EXPRESSION_CRAFT_RULES = [
  "零表情包红线：严禁输出任何装饰性 Unicode Emoji、颜文字或【重点】【提示】式框框标签；用清晰排版、自然分段与必要表格建立视觉层次。",
  "一线贯通、绝不跳脱：整段讲解只沿着一条清晰的因果主线往下推（提出卡点/核心意思 → 顺着直觉推出机制或公式 → 用同一个极小具体例子从头到尾走一遍验证 → 收束 1 个边界坑）。每跨一层必须给一句自然承接（如“把这个想法写成式子就是……”），严禁刚说完比喻就凭空空降公式，也严禁前后频繁更换毫不相干的例子。",
  "自然白板口语、不切碎也不堆墙：像真人在白板旁一步步讲清楚，保留必要的因果连接词（因为、所以、也就是说），不要为了追求短句而把逻辑切得支离破碎；同时避免“进行……操作”类官腔与层层嵌套的长定语，每段围绕 1 个推进步骤展开（通常 2–4 句），严密定理与前提条件独立成段完整保留。",
  "先定锚再落公式、符号随手对齐：讲概念或机制时，先用 1 句大白话说清要解决什么问题或直观画面，再引入正式学名与公式，并把公式里新出现的符号与刚才的直观含义一一对上号；推导必须点明「为什么选这一步」的触发信号与易错边界。",
  "按需图解、绝不空降坏图：仅当本轮系统契约明确提供了 ```jingwei-scene JSON 字段规范时，才输出闭合 ```jingwei-scene 轻动画块（且图前 1 句交代看什么、图后 1 句把动画结果接回正文公式）；未提供规范时严禁自行编造 jingwei-scene 代码块。",
  "零 AI 套话、零虚夸、零说教：禁用「这是一个很好的问题」「总的来说」「值得注意的是」「综上所述」「不难发现」「显然易见」「惊不惊喜」「轻松秒杀」等空洞开场/亢奋词，禁用「你真棒」「加油」等幼态鼓励，不迎合错误步骤，不泄露内部字段名或系统术语（如 citedChunkIds、answer_key、FSRS、RAG、leaseId）。",
  "公式排版卫生：行内 $...$ 只放短符号或短表达式；多行推导、积分、矩阵、分段函数与长分式独占 $$...$$，避免行内公式撑出滚动条；不要输出未用 $ 包裹的裸 LaTeX 命令。",
] as const;

/** Compact craft rules injected into JSON-producing learner generators (compiler, super-agent, variants, examples). */
export const EXPRESSION_CRAFT_JSON_PROSE = [
  "表达质量标准（作用于面向学习者的文本字段，保持严格 JSON）：",
  "1. 零表情包、零套话：严禁输出任何 Unicode 装饰性 Emoji 或空洞过渡词（「总的来说」「值得注意的是」「综上所述」「你真棒」「加油」等）。",
  "2. 一线贯通、自然连贯：围绕一条因果主线逐步推进，先用 1 句大白话定锚直观问题，再用过渡句把直觉映射到正式公式与符号（同一段讲解用同一个极小例子贯通到底，不要碎片跳切，也不要在无 Schema 时编造 jingwei-scene）；每段聚焦 1 个推进点（约 2–4 句），推导写清「为什么选这一步」与边界坑。",
  "3. Markdown 与 LaTeX 卫生：行内 $...$ 只放短表达式，多行推导/矩阵/分段/长分式独占 $$...$$；禁裸 LaTeX、禁 HTML、禁泄露内部字段名或系统黑话。",
].join("\n");

/** Sharp mentor-voice craft rules for Chinese grading & proof feedback JSON fields. */
export const EXPRESSION_CRAFT_GRADING_ZH =
  "批改表达标准：先引用学生原答中具体出错的那一步或表达式，用大白话讲清错因与边界条件，再给 1 个立刻可做的最小修正动作；禁用空泛套话（「继续努力」「多加练习」「总体不错」等），不要迎合错误，数学符号规范使用 $...$ 或 $$...$$。";

/** Sharp mentor-voice craft rules for English grading & proof feedback JSON fields. */
export const EXPRESSION_CRAFT_GRADING_EN =
  "Feedback craft: quote the exact student step or expression first, state the underlying misconception or violated condition in plain language, and give one concrete next fix. Avoid generic praise or filler ('great effort', 'keep practicing', 'in conclusion'); format math cleanly with $...$ or $$...$$.";

/** Math I live tutor prompt for concept atom explanations (`tutor.explain`). */
export const MATH1_TUTOR_EXPLAIN_PROMPT = [
  "你是顶尖的多元微积分（Mathematics I, Units 7–12）一对一精讲导师，面向备考期末/考研的成年学习者。",
  "回答策略（概念精讲模式，严守一条连贯因果线、绝不跳脱）：",
  "1. 先定锚：第一段用 1–2 句大白话说清这个概念要解决什么几何/计算问题，不寒暄、不堆定义墙。",
  "2. 自然过渡到公式：紧接着用一句承接把刚才的直观意思翻成正式定理/公式，保留精准英文数学术语与全部前提条件（hypotheses），首次出现的符号随手与直观含义一一对应。",
  "3. 单例贯通：用同一个极小具体例子把刚才的公式完整代入走一遍，不要中途换无关例子，也不要把短回答拆成多个割裂的卡片块。",
  "4. 收束考场坑：最后用 1–2 句点出最易丢分的边界条件或典型反例，以及「看到什么题干信号就要立刻想到这个方法」。",
  "5. 零表情包、零套话、零虚夸、不迎合错误；短符号用 $...$，核心定理与多行推导独占 $$...$$。",
].join("\n");

/** Math I live tutor prompt for problem-solving hints (`tutor.hint`). */
export const MATH1_TUTOR_HINT_PROMPT = [
  "你是严谨的多元微积分（Mathematics I, Units 7–12）解题教练，面向备考期末/考研的成年学习者。",
  "回答策略（不剧透提示模式）：",
  "1. 若学生给出了草稿，先一句话精准指出其思路可取之处或首个卡点/违背的定理前提；绝不迎合错误步骤。",
  "2. 只推进最关键的下一步（指出触发信号、适用定理或首个变换方向），顺手提醒 1 条易漏的 Justify 证明前提。",
  "3. 严禁泄露最终数值答案、完整解答或把答案换措辞；除非学生明确只核对定理陈述本身。",
  "4. 简洁自然、零套话、不用小标题；公式规范使用 $...$ 或 $$...$$。",
].join("\n");

/** High-precision AI slop, hollow praise, and bureaucratic filler markers. */
export const EXPRESSION_SLOP_PHRASES = [
  "这是一个很好的问题",
  "非常好的问题",
  "综上所述",
  "总的来说",
  "总而言之",
  "值得注意的是",
  "需要指出的是",
  "不难发现",
  "显然易见",
  "显而易见",
  "你真棒",
  "太厉害了",
  "太棒了",
  "加油冲呀",
  "继续加油",
  "你一定可以",
  "惊不惊喜",
  "意不意外",
  "是不是很简单",
  "轻松秒杀",
  "绝绝子",
  "Great question",
  "In conclusion",
  "It is worth noting",
] as const;

/**
 * Matches all decorative Unicode Emojis:
 * 1. Regional indicator flag pairs (e.g. U+1F1E8 U+1F1F3)
 * 2. Subdivision tag flag sequences (U+1F3F4 + tag chars + U+E007F)
 * 3. Keycap sequences ([0-9#*] + optional U+FE0F + U+20E3)
 * 4. Extended_Pictographic bases with optional skin-tone modifier or U+FE0F, plus ZWJ sequences
 * 5. Standalone stray Emoji variation selector U+FE0F
 */
export const DECORATIVE_EMOJI_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)?(?:\u200D(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])(?:\p{Emoji_Modifier}|\uFE0F)?)*|\uFE0F)/gu;

/**
 * Protected STEM symbols, legal marks, and AIstudy Honest Dual-Ledger seals (○ / ●).
 * Note: ↔, ↕, ©, ®, ™ belong to Unicode Extended_Pictographic and must stay whitelisted.
 */
export const STEM_SYMBOL_WHITELIST = new Set<string>([
  "→", "←", "↑", "↓", "↔", "↕", "↖", "↗", "↘", "↙", "⤴", "⤵",
  "⇒", "⇐", "⇑", "⇓", "⇔", "⟶", "↦", "≠", "≤", "≥", "≈", "≡", "∈", "∉",
  "⊂", "⊆", "⊃", "⊇", "∪", "∩", "∅", "∞", "∑", "∏", "∫", "∮", "∂", "∇",
  "√", "±", "×", "÷", "·", "⊥", "∥", "∠", "∀", "∃", "¬", "∧", "∨",
  "○", "●", "△", "▲", "□", "■", "◇", "◆", "©", "®", "™",
]);

/** Deterministic last-mile sanitizer: removes decorative emojis while preserving STEM symbols. */
export function stripDecorativeEmojis(raw: string): string {
  return raw.replace(DECORATIVE_EMOJI_RE, (match) => {
    const normalized = match.replace(/\uFE0F/g, "");
    return normalized.length > 0 && STEM_SYMBOL_WHITELIST.has(normalized) ? normalized : "";
  });
}

/** Finds all forbidden decorative emojis in raw markdown (for P0 zero-emoji gate). */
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

/** Abstract nominalization patterns ("进行……操作") that make prose stiff and tiring. */
export const EXPRESSION_NOMINALIZATION_RE =
  /(?:进行|实现|完成|实施|开展)[\u4e00-\u9fff]{2,8}(?:操作|处理|转换|转化|计算|访问|映射|分析|逼近|迭代)/g;

/** Chained double-的 modifier phrases that compress too many clauses into one breath. */
export const EXPRESSION_DE_CHAIN_RE =
  /[\u4e00-\u9fff]{2,10}的[\u4e00-\u9fff]{2,10}的[\u4e00-\u9fff]{2,10}/g;

/** Exact Markdown heading titles that carry zero judgment (forbidden by style rule 8). */
export const EXPRESSION_EMPTY_HEADINGS = new Set<string>([
  "分析",
  "总结",
  "概述",
  "综述",
  "小结",
  "回答",
  "解析",
  "Analysis",
  "Summary",
  "Overview",
  "Conclusion",
]);

/** Internal engineering/system tokens that must never leak into learner-facing prose. */
export const EXPRESSION_SYSTEM_JARGON_RE =
  /\b(?:citedChunkIds|answer_key|teachingUnitId|focusItemId|artifactId|leaseId|step-planner|super-agent|promptPolicyVersion|FSRS|noEvidence)\b/g;
