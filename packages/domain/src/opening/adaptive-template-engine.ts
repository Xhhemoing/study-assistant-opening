export type LearningTemplateId =
  | "sprint_exam"
  | "deep_atelier"
  | "single_shot_or"
  | "commute_recall";

export type VerifierSlotId =
  | "math_multivariable"
  | "linear_algebra"
  | "cs408_vm"
  | "conceptual_rubric";

export type MaterialCoverageCapability =
  | "step_verifiable"
  | "final_only"
  | "unverified_refused";

export type MaterialCoverageItem = Readonly<{
  id: string;
  label: string;
  capability: MaterialCoverageCapability;
  engineLabelZh: string;
  reasonZh: string;
}>;

export type MaterialCoverageManifest = Readonly<{
  totalSnippets: number;
  stepVerifiableCount: number;
  finalOnlyCount: number;
  refusedCount: number;
  honestSummaryZh: string;
  items: readonly MaterialCoverageItem[];
}>;

export function buildMaterialCoverageManifest(
  items: readonly MaterialCoverageItem[],
): MaterialCoverageManifest {
  const stepVerifiableCount = items.filter((i) => i.capability === "step_verifiable").length;
  const finalOnlyCount = items.filter((i) => i.capability === "final_only").length;
  const refusedCount = items.filter((i) => i.capability === "unverified_refused").length;
  const totalSnippets = items.length;
  const honestSummaryZh =
    totalSnippets === 0
      ? "未识别出可拆分题号，暂不对整卷给出确定性覆盖承诺。"
      : `本段拆出 ${totalSnippets} 题：${stepVerifiableCount} 题可逐步确定性验算，${finalOnlyCount} 题仅核终值/考点关联，${refusedCount} 题暂不承诺可靠裁决。`;
  return {
    totalSnippets,
    stepVerifiableCount,
    finalOnlyCount,
    refusedCount,
    honestSummaryZh,
    items,
  };
}

export type MaterialAdaptationDecision = Readonly<{
  recommendedTemplate: LearningTemplateId;
  templateTitleZh: string;
  verifierSlot: VerifierSlotId;
  verifierSlotLabelZh: string;
  enableJustifyGate: boolean;
  confidence: number;
  reasonZh: string;
  detectedSignals: readonly string[];
  extractedProblemSnippets: readonly Readonly<{
    id: string;
    label: string;
    prompt: string;
    matchedAtomIds: readonly string[];
  }>[];
  coverageManifest?: MaterialCoverageManifest;
}>;

export type SelfOptAttemptEvent = Readonly<{
  itemId: string;
  atomId: string;
  mathCorrect: boolean;
  justifyComplete: boolean;
  usedHint: boolean;
  masteryOutcome: "solid" | "hollow" | "retry";
  timestamp: number;
  /** V23.2 authoritative server blind-transfer mark (`E2` requires >=48h independent structural variant). */
  verifiedMark?: "E2" | "independent_current" | "assisted_current" | "retry" | "unverified";
  /** Distinct persisted server observation ID so duplicate UI replays never double-count streaks. */
  observationId?: string;
}>;

export type SelfOptimizationDirectives = Readonly<{
  justifyFirstOrder: boolean;
  justifyFirstReasonZh?: string;
  prereqRescue: Readonly<{
    failedAtomId: string;
    rescueAtomIds: readonly string[];
    reasonZh: string;
  }> | null;
  scaffoldWithdrawn: boolean;
  scaffoldReasonZh?: string;
  suggestPinTheoremDrawer: boolean;
  activeAdaptationsCount: number;
}>;

export type AtomPrereqRef = Readonly<{
  id: string;
  titleZh: string;
  prerequisites: readonly string[];
}>;

const ATOM_KEYWORD_MAP: readonly Readonly<{ atomId: string; pattern: RegExp }>[] = [
  { atomId: "A01", pattern: /compact|heine|borel|weierstrass|closed and bounded|紧集|闭且有界|拓扑/i },
  { atomId: "A02", pattern: /gradient|directional derivative|level curve|tangent|regular|∇f|梯度|方向导数|切线|等值线/i },
  { atomId: "A03", pattern: /hessian|saddle|local min|local max|stationary|critical point|驻点|鞍点|无约束极值/i },
  { atomId: "A04", pattern: /lagrange|multiplier|constrained|subject to|条件极值|拉格朗日/i },
  { atomId: "A05", pattern: /lebesgue|dirichlet|riemann|measure zero|measurable|勒贝格|零测/i },
  { atomId: "A06", pattern: /fubini|tonelli|iterated integral|order of integration|累次积分|交换.*次序/i },
  { atomId: "A07", pattern: /jacobian|change of variables|diffeomorphism|雅可比|换元/i },
  { atomId: "A08", pattern: /polar|cylindrical|spherical|r\s*cos|r\s*sin|极坐标|柱坐标|球坐标/i },
  { atomId: "A09", pattern: /green'?s theorem|line integral|conservative|potential|格林公式|曲线积分/i },
  { atomId: "A10", pattern: /surface area|parametrization|normal vector|D_1\s*r|参数曲面|曲面面积|法向量/i },
  { atomId: "A11", pattern: /stokes|curl|oriented upwards|compatible orientation|斯托克斯|旋度/i },
  { atomId: "A12", pattern: /gauss|divergence|flux|unit sphere|outwards|高斯|散度|通量/i },
];

export function matchMath1AtomsFromText(text: string): string[] {
  const hits: string[] = [];
  for (const entry of ATOM_KEYWORD_MAP) {
    if (entry.pattern.test(text)) {
      hits.push(entry.atomId);
    }
  }
  return hits;
}

export function classifyStudyMaterialTemplate(input: {
  title?: string;
  rawText: string;
  daysUntilExam?: number;
}): MaterialAdaptationDecision {
  const combined = `${input.title ?? ""}\n${input.rawText}`.trim();
  const signals: string[] = [];

  const problemHeaders = [
    ...combined.matchAll(
      /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*{1,2})?(?:(?:Problem|Question|Exercise|Example)\s*\d+|Q\d+\s*[:.、．)）]|第[一二三四五六七八九十百\d]+[题道]|例(?:题)?\s*\d+|练习\s*\d+)[.:：]?[^\n]*/gi,
    ),
  ];
  const hasExamMeta =
    /mock\s*exam|final\s*exam|time\s*allowed|points|marks|\[\d+(?:\.\d+)?\s*p\]|模拟试卷|期末考试|真题/i.test(
      combined,
    );
  const hasJustifyRule =
    /justify\s+every\s+step|check\s+that\s+its\s+hypotheses|state\s+a\s+theorem|证明|验证.*条件|定理陈述/i.test(
      combined,
    );
  const hasChapterStructure =
    /(?:^|\n)\s*(?:Chapter|Section|Lecture|Unit\s+\d+|Definition|Theorem\s+\d+|第[一二三四五六七八九十\d]+章)/im.test(
      combined,
    );
  const isShortSingleShot = combined.length < 480 && problemHeaders.length <= 1 && !hasChapterStructure;

  if (hasExamMeta) signals.push("检测到试卷结构/分值元信息");
  if (problemHeaders.length >= 2) signals.push(`检测到 ${problemHeaders.length} 道独立题号`);
  if (hasJustifyRule) signals.push("检测到「Justify/定理前提核验」高证明分规则");
  if (hasChapterStructure) signals.push("检测到连续教材/讲义章节结构");
  if (typeof input.daysUntilExam === "number" && input.daysUntilExam <= 14) {
    signals.push(`距考试 ≤ ${input.daysUntilExam} 天（考前冲刺窗口）`);
  }

  // Detect subject verifier slot
  let verifierSlot: VerifierSlotId = "conceptual_rubric";
  let verifierSlotLabelZh = "因果微槽 + 伪命题找茬";
  if (/matrix|eigenvalue|determinant|rank|subspace|矩阵|特征值|线性代数/i.test(combined)) {
    verifierSlot = "linear_algebra";
    verifierSlotLabelZh = "矩阵/秩与线性变换验算插槽";
  }
  if (/page\s*table|tlb|tcp|congestion|pointer|malloc|408|页表|拥塞控制|指针/i.test(combined)) {
    verifierSlot = "cs408_vm";
    verifierSlotLabelZh = "408 字节码/状态机轨迹验算插槽";
  }
  if (
    /gradient|lagrange|fubini|jacobian|stokes|gauss|green|integral|derivative|limit|微积分|积分|梯度|偏导|极值|旋度|散度/i.test(
      combined,
    )
  ) {
    verifierSlot = "math_multivariable";
    verifierSlotLabelZh = "多元微积分符号/向量/切线确定性验算插槽";
  }

  // Select optimal archetype
  let recommendedTemplate: LearningTemplateId = "deep_atelier";
  let templateTitleZh = "V22 光学深学工坊（deep_atelier）";
  let reasonZh = "材料呈连续章节讲义特征，最适合用 V22 光学缩放（Z0–Z3）+ 64ch 活书划词深研。";
  let confidence = 0.78;

  if (
    hasExamMeta ||
    problemHeaders.length >= 2 ||
    (typeof input.daysUntilExam === "number" && input.daysUntilExam <= 14)
  ) {
    recommendedTemplate = "sprint_exam";
    templateTitleZh = "考前冲刺模板（sprint_exam）";
    reasonZh =
      "识别为模拟卷/考前冲刺材料，自动装配「极速定位 → 拓扑星图 → 原卷/变式验算 + Justify 前提门控 → 必背定理抽背」。";
    confidence = 0.93;
  } else if (isShortSingleShot) {
    recommendedTemplate = "single_shot_or";
    templateTitleZh = "90 秒单题排错手术室（single_shot_or）";
    reasonZh = "识别为单道野生卡壳题，跳过冗长目录与建课表单，直接进无菌排错与 L1–L3 不剧透阶梯。";
    confidence = 0.86;
  }

  // Extract structured problem snippets and auto-link to Math I atoms
  const extractedProblemSnippets: Array<{
    id: string;
    label: string;
    prompt: string;
    matchedAtomIds: readonly string[];
  }> = [];

  if (problemHeaders.length > 0) {
    for (let i = 0; i < Math.min(8, problemHeaders.length); i += 1) {
      const curr = problemHeaders[i]!;
      const start = curr.index ?? 0;
      const end =
        i + 1 < problemHeaders.length
          ? (problemHeaders[i + 1]!.index ?? combined.length)
          : Math.min(combined.length, start + 420);
      const snippet = combined.slice(start, end).trim().replace(/\s+/g, " ").slice(0, 320);
      const label = curr[0].trim().slice(0, 42);
      extractedProblemSnippets.push({
        id: `adapted-${i + 1}`,
        label,
        prompt: snippet,
        matchedAtomIds: matchMath1AtomsFromText(snippet),
      });
    }
  } else if (combined.length > 0) {
    const snippet = combined.replace(/\s+/g, " ").slice(0, 320);
    extractedProblemSnippets.push({
      id: "adapted-1",
      label: input.title?.trim() || "导入材料核心片段",
      prompt: snippet,
      matchedAtomIds: matchMath1AtomsFromText(snippet),
    });
  }

  return {
    recommendedTemplate,
    templateTitleZh,
    verifierSlot,
    verifierSlotLabelZh,
    enableJustifyGate: hasJustifyRule || verifierSlot === "math_multivariable",
    confidence,
    reasonZh,
    detectedSignals: signals.length > 0 ? signals : ["通用学习文本"],
    extractedProblemSnippets,
  };
}

export function computeSelfOptimizationDirectives(input: {
  events: readonly SelfOptAttemptEvent[];
  atoms: readonly AtomPrereqRef[];
  solidAtomIds: ReadonlySet<string>;
  theoremPeekCount: number;
  disabledRules?: ReadonlySet<string>;
  /** When true (V23.2 strict mode), only distinct committed server `E2` marks count toward scaffold withdrawal. */
  requireServerVerifiedE2?: boolean;
}): SelfOptimizationDirectives {
  const disabled = input.disabledRules ?? new Set<string>();
  const recent = input.events.slice(-12);

  // Rule 1: Missed Justify >= 2 times on mathematically correct answers -> Move Justify checklist ABOVE answer box
  let missedJustifyCount = 0;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const ev = recent[i]!;
    if (ev.mathCorrect && !ev.justifyComplete) {
      missedJustifyCount += 1;
    } else if (ev.mathCorrect && ev.justifyComplete) {
      break;
    }
  }
  const justifyFirstOrder = !disabled.has("justify_first") && missedJustifyCount >= 2;
  const justifyFirstReasonZh = justifyFirstOrder
    ? `检测到你最近连续 ${missedJustifyCount} 次算对结果却漏勾考场前提（Justify），已自动将前提自检前置到作答框上方，先验条件再动笔。`
    : undefined;

  // Rule 2: Failed same atom >= 2 times in recent history -> Surface unmastered upstream prerequisites rescue card
  let prereqRescue: SelfOptimizationDirectives["prereqRescue"] = null;
  if (!disabled.has("prereq_rescue") && recent.length >= 2) {
    const latest = recent[recent.length - 1]!;
    if (!latest.mathCorrect) {
      let wrongStreak = 0;
      for (let i = recent.length - 1; i >= 0; i -= 1) {
        const ev = recent[i]!;
        if (ev.atomId === latest.atomId && !ev.mathCorrect) wrongStreak += 1;
        else if (ev.atomId === latest.atomId && ev.mathCorrect) break;
      }
      if (wrongStreak >= 2) {
        const atom = input.atoms.find((a) => a.id === latest.atomId);
        const unmasteredPres = (atom?.prerequisites ?? []).filter(
          (preId) => !input.solidAtomIds.has(preId),
        );
        if (atom && unmasteredPres.length > 0) {
          prereqRescue = {
            failedAtomId: atom.id,
            rescueAtomIds: unmasteredPres,
            reasonZh: `你在「${atom.id} ${atom.titleZh}」连续卡壳 ${wrongStreak} 次，沿知识星图溯源发现上游前置尚未封 ●，建议先花 2 分钟回补前置再战。`,
          };
        }
      }
    }
  }

  // Rule 3: Consecutive >= 2 unassisted solid ● -> Withdraw novice scaffolds & push challenge variants
  let solidStreak = 0;
  const seenObservationIds = new Set<string>();
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const ev = recent[i]!;
    const qualifies = input.requireServerVerifiedE2
      ? ev.verifiedMark === "E2" && !ev.usedHint && Boolean(ev.observationId)
      : (ev.verifiedMark ? ev.verifiedMark === "E2" && !ev.usedHint : ev.masteryOutcome === "solid" && !ev.usedHint);
    if (!qualifies) break;
    if (ev.observationId) {
      if (seenObservationIds.has(ev.observationId)) continue;
      seenObservationIds.add(ev.observationId);
    }
    solidStreak += 1;
  }
  const scaffoldWithdrawn = !disabled.has("scaffold_withdraw") && solidStreak >= 2;
  const scaffoldReasonZh = scaffoldWithdrawn
    ? `你已连续 ${solidStreak} 题无提示独立封 ●！系统自动撤除基础脚手架，优先推送拔高变式冲刺满分。`
    : undefined;

  // Rule 4: Frequent theorem peeking -> suggest pinning theorem drawer
  const suggestPinTheoremDrawer =
    !disabled.has("pin_theorem") && input.theoremPeekCount >= 2;

  const activeAdaptationsCount =
    (justifyFirstOrder ? 1 : 0) +
    (prereqRescue ? 1 : 0) +
    (scaffoldWithdrawn ? 1 : 0) +
    (suggestPinTheoremDrawer ? 1 : 0);

  return {
    justifyFirstOrder,
    justifyFirstReasonZh,
    prereqRescue,
    scaffoldWithdrawn,
    scaffoldReasonZh,
    suggestPinTheoremDrawer,
    activeAdaptationsCount,
  };
}
