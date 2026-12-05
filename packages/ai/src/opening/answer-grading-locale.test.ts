import { describe, expect, it, vi } from "vitest";
import type {
  AiGradingProposal,
  AnswerInterpretationMetadata,
  LearningObservation,
  ProviderInput,
  ProviderOutput,
  Scope,
  TeachingMisconception,
} from "@aistudy/contracts";
import {
  buildAnswerGradingInput,
  FOLLOW_UP_GENERATION_CONSTRAINTS,
  FOLLOW_UP_GENERATION_CONSTRAINTS_EN,
  inferGradingResponseLocale,
  type GradingResponseLocale,
} from "./answer-grading";
import {
  buildAnswerGradingInput as rootBuildAnswerGradingInput,
  FOLLOW_UP_GENERATION_CONSTRAINTS_EN as rootFollowUpConstraintsEn,
  inferGradingResponseLocale as rootInferGradingResponseLocale,
  type GradingResponseLocale as RootGradingResponseLocale,
} from "../index";
import { createOpeningAiGradingService, type OpeningAiGradingServiceDeps } from "./ai-grading-service";
import type { OpeningHandwritingEvidence } from "./multimodal-grading-bridge";

const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/u;
const CJK_AND_FULLWIDTH_RE = /[\u3000-\u303F\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u;

const scope: Scope = {
  workspaceId: "00000000-0000-4000-8000-000000000001",
  ownerUserId: "00000000-0000-4000-8000-000000000002",
};
const observationId = "00000000-0000-4000-8000-000000000003";
const workSourceId = "00000000-0000-4000-8000-000000000010";
const referenceSourceId = "00000000-0000-4000-8000-000000000011";

const sampleImageParts: ProviderInput["imageParts"] = [
  { sourceId: workSourceId, physicalPage: 1, mediaType: "image/png", data: "data:image/png;base64,AA==" },
  { sourceId: referenceSourceId, physicalPage: 2, mediaType: "image/png", data: "data:image/png;base64,BB==" },
];

const sampleImageRoles: NonNullable<Parameters<typeof buildAnswerGradingInput>[0]["imageRoles"]> = [
  { role: "student_work", sourceId: workSourceId, physicalPage: 1 },
  { role: "reference_material", sourceId: referenceSourceId, physicalPage: 2 },
];

const sampleMisconceptions: TeachingMisconception[] = [
  {
    id: "tlb-miss-single-access",
    symptom: "Forgets to add the main memory access for the page table lookup on a TLB miss",
    cause: "Treats a TLB miss as a single memory access instead of page table + data access",
    repair: "On a TLB miss, add TLB lookup + page table access + data memory access",
  },
];

const sampleInterpretation: AnswerInterpretationMetadata = {
  kind: "photo_transcription",
  version: 1,
  workSource: { id: workSourceId, version: 1, physicalPage: 1 },
  originalTranscriptionObservationId: "00000000-0000-4000-8000-000000000020",
  originalTranscription: "f'(x) = 2 cos(x^2)",
  correctedTranscription: "f'(x) = 2x cos(x^2)",
  previousInterpretationObservationId: null,
  correctionReason: "OCR dropped variable x after 2",
};

type Repository = OpeningAiGradingServiceDeps["repository"];
type Budget = ReturnType<OpeningAiGradingServiceDeps["budget"]>;

function createMockServiceHarness(options: {
  stem: string;
  answer: string;
  referenceText: string;
  misconceptions?: TeachingMisconception[];
  locale?: GradingResponseLocale;
  workSource?: { id: string; version: number; physicalPage: number } | null;
  multimodalEvidence?: OpeningHandwritingEvidence | null;
  interpretation?: AnswerInterpretationMetadata;
  gatewayOutputs: ProviderOutput[];
}) {
  const observation = {
    id: observationId,
    answer: options.answer,
    outcome: "unverified",
  } as LearningObservation;

  let saved: LearningObservation | null = null;
  const capturedInputs: { task: string; operationId: string; input: ProviderInput }[] = [];
  let outputIndex = 0;

  const repository: Repository = {
    context: vi.fn<Repository["context"]>(async () => ({
      observation,
      existing: saved,
      stem: options.stem,
      referenceText: options.referenceText,
      misconceptions: options.misconceptions ?? [],
      workSource: options.workSource ?? null,
      ...(options.multimodalEvidence !== undefined ? { multimodalEvidence: options.multimodalEvidence } : {}),
      ...(options.interpretation ? { interpretation: options.interpretation } : {}),
      ...(options.locale !== undefined ? { locale: options.locale } : {}),
      answerRevision: 1,
      operationId: `ai-grade:${scope.workspaceId}:${observationId}`,
    })),
    apply: vi.fn<Repository["apply"]>(async (_scope, _input, proposal) => {
      saved = {
        ...observation,
        id: "00000000-0000-4000-8000-000000000099",
        outcome: proposal.outcome,
        feedback: proposal.feedback,
      } as LearningObservation;
      return saved;
    }),
    ledger: vi.fn<Repository["ledger"]>(async () => "unsent"),
    releasedReservation: vi.fn<NonNullable<Repository["releasedReservation"]>>(async () => null),
  };

  const budget: Budget = {
    reserve: vi.fn<Budget["reserve"]>(async () => ({ id: "res-1", state: "reserved" })),
    claimExecution: vi.fn(async () => true),
    settle: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    markUnknown: vi.fn(async () => undefined),
  };

  const call = vi.fn<OpeningAiGradingServiceDeps["gateway"]["call"]>(async (_scope, task, callOptions) => {
    capturedInputs.push({ task, operationId: callOptions.operationId, input: callOptions.input });
    const nextOutput = options.gatewayOutputs[outputIndex++];
    if (!nextOutput) throw new Error(`Unexpected extra gateway call #${outputIndex}`);
    if (callOptions.persistResult) {
      await callOptions.persistResult(nextOutput, { reservationId: `res-${outputIndex}`, settledCents: 1 });
    }
    return nextOutput;
  });

  const images = vi.fn<OpeningAiGradingServiceDeps["images"]>(async (_scope, req) =>
    req.sourceIds.map(sourceId => ({
      sourceId,
      physicalPage: req.physicalPage,
      mediaType: "image/png" as const,
      data: "data:image/png;base64,AA==",
    })),
  );

  const service = createOpeningAiGradingService({
    repository,
    gateway: { call },
    budget: () => budget,
    images,
  });

  return { service, repository, capturedInputs, call, images };
}

describe("answer grading locale exports", () => {
  it("re-exports locale helpers and constants from package root", () => {
    const locale: RootGradingResponseLocale = rootInferGradingResponseLocale({ explicitLocale: "en-US" });
    expect(locale).toBe("en");
    expect(rootBuildAnswerGradingInput).toBe(buildAnswerGradingInput);
    expect(rootFollowUpConstraintsEn).toBe(FOLLOW_UP_GENERATION_CONSTRAINTS_EN);
    expect(FOLLOW_UP_GENERATION_CONSTRAINTS).toBe("答错给一道只改数字或一个条件的相似小题；答对给一道稍难的变式。");
    expect(FOLLOW_UP_GENERATION_CONSTRAINTS_EN).toBe(
      "If incorrect, provide a similar short problem changing only numbers or one condition; if correct, provide a slightly harder variant.",
    );
  });
});

describe("inferGradingResponseLocale", () => {
  it.each([
    ["explicit en", { explicitLocale: "en" }, "en"],
    ["explicit en-US overrides Chinese stem", { explicitLocale: "en-US", question: "计算 1+1" }, "en"],
    ["explicit trimmed uppercase EN-GB", { explicitLocale: "  EN-GB  ", question: "求导" }, "en"],
    ["explicit zh overrides English stem", { explicitLocale: "zh", question: "Compute the TLB hit rate." }, "zh"],
    ["explicit zh-CN overrides English stem", { explicitLocale: "zh-CN", question: "Differentiate sin(x^2)." }, "zh"],
    ["English CS 408 OS TLB stem", { question: "Given a 90% TLB hit rate, 10 ns TLB lookup, and 100 ns memory access, compute EMAT.", answer: "120 ns" }, "en"],
    ["English Calculus Chain Rule stem", { question: "Differentiate $f(x) = \\sin(x^2)$ using the chain rule.", answer: "$2x\\cos(x^2)$" }, "en"],
    ["English IELTS argument evaluation stem", { question: "Evaluate whether the body paragraph logically supports the thesis on urban transit.", answer: "It introduces an unsupported claim." }, "en"],
    ["English question with LaTeX derivative", { question: "Evaluate \\frac{d}{dx}(x^2) at x = 3.", answer: "6" }, "en"],
    ["Chinese math stem", { question: "求函数 f(x)=x^2 的导数", answer: "2x" }, "zh"],
    ["Mixed Chinese and English technical terms", { question: "计算 TLB 命中率与平均访存时间", answer: "120ns" }, "zh"],
    ["Chinese answer with English stem", { question: "Explain virtual memory paging.", answer: "页表负责把虚拟地址映射到物理页框。" }, "zh"],
    ["Pure LaTeX derivative defaults to zh", { question: "\\frac{d}{dx}(x^2) = 2x", answer: "" }, "zh"],
    ["Pure LaTeX quadratic defaults to zh", { question: "$x^2 + 2x = 0$", answer: "$x = 0$" }, "zh"],
    ["Pure LaTeX fraction defaults to zh", { question: "$\\frac{1}{2}$", answer: "0.5" }, "zh"],
    ["Pure LaTeX integral and limit default to zh", { question: "$\\int_0^1 x^2 \\, dx + \\lim_{x \\to 0} \\frac{\\sin x}{x}$", answer: "$\\frac{4}{3}$" }, "zh"],
    ["Pure numeric stem and single-letter option default to zh", { question: "1/2 + 1/2 = ?", answer: "A" }, "zh"],
    ["Empty inputs default to zh", { question: "", answer: "" }, "zh"],
  ] as const)("infers locale for %s", (_label, input, expected) => {
    expect(inferGradingResponseLocale(input)).toBe(expected);
  });
});

describe("buildAnswerGradingInput locale parity and English instruction", () => {
  it("keeps byte-for-byte Chinese parity when locale is omitted vs explicitly zh", () => {
    const scenarios = [
      {
        name: "text-only",
        args: { question: "1/2+1/2?", answer: "1", referenceText: "1", imageParts: [] as ProviderInput["imageParts"] },
      },
      {
        name: "photo + imageRoles + misconceptions + interpretation",
        args: {
          question: "证明特征向量非零",
          answer: "v非零",
          referenceText: "特征向量定义",
          imageParts: sampleImageParts,
          imageRoles: sampleImageRoles,
          misconceptions: sampleMisconceptions,
          interpretation: sampleInterpretation,
        },
      },
    ];

    for (const scenario of scenarios) {
      const omitted = buildAnswerGradingInput(scenario.args);
      const explicitZh = buildAnswerGradingInput({ ...scenario.args, locale: "zh" });
      expect(explicitZh).toEqual(omitted);
      expect(explicitZh.instruction).toBe(omitted.instruction);
      expect(omitted.instruction).toContain(FOLLOW_UP_GENERATION_CONSTRAINTS);
      expect(omitted.instruction).toContain("反馈用简洁中文，数学公式可用LaTeX。");
    }
  });

  it.each([
    {
      name: "text-only",
      args: {
        question: "Compute the effective memory access time for a 90% TLB hit rate.",
        answer: "110 ns",
        referenceText: "0.9*(10+100) + 0.1*(10+200) = 120 ns",
        imageParts: [] as ProviderInput["imageParts"],
      },
      hasInterpretation: false,
    },
    {
      name: "photo + imageRoles",
      args: {
        question: "Differentiate f(x) = sin(x^2).",
        answer: "2x cos(x^2)",
        referenceText: "Apply chain rule: cos(x^2) * 2x",
        imageParts: sampleImageParts,
        imageRoles: sampleImageRoles,
      },
      hasInterpretation: false,
    },
    {
      name: "interpretation",
      args: {
        question: "Differentiate f(x) = sin(x^2).",
        answer: "2x cos(x^2)",
        referenceText: "2x cos(x^2)",
        imageParts: sampleImageParts,
        imageRoles: sampleImageRoles,
        interpretation: sampleInterpretation,
      },
      hasInterpretation: true,
    },
    {
      name: "misconceptions",
      args: {
        question: "Compute the effective memory access time for a 90% TLB hit rate.",
        answer: "110 ns",
        referenceText: "120 ns",
        imageParts: [] as ProviderInput["imageParts"],
        misconceptions: sampleMisconceptions,
      },
      hasInterpretation: false,
    },
    {
      name: "proof question",
      args: {
        question: "Prove that every eigenvector of a linear operator is non-zero.",
        answer: "By definition, v != 0.",
        referenceText: "Eigenvectors are non-zero vectors satisfying Av = lambda v.",
        imageParts: [] as ProviderInput["imageParts"],
      },
      hasInterpretation: false,
    },
  ])("emits zero-CJK English instruction with full schema and constraints for $name", ({ args, hasInterpretation }) => {
    const enInput = buildAnswerGradingInput({ ...args, locale: "en" });
    const zhInput = buildAnswerGradingInput({ ...args, locale: "zh" });

    expect(enInput.instruction).not.toMatch(CJK_RE);
    expect(enInput.instruction).not.toMatch(CJK_AND_FULLWIDTH_RE);
    expect(enInput.text).toBe(zhInput.text);
    expect(enInput.mediaCapability).toBe(zhInput.mediaCapability);
    expect(enInput.maxOutputTokens).toBe(zhInput.maxOutputTokens);
    expect(enInput.outputFormat).toBe("json");

    expect(enInput.instruction).toContain(FOLLOW_UP_GENERATION_CONSTRAINTS_EN);
    expect(enInput.instruction).toContain("Write concise feedback in English; use LaTeX for math formulas.");
    expect(enInput.instruction).toContain("[unreadable]");

    for (const requiredKey of [
      "outcome",
      "confidence",
      "questionMatch",
      "feedback",
      "criteria",
      "misconceptionId",
      "transcription",
      "followUp",
      "proofFeedback",
      "coverage",
      "stepIndex",
      "claim",
      "required",
      "verdict",
      "repairPrompt",
      "imageRoles",
      "student_work",
      "reference_material",
    ]) {
      expect(enInput.instruction).toContain(requiredKey);
    }

    if (hasInterpretation) {
      expect(enInput.instruction).toContain("photo transcription correction");
      expect(enInput.instruction).toContain("not a new independent attempt");
    } else {
      expect(enInput.instruction).not.toContain("photo transcription correction");
    }
  });
});

describe("createOpeningAiGradingService English held-out evaluation suite", () => {
  it("grades CS 408 OS TLB problem in English with misconception and follow-up", async () => {
    const proposal: AiGradingProposal = {
      outcome: "incorrect",
      confidence: 0.93,
      questionMatch: true,
      feedback: "On a TLB miss, the CPU must access main memory once for the page table and once for the data word, so the miss path costs $10 + 100 + 100 = 210\\text{ ns}$.",
      criteria: [
        { label: "TLB hit latency", verdict: "correct", feedback: "Hit path is correctly computed as $10 + 100 = 110\\text{ ns}$." },
        { label: "TLB miss latency", verdict: "incorrect", feedback: "Missing the extra $100\\text{ ns}$ page-table lookup in main memory." },
      ],
      misconceptionId: "tlb-miss-single-access",
      followUp: {
        prompt: "With an 80% TLB hit rate, 10 ns TLB lookup, and 100 ns memory access, what is the EMAT?",
        options: [
          { id: "A", label: "110 ns" },
          { id: "B", label: "130 ns" },
          { id: "C", label: "150 ns" },
        ],
        answerId: "B",
        explanation: "$0.8 \\times (10 + 100) + 0.2 \\times (10 + 100 + 100) = 88 + 42 = 130\\text{ ns}$.",
      },
    };

    const h = createMockServiceHarness({
      stem: "A system has a 10 ns TLB lookup time, a 100 ns main memory access time, and a 90% TLB hit rate. Compute the effective memory access time (EMAT).",
      answer: "0.9 * (10 + 100) + 0.1 * (10 + 100) = 110 ns",
      referenceText: "EMAT = 0.9 * (10 + 100) + 0.1 * (10 + 200) = 120 ns.",
      misconceptions: sampleMisconceptions,
      locale: "en",
      gatewayOutputs: [{ text: JSON.stringify(proposal), inputTokens: 120, outputTokens: 80, citedChunkIds: [], candidates: [], requestId: null }],
    });

    const result = await h.service.grade(scope, { observationId });
    expect(result.outcome).toBe("incorrect");
    expect(h.capturedInputs).toHaveLength(1);
    expect(h.capturedInputs[0]!.input.instruction).not.toMatch(CJK_RE);
    expect(h.capturedInputs[0]!.input.instruction).toContain("Write concise feedback in English; use LaTeX for math formulas.");
    expect(h.repository.apply).toHaveBeenCalledTimes(1);
    expect(h.repository.apply.mock.calls[0]![2]).toEqual(proposal);
  });

  it("grades Calculus Chain Rule problem in English and accepts equivalent notation", async () => {
    const proposal: AiGradingProposal = {
      outcome: "correct",
      confidence: 0.97,
      questionMatch: true,
      feedback: "You correctly applied the chain rule by multiplying the outer derivative $\\cos(x^2)$ by the inner derivative $2x$.",
      criteria: [
        { label: "Outer derivative", verdict: "correct", feedback: "Correctly differentiated $\\sin(u)$ to $\\cos(u)$." },
        { label: "Inner derivative factor", verdict: "correct", feedback: "Multiplied by $\\frac{d}{dx}(x^2) = 2x$." },
      ],
      misconceptionId: null,
    };

    const h = createMockServiceHarness({
      stem: "Differentiate $f(x) = \\sin(x^2)$ with respect to $x$.",
      answer: "$\\cos(x^2) \\cdot 2x$",
      referenceText: "$f'(x) = 2x\\cos(x^2)$",
      locale: "en",
      gatewayOutputs: [{ text: JSON.stringify(proposal), inputTokens: 90, outputTokens: 55, citedChunkIds: [], candidates: [], requestId: null }],
    });

    const result = await h.service.grade(scope, { observationId });
    expect(result.outcome).toBe("correct");
    expect(h.capturedInputs).toHaveLength(1);
    expect(h.capturedInputs[0]!.input.instruction).not.toMatch(CJK_RE);
    expect(h.repository.apply.mock.calls[0]![2]).toEqual(proposal);
  });

  it("grades IELTS argument evaluation in English with structured reasoning feedback", async () => {
    const proposal: AiGradingProposal = {
      outcome: "incorrect",
      confidence: 0.86,
      questionMatch: true,
      feedback: "Your evaluation names the conclusion but does not identify the missing causal link between remote work and lower urban housing costs.",
      criteria: [
        { label: "Identify main claim", verdict: "correct", feedback: "Accurately paraphrased the essay's claim." },
        { label: "Evaluate logical warrant", verdict: "incorrect", feedback: "Did not explain why commuter reduction alone does not guarantee falling rents." },
      ],
      misconceptionId: "other",
      proofFeedback: {
        coverage: "partial",
        steps: [
          {
            stepIndex: 1,
            claim: "Remote work lowers daily commuting volume.",
            required: true,
            verdict: "correct",
            feedback: "Supported by the prompt's premise.",
            repairPrompt: "Keep this premise concise before testing its link to housing prices.",
          },
          {
            stepIndex: 2,
            claim: "Therefore city rents must decline immediately.",
            required: true,
            verdict: "incorrect",
            feedback: "Skips supply constraints and demand from non-commuting households.",
            repairPrompt: "Name one counter-factor that could keep city rents high despite remote work.",
          },
        ],
      },
    };

    const h = createMockServiceHarness({
      stem: "Evaluate whether the IELTS Task 2 paragraph logically establishes that remote work reduces urban housing costs.",
      answer: "The paragraph says remote work lowers commuting, so city rents must decline immediately.",
      referenceText: "A strong evaluation flags the unstated assumption linking commuting decline to immediate rent reduction.",
      locale: "en",
      gatewayOutputs: [{ text: JSON.stringify(proposal), inputTokens: 140, outputTokens: 110, citedChunkIds: [], candidates: [], requestId: null }],
    });

    const result = await h.service.grade(scope, { observationId });
    expect(result.outcome).toBe("incorrect");
    expect(h.capturedInputs).toHaveLength(1);
    expect(h.capturedInputs[0]!.input.instruction).not.toMatch(CJK_RE);
    expect(h.repository.apply.mock.calls[0]![2]).toEqual(proposal);
  });

  it("runs Stage-1 blind handwriting photo grading with locale en and emits zero-CJK Stage-2 blindHandwritingTranscription clause", async () => {
    const stage1Output: ProviderOutput = {
      text: JSON.stringify({
        transcription: "f'(x) = 2x cos(x^2)",
        steps: [
          {
            stepId: "step-1",
            bbox: [0.05, 0.1, 0.85, 0.25],
            ast: {
              kind: "equation",
              rawExpression: "f'(x) = 2x cos(x^2)",
              tokens: [
                { tokenId: "tok-1", rawText: "2", kind: "number", confidence: 0.98 },
                { tokenId: "tok-2", rawText: "x", kind: "variable", confidence: 0.96 },
              ],
            },
          },
        ],
        uncertainties: [],
      }),
      inputTokens: 60,
      outputTokens: 45,
      citedChunkIds: [],
      candidates: [],
      requestId: null,
    };

    const stage2Proposal: AiGradingProposal = {
      outcome: "correct",
      confidence: 0.94,
      questionMatch: true,
      feedback: "The handwritten chain-rule derivative $2x\\cos(x^2)$ matches both the outer and inner factors.",
      criteria: [
        { label: "Chain rule application", verdict: "correct", feedback: "Both $2x$ and $\\cos(x^2)$ are present." },
      ],
      misconceptionId: null,
      transcription: "ignored stage 2 transcription",
    };

    const h = createMockServiceHarness({
      stem: "Differentiate $f(x) = \\sin(x^2)$.",
      answer: "",
      referenceText: "$f'(x) = 2x\\cos(x^2)$",
      locale: "en",
      workSource: { id: workSourceId, version: 1, physicalPage: 1 },
      multimodalEvidence: null,
      gatewayOutputs: [
        stage1Output,
        { text: JSON.stringify(stage2Proposal), inputTokens: 150, outputTokens: 70, citedChunkIds: [], candidates: [], requestId: null },
      ],
    });

    const result = await h.service.gradePhoto(scope, { observationId });
    expect(result.outcome).toBe("correct");
    expect(h.capturedInputs).toHaveLength(2);
    expect(h.capturedInputs[0]!.operationId).toMatch(/:blind-stage1$/);
    expect(h.capturedInputs[1]!.operationId).toMatch(/:grade-stage2$/);

    const stage2Input = h.capturedInputs[1]!.input;
    expect(stage2Input.instruction).not.toMatch(CJK_RE);
    expect(stage2Input.instruction).not.toMatch(CJK_AND_FULLWIDTH_RE);
    expect(stage2Input.instruction).toContain("blindHandwritingTranscription is the Stage 1 blind transcription");
    expect(JSON.parse(stage2Input.text)).toMatchObject({
      blindHandwritingTranscription: "f'(x) = 2x cos(x^2)",
    });

    expect(h.repository.apply).toHaveBeenCalledTimes(1);
    expect(h.repository.apply.mock.calls[0]![2]).toMatchObject({
      outcome: "correct",
      feedback: stage2Proposal.feedback,
      transcription: "f'(x) = 2x cos(x^2)",
    });
  });

  it("emits zero-CJK English handwritingSymbolConfirmations clause when learner-confirmed symbols are present with locale en", async () => {
    const precomputedEvidence: OpeningHandwritingEvidence = {
      observationId,
      answerRevision: 1,
      workSource: { id: workSourceId, version: 1, physicalPage: 1 },
      photoStorageKey: null,
      steps: [
        {
          stepId: "step-1",
          bbox: [0.1, 0.1, 0.8, 0.25],
          ast: {
            kind: "equation",
            rawExpression: "f'(x) = +2x cos(x^2)",
            tokens: [
              {
                tokenId: "tok-sign",
                rawText: "+",
                kind: "operator",
                confidence: 0.62,
                bbox: [0.25, 0.12, 0.3, 0.18],
                visualCandidates: ["+", "-"],
              },
            ],
          },
        },
      ],
      confirmations: [{ stepId: "step-1", tokenId: "tok-sign", confirmedText: "+" }],
      confirmedTranscription: "f'(x) = +2x cos(x^2)",
      blindTranscription: "f'(x) = +2x cos(x^2)",
      transcriptionOrigin: "learner_confirmed",
      confirmationSource: "learner_inline_token_edit",
    };

    const proposal: AiGradingProposal = {
      outcome: "correct",
      confidence: 0.95,
      questionMatch: true,
      feedback: "Confirmed positive sign and chain-rule derivative $2x\\cos(x^2)$ are correct.",
      criteria: [{ label: "Sign and derivative", verdict: "correct", feedback: "Matches $2x\\cos(x^2)$." }],
      misconceptionId: null,
    };

    const h = createMockServiceHarness({
      stem: "Differentiate $f(x) = \\sin(x^2)$.",
      answer: "f'(x) = +2x cos(x^2)",
      referenceText: "$f'(x) = 2x\\cos(x^2)$",
      locale: "en",
      workSource: { id: workSourceId, version: 1, physicalPage: 1 },
      multimodalEvidence: precomputedEvidence,
      gatewayOutputs: [{ text: JSON.stringify(proposal), inputTokens: 130, outputTokens: 60, citedChunkIds: [], candidates: [], requestId: null }],
    });

    const result = await h.service.grade(scope, { observationId });
    expect(result.outcome).toBe("correct");
    expect(h.capturedInputs).toHaveLength(1);
    const gradingInput = h.capturedInputs[0]!.input;
    expect(gradingInput.instruction).not.toMatch(CJK_RE);
    expect(gradingInput.instruction).not.toMatch(CJK_AND_FULLWIDTH_RE);
    expect(gradingInput.instruction).toContain("handwritingSymbolConfirmations contains original-work symbols confirmed by the student");
    expect(JSON.parse(gradingInput.text)).toMatchObject({
      handwritingSymbolConfirmations: [{ step: 1, token: 1, symbol: "+", bbox: [0.25, 0.12, 0.3, 0.18] }],
    });
    expect(h.repository.apply.mock.calls[0]![2]).toEqual(proposal);
  });

  it("preserves Chinese blindHandwritingTranscription and handwritingSymbolConfirmations clauses when locale is omitted", async () => {
    const precomputedEvidence: OpeningHandwritingEvidence = {
      observationId,
      answerRevision: 1,
      workSource: { id: workSourceId, version: 1, physicalPage: 1 },
      photoStorageKey: null,
      steps: [
        {
          stepId: "step-1",
          bbox: [0.1, 0.1, 0.8, 0.25],
          ast: {
            kind: "equation",
            rawExpression: "1 + 1 = 2",
            tokens: [
              {
                tokenId: "tok-sign",
                rawText: "+",
                kind: "operator",
                confidence: 0.62,
                bbox: [0.25, 0.12, 0.3, 0.18],
                visualCandidates: ["+", "-"],
              },
            ],
          },
        },
      ],
      confirmations: [{ stepId: "step-1", tokenId: "tok-sign", confirmedText: "+" }],
      confirmedTranscription: "1 + 1 = 2",
      blindTranscription: "1 + 1 = 2",
      transcriptionOrigin: "learner_confirmed",
      confirmationSource: "learner_inline_token_edit",
    };

    const proposal: AiGradingProposal = {
      outcome: "correct",
      confidence: 0.95,
      questionMatch: true,
      feedback: "计算正确。",
      criteria: [{ label: "加法", verdict: "correct", feedback: "1+1=2。" }],
      misconceptionId: null,
    };

    const h = createMockServiceHarness({
      stem: "计算 1+1",
      answer: "1 + 1 = 2",
      referenceText: "2",
      workSource: { id: workSourceId, version: 1, physicalPage: 1 },
      multimodalEvidence: precomputedEvidence,
      gatewayOutputs: [{ text: JSON.stringify(proposal), inputTokens: 80, outputTokens: 40, citedChunkIds: [], candidates: [], requestId: null }],
    });

    await h.service.grade(scope, { observationId });
    expect(h.capturedInputs[0]!.input.instruction).toContain("handwritingSymbolConfirmations 是学生已核对的原稿符号。");
    expect(h.capturedInputs[0]!.input.instruction).toContain("反馈用简洁中文，数学公式可用LaTeX。");
  });

  it("infers English grading prompt in production worker path even when repository omits context.locale, while keeping pure symbolic math in zh", async () => {
    expect(inferGradingResponseLocale({ question: "xy = 6", answer: "x = 2, y = 3" })).toBe("zh");
    expect(inferGradingResponseLocale({ question: "max(a, b) + min(c, d)", answer: "a mod b" })).toBe("zh");

    const proposal: AiGradingProposal = {
      outcome: "incorrect",
      confidence: 0.91,
      questionMatch: true,
      feedback: "You forgot to multiply by the inner derivative 2x.",
      criteria: [{ label: "Chain rule", verdict: "incorrect", feedback: "Missing inner factor 2x." }],
      misconceptionId: "other",
    };

    const h = createMockServiceHarness({
      // Intentionally omit `locale` to mirror packages/database opening-ai-grading-context.ts
      stem: "Differentiate f(x) = sin(x^2) with respect to x.",
      answer: "f'(x) = cos(x^2)",
      referenceText: "f'(x) = 2x cos(x^2)",
      gatewayOutputs: [
        {
          text: JSON.stringify(proposal),
          inputTokens: 110,
          outputTokens: 60,
          citedChunkIds: [],
          candidates: [],
          requestId: null,
        },
      ],
    });

    await h.service.grade(scope, { observationId });
    const sentInstruction = h.capturedInputs[0]!.input.instruction;
    expect(sentInstruction).toContain("Write concise feedback in English; use LaTeX for math formulas.");
    expect(sentInstruction).not.toMatch(CJK_RE);
    expect(sentInstruction).not.toMatch(CJK_AND_FULLWIDTH_RE);
    expect(h.repository.apply.mock.calls[0]![2]).toEqual(proposal);
  });

  it("keeps plain-text symbolic math stems like sqrt(9) = ? in zh when context.locale is omitted", async () => {
    expect(inferGradingResponseLocale({ question: "sqrt(9) = ?", answer: "3" })).toBe("zh");
    expect(inferGradingResponseLocale({ question: "cbrt(27) + asin(1/2)", answer: "3 + pi/6" })).toBe("zh");

    const proposal: AiGradingProposal = {
      outcome: "correct",
      confidence: 0.99,
      questionMatch: true,
      feedback: "开平方结果正确。",
      criteria: [{ label: "算术平方根", verdict: "correct", feedback: "sqrt(9) = 3。" }],
      misconceptionId: null,
    };

    const h = createMockServiceHarness({
      stem: "sqrt(9) = ?",
      answer: "3",
      referenceText: "3",
      gatewayOutputs: [
        {
          text: JSON.stringify(proposal),
          inputTokens: 70,
          outputTokens: 35,
          citedChunkIds: [],
          candidates: [],
          requestId: null,
        },
      ],
    });

    await h.service.grade(scope, { observationId });
    expect(h.capturedInputs[0]!.input.instruction).toContain("反馈用简洁中文，数学公式可用LaTeX。");
    expect(h.repository.apply.mock.calls[0]![2]).toEqual(proposal);
  });
});
