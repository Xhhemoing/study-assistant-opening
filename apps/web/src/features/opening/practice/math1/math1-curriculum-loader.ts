import type { Math1TrapMatcher, Math1VerifierKind } from "@aistudy/domain";
import rawCurriculum from "./exam-curriculum.data.json";
import type {
  Math1CurriculumPayload,
  Math1DiagnosticQuestion,
  Math1KnowledgeAtom,
  Math1MockProblem,
  Math1Subpart,
  Math1TheoremCard,
  Math1TopicId,
  Math1VariantProblem,
} from "../math1-exam-types";

type VerifierSpec = Readonly<{
  kind: Math1VerifierKind;
  expectedExpr: string;
  expectedNumeric?: number;
  acceptedEquivalents?: readonly string[];
  requireUnitVector?: boolean;
  commonTraps?: readonly Math1TrapMatcher[];
  placeholder: string;
}>;

const SUBPART_VERIFIER_SPECS: Readonly<Record<string, VerifierSpec>> = {
  P1a: {
    kind: "scalar",
    expectedExpr: "-sqrt(2)",
    expectedNumeric: -Math.SQRT2,
    acceptedEquivalents: ["-2/sqrt(2)", "-1.41421356"],
    commonTraps: [
      {
        expr: "-2",
        diagnosisZh:
          "你算出了点积 ∇f(1,1)·(1,-1) = (3,5)·(1,-1) = -2，但忘了把方向向量 (1,-1) 单位化（需除以 √2）！正确应为 -2/√2 = -√2。",
      },
      {
        expr: "sqrt(2)",
        diagnosisZh: "正负号反了！∇f(1,1) = (3,5)，与 (1,-1)/√2 点积是 (3-5)/√2 = -√2。",
      },
    ],
    placeholder: "输入方向导数，根号可用 sqrt 表示",
  },
  P1b: {
    kind: "scalar",
    expectedExpr: "sqrt(34)",
    expectedNumeric: Math.sqrt(34),
    acceptedEquivalents: ["5.83095"],
    commonTraps: [
      {
        expr: "34",
        diagnosisZh: "忘了开根号！最大方向导数是 ||∇f(1,1)|| = √(3²+5²) = √34，不是 34。",
      },
    ],
    placeholder: "输入最大方向导数",
  },
  P1c: {
    kind: "line_eq",
    expectedExpr: "3*x + 5*y = 8",
    acceptedEquivalents: ["3*(x-1) + 5*(y-1) = 0", "y = (-3/5)*x + 8/5"],
    placeholder: "输入含 x、y 的直线方程",
  },
  P2a: {
    kind: "proof_check",
    expectedExpr: "compact",
    placeholder: "写出绝对最值存在的依据，并说明乘子法的适用条件",
  },
  P2b: {
    kind: "points_set",
    expectedExpr: "(2, 1), (-2, -1)",
    placeholder: "输入所有候选点，用逗号分隔各坐标对",
  },
  P2c: {
    kind: "scalar",
    expectedExpr: "4",
    expectedNumeric: 4,
    commonTraps: [
      {
        expr: "8",
        diagnosisZh: "注意代入的是目标函数 f(x,y)=x+2y，不是约束 x²+4y²=8！f(2,1)=2+2=4。",
      },
    ],
    placeholder: "输入绝对最大值",
  },
  P3a: {
    kind: "points_set",
    expectedExpr: "(0, 0), (1, 1)",
    placeholder: "输入两曲线的交点，用逗号分隔坐标对",
  },
  P3b: {
    kind: "proof_check",
    expectedExpr: "fubini",
    placeholder: "分别写出两种积分次序的上下限和换序依据",
  },
  P3c: {
    kind: "scalar",
    expectedExpr: "3/20",
    expectedNumeric: 0.15,
    acceptedEquivalents: ["0.15"],
    commonTraps: [
      {
        expr: "-3/20",
        diagnosisZh: "上下限写反了！在 [0,1] 上 x ≥ x²，所以 y 应从 x² 积到 x。",
      },
      {
        expr: "7/12",
        diagnosisZh: "请重算幂函数积分项：∫₀¹ (3/2 x² - x³ - 1/2 x⁴) dx = 1/2 - 1/4 - 1/10 = 3/20。",
      },
    ],
    placeholder: "输入积分值，可用分数表示",
  },
  P4a: {
    kind: "proof_check",
    expectedExpr: "0<=r<=1;0<=theta<=pi/2",
    placeholder: "写出参数区域以及原区域边界的对应关系",
  },
  P4b: {
    kind: "expression",
    expectedExpr: "2*r",
    commonTraps: [
      {
        expr: "r",
        diagnosisZh: "漏了椭圆拉伸因子 2！x=2r cosθ, y=r sinθ 的雅可比行列式为 2r(cos²θ+sin²θ) = 2r。",
      },
    ],
    placeholder: "输入关于 r 的雅可比行列式",
  },
  P4c: {
    kind: "scalar",
    expectedExpr: "pi",
    expectedNumeric: Math.PI,
    commonTraps: [
      {
        expr: "pi/2",
        diagnosisZh: "漏乘了雅可比因子 2r 中的常数 2！正确被积函数是 (4r²)·(2r) = 8r³。",
      },
      {
        expr: "4*pi",
        diagnosisZh: "注意区域 D 限制在第一象限 x≥0, y≥0，所以 θ 只积 [0, π/2]，不是 [0, 2π]！",
      },
    ],
    placeholder: "输入换元后算出的精确积分值",
  },
  P5a: {
    kind: "vector",
    expectedExpr: "(2*u, 2*v, 1)",
    acceptedEquivalents: ["(2*x, 2*y, 1)"],
    placeholder: "按坐标顺序写出法向量的三个分量",
  },
  P5b: {
    kind: "proof_check",
    expectedExpr: "stokes",
    placeholder: "写出边界参数化、方向、Stokes 定理及其适用条件",
  },
  P5c: {
    kind: "scalar",
    expectedExpr: "4*pi",
    expectedNumeric: 4 * Math.PI,
    commonTraps: [
      {
        expr: "-4*pi",
        diagnosisZh: "边界定向反了！曲面法向向上 (+z)，按右手定则边界圆必须逆时针定向，结果应为 +4π。",
      },
      {
        expr: "2*pi",
        diagnosisZh: "检查 ∫₀^{2π} 4cos²t dt = 4·π = 4π（cos²t 在 [0,2π] 上积分是 π，不是 π/2）。",
      },
    ],
    placeholder: "输入沿指定方向的线积分值",
  },
};

const VARIANT_VERIFIER_SPECS: Readonly<Record<string, VerifierSpec>> = {
  V11: {
    kind: "expression",
    expectedExpr: "a/sqrt(5)",
    placeholder: "输入沿指定方向的方向导数，保留参数 a",
  },
  V12: {
    kind: "scalar",
    expectedExpr: "0",
    expectedNumeric: 0,
    placeholder: "输入原点沿任意单位方向的方向导数值",
  },
  V21: {
    kind: "expression",
    expectedExpr: "3*r",
    acceptedEquivalents: ["3*R"],
    placeholder: "输入球面上的绝对最大值，保留参数 R",
  },
  V22: {
    kind: "expression",
    expectedExpr: "r^2",
    acceptedEquivalents: ["R^2"],
    placeholder: "输入闭圆盘上的绝对最大值，保留参数 R",
  },
  V31: {
    kind: "expression",
    expectedExpr: "(exp(a^2)-1)/2",
    placeholder: "输入换序后的积分值，指数函数可用 exp 表示",
  },
  V32: {
    kind: "expression",
    expectedExpr: "a^5/5",
    placeholder: "输入抛物线区域上的积分值",
  },
  V41: {
    kind: "expression",
    expectedExpr: "pi*a*b/2",
    placeholder: "输入关于 a、b 的积分值",
  },
  V42: {
    kind: "expression",
    expectedExpr: "2*pi*r^5/5",
    acceptedEquivalents: ["2*pi*R^5/5"],
    placeholder: "输入上半球体上的三重积分值",
  },
  V51: {
    kind: "expression",
    expectedExpr: "-2*pi*r^2",
    acceptedEquivalents: ["-2*pi*R^2"],
    commonTraps: [
      {
        expr: "2*pi*r^2",
        diagnosisZh: "注意本题要求曲面「向下定向」，诱导边界为顺时针，所以结果带负号 -2πR²！",
      },
    ],
    placeholder: "输入指定定向下的旋度通量",
  },
  V52: {
    kind: "expression",
    expectedExpr: "2*pi*r^3 + c*pi*r^2",
    acceptedEquivalents: ["2*pi*R^3 + c*pi*R^2"],
    placeholder: "输入半球曲面上的通量，保留参数 R、c",
  },
};

function mapTopicId(raw: string): Math1TopicId {
  if (raw === "T2") return "topic2_lebesgue";
  if (raw === "T3") return "topic3_vector";
  return "topic1_calc";
}

function topicZhForId(id: Math1TopicId): string {
  if (id === "topic2_lebesgue") return "Lebesgue 与重积分";
  if (id === "topic3_vector") return "曲线与曲面积分";
  return "多元微分与最值";
}

function weightForAtom(examRefs: readonly string[]): "critical" | "high" | "core" {
  const hasWritten = examRefs.some((r) => r.startsWith("P"));
  if (hasWritten && examRefs.length >= 3) return "critical";
  if (hasWritten) return "high";
  return "core";
}

function atomIdForSubpart(subId: string): string {
  const map: Record<string, string> = {
    P1a: "A02",
    P1b: "A02",
    P1c: "A02",
    P2a: "A01",
    P2b: "A04",
    P2c: "A04",
    P3a: "A05",
    P3b: "A06",
    P3c: "A06",
    P4a: "A07",
    P4b: "A07",
    P4c: "A08",
    P5a: "A10",
    P5b: "A11",
    P5c: "A11",
  };
  return map[subId] ?? "A02";
}

function problemTitleZh(id: string): string {
  const map: Record<string, string> = {
    P1: "梯度、方向导数与正则等值线切线",
    P2: "Lagrange 乘子法与紧集最值证明",
    P3: "Fubini 定理、Lebesgue 可积与交换次序",
    P4: "重积分椭圆换元与雅可比行列式",
    P5: "Stokes 定理、参数曲面定向与线积分",
  };
  return map[id] ?? id;
}

function atomForTheorem(thId: string): string {
  const map: Record<string, string> = {
    TH1: "A01",
    TH2: "A02",
    TH3: "A04",
    TH4: "A05",
    TH5: "A06",
    TH6: "A07",
    TH7: "A09",
    TH8: "A11",
  };
  return map[thId] ?? "A01";
}

function unitForTheorem(thId: string): string {
  const map: Record<string, string> = {
    TH1: "Unit 7",
    TH2: "Unit 7",
    TH3: "Unit 8",
    TH4: "Unit 9",
    TH5: "Unit 9",
    TH6: "Unit 10",
    TH7: "Unit 11",
    TH8: "Unit 12",
  };
  return map[thId] ?? "Units 7–12";
}

let cachedPayload: Math1CurriculumPayload | null = null;

export function getMath1Curriculum(): Math1CurriculumPayload {
  if (cachedPayload) return cachedPayload;

  const topics = rawCurriculum.topics.map((t) => ({
    id: mapTopicId(t.id),
    units: Array.isArray(t.units) ? `Units ${t.units.join("–")}` : String(t.units),
    titleEn: t.titleEn,
    titleZh: t.titleZh,
    mcqWeight: t.mcqPoints,
    problemWeight: t.writtenPoints,
  }));

  const atoms: Math1KnowledgeAtom[] = rawCurriculum.atoms.map((a) => {
    const topicId = mapTopicId(a.topicId);
    const linkedProblemIds = [
      ...new Set(
        a.examRefs
          .filter((r) => /^P\d/.test(r))
          .map((r) => r.slice(0, 2)),
      ),
    ];
    const matchingTheorem = rawCurriculum.theoremVault.find(
      (th) => atomForTheorem(th.id) === a.id,
    );
    return {
      id: a.id,
      unit: `Unit ${a.unit}`,
      topicId,
      topicLabel: topicZhForId(topicId),
      titleZh: a.titleZh,
      titleEn: a.titleEn,
      examWeight: weightForAtom(a.examRefs),
      examPointsHint: a.examRefs.length > 0 ? `对应原卷 ${a.examRefs.join(" / ")}` : "核心补盲考点",
      prerequisites: a.prerequisites,
      coreFormula: a.formula,
      theoremStatementEn: matchingTheorem?.statementEn ?? a.formula,
      hypothesesChecklist: matchingTheorem?.hypothesisChecklist ?? [
        a.practiceCue,
        `避开陷阱：${a.trap}`,
      ],
      commonTraps: [a.trap],
      fourAngles: {
        intuition: a.practiceCue,
        formal: matchingTheorem?.statementEn ?? a.formula,
        mistake: a.trap,
        examStrategy:
          matchingTheorem?.memoryHookZh ??
          `考场答题务必先写出定理名与前提检查，再代入公式求值（${a.examRefs.join(" / ")}）。`,
      },
      linkedProblemIds,
      linkedSubpartIds: a.examRefs.filter(ref => /^P\d[a-z]$/.test(ref)),
    };
  });

  const diagnosticQuestions: Math1DiagnosticQuestion[] =
    rawCurriculum.diagnosticQuestions.map((q) => ({
      id: q.id,
      official: q.kind === "official-mcq",
      distractors: q.distractorNotes,
      sourceLabel: q.kind === "official-mcq" ? `原卷选择 ${q.id}` : `附加诊断 ${q.id}`,
      topicId: mapTopicId(q.topicId),
      atomId: q.linkedAtomId,
      promptEn: q.promptEn,
      promptZh: q.promptZh,
      options: (["a", "b", "c", "d"] as const).map((k) => ({
        key: k,
        text: q.options[k],
      })),
      correctOption: q.correctOption as "a" | "b" | "c" | "d",
      explanationZh: q.fullSolutionZh,
      trapNote: Object.values(q.distractorNotes ?? {}).slice(0, 2).join("；") || q.fullSolutionEn,
    }));

  const mockProblems: Math1MockProblem[] = rawCurriculum.mockProblems.map((p) => {
    const topicId = mapTopicId(p.topicId);
    const subparts: Math1Subpart[] = p.subparts.map((s) => {
      const spec = SUBPART_VERIFIER_SPECS[s.id] ?? {
        kind: "proof_check" as const,
        expectedExpr: s.expectedAnswerExpr,
        placeholder: "输入你的答案并勾选右侧 Justify 前提",
      };
      return {
        id: s.id,
        label: s.label,
        points: s.points,
        atomId: atomIdForSubpart(s.id),
        promptEn: s.promptEn,
        promptZh: s.promptZh,
        justifyChecklist: s.justifyChecklist.map((text, idx) => ({
          id: `${s.id}-j${idx + 1}`,
          textEn: text,
          textZh: text,
        })),
        l1Hint: s.l1Hint,
        l2Hint: s.l2Hint,
        l3Hint: s.l3Hint,
        fullSolutionEn: s.fullSolutionEn,
        fullSolutionZh: s.fullSolutionZh,
        verifierKind: spec.kind,
        expectedAnswerExpr: spec.expectedExpr,
        expectedNumeric: spec.expectedNumeric,
        acceptedEquivalents: spec.acceptedEquivalents ?? s.acceptedEquivalents,
        requireUnitVector: spec.requireUnitVector,
        commonTraps: spec.commonTraps,
        inputPlaceholder: spec.placeholder,
        trapNote: s.trapNote,
      };
    });

    return {
      id: p.id,
      numberLabel: `Problem ${p.id.replace("P", "")}`,
      titleEn: p.titleEn,
      titleZh: problemTitleZh(p.id),
      topicId,
      atomId: subparts[0]?.atomId ?? "A02",
      totalPoints: p.points,
      stemEn: p.stemEn,
      stemZh: p.stemZh,
      subparts,
    };
  });

  const variantProblems: Math1VariantProblem[] = rawCurriculum.variantProblems.map((v) => {
    const spec = VARIANT_VERIFIER_SPECS[v.id] ?? {
      kind: "expression" as const,
      expectedExpr: v.expectedAnswerExpr,
      placeholder: "输入变式题最终表达式",
    };
    const linkedAtom = atoms.find((a) => a.id === v.linkedAtomId);
    return {
      id: v.id,
      parentProblemId: v.linkedProblemId,
      linkedAtomId: v.linkedAtomId,
      topicId: linkedAtom?.topicId ?? "topic1_calc",
      difficulty: v.difficulty === "challenge" ? "challenge" : "core",
      titleZh: `${v.id} · ${v.titleEn}`,
      twistNote: v.trapNote,
      promptEn: v.promptEn,
      promptZh: v.promptZh,
      justifyChecklist: v.justifyChecklist.map((text, idx) => ({
        id: `${v.id}-j${idx + 1}`,
        textEn: text,
        textZh: text,
      })),
      l1Hint: v.l1Hint,
      l2Hint: v.l2Hint,
      l3Hint: v.l3Hint,
      fullSolutionEn: v.fullSolutionEn,
      fullSolutionZh: v.fullSolutionZh,
      verifierKind: spec.kind,
      expectedAnswerExpr: spec.expectedExpr,
      expectedNumeric: spec.expectedNumeric,
      acceptedEquivalents: spec.acceptedEquivalents ?? v.acceptedEquivalents,
      requireUnitVector: spec.requireUnitVector,
      commonTraps: spec.commonTraps,
      inputPlaceholder: spec.placeholder,
    };
  });

  const theoremVault: Math1TheoremCard[] = rawCurriculum.theoremVault.map((th) => {
    const atomId = atomForTheorem(th.id);
    const atom = atoms.find((a) => a.id === atomId);
    return {
      id: th.id,
      atomId,
      unit: unitForTheorem(th.id),
      nameEn: th.name,
      nameZh: atom?.titleZh ?? th.name,
      statementEn: th.statementEn,
      hypotheses: th.hypothesisChecklist,
      memoryHookZh: th.memoryHookZh,
      examUsageZh: `${th.source} · ${atom?.examPointsHint ?? "期末必考"}`,
    };
  });

  const payload: Math1CurriculumPayload = {
    courseTitleEn: rawCurriculum.meta.titleEn,
    courseTitleZh: "Math I 期末高分冲刺 · 多元微积分 Units 7–12",
    examRuleWarningZh:
      "每一步必须写清证明与前提（Justify every step）——只写最终结果拿不到满分；用任何定理前必须逐条检查假设，被要求陈述定理时必须写完整英文陈述。",
    topics,
    atoms,
    diagnosticQuestions,
    mockProblems,
    variantProblems,
    theoremVault,
  };
  cachedPayload = payload;

  return payload;
}
