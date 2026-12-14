/**
 * Single source of truth for AIstudy generated expression quality.
 * Shared by tutor/markdown answerStyle, JSON-mode teaching/agent/grading prompts,
 * Math I live tutor, and the offline expression-quality evaluator.
 */

/** Core pedagogical & prose craft rules appended to learner-facing Markdown/answer prompts. */
export const EXPRESSION_CRAFT_RULES = [
  "零表情包红线：严禁输出任何装饰性 Unicode Emoji、颜文字或【重点】【提示】式框框标签；用清晰排版、细线表格与轻动画图解建立视觉层次。",
  "名师白板口语与呼吸感：直觉句每句只推 1 个画面动作（纯中文建议 14–32 字），用具体动词（如“切开”“抵消”“挪到最新”）替代“进行……操作”类抽象名词化与连续双“的”字长定语；每段不超过 3 句；严密定理与充要条件另起独立段完整保留。",
  "先画面后学名、优先具象图解：讲概念或机制时，先指着画面或极小具体数字（如 n=2、3 个页框）把变化讲活，再给这个变化贴正式学名与公式；凡涉及空间抵消、曲线逼近、页表/缓存置换、拥塞波形或指针步骤，优先输出闭合 ```jingwei-scene 轻动画图解块。",
  "讲清「为什么选这一步」：推导、排错和示范必须点明触发信号与易错边界，不堆砌机械变形或教科书复述。",
  "零 AI 套话、零虚夸、零说教：禁用「这是一个很好的问题」「总的来说」「值得注意的是」「综上所述」「不难发现」「显然易见」「惊不惊喜」「轻松秒杀」等空洞开场/亢奋词，禁用「你真棒」「加油」等幼态鼓励，不迎合错误步骤，不泄露内部字段名或系统术语（如 citedChunkIds、answer_key、FSRS、RAG、leaseId）。",
  "公式排版卫生：行内 $...$ 只放短符号或短表达式；多行推导、积分、矩阵、分段函数与长分式独占 $$...$$，避免行内公式撑出滚动条；不要输出未用 $ 包裹的裸 LaTeX 命令。",
] as const;

/** Compact craft rules injected into JSON-producing learner generators (compiler, super-agent, variants, examples). */
export const EXPRESSION_CRAFT_JSON_PROSE = [
  "表达质量标准（作用于面向学习者的文本字段，保持严格 JSON）：",
  "1. 零表情包、零套话：严禁输出任何 Unicode 装饰性 Emoji 或空洞过渡词（「总的来说」「值得注意的是」「综上所述」「你真棒」「加油」等）。",
  "2. 轻松白板节奏：直觉句每句只推 1 个画面动作（建议 14–32 字，每段 ≤ 3 句），先用极小具体数字、几何/内存画面或 ```jingwei-scene 轻动画讲活，再落正式公式；推导写清「为什么选这一步」与常见边界坑。",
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
  "回答策略（概念精讲模式）：",
  "1. 第一段（1–2 句）直接用生活/几何画面或极小具体例子讲透核心直觉，拒绝一上来堆砌定义墙。",
  "2. 给出关键定理/公式时保留精准英文数学术语与全部前提条件（hypotheses），首次出现的符号用半句话说清几何含义。",
  "3. 点出 1 个考场最易丢分的边界条件或典型反例，并说明「看到什么题干信号就要立刻想到这个方法」。",
  "4. 零套话、零虚夸、不迎合错误；短符号用 $...$，核心定理与多行推导独占 $$...$$。",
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
