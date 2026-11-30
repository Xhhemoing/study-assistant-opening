import { z } from "zod";
import { uuidSchema, isoDateTimeSchema } from "./foundation";

const workSourceSchema = z.object({
  id: uuidSchema,
  version: z.number().int().nonnegative(),
  physicalPage: z.number().int().positive(),
}).strict();

export const handwritingTokenKindSchema = z.enum([
  "operator",
  "comparator",
  "exponent",
  "subscript",
  "digit",
  "number",
  "variable",
  "matrix_entry",
  "pointer_arrow",
  "pointer_index",
  "punctuation",
  "whitespace",
  "decoration",
  "auto",
]);

export const normalizedBboxSchema = z.tuple([
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
  z.number().finite().min(0).max(1),
]).refine(([x0, y0, x1, y1]) => x0 < x1 && y0 < y1, "Normalized bounding box must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1");

export const handwritingTokenSpanSchema = z.object({
  startOffset: z.number().int().nonnegative(),
  endOffset: z.number().int().nonnegative(),
}).strict().refine(value => value.endOffset >= value.startOffset, "Token span endOffset must be >= startOffset");

export const answerInterpretationConfirmationSourceSchema = z.enum([
  "learner_confirmed_as_is",
  "learner_inline_token_edit",
  "learner_full_text_correction",
]);

export const answerInterpretationTokenConfirmationSchema = z.object({
  stepId: z.string().trim().min(1).max(120),
  tokenId: z.string().trim().min(1).max(120),
  confirmedText: z.string().trim().min(1).max(200),
  bbox: normalizedBboxSchema.optional(),
}).strict();

export const answerInterpretationLowConfidenceTokenSchema = z.object({
  stepId: z.string().trim().min(1).max(120),
  stepIndex: z.number().int().min(1).max(100),
  tokenId: z.string().trim().min(1).max(120),
  rawText: z.string().trim().min(1).max(200),
  kind: handwritingTokenKindSchema,
  confidence: z.number().finite().min(0).max(1),
  critical: z.boolean(),
  span: handwritingTokenSpanSchema.optional(),
  bbox: normalizedBboxSchema.optional(),
  candidates: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
  reason: z.string().trim().min(1).max(500).optional(),
  confirmedText: z.string().trim().min(1).max(200).optional(),
}).strict();

export const proofStepFeedbackSchema = z.object({
  stepIndex: z.number().int().min(1).max(100),
  claim: z.string().trim().min(1).max(2000),
  required: z.boolean(),
  verdict: z.enum(["correct", "incorrect", "unverified"]),
  feedback: z.string().trim().min(1).max(2000),
  repairPrompt: z.string().trim().min(1).max(1000),
}).strict();

export const proofFeedbackSchema = z.object({
  coverage: z.enum(["complete", "partial", "unreadable"]),
  steps: z.array(proofStepFeedbackSchema).min(1).max(50),
}).strict().refine(
  value => new Set(value.steps.map(step => step.stepIndex)).size === value.steps.length,
  "Step numbers must be unique",
);

export const answerInterpretationMetadataSchema = z.object({
  kind: z.literal("photo_transcription"),
  version: z.number().int().positive(),
  workSource: workSourceSchema,
  originalTranscriptionObservationId: uuidSchema,
  originalTranscription: z.string().max(20000),
  correctedTranscription: z.string().trim().min(1).max(20000),
  previousInterpretationObservationId: uuidSchema.nullable(),
  correctionReason: z.string().trim().min(1).max(2000),
  confirmationSource: answerInterpretationConfirmationSourceSchema.optional(),
  tokenConfirmations: z.array(answerInterpretationTokenConfirmationSchema).max(100).optional(),
}).strict();

export const answerInterpretationCorrectionSchema = z.object({
  expectedHead: uuidSchema,
  correctedTranscription: z.string().trim().min(1).max(20000),
  reason: z.string().trim().min(1).max(2000),
  clientKey: z.string().min(8).max(160),
  confirmationSource: answerInterpretationConfirmationSourceSchema.optional(),
  tokenConfirmations: z.array(answerInterpretationTokenConfirmationSchema).max(100).optional(),
}).strict().refine(
  value => !value.tokenConfirmations || new Set(value.tokenConfirmations.map(item => `${item.stepId}\u0000${item.tokenId}`)).size === value.tokenConfirmations.length,
  "Duplicate token confirmations are not allowed",
);

export const answerInterpretationSnapshotSchema = z.object({
  rootObservationId: uuidSchema,
  headObservationId: uuidSchema,
  originalAnswer: z.string(),
  workSource: workSourceSchema.nullable(),
  originalTranscriptionObservationId: uuidSchema.nullable(),
  originalTranscription: z.string().nullable(),
  currentInterpretation: answerInterpretationMetadataSchema.nullable(),
  versions: z.array(z.object({
    observationId: uuidSchema,
    metadata: answerInterpretationMetadataSchema,
    recordedAt: isoDateTimeSchema,
  }).strict()),
  canCorrect: z.boolean(),
  reason: z.string().nullable(),
  lowConfidenceTokens: z.array(answerInterpretationLowConfidenceTokenSchema).max(100).optional(),
  requiresTokenConfirmation: z.boolean().optional(),
  confirmationSource: answerInterpretationConfirmationSourceSchema.nullable().optional(),
}).strict();

export type HandwritingTokenKindContract = z.infer<typeof handwritingTokenKindSchema>;
export type NormalizedBboxContract = z.infer<typeof normalizedBboxSchema>;
export type AnswerInterpretationConfirmationSource = z.infer<typeof answerInterpretationConfirmationSourceSchema>;
export type AnswerInterpretationTokenConfirmation = z.infer<typeof answerInterpretationTokenConfirmationSchema>;
export type AnswerInterpretationLowConfidenceToken = z.infer<typeof answerInterpretationLowConfidenceTokenSchema>;
export type ProofFeedback = z.infer<typeof proofFeedbackSchema>;
export type AnswerInterpretationMetadata = z.infer<typeof answerInterpretationMetadataSchema>;
export type AnswerInterpretationCorrection = z.infer<typeof answerInterpretationCorrectionSchema>;
export type AnswerInterpretationSnapshot = z.infer<typeof answerInterpretationSnapshotSchema>;

export type TokenizedHandwritingStep = {
  stepId: string;
  stepIndex: number;
  bbox: [number, number, number, number];
  rawExpression: string;
  tokens: {
    tokenId: string;
    rawText: string;
    kind: HandwritingTokenKindContract;
    critical: boolean;
    span: { startOffset: number; endOffset: number };
    bbox: [number, number, number, number];
  }[];
};

const MAX_STEPS = 50;
const MAX_TOKENS_PER_STEP = 32;
const TOKEN_SCAN_RE =
  /\\[A-Za-z]+|->|<-|=>|<=|>=|!=|==|[→←≤≥≠±+\-−*/=<>^_²³¹⁰⁴⁵⁶⁷⁸⁹⁺⁻?？□]|[0-9]+(?:\.[0-9]+)?|[A-Za-zα-ωΑ-Ω]+|[\u4e00-\u9fff]+/gu;

function classifyTokenKind(rawText: string): { kind: HandwritingTokenKindContract; critical: boolean } {
  if (/^(?:->|<-|=>|→|←)$/u.test(rawText)) return { kind: "pointer_arrow", critical: true };
  if (/^(?:<=|>=|!=|==|[=<>≤≥≠])$/u.test(rawText)) return { kind: "comparator", critical: true };
  if (/^[²³¹⁰⁴⁵⁶⁷⁸⁹⁺⁻^]$/u.test(rawText)) return { kind: "exponent", critical: true };
  if (rawText === "_") return { kind: "subscript", critical: true };
  if (/^[+\-−*/±]$/u.test(rawText)) return { kind: "operator", critical: true };
  if (/^[0-9]$/u.test(rawText)) return { kind: "digit", critical: true };
  if (/^[0-9]+(?:\.[0-9]+)?$/u.test(rawText)) return { kind: "number", critical: true };
  if (/^(?:\\[A-Za-z]+|[A-Za-zα-ωΑ-Ω]+)$/u.test(rawText)) return { kind: "variable", critical: true };
  return { kind: "auto", critical: true };
}

function defaultCandidatesForGlyph(rawText: string, uncertaintyHint?: string): string[] {
  const candidates = new Set<string>([rawText]);
  if (uncertaintyHint) {
    for (const pair of uncertaintyHint.matchAll(/([0-9A-Za-z+\-−=<>≤≥≠²³λ])\s*[/／与或]\s*([0-9A-Za-z+\-−=<>≤≥≠²³λ])/gu)) {
      if (pair[1] === rawText || pair[2] === rawText) {
        candidates.add(pair[1]!);
        candidates.add(pair[2]!);
      }
    }
  }
  if (rawText === "-" || rawText === "−") candidates.add("+");
  else if (rawText === "+") candidates.add("-");
  else if (rawText === "0" || rawText === "O") { candidates.add("0"); candidates.add("O"); }
  else if (rawText === "1" || rawText === "l") { candidates.add("1"); candidates.add("l"); }
  else if (rawText === "2" || rawText === "z") { candidates.add("2"); candidates.add("z"); }
  else if (rawText === "²") { candidates.add("³"); candidates.add("1"); }
  else if (rawText === "=") { candidates.add("≠"); candidates.add("≤"); }
  return [...candidates].slice(0, 6);
}

/** Tokenize a transcription string into deterministic step/token coordinates and exact UTF-16 spans. */
export function tokenizeHandwritingTranscriptionSteps(transcription: string | null | undefined): TokenizedHandwritingStep[] {
  if (!transcription || !transcription.trim()) return [];
  const rawLines: { text: string; startOffset: number }[] = [];
  let cursor = 0;
  while (cursor <= transcription.length && rawLines.length < MAX_STEPS) {
    const nextNewline = transcription.indexOf("\n", cursor);
    const lineEnd = nextNewline === -1 ? transcription.length : nextNewline;
    const rawSlice = transcription.slice(cursor, lineEnd);
    const cleanSlice = rawSlice.endsWith("\r") ? rawSlice.slice(0, -1) : rawSlice;
    if (cleanSlice.trim().length > 0) {
      rawLines.push({ text: cleanSlice, startOffset: cursor });
    }
    if (nextNewline === -1) break;
    cursor = nextNewline + 1;
  }
  if (rawLines.length === 0) return [];
  const stepCount = rawLines.length;
  return rawLines.map((line, index) => {
    const stepIndex = index + 1;
    const stepId = `step-${stepIndex}`;
    const y0 = Number((index / stepCount).toFixed(4));
    const y1 = Number(((index + 1) / stepCount).toFixed(4));
    const matches = [...line.text.matchAll(TOKEN_SCAN_RE)].slice(0, MAX_TOKENS_PER_STEP);
    const fallbackMatches = matches.length > 0
      ? matches
      : [{ 0: line.text.trim().slice(0, 64), index: line.text.indexOf(line.text.trim()[0]!) } as RegExpExecArray];
    const tokenCount = fallbackMatches.length;
    const tokens = fallbackMatches.map((match, tokenIdx) => {
      const rawText = match[0]!;
      const startOffset = line.startOffset + (match.index ?? 0);
      const endOffset = startOffset + rawText.length;
      const x0 = Number((tokenIdx / tokenCount).toFixed(4));
      const x1 = Number(((tokenIdx + 1) / tokenCount).toFixed(4));
      const { kind, critical } = classifyTokenKind(rawText);
      return {
        tokenId: `tok-${tokenIdx + 1}`,
        rawText,
        kind,
        critical,
        span: { startOffset, endOffset },
        bbox: [x0, y0, x1, y1] as [number, number, number, number],
      };
    });
    return {
      stepId,
      stepIndex,
      bbox: [0, y0, 1, y1] as [number, number, number, number],
      rawExpression: line.text.trim(),
      tokens,
    };
  });
}

function matchUncertaintyForToken(
  token: TokenizedHandwritingStep["tokens"][number],
  lineText: string,
  uncertainties: readonly string[],
): string | null {
  if (/^[?？□]$/u.test(token.rawText) || /看不清|模糊|字形不清/u.test(lineText)) {
    return uncertainties[0] ?? "原图此处字形模糊，请对照原图确认";
  }
  for (const item of uncertainties) {
    if (token.rawText.length >= 1 && /^[0-9A-Za-z+\-−=<>≤≥≠²³λ\\]+$/u.test(token.rawText) && item.includes(token.rawText)) {
      return item;
    }
    if (token.kind === "operator" && /符号|正负|负号|加减/u.test(item)) return item;
    if (token.kind === "exponent" && /平方|指数|上下标|次方|幂/u.test(item)) return item;
    if ((token.kind === "comparator" || token.kind === "pointer_arrow") && /不等|等号|方向|箭头/u.test(item)) return item;
    if ((token.kind === "digit" || token.kind === "number") && /数字|编号|0\/O|1\/l|2\/z/iu.test(item)) return item;
  }
  return null;
}

/** Derive low-confidence tokens requiring learner confirmation before high-confidence grading deductions. */
export function extractAnswerInterpretationLowConfidenceTokens(input: {
  transcription: string | null | undefined;
  uncertainties?: readonly string[];
  overallConfidence?: number | null;
  unverifiedSteps?: readonly { stepIndex: number; claim: string; feedback?: string }[];
  activeInterpretation?: Pick<AnswerInterpretationMetadata, "correctedTranscription" | "confirmationSource" | "tokenConfirmations"> | null;
}): AnswerInterpretationLowConfidenceToken[] {
  const steps = tokenizeHandwritingTranscriptionSteps(input.transcription);
  if (steps.length === 0) return [];

  const uncertainties = (input.uncertainties ?? []).map(item => item.trim()).filter(Boolean);
  const unverifiedByStep = new Map<number, string>();
  for (const step of input.unverifiedSteps ?? []) {
    unverifiedByStep.set(step.stepIndex, step.feedback?.trim() || "该步骤字迹尚需对照原图确认");
  }
  const confirmedMap = new Map<string, string>();
  for (const item of input.activeInterpretation?.tokenConfirmations ?? []) {
    confirmedMap.set(`${item.stepId}\u0000${item.tokenId}`, item.confirmedText.trim());
  }
  const confirmedAsIsAll =
    input.activeInterpretation?.confirmationSource === "learner_confirmed_as_is" && confirmedMap.size === 0;

  const flagged: AnswerInterpretationLowConfidenceToken[] = [];
  for (const step of steps) {
    const stepUnverifiedReason = unverifiedByStep.get(step.stepIndex);
    let stepUnverifiedPicked = 0;
    for (const token of step.tokens) {
      const uncertaintyReason = matchUncertaintyForToken(token, step.rawExpression, uncertainties);
      const isStepUnverifiedTarget =
        !uncertaintyReason && stepUnverifiedReason !== undefined && token.critical && stepUnverifiedPicked < 3;
      if (!uncertaintyReason && !isStepUnverifiedTarget) continue;
      if (isStepUnverifiedTarget) stepUnverifiedPicked += 1;
      const reason = (uncertaintyReason ?? stepUnverifiedReason)?.slice(0, 500);
      const confidence = /^[?？□]$/u.test(token.rawText)
        ? 0.45
        : uncertaintyReason
          ? 0.55
          : 0.6;
      const key = `${step.stepId}\u0000${token.tokenId}`;
      const confirmedText = confirmedMap.get(key) ?? (confirmedAsIsAll ? token.rawText : undefined);
      flagged.push({
        stepId: step.stepId,
        stepIndex: step.stepIndex,
        tokenId: token.tokenId,
        rawText: token.rawText,
        kind: token.kind,
        confidence,
        critical: token.critical,
        span: token.span,
        bbox: token.bbox,
        candidates: defaultCandidatesForGlyph(token.rawText, reason),
        ...(reason ? { reason } : {}),
        ...(confirmedText ? { confirmedText } : {}),
      });
    }
  }

  const lowOverall =
    typeof input.overallConfidence === "number" && Number.isFinite(input.overallConfidence) && input.overallConfidence < 0.85;
  if (flagged.length === 0 && (uncertainties.length > 0 || lowOverall)) {
    const fallbackReason = (uncertainties[0] ?? "识别把握度较低，请对照原图确认关键符号").slice(0, 500);
    const fallbackConfidence = lowOverall
      ? Math.max(0.1, Math.min(0.84, Number(input.overallConfidence!.toFixed(2))))
      : 0.6;
    for (const step of steps) {
      for (const token of step.tokens) {
        if (!token.critical || flagged.length >= 3) break;
        const key = `${step.stepId}\u0000${token.tokenId}`;
        const confirmedText = confirmedMap.get(key) ?? (confirmedAsIsAll ? token.rawText : undefined);
        flagged.push({
          stepId: step.stepId,
          stepIndex: step.stepIndex,
          tokenId: token.tokenId,
          rawText: token.rawText,
          kind: token.kind,
          confidence: fallbackConfidence,
          critical: true,
          span: token.span,
          bbox: token.bbox,
          candidates: defaultCandidatesForGlyph(token.rawText, fallbackReason),
          reason: fallbackReason,
          ...(confirmedText ? { confirmedText } : {}),
        });
      }
      if (flagged.length >= 3) break;
    }
  }

  return flagged.slice(0, 100);
}

export function hasUnconfirmedCriticalLowConfidenceTokens(
  tokens: readonly AnswerInterpretationLowConfidenceToken[],
  activeInterpretation?: Pick<AnswerInterpretationMetadata, "confirmationSource" | "tokenConfirmations"> | null,
): boolean {
  if (!tokens.some(token => token.critical)) return false;
  if (activeInterpretation) {
    const source = activeInterpretation.confirmationSource ?? "learner_full_text_correction";
    if ((source === "learner_full_text_correction" || source === "learner_confirmed_as_is")
      && !activeInterpretation.tokenConfirmations?.length) {
      return false;
    }
  }
  return tokens.some(token => token.critical && !token.confirmedText?.trim());
}

/** Apply inline per-token confirmations onto the base transcription using exact right-to-left UTF-16 spans. */
export function applyInlineTokenConfirmationsToText(
  baseTranscription: string,
  tokens: readonly AnswerInterpretationLowConfidenceToken[],
  confirmations: readonly Pick<AnswerInterpretationTokenConfirmation, "stepId" | "tokenId" | "confirmedText">[],
): string {
  if (!baseTranscription || confirmations.length === 0) return baseTranscription;
  const byKey = new Map<string, string>();
  for (const item of confirmations) {
    const trimmed = item.confirmedText.trim();
    if (trimmed) byKey.set(`${item.stepId}\u0000${item.tokenId}`, trimmed);
  }
  const replacements = tokens
    .filter(token => token.span && byKey.has(`${token.stepId}\u0000${token.tokenId}`)
      && baseTranscription.slice(token.span.startOffset, token.span.endOffset) === token.rawText)
    .map(token => ({
      startOffset: token.span!.startOffset,
      endOffset: token.span!.endOffset,
      replacement: byKey.get(`${token.stepId}\u0000${token.tokenId}`)!,
    }))
    .sort((a, b) => b.startOffset - a.startOffset);

  let output = baseTranscription;
  let lastStart = Number.POSITIVE_INFINITY;
  for (const { startOffset, endOffset, replacement } of replacements) {
    if (endOffset > lastStart) continue;
    output = `${output.slice(0, startOffset)}${replacement}${output.slice(endOffset)}`;
    lastStart = startOffset;
  }
  return output;
}
