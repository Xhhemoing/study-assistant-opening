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

/** Read-only presentation of an existing AI grading *record*. It never regrades or credits the learner. */
export type ProofFocus =
  | { kind: "need_work"; description: string }
  | { kind: "first_reported" | "check_reported"; stepIndex: number; description: string; recordedClaim: string };
export function projectProofFocus(proof: ProofFeedback | undefined): ProofFocus {
  const unknown = { kind: "need_work" as const, description: "还看不出哪一步出了问题。请补一行：你从哪一式推到了哪一式？" };
  if (!proof || proof.coverage === "unreadable") return unknown;
  const steps = [...proof.steps].sort((a, b) => a.stepIndex - b.stepIndex);
  const i = steps.findIndex(s => s.required && s.verdict === "incorrect");
  if (i < 0) return unknown;
  const s = steps[i]!;
  const contiguous = s.stepIndex === i + 1 && steps.slice(0,i).every((r,k) => r.stepIndex === k + 1 && r.verdict === "correct");
  const first = proof.coverage === "complete" && contiguous;
  return { kind: first ? "first_reported" : "check_reported", stepIndex: s.stepIndex,
    recordedClaim: Array.from(s.claim.trim()).slice(0,100).join("") + (Array.from(s.claim.trim()).length > 100 ? "…" : ""),
    description: first ? "本次批改最先标出第 " + s.stepIndex + " 步。" : "先核对第 " + s.stepIndex + " 步；现有记录不能确定它是第一处错误。" };
}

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

type NonEmptyTranscriptionLine = {
  text: string;
  startOffset: number;
  endOffset: number;
};

function splitNonEmptyTranscriptionLines(transcription: string | null | undefined): NonEmptyTranscriptionLine[] {
  if (!transcription || !transcription.trim()) return [];
  const rawLines: NonEmptyTranscriptionLine[] = [];
  let cursor = 0;
  while (cursor <= transcription.length && rawLines.length < MAX_STEPS) {
    const nextNewline = transcription.indexOf("\n", cursor);
    const lineEnd = nextNewline === -1 ? transcription.length : nextNewline;
    const rawSlice = transcription.slice(cursor, lineEnd);
    const cleanSlice = rawSlice.endsWith("\r") ? rawSlice.slice(0, -1) : rawSlice;
    if (cleanSlice.trim().length > 0) {
      rawLines.push({
        text: cleanSlice,
        startOffset: cursor,
        endOffset: cursor + cleanSlice.length,
      });
    }
    if (nextNewline === -1) break;
    cursor = nextNewline + 1;
  }
  return rawLines;
}

/** Tokenize a transcription string into deterministic step/token coordinates and exact UTF-16 spans. */
export function tokenizeHandwritingTranscriptionSteps(transcription: string | null | undefined): TokenizedHandwritingStep[] {
  const rawLines = splitNonEmptyTranscriptionLines(transcription);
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
    const strippedHint = item
      .replace(/第\s*[0-9]+\s*[步题行处项]/gu, "")
      .replace(/等号(?:[左右两]侧|两边|[前后面])/gu, "");
    if (token.rawText.length >= 1 && /^[0-9A-Za-z+\-−=<>≤≥≠²³λ\\]+$/u.test(token.rawText) && strippedHint.includes(token.rawText)) {
      return item;
    }
    if (token.kind === "operator" && /符号|正负|负号|加减/u.test(strippedHint)) return item;
    if (token.kind === "exponent" && /平方|指数|上下标|次方|幂/u.test(strippedHint)) return item;
    if ((token.kind === "comparator" || token.kind === "pointer_arrow") && /不等|等号|方向|箭头/u.test(strippedHint)) return item;
    if ((token.kind === "digit" || token.kind === "number") && /数字|编号|0\/O|1\/l|2\/z/iu.test(strippedHint)) return item;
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

function commonSuffixLength(left: string, right: string): number {
  let count = 0;
  const max = Math.min(left.length, right.length);
  while (count < max && left[left.length - 1 - count] === right[right.length - 1 - count]) {
    count += 1;
  }
  return count;
}

function commonPrefixLength(left: string, right: string): number {
  let count = 0;
  const max = Math.min(left.length, right.length);
  while (count < max && left[count] === right[count]) {
    count += 1;
  }
  return count;
}

function trimmedCommonSuffixLength(left: string, right: string): number {
  const len = commonSuffixLength(left, right);
  return len > 0 ? right.slice(right.length - len).trim().length : 0;
}

function trimmedCommonPrefixLength(left: string, right: string): number {
  const len = commonPrefixLength(left, right);
  return len > 0 ? right.slice(0, len).trim().length : 0;
}

type ReferenceTokenContext = {
  key: string;
  stepIndex: number;
  colOffset: number;
  prefix: string;
  suffix: string;
  rawText: string;
  confirmedText?: string;
  bbox?: [number, number, number, number];
  span?: { startOffset: number; endOffset: number };
};

function extractReferenceTokenContext(
  referenceText: string,
  key: string,
  tokenMap: ReadonlyMap<string, AnswerInterpretationLowConfidenceToken>,
  refSteps: readonly TokenizedHandwritingStep[],
  refLines: readonly NonEmptyTranscriptionLine[],
): ReferenceTokenContext | null {
  const lowToken = tokenMap.get(key);
  if (lowToken?.span) {
    const slice = referenceText.slice(lowToken.span.startOffset, lowToken.span.endOffset);
    if (slice === lowToken.rawText || (lowToken.confirmedText && slice === lowToken.confirmedText)) {
      const lineIdx = refLines.findIndex(
        line => lowToken.span!.startOffset >= line.startOffset && lowToken.span!.endOffset <= line.endOffset,
      );
      if (lineIdx >= 0) {
        const line = refLines[lineIdx]!;
        const relStart = lowToken.span.startOffset - line.startOffset;
        const relEnd = lowToken.span.endOffset - line.startOffset;
        return {
          key,
          stepIndex: lineIdx,
          colOffset: relStart,
          prefix: line.text.slice(0, relStart),
          suffix: line.text.slice(relEnd),
          rawText: lowToken.rawText,
          confirmedText: lowToken.confirmedText,
          bbox: lowToken.bbox,
          span: lowToken.span,
        };
      }
    }
  }
  for (let idx = 0; idx < refSteps.length; idx += 1) {
    const step = refSteps[idx]!;
    for (const stepToken of step.tokens) {
      if (`${step.stepId}\u0000${stepToken.tokenId}` !== key) continue;
      const line = refLines[idx];
      if (!line) return null;
      const relStart = Math.max(0, stepToken.span.startOffset - line.startOffset);
      const relEnd = Math.max(relStart, stepToken.span.endOffset - line.startOffset);
      return {
        key,
        stepIndex: idx,
        colOffset: relStart,
        prefix: line.text.slice(0, relStart),
        suffix: line.text.slice(relEnd),
        rawText: lowToken?.rawText ?? stepToken.rawText,
        confirmedText: lowToken?.confirmedText,
        bbox: lowToken?.bbox ?? stepToken.bbox,
        span: stepToken.span,
      };
    }
  }
  return null;
}

function isTokenBoundaryAlignedSpan(
  stepTokens: readonly TokenizedHandwritingStep["tokens"][number][],
  absStart: number,
  absEnd: number,
): boolean {
  const overlapping = stepTokens.filter(tok => tok.span.startOffset < absEnd && tok.span.endOffset > absStart);
  if (overlapping.length === 0) return false;
  return overlapping.every(tok => tok.span.startOffset >= absStart && tok.span.endOffset <= absEnd);
}

function locateContextualGlyphSpan(
  currentLines: readonly NonEmptyTranscriptionLine[],
  currentSteps: readonly TokenizedHandwritingStep[],
  refLines: readonly NonEmptyTranscriptionLine[],
  refSteps: readonly TokenizedHandwritingStep[],
  refCtx: ReferenceTokenContext,
  candidateGlyphs: readonly string[],
  usedRanges: readonly { startOffset: number; endOffset: number }[],
): { startOffset: number; endOffset: number; glyph: string } | null {
  const glyphs = [...new Set(candidateGlyphs.map(item => item.trim()).filter(Boolean))];
  if (glyphs.length === 0 || currentLines.length === 0) return null;

  // If the exact surrounding line context (prefix + suffix) still exists intact on the target line,
  // and the slot between them was manually replaced with a non-candidate symbol, never jump elsewhere.
  if (currentLines.length === refLines.length && refCtx.stepIndex < currentLines.length) {
    const sameLine = currentLines[refCtx.stepIndex]!;
    if (
      sameLine.text.startsWith(refCtx.prefix) &&
      sameLine.text.endsWith(refCtx.suffix) &&
      sameLine.text.length >= refCtx.prefix.length + refCtx.suffix.length
    ) {
      const slotText = sameLine.text
        .slice(refCtx.prefix.length, sameLine.text.length - refCtx.suffix.length)
        .trim();
      if (slotText.length > 0 && !glyphs.includes(slotText)) {
        return null;
      }
    }
  }

  const hasPrefixRef = refCtx.prefix.trim().length > 0;
  const hasSuffixRef = refCtx.suffix.trim().length > 0;
  const refStep = refSteps[refCtx.stepIndex];
  const refLine = refLines[refCtx.stepIndex];
  const refSiblings = refStep && refLine
    ? refStep.tokens
        .filter(tok => `${refStep.stepId}\u0000${tok.tokenId}` !== refCtx.key)
        .map(tok => {
          const relStart = Math.max(0, tok.span.startOffset - refLine.startOffset);
          const relEnd = Math.max(relStart, tok.span.endOffset - refLine.startOffset);
          return {
            rawText: tok.rawText,
            prefix: refLine.text.slice(0, relStart),
            suffix: refLine.text.slice(relEnd),
          };
        })
    : [];

  const matchesBySpan = new Map<string, { startOffset: number; endOffset: number; glyph: string; score: number }>();

  for (let lineIdx = 0; lineIdx < currentLines.length; lineIdx += 1) {
    const line = currentLines[lineIdx]!;
    const stepTokens = currentSteps[lineIdx]?.tokens ?? [];
    for (let glyphPriority = 0; glyphPriority < glyphs.length; glyphPriority += 1) {
      const glyph = glyphs[glyphPriority]!;
      let searchFrom = 0;
      while (searchFrom <= line.text.length - glyph.length) {
        const occIdx = line.text.indexOf(glyph, searchFrom);
        if (occIdx === -1) break;
        searchFrom = occIdx + 1;

        const absStart = line.startOffset + occIdx;
        const absEnd = absStart + glyph.length;
        if (usedRanges.some(range => absStart < range.endOffset && absEnd > range.startOffset)) {
          continue;
        }
        if (!isTokenBoundaryAlignedSpan(stepTokens, absStart, absEnd)) {
          continue;
        }

        const before = line.text.slice(0, occIdx);
        const after = line.text.slice(occIdx + glyph.length);
        const meaningfulPrefix = trimmedCommonSuffixLength(before, refCtx.prefix);
        const meaningfulSuffix = trimmedCommonPrefixLength(after, refCtx.suffix);

        if (hasPrefixRef && hasSuffixRef) {
          if (meaningfulPrefix === 0 || meaningfulSuffix === 0) continue;
        } else if (hasPrefixRef) {
          if (meaningfulPrefix === 0) continue;
        } else if (hasSuffixRef) {
          if (meaningfulSuffix === 0) continue;
        } else if (
          currentLines.length !== refLines.length ||
          lineIdx !== refCtx.stepIndex ||
          before.trim().length > 0 ||
          after.trim().length > 0
        ) {
          continue;
        }

        const myContextChars = meaningfulPrefix + meaningfulSuffix;
        const claimedOrTiedBySibling = refSiblings.some(sib => {
          if (sib.rawText !== glyph && sib.rawText !== refCtx.rawText) return false;
          const sibPrefix = trimmedCommonSuffixLength(before, sib.prefix);
          const sibSuffix = trimmedCommonPrefixLength(after, sib.suffix);
          if (sib.prefix.trim().length > 0 && sibPrefix === 0) return false;
          if (sib.suffix.trim().length > 0 && sibSuffix === 0) return false;
          return sibPrefix + sibSuffix >= myContextChars;
        });
        if (claimedOrTiedBySibling) {
          continue;
        }

        const sameLineBonus =
          currentLines.length === refLines.length && lineIdx === refCtx.stepIndex
            ? 8
            : Math.max(0, 3 - Math.abs(lineIdx - refCtx.stepIndex));
        const priorityBonus = (glyphs.length - glyphPriority) * 2;
        const score = meaningfulPrefix * 4 + meaningfulSuffix * 4 + sameLineBonus + priorityBonus;
        const spanKey = `${absStart}:${absEnd}`;
        const existing = matchesBySpan.get(spanKey);
        if (!existing || score > existing.score) {
          matchesBySpan.set(spanKey, { startOffset: absStart, endOffset: absEnd, glyph, score });
        }
      }
    }
  }

  const ranked = [...matchesBySpan.values()].sort((a, b) => b.score - a.score);
  if (ranked.length === 0) return null;
  if (ranked.length > 1 && Math.abs(ranked[0]!.score - ranked[1]!.score) < 1e-6) {
    return null;
  }
  return { startOffset: ranked[0]!.startOffset, endOffset: ranked[0]!.endOffset, glyph: ranked[0]!.glyph };
}

export type ResolvedInlineTokenConfirmationsResult = {
  ok: boolean;
  updatedText: string;
  resolvedConfirmations: AnswerInterpretationTokenConfirmation[];
  unmatchedKeys: string[];
};

/**
 * Apply inline per-token confirmations onto `currentText` (which may already contain
 * saved full-text corrections or unsaved editor changes relative to `referenceText`),
 * returning the updated text and re-anchored server-compatible token confirmations.
 */
export function resolveInlineTokenConfirmationsAgainstText(input: {
  currentText: string;
  referenceText?: string | null;
  tokens: readonly AnswerInterpretationLowConfidenceToken[];
  confirmations: readonly Pick<AnswerInterpretationTokenConfirmation, "stepId" | "tokenId" | "confirmedText" | "bbox">[];
  previousConfirmations?: Record<string, string>;
}): ResolvedInlineTokenConfirmationsResult {
  const { currentText, tokens, confirmations, previousConfirmations } = input;
  const referenceText = input.referenceText ?? currentText;
  if (!currentText || confirmations.length === 0) {
    return {
      ok: Boolean(currentText) || confirmations.length === 0,
      updatedText: currentText,
      resolvedConfirmations: [],
      unmatchedKeys: currentText ? [] : confirmations.map(item => `${item.stepId}\u0000${item.tokenId}`),
    };
  }

  const tokenMap = new Map<string, AnswerInterpretationLowConfidenceToken>();
  for (const token of tokens) {
    tokenMap.set(`${token.stepId}\u0000${token.tokenId}`, token);
  }
  const refLines = splitNonEmptyTranscriptionLines(referenceText);
  const refSteps = tokenizeHandwritingTranscriptionSteps(referenceText);
  const currentLines = splitNonEmptyTranscriptionLines(currentText);
  const currentSteps = tokenizeHandwritingTranscriptionSteps(currentText);

  const planned: {
    orderIndex: number;
    key: string;
    stepId: string;
    tokenId: string;
    confirmedText: string;
    fallbackBbox?: [number, number, number, number];
    startOffset: number;
    endOffset: number;
  }[] = [];
  const unmatchedKeys: string[] = [];
  const usedRanges: { startOffset: number; endOffset: number }[] = [];

  for (let idx = 0; idx < confirmations.length; idx += 1) {
    const item = confirmations[idx]!;
    const confirmedText = item.confirmedText.trim();
    const key = `${item.stepId}\u0000${item.tokenId}`;
    if (!confirmedText) {
      unmatchedKeys.push(key);
      continue;
    }

    const refCtx = extractReferenceTokenContext(referenceText, key, tokenMap, refSteps, refLines);
    if (!refCtx) {
      unmatchedKeys.push(key);
      continue;
    }

    const prevApplied = previousConfirmations?.[key]?.trim();
    if (
      currentText === referenceText &&
      !prevApplied &&
      refCtx.span &&
      currentText.slice(refCtx.span.startOffset, refCtx.span.endOffset) === refCtx.rawText &&
      !usedRanges.some(range => refCtx.span!.startOffset < range.endOffset && refCtx.span!.endOffset > range.startOffset)
    ) {
      const span = { startOffset: refCtx.span.startOffset, endOffset: refCtx.span.endOffset };
      usedRanges.push(span);
      planned.push({
        orderIndex: idx,
        key,
        stepId: item.stepId,
        tokenId: item.tokenId,
        confirmedText,
        fallbackBbox: item.bbox ?? refCtx.bbox,
        ...span,
      });
      continue;
    }

    const candidateGlyphs = [
      ...(prevApplied ? [prevApplied] : []),
      ...(refCtx.confirmedText ? [refCtx.confirmedText] : []),
      refCtx.rawText,
    ];
    const located = locateContextualGlyphSpan(
      currentLines,
      currentSteps,
      refLines,
      refSteps,
      refCtx,
      candidateGlyphs,
      usedRanges,
    );
    if (!located) {
      unmatchedKeys.push(key);
      continue;
    }
    usedRanges.push({ startOffset: located.startOffset, endOffset: located.endOffset });
    planned.push({
      orderIndex: idx,
      key,
      stepId: item.stepId,
      tokenId: item.tokenId,
      confirmedText,
      fallbackBbox: item.bbox ?? refCtx.bbox,
      startOffset: located.startOffset,
      endOffset: located.endOffset,
    });
  }

  const asc = [...planned].sort((a, b) => a.startOffset - b.startOffset);
  let cursor = 0;
  let updatedText = "";
  const updatedSpans = new Map<number, { startOffset: number; endOffset: number }>();
  for (const edit of asc) {
    if (edit.startOffset < cursor) continue;
    updatedText += currentText.slice(cursor, edit.startOffset);
    const newStart = updatedText.length;
    updatedText += edit.confirmedText;
    const newEnd = updatedText.length;
    updatedSpans.set(edit.orderIndex, { startOffset: newStart, endOffset: newEnd });
    cursor = edit.endOffset;
  }
  updatedText += currentText.slice(cursor);

  const updatedSteps = tokenizeHandwritingTranscriptionSteps(updatedText);
  const resolvedConfirmations: AnswerInterpretationTokenConfirmation[] = planned
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map(edit => {
      const newSpan = updatedSpans.get(edit.orderIndex);
      if (newSpan) {
        for (const step of updatedSteps) {
          for (const stepToken of step.tokens) {
            if (stepToken.span.startOffset < newSpan.endOffset && stepToken.span.endOffset > newSpan.startOffset) {
              return {
                stepId: step.stepId,
                tokenId: stepToken.tokenId,
                confirmedText: edit.confirmedText,
                bbox: stepToken.bbox,
              };
            }
          }
        }
      }
      return {
        stepId: edit.stepId,
        tokenId: edit.tokenId,
        confirmedText: edit.confirmedText,
        ...(edit.fallbackBbox ? { bbox: edit.fallbackBbox } : {}),
      };
    });

  return {
    ok: unmatchedKeys.length === 0,
    updatedText,
    resolvedConfirmations,
    unmatchedKeys,
  };
}

/** Apply inline per-token confirmations onto the base transcription using contextual/exact UTF-16 spans. */
export function applyInlineTokenConfirmationsToText(
  baseTranscription: string,
  tokens: readonly AnswerInterpretationLowConfidenceToken[],
  confirmations: readonly Pick<AnswerInterpretationTokenConfirmation, "stepId" | "tokenId" | "confirmedText">[],
  options?: {
    referenceTranscription?: string | null;
    previousConfirmations?: Record<string, string>;
  },
): string {
  if (!baseTranscription || confirmations.length === 0) return baseTranscription;
  return resolveInlineTokenConfirmationsAgainstText({
    currentText: baseTranscription,
    referenceText: options?.referenceTranscription ?? baseTranscription,
    tokens,
    confirmations,
    previousConfirmations: options?.previousConfirmations,
  }).updatedText;
}

export type InlineTokenConfirmationValidationResult =
  | { ok: true; normalizedConfirmations: AnswerInterpretationTokenConfirmation[] | undefined }
  | { ok: false; message: string };

/**
 * Server-side consistency & anti-overwrite validator for inline token confirmations:
 * 1. Prevents stale/buggy clients from rebuilding from `originalTranscription` and wiping out a saved `activeCorrectedTranscription`.
 * 2. Verifies every requested token confirmation matches the baseline/submitted transcription and that `confirmedText` is actually present in `submittedCorrectedTranscription`.
 */
export function validateAndNormalizeInlineTokenConfirmations(input: {
  originalTranscription: string;
  activeCorrectedTranscription?: string | null;
  submittedCorrectedTranscription: string;
  lowConfidenceTokens: readonly AnswerInterpretationLowConfidenceToken[];
  requestedConfirmations: readonly AnswerInterpretationTokenConfirmation[] | undefined;
  confirmationSource?: AnswerInterpretationConfirmationSource;
}): InlineTokenConfirmationValidationResult {
  const originalTrimmed = input.originalTranscription.trim();
  const activeTrimmed = input.activeCorrectedTranscription?.trim() ?? null;
  const baselineText = activeTrimmed ?? originalTrimmed;
  const submittedTrimmed = input.submittedCorrectedTranscription.trim();
  const requested = input.requestedConfirmations;
  const isInlineFlow =
    Boolean(requested?.length) ||
    input.confirmationSource === "learner_inline_token_edit" ||
    input.confirmationSource === "learner_confirmed_as_is";

  if (activeTrimmed && activeTrimmed !== originalTrimmed && isInlineFlow) {
    const origLowTokens = extractAnswerInterpretationLowConfidenceTokens({ transcription: originalTrimmed });
    const rebuiltFromOriginal = requested?.length
      ? applyInlineTokenConfirmationsToText(originalTrimmed, origLowTokens, requested).trim()
      : originalTrimmed;
    const rebuiltFromBaseline = requested?.length
      ? applyInlineTokenConfirmationsToText(baselineText, input.lowConfidenceTokens, requested).trim()
      : baselineText;
    if (submittedTrimmed === rebuiltFromOriginal && submittedTrimmed !== rebuiltFromBaseline) {
      return {
        ok: false,
        message: "行内符号确认必须基于当前已保存的最新校正文本，不能回退覆盖此前的整段校正。",
      };
    }

    const origLines = splitNonEmptyTranscriptionLines(originalTrimmed).map(line => line.text.trim());
    const baselineLines = splitNonEmptyTranscriptionLines(baselineText).map(line => line.text.trim());
    const submittedLines = splitNonEmptyTranscriptionLines(submittedTrimmed).map(line => line.text.trim());
    const priorEditedLines = baselineLines.filter(line => !origLines.includes(line));
    const revertedOrigLines = origLines.filter(line => !baselineLines.includes(line) && submittedLines.includes(line));
    if (
      priorEditedLines.length > 0 &&
      revertedOrigLines.length > 0 &&
      priorEditedLines.every(line => !submittedLines.includes(line))
    ) {
      return {
        ok: false,
        message: "行内符号确认丢失了已保存的整段校正修改，请基于当前最新校正版本确认。",
      };
    }
  }

  if (!requested?.length) {
    return { ok: true, normalizedConfirmations: undefined };
  }

  const baselineSteps = tokenizeHandwritingTranscriptionSteps(baselineText);
  const submittedSteps = tokenizeHandwritingTranscriptionSteps(submittedTrimmed);
  const baselineKnown = new Map<string, { rawText: string; bbox: [number, number, number, number] }>();
  for (const token of input.lowConfidenceTokens) {
    if (token.bbox) baselineKnown.set(`${token.stepId}\u0000${token.tokenId}`, { rawText: token.rawText, bbox: token.bbox });
  }
  for (const step of baselineSteps) {
    for (const token of step.tokens) {
      const key = `${step.stepId}\u0000${token.tokenId}`;
      if (!baselineKnown.has(key)) baselineKnown.set(key, { rawText: token.rawText, bbox: token.bbox });
    }
  }
  const submittedKnown = new Map<
    string,
    { rawText: string; bbox: [number, number, number, number]; span: { startOffset: number; endOffset: number }; lineIdx: number }
  >();
  for (let lineIdx = 0; lineIdx < submittedSteps.length; lineIdx += 1) {
    const step = submittedSteps[lineIdx]!;
    for (const token of step.tokens) {
      submittedKnown.set(`${step.stepId}\u0000${token.tokenId}`, {
        rawText: token.rawText,
        bbox: token.bbox,
        span: token.span,
        lineIdx,
      });
    }
  }

  const tokenLookup = new Map(input.lowConfidenceTokens.map(item => [`${item.stepId}\u0000${item.tokenId}`, item]));
  const eligibleSourceKeys =
    input.lowConfidenceTokens.length > 0
      ? input.lowConfidenceTokens.map(item => `${item.stepId}\u0000${item.tokenId}`)
      : baselineSteps.flatMap(step => step.tokens.map(token => `${step.stepId}\u0000${token.tokenId}`));
  const eligibleSourceSet = new Set(eligibleSourceKeys);

  const allInEligibleBaseline = requested.every(item => eligibleSourceSet.has(`${item.stepId}\u0000${item.tokenId}`));
  if (allInEligibleBaseline) {
    const resolvedFromBaseline = resolveInlineTokenConfirmationsAgainstText({
      currentText: baselineText,
      referenceText: baselineText,
      tokens: input.lowConfidenceTokens,
      confirmations: requested,
    });
    if (resolvedFromBaseline.ok && resolvedFromBaseline.updatedText.trim() === submittedTrimmed) {
      return { ok: true, normalizedConfirmations: resolvedFromBaseline.resolvedConfirmations };
    }
  }

  const baselineLines = splitNonEmptyTranscriptionLines(baselineText);
  const submittedLines = splitNonEmptyTranscriptionLines(submittedTrimmed);
  const usedSourceKeys = new Set<string>();
  const usedSubmittedRanges: { startOffset: number; endOffset: number }[] = [];
  const normalized: AnswerInterpretationTokenConfirmation[] = [];

  for (const item of requested) {
    const key = `${item.stepId}\u0000${item.tokenId}`;
    const confirmedText = item.confirmedText.trim();
    const inBaseline = baselineKnown.get(key);
    const inSubmitted = submittedKnown.get(key);
    if (!inBaseline && !inSubmitted) {
      return {
        ok: false,
        message: "待确认符号与当前校正版本不匹配，请重新读取后再确认。",
      };
    }

    if (eligibleSourceSet.has(key) && !usedSourceKeys.has(key)) {
      const refCtx = extractReferenceTokenContext(baselineText, key, tokenLookup, baselineSteps, baselineLines);
      const located = refCtx
        ? locateContextualGlyphSpan(
            submittedLines,
            submittedSteps,
            baselineLines,
            baselineSteps,
            refCtx,
            [confirmedText],
            usedSubmittedRanges,
          )
        : null;
      if (located) {
        usedSourceKeys.add(key);
        usedSubmittedRanges.push({ startOffset: located.startOffset, endOffset: located.endOffset });
        let bound: AnswerInterpretationTokenConfirmation | null = null;
        for (const step of submittedSteps) {
          for (const stepToken of step.tokens) {
            if (stepToken.span.startOffset < located.endOffset && stepToken.span.endOffset > located.startOffset) {
              bound = {
                stepId: step.stepId,
                tokenId: stepToken.tokenId,
                confirmedText,
                bbox: stepToken.bbox,
              };
              break;
            }
          }
          if (bound) break;
        }
        normalized.push(
          bound ?? {
            stepId: item.stepId,
            tokenId: item.tokenId,
            confirmedText,
            bbox: (inSubmitted ?? inBaseline)!.bbox,
          },
        );
        continue;
      }
    }

    if (inSubmitted) {
      const candidateSpan =
        inSubmitted.rawText === confirmedText
          ? inSubmitted.span
          : submittedTrimmed.slice(inSubmitted.span.startOffset, inSubmitted.span.startOffset + confirmedText.length) === confirmedText
            ? { startOffset: inSubmitted.span.startOffset, endOffset: inSubmitted.span.startOffset + confirmedText.length }
            : null;
      const stepTokens = submittedSteps[inSubmitted.lineIdx]?.tokens ?? [];
      if (
        candidateSpan &&
        !usedSubmittedRanges.some(range => candidateSpan.startOffset < range.endOffset && candidateSpan.endOffset > range.startOffset) &&
        isTokenBoundaryAlignedSpan(stepTokens, candidateSpan.startOffset, candidateSpan.endOffset)
      ) {
        const matchingSources = eligibleSourceKeys.filter(srcKey => {
          if (usedSourceKeys.has(srcKey)) return false;
          const refCtx = extractReferenceTokenContext(baselineText, srcKey, tokenLookup, baselineSteps, baselineLines);
          if (!refCtx) return false;
          const located = locateContextualGlyphSpan(
            submittedLines,
            submittedSteps,
            baselineLines,
            baselineSteps,
            refCtx,
            [confirmedText],
            usedSubmittedRanges,
          );
          return (
            located !== null &&
            located.startOffset === candidateSpan.startOffset &&
            located.endOffset === candidateSpan.endOffset
          );
        });
        if (matchingSources.length === 1) {
          usedSourceKeys.add(matchingSources[0]!);
          usedSubmittedRanges.push(candidateSpan);
          normalized.push({
            stepId: item.stepId,
            tokenId: item.tokenId,
            confirmedText,
            bbox: inSubmitted.bbox,
          });
          continue;
        }
      }
    }

    return {
      ok: false,
      message: "符号确认结果与待保存的校正全文不一致，请核对后再保存。",
    };
  }

  if (new Set(normalized.map(item => `${item.stepId}\u0000${item.tokenId}`)).size !== normalized.length) {
    return {
      ok: false,
      message: "符号确认定位发生重叠冲突，请核对全文后保存。",
    };
  }

  return { ok: true, normalizedConfirmations: normalized };
}
