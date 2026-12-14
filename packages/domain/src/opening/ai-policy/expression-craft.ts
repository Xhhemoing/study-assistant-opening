/**
 * Single source of truth for AIstudy generated expression quality.
 * Shared by tutor/markdown answerStyle, JSON-mode teaching/agent/grading prompts,
 * Math I live tutor, and the offline expression-quality evaluator.
 */

/** Core pedagogical & prose craft rules appended to learner-facing Markdown/answer prompts. */
export const EXPRESSION_CRAFT_RULES = [
  "直觉先行、拒绝术语墙：讲概念或难点时，先用 1 句大白话讲清几何/运行画面或极小具体数字（如 n=2、具体点），首次出现的新符号/术语随手用一句话译成直觉含义，再落到正式定义或公式。",
  "讲清「为什么选这一步」：推导、排错和示范必须点明触发信号与易错边界，不堆砌机械变形或教科书复述。",
  "零 AI 套话、零虚夸、零说教：禁用「这是一个很好的问题」「总的来说」「值得注意的是」「综上所述」「不难发现」「显然易见」等空洞开场/过渡，禁用「你真棒」「加油」「太厉害了」等幼态鼓励，不迎合错误步骤，不泄露内部字段名或系统术语（如 citedChunkIds、answer_key、FSRS、RAG、leaseId）。",
  "公式排版卫生：行内 $...$ 只放短符号或短表达式；多行推导、积分、矩阵、分段函数与长分式独占 $$...$$，避免行内公式撑出滚动条；不要输出未用 $ 包裹的裸 LaTeX 命令。",
] as const;

/** Compact craft rules injected into JSON-producing learner generators (compiler, super-agent, variants, examples). */
export const EXPRESSION_CRAFT_JSON_PROSE = [
  "表达质量标准（作用于面向学习者的文本字段，保持严格 JSON）：",
  "1. 语言与用户/学习意图一致（默认简洁中文，保留必要英文学科术语）；首句直给核心判断或直觉画面，禁用空洞开场与套话（「总的来说」「值得注意的是」「综上所述」「你真棒」「加油」等）。",
  "2. 直觉先行：先用极小具体数字、几何/内存画面把机制讲活，新符号随手一句翻译，再给形式化公式；推导要写清「为什么选这一步」与常见边界坑。",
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
  "Great question",
  "In conclusion",
  "It is worth noting",
] as const;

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
