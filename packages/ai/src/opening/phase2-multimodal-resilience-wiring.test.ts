import {
  applyInlineTokenConfirmationsToText,
  extractAnswerInterpretationLowConfidenceTokens,
  hasUnconfirmedCriticalLowConfidenceTokens,
  resolveInlineTokenConfirmationsAgainstText,
  validateAndNormalizeInlineTokenConfirmations,
  type AiGradingProposal,
  type AnswerInterpretationMetadata,
  type LearningObservation,
  type OpeningAiSettings,
  type OpeningModelSummary,
  type ProviderInput,
} from "@aistudy/contracts";
import { describe, expect, it, vi } from "vitest";
import * as ai from "../index";

const scope = { workspaceId: "workspace", ownerUserId: "learner" };
const photo = { id: "00000000-0000-4000-8000-000000000002", version: 2, physicalPage: 3 };
const observation = {
  id: "00000000-0000-4000-8000-000000000001", answer: "", photoStorageKey: "saved/photo",
} as LearningObservation;
const input = { observationId: observation.id, workSourceId: photo.id, workSourceVersion: photo.version, physicalPage: photo.physicalPage };
const proposal: AiGradingProposal = {
  outcome: "incorrect", confidence: 0.95, questionMatch: true, feedback: "Check the operation.",
  criteria: [{ label: "Operation", verdict: "incorrect", feedback: "Check the sign." }],
};
const handwriting = {
  observationId: observation.id, answerRevision: 1, workSource: photo, photoStorageKey: "saved/photo",
  steps: [{
    stepId: "step", bbox: [0, 0, 1, 1] as const,
    ast: { kind: "expression" as const, tokens: [{ tokenId: "sign", kind: "operator" as const, rawText: "-", confidence: 0.5 }] },
  }],
};

function gradingFixture(
  multimodalEvidence: ai.OpeningMultimodalEvidenceHook | undefined,
  assessed = proposal,
  rubricCalibration?: ai.OpeningRubricCalibrationHook,
  contextOverrides: Partial<{
    observation: LearningObservation;
    answerRevision: number;
    multimodalEvidence: ai.OpeningHandwritingEvidence | null;
    interpretation: AnswerInterpretationMetadata;
  }> = {},
) {
  const activeObservation = contextOverrides.observation ?? observation;
  const complete = vi.fn(async (_request: ProviderInput) => ({
    text: JSON.stringify(assessed), inputTokens: 1, outputTokens: 1, citedChunkIds: [], candidates: [], requestId: null,
  }));
  const gateway = ai.createModelGateway({ resolve: async () => ({
    provider: { complete }, inputCentsPerMillion: 1, outputCentsPerMillion: 1,
    modelSnapshot: { id: "model", providerId: "fixture", modelName: "fixture", inputCentsPerMillion: 1, outputCentsPerMillion: 1,
      mediaInputTokenUpperBound: 8000, mediaMaxInputBytes: 1024, mediaInputCentsPerMillion: 2 },
  }) });
  const reserve = vi.fn(async () => ({ id: "reservation", state: "reserved" as const }));
  const apply = vi.fn<ai.OpeningAiGradingServiceDeps["repository"]["apply"]>(async (_scope, _input, result) => ({
    ...activeObservation, outcome: result.outcome,
  }));
  const deps = {
    repository: {
      context: async () => ({
        observation: activeObservation,
        existing: null,
        stem: "Simplify",
        referenceText: "",
        misconceptions: [],
        workSource: photo,
        answerRevision: contextOverrides.answerRevision ?? 1,
        operationId: "grading",
        ...(contextOverrides.multimodalEvidence !== undefined ? { multimodalEvidence: contextOverrides.multimodalEvidence } : {}),
        ...(contextOverrides.interpretation ? { interpretation: contextOverrides.interpretation } : {}),
      }),
      apply, ledger: async () => "unsent" as const,
    },
    gateway,
    budget: () => ({
      reserve, settle: async () => undefined, claimExecution: async () => true,
      release: async () => undefined, markUnknown: async () => undefined,
    }),
    images: async () => [{ sourceId: photo.id, physicalPage: photo.physicalPage, mediaType: "image/png", data: "data:image/png;base64,AA==" }],
    ...(multimodalEvidence ? { multimodalEvidence } : {}),
    rubricCalibration,
  };
  return { service: ai.createOpeningAiGradingService(deps), complete, reserve, apply };
}

describe("Opening handwriting admission", () => {
  it.each(["correct", "incorrect"] as const)("preserves feedback but withholds a model %s for an unresolved critical glyph", async outcome => {
    const assessed = { ...proposal, outcome };
    const { service, apply } = gradingFixture(() => handwriting, assessed);
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "unverified" });
    expect(apply.mock.calls[0]?.[2]).toMatchObject({ outcome: "unverified", feedback: proposal.feedback, criteria: proposal.criteria });
  });

  it.each([
    null, { ...handwriting, observationId: "older-observation" }, { ...handwriting, answerRevision: 0 },
    { ...handwriting, workSource: { ...photo, id: "other-source" } },
    { ...handwriting, workSource: { ...photo, version: 1 } },
    { ...handwriting, workSource: { ...photo, physicalPage: 4 } },
    { ...handwriting, photoStorageKey: "old/photo" }, { ...handwriting, steps: [] },
  ])("withholds photo mastery without matching evidence", async evidence => {
    const { service } = gradingFixture(() => evidence, { ...proposal, outcome: "correct" });
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "unverified" });
  });

  it("binds both learner-confirmed signs to distinct outgoing grading requests", async () => {
    const requests: string[] = [];
    for (const symbol of ["+", "−"]) {
      const { service, complete } = gradingFixture(() => ({
        ...handwriting, confirmations: [{ stepId: "step", tokenId: "sign", confirmedText: symbol }],
      }));
      await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "incorrect" });
      const request = complete.mock.calls[0]![0];
      expect(JSON.parse(request.text)).toMatchObject({ studentAnswer: "", handwritingSymbolConfirmations: [{ step: 1, token: 1, symbol }] });
      requests.push(request.text);
    }
    expect(requests[0]).not.toBe(requests[1]);
  });

  it("withholds grading when confirmations disagree about the same glyph", async () => {
    const { service, complete } = gradingFixture(() => ({
      ...handwriting,
      confirmations: [
        { stepId: "step", tokenId: "sign", confirmedText: "+" },
        { stepId: "step", tokenId: "sign", confirmedText: "−" },
      ],
    }));
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "unverified" });
    expect(JSON.parse(complete.mock.calls[0]![0].text)).not.toHaveProperty("handwritingSymbolConfirmations");
  });

  it("does not penalize a photo when the learner confirms only one critical glyph", async () => {
    const step = handwriting.steps[0]!;
    const { service, complete } = gradingFixture(() => ({
      ...handwriting,
      steps: [{ ...step, ast: { ...step.ast, tokens: [...step.ast.tokens, { tokenId: "digit", kind: "digit", rawText: "8", confidence: 0.5 }] } }],
      confirmations: [{ stepId: "step", tokenId: "sign", confirmedText: "+" }],
    }));
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "unverified" });
    expect(JSON.parse(complete.mock.calls[0]![0].text)).not.toHaveProperty("handwritingSymbolConfirmations");
  });

  it("keeps normal grading for high-confidence tokens without a confirmation", async () => {
    const step = handwriting.steps[0]!;
    const { service } = gradingFixture(() => ({
      ...handwriting, steps: [{ ...step, ast: { ...step.ast, tokens: step.ast.tokens.map(token => ({ ...token, confidence: 0.95 })) } }],
    }));
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "incorrect" });
  });

  it("blocks direct auto-deduction on unconfirmed low-confidence OCR from repository context, then unlocks Stage 2 after inline token confirmation with provenance", async () => {
    const originalTranscription = "A²v = -λv";
    const uncertainties = ["等号右侧正负号 -/+ 模糊"];
    const lowTokens = extractAnswerInterpretationLowConfidenceTokens({
      transcription: originalTranscription,
      uncertainties,
    });
    expect(lowTokens.length).toBeGreaterThan(0);
    expect(hasUnconfirmedCriticalLowConfidenceTokens(lowTokens, null)).toBe(true);

    const unconfirmedEvidence = ai.buildOpeningHandwritingEvidenceFromInterpretation({
      observationId: observation.id,
      answerRevision: 1,
      workSource: photo,
      photoStorageKey: observation.photoStorageKey,
      originalTranscription,
      uncertainties,
      interpretation: null,
    });
    expect(unconfirmedEvidence?.confirmationSource).toBe("unconfirmed_low_confidence_ocr");

    const rubricContext = { scope, input, observation, answerRevision: 1, workSource: photo };
    const blockedResolution = ai.resolveOpeningHandwritingForGrading(rubricContext, unconfirmedEvidence);
    expect(blockedResolution).toMatchObject({
      verified: false,
      gateStatus: "blocked_unconfirmed_low_confidence",
      blockAutoDeduction: true,
      confirmationSource: "unconfirmed_low_confidence_ocr",
    });
    expect(blockedResolution.unconfirmedCriticalPrompts.length).toBeGreaterThan(0);

    const unconfirmedRun = gradingFixture(undefined, { ...proposal, outcome: "incorrect" }, undefined, {
      multimodalEvidence: unconfirmedEvidence,
    });
    await expect(unconfirmedRun.service.grade(scope, input)).resolves.toMatchObject({ outcome: "unverified" });

    const inlineConfirmations = lowTokens.map(token => ({
      stepId: token.stepId,
      tokenId: token.tokenId,
      confirmedText: token.rawText === "-" ? "+" : token.rawText,
      bbox: token.bbox,
    }));
    const updatedTranscription = applyInlineTokenConfirmationsToText(originalTranscription, lowTokens, inlineConfirmations);
    expect(updatedTranscription).toBe("A²v = +λv");

    const interpretation: AnswerInterpretationMetadata = {
      kind: "photo_transcription",
      version: 1,
      workSource: photo,
      originalTranscriptionObservationId: observation.id,
      originalTranscription,
      correctedTranscription: updatedTranscription,
      previousInterpretationObservationId: null,
      correctionReason: "已对照原图将负号修正为加号",
      confirmationSource: "learner_inline_token_edit",
      tokenConfirmations: inlineConfirmations,
    };
    const tokensAfterConfirm = extractAnswerInterpretationLowConfidenceTokens({
      transcription: originalTranscription,
      uncertainties,
      activeInterpretation: interpretation,
    });
    expect(hasUnconfirmedCriticalLowConfidenceTokens(tokensAfterConfirm, interpretation)).toBe(false);

    const revisedObservation = { ...observation, answer: updatedTranscription } as LearningObservation;
    const confirmedEvidence = ai.buildOpeningHandwritingEvidenceFromInterpretation({
      observationId: revisedObservation.id,
      answerRevision: 2,
      workSource: photo,
      photoStorageKey: revisedObservation.photoStorageKey,
      originalTranscription,
      uncertainties,
      interpretation,
    });
    const resolvedConfirmed = ai.resolveOpeningHandwritingForGrading(
      { scope, input, observation: revisedObservation, answerRevision: 2, workSource: photo },
      confirmedEvidence,
    );
    expect(resolvedConfirmed).toMatchObject({
      verified: true,
      gateStatus: "verified_learner_confirmed",
      blockAutoDeduction: false,
      confirmationSource: "learner_inline_token_edit",
      confirmedTranscription: "A²v = +λv",
    });
    expect(resolvedConfirmed.symbolConfirmations).toEqual(
      expect.arrayContaining([expect.objectContaining({ symbol: "+" })]),
    );

    const confirmedRun = gradingFixture(undefined, { ...proposal, outcome: "correct" }, undefined, {
      observation: revisedObservation,
      answerRevision: 2,
      multimodalEvidence: confirmedEvidence,
      interpretation,
    });
    await expect(confirmedRun.service.grade(scope, input)).resolves.toMatchObject({ outcome: "correct" });
    const stage2Payload = JSON.parse(confirmedRun.complete.mock.calls[0]![0].text) as Record<string, unknown>;
    expect(stage2Payload).toMatchObject({
      studentAnswer: "A²v = +λv",
      photoTranscriptionCorrection: expect.objectContaining({
        correctedTranscription: "A²v = +λv",
        confirmationSource: "learner_inline_token_edit",
      }),
      handwritingSymbolConfirmations: expect.arrayContaining([expect.objectContaining({ symbol: "+" })]),
    });
  });

  it("supports one-click learner_confirmed_as_is without altering transcription text and bridges confirmation provenance", async () => {
    const originalTranscription = "v_0 = 1";
    const uncertainties = ["编号中0/O字形不清"];
    const interpretation: AnswerInterpretationMetadata = {
      kind: "photo_transcription",
      version: 1,
      workSource: photo,
      originalTranscriptionObservationId: observation.id,
      originalTranscription,
      correctedTranscription: originalTranscription,
      previousInterpretationObservationId: null,
      correctionReason: "已对照原图，确认低把握度符号无误",
      confirmationSource: "learner_confirmed_as_is",
    };
    const revisedObservation = { ...observation, answer: originalTranscription } as LearningObservation;
    const confirmedEvidence = ai.buildOpeningHandwritingEvidenceFromInterpretation({
      observationId: revisedObservation.id,
      answerRevision: 2,
      workSource: photo,
      photoStorageKey: revisedObservation.photoStorageKey,
      originalTranscription,
      uncertainties,
      interpretation,
    });
    const resolved = ai.resolveOpeningHandwritingForGrading(
      { scope, input, observation: revisedObservation, answerRevision: 2, workSource: photo },
      confirmedEvidence,
    );
    expect(resolved).toMatchObject({
      verified: true,
      gateStatus: "verified_learner_confirmed",
      confirmationSource: "learner_confirmed_as_is",
      confirmedTranscription: "v_0 = 1",
    });
  });

  it("preserves a previously saved full-text correction when confirming a single low-confidence symbol inline and rejects stale overwrites", async () => {
    const originalTranscription = "1. Av = λv\n2. A²v = -λv";
    const uncertainties = ["第2步等号右侧正负号 -/+ 模糊"];

    // Step 1: Learner saves a full-text correction first (adding a new prerequisite line and expanding line 1)
    const savedFullTextV1 = "已知 v ≠ 0\n1. 设 Av = λv\n2. A²v = -λv";
    const interpretationV1: AnswerInterpretationMetadata = {
      kind: "photo_transcription",
      version: 1,
      workSource: photo,
      originalTranscriptionObservationId: observation.id,
      originalTranscription,
      correctedTranscription: savedFullTextV1,
      previousInterpretationObservationId: null,
      correctionReason: "补齐原图顶部已知条件 v ≠ 0",
      confirmationSource: "learner_full_text_correction",
    };

    // Snapshot on head V1 extracts low-confidence tokens against current head V1 (not unmodified original OCR)
    const headLowTokens = extractAnswerInterpretationLowConfidenceTokens({
      transcription: interpretationV1.correctedTranscription,
      uncertainties,
      activeInterpretation: interpretationV1,
    });
    expect(headLowTokens).toHaveLength(1);
    const minusToken = headLowTokens.find(token => token.rawText === "-");
    expect(minusToken).toBeDefined();
    expect(minusToken?.stepId).toBe("step-3");

    // Step 2: Learner confirms the single low-confidence "-" -> "+" inline on top of V1
    const resolvedInline = resolveInlineTokenConfirmationsAgainstText({
      currentText: interpretationV1.correctedTranscription,
      referenceText: interpretationV1.correctedTranscription,
      tokens: headLowTokens,
      confirmations: [{ stepId: minusToken!.stepId, tokenId: minusToken!.tokenId, confirmedText: "+" }],
    });
    expect(resolvedInline.ok).toBe(true);
    expect(resolvedInline.updatedText).toBe("已知 v ≠ 0\n1. 设 Av = λv\n2. A²v = +λv");

    // Server validator accepts the head-preserving V2 update
    const validServerCheck = validateAndNormalizeInlineTokenConfirmations({
      originalTranscription,
      activeCorrectedTranscription: interpretationV1.correctedTranscription,
      submittedCorrectedTranscription: resolvedInline.updatedText,
      lowConfidenceTokens: headLowTokens,
      requestedConfirmations: resolvedInline.resolvedConfirmations,
      confirmationSource: "learner_inline_token_edit",
    });
    expect(validServerCheck.ok).toBe(true);

    // Server validator MUST reject a stale/buggy client payload rebuilt from originalTranscription that wipes out V1
    const origLowTokens = extractAnswerInterpretationLowConfidenceTokens({
      transcription: originalTranscription,
      uncertainties,
    });
    const origMinus = origLowTokens.find(token => token.rawText === "-")!;
    const staleOverwritingText = applyInlineTokenConfirmationsToText(originalTranscription, origLowTokens, [
      { stepId: origMinus.stepId, tokenId: origMinus.tokenId, confirmedText: "+" },
    ]);
    expect(staleOverwritingText).toBe("1. Av = λv\n2. A²v = +λv");
    const rejectedOverwrite = validateAndNormalizeInlineTokenConfirmations({
      originalTranscription,
      activeCorrectedTranscription: interpretationV1.correctedTranscription,
      submittedCorrectedTranscription: staleOverwritingText,
      lowConfidenceTokens: headLowTokens,
      requestedConfirmations: [{ stepId: origMinus.stepId, tokenId: origMinus.tokenId, confirmedText: "+" }],
      confirmationSource: "learner_inline_token_edit",
    });
    expect(rejectedOverwrite.ok).toBe(false);

    // Server validator MUST also reject tokenConfirmations that contradict submittedCorrectedTranscription
    const rejectedMismatch = validateAndNormalizeInlineTokenConfirmations({
      originalTranscription,
      activeCorrectedTranscription: interpretationV1.correctedTranscription,
      submittedCorrectedTranscription: interpretationV1.correctedTranscription,
      lowConfidenceTokens: headLowTokens,
      requestedConfirmations: resolvedInline.resolvedConfirmations,
      confirmationSource: "learner_inline_token_edit",
    });
    expect(rejectedMismatch.ok).toBe(false);

    // Step 3: Stage 2 grading bridge resolves V2 cleanly without false conflicting-confirmation blocks
    const interpretationV2: AnswerInterpretationMetadata = {
      kind: "photo_transcription",
      version: 2,
      workSource: photo,
      originalTranscriptionObservationId: observation.id,
      originalTranscription,
      correctedTranscription: resolvedInline.updatedText,
      previousInterpretationObservationId: "00000000-0000-4000-8000-000000000099",
      correctionReason: "修正第3步正负号为加号",
      confirmationSource: "learner_inline_token_edit",
      tokenConfirmations: validServerCheck.ok ? validServerCheck.normalizedConfirmations : undefined,
    };
    const v2Observation = { ...observation, answer: resolvedInline.updatedText } as LearningObservation;
    const v2Evidence = ai.buildOpeningHandwritingEvidenceFromInterpretation({
      observationId: v2Observation.id,
      answerRevision: 3,
      workSource: photo,
      photoStorageKey: v2Observation.photoStorageKey,
      originalTranscription,
      uncertainties,
      interpretation: interpretationV2,
    });
    const v2Resolved = ai.resolveOpeningHandwritingForGrading(
      { scope, input, observation: v2Observation, answerRevision: 3, workSource: photo },
      v2Evidence,
    );
    expect(v2Resolved).toMatchObject({
      verified: true,
      gateStatus: "verified_learner_confirmed",
      confirmationSource: "learner_inline_token_edit",
      confirmedTranscription: "已知 v ≠ 0\n1. 设 Av = λv\n2. A²v = +λv",
    });
    expect(v2Resolved.symbolConfirmations).toEqual(
      expect.arrayContaining([expect.objectContaining({ step: 3, symbol: "+" })]),
    );

    const v2Run = gradingFixture(undefined, { ...proposal, outcome: "correct" }, undefined, {
      observation: v2Observation,
      answerRevision: 3,
      multimodalEvidence: v2Evidence,
      interpretation: interpretationV2,
    });
    await expect(v2Run.service.grade(scope, input)).resolves.toMatchObject({ outcome: "correct" });
    expect(JSON.parse(v2Run.complete.mock.calls[0]![0].text)).toMatchObject({
      studentAnswer: "已知 v ≠ 0\n1. 设 Av = λv\n2. A²v = +λv",
      confirmedHandwritingTranscription: "已知 v ≠ 0\n1. 设 Av = λv\n2. A²v = +λv",
    });
  });

  it("preserves unsaved partial editor text changes across sequential inline symbol edits with shifted offsets", () => {
    const referenceText = "1. Av = λv\n2. A²v = -λv";
    const lowTokens = extractAnswerInterpretationLowConfidenceTokens({
      transcription: referenceText,
      uncertainties: ["第2步正负号 -/+ 模糊"],
    });
    const minusToken = lowTokens.find(token => token.rawText === "-")!;
    const key = `${minusToken.stepId}\u0000${minusToken.tokenId}`;

    // Learner first edits text in the editor (shifting both line 1 length and line 2 column offset)
    const unsavedEditedDraft = "1. 设 v≠0 且 Av = λv\n2. 故 A²v = -λv";

    const firstInline = resolveInlineTokenConfirmationsAgainstText({
      currentText: unsavedEditedDraft,
      referenceText,
      tokens: lowTokens,
      confirmations: [{ stepId: minusToken.stepId, tokenId: minusToken.tokenId, confirmedText: "+" }],
    });
    expect(firstInline.ok).toBe(true);
    expect(firstInline.updatedText).toBe("1. 设 v≠0 且 Av = λv\n2. 故 A²v = +λv");

    // Learner then changes the same inline symbol from "+" to "±" without losing prior draft edits
    const secondInline = resolveInlineTokenConfirmationsAgainstText({
      currentText: firstInline.updatedText,
      referenceText,
      tokens: lowTokens,
      confirmations: [{ stepId: minusToken.stepId, tokenId: minusToken.tokenId, confirmedText: "±" }],
      previousConfirmations: { [key]: "+" },
    });
    expect(secondInline.ok).toBe(true);
    expect(secondInline.updatedText).toBe("1. 设 v≠0 且 Av = λv\n2. 故 A²v = ±λv");

    const serverCheck = validateAndNormalizeInlineTokenConfirmations({
      originalTranscription: referenceText,
      activeCorrectedTranscription: null,
      submittedCorrectedTranscription: secondInline.updatedText,
      lowConfidenceTokens: lowTokens,
      requestedConfirmations: secondInline.resolvedConfirmations,
      confirmationSource: "learner_inline_token_edit",
    });
    expect(serverCheck.ok).toBe(true);
  });

  it("refuses zero-context same-line symbol jumps (x-y->z edited to x*y->z then confirming first - as + never mutates arrow to x*y+>z)", () => {
    const originalTranscription = "x-y->z";
    const lowTokens = extractAnswerInterpretationLowConfidenceTokens({
      transcription: originalTranscription,
      uncertainties: ["第1步第一个减号 -/+ 模糊"],
    });
    const firstMinus = lowTokens.find(token => token.rawText === "-");
    expect(firstMinus).toBeDefined();
    expect(firstMinus).toMatchObject({ stepId: "step-1", tokenId: "tok-2", rawText: "-" });

    // Learner first edits the first "-" to "*" in the editor -> "x*y->z", then clicks "+" on the first "-" card
    const editorDraft = "x*y->z";
    const resolved = resolveInlineTokenConfirmationsAgainstText({
      currentText: editorDraft,
      referenceText: originalTranscription,
      tokens: lowTokens,
      confirmations: [{ stepId: firstMinus!.stepId, tokenId: firstMinus!.tokenId, confirmedText: "+" }],
    });
    expect(resolved.ok).toBe(false);
    expect(resolved.updatedText).toBe("x*y->z");
    expect(resolved.updatedText).not.toBe("x*y+>z");

    // Server validator MUST reject dislocated "x*y+>z" whether client sends original tok-2 or re-indexed tok-4
    for (const dislocatedTokenId of ["tok-2", "tok-4"]) {
      const serverRejected = validateAndNormalizeInlineTokenConfirmations({
        originalTranscription,
        activeCorrectedTranscription: null,
        submittedCorrectedTranscription: "x*y+>z",
        lowConfidenceTokens: lowTokens,
        requestedConfirmations: [{ stepId: "step-1", tokenId: dislocatedTokenId, confirmedText: "+" }],
        confirmationSource: "learner_inline_token_edit",
      });
      expect(serverRejected.ok).toBe(false);
    }

    // Same-line standalone duplicate minus ("x - y - z" -> "x * y - z") also refuses to jump to the second "-"
    const duplicateMinusOriginal = "x - y - z";
    const dupLowTokens = extractAnswerInterpretationLowConfidenceTokens({
      transcription: duplicateMinusOriginal,
      uncertainties: ["第1步减号 -/+ 模糊"],
    });
    const dupFirstMinus = dupLowTokens[0]!;
    const dupResolved = resolveInlineTokenConfirmationsAgainstText({
      currentText: "x * y - z",
      referenceText: duplicateMinusOriginal,
      tokens: dupLowTokens,
      confirmations: [{ stepId: dupFirstMinus.stepId, tokenId: dupFirstMinus.tokenId, confirmedText: "+" }],
    });
    expect(dupResolved.ok).toBe(false);
    expect(dupResolved.updatedText).toBe("x * y - z");
  });

  it("forces Stage 1 blind transcription when context only has unverified historical ai_evaluation.transcription", async () => {
    const pollutedHistoricalText = "A^2 v = \\lambda^2 v（旧版非盲判分污染转写）";
    const historicalEvidence = ai.buildOpeningHandwritingEvidenceFromInterpretation({
      observationId: observation.id,
      answerRevision: 2,
      workSource: photo,
      photoStorageKey: observation.photoStorageKey,
      priorEvaluationTranscription: pollutedHistoricalText,
      overallConfidence: 0.65,
      interpretation: null,
    });
    expect(historicalEvidence).not.toBeNull();
    expect(historicalEvidence?.transcriptionOrigin).toBe("historical_evaluation_unverified");
    expect(historicalEvidence?.blindTranscription).toBeNull();
    expect(ai.canReuseHandwritingEvidenceWithoutBlindStage1(historicalEvidence)).toBe(false);

    const freshBlindTranscription = "Av = \\lambda v\nA^2 v = \\lambda v";
    const requests: ProviderInput[] = [];
    const complete = vi.fn(async (req: ProviderInput) => {
      requests.push(req);
      const body = requests.length === 1
        ? {
            transcription: freshBlindTranscription,
            steps: [
              {
                stepId: "step-1",
                bbox: [0, 0, 1, 1],
                ast: {
                  kind: "equation",
                  rawExpression: freshBlindTranscription,
                  tokens: [{ tokenId: "tok-1", rawText: "\\lambda", kind: "variable", confidence: 0.95, bbox: [0.2, 0.2, 0.5, 0.8] }],
                },
              },
            ],
            uncertainties: [],
          }
        : { ...proposal, outcome: "incorrect", transcription: pollutedHistoricalText };
      return { text: JSON.stringify(body), inputTokens: 1, outputTokens: 1, citedChunkIds: [], candidates: [], requestId: null };
    });
    const gateway = ai.createModelGateway({
      resolve: async () => ({
        provider: { complete },
        supportsVision: true,
        inputCentsPerMillion: 1,
        outputCentsPerMillion: 1,
        modelSnapshot: {
          id: "model",
          providerId: "fixture",
          modelName: "fixture",
          inputCentsPerMillion: 1,
          outputCentsPerMillion: 1,
          mediaInputTokenUpperBound: 8000,
          mediaMaxInputBytes: 1024,
          mediaInputCentsPerMillion: 2,
        },
      }),
    });
    const apply = vi.fn<ai.OpeningAiGradingServiceDeps["repository"]["apply"]>(async (_s, _i, saved) => ({
      ...observation,
      outcome: saved.outcome,
    }));
    const service = ai.createOpeningAiGradingService({
      repository: {
        context: async () => ({
          observation: { ...observation, answer: "见照片" } as LearningObservation,
          existing: null,
          stem: "证明 A²v = λ²v",
          referenceText: "标准答案：A²v = λ²v",
          misconceptions: [],
          workSource: photo,
          multimodalEvidence: historicalEvidence,
          answerRevision: 2,
          operationId: "regrade-op",
        }),
        apply,
        ledger: async () => "unsent" as const,
      },
      gateway,
      budget: () => ({
        reserve: async terms => ({ id: `res:${terms.requestId}`, state: "reserved" as const }),
        claimExecution: async () => true,
        settle: async () => undefined,
        release: async () => undefined,
        markUnknown: async () => undefined,
      }),
      images: async () => [{ sourceId: photo.id, physicalPage: photo.physicalPage, mediaType: "image/png", data: "data:image/png;base64,AA==" }],
    });

    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "incorrect" });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(requests[0]!.text).not.toContain("标准答案");
    expect(apply.mock.calls[0]![2]).toMatchObject({
      outcome: "incorrect",
      transcription: freshBlindTranscription,
    });
  });

  it("still applies rubric qualification after handwriting confirmation", async () => {
    const rubricCalibration: ai.OpeningRubricCalibrationHook = () => ({
      submission: { dimension: "task_response", comparisons: [], mode: "formal_assessment", assisted: false },
      calibration: null,
    });
    const { service } = gradingFixture(() => ({
      ...handwriting, confirmations: [{ stepId: "step", tokenId: "sign", confirmedText: "+" }],
    }), proposal, rubricCalibration);
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "unverified" });
  });

  it("returns a retryable diagnostic before reserving or sending on lookup failure", async () => {
    const failure = new Error("Evidence lookup failed");
    ai.recordGradingDiagnostic(failure, "parse", undefined, "GRADING_PARSE");
    const lookup = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce({
      ...handwriting, confirmations: [{ stepId: "step", tokenId: "sign", confirmedText: "-" }],
    });
    const { service, reserve, complete } = gradingFixture(lookup);
    const error = await service.grade(scope, input).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(ai.readGradingDiagnostic(error)?.code).toBe("GRADING_PARSE");
    expect(reserve).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    await expect(service.grade(scope, input)).resolves.toMatchObject({ outcome: "incorrect" });
    expect(reserve).toHaveBeenCalledTimes(1);
  });
});

it("maps hesitations on the original PCM timeline and caps opted-in raw audio retention", () => {
  const { receipt, retention, transcriptDigest } = ai.buildOpeningSpeechTimingEvidence({
    timing: { receiptId: "speech", totalOriginalDurationMs: 3000, issuedAtMs: 1000, voicedSegments: [
      { originalStartMs: 100, originalEndMs: 500, strippedStartMs: 0, strippedEndMs: 400 },
      { originalStartMs: 2100, originalEndMs: 2500, strippedStartMs: 400, strippedEndMs: 800 },
    ], words: [{ word: "hello", startMs: 10, endMs: 400 }, { word: "world", startMs: 400, endMs: 700 }] },
    audio: { mediaBytesUsed: 0, recordingBytes: 100, mediaQuotaBytes: 1000, maxRecordingDurationMs: 5000,
      learnerOptInReplay: true, requestedRetentionUntilMs: 2 * 86_400_000 },
  });
  expect(receipt?.midClauseHesitationPauses).toMatchObject([{ startMs: 500, endMs: 2100, durationMs: 1600 }]);
  expect(transcriptDigest).toBe("sha256:b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9");
  expect(retention).toMatchObject({ retainRawAudio: true, deleteDeadlineMs: 86_401_000 });
});

const settings: OpeningAiSettings = {
  mode: "automatic", defaultModelId: "flagship",
  routes: { listen: null, hint: null, explain: null, think_together: null },
  taskRoutes: { "tutor.hint": { primary: null, fallback: "flagship" } },
};
const model = (id: string) => ({
  id, modelName: id, label: id, providerId: "provider", providerLabel: "Provider", availability: "available" as const,
  inputCentsPerMillion: 1, outputCentsPerMillion: 1,
}) satisfies OpeningModelSummary;
const catalog = [
  { ...model("flagship"), credentialMode: "platform", platformProfile: "flagship" },
  { ...model("distilled"), credentialMode: "platform", platformProfile: "distilled_cached" },
  { ...model("user-key"), credentialMode: "byok" },
] satisfies ai.OpeningMarginModel[];
const guardrail = {
  accountId: "account", currency: "USD", recognizedRevenueMicros: 2000n,
  channelAndRefundReserveMicros: 0n, fixedInfraReserveMicros: 0n, periodSpendMicros: 0n, dailySpendMicros: 0n,
};
const routing = {
  models: catalog, settings, serverDefaultId: null, guardrail, credentialMode: "platform" as const, task: "tutor.hint" as const,
  economicalRoute: { settings: { ...settings, defaultModelId: "distilled" }, serverDefaultId: null },
  estimatedPlatformCostMicros: 10n,
};

describe("Opening margin routing", () => {
  it.each([
    [489n, "normal", "flagship"], [490n, "economical_70_90", "distilled"],
    [630n, "deterministic_90_100", undefined], [700n, "zero_cost_floor_100", undefined],
  ])("authorizes the configured catalog at spend %s", (periodSpendMicros, tier, modelId) => {
    const result = ai.resolveOpeningMarginRoute({ ...routing, guardrail: { ...guardrail, periodSpendMicros } });
    expect(result.authorization.effectiveTier).toBe(tier);
    expect(result.model?.id).toBe(modelId);
  });

  it("switches before a projected daily burst and keeps exam grading on the flagship lane", () => {
    expect(ai.resolveOpeningMarginRoute({ ...routing, guardrail: { ...guardrail, dailySpendMicros: 45n } }))
      .toMatchObject({ model: { id: "distilled" }, authorization: { upgradedByDailyBurstProjection: true } });
    expect(ai.resolveOpeningMarginRoute({
      ...routing, task: "practice.grade-text", localResolution: "irreducible_ambiguous", guardrail: { ...guardrail, periodSpendMicros: 490n },
    }))
      .toMatchObject({ model: { id: "flagship" }, authorization: { effectiveTier: "economical_70_90" } });
  });

  it("allows paid irreducible work at tier two after an explicit local-first outcome", () => {
    expect(ai.resolveOpeningMarginRoute({ ...routing, localResolution: "irreducible_ambiguous", guardrail: { ...guardrail, periodSpendMicros: 630n } }))
      .toMatchObject({ model: { id: "flagship" }, authorization: { target: "platform_irreducible_only" } });
  });

  it.each(["local_verify", "flashcard_review", "local_socratic_rule", "material_reading"] as const)("keeps %s active for an exhausted account", localAction => {
    const result = ai.resolveOpeningMarginRoute({ localAction, guardrail: { ...guardrail, periodSpendMicros: 700n } });
    expect(result).toMatchObject({ model: null, authorization: { target: "local_zero_cost", denialReason: null, platformBudgetDebitMicros: 0n } });
  });

  it("keeps BYOK active at exhaustion and refuses a configured platform fallback", () => {
    const byok = { ...routing, credentialMode: "byok" as const, guardrail: { ...guardrail, periodSpendMicros: 700n },
      settings: { ...settings, defaultModelId: "user-key" } };
    expect(ai.resolveOpeningMarginRoute(byok)).toMatchObject({
      model: { id: "user-key" },
      guardrail: { allowPlatformCredentialFallbackForByok: false },
      authorization: { allowByokModelCall: true, allowPaidModelCall: false, platformBudgetDebitMicros: 0n },
    });
    expect(ai.resolveOpeningMarginRoute({ ...byok, attempt: "fallback" }).model).toBeNull();
  });
});
