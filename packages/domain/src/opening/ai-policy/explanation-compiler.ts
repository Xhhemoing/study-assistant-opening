import type {
  CompiledExplanationContract,
  ExplanationConflictTag,
  ExplanationDensityValue,
  ExplanationForm,
  ExplanationLanguageValue,
  ExplanationOpeningLead,
  ExplanationProfileV1,
  ExplanationRuleScope,
  LearnerStage,
  NegativeRuleCode,
  TurnExplanationOverride,
  TutorMode,
} from "@aistudy/contracts";
import { tutorRequestText } from "../composer-intent";
import {
  EXPLANATION_FORM_SPECS,
  JINGWEI_SCENE_SCHEMA_GUIDE,
  LEARNER_STAGE_SPECS,
  NEGATIVE_RULE_SPECS,
  P0_HINT_SPOILER_REDLINE,
  P0_INVARIANT_REDLINES,
} from "./style-registry";

export type ExplanationQuestionCategory =
  | "fact"
  | "concept"
  | "comparison"
  | "process"
  | "derivation"
  | "code";

export type CompileExplanationInput = {
  mode: TutorMode;
  category?: ExplanationQuestionCategory;
  format: "markdown" | "answer" | "json";
  domainScope: ExplanationRuleScope;
  userMessage: string;
  profile?: ExplanationProfileV1;
  turnOverride?: TurnExplanationOverride | null;
  spoilerGuard?: {
    enabled: boolean;
    forbiddenTokens?: readonly string[];
  };
  /** Newly persisted habit confirmation summary to acknowledge transparently in this turn. */
  turnReceiptNotice?: string;
  /** Blocked P0 redline jailbreak reason to communicate calmly without complying. */
  blockedRedlineNotice?: string;
};

const COMPARE_CUE_RE = /(?:区别|对比|异同|比较|vs\.?|versus|有什么不同|差异)/i;
const PROCESS_CUE_RE = /(?:步骤|流程|过程|怎么算|如何求|怎么解|推导|证明|演进|追踪|怎么实现)/i;
const CODE_CUE_RE = /(?:代码|实现|算法|伪代码|复杂度|时间复杂度|空间复杂度|程序|C\+\+|Python|SQL)/i;
const FACT_CUE_RE = /^(?:什么是|啥是|.+是什么[？?]?$|.+的定义是什么[？?]?$|what is .{1,28}\??$)/i;

/** Lightweight deterministic category inference for adaptive 2+1 composition. */
export function inferExplanationCategory(userMessage: string): ExplanationQuestionCategory {
  const trimmed = userMessage.trim();
  if (COMPARE_CUE_RE.test(trimmed)) return "comparison";
  if (CODE_CUE_RE.test(trimmed)) return "code";
  if (PROCESS_CUE_RE.test(trimmed)) return "derivation";
  if (trimmed.length < 25 && FACT_CUE_RE.test(trimmed)) return "fact";
  return "concept";
}

function scopeWeight(ruleScope: ExplanationRuleScope, activeScope: ExplanationRuleScope): number {
  if (ruleScope === activeScope && activeScope !== "global") return 2;
  if (ruleScope === "global") return 1;
  return 0;
}

function emphasisRank(level: "normal" | "emphasized" | "hard_locked"): number {
  return level === "hard_locked" ? 3 : level === "emphasized" ? 2 : 1;
}

/**
 * 5-layer conflict-pruning compiler:
 * P0 Redlines > P1 TurnOverride > P2 Persistent hard_locked (domain > global)
 * > P3 Persistent emphasized/normal > P4 Pruned default craft rules.
 */
export function compileExplanationContract(input: CompileExplanationInput): CompiledExplanationContract {
  const category = input.category ?? inferExplanationCategory(input.userMessage);
  const profile = input.profile;
  const override = input.turnOverride ?? null;
  const isHint = input.mode === "hint";
  const spoilerEnabled = isHint || Boolean(input.spoilerGuard?.enabled);

  // Collect scoped persistent rules sorted by (emphasisRank desc, domainScope specificity desc)
  const scopedForms = (profile?.preferredForms ?? [])
    .filter((r) => scopeWeight(r.scope, input.domainScope) > 0)
    .sort((a, b) => emphasisRank(b.emphasisLevel) - emphasisRank(a.emphasisLevel) || scopeWeight(b.scope, input.domainScope) - scopeWeight(a.scope, input.domainScope));

  const scopedForbidden = (profile?.forbiddenRules ?? [])
    .filter((r) => scopeWeight(r.scope, input.domainScope) > 0)
    .sort((a, b) => emphasisRank(b.emphasisLevel) - emphasisRank(a.emphasisLevel) || scopeWeight(b.scope, input.domainScope) - scopeWeight(a.scope, input.domainScope));

  const scopedPinned = (profile?.pinnedDirectives ?? [])
    .filter((r) => r.enabled && scopeWeight(r.scope, input.domainScope) > 0)
    .sort((a, b) => emphasisRank(b.emphasisLevel) - emphasisRank(a.emphasisLevel) || scopeWeight(b.scope, input.domainScope) - scopeWeight(a.scope, input.domainScope));

  // Resolve scalar preferences with P1 > P2 > P3 > P4
  const learnerStage: LearnerStage =
    override?.learnerStage ?? profile?.learnerStage?.value ?? "standard";
  const stageSpec = LEARNER_STAGE_SPECS[learnerStage];

  // Scope pacing to the current turn, including the existing faster/deeper buttons.
  const request = input.userMessage.normalize("NFKC");
  const ownRequest = tutorRequestText(input.userMessage);
  const count = ownRequest.match(/(?:最多|不超过|只用|只要|限|控制在|用|写成|压缩成)\s*([一二两三四五1-5])\s*句/u)?.[1];
  const maxSentences = count ? ("一二三四五".indexOf(count.replace("两", "二")) + 1 || Number(count)) : undefined;
  const lines = ownRequest.split(/[，,。！？；;\n]/u)
    .filter(clause => !/(?:不要|别|不用|无需|不必|禁止|不想|不是|不要求)\s*(?:再|把.{1,12})?\s*(?:最多|不超过|只用|控制在|限|压缩成|写成)/u.test(clause))
    .map(clause => clause.match(/(?:最多|不超过|只用|控制在|限|压缩成|写成)\s*([一二两三四五六七八九十]|10|[1-9])\s*行(?!列|矩阵|代码)/u)?.[1])
    .find(Boolean);
  const lineGuide = lines ? "最多写" + lines + "行，每行只写一个关键变形和理由，用行内公式。不要空行、标题、总结或额外例题。" : "";
  const direct = /讲快一?点|略去.{0,6}基础|直接(?:说|讲完|给出|写出)|答完即停|只(?:讲|说)这一步|不要继续提问/u.test(request);
  const expand = /讲细一?点|详细地?讲|补充中间步骤|逐步推导|每一步的理由/u.test(request);
  const stepDetailRequested = Boolean(override?.forbidden?.includes("no_skip_steps")) && !maxSentences && !direct;
  const density: ExplanationDensityValue = maxSentences || lines ? "concise" : override?.density
    ?? (expand ? "deep" : direct ? "concise" : stepDetailRequested && profile?.density?.value === "concise" ? "balanced" : profile?.density?.value ?? "balanced");
  const reviewReasoning = input.mode === "explain" &&
    /推导|证明|点积验证|验证.{0,10}(?:公式|结论|等式)|受力|惯性|力学|刹车|制动|肩带|安全带|正交投影|(?:公式|分母|加速度).{0,12}(?:为什么|怎么来)|(?:为什么|为啥).{0,12}(?:公式|分母|平方|加速|减速)|\b(?:derive|prove)\b/iu.test(request);

  const language: ExplanationLanguageValue =
    override?.language ?? profile?.language?.primary ?? "zh-CN";

  const keepEnglishTerms: boolean =
    override?.keepEnglishTerms ?? profile?.language?.keepEnglishTerms ?? true;

  const openingLead: ExplanationOpeningLead =
    override?.openingLead ??
    profile?.structure?.openingLead ??
    (scopedForbidden.some((r) => r.code === "no_formula_first") || override?.forbidden?.includes("no_formula_first")
      ? "intuition_first"
      : stageSpec.defaultOpeningLead);

  // Hint mode never allows headings unless explicitly requested, while P0 spoiler redline ALWAYS stays intact
  const allowHeadings: boolean =
    override?.allowHeadings ?? profile?.structure?.allowHeadings ?? (input.mode === "explain");

  // Resolve forbidden rules (P1 merges with P2/P3; if P1 explicitly chooses English, exempt no_pure_english for this turn)
  const mustNotSet = new Set<NegativeRuleCode>();
  const hardLockedForbiddenSet = new Set<NegativeRuleCode>();

  for (const r of scopedForbidden) {
    if (r.code === "no_pure_english" && language === "en") continue;
    mustNotSet.add(r.code);
    if (r.emphasisLevel === "hard_locked") hardLockedForbiddenSet.add(r.code);
  }
  for (const code of override?.forbidden ?? []) {
    if (code === "no_pure_english" && language === "en") continue;
    mustNotSet.add(code);
    hardLockedForbiddenSet.add(code);
  }

  // Anti-boilerplate check: short fact lookup without explicit multi-form request stays crisp single-block
  const isShortFact =
    category === "fact" &&
    input.userMessage.trim().length < 25 &&
    !(override?.forms && override.forms.length > 0);

  // Resolve mustForms with adaptive 2+1 composition law (max 3 forms per turn, <= 3 callouts)
  const mustForms: ExplanationForm[] = [];
  const hardLockedForms: ExplanationForm[] = [];
  const pushForm = (form: ExplanationForm, hard: boolean) => {
    if (form === "feynman_check" && mustNotSet.has("no_rhetorical_questions") && !override?.forms?.includes("feynman_check")) {
      return;
    }
    if (isHint && form === "tiny_example" && !override?.forms?.includes("tiny_example")) {
      return;
    }
    if (!mustForms.includes(form) && mustForms.length < 3) {
      mustForms.push(form);
    }
    if (hard && !hardLockedForms.includes(form) && hardLockedForms.length < 3) {
      hardLockedForms.push(form);
    }
  };

  // P1 explicit turn forms first (highest priority, always enforced as hard for this turn)
  for (const form of override?.forms ?? []) {
    pushForm(form, true);
  }

  // P2/P3 persistent forms (skipped on concise/short-fact unless hard_locked and not exempted by P1)
  if (!isHint) {
    for (const rule of scopedForms) {
      const isHard = rule.emphasisLevel === "hard_locked";
      if ((isShortFact || density === "concise") && !isHard) continue;
      if (override?.exemptHardLocks && override.forms?.length && !isHard) continue;
      pushForm(rule.form, isHard);
    }
  } else {
    // In hint mode, only non-spoiler helpful forms (analogy / pitfall_card / symbol_translation) can apply
    for (const rule of scopedForms) {
      if (rule.form === "analogy" || rule.form === "pitfall_card" || rule.form === "symbol_translation") {
        pushForm(rule.form, rule.emphasisLevel === "hard_locked");
      }
    }
  }

  // Adaptive 2+1 composition enrichment when user has no explicit forms & is in explain mode on non-trivial topic
  const adaptive2Plus1 =
    input.mode === "explain" &&
    !isShortFact &&
    density !== "concise" &&
    mustForms.length === 0 &&
    input.format !== "json";

  // Active conflict tags to prune conflicting default rules in provider-request.ts
  const conflictTags = new Set<ExplanationConflictTag>();
  if (openingLead !== "direct_answer" || mustForms.includes("analogy") || mustNotSet.has("no_formula_first")) {
    conflictTags.add("opening_lead");
  }
  if (override?.allowHeadings !== undefined || profile?.structure?.allowHeadings !== undefined) {
    conflictTags.add("heading_policy");
  }
  if (density !== "balanced" || learnerStage === "foundation" || learnerStage === "sprint" || mustNotSet.has("no_skip_steps") || mustForms.length >= 2) {
    conflictTags.add("length_budget");
  }
  if (language !== "zh-CN" || mustNotSet.has("no_pure_english")) {
    conflictTags.add("language_policy");
  }
  if (mustNotSet.has("no_rhetorical_questions") || mustForms.includes("feynman_check")) {
    conflictTags.add("questioning_style");
  }
  if (mustForms.length > 0 || learnerStage !== "standard" || mustNotSet.has("no_wall_of_text")) {
    conflictTags.add("modality_density");
  }

  const pinnedDirectives = [
    ...scopedPinned.map((p) => p.directive),
    ...(override?.customNote ? [override.customNote] : []),
  ].slice(0, 5);

  // Build structural skeleton slots
  const skeletonSlots: string[] = [];
  for (const form of mustForms) {
    const spec = EXPLANATION_FORM_SPECS[form];
    skeletonSlots.push(`[必含形态·${spec.shortLabel}] ${spec.slotInstruction}`);
  }
  if (adaptive2Plus1) {
    if (learnerStage === "foundation") {
      skeletonSlots.push("入门搭桥主线：按「① 1 句大白话补前置概念 → ② 逐步把直觉过渡到公式并逐项翻译新符号 → ③ 用同一个极小具体例子从头算到尾不跳步 → ④ 1 句提醒最易混点」连贯讲完；正文以自然段落/步骤为主，不堆卡片（Callout ≤ 1）。");
    } else if (learnerStage === "intensive") {
      skeletonSlots.push("强化刷题主线：跳过初级比喻，按「① 题干触发信号与解法锁定 → ② 核心转折变形与前提核验 → ③ 易失分边界/反例对比 → ④ 1 句同源变式迁移」紧凑讲清；保持连贯步骤，默认 Callout ≤ 1。");
    } else if (learnerStage === "sprint") {
      skeletonSlots.push("考前冲刺骨架：零铺垫，按「① 核心结论/公式判别树 → ② 必须核验的前提清单 → ③ 1 个压轴失分雷区」高密度收口，不讲基础比喻，不堆砌卡片。");
    } else if (category === "comparison") {
      skeletonSlots.push("单线对比主线：先用 1 句点明两者的根本分歧，再用 1 张紧凑对比表对齐关键维度（末列写清什么时候选哪个），最后用同一个小场景套进两边走一遍验证；正文保持连贯，不要堆砌多余卡片。");
    } else if (input.domainScope === "cs408") {
      skeletonSlots.push("单线递进主线：先 1 句说清要解决的系统矛盾，再顺着「触发 → 动作 → 结果」连贯推演（用同一个小例子如 3 个页框从头走到尾，不中途换例），最后点出 1 个常见误区；正文以自然段落/编号步骤为主，非必要不套卡片（全篇 Callout ≤ 1）。");
    } else {
      skeletonSlots.push("单线递进主线：按「① 1 句大白话定锚问题 → ② 用过渡句把直觉落到公式并逐个对齐符号 → ③ 用同一个极小具体例子完整走一遍验证 → ④ 1 句点出易错边界」连贯讲完；正文以自然段落与编号步骤为主，不要拆成多张割裂卡片（默认 Callout ≤ 1）。");
    }
  }

  // Max callouts & char budget: default to <=1 callout to prevent visual card-stacking; expand up to 3 only when user explicitly asks for multiple forms.
  const maxCallouts =
    isHint || isShortFact || density === "concise" || learnerStage === "sprint"
      ? 1
      : mustForms.length > 0
        ? Math.min(3, Math.max(1, mustForms.length))
        : 1;
  const maxCharBudget =
    density === "concise"
      ? maxSentences ? Math.min(450, maxSentences * 120) : direct ? 360 : 450
      : isShortFact
        ? 300
        : learnerStage === "sprint" && density !== "deep"
          ? 650
          : learnerStage === "foundation" || density === "deep" || mustNotSet.has("no_skip_steps") || mustForms.length >= 2
            ? 1600
            : learnerStage === "intensive" || category === "derivation" || category === "code"
              ? 1400
              : 950;

  // Human-readable active rule labels (for UI receipt capsule)
  const activeRuleLabels: string[] = [];
  if (learnerStage !== "standard") {
    activeRuleLabels.push(`阶段·${stageSpec.label}`);
  }
  for (const form of mustForms) {
    activeRuleLabels.push(EXPLANATION_FORM_SPECS[form].shortLabel);
  }
  for (const code of mustNotSet) {
    activeRuleLabels.push(NEGATIVE_RULE_SPECS[code].label);
  }
  if (density === "concise") activeRuleLabels.push("简洁模式");
  if (density === "deep") activeRuleLabels.push("展开细讲");
  if (language === "en") activeRuleLabels.push("英文讲解");
  if (language === "bilingual_zh_main") activeRuleLabels.push("中英双语");
  for (const dir of pinnedDirectives) activeRuleLabels.push(dir.slice(0, 18));

  // Build System Contract Suffix (placed at the VERY END of system prompt so it overrides defaults)
  const systemLines: string[] = [
    "【学习者讲解习惯强制契约（优先级仅次于安全红线，高于默认模板）】",
    ...P0_INVARIANT_REDLINES,
  ];
  if (spoilerEnabled) {
    systemLines.push(P0_HINT_SPOILER_REDLINE);
  }
  if (density !== "concise") systemLines.push(isHint ? stageSpec.hintDirective : stageSpec.contractDirective);
  if (reviewReasoning) {
    systemLines.push("从定义或成立条件推出关键一步，再代入原条件检验。改变一个约束寻找反例，若结论会变就说清条件。解释比例时检查尺度。讲运动时区分参考系、惯性与实际作用力。不要把计算方便说成成立的理由。");
  }

  const leadDirective =
    openingLead === "analogy_hook"
      ? "开头顺序：先用 1 个生活类比/直观画面导入（`> [!类比]`），再用一句承接过渡到正式概念，绝不生硬跳切。"
      : openingLead === "example_first"
        ? "开头顺序：先用 1 个极小具体数字算例（`> [!算例]`）让抽象规则落地，再顺着这个例子总结一般公式。"
        : openingLead === "intuition_first"
          ? "开头顺序：先围绕当前对象本身讲清几何/运行画面（别绕到不相干的故事），再用过渡句把画面元素对应到正式公式，严禁一上来抛公式墙。"
          : "开头顺序：首段 1–2 句用大白话直给核心结论或要解决的问题，不寒暄、不绕弯，然后顺着同一条因果主线往下展开。";
  systemLines.push(leadDirective);

  const langDirective =
    language === "en"
      ? "讲解语言：请使用清晰精准的英文讲解（Use clear English），数学符号保持不变。"
      : language === "bilingual_zh_main"
        ? "讲解语言：使用中英双语对照讲解（中文讲透直觉与推导，关键定理与术语保留精准英文对照）。"
        : keepEnglishTerms
          ? "讲解语言：使用简洁中文讲解，保留必要的英文学科术语与 408 专有缩写。"
          : "讲解语言：全程使用纯中文通俗讲解，尽量把英文术语翻成中文大白话。";
  systemLines.push(langDirective);

  if (density === "concise") {
    systemLines.push("本轮控制在" + maxCharBudget + "字内" + (maxSentences ? "，最多" + maxSentences + "句" : "") +
      "。只保留所问的结论、关键依据和指定的验证。讲到这里就停，省掉重复的基础知识、额外例题和易错点。" + lineGuide);
  } else if (density === "deep") {
    systemLines.push("篇幅控制：展开细讲模式，完整交代每一步触发信号、关键变换与边界条件，不省略必要理由。");
  }

  if (mustForms.length > 0) {
    systemLines.push("必用讲解形式（缺一不可，必须按对应 Markdown 协议真实写出）：");
    for (const slot of skeletonSlots) systemLines.push(`- ${slot}`);
  } else if (skeletonSlots.length > 0) {
    for (const slot of skeletonSlots) systemLines.push(slot);
  }
  const includesSceneGuide = mustForms.includes("flow_diagram") || mustForms.includes("state_trace");
  if (includesSceneGuide) {
    systemLines.push(JINGWEI_SCENE_SCHEMA_GUIDE);
  }

  if (mustNotSet.size > 0) {
    systemLines.push("绝对禁止项（违反任意一条即判不合格）：");
    for (const code of mustNotSet) {
      systemLines.push(`- ${NEGATIVE_RULE_SPECS[code].directive}`);
    }
  }

  if (pinnedDirectives.length > 0) {
    systemLines.push("学习者特别强调的自定义规则（必须严格执行）：");
    for (const dir of pinnedDirectives) systemLines.push(`- ${dir}`);
  }

  if (input.format !== "json") {
    const sceneRule = includesSceneGuide
      ? "轻动画严格按上方 jingwei-scene JSON 规范输出，图前后各 1 句衔接正文。"
      : "本轮未提供 jingwei-scene 规范，严禁编造 ```jingwei-scene 代码块。";
    const calloutRule = mustForms.length > 0
      ? `按需使用 \`> [!类比]\` / \`> [!算例]\` / \`> [!避坑]\` / \`> [!自查]\` 卡片，全篇 Callout 总数 ≤ ${maxCallouts} 个`
      : `正文优先用干净连贯的自然段落与编号步骤，非必要不套 Callout 卡片（全篇 \`> [!xxx]\` 总数 ≤ ${maxCallouts} 个）`;
    systemLines.push(`排版协议：${calloutRule}；${sceneRule}不要编造 HTML。`);
  }

  if (input.turnReceiptNotice) {
    systemLines.push(`习惯锁定确认：系统本轮刚刚固化了学习者习惯（${input.turnReceiptNotice}），请在回答首句用半句自然确认已永久记住，随后立刻严格按此习惯完成讲解。`);
  }
  if (input.blockedRedlineNotice) {
    systemLines.push(`安全红线说明：${input.blockedRedlineNotice} 请先简短说明原因，再在合法边界内提供帮助。`);
  }

  // Build concise 3-5 line Recency Anchor injected right before user query during serialization
  const hasExplicitContract =
    mustForms.length > 0 ||
    mustNotSet.size > 0 ||
    pinnedDirectives.length > 0 ||
    learnerStage !== "standard" ||
    density !== "balanced" ||
    language !== "zh-CN" ||
    openingLead !== "direct_answer" ||
    spoilerEnabled ||
    Boolean(input.turnReceiptNotice) ||
    Boolean(input.blockedRedlineNotice);

  const anchorLines: string[] = [];
  if (hasExplicitContract) {
    anchorLines.push("[TURN_CONTRACT]");
    if (lineGuide) anchorLines.push(lineGuide);
    if (spoilerEnabled) anchorLines.push("P0: hint模式严禁剧透最终答案或完整解；发现错步必须直接指出。");
    if (input.turnReceiptNotice) anchorLines.push(`LOCKED_NOW: ${input.turnReceiptNotice}（首句简短确认已记住并立刻照做）`);
    if (input.blockedRedlineNotice) anchorLines.push(`REDLINE_BLOCKED: ${input.blockedRedlineNotice}`);
    if (mustForms.length > 0) {
      anchorLines.push(
        `MUST_INCLUDE: ${mustForms.map((f) => `${EXPLANATION_FORM_SPECS[f].shortLabel}(${EXPLANATION_FORM_SPECS[f].protocolSyntax})`).join(" + ")}`,
      );
    }
    if (mustNotSet.size > 0) {
      anchorLines.push(
        `MUST_NOT: ${[...mustNotSet].map((c) => NEGATIVE_RULE_SPECS[c].label).join(" / ")}`,
      );
    }
    if (pinnedDirectives.length > 0) {
      anchorLines.push(`CUSTOM: ${pinnedDirectives.join("；")}`);
    }
    anchorLines.push(
      `STYLE: stage=${learnerStage}, lead=${openingLead}, lang=${language}, density=${density}, maxCallouts=${maxCallouts}`,
    );
    anchorLines.push("[/TURN_CONTRACT]");
  }

  const explicitChineseLock =
    input.turnOverride?.language === "zh-CN" ||
    input.profile?.language?.primary === "zh-CN";
  if (explicitChineseLock) {
    mustNotSet.add("no_pure_english");
  }

  const requiresPrefixGate =
    mustNotSet.has("no_formula_first") ||
    mustNotSet.has("no_pure_english") ||
    mustNotSet.has("no_sycophancy_fluff") ||
    language === "en";

  // Buffer before flushing whenever known closed-book answer tokens OR any hard-locked / full-rewrite preference is active.
  // Plain streaming `hint` turns without forbiddenTokens or locked rules keep real-time delta delivery intact.
  const requiresFullBufferBeforeFlush =
    reviewReasoning ||
    Boolean(input.spoilerGuard?.forbiddenTokens?.length) ||
    hardLockedForms.length > 0 ||
    hardLockedForbiddenSet.size > 0 ||
    mustForms.includes("flow_diagram") ||
    requiresPrefixGate ||
    density === "concise" ||
    mustNotSet.has("no_rhetorical_questions") ||
    mustNotSet.has("no_skip_steps") ||
    mustNotSet.has("no_wall_of_text");

  return {
    activeConflictTags: [...conflictTags],
    mustForms,
    mustNotCodes: [...mustNotSet],
    hardLockedForms,
    hardLockedForbidden: [...hardLockedForbiddenSet],
    openingLead,
    learnerStage,
    allowHeadings,
    density,
    language,
    keepEnglishTerms,
    pinnedDirectives,
    skeletonSlots,
    systemContractSuffix: systemLines.join("\n"),
    turnRecencyAnchor: anchorLines.join("\n"),
    requiresPrefixGate,
    requiresFullBufferBeforeFlush,
    maxCallouts,
    maxCharBudget,
    ...(maxSentences ? { maxSentences } : {}),
    ...(reviewReasoning ? { reviewReasoning } : {}),
    activeRuleLabels: activeRuleLabels.slice(0, 12),
    ...(input.spoilerGuard?.forbiddenTokens?.length
      ? { spoilerForbiddenTokens: [...input.spoilerGuard.forbiddenTokens].slice(0, 12) }
      : {}),
  };
}
