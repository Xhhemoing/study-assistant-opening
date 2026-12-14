import {
  parseJingweiSceneContract,
  type CompiledExplanationContract,
  type ExplanationProfileV1,
  type ExplanationRuleScope,
  type Scope,
  type TurnExplanationOverride,
  type TutorMode,
} from "@aistudy/contracts";
import {
  applyExplanationProfilePatch,
  buildAdditiveSlotPrompt,
  buildSurgicalRepairPrompt,
  compileExplanationContract,
  deterministicHintSpoilerFallback,
  extractExplanationDirectives,
  inferExplanationDomainScope,
  stripDecorativeEmojis,
  verifyExplanationCompliance,
  verifyRepairInvariants,
  type ComplianceVerdict,
  type ExplanationQuestionCategory,
} from "@aistudy/domain/opening/ai-policy";

export type ExplanationProfileStore = {
  get(scope: Scope): Promise<ExplanationProfileV1 | undefined>;
  patch(
    scope: Scope,
    mutator: (prev: ExplanationProfileV1 | undefined) => ExplanationProfileV1 | undefined,
  ): Promise<ExplanationProfileV1 | undefined>;
};

export type PreparedTurnExplanation = {
  profile: ExplanationProfileV1 | undefined;
  contract: CompiledExplanationContract;
  receiptSummary?: string;
  blockedRedlineReason?: string;
  newlyLockedLabels: string[];
  removedLabels: string[];
};

/**
 * Shared orchestration across all 4 AIstudy entrypoints:
 * 1. Read workspace explanationProfile (if store available)
 * 2. Extract directives from current turn (<2ms, bilingual, Subject-Guard, P0 redline block)
 * 3. Atomically persist permanent/emphasized directives via FOR UPDATE patch
 * 4. Compile 5-layer conflict-pruned CompiledExplanationContract
 */
export async function prepareTurnExplanationContract(input: {
  store?: ExplanationProfileStore | null;
  scope?: Scope | null;
  userMessage: string;
  mode: TutorMode;
  format: "markdown" | "answer" | "json";
  category?: ExplanationQuestionCategory;
  courseTitle?: string | null;
  domainScope?: ExplanationRuleScope;
  explicitTurnOverride?: TurnExplanationOverride | null;
  spoilerGuard?: { enabled: boolean; forbiddenTokens?: readonly string[] };
  allowPersist?: boolean;
  now?: () => Date;
}): Promise<PreparedTurnExplanation> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  const domainScope = input.domainScope ?? inferExplanationDomainScope(input.userMessage, input.courseTitle);

  let profile: ExplanationProfileV1 | undefined;
  if (input.store && input.scope) {
    try {
      profile = await input.store.get(input.scope);
    } catch {
      profile = undefined;
    }
  }

  const extracted = extractExplanationDirectives({
    userMessage: input.userMessage,
    domainScope,
    existingProfile: profile,
    nowIso,
  });

  let persisted = false;
  if (extracted.profilePatch && input.allowPersist !== false && input.store && input.scope) {
    try {
      profile = await input.store.patch(input.scope, (prev) =>
        applyExplanationProfilePatch(prev, extracted.profilePatch!, nowIso),
      );
      persisted = true;
    } catch {
      // Never block learning replies if a concurrent preference write fails; apply in-memory for this turn ONLY,
      // and do NOT emit a permanent-persistence receipt.
      profile = applyExplanationProfilePatch(profile, extracted.profilePatch, nowIso);
      persisted = false;
    }
  } else if (extracted.profilePatch) {
    profile = applyExplanationProfilePatch(profile, extracted.profilePatch, nowIso);
  }

  const mergedOverride: TurnExplanationOverride | null = input.explicitTurnOverride
    ? {
        ...(extracted.turnOverride ?? {}),
        ...input.explicitTurnOverride,
        forms: input.explicitTurnOverride.forms ?? extracted.turnOverride?.forms,
        forbidden: input.explicitTurnOverride.forbidden ?? extracted.turnOverride?.forbidden,
      }
    : extracted.turnOverride;

  const persistedReceipt = persisted ? extracted.receiptSummary : undefined;
  const contract = compileExplanationContract({
    mode: input.mode,
    category: input.category,
    format: input.format,
    domainScope,
    userMessage: input.userMessage,
    profile,
    turnOverride: mergedOverride,
    spoilerGuard: input.spoilerGuard,
    turnReceiptNotice: persistedReceipt,
    blockedRedlineNotice: extracted.blockedRedlineReason,
  });

  return {
    profile,
    contract,
    receiptSummary: persistedReceipt,
    blockedRedlineReason: extracted.blockedRedlineReason,
    newlyLockedLabels: persisted ? extracted.newlyLockedLabels : [],
    removedLabels: persisted ? extracted.removedLabels : [],
  };
}

export type ComplianceEnforcementOutcome = {
  text: string;
  verdict: ComplianceVerdict;
  repaired: boolean;
  appendedSlot: boolean;
  spoilerFallbackUsed: boolean;
};

/**
 * Bounded 1-shot compliance gate (`maxRepairAttempts = 1`).
 * Runs <5ms AST compliance verification; if `mustRepair`, executes at most 1 surgical repair
 * through the caller's authorized model callback (respecting budget/routing).
 * If a hint spoiler leaks and repair fails or budget blocks, falls back to a zero-cost
 * deterministic anti-spoiler lead so spoiler leakage stays physically 0%.
 */
const BENIGN_REPAIR_ERROR_CODES = new Set([
  "BUDGET_EXCEEDED",
  "DAILY_BUDGET_EXCEEDED",
  "REQUEST_CAP_EXCEEDED",
  "PARENT_BUDGET_EXCEEDED",
  "PARENT_BUDGET_CALL_LIMIT",
  "MODEL_FAILOVER_EXHAUSTED",
  "RATE_LIMITED",
  "PROVIDER_TIMEOUT",
  "TIMEOUT",
  "PROVIDER_ERROR",
  "PROVIDER_UNAVAILABLE",
  "SERVICE_UNAVAILABLE",
]);

/**
 * Only benign degradation failures (budget/cap exhaustion, provider rate limit/timeout/failover)
 * may be swallowed so the primary reply survives. Authorization revocations, privacy epoch shifts,
 * learner-context conflicts, aborts, replay conflicts, and unknown ledger outcomes MUST propagate.
 */
function isSwallowableRepairError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; code?: unknown; message?: unknown; disposition?: unknown };
  if (err.name === "BudgetReplayError" || err.disposition !== undefined) return false;
  if (typeof err.code === "string" && BENIGN_REPAIR_ERROR_CODES.has(err.code)) return true;
  if (typeof err.message === "string" && BENIGN_REPAIR_ERROR_CODES.has(err.message.trim())) return true;
  return false;
}

function stripUnsafeSceneBlocks(markdown: string): string {
  // Keep valid closed jingwei-scene blocks, drop malformed closed blocks,
  // and only strip a trailing unclosed jingwei-scene fence after the last closed block.
  const closedRanges: Array<{ start: number; end: number; valid: boolean }> = [];
  for (const m of markdown.matchAll(/```jingwei-scene[^\n]*\r?\n([\s\S]*?)```/gi)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const raw = (m[1] ?? "").trim();
    const valid = Boolean(raw && !/<\/?script|javascript:/i.test(raw) && parseJingweiSceneContract(raw));
    closedRanges.push({ start, end, valid });
  }
  let out = "";
  let cursor = 0;
  for (const r of closedRanges) {
    out += markdown.slice(cursor, r.start);
    if (r.valid) out += markdown.slice(r.start, r.end);
    cursor = r.end;
  }
  const tail = markdown.slice(cursor).replace(/```jingwei-scene[\s\S]*$/i, "");
  out += tail;
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

export async function enforceExplanationComplianceOnce(input: {
  draftText: string;
  contract: CompiledExplanationContract;
  mode: TutorMode;
  category?: ExplanationQuestionCategory;
  outputFormat?: "markdown" | "json_summary";
  hintLeadFallback?: string;
  runRepairCall?: (prompt: { system: string; user: string; maxOutputTokens: number }) => Promise<string | null>;
}): Promise<ComplianceEnforcementOutcome> {
  // Deterministic zero-cost last-mile emoji stripping before checking remaining violations
  const cleanedDraft = stripDecorativeEmojis(input.draftText);
  const verdict = verifyExplanationCompliance(cleanedDraft, input.contract, {
    mode: input.mode,
    category: input.category,
  });

  const logAudit = (outcome: ComplianceEnforcementOutcome, sceneStripped: boolean) => {
    console.info(JSON.stringify({
      event: "explanation_gate_audit",
      mode: input.mode,
      adherence: outcome.verdict.adherenceScore,
      expression: outcome.verdict.expressionScore,
      repaired: outcome.repaired,
      spoilerFallback: outcome.spoilerFallbackUsed,
      sceneStripped,
      violations: outcome.verdict.violations.map((v) => v.code).slice(0, 6),
    }));
    return outcome;
  };

  if (!verdict.mustRepair) {
    return logAudit({
      text: cleanedDraft,
      verdict,
      repaired: cleanedDraft !== input.draftText,
      appendedSlot: false,
      spoilerFallbackUsed: false,
    }, false);
  }

  if (input.runRepairCall) {
    try {
      const prompt = buildSurgicalRepairPrompt(
        cleanedDraft,
        verdict,
        input.contract,
        input.mode,
        input.outputFormat ?? "markdown",
      );
      const repairedRaw = await input.runRepairCall({
        ...prompt,
        maxOutputTokens: Math.min(2400, Math.max(600, Math.ceil(cleanedDraft.length * 1.35))),
      });
      if (repairedRaw?.trim()) {
        const sanitizedRepaired = stripDecorativeEmojis(repairedRaw.trim());
        const checked = verifyRepairInvariants(
          cleanedDraft,
          sanitizedRepaired,
          verdict,
          input.contract,
          input.mode,
        );
        if (checked.accepted) {
          return logAudit({
            text: sanitizedRepaired,
            verdict: checked.repairedVerdict,
            repaired: true,
            appendedSlot: false,
            spoilerFallbackUsed: false,
          }, false);
        }
      }
    } catch (error) {
      if (!isSwallowableRepairError(error)) {
        throw error;
      }
      // Benign budget/rate-limit/timeout failure: degrade gracefully unless P0 spoiler leaked.
    }
  }

  if (verdict.spoilerLeaked) {
    let safeText = deterministicHintSpoilerFallback(input.hintLeadFallback);
    let safeVerdict = verifyExplanationCompliance(safeText, input.contract, {
      mode: input.mode,
      category: input.category,
    });
    if (safeVerdict.spoilerLeaked) {
      safeText = deterministicHintSpoilerFallback(undefined);
      safeVerdict = verifyExplanationCompliance(safeText, input.contract, {
        mode: input.mode,
        category: input.category,
      });
    }
    return logAudit({
      text: safeText,
      verdict: safeVerdict,
      repaired: false,
      appendedSlot: false,
      spoilerFallbackUsed: true,
    }, false);
  }

  if (verdict.violations.some((v) => v.code === "p0_unsafe_scene_dsl")) {
    const stripped = stripUnsafeSceneBlocks(cleanedDraft);
    const strippedVerdict = verifyExplanationCompliance(stripped, input.contract, {
      mode: input.mode,
      category: input.category,
    });
    return logAudit({
      text: stripped,
      verdict: strippedVerdict,
      repaired: stripped !== input.draftText,
      appendedSlot: false,
      spoilerFallbackUsed: false,
    }, true);
  }

  return logAudit({
    text: cleanedDraft,
    verdict,
    repaired: cleanedDraft !== input.draftText,
    appendedSlot: false,
    spoilerFallbackUsed: false,
  }, false);
}

/**
 * Streaming-safe modular tail slot appender (0px layout shift):
 * When a streamed answer has zero hard violations inside the body but omitted a requested
 * modular Callout/Table/Flow block, generates only the missing block to append via SSE delta.
 */
export async function generateMissingSlotAppend(input: {
  streamedText: string;
  contract: CompiledExplanationContract;
  mode: TutorMode;
  runAppendCall?: (prompt: { system: string; user: string; maxOutputTokens: number }) => Promise<string | null>;
}): Promise<{ addition: string | null; verdict: ComplianceVerdict }> {
  const verdict = verifyExplanationCompliance(input.streamedText, input.contract, { mode: input.mode });
  if (
    verdict.additiveMissingSlots.length === 0 ||
    verdict.hardViolations.some((v) => v.repairKind === "full_rewrite") ||
    verdict.spoilerLeaked ||
    !input.runAppendCall
  ) {
    return { addition: null, verdict };
  }

  try {
    const prompt = buildAdditiveSlotPrompt(input.streamedText, verdict.additiveMissingSlots, input.contract, input.mode);
    const needsVisualBudget =
      verdict.additiveMissingSlots.includes("flow_diagram") ||
      verdict.additiveMissingSlots.includes("state_trace");
    const additionRaw = await input.runAppendCall({ ...prompt, maxOutputTokens: needsVisualBudget ? 900 : 480 });
    const addition = additionRaw?.trim() ?? "";
    if (!addition) return { addition: null, verdict };
    const combined = `${input.streamedText.trimEnd()}\n\n${addition}`;
    const afterVerdict = verifyExplanationCompliance(combined, input.contract, { mode: input.mode });
    if (
      !afterVerdict.spoilerLeaked &&
      !afterVerdict.ast.rawHtml &&
      !afterVerdict.ast.unbalancedMath &&
      afterVerdict.adherenceScore > verdict.adherenceScore
    ) {
      return { addition, verdict: afterVerdict };
    }
  } catch (error) {
    if (!isSwallowableRepairError(error)) {
      throw error;
    }
    // Benign budget/rate-limit/timeout failure on streaming tail append.
  }
  return { addition: null, verdict };
}
