import { describe, expect, it, vi } from "vitest";
import type { LearningObservation, ProviderInput } from "@aistudy/contracts";
import { createOpeningAiGradingService, type OpeningAiGradingServiceDeps } from "./ai-grading-service";
import { createModelGateway } from "./model-gateway";
import {
  buildOpeningHandwritingEvidenceFromInterpretation,
  type OpeningHandwritingEvidence,
} from "./multimodal-grading-bridge";
import { OpeningProviderError } from "./provider";
import {
  BlindTranscriptionLeakageError,
  FORBIDDEN_BLIND_TRANSCRIPTION_FIELDS,
  assertZeroAnswerKeyLeakage,
  createBlindHandwritingTranscriptionInput,
  createSourceVisualRecognitionInput,
  parseBlindHandwritingTranscriptionOutput,
  sanitizeBlindHandwritingTranscriptionInput,
} from "./source-visual-recognition";

const sourceId = "11111111-1111-4111-8111-111111111111";
const observationId = "22222222-2222-4222-8222-222222222222";
const studentWorkImage = {
  sourceId,
  physicalPage: 1,
  mediaType: "image/png" as const,
  data: "data:image/png;base64,YWJj",
};

describe("Stage 1 blind handwriting transcription zero answer-key leakage contract", () => {
  it("builds a strictly blind Stage 1 transcription payload with zero answer-key, rubric, or reference fields", () => {
    const input = createBlindHandwritingTranscriptionInput({
      observationId,
      sourceId,
      sourceVersion: 2,
      physicalPage: 1,
      imageParts: [studentWorkImage],
    });

    expect(input.chunks).toEqual([]);
    expect(input.imageParts).toEqual([studentWorkImage]);
    expect(input.outputFormat).toBe("json");
    expect(input.mediaCapability).toBe("text_plus_page_images");

    const serializedPayload = JSON.parse(input.text) as Record<string, unknown>;
    expect(serializedPayload).toEqual({
      stage: "blind_handwriting_transcription",
      observationId,
      sourceId,
      sourceVersion: 2,
      physicalPage: 1,
    });
    for (const forbiddenField of FORBIDDEN_BLIND_TRANSCRIPTION_FIELDS) {
      expect(serializedPayload).not.toHaveProperty(forbiddenField);
    }
    expect(input.instruction).toContain("没有题目的标准答案、解析或评分细则");
    expect(input.instruction).toContain("绝不能脑补成常见正确等式");
  });

  it.each(FORBIDDEN_BLIND_TRANSCRIPTION_FIELDS)(
    "rejects accidental Stage 1 leakage of %s in default fail-closed mode",
    forbiddenKey => {
      const contaminated = {
        observationId,
        sourceId,
        sourceVersion: 1,
        physicalPage: 1,
        imageParts: [studentWorkImage],
        [forbiddenKey]: "A²v = A(Av) = λ²v",
      };

      expect(() => createBlindHandwritingTranscriptionInput(contaminated)).toThrow(BlindTranscriptionLeakageError);
      expect(() =>
        createSourceVisualRecognitionInput({
          sourceId,
          sourceVersion: 1,
          physicalPage: 1,
          nativeText: "raw ocr",
          imageParts: [studentWorkImage],
          [forbiddenKey]: "leaked answer key",
        } as never),
      ).toThrow(BlindTranscriptionLeakageError);
    },
  );

  it("rejects nested answer keys, non-empty reference chunks, and reference_material image roles", () => {
    expect(() =>
      assertZeroAnswerKeyLeakage({
        sourceId,
        nestedContext: { gradingRubric: ["step 1", "step 2"], standard_answer: "42" },
      }),
    ).toThrow(/nestedContext\.gradingRubric/);

    expect(() =>
      assertZeroAnswerKeyLeakage({
        sourceId,
        chunks: [{ id: "chunk-1", text: "定理证明标准解答" }],
      }),
    ).toThrow(/chunks/);

    expect(() =>
      assertZeroAnswerKeyLeakage({
        sourceId,
        imageRoles: [{ role: "reference_material", sourceId, physicalPage: 1 }],
      }),
    ).toThrow(/imageRoles\[0\]\.role/);
  });

  it("strips leaked answer-key, rubric, explanation, and reference images when explicit strip mode is requested", () => {
    const otherSourceId = "33333333-3333-4333-8333-333333333333";
    const contaminated = {
      observationId,
      sourceId,
      sourceVersion: 3,
      physicalPage: 1,
      referenceText: "标准答案：A²v = λ²v",
      standardAnswer: "λ²v",
      explanation: "先提公因式再利用特征值定义",
      rubric: [{ step: 1, points: 5 }],
      misconceptions: [{ id: "drop-power", description: "漏掉平方" }],
      chunks: [{ id: "ref-chunk", text: "参考解析" }],
      imageParts: [
        studentWorkImage,
        {
          sourceId: otherSourceId,
          physicalPage: 2,
          mediaType: "image/png",
          data: "data:image/png;base64,ZZZ=",
          role: "reference_material",
        },
      ],
    };

    const sanitized = sanitizeBlindHandwritingTranscriptionInput(contaminated);
    expect(sanitized).toEqual({
      observationId,
      sourceId,
      sourceVersion: 3,
      physicalPage: 1,
      imageParts: [studentWorkImage],
    });

    const built = createBlindHandwritingTranscriptionInput(contaminated, { mode: "strip" });
    expect(built.chunks).toEqual([]);
    expect(built.imageParts).toEqual([studentWorkImage]);
    expect(built.text).not.toContain("λ²v");
    expect(built.text).not.toContain("提公因式");
    expect(JSON.parse(built.text)).toEqual({
      stage: "blind_handwriting_transcription",
      observationId,
      sourceId,
      sourceVersion: 3,
      physicalPage: 1,
    });
  });

  it("parses valid blind step/token confidences and rejects model outputs that smuggle grading verdicts or repaired proofs", () => {
    const validOutput = {
      transcription: "A^2 v = -\\lambda v",
      steps: [
        {
          stepId: "step-1",
          bbox: [0, 0, 1, 1],
          ast: {
            kind: "equation",
            rawExpression: "A^2 v = -\\lambda v",
            tokens: [
              {
                tokenId: "tok-sign",
                rawText: "-",
                kind: "operator",
                confidence: 0.52,
                span: { startOffset: 8, endOffset: 9 },
                bbox: [0.4, 0.2, 0.5, 0.8],
                visualCandidates: ["-", "+"],
              },
            ],
          },
        },
      ],
      uncertainties: ["等号右侧正负号笔迹较浅"],
    };

    expect(parseBlindHandwritingTranscriptionOutput(JSON.stringify(validOutput))).toEqual(validOutput);

    for (const leakedOutput of [
      { ...validOutput, outcome: "incorrect" },
      { ...validOutput, verdict: "incorrect" },
      { ...validOutput, correctAnswer: "A^2 v = \\lambda^2 v" },
      { ...validOutput, explanation: "学生漏乘了一次 λ" },
      { ...validOutput, rubric: ["代入特征方程"] },
    ]) {
      expect(() => parseBlindHandwritingTranscriptionOutput(JSON.stringify(leakedOutput))).toThrow(
        BlindTranscriptionLeakageError,
      );
    }
  });
});

describe("OpeningAiGradingService real photo two-stage blind transcription wiring", () => {
  const scope = {
    workspaceId: "44444444-4444-4444-8444-444444444444",
    ownerUserId: "55555555-5555-4555-8555-555555555555",
  };
  const refSourceId = "66666666-6666-4666-8666-666666666666";
  const referenceImage = {
    sourceId: refSourceId,
    physicalPage: 2,
    mediaType: "image/png" as const,
    data: "data:image/png;base64,UkVG",
  };

  function createTwoStagePhotoHarness(options: {
    stage1Response: Record<string, unknown>;
    stage2Response?: Record<string, unknown>;
    studentAnswer?: string;
    multimodalEvidence?: OpeningHandwritingEvidence | null;
    stage1Error?: Error;
  }) {
    const rootOperationId = `ai-grade:${scope.workspaceId}:${observationId}`;
    const obs = {
      id: observationId,
      answer: options.studentAnswer ?? "证明过程见手写照片",
      photoStorageKey: "uploads/student-work.png",
      outcome: "unverified",
    } as LearningObservation;
    const capturedRequests: ProviderInput[] = [];
    const complete = vi.fn(async (req: ProviderInput) => {
      capturedRequests.push(req);
      if (capturedRequests.length === 1 && options.stage1Error) {
        throw options.stage1Error;
      }
      const body = capturedRequests.length === 1
        ? options.stage1Response
        : (options.stage2Response ?? {
            outcome: "incorrect",
            confidence: 0.93,
            questionMatch: true,
            feedback: "第二步代入 Av=λv 时漏乘了一次 λ。",
            criteria: [{ label: "特征值递推", verdict: "incorrect", feedback: "A(λv)=λ(Av)=λ²v。" }],
            misconceptionId: "drop-power",
            transcription: "A^2 v = \\lambda^2 v（被参考答案污染的伪造转写）",
          });
      return {
        text: JSON.stringify(body),
        inputTokens: 12,
        outputTokens: 18,
        citedChunkIds: [],
        candidates: [],
        requestId: null,
      };
    });
    const gateway = createModelGateway({
      resolve: async () => ({
        provider: { complete },
        supportsVision: true,
        inputCentsPerMillion: 10,
        outputCentsPerMillion: 10,
        modelSnapshot: {
          id: "vision-model",
          providerId: "fixture",
          modelName: "vision-grader",
          inputCentsPerMillion: 10,
          outputCentsPerMillion: 10,
          mediaInputTokenUpperBound: 4000,
          mediaMaxInputBytes: 1_048_576,
          mediaInputCentsPerMillion: 10,
        },
      }),
    });
    const reservations = new Map<
      string,
      {
        requestId: string;
        parentId?: string;
        state: "reserved" | "completed" | "released";
        claimed: boolean;
        unknown: boolean;
        releaseReason?: string;
      }
    >();
    // Exact production PG `readOpeningAiGradingLedger` aggregation:
    // request_id = ${opId} OR left(request_id, length(${opId}) + 1) = ${opId + ":"}
    const ledger: OpeningAiGradingServiceDeps["repository"]["ledger"] = async (_scope, opId) => {
      const rows = [...reservations.values()].filter(
        row => row.requestId === opId || row.requestId.startsWith(`${opId}:`),
      );
      if (rows.some(row => row.unknown)) return "unknown";
      if (rows.some(row => row.state === "reserved" && row.claimed)) return "in_flight";
      if (rows.some(row => row.state === "completed")) return "completed";
      if (rows.some(row => row.state === "released" && !["not_sent", "cancelled"].includes(row.releaseReason ?? ""))) {
        return "blocked";
      }
      return "unsent";
    };
    const apply = vi.fn<OpeningAiGradingServiceDeps["repository"]["apply"]>(async (_scope, _input, savedProposal) => ({
      ...obs,
      outcome: savedProposal.outcome,
    }));
    const service = createOpeningAiGradingService({
      repository: {
        context: async () => ({
          observation: obs,
          existing: null,
          stem: "设 v≠0 且 Av=λv，证明 A²v=λ²v。",
          referenceText: "标准答案：A²v = A(Av) = A(λv) = λAv = λ²v。",
          misconceptions: [{ id: "drop-power", label: "漏乘特征值", description: "把 A(λv) 直接写成 λv" }],
          workSource: { id: sourceId, version: 2, physicalPage: 1 },
          multimodalEvidence: options.multimodalEvidence === undefined ? null : options.multimodalEvidence,
          referenceSources: [{ sourceId: refSourceId, sourceVersion: 1, physicalPage: 2 }],
          answerRevision: 1,
          operationId: rootOperationId,
        }),
        apply,
        ledger,
      },
      gateway,
      budget: () => ({
        reserve: async terms => {
          reservations.set(terms.requestId, {
            requestId: terms.requestId,
            parentId: terms.parentBudget?.id,
            state: "reserved",
            claimed: false,
            unknown: false,
          });
          return { id: `res:${terms.requestId}`, state: "reserved" as const };
        },
        claimExecution: async id => {
          const row = reservations.get(id.slice("res:".length));
          if (row) row.claimed = true;
          return true;
        },
        settle: async id => {
          const row = reservations.get(id.slice("res:".length));
          if (row) row.state = "completed";
        },
        release: async (requestId, reason) => {
          const row = reservations.get(requestId);
          if (row) {
            row.state = "released";
            row.releaseReason = reason ?? "not_sent";
          }
        },
        markUnknown: async id => {
          const row = reservations.get(id.slice("res:".length));
          if (row) row.unknown = true;
        },
      }),
      images: async (_scope, req) =>
        req.sourceIds[0] === sourceId ? [studentWorkImage] : [referenceImage],
    });
    return { service, complete, capturedRequests, apply, reservations, ledger, rootOperationId };
  }

  it("runs Stage 1 blind transcription without referenceText, misconceptions, or reference images before Stage 2 grading", async () => {
    const blindTranscription = "Av = \\lambda v\nA^2 v = \\lambda v";
    const { service, complete, capturedRequests, apply, reservations, ledger, rootOperationId } = createTwoStagePhotoHarness({
      stage1Response: {
        transcription: blindTranscription,
        steps: [
          {
            stepId: "step-1",
            bbox: [0, 0, 1, 0.5],
            ast: {
              kind: "equation",
              rawExpression: "Av = \\lambda v",
              tokens: [{ tokenId: "tok-1", rawText: "\\lambda", kind: "variable", confidence: 0.96, bbox: [0.4, 0.1, 0.6, 0.4] }],
            },
          },
          {
            stepId: "step-2",
            bbox: [0, 0.5, 1, 1],
            ast: {
              kind: "equation",
              rawExpression: "A^2 v = \\lambda v",
              tokens: [{ tokenId: "tok-1", rawText: "2", kind: "exponent", confidence: 0.95, bbox: [0.2, 0.55, 0.3, 0.75] }],
            },
          },
        ],
        uncertainties: [],
      },
    });

    const graded = await service.grade(scope, {
      observationId,
      workSourceId: sourceId,
      workSourceVersion: 2,
      physicalPage: 1,
    });
    expect(graded.outcome).toBe("incorrect");
    expect(complete).toHaveBeenCalledTimes(2);

    // Both stages share parentBudget rootOperationId under `${rootOperationId}:*` suffix keys and settle cleanly
    expect(reservations.get(`${rootOperationId}:blind-stage1`)).toMatchObject({
      requestId: `${rootOperationId}:blind-stage1`,
      parentId: rootOperationId,
      state: "completed",
      unknown: false,
    });
    expect(reservations.get(`${rootOperationId}:grade-stage2`)).toMatchObject({
      requestId: `${rootOperationId}:grade-stage2`,
      parentId: rootOperationId,
      state: "completed",
      unknown: false,
    });
    await expect(ledger(scope, rootOperationId)).resolves.toBe("completed");

    // Stage 1: strictly blind — zero referenceText, zero misconceptions, zero reference_material images
    const stage1Req = capturedRequests[0]!;
    expect(() => assertZeroAnswerKeyLeakage(stage1Req)).not.toThrow();
    expect(() => assertZeroAnswerKeyLeakage(JSON.parse(stage1Req.text))).not.toThrow();
    expect(stage1Req.imageParts).toEqual([studentWorkImage]);
    expect(stage1Req.text).not.toContain("标准答案");
    expect(stage1Req.text).not.toContain("λ²v");
    expect(stage1Req.text).not.toContain("drop-power");
    expect(stage1Req.text).not.toContain(refSourceId);

    // Stage 2: receives blind transcription together with referenceText, misconceptions, and reference_material image
    const stage2Req = capturedRequests[1]!;
    expect(stage2Req.imageParts).toEqual([studentWorkImage, referenceImage]);
    const stage2Payload = JSON.parse(stage2Req.text) as Record<string, unknown>;
    expect(stage2Payload).toMatchObject({
      studentAnswer: "证明过程见手写照片",
      blindHandwritingTranscription: blindTranscription,
      confirmedHandwritingTranscription: blindTranscription,
      handwritingConfirmationSource: "high_confidence_auto_ocr",
      reference: "标准答案：A²v = A(Av) = A(λv) = λAv = λ²v。",
      imageRoles: [
        { role: "student_work", sourceId, physicalPage: 1 },
        { role: "reference_material", sourceId: refSourceId, physicalPage: 2 },
      ],
    });

    // Persisted transcription MUST come strictly from Stage 1 blind output, discarding Stage 2's polluted transcription
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0]![2]).toMatchObject({
      outcome: "incorrect",
      transcription: blindTranscription,
    });
  });

  it("propagates Stage 1 unknown cost to ledger(scope, context.operationId) via ${operationId}:blind-stage1 suffix and blocks retries", async () => {
    const unknownHarness = createTwoStagePhotoHarness({
      stage1Response: { transcription: "Av = \\lambda v", steps: [], uncertainties: [] },
      stage1Error: new OpeningProviderError("PROVIDER_UNAVAILABLE", "upstream timeout after send", {
        httpStatus: 503,
        requestSent: true,
      }),
    });

    await expect(
      unknownHarness.service.gradePhoto(scope, {
        observationId,
        workSourceId: sourceId,
        workSourceVersion: 2,
        physicalPage: 1,
      }),
    ).rejects.toMatchObject({ code: "GRADING_UNKNOWN_COST" });

    expect(unknownHarness.complete).toHaveBeenCalledTimes(1);
    expect(unknownHarness.reservations.get(`${unknownHarness.rootOperationId}:blind-stage1`)).toMatchObject({
      requestId: `${unknownHarness.rootOperationId}:blind-stage1`,
      parentId: unknownHarness.rootOperationId,
      state: "reserved",
      claimed: true,
      unknown: true,
    });
    expect(unknownHarness.reservations.has(`${unknownHarness.rootOperationId}:grade-stage2`)).toBe(false);
    await expect(unknownHarness.ledger(scope, unknownHarness.rootOperationId)).resolves.toBe("unknown");

    // Subsequent retry is blocked at admission without sending any new provider call
    await expect(
      unknownHarness.service.grade(scope, {
        observationId,
        workSourceId: sourceId,
        workSourceVersion: 2,
        physicalPage: 1,
      }),
    ).rejects.toMatchObject({ code: "GRADING_UNKNOWN_COST" });
    expect(unknownHarness.complete).toHaveBeenCalledTimes(1);
  });

  it("never skips Stage 1 blind transcription or writes back polluted historical ai_evaluation.transcription on photo regrade", async () => {
    const pollutedHistorical = "A^2 v = \\lambda^2 v（历史非盲判分污染转写）";
    const historicalEvidence = buildOpeningHandwritingEvidenceFromInterpretation({
      observationId,
      answerRevision: 1,
      workSource: { id: sourceId, version: 2, physicalPage: 1 },
      photoStorageKey: "uploads/student-work.png",
      priorEvaluationTranscription: pollutedHistorical,
      overallConfidence: 0.62,
      interpretation: null,
    });
    expect(historicalEvidence?.transcriptionOrigin).toBe("historical_evaluation_unverified");
    expect(historicalEvidence?.blindTranscription).toBeNull();

    const freshBlindTranscription = "Av = \\lambda v\nA^2 v = \\lambda v";
    const regradeHarness = createTwoStagePhotoHarness({
      multimodalEvidence: historicalEvidence,
      stage1Response: {
        transcription: freshBlindTranscription,
        steps: [
          {
            stepId: "step-1",
            bbox: [0, 0, 1, 1],
            ast: {
              kind: "equation",
              rawExpression: freshBlindTranscription,
              tokens: [{ tokenId: "tok-1", rawText: "2", kind: "exponent", confidence: 0.96, bbox: [0.2, 0.2, 0.4, 0.6] }],
            },
          },
        ],
        uncertainties: [],
      },
    });

    const graded = await regradeHarness.service.grade(scope, {
      observationId,
      workSourceId: sourceId,
      workSourceVersion: 2,
      physicalPage: 1,
    });
    expect(graded.outcome).toBe("incorrect");
    expect(regradeHarness.complete).toHaveBeenCalledTimes(2);
    expect(() => assertZeroAnswerKeyLeakage(regradeHarness.capturedRequests[0]!)).not.toThrow();
    expect(regradeHarness.capturedRequests[0]!.text).not.toContain(pollutedHistorical);
    expect(regradeHarness.apply.mock.calls[0]![2]).toMatchObject({
      outcome: "incorrect",
      transcription: freshBlindTranscription,
    });
  });

  it("withholds auto-deduction when Stage 1 blind transcription reports low-confidence tokens and fails closed if Stage 1 smuggles verdicts", async () => {
    const lowConfHarness = createTwoStagePhotoHarness({
      studentAnswer: "",
      stage1Response: {
        transcription: "A^2 v = -\\lambda v",
        steps: [
          {
            stepId: "step-1",
            bbox: [0, 0, 1, 1],
            ast: {
              kind: "equation",
              rawExpression: "A^2 v = -\\lambda v",
              tokens: [
                {
                  tokenId: "tok-sign",
                  rawText: "-",
                  kind: "operator",
                  confidence: 0.54,
                  bbox: [0.45, 0.2, 0.55, 0.8],
                  visualCandidates: ["-", "+"],
                },
              ],
            },
          },
        ],
        uncertainties: ["等号右侧正负号模糊"],
      },
    });

    const unverifiedResult = await lowConfHarness.service.gradePhoto(scope, {
      observationId,
      workSourceId: sourceId,
      workSourceVersion: 2,
      physicalPage: 1,
    });
    expect(unverifiedResult.outcome).toBe("unverified");
    expect(lowConfHarness.complete).toHaveBeenCalledTimes(2);
    expect(JSON.parse(lowConfHarness.capturedRequests[1]!.text)).toMatchObject({
      studentAnswer: "A^2 v = -\\lambda v",
      blindHandwritingTranscription: "A^2 v = -\\lambda v",
      blindHandwritingUncertainties: ["等号右侧正负号模糊"],
    });
    expect(lowConfHarness.apply.mock.calls[0]![2]).toMatchObject({
      outcome: "unverified",
      transcription: "A^2 v = -\\lambda v",
    });

    const leakedStage1Harness = createTwoStagePhotoHarness({
      stage1Response: {
        transcription: "A^2 v = \\lambda v",
        steps: [],
        uncertainties: [],
        outcome: "incorrect",
      },
    });
    await expect(
      leakedStage1Harness.service.gradePhoto(scope, {
        observationId,
        workSourceId: sourceId,
        workSourceVersion: 2,
        physicalPage: 1,
      }),
    ).rejects.toThrow(BlindTranscriptionLeakageError);
    expect(leakedStage1Harness.complete).toHaveBeenCalledTimes(1);
    expect(leakedStage1Harness.apply).not.toHaveBeenCalled();
  });
});
