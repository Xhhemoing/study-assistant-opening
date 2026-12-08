import {
  evaluateRubricMicroFollowup,
  type AnonSealClaimTicket,
  type BuiltinVellumExampleId,
  type ErrorClassification,
  type MicroFollowupDecision,
  type RubricCheckPoint,
  type RubricDimension,
  type SealVisualState,
  type SourceAnchorV1,
} from "@aistudy/contracts";

export type VellumLocale = "zh" | "en";

export const VELLUM_SEAL_TICKET_STORAGE_KEY = "opening:vellum-seal-tickets:v1" as const;

export type StoredVellumSealTicketRecord = {
  token: string;
  ticket: AnonSealClaimTicket;
};

export type StoredVellumSealTicketMap = Partial<
  Record<BuiltinVellumExampleId, StoredVellumSealTicketRecord>
>;

export function isBuiltinVellumExampleId(value: unknown): value is BuiltinVellumExampleId {
  return value === "cn-green-theorem" || value === "global-transformer-eq1";
}

export function parseVellumLocale(
  rawLang: string | string[] | undefined,
  fallbackExampleId?: BuiltinVellumExampleId,
): VellumLocale {
  const value = Array.isArray(rawLang) ? rawLang[0] : rawLang;
  if (value === "en") return "en";
  if (value === "zh") return "zh";
  return fallbackExampleId === "global-transformer-eq1" ? "en" : "zh";
}

export function readStoredVellumSealTickets(
  rawJson: string | null | undefined,
): StoredVellumSealTicketMap {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: StoredVellumSealTicketMap = {};
    for (const id of ["cn-green-theorem", "global-transformer-eq1"] as const) {
      const entry = parsed[id] as StoredVellumSealTicketRecord | undefined;
      if (
        entry &&
        typeof entry === "object" &&
        typeof entry.token === "string" &&
        entry.token.length > 0 &&
        entry.ticket &&
        typeof entry.ticket === "object" &&
        entry.ticket.exampleId === id
      ) {
        out[id] = entry;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/* ============================================================================
 * Flagship Example 1 (CN): 《格林公式奇点挖洞法》
 * ========================================================================== */

export type GreenSingularityLocation = "inside" | "outside";
export type GreenHoleRadiusEpsilon = 0.15 | 0.3 | 0.5;
export type GreenContourOrientation = "ccw" | "cw";

export const GREEN_HOLE_RADIUS_OPTIONS: readonly GreenHoleRadiusEpsilon[] = [
  0.15, 0.3, 0.5,
] as const;

export type GreenTheoremLabParams = {
  singularityLocation: GreenSingularityLocation;
  holeRadiusEpsilon: GreenHoleRadiusEpsilon;
  orientation: GreenContourOrientation;
};

export type GreenTheoremLabComputedState = {
  singularityLocation: GreenSingularityLocation;
  holeRadiusEpsilon: GreenHoleRadiusEpsilon;
  orientation: GreenContourOrientation;
  orientationSign: 1 | -1;
  curlAwayFromOrigin: 0;
  canApplyDirectGreenOnFullDomain: boolean;
  requiresHolePunch: boolean;
  puncturedDoubleIntegral: 0;
  lineIntegralValue: number;
  lineIntegralSymbolic: "0" | "2π" | "-2π";
  innerHoleIntegralSymbolic: "0" | "2π" | "-2π";
  epsilonInvariant: true;
  svg: {
    viewBox: "0 0 320 200";
    outerCenterCx: 176;
    outerCenterCy: 100;
    outerRx: 96;
    outerRy: 66;
    singularityCx: number;
    singularityCy: number;
    showPunchedHole: boolean;
    holeRadiusPx: number;
    outerDirectionMarker: "ccw" | "cw";
    innerDirectionMarker: "cw" | "ccw";
  };
};

export function computeGreenTheoremLabState(
  params: GreenTheoremLabParams,
): GreenTheoremLabComputedState {
  const inside = params.singularityLocation === "inside";
  const sign: 1 | -1 = params.orientation === "ccw" ? 1 : -1;
  const symbolic: "0" | "2π" | "-2π" = !inside ? "0" : sign === 1 ? "2π" : "-2π";
  const numericValue = !inside ? 0 : Number((sign * 2 * Math.PI).toFixed(4));
  const holeRadiusPx = Math.round(params.holeRadiusEpsilon * 84);

  return {
    singularityLocation: params.singularityLocation,
    holeRadiusEpsilon: params.holeRadiusEpsilon,
    orientation: params.orientation,
    orientationSign: sign,
    curlAwayFromOrigin: 0,
    canApplyDirectGreenOnFullDomain: !inside,
    requiresHolePunch: inside,
    puncturedDoubleIntegral: 0,
    lineIntegralValue: numericValue,
    lineIntegralSymbolic: symbolic,
    innerHoleIntegralSymbolic: symbolic,
    epsilonInvariant: true,
    svg: {
      viewBox: "0 0 320 200",
      outerCenterCx: 176,
      outerCenterCy: 100,
      outerRx: 96,
      outerRy: 66,
      singularityCx: inside ? 176 : 42,
      singularityCy: inside ? 100 : 48,
      showPunchedHole: inside,
      holeRadiusPx,
      outerDirectionMarker: params.orientation,
      innerDirectionMarker: params.orientation === "ccw" ? "cw" : "ccw",
    },
  };
}

/* ============================================================================
 * Flagship Example 2 (GLOBAL): 《Attention Is All You Need · Eq.(1)》
 * ========================================================================== */

export type TransformerDkOption = 4 | 64 | 512;
export const TRANSFORMER_DK_OPTIONS: readonly TransformerDkOption[] = [4, 64, 512] as const;
export const TRANSFORMER_TOKENS = ["The", "animal", "crossed", "it"] as const;

export type TransformerEq1LabParams = {
  dk: TransformerDkOption;
  applySqrtDkScaling: boolean;
};

export type TransformerEq1ComputedState = {
  dk: TransformerDkOption;
  applySqrtDkScaling: boolean;
  tokens: readonly string[];
  rawLogits: number[][];
  scaledLogits: number[][];
  activeWeights: number[][];
  scaledWeights: number[][];
  unscaledWeights: number[][];
  rawLogitVariance: number;
  scaledLogitVariance: number;
  activeLogitVariance: number;
  varianceExplosionFactor: number;
  activeMaxWeight: number;
  unscaledMaxWeight: number;
  scaledMaxWeight: number;
  meanSoftmaxGradientSensitivity: number;
  saturationRegime: "healthy" | "peaking" | "saturated";
};

/**
 * Semantic affinity priors (unit-scale Z-scores) so token `"it"` naturally
 * attends strongly to `"animal"` when scaled properly by 1/√d_k.
 */
const BASE_SEMANTIC_AFFINITY: readonly (readonly number[])[] = [
  [0.65, 0.25, -0.55, -0.35],
  [-0.3, 1.05, -0.25, -0.5],
  [-0.45, 0.35, 0.85, -0.75],
  [-0.65, 1.35, -0.45, -0.25],
];

function softmaxRow(logits: readonly number[]): number[] {
  const maxLogit = Math.max(...logits);
  const exps = logits.map((value) => Math.exp(value - maxLogit));
  const sum = exps.reduce((acc, value) => acc + value, 0);
  return exps.map((value) => Number((value / sum).toFixed(4)));
}

function matrixVariance(matrix: readonly (readonly number[])[]): number {
  const flat: number[] = [];
  for (const row of matrix) {
    for (const value of row) flat.push(value);
  }
  const mean = flat.reduce((acc, v) => acc + v, 0) / flat.length;
  const variance =
    flat.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / flat.length;
  return Number(variance.toFixed(3));
}

/**
 * Deterministic 4×4 self-attention calculator demonstrating Vaswani et al. (2017)
 * Section 3.2.1 footnote 4: dot products of unit-variance d_k vectors have variance
 * proportional to d_k, driving softmax into saturation without `1/√d_k` scaling.
 */
export function computeTransformerEq1LabState(
  params: TransformerEq1LabParams,
): TransformerEq1ComputedState {
  const { dk, applySqrtDkScaling } = params;
  const sqrtDk = Math.sqrt(dk);

  const scaledLogits: number[][] = [];
  const rawLogits: number[][] = [];

  for (let i = 0; i < 4; i += 1) {
    const scaledRow: number[] = [];
    const rawRow: number[] = [];
    for (let j = 0; j < 4; j += 1) {
      let harmonicFluctuation = 0;
      for (let m = 0; m < dk; m += 1) {
        const qCoord = Math.sin((m + 1) * (1.31 + 0.47 * i) + 0.29 * (i + 1));
        const kCoord = Math.cos((m + 1) * (1.13 + 0.59 * j) + 0.41 * (j + 1));
        harmonicFluctuation += qCoord * kCoord;
      }
      const normalizedFluctuation = (harmonicFluctuation / sqrtDk) * 0.38;
      const zScore = BASE_SEMANTIC_AFFINITY[i]![j]! + normalizedFluctuation;
      const rawScore = zScore * sqrtDk;
      scaledRow.push(Number(zScore.toFixed(4)));
      rawRow.push(Number(rawScore.toFixed(4)));
    }
    scaledLogits.push(scaledRow);
    rawLogits.push(rawRow);
  }

  const scaledWeights = scaledLogits.map(softmaxRow);
  const unscaledWeights = rawLogits.map(softmaxRow);
  const activeWeights = applySqrtDkScaling ? scaledWeights : unscaledWeights;

  const rawLogitVariance = matrixVariance(rawLogits);
  const scaledLogitVariance = matrixVariance(scaledLogits);
  const activeLogitVariance = applySqrtDkScaling ? scaledLogitVariance : rawLogitVariance;

  const scaledMaxWeight = Math.max(...scaledWeights.flat());
  const unscaledMaxWeight = Math.max(...unscaledWeights.flat());
  const activeMaxWeight = applySqrtDkScaling ? scaledMaxWeight : unscaledMaxWeight;

  // Mean row Jacobian sensitivity 1 - sum_j p_{ij}^2 (approaches 0 on one-hot collapse).
  const rowSensitivities = activeWeights.map((row) => {
    const sumSq = row.reduce((acc, w) => acc + w * w, 0);
    return 1 - sumSq;
  });
  const meanSoftmaxGradientSensitivity = Number(
    (rowSensitivities.reduce((a, b) => a + b, 0) / rowSensitivities.length).toFixed(4),
  );

  const saturationRegime: "healthy" | "peaking" | "saturated" =
    meanSoftmaxGradientSensitivity < 0.08
      ? "saturated"
      : meanSoftmaxGradientSensitivity < 0.35
        ? "peaking"
        : "healthy";

  return {
    dk,
    applySqrtDkScaling,
    tokens: TRANSFORMER_TOKENS,
    rawLogits,
    scaledLogits,
    activeWeights,
    scaledWeights,
    unscaledWeights,
    rawLogitVariance,
    scaledLogitVariance,
    activeLogitVariance,
    varianceExplosionFactor: dk,
    activeMaxWeight,
    unscaledMaxWeight,
    scaledMaxWeight,
    meanSoftmaxGradientSensitivity,
    saturationRegime,
  };
}

/* ============================================================================
 * Built-in Paper Content, Blind-Test Challenges & Transparent 3-Point Rubric
 * ========================================================================== */

export type BuiltinBlindOptionId =
  | "mastery"
  | "partial_boundary"
  | "slip"
  | "misconception";

export type BuiltinFollowupChoiceId = "confirm_boundary" | "ignore_boundary";

export type LocalizedCopy<T> = Record<VellumLocale, T>;

export type BuiltinExamplePaperBlock = {
  anchor: SourceAnchorV1;
  heading: LocalizedCopy<string>;
  body: LocalizedCopy<string>;
  formulaDisplay: LocalizedCopy<string>;
};

export type BuiltinBlindOption = {
  id: BuiltinBlindOptionId;
  label: LocalizedCopy<string>;
  passedDimensions: readonly RubricDimension[];
  errorClassification: ErrorClassification | null;
  diagnosis: LocalizedCopy<string>;
};

export type BuiltinVellumExampleDefinition = {
  id: BuiltinVellumExampleId;
  atomId: string;
  regionTag: "CN" | "GLOBAL";
  title: LocalizedCopy<string>;
  subtitle: LocalizedCopy<string>;
  sourceCitation: LocalizedCopy<string>;
  cardFront: string;
  cardBack: string;
  paperBlocks: readonly BuiltinExamplePaperBlock[];
  preSealedMarginalNote: {
    authorTag: LocalizedCopy<string>;
    text: LocalizedCopy<string>;
  };
  blindQuestion: LocalizedCopy<string>;
  blindOptions: readonly BuiltinBlindOption[];
  rubricTemplates: Record<
    RubricDimension,
    {
      label: LocalizedCopy<string>;
      explanation: LocalizedCopy<string>;
      evidenceQuote: LocalizedCopy<string>;
    }
  >;
  microFollowup: {
    missingDimension: RubricDimension;
    prompt: LocalizedCopy<string>;
    choices: readonly {
      id: BuiltinFollowupChoiceId;
      label: LocalizedCopy<string>;
    }[];
  };
};

export const BUILTIN_VELLUM_EXAMPLES: Record<
  BuiltinVellumExampleId,
  BuiltinVellumExampleDefinition
> = {
  "cn-green-theorem": {
    id: "cn-green-theorem",
    atomId: "calc_vector_green_singularity_hole",
    regionTag: "CN",
    title: {
      zh: "格林公式奇点挖洞法",
      en: "Green’s Theorem · Singularity Excision (Hole-Punching)",
    },
    subtitle: {
      zh: "多元微积分核心陷阱 · 复连通域同伦形变与旋度奇点隔离",
      en: "Multivariable Calculus Core Trap · Multiply Connected Domains & Winding Invariance",
    },
    sourceCitation: {
      zh: "高等数学精读讲义 · 第十一章第 3 节 · 页 1",
      en: "Vector Calculus Annotated Monograph · Ch. 11 §3 · Page 1",
    },
    cardFront:
      "设闭曲线 L 逆时针围住原点 (0,0)，求 ∮_L (-y dx + x dy) / (x² + y²)，并说明为何不能直接在全域套格林公式得 0。",
    cardBack:
      "原点处分母为 0，P、Q 在域内不满足一阶连续偏导前提。以原点为中心挖去半径 ε 的小圆盘 D_ε 后，复连通域 D\\D_ε 上 ∂Q/∂x − ∂P/∂y ≡ 0，故 ∮_L = ∮_{C_ε} = 2π（与 ε 大小及 L 形状无关）。",
    paperBlocks: [
      {
        anchor: {
          srcId: "cn-green-theorem",
          page: 1,
          segId: "green-singularity-premise",
          eqHash: "eq-green-vortex-field",
        },
        heading: {
          zh: "定理前提与漩涡场奇点",
          en: "Continuity Premise & the Vortex Singularity",
        },
        body: {
          zh: "考察平面向量场 P = −y/(x² + y²)，Q = x/(x² + y²)。在除原点 (0,0) 外的任意点处，恒有 ∂Q/∂x − ∂P/∂y = 0；但原点处场强发散，单连通格林公式的连续可微前提在此断裂。",
          en: "Consider P = −y/(x² + y²) and Q = x/(x² + y²). Everywhere away from (0,0) the curl ∂Q/∂x − ∂P/∂y vanishes identically, yet the singularity at (0,0) breaks the C¹ premise required by Green’s theorem on a simply connected region.",
        },
        formulaDisplay: {
          zh: "∮_L (−y dx + x dy) / (x² + y²)  ，其中 (0, 0) 为不可微奇点",
          en: "∮_L (−y dx + x dy) / (x² + y²)  ,  with C¹ breakdown at (0, 0)",
        },
      },
      {
        anchor: {
          srcId: "cn-green-theorem",
          page: 1,
          segId: "green-hole-excision",
          eqHash: "eq-green-punctured-balance",
        },
        heading: {
          zh: "复连通挖洞与形变无关律",
          en: "Punctured Domain Excision & ε-Invariance",
        },
        body: {
          zh: "当奇点落入 L 内部时，以 (0,0) 为圆心挖去充分小圆盘 D_ε（半径 ε > 0）。在挖洞后的复连通域 D \\ D_ε 内 P、Q 恢复连续可微，外边界与内圆周环量精确相抵：∮_L = ∮_{C_ε} = ±2π，与洞半径 ε 无关。",
          en: "When (0,0) lies inside L, excising a small disk D_ε of radius ε > 0 restores C¹ regularity across D \\ D_ε. Green’s theorem on the punctured domain equates the outer integral to the inner circle C_ε: ∮_L = ∮_{C_ε} = ±2π, completely independent of ε.",
        },
        formulaDisplay: {
          zh: "∬_{D \\ D_ε} (∂Q/∂x − ∂P/∂y) dxdy = 0  ⇒  ∮_L = ∮_{C_ε} = ±2π",
          en: "∬_{D \\ D_ε} (∂Q/∂x − ∂P/∂y) dxdy = 0  ⇒  ∮_L = ∮_{C_ε} = ±2π",
        },
      },
    ],
    preSealedMarginalNote: {
      authorTag: {
        zh: "已印证青瓷眉批 · 亲写示范",
        en: "Verified Celadon Marginalia · Sovereign Note",
      },
      text: {
        zh: "遇到 ∂Q/∂x = ∂P/∂y 先查分母零点是否在闭曲线内：域外直接得 0，域内挖小圆换元 x = ε cosθ、y = ε sinθ，ε² 必上下约去。",
        en: "Whenever ∂Q/∂x = ∂P/∂y, check denominator zeros before integrating: outside L gives 0 immediately; inside L substitute x = ε cosθ, y = ε sinθ so ε² cancels cleanly.",
      },
    },
    blindQuestion: {
      zh: "【合卷盲测】设任意光滑闭曲线 L 顺时针（负向）绕原点 (0,0) 一周，求 ∮_L (−y dx + x dy)/(x² + y²) 的精确值及成立依据：",
      en: "[Blind Verification] Let a smooth simple closed curve L enclose (0,0) clockwise (negative orientation). What is ∮_L (−y dx + x dy)/(x² + y²) and why?",
    },
    blindOptions: [
      {
        id: "misconception",
        label: {
          zh: "等于 0，因为除单个点外 ∂Q/∂x − ∂P/∂y 处处为 0，单点面积为零不影响二重积分。",
          en: "0, because ∂Q/∂x − ∂P/∂y = 0 everywhere except one point of measure zero.",
        },
        passedDimensions: [],
        errorClassification: "misconception",
        diagnosis: {
          zh: "概念盲区：原点处 P、Q 不具备连续偏导，格林公式在原域根本不成立，不能把奇点当作可忽略的零测集。",
          en: "Conceptual misconception: Green’s theorem cannot be applied across an interior singularity where P and Q fail to be C¹.",
        },
      },
      {
        id: "slip",
        label: {
          zh: "等于 +2π，挖去小圆 C_ε 后在复连通域套用格林公式，化为小圆积分求得 +2π。",
          en: "+2π, by excising a small circle C_ε and evaluating the inner contour integral.",
        },
        passedDimensions: ["core_mechanism"],
        errorClassification: "slip",
        diagnosis: {
          zh: "定向笔误（不入错因库）：挖洞机制正确，但题干中 L 为顺时针（负向），参数积分方向相反，符号应为 −2π。",
          en: "Orientation sign slip (excluded from misconception ledger): hole excision is right, but L is clockwise so the integral is −2π.",
        },
      },
      {
        id: "partial_boundary",
        label: {
          zh: "等于 −2π，通过挖洞化为顺时针小圆周积分且 ε² 约去；无论奇点在域内还是域外结果都恒为 −2π。",
          en: "−2π via small-circle excision where ε² cancels, and the value stays −2π even if the singularity lies outside L.",
        },
        passedDimensions: ["core_mechanism", "intuitive_explanation"],
        errorClassification: "misconception",
        diagnosis: {
          zh: "已抓准挖洞机制与 ε 约消直觉，但忽略了奇点位置这一边界前提。",
          en: "Nailed hole-punching and ε-cancellation, with one boundary condition left to check.",
        },
      },
      {
        id: "mastery",
        label: {
          zh: "等于 −2π：因 (0,0) 在域内破坏 C¹ 前提，挖去 D_ε 后复连通域旋度恒零，顺时针内圆上 ε² 约消得 −2π（与 ε 无关）。",
          en: "−2π: (0,0) inside D breaks C¹; excising D_ε yields zero curl on D\\D_ε, and ε² cancels on the clockwise inner circle to −2π.",
        },
        passedDimensions: [
          "core_mechanism",
          "boundary_condition",
          "intuitive_explanation",
        ],
        errorClassification: null,
        diagnosis: {
          zh: "三元评分尺全数印证：准确锁定奇点破坏 C¹ 前提、挖洞同伦等价机制与顺时针 −2π 环量。",
          en: "All 3 rubric checkpoints verified: C¹ premise boundary, punctured-domain excision, and clockwise −2π winding invariance.",
        },
      },
    ],
    rubricTemplates: {
      core_mechanism: {
        label: {
          zh: "核心机制 · 复连通挖洞转内圆",
          en: "Core Mechanism · Punctured Domain Excision",
        },
        explanation: {
          zh: "挖去含奇点圆盘 D_ε 后，D\\D_ε 内 ∂Q/∂x = ∂P/∂y，外闭曲线积分严格等于同向内圆积分。",
          en: "Excising D_ε restores ∂Q/∂x = ∂P/∂y on D\\D_ε, equating ∮_L to the matching-orientation inner circle ∮_{C_ε}.",
        },
        evidenceQuote: {
          zh: "∬_{D \\ D_ε} (∂Q/∂x − ∂P/∂y) dxdy = 0 ⇒ ∮_L = ∮_{C_ε}",
          en: "∬_{D \\ D_ε} (∂Q/∂x − ∂P/∂y) dxdy = 0 ⇒ ∮_L = ∮_{C_ε}",
        },
      },
      boundary_condition: {
        label: {
          zh: "边界前提 · 奇点在域内 vs 域外",
          en: "Boundary Premise · Interior vs Exterior Singularity",
        },
        explanation: {
          zh: "仅当奇点 (0,0) 位于闭曲线围成区域内部时才需挖洞得 ±2π；若奇点在域外，全域 C¹ 成立，积分恒为 0。",
          en: "Hole excision yields ±2π only when (0,0) lies inside D; if (0,0) lies outside, C¹ holds across D and the integral is 0.",
        },
        evidenceQuote: {
          zh: "除原点 (0,0) 外处处连续可微；奇点在域外时全域直接适用格林公式得 0",
          en: "C¹ holds everywhere away from (0,0); exterior singularity yields 0 directly",
        },
      },
      intuitive_explanation: {
        label: {
          zh: "直觉解释 · ε² 约消与顺时针定向",
          en: "Intuitive Explanation · ε² Cancellation & Orientation",
        },
        explanation: {
          zh: "在半径 ε 圆周上分子与分母同阶为 ε² 故与孔径无关，顺时针绕行一周角度增量为 −2π。",
          en: "Along radius ε both numerator and denominator scale as ε², leaving pure winding angle −2π for clockwise traversal.",
        },
        evidenceQuote: {
          zh: "x = ε cosθ, y = ε sinθ 时 ε² 约去，顺时针环量为 −2π",
          en: "With x = ε cosθ, y = ε sinθ, ε² cancels and clockwise winding equals −2π",
        },
      },
    },
    microFollowup: {
      missingDimension: "boundary_condition",
      prompt: {
        zh: "核心机制已抓准！只差一步边界前提：若闭曲线平移使奇点 (0,0) 落在域外，线积分还会是 −2π 吗？",
        en: "Core mechanism nailed! One quick boundary check: if L shifts so (0,0) lies outside the domain, does the integral stay −2π?",
      },
      choices: [
        {
          id: "confirm_boundary",
          label: {
            zh: "不会，奇点在域外时全域满足 C¹ 前提，积分立即变为 0。",
            en: "No — once (0,0) is outside D, C¹ holds everywhere inside L and the integral becomes 0.",
          },
        },
        {
          id: "ignore_boundary",
          label: {
            zh: "仍然等于 −2π，只要向量场存在奇点结果就不变。",
            en: "Yes — it stays −2π whenever the vector field has a singularity anywhere.",
          },
        },
      ],
    },
  },
  "global-transformer-eq1": {
    id: "global-transformer-eq1",
    atomId: "dl_transformer_scaled_dot_product_eq1",
    regionTag: "GLOBAL",
    title: {
      zh: "Attention Is All You Need · Eq.(1) 缩放点积",
      en: "Attention Is All You Need · Eq.(1) Scaled Dot-Product",
    },
    subtitle: {
      zh: "Vaswani et al. (2017) §3.2.1 · 为什么必须除以 √dₖ 抑制方差爆炸",
      en: "Vaswani et al. (2017) §3.2.1 · Why 1/√dₖ Prevents Variance Explosion & Softmax Saturation",
    },
    sourceCitation: {
      zh: "NeurIPS 2017 · Vaswani et al. · 第 3.2.1 节 · 页 4",
      en: "NeurIPS 2017 · Vaswani et al. · Section 3.2.1 · Page 4",
    },
    cardFront:
      "In Scaled Dot-Product Attention, Attention(Q,K,V) = softmax(QKᵀ / √d_k)V, why do we divide by √d_k instead of d_k or 1 when d_k is large (e.g. 512)?",
    cardBack:
      "If components of q and k are independent with mean 0 and variance 1, q·k has mean 0 and variance d_k (standard deviation √d_k). Dividing by √d_k restores unit variance, preventing large logits from pushing softmax into regions with vanishingly small gradients.",
    paperBlocks: [
      {
        anchor: {
          srcId: "global-transformer-eq1",
          page: 4,
          segId: "vaswani-sec-3-2-1",
          eqHash: "eq-transformer-scaled-dot-product",
        },
        heading: {
          zh: "公式 (1) · 缩放点积注意力",
          en: "Equation (1) · Scaled Dot-Product Attention",
        },
        body: {
          zh: "输入由维度为 dₖ 的查询 Q、键 K 与维度为 dᵥ 的值 V 组成。我们对全部查询与键计算点积，统一除以 √dₖ 后经 softmax 获得对值的注意力权重矩阵。",
          en: "The input consists of queries and keys of dimension dₖ, and values of dimension dᵥ. We compute the dot products of the query with all keys, divide each by √dₖ, and apply a softmax function to obtain the weights on the values.",
        },
        formulaDisplay: {
          zh: "Attention(Q, K, V) = softmax( QKᵀ / √dₖ ) V",
          en: "Attention(Q, K, V) = softmax( QKᵀ / √dₖ ) V",
        },
      },
      {
        anchor: {
          srcId: "global-transformer-eq1",
          page: 4,
          segId: "vaswani-footnote-4",
          eqHash: "eq-dot-product-variance-dk",
        },
        heading: {
          zh: "脚注 4 · 点积方差增长与梯度饱和",
          en: "Footnote 4 · Variance Growth & Softmax Jacobian Collapse",
        },
        body: {
          zh: "假设 q 与 k 的各分量独立、均值为 0、方差为 1，则点积 q·k 的均值为 0、方差随维度线性膨胀至 dₖ（标准差为 √dₖ）。当 dₖ 较大（如 512）时不作缩放会把点积推入极端区间，令 softmax 坍缩为近似独热分布、反向传播梯度趋近于零。",
          en: "Assume components of q and k are independent random variables with mean 0 and variance 1. Then their dot product q·k has mean 0 and variance dₖ. For large dₖ (e.g., 512), unscaled dot products grow large in magnitude, pushing the softmax function into regions where it has extremely small gradients.",
        },
        formulaDisplay: {
          zh: "Var(q · k) = dₖ  ⇒  Var( (q · k) / √dₖ ) = 1",
          en: "Var(q · k) = dₖ  ⇒  Var( (q · k) / √dₖ ) = 1",
        },
      },
    ],
    preSealedMarginalNote: {
      authorTag: {
        zh: "已印证青瓷眉批 · 亲写示范",
        en: "Verified Celadon Marginalia · Sovereign Note",
      },
      text: {
        zh: "注意区分方差与标准差：Var(c·X) = c² Var(X)，要让方差 dₖ 归一为 1，缩放因子必须是 1/√dₖ 而非 1/dₖ（除以 dₖ 会把方差压成 1/dₖ 导致注意力退化为均匀平均）。",
        en: "Watch variance vs. std-dev: since Var(c·X) = c² Var(X), normalizing variance dₖ back to 1 requires c = 1/√dₖ—dividing by dₖ would over-shrink variance to 1/dₖ and flatten attention toward uniform.",
      },
    },
    blindQuestion: {
      zh: "【合卷盲测】当键向量维度从 dₖ = 4 增大至 dₖ = 512（设 q、k 各分量独立且均值 0、方差 1）时，为何 Eq.(1) 必须除以 √dₖ？",
      en: "[Blind Verification] When key dimension grows from dₖ = 4 to dₖ = 512 (assuming independent zero-mean, unit-variance q and k components), why must Eq.(1) divide by √dₖ?",
    },
    blindOptions: [
      {
        id: "misconception",
        label: {
          zh: "为了让 4×4 注意力矩阵每一行权重之和等于 1，不除以 √dₖ 则 softmax 输出无法归一化。",
          en: "So that each row of the attention matrix sums to 1; without 1/√dₖ, softmax outputs do not normalize to a probability distribution.",
        },
        passedDimensions: [],
        errorClassification: "misconception",
        diagnosis: {
          zh: "概念盲区：softmax 对任意实数输入天然保证行和为 1；除以 √dₖ 解决的是输入方差膨胀导致的梯度消失，而非概率归一化。",
          en: "Conceptual misconception: softmax always sums to 1 for any finite logits; 1/√dₖ prevents logit variance explosion and gradient saturation.",
        },
      },
      {
        id: "slip",
        label: {
          zh: "因为 q·k 的方差为 dₖ，但应当除以 dₖ（而非 √dₖ）才能把方差 Var((q·k)/dₖ) 恰好缩放为 1。",
          en: "Because Var(q·k) = dₖ, though dividing by dₖ (not √dₖ) is what scales Var((q·k)/dₖ) to 1.",
        },
        passedDimensions: ["intuitive_explanation"],
        errorClassification: "slip",
        diagnosis: {
          zh: "代数平方笔误（不入错因库）：记住 Var(c·X) = c² Var(X)！若除以 dₖ，方差会变成 dₖ/dₖ² = 1/dₖ，所以必须除以标准差 √dₖ。",
          en: "Algebraic scaling slip (excluded from misconception ledger): Var(c·X) = c² Var(X), so dividing by √dₖ yields dₖ/(√dₖ)² = 1.",
        },
      },
      {
        id: "partial_boundary",
        label: {
          zh: "除以 √dₖ 可抵消点积幅度增长，防止大输入将 softmax 推入饱和区导致梯度消失（对任意相关且非零均值的输入同样保证方差恒为 1）。",
          en: "Dividing by √dₖ counteracts magnitude growth to keep softmax out of flat-gradient saturation, guaranteeing unit variance even when q and k have large non-zero means.",
        },
        passedDimensions: ["core_mechanism", "intuitive_explanation"],
        errorClassification: "misconception",
        diagnosis: {
          zh: "已抓准方差缩放与防 softmax 梯度饱和，只差核对独立零均值这一统计前提。",
          en: "Nailed variance scaling and softmax gradient health—just one statistical boundary condition to verify.",
        },
      },
      {
        id: "mastery",
        label: {
          zh: "在分量独立、零均值、单位方差前提下 Var(q·k) = dₖ，除以 √dₖ 使方差恢复为 1，避免 dₖ=512 时大点积把 softmax 推入近似独热的极小梯度区。",
          en: "Under independent zero-mean unit-variance components, Var(q·k) = dₖ; dividing by √dₖ restores unit variance so dₖ=512 logits do not push softmax into near-one-hot vanishing-gradient saturation.",
        },
        passedDimensions: [
          "core_mechanism",
          "boundary_condition",
          "intuitive_explanation",
        ],
        errorClassification: null,
        diagnosis: {
          zh: "三元评分尺全数印证：准确掌握 Var(q·k)=dₖ 缩放定律、零均值独立同分布前提，以及防 softmax 雅可比梯度消失直觉。",
          en: "All 3 rubric checkpoints verified: Var(q·k)=dₖ scaling law, zero-mean unit-variance independence premise, and softmax gradient preservation.",
        },
      },
    ],
    rubricTemplates: {
      core_mechanism: {
        label: {
          zh: "核心机制 · Var(q·k) = dₖ 归一缩放",
          en: "Core Mechanism · Var(q·k) = dₖ Normalization",
        },
        explanation: {
          zh: "dₖ 维点积的方差为 dₖ（标准差 √dₖ），乘以 1/√dₖ 后方差按平方律缩放回 dₖ / dₖ = 1。",
          en: "Summing dₖ product terms gives variance dₖ (std-dev √dₖ), so scaling by 1/√dₖ restores variance dₖ/(√dₖ)² = 1.",
        },
        evidenceQuote: {
          zh: "their dot product q·k has mean 0 and variance dₖ",
          en: "their dot product q·k has mean 0 and variance dₖ",
        },
      },
      boundary_condition: {
        label: {
          zh: "边界前提 · 零均值与单位方差独立分量",
          en: "Boundary Premise · Zero-Mean Unit-Variance Components",
        },
        explanation: {
          zh: "√dₖ 增长律依赖 q、k 分量均值为 0 且方差有界（若均值非零，点积均值将以 O(dₖ) 增长，这也是前序 LayerNorm 的意义）。",
          en: "The √dₖ growth law assumes zero-mean unit-variance components (non-zero means would grow as O(dₖ), which LayerNorm prevents).",
        },
        evidenceQuote: {
          zh: "Assume components of q and k are independent random variables with mean 0 and variance 1",
          en: "Assume components of q and k are independent random variables with mean 0 and variance 1",
        },
      },
      intuitive_explanation: {
        label: {
          zh: "直觉解释 · 抑制 Softmax 独热坍缩与梯度消失",
          en: "Intuitive Explanation · Preventing Softmax Gradient Collapse",
        },
        explanation: {
          zh: "未缩放的大点积拉大最大值与次大值间距，使 softmax 趋近 1/0 阶跃，雅可比项 p(1−p) 趋近 0。",
          en: "Large unscaled logits widen gaps so softmax approaches a one-hot step function where Jacobian terms p(1−p) vanish.",
        },
        evidenceQuote: {
          zh: "pushing the softmax function into regions where it has extremely small gradients",
          en: "pushing the softmax function into regions where it has extremely small gradients",
        },
      },
    },
    microFollowup: {
      missingDimension: "boundary_condition",
      prompt: {
        zh: "核心机制已抓准！只差一步边界前提：若 q、k 分量均值显著偏离 0（未做归一化），仅除以 √dₖ 还能把点积幅度稳定在 O(1) 吗？",
        en: "Core mechanism nailed! One quick boundary check: if q and k have large non-zero means (unnormalized), is dividing by √dₖ still enough to keep dot products O(1)?",
      },
      choices: [
        {
          id: "confirm_boundary",
          label: {
            zh: "不能，非零均值点积期望按 O(dₖ) 增长，因此 √dₖ 缩放以零均值单位方差分布为前提。",
            en: "No — non-zero means make E[q·k] grow as O(dₖ), so 1/√dₖ relies on zero-mean unit-variance inputs.",
          },
        },
        {
          id: "ignore_boundary",
          label: {
            zh: "可以，无论输入均值多大，除以 √dₖ 后方差与均值都恒等于 1。",
            en: "Yes — dividing by √dₖ forces mean 0 and variance 1 regardless of input mean.",
          },
        },
      ],
    },
  },
};

export type BuiltinVellumGradeResult = {
  exampleId: BuiltinVellumExampleId;
  atomId: string;
  passed: boolean;
  sealState: SealVisualState;
  rubric: RubricCheckPoint[];
  followupDecision: MicroFollowupDecision;
  errorClassification: ErrorClassification | null;
  diagnosis: string;
};

export function gradeBuiltinVellumBlindAnswer(input: {
  exampleId: BuiltinVellumExampleId;
  selectedOptionId: string;
  followupChoiceId?: string;
  locale?: VellumLocale;
}): BuiltinVellumGradeResult | null {
  const example = BUILTIN_VELLUM_EXAMPLES[input.exampleId];
  if (!example) return null;
  const locale = input.locale ?? (input.exampleId === "global-transformer-eq1" ? "en" : "zh");
  const option = example.blindOptions.find((item) => item.id === input.selectedOptionId);
  if (!option) return null;

  const passedSet = new Set<RubricDimension>(option.passedDimensions);
  let followupAlreadyUsed = false;

  if (
    option.id === "partial_boundary" &&
    input.followupChoiceId !== undefined
  ) {
    if (
      input.followupChoiceId !== "confirm_boundary" &&
      input.followupChoiceId !== "ignore_boundary"
    ) {
      return null;
    }
    followupAlreadyUsed = true;
    if (input.followupChoiceId === "confirm_boundary") {
      passedSet.add(example.microFollowup.missingDimension);
    }
  }

  const orderedDimensions: readonly RubricDimension[] = [
    "core_mechanism",
    "boundary_condition",
    "intuitive_explanation",
  ];

  const rubric: RubricCheckPoint[] = orderedDimensions.map((dim) => {
    const tpl = example.rubricTemplates[dim];
    return {
      id: dim,
      passed: passedSet.has(dim),
      label: tpl.label[locale],
      explanation: tpl.explanation[locale],
      evidenceQuote: tpl.evidenceQuote[locale],
    };
  });

  const followupDecision = evaluateRubricMicroFollowup({
    checkpoints: rubric,
    followupAlreadyUsed,
    followupPrompts: {
      [example.microFollowup.missingDimension]: example.microFollowup.prompt[locale],
    },
    errorClassification: option.errorClassification ?? "misconception",
  });

  const passed = followupDecision.outcome === "award_celadon_seal";
  const masteryDiagnosis =
    example.blindOptions.find((item) => item.id === "mastery")?.diagnosis[locale] ??
    option.diagnosis[locale];

  return {
    exampleId: example.id,
    atomId: example.atomId,
    passed,
    sealState: followupDecision.sealState,
    rubric,
    followupDecision,
    errorClassification: passed ? null : option.errorClassification,
    diagnosis: passed ? masteryDiagnosis : option.diagnosis[locale],
  };
}
