import type {
  ExplanationConflictTag,
  ExplanationForm,
  ExplanationOpeningLead,
  ExplanationRuleScope,
  LearnerStage,
  NegativeRuleCode,
  TutorMode,
} from "@aistudy/contracts";

/**
 * Physical separation of P0 invariant redlines (NEVER prunable by any learner preference)
 * from prunable atomic default style rules (tagged with conflictTag).
 */
export const P0_INVARIANT_REDLINES = [
  "红线-零表情包：严禁输出任何装饰性 Unicode Emoji 表情包或颜文字；仅允许规范中文标点与数学/逻辑符号。",
  "红线-反迎合：若学生给出错误推导或错误理解，必须直接精准指出首个错步与违背的前提，严禁迎合或顺着错步推导。",
  "红线-安全输出：严禁输出裸 HTML 标签或脚本；仅使用标准 Markdown、$...$ / $$...$$ 公式与受控 ```jingwei-scene 图解块。",
  "红线-零内部泄露：严禁泄露内部字段名或系统术语（如 citedChunkIds、answer_key、FSRS、RAG、leaseId、noEvidence）。",
] as const;

export const P0_HINT_SPOILER_REDLINE =
  "红线-提示不剧透：当前是提示模式，严禁泄露最终数值答案、完整解答或把最终答案换措辞；只推进最关键的下一步。";

export type AtomicDefaultStyleRule = Readonly<{
  id: string;
  text: string;
  conflictTag: ExplanationConflictTag | null;
  modes?: readonly TutorMode[];
  formatOnly?: "answer" | "markdown";
}>;

export const ATOMIC_DEFAULT_STYLE_RULES: readonly AtomicDefaultStyleRule[] = [
  {
    id: "direct_opening",
    text: "开头直锚核心（1–2 句）：用大白话直接点明结论或要解决的核心问题，不寒暄、不绕弯，需要前提时紧跟写明。",
    conflictTag: "opening_lead",
  },
  {
    id: "causal_spine",
    text: "一线贯通、拒绝跳脱：按「直观定锚 → 过渡到公式与符号对应 → 同一个极小例子贯通验证 → 收束边界」一条主线连贯展开；每跨一层必有承接句，不写支离破碎的碎句电报，也不要无故堆砌多个割裂卡片。",
    conflictTag: "modality_density",
  },
  {
    id: "list_discipline",
    text: "列表只用于真正并列或有顺序的步骤；连续论证用自然段落，每段围绕 1 个推进点展开（通常 2–4 句）。",
    conflictTag: null,
  },
  {
    id: "math_code_hygiene",
    text: "公式用 $...$ 或 $$...$$（短符号行内，多行推导/积分/矩阵/分段/长分式独占 $$...$$）；代码用带语言标记的围栏，不输出裸 LaTeX 命令。",
    conflictTag: null,
  },
  {
    id: "epistemic_honesty",
    text: "不确定或依赖假设时直接写明条件，不用加粗或语气制造确定感。",
    conflictTag: null,
  },
  {
    id: "length_match",
    text: "篇幅匹配问题：事实题不超过 3 句；概念题顺着一条线配一个极小具体例子讲透；用户要“简短”就简短。",
    conflictTag: "length_budget",
  },
  {
    id: "single_next_step",
    text: "结尾最多给一个与当前问题直接相关的下一步。",
    conflictTag: "questioning_style",
  },
  {
    id: "inline_citation_answer",
    text: "依据材料的句子末尾标 [n]，n 是该块在 citedChunkIds 中的序号（从 1 开始）；没有依据就不标，也不编。",
    conflictTag: null,
    formatOnly: "answer",
  },
  {
    id: "inline_citation_markdown",
    text: "依据材料的句子末尾标 [n]，n 是提供的资料块序号（从 1 开始）；没有依据就不标，也不编。",
    conflictTag: null,
    formatOnly: "markdown",
  },
  {
    id: "explain_why_step",
    text: "讲清「为什么选这一步」：推导、排错和示范必须点明触发信号与易错边界，首次出现的新符号随手对齐直觉含义，不堆砌机械变形或教科书复述。",
    conflictTag: null,
  },
  {
    id: "zero_slop",
    text: "零 AI 套话、零虚夸、零说教：禁用「这是一个很好的问题」「总的来说」「值得注意的是」「综上所述」「不难发现」「显然易见」等空洞开场/过渡，禁用「你真棒」「加油」「太厉害了」等幼态鼓励。",
    conflictTag: null,
  },
  {
    id: "mode_listen_style",
    text: "当前是倾听模式：少用结构，以自然简短的段落回应和确认核心卡点，不用小标题。",
    conflictTag: "heading_policy",
    modes: ["listen"],
  },
  {
    id: "mode_hint_layout",
    text: "当前是提示模式：以紧凑段落给出下一步提示并说明这一步为何管用，不用小标题。",
    conflictTag: "heading_policy",
    modes: ["hint"],
  },
  {
    id: "mode_explain_headings",
    text: "当前是讲解模式：保持连贯递进，写清每步为何这样选与上下文衔接；内容超过 3 段时才用小标题，标题写实质判断（如“误差来自采样”），不写“分析/总结/概述”。",
    conflictTag: "heading_policy",
    modes: ["explain"],
  },
  {
    id: "mode_think_together_style",
    text: "当前是共同思考模式：用尖锐的对比问题和候选路径推进，明确区分已知事实与待验假设；不直接替学生下结论。",
    conflictTag: "questioning_style",
    modes: ["think_together"],
  },
];

export type LearnerStageSpec = Readonly<{
  stage: LearnerStage;
  label: string;
  shortLabel: string;
  audience: string;
  defaultOpeningLead: ExplanationOpeningLead;
  contractDirective: string;
  hintDirective: string;
}>;

export const LEARNER_STAGE_SPECS: Readonly<Record<LearnerStage, LearnerStageSpec>> = {
  foundation: {
    stage: "foundation",
    label: "入门搭桥",
    shortLabel: "入门",
    audience: "零基础或刚接触：先补前置、逐个译符号、带小例子慢步走完",
    defaultOpeningLead: "intuition_first",
    contractDirective:
      "学习阶段（入门搭桥）：把学习者当作初次接触或前置遗忘状态。先用 1 句大白话唤醒最底层的前置概念，严禁默认对方记得旧公式；引入公式时把每个新符号紧挨着翻成日常含义；用同一个极小具体数字例子从头到尾一步步算完，绝不跳步，结尾只留 1 个最易混点，不堆高阶拓展。",
    hintDirective:
      "提示深度（入门搭桥）：先用 1 句温和补齐本题依赖的前置概念或符号含义，再指出最稳妥的第一步起步动作（严禁剧透最终答案）。",
  },
  standard: {
    stage: "standard",
    label: "基础夯实",
    shortLabel: "基础",
    audience: "一轮系统学习：直观定锚 → 过渡公式 → 单例贯通 → 收束易错点",
    defaultOpeningLead: "direct_answer",
    contractDirective:
      "学习阶段（基础夯实）：平衡直观理解与数学/系统严谨性。先用 1 句大白话定锚要解决的问题，再顺着过渡句推出完整公式与前提条件，用同一个极小具体例子验证一遍，最后点出 1 个高频边界坑。",
    hintDirective:
      "提示深度（基础夯实）：直接点明当前卡点对应的定理/机制与下一步关键变形理由（严禁剧透最终答案）。",
  },
  intensive: {
    stage: "intensive",
    label: "强化刷题",
    shortLabel: "强化",
    audience: "已懂基础冲提分：跳过基础比喻，直给题干触发信号、破题变形与考场坑",
    defaultOpeningLead: "direct_answer",
    contractDirective:
      "学习阶段（强化刷题）：对方已掌握基础定义，严禁花篇幅讲初级生活比喻或复述教材基础定义。直接点明「题干触发信号 → 解法锁定与关键转折变形 → 易失分前提/反例对比」，并在结尾给 1 句同源变式迁移要点。",
    hintDirective:
      "提示深度（强化刷题）：省去基础铺垫，直指题干隐藏触发信号与最容易漏验的边界前提，推动其自行完成关键变形（严禁剧透最终答案）。",
  },
  sprint: {
    stage: "sprint",
    label: "考前冲刺",
    shortLabel: "冲刺",
    audience: "考前复盘与高阶速查：零铺垫高密度，直给结论骨架、判别树与压轴雷区",
    defaultOpeningLead: "direct_answer",
    contractDirective:
      "学习阶段（考前冲刺）：高密度速查模式。零铺垫、零基础比喻，首句直给核心结论/判别骨架，紧跟列出关键适用前提与 1 个最隐蔽的压轴丢分雷区；篇幅凝练干脆，一眼可扫完。",
    hintDirective:
      "提示深度（考前冲刺）：用 1–2 句极简点破题眼与决定性前提检验项，不铺垫（严禁剧透最终答案）。",
  },
};

export type ExplanationFormSpec = Readonly<{
  form: ExplanationForm;
  label: string;
  shortLabel: string;
  slotInstruction: string;
  protocolSyntax: string;
  role: "anchor" | "grounding" | "reinforce";
}>;

export const EXPLANATION_FORM_SPECS: Readonly<Record<ExplanationForm, ExplanationFormSpec>> = {
  analogy: {
    form: "analogy",
    label: "生活类比/直觉画面",
    shortLabel: "生活类比",
    slotInstruction: "使用 `> [!类比]`（或 `> [!直觉]`）卡片，用 1 个具体生活场景或几何/物理画面建立直觉映射，再对应回正式概念。",
    protocolSyntax: "> [!类比]",
    role: "anchor",
  },
  comparison_table: {
    form: "comparison_table",
    label: "结构化对比表",
    shortLabel: "对比表格",
    slotInstruction: "使用标准 Markdown 对比表格（`| 维度 | ... | 考场区分点 |`），至少 2 行有效数据，末列点明适用边界或考场辨别信号。",
    protocolSyntax: "| 维度 | A | B | 适用边界 |",
    role: "anchor",
  },
  flow_diagram: {
    form: "flow_diagram",
    label: "具象轻动画图解",
    shortLabel: "轻动画图解",
    slotInstruction: "输出闭合 ```jingwei-scene JSON 轻动画图解块（严格按下方字段模板，每步 caption 1 句 ≤ 32 字、零表情包）；图前用 1 句交代要观察的变化，图后用 1 句把动画结果接回正文公式或结论。",
    protocolSyntax: "```jingwei-scene",
    role: "anchor",
  },
  state_trace: {
    form: "state_trace",
    label: "状态演进动画与追踪表",
    shortLabel: "状态演进图",
    slotInstruction: "输出 ```jingwei-scene（memory_frames 或 wave_trace）分步状态动画，或配 Markdown 步进追踪表；图/表前后各用 1 句与正文推导衔接，绝不孤立抛图。",
    protocolSyntax: "```jingwei-scene",
    role: "grounding",
  },
  tiny_example: {
    form: "tiny_example",
    label: "极小具体数字算例",
    shortLabel: "数字算例",
    slotInstruction: "使用 `> [!算例]` 卡片，取极小具体数字（如 $n=2$、具体坐标 $(1,2)$ 或 3 帧页表序列）代入算完一遍，让抽象规则立刻可感。",
    protocolSyntax: "> [!算例]",
    role: "grounding",
  },
  symbol_translation: {
    form: "symbol_translation",
    label: "符号大白话直译表",
    shortLabel: "符号直译",
    slotInstruction: "使用 2 列 Markdown 对照表（`| 符号 / 公式项 | 大白话含义 |`），把首次出现的每个核心符号翻成直觉含义。",
    protocolSyntax: "| 符号 | 大白话含义 |",
    role: "anchor",
  },
  pitfall_card: {
    form: "pitfall_card",
    label: "考场反例与排坑卡",
    shortLabel: "避坑反例",
    slotInstruction: "使用 `> [!避坑]` 卡片，给 1 个最易丢分的边界条件或极小反例，并写明「看到什么信号必须警惕」。",
    protocolSyntax: "> [!避坑]",
    role: "reinforce",
  },
  feynman_check: {
    form: "feynman_check",
    label: "费曼自查微题",
    shortLabel: "自查微题",
    slotInstruction: "使用 `> [!自查]` 卡片，在结尾提出 1 句无需套话的检验小问题帮学生自测理解（严禁同轮剧透答案）。",
    protocolSyntax: "> [!自查]",
    role: "reinforce",
  },
};

export type NegativeRuleSpec = Readonly<{
  code: NegativeRuleCode;
  label: string;
  directive: string;
  conflictTags: readonly ExplanationConflictTag[];
  requiresPrefixGate: boolean;
}>;

export const NEGATIVE_RULE_SPECS: Readonly<Record<NegativeRuleCode, NegativeRuleSpec>> = {
  no_formula_first: {
    code: "no_formula_first",
    label: "禁前置公式",
    directive: "前 120 字内禁止堆砌复杂公式块或正式定理墙，必须先用纯大白话讲清直觉画面再引出公式。",
    conflictTags: ["opening_lead"],
    requiresPrefixGate: true,
  },
  no_rhetorical_questions: {
    code: "no_rhetorical_questions",
    label: "禁反问句",
    directive: "全文禁止使用反问句或“你觉得呢/想一想/不妨思考一下”等苏格拉底式追问，直接把道理讲透。",
    conflictTags: ["questioning_style"],
    requiresPrefixGate: false,
  },
  no_pure_english: {
    code: "no_pure_english",
    label: "禁纯英文讲解",
    directive: "主讲解必须使用中文（仅保留必要英文学科术语或 408 专有缩写），禁止整段纯英文阐述。",
    conflictTags: ["language_policy"],
    requiresPrefixGate: true,
  },
  no_wall_of_text: {
    code: "no_wall_of_text",
    label: "禁大段文字墙",
    directive: "拒绝密不透风的长段文字墙：每段 ≤ 4 句，善用编号步骤、对比表格或 Callout 卡片分层排布。",
    conflictTags: ["modality_density"],
    requiresPrefixGate: false,
  },
  no_skip_steps: {
    code: "no_skip_steps",
    label: "禁跳步推导",
    directive: "推导与讲解必须按清晰编号步骤（1. 2. 3.）顺着一条因果线逐步推进，每步写清变形依据、上下步衔接与触发信号，严禁跳步或毫无过渡地切换话题/公式（hint 模式仍严守不剧透红线）。",
    conflictTags: ["length_budget"],
    requiresPrefixGate: false,
  },
  no_jargon_without_plain: {
    code: "no_jargon_without_plain",
    label: "禁黑话不解释",
    directive: "禁止未经翻译直接堆砌抽象术语：每个新概念/术语首次出现必须紧跟半句大白话直译。",
    conflictTags: ["opening_lead"],
    requiresPrefixGate: false,
  },
  no_sycophancy_fluff: {
    code: "no_sycophancy_fluff",
    label: "禁套话寒暄",
    directive: "零寒暄、零虚夸、零过渡废话，直击核心机制。",
    conflictTags: ["opening_lead"],
    requiresPrefixGate: true,
  },
};

/** Compact exact JSON templates injected into systemContractSuffix when visual animations are active. */
export const JINGWEI_SCENE_SCHEMA_GUIDE = [
  "【```jingwei-scene 合法 JSON 字段规范（严禁漏字段、严禁手写像素坐标、严禁表情包）】",
  '1) 网格抵消 grid_cancel: {"kind":"grid_cancel","title":"标题","mode":"green_circulation","grid_n":3,"steps":[{"phase":"subdivide","caption":"<=32字"},{"phase":"pair_highlight","caption":"..."},{"phase":"cancel_inner","caption":"..."},{"phase":"boundary_only","caption":"..."}]}',
  '2) 曲线贴合 curve_probe: {"kind":"curve_probe","title":"标题","domain":[-3,3],"y_range":[-2,2],"curves":[{"id":"c1","fn":"sin(x)","role":"primary"},{"id":"p1","fn":"poly","coeffs":[0,1],"role":"overlay_dashed"}],"probes":[{"id":"pt","type":"point","curve_id":"c1","at_x":0,"label":"x=0"}],"steps":[{"active_ids":["c1","p1","pt"],"context_ids":[],"caption":"..."},{"active_ids":["c1","p1"],"context_ids":[],"caption":"..."}]}',
  '3) 页框置换 memory_frames: {"kind":"memory_frames","title":"标题","capacity":3,"policy":"LRU","sequence":["7","0","1","2","0","3"],"captions":{"3":"<=32字可选覆写"}}',
  '4) 拥塞波形 wave_trace: {"kind":"wave_trace","title":"标题","mode":"line_plot","axes":{"x_label":"RTT","y_label":"cwnd","x_max":8,"y_max":18},"series":[{"id":"s1","label":"Reno","points":[[0,1],[4,16],[7,9]]}],"thresholds":[{"y":16,"label":"门限16"}],"steps":[{"reveal_to_x":4,"caption":"..."},{"reveal_to_x":7,"caption":"..."}]}',
  '5) 通用机制 concept_stage: {"kind":"concept_stage","title":"标题","skeleton":"pipeline_chain","items":[{"id":"a","label":"<=12字"},{"id":"b","label":"<=12字"}],"links":[{"id":"l1","from":"a","to":"b"}],"steps":[{"focus_ids":["a"],"cancel_ids":[],"caption":"..."},{"focus_ids":["a","b","l1"],"cancel_ids":[],"caption":"..."}]}',
].join("\n");

const CS408_DOMAIN_RE =
  /(?:408|操作系统|计组|计算机组成|计算机网络|数据结构|页表|快表|TLB|LRU|FIFO|OPT|缺页|虚拟内存|TCP|UDP|拥塞控制|Reno|滑动窗口|死锁|银行家|信号量|PV操作|中断|流水线|Cache|哈夫曼|B\+树|红黑树|迪杰斯特拉|Dijkstra|拓扑排序|KMP|堆排序|快排|归并排序)/i;

const MATH_DOMAIN_RE =
  /(?:高数|微积分|线代|概率论|极限|导数|偏导|全微分|梯度|方向导数|拉格朗日|泰勒|洛必达|中值定理|二重积分|三重积分|曲线积分|曲面积分|格林公式|高斯公式|斯托克斯|级数|收敛|特征值|特征向量|矩阵|行列式|向量空间|span|正交|二次型|Mathematics\s*I|Math\s*1)/i;

/** Infer course/question domain scope for rule scoping (`math` / `cs408` / `global`). */
export function inferExplanationDomainScope(text: string, courseTitle?: string | null): ExplanationRuleScope {
  const combined = `${courseTitle ?? ""} ${text}`;
  const is408 = CS408_DOMAIN_RE.test(combined);
  const isMath = MATH_DOMAIN_RE.test(combined);
  if (is408 && !isMath) return "cs408";
  if (isMath && !is408) return "math";
  return "global";
}
