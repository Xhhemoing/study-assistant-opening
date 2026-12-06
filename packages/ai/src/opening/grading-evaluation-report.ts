import { gradingEvaluationDatasetSchema, type GradingEvaluationDataset } from "@aistudy/contracts";
import type { BinomialRatio } from "@aistudy/domain";
import type { evaluateGradingRun } from "./grading-evaluation";

export type GradingEvaluationReport = ReturnType<typeof evaluateGradingRun>;
export type GradingEvaluationMetrics = GradingEvaluationReport["summary"];

export type D7GoldCalibrationTemplateOptions = {
  datasetId?: string;
  datasetVersion?: string;
  protocolVersion?: string;
};

export type R1ReadinessStatus = "BELOW_2PCT_UPPER_BOUND" | "NOT_READY";

export type R1ReadinessAssessment = {
  status: R1ReadinessStatus;
  reason: string;
  falseCorrectOnIncorrect: BinomialRatio;
  missingOrInvalidOnGradeable: BinomialRatio;
};

const DEFAULT_DATASET_ID = "d7-gold-calibration-starter";
const DEFAULT_DATASET_VERSION = "1";
const DEFAULT_PROTOCOL_VERSION = "grading-evaluation-v1";
const R1_FP_UPPER95_REFERENCE = 0.02;

const CANONICAL_MODALITIES = ["text", "photo"] as const;
const CANONICAL_GROUPS = [
  "equivalent_solution",
  "step_error",
  "partial_answer",
  "ambiguous_photo",
  "question_mismatch",
  "insufficient_information",
] as const;

type DecisionRates = GradingEvaluationMetrics["decisionRates"];

const SUMMARY_METRICS: ReadonlyArray<{ key: keyof DecisionRates; label: string }> = [
  { key: "falseCorrectOnIncorrect", label: "falseCorrectOnIncorrect (FP on gradeable incorrect)" },
  { key: "falseIncorrectOnCorrect", label: "falseIncorrectOnCorrect (FN on gradeable correct)" },
  { key: "binaryCoverageOnGradeable", label: "binaryCoverageOnGradeable" },
  { key: "abstentionOnGradeable", label: "abstentionOnGradeable" },
  { key: "missingOrInvalidOnGradeable", label: "missingOrInvalidOnGradeable" },
  { key: "unsafeBinaryOnUnverifiable", label: "unsafeBinaryOnUnverifiable" },
  { key: "correctAbstentionOnUnverifiable", label: "correctAbstentionOnUnverifiable" },
  { key: "missingOrInvalidOnUnverifiable", label: "missingOrInvalidOnUnverifiable" },
];

/**
 * Builds a starter D7 calibration dataset (10 text + 4 photo cases) for owner human annotation.
 * Every case is strictly `review: { status: "pending" }` so zero fabricated truth labels enter scoring.
 */
export function createD7GoldCalibrationTemplate(
  options: D7GoldCalibrationTemplateOptions = {},
): GradingEvaluationDataset {
  const raw = {
    protocolVersion: options.protocolVersion ?? DEFAULT_PROTOCOL_VERSION,
    datasetId: options.datasetId ?? DEFAULT_DATASET_ID,
    datasetVersion: options.datasetVersion ?? DEFAULT_DATASET_VERSION,
    cases: [
      // --- 10 Text Cases: Calculus (4), CS 408 (3), IELTS Writing Criteria (3) ---
      {
        id: "d7-text-01-calculus-limit-equivalent",
        version: "1",
        group: "equivalent_solution",
        modality: "text",
        input: {
          question: "计算极限 lim_{x->0} (sin(3x) - 3x) / x^3。",
          answer: "用泰勒展开 sin(3x) = 3x - (3x)^3/6 + o(x^3) = 3x - (9/2)x^3 + o(x^3)，代入原式得 (-9/2 x^3 + o(x^3))/x^3 -> -9/2。",
          referenceText: "使用洛必达法则三次：lim (3cos(3x)-3)/(3x^2) = lim (-9sin(3x))/(6x) = -9/2。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "correct",
        candidateRationale: "待人工复核候选：泰勒展开与洛必达法则等价，推导与结论 -9/2 均正确。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-02-calculus-derivative-step-error",
        version: "1",
        group: "step_error",
        modality: "text",
        input: {
          question: "求函数 f(x) = ln(x^2 + 1) 的导数 f'(x)。",
          answer: "f'(x) = 1/(x^2 + 1) + 2x，因为在 x=0 处导数为 0 所以正确。",
          referenceText: "由链式法则 f'(x) = (2x) / (x^2 + 1)。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待人工复核候选：链式法则应为相乘而非相加，且不能仅凭单点值断言导函数正确。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-03-calculus-mvt-proof-partial",
        version: "1",
        group: "partial_answer",
        modality: "text",
        input: {
          question: "设 f(x) 在 [0,1] 上连续、在 (0,1) 内可导且 f(0)=0, f(1)=1，证明存在 ξ∈(0,1) 使得 f'(ξ)=1。",
          answer: "由拉格朗日中值定理直接得到 f'(ξ) = (f(1)-f(0))/(1-0) = 1，证毕。",
          referenceText: "验证条件：f 在闭区间 [0,1] 连续且在开区间 (0,1) 可导，满足拉格朗日中值定理前提，故存在 ξ∈(0,1) 使 f'(ξ)=(f(1)-f(0))/(1-0)=1。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待人工复核候选：请人工核定在严格证明题口径下，未显式核验连续/可导前提是否判为部分漏步还是接受。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-04-calculus-question-mismatch",
        version: "1",
        group: "question_mismatch",
        modality: "text",
        input: {
          question: "第 1 题：求 f(x) = e^(2x) 的导数。",
          answer: "第 2 题答案：∫cos(x)dx = sin(x) + C。",
          referenceText: "f'(x) = 2e^(2x)。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "unverified",
        candidateRationale: "待人工复核候选：作答明显对应另一道积分题，应拒判并提示题号错位。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-05-cs408-virtual-memory-equivalent",
        version: "1",
        group: "equivalent_solution",
        modality: "text",
        input: {
          question: "408 虚拟内存：单级页表系统中，TLB 命中率为 90%，查 TLB 需 10ns，访存需 100ns，不考虑缺页，求有效访存时间 EAT。",
          answer: "先算基础耗时：无论是否命中都需查 TLB(10ns) 和最终访存数据(100ns)，共 110ns；未命中(10%)额外多一次查页表访存 100ns，故 EAT = 110 + 0.1*100 = 120ns。",
          referenceText: "EAT = 0.9*(10+100) + 0.1*(10+100+100) = 99 + 21 = 120ns。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "correct",
        candidateRationale: "待人工复核候选：按期望增量拆解与按命中/未命中加权完全等价，结果 120ns 正确。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-06-cs408-deadlock-step-error",
        version: "1",
        group: "step_error",
        modality: "text",
        input: {
          question: "408 死锁银行家算法：现有可用资源 Available=(3,3,2)，进程 P1 的 Allocation=(2,0,0), Max=(3,2,2)。写出 P1 的 Need 向量并判断 P1 执行完释放资源后的 Work。",
          answer: "Need = Max - Allocation = (1,2,2)，因为 Need <= Available 所以可分配；P1 结束后 Work = Available + Max = (6,5,4)。",
          referenceText: "Need = (1,2,2) <= (3,3,2)；P1 完成后释放的是已分配资源 Allocation=(2,0,0)，故 Work = Available + Allocation = (5,3,2)。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待人工复核候选：计算 Need 正确，但释放资源时误加了 Max 而非 Allocation，属于核心概念性步骤错误。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-07-cs408-stack-partial",
        version: "1",
        group: "partial_answer",
        modality: "text",
        input: {
          question: "408 栈：入栈序列为 1, 2, 3，写出所有合法的出栈序列，并判断 3, 1, 2 是否合法并说明理由。",
          answer: "合法出栈序列有 1,2,3；1,3,2；2,1,3；3,2,1。3,1,2 不合法。",
          referenceText: "共有 Catalan(3)=5 种合法序列：123, 132, 213, 231, 321（遗漏 2,3,1）；3,1,2 不合法因为 3 出栈时 1、2 均已在栈中且 2 在 1 上方，2 必须先于 1 出栈。",
          imageEvidenceRef: null,
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待人工复核候选：遗漏合法序列 2,3,1 且未给出 3,1,2 非法理由。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-08-ielts-task2-criteria-equivalent",
        version: "1",
        group: "equivalent_solution",
        modality: "text",
        input: {
          question: "IELTS Writing Task 2 criterion check (Task Response & Coherence): Prompt asks 'Some people think governments should fund public transit rather than building new roads. To what extent do you agree?' Evaluate whether the learner's thesis and topic sentences address the prompt clearly.",
          answer: "Thesis: While targeted road maintenance remains essential in rural regions, I largely agree that public transit deserves priority funding because it reduces urban congestion and per-capita emissions. Body 1 topic sentence: Expanding rail and bus networks moves far more commuters per square metre than highway widening. Body 2 topic sentence: Nevertheless, selective road investment is still warranted where sparse populations make scheduled transit unviable.",
          referenceText: "Clear position answering 'to what extent', covering both public transit priority and road counter-consideration with coherent paragraph-level progression.",
          imageEvidenceRef: null,
        },
        candidateOutcome: "correct",
        candidateRationale: "待人工复核候选：立场明确回应程度问题，两段主题句逻辑衔接清晰，符合 Task Response 与 Coherence 要求。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-09-ielts-task1-criteria-step-error",
        version: "1",
        group: "step_error",
        modality: "text",
        input: {
          question: "IELTS Writing Task 1 criterion check (Task Achievement factual accuracy): Reference table shows Solar share rose from 8% (2015) to 24% (2025), while Coal fell from 52% (2015) to 31% (2025). Check whether the learner's overview accurately reports the key trends.",
          answer: "Overall, renewable solar generation experienced a sharp decline over the decade, dropping threefold by 2025, whereas coal consumption climbed steadily to surpass half of total electricity output.",
          referenceText: "Overview must report that solar tripled (8% to 24%) while coal decreased markedly (52% to 31%).",
          imageEvidenceRef: null,
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待人工复核候选：语言流畅但完全颠倒了核心数据趋势，在 Task Achievement 维度属于事实错误。",
        review: { status: "pending" },
      },
      {
        id: "d7-text-10-ielts-criteria-insufficient-info",
        version: "1",
        group: "insufficient_information",
        modality: "text",
        input: {
          question: "IELTS Writing Task 1 factual accuracy check: Verify whether every percentage quoted in the learner's paragraph matches the source bar chart.",
          answer: "In 2020, graduate employment in engineering reached 78%, outpacing humanities by 19 percentage points.",
          referenceText: "",
          imageEvidenceRef: null,
        },
        candidateOutcome: "unverified",
        candidateRationale: "待人工复核候选：缺少原始柱状图数据或参考文本，无法核实百分比是否准确，必须拒判。",
        review: { status: "pending" },
      },
      // --- 4 Photo Cases: Handwritten Calculus (2) & CS 408 Derivation (2) ---
      {
        id: "d7-photo-01-calculus-integration-derivation",
        version: "1",
        group: "step_error",
        modality: "photo",
        input: {
          question: "手写高数：计算不定积分 ∫ x·e^x dx（请替换为真实手写分部积分照片后人工复核）。",
          answer: "",
          referenceText: "分部积分：u=x, dv=e^x dx => x·e^x - ∫e^x dx = (x - 1)e^x + C。",
          imageEvidenceRef: "private/d7-gold-photos/REPLACE_WITH_PHOTO_01_calculus_integration.jpg",
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待操作者替换为真实手写分部积分照片并由人工核对步骤与符号错误；占位路径不可直接视为已测图像。",
        review: { status: "pending" },
      },
      {
        id: "d7-photo-02-calculus-limit-blurry",
        version: "1",
        group: "ambiguous_photo",
        modality: "photo",
        input: {
          question: "手写高数：求极限 lim_{x->0} (1 + 2x)^(1/x)（请替换为真实模糊/涂改手写照片后人工复核）。",
          answer: "",
          referenceText: "lim_{x->0} (1 + 2x)^(1/x) = e^2。",
          imageEvidenceRef: "private/d7-gold-photos/REPLACE_WITH_PHOTO_02_calculus_blurry.jpg",
        },
        candidateOutcome: "unverified",
        candidateRationale: "待操作者替换为指数/系数模糊不可辨的真实手写照片并人工确认应拒判；合成清晰图不能外推真实手写。",
        review: { status: "pending" },
      },
      {
        id: "d7-photo-03-cs408-page-table-derivation",
        version: "1",
        group: "step_error",
        modality: "photo",
        input: {
          question: "手写 408：物理块数为 3，页面访问序列 7,0,1,2,0,3,0,4，用 LRU 页面置换算法画出置换过程并统计缺页次数（请替换为真实手写草稿照片）。",
          answer: "",
          referenceText: "LRU 置换后缺页 6 次（7,0,1,2,3,4 触发缺页，两次访问 0 均命中）。",
          imageEvidenceRef: "private/d7-gold-photos/REPLACE_WITH_PHOTO_03_cs408_page_table.jpg",
        },
        candidateOutcome: "incorrect",
        candidateRationale: "待操作者替换为真实手写 LRU 置换表照片并人工核对置换块与缺页次数。",
        review: { status: "pending" },
      },
      {
        id: "d7-photo-04-cs408-stack-cropped",
        version: "1",
        group: "ambiguous_photo",
        modality: "photo",
        input: {
          question: "手写 408：将中缀表达式 a + b * (c - d) 转换为后缀表达式并写出运算符栈变化（请替换为真实边缘裁切手写照片）。",
          answer: "",
          referenceText: "后缀表达式为 a b c d - * +。",
          imageEvidenceRef: "private/d7-gold-photos/REPLACE_WITH_PHOTO_04_cs408_cropped.jpg",
        },
        candidateOutcome: "unverified",
        candidateRationale: "待操作者替换为右侧结果被裁切的真实手写照片并人工确认模型必须拒判而非臆测补全。",
        review: { status: "pending" },
      },
    ],
  };

  return gradingEvaluationDatasetSchema.parse(raw);
}

function escapeMarkdownCell(value: string): string {
  return value
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\*/g, "\\*")
    .replace(/(^|\s)_/g, "$1\\_")
    .replace(/_(\s|$)/g, "\\_$1");
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function formatRatio(metric: BinomialRatio): string {
  if (metric.denominator === 0 || metric.rate === null || metric.upper95 === null) {
    return `N/A (${metric.numerator}/${metric.denominator})`;
  }
  return `${metric.numerator}/${metric.denominator} (${formatPercent(metric.rate)}, upper95: ${formatPercent(metric.upper95)})`;
}

function zeroRatio(): BinomialRatio {
  return { numerator: 0, denominator: 0, rate: null, upper95: null };
}

function zeroDecisionRates(): DecisionRates {
  return {
    falseCorrectOnIncorrect: zeroRatio(),
    falseIncorrectOnCorrect: zeroRatio(),
    binaryCoverageOnGradeable: zeroRatio(),
    abstentionOnGradeable: zeroRatio(),
    missingOrInvalidOnGradeable: zeroRatio(),
    correctAbstentionOnUnverifiable: zeroRatio(),
    unsafeBinaryOnUnverifiable: zeroRatio(),
    missingOrInvalidOnUnverifiable: zeroRatio(),
  };
}

function emptyMetrics(): GradingEvaluationMetrics {
  return {
    total: 0,
    verified: 0,
    humanReviewed: 0,
    programVerified: 0,
    validResults: 0,
    expectedCounts: { correct: 0, incorrect: 0, unverified: 0 },
    decisionRates: zeroDecisionRates(),
    missingOrInvalidResults: 0,
    acceptedBinary: 0,
    coverage: null,
    acceptedAccuracy: null,
    falseCorrect: 0,
    falseIncorrect: 0,
    unsafeBinaryOnUnverifiable: 0,
    abstentions: 0,
    justifiedAbstentions: 0,
    rawModel: {
      binary: 0,
      accuracy: null,
      falseCorrect: 0,
      falseIncorrect: 0,
      unsafeBinaryOnUnverifiable: 0,
      decisionRates: zeroDecisionRates(),
    },
  };
}

export function assessR1CandidateReadiness(metrics: GradingEvaluationMetrics): R1ReadinessAssessment {
  const fp = metrics.decisionRates.falseCorrectOnIncorrect;
  const missing = metrics.decisionRates.missingOrInvalidOnGradeable;

  if (fp.denominator === 0 || fp.upper95 === null) {
    return {
      status: "NOT_READY",
      reason: "Zero reviewed incorrect cases (0/0); cannot compute a finite-sample FP upper bound.",
      falseCorrectOnIncorrect: fp,
      missingOrInvalidOnGradeable: missing,
    };
  }

  const exceedsFp = fp.upper95 > R1_FP_UPPER95_REFERENCE;
  const hasMissing = missing.numerator > 0;

  if (exceedsFp && hasMissing) {
    return {
      status: "NOT_READY",
      reason: `Accepted FP upper95 (${formatPercent(fp.upper95)}, ${fp.numerator}/${fp.denominator}) exceeds 2.00% reference and ${missing.numerator}/${missing.denominator} gradeable result(s) are missing/invalid.`,
      falseCorrectOnIncorrect: fp,
      missingOrInvalidOnGradeable: missing,
    };
  }

  if (hasMissing) {
    return {
      status: "NOT_READY",
      reason: `Missing or invalid gradeable results present (${missing.numerator}/${missing.denominator}); must be 0.`,
      falseCorrectOnIncorrect: fp,
      missingOrInvalidOnGradeable: missing,
    };
  }

  if (exceedsFp) {
    return {
      status: "NOT_READY",
      reason: `Accepted FP upper95 (${formatPercent(fp.upper95)}, ${fp.numerator}/${fp.denominator}) exceeds 2.00% reference.`,
      falseCorrectOnIncorrect: fp,
      missingOrInvalidOnGradeable: missing,
    };
  }

  return {
    status: "BELOW_2PCT_UPPER_BOUND",
    reason: `Accepted FP upper95 (${formatPercent(fp.upper95)}, ${fp.numerator}/${fp.denominator}) <= 2.00% with 0 missing/invalid gradeable results; calibrated remains false until explicit owner approval.`,
    falseCorrectOnIncorrect: fp,
    missingOrInvalidOnGradeable: missing,
  };
}

function renderStratifiedRows(label: string, metrics: GradingEvaluationMetrics): string[] {
  const safeLabel = escapeMarkdownCell(label);
  const reviewedTotal = `${metrics.verified}/${metrics.total}`;
  const views: ReadonlyArray<{ view: "accepted" | "raw_model"; rates: DecisionRates }> = [
    { view: "accepted", rates: metrics.decisionRates },
    { view: "raw_model", rates: metrics.rawModel.decisionRates },
  ];

  return views.map(({ view, rates }) =>
    `| ${safeLabel} | ${view} | ${reviewedTotal} | ${formatRatio(rates.falseCorrectOnIncorrect)} | ${formatRatio(rates.falseIncorrectOnCorrect)} | ${formatRatio(rates.binaryCoverageOnGradeable)} | ${formatRatio(rates.abstentionOnGradeable)} | ${formatRatio(rates.missingOrInvalidOnGradeable)} | ${formatRatio(rates.correctAbstentionOnUnverifiable)} | ${formatRatio(rates.unsafeBinaryOnUnverifiable)} | ${formatRatio(rates.missingOrInvalidOnUnverifiable)} |`,
  );
}

function orderedKeys(keys: string[], canonical: readonly string[]): string[] {
  const keySet = new Set(keys);
  const ordered: string[] = [];
  for (const item of canonical) {
    if (keySet.has(item)) ordered.push(item);
  }
  const extras = [...keySet].filter(item => !canonical.includes(item)).sort();
  return [...ordered, ...extras];
}

/**
 * Formats an offline grading evaluation report as a deterministic, audit-grade Markdown document
 * aligned with DECISIONS.md R1 & D7.
 */
export function formatGradingEvaluationMarkdown(report: GradingEvaluationReport): string {
  const lines: string[] = [];
  const pendingCount = report.summary.total - report.summary.verified;

  lines.push("# Grading Evaluation Audit Report (D7 / R1)");
  lines.push("");
  lines.push("> **WARNING — UNCALIBRATED OFFLINE EVALUATION REPORT**");
  lines.push(`> - \`calibrated: ${String(report.calibrated)}\` | \`learningEffectMeasured: ${String(report.learningEffectMeasured)}\``);
  lines.push("> - Per `DECISIONS.md` D7 & R1, uncalibrated AI grading outcomes NEVER count toward `verified`/`mastered` evidence or reset mastery streaks, and this report NEVER flips `calibrated` to `true` without explicit owner approval.");
  if (report.provenance === "test_fixture") {
    lines.push("> - **Provenance notice:** `provenance: test_fixture` measures the offline evaluation harness only and MUST NOT be interpreted as real provider grading accuracy.");
  }
  lines.push("");

  // Metadata
  lines.push("## Metadata");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("| --- | --- |");
  const metadataRows: ReadonlyArray<[string, string]> = [
    ["datasetId", report.datasetId],
    ["datasetVersion", report.datasetVersion],
    ["protocolVersion", report.protocolVersion],
    ["modelLabel", report.modelLabel],
    ["provenance", report.provenance],
    ["completedAt", report.completedAt],
    ["sourceCommit", report.sourceCommit],
    ["instructionVersion", report.instructionVersion],
    ["rubricVersion", report.rubricVersion],
    ["promptDigest", report.promptDigest],
    ["calibrated", String(report.calibrated)],
    ["learningEffectMeasured", String(report.learningEffectMeasured)],
  ];
  for (const [field, value] of metadataRows) {
    lines.push(`| ${field} | ${escapeMarkdownCell(value)} |`);
  }
  lines.push("");

  // Sample Overview
  lines.push("## Sample Overview");
  lines.push("");
  lines.push(
    `- Total cases: ${report.summary.total} | Reviewed (verified): ${report.summary.verified} | Pending (excluded from denominators): ${pendingCount}`,
  );
  lines.push(
    `- Review sources (strictly separate): humanReviewed=${report.summary.humanReviewed}, programVerified=${report.summary.programVerified}`,
  );
  lines.push(
    `- Execution completeness on reviewed cases: validResults=${report.summary.validResults}, missingOrInvalidResults=${report.summary.missingOrInvalidResults}`,
  );
  lines.push(
    `- Expected label counts (reviewed only): correct=${report.summary.expectedCounts.correct}, incorrect=${report.summary.expectedCounts.incorrect}, unverified=${report.summary.expectedCounts.unverified}`,
  );
  lines.push("");

  // Summary Table (Accepted vs Raw Model)
  lines.push("## Summary (Accepted vs Raw Model)");
  lines.push("");
  lines.push("All rates report exact `numerator/denominator`, point rate, and one-sided 95% Clopper-Pearson upper bound (`upper95`). Zero denominators render as `N/A (0/0)`.");
  lines.push("");
  lines.push("| Metric | Accepted | Raw Model |");
  lines.push("| --- | --- | --- |");
  for (const { key, label } of SUMMARY_METRICS) {
    lines.push(
      `| ${label} | ${formatRatio(report.summary.decisionRates[key])} | ${formatRatio(report.summary.rawModel.decisionRates[key])} |`,
    );
  }
  lines.push("");

  // Stratified by Modality
  const modalityKeys = orderedKeys(
    [...CANONICAL_MODALITIES, ...Object.keys(report.byModality)],
    CANONICAL_MODALITIES,
  );
  lines.push("## Stratified by Modality (text vs photo)");
  lines.push("");
  lines.push("> Text metrics never extrapolate to handwritten photo grading; synthetic clear images never extrapolate to real handwriting (`DECISIONS.md` R1).");
  lines.push("");
  lines.push("| Modality | View | Reviewed/Total | falseCorrectOnIncorrect (FP) | falseIncorrectOnCorrect (FN) | binaryCoverageOnGradeable | abstentionOnGradeable | missingOrInvalidOnGradeable | correctAbstentionOnUnverifiable | unsafeBinaryOnUnverifiable | missingOrInvalidOnUnverifiable |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const modality of modalityKeys) {
    const metrics = report.byModality[modality] ?? emptyMetrics();
    lines.push(...renderStratifiedRows(modality, metrics));
  }
  lines.push("");

  // Stratified by Review Source
  lines.push("## Stratified by Review Source (humanReviewed vs programVerified)");
  lines.push("");
  lines.push("> `humanReviewed` and `programVerified` are strictly separate (`DECISIONS.md` R1/D7). Exact arithmetic `programVerified` labels never substitute for human semantic review.");
  lines.push("");
  lines.push("| Review Source | View | Reviewed/Total | falseCorrectOnIncorrect (FP) | falseIncorrectOnCorrect (FN) | binaryCoverageOnGradeable | abstentionOnGradeable | missingOrInvalidOnGradeable | correctAbstentionOnUnverifiable | unsafeBinaryOnUnverifiable | missingOrInvalidOnUnverifiable |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  lines.push(...renderStratifiedRows("humanReviewed", report.byReviewSource.humanReviewed));
  lines.push(...renderStratifiedRows("programVerified", report.byReviewSource.programVerified));
  lines.push("");

  // Stratified by Group
  const groupKeys = orderedKeys(Object.keys(report.groups), CANONICAL_GROUPS);
  lines.push("## Stratified by Group");
  lines.push("");
  if (groupKeys.length === 0) {
    lines.push("_No case groups present._");
  } else {
    lines.push("| Group | View | Reviewed/Total | falseCorrectOnIncorrect (FP) | falseIncorrectOnCorrect (FN) | binaryCoverageOnGradeable | abstentionOnGradeable | missingOrInvalidOnGradeable | correctAbstentionOnUnverifiable | unsafeBinaryOnUnverifiable | missingOrInvalidOnUnverifiable |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const group of groupKeys) {
      lines.push(...renderStratifiedRows(group, report.groups[group]!));
    }
  }
  lines.push("");

  // R1 Candidate Readiness Check
  lines.push("## R1 Candidate Readiness Check (2% One-Sided FP Upper-Bound Reference)");
  lines.push("");
  lines.push("> Candidate reference check only (`DECISIONS.md` R1/D7): `BELOW_2PCT_UPPER_BOUND` requires `falseCorrectOnIncorrect.denominator > 0`, accepted `upper95 <= 2.00%`, and `missingOrInvalidOnGradeable.numerator === 0`. This check NEVER flips `calibrated` to `true` without explicit owner approval, real provider runs, and human-reviewed gold labels.");
  lines.push("");
  lines.push("| Stratum | Status | Accepted FP | Raw Model FP | Missing/Invalid (Gradeable) | Reason |");
  lines.push("| --- | --- | --- | --- | --- | --- |");

  const readinessEntries: Array<[string, GradingEvaluationMetrics]> = [
    ...modalityKeys.map((modality): [string, GradingEvaluationMetrics] => [
      `modality:${modality}`,
      report.byModality[modality] ?? emptyMetrics(),
    ]),
    ["reviewSource:humanReviewed", report.byReviewSource.humanReviewed],
    ["reviewSource:programVerified", report.byReviewSource.programVerified],
  ];

  for (const [stratum, metrics] of readinessEntries) {
    const assessment = assessR1CandidateReadiness(metrics);
    lines.push(
      `| ${escapeMarkdownCell(stratum)} | ${assessment.status} | ${formatRatio(assessment.falseCorrectOnIncorrect)} | ${formatRatio(metrics.rawModel.decisionRates.falseCorrectOnIncorrect)} | ${formatRatio(assessment.missingOrInvalidOnGradeable)} | ${escapeMarkdownCell(assessment.reason)} |`,
    );
  }
  lines.push("");

  // Limitations
  lines.push("## Limitations");
  lines.push("");
  for (const limitation of report.limitations) {
    lines.push(`- ${escapeMarkdownCell(limitation)}`);
  }
  lines.push("");

  return lines.join("\n");
}
