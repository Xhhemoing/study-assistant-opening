import {
  detectTemplatePadding,
  snapHalfBand,
  snapshotPlainRubricData,
  type TemplatePaddingReport,
} from "./anchor-calibrated-rubric";

/**
 * Humanities & Social Sciences Evidence-Centered Design (ECD) Evidence-Chain Rubric:
 * Validates explicit (Claim, source-verified Evidence, linked Reasoning) triples,
 * rejects empty references, duplicate references, dangling IDs, and unverified quotes,
 * and reuses `detectTemplatePadding` with strictly zero bonus points for template padding.
 */

export interface HumanitiesEcdSourceDocument {
  readonly sourceId: string;
  readonly text: string;
}

export interface HumanitiesEcdClaim {
  readonly id: string;
  readonly text: string;
}

export interface HumanitiesEcdEvidence {
  readonly id: string;
  readonly quote: string;
  readonly sourceId?: string | null;
}

export interface HumanitiesEcdReasoning {
  readonly id: string;
  readonly text: string;
  readonly claimIds: readonly string[];
  readonly evidenceIds: readonly string[];
}

export interface HumanitiesEcdSubmissionInput {
  readonly submissionId: string;
  readonly sourceText?: string;
  readonly sources?: readonly HumanitiesEcdSourceDocument[];
  readonly claims: readonly HumanitiesEcdClaim[];
  readonly evidences: readonly HumanitiesEcdEvidence[];
  readonly reasonings: readonly HumanitiesEcdReasoning[];
  /** Optional full prose draft for anti-padding audit alongside structured triples. */
  readonly proseText?: string;
  readonly assisted?: boolean;
  /** Target number of distinct verified (claimId, evidenceId) chains for full score (defaults to 2). */
  readonly targetTripleCount?: number;
}

export type HumanitiesEcdRejectionReason =
  | "invalid_ecd_input"
  | "missing_source_text"
  | "duplicate_source_id"
  | "empty_claim_list"
  | "empty_claim_id"
  | "duplicate_claim_id"
  | "empty_claim_text"
  | "empty_evidence_list"
  | "empty_evidence_id"
  | "duplicate_evidence_id"
  | "empty_evidence_quote"
  | "unknown_evidence_source_id"
  | "unverified_evidence_quote"
  | "empty_reasoning_list"
  | "empty_reasoning_id"
  | "duplicate_reasoning_id"
  | "empty_reasoning_text"
  | "empty_claim_reference"
  | "empty_evidence_reference"
  | "duplicate_claim_reference"
  | "duplicate_evidence_reference"
  | "dangling_claim_id"
  | "dangling_evidence_id"
  | "duplicate_evidence_chain_pair";

export interface VerifiedHumanitiesEcdTriple {
  readonly reasoningId: string;
  readonly claimId: string;
  readonly evidenceId: string;
  readonly verifiedSourceId: string;
}

export interface HumanitiesEcdRubricResult {
  readonly schemaVersion: 1;
  readonly submissionId: string;
  readonly valid: boolean;
  readonly status: "verified" | "rejected";
  readonly verifiedTriples: readonly VerifiedHumanitiesEcdTriple[];
  readonly verifiedTripleCount: number;
  /** Normalized ECD evidence-chain score in [0, 1]; strictly 0 when status === "rejected". */
  readonly normalizedScore: number;
  /** Calibrated 0.5-step band in [0, 9] derived solely from verified ECD triples (0 bonus for padding). */
  readonly band: number;
  readonly paddingBonusScore: 0;
  readonly paddingReport: TemplatePaddingReport;
  readonly isTemplatePadded: boolean;
  readonly countsTowardMastery: boolean;
  readonly rejectionReasons: readonly HumanitiesEcdRejectionReason[];
}

const CJK_TEMPLATE_CLICHES: readonly string[] = [
  "综上所述，不难发现",
  "总而言之，毫无疑问",
  "众所周知，随着时代的发展",
  "正如硬币都有两面",
  "这是一把双刃剑",
  "在当今全球化飞速发展的时代",
  "不言而喻的是",
  "扮演着不可或缺的关键角色",
  "引发了社会各界的广泛热议",
];

function normalizeVerifiableText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function hasSubstantiveCharacters(text: string): boolean {
  const stripped = text.replace(/[^\p{L}\p{N}]/gu, "");
  return stripped.length >= 2;
}

function detectCombinedTemplatePadding(combinedText: string): {
  readonly report: TemplatePaddingReport;
  readonly isPadded: boolean;
} {
  const baseReport = detectTemplatePadding(combinedText);
  if (baseReport.isTemplatePadded) {
    return { report: baseReport, isPadded: true };
  }
  const normalized = normalizeVerifiableText(combinedText).toLowerCase();
  const cjkHits = CJK_TEMPLATE_CLICHES.filter((phrase) => normalized.includes(phrase));
  if (cjkHits.length >= 2) {
    const mergedHits = Object.freeze([...baseReport.clicheHits, ...cjkHits]);
    const totalOccurrences = baseReport.totalClicheOccurrences + cjkHits.length;
    return {
      isPadded: true,
      report: Object.freeze({
        isTemplatePadded: true,
        wordCount: baseReport.wordCount,
        clicheHits: mergedHits,
        totalClicheOccurrences: totalOccurrences,
        clicheWordRatio: baseReport.clicheWordRatio,
      }),
    };
  }
  return {
    isPadded: false,
    report: Object.freeze({
      ...baseReport,
      clicheHits: Object.freeze([...baseReport.clicheHits]),
    }),
  };
}

function rejectedResult(
  submissionId: string,
  reasons: Iterable<HumanitiesEcdRejectionReason>,
  paddingText: string,
): HumanitiesEcdRubricResult {
  const padding = detectCombinedTemplatePadding(paddingText);
  return Object.freeze({
    schemaVersion: 1,
    submissionId,
    valid: false,
    status: "rejected",
    verifiedTriples: Object.freeze([]),
    verifiedTripleCount: 0,
    normalizedScore: 0,
    band: 0,
    paddingBonusScore: 0,
    paddingReport: padding.report,
    isTemplatePadded: padding.isPadded,
    countsTowardMastery: false,
    rejectionReasons: Object.freeze([...new Set(reasons)]),
  });
}

export function evaluateHumanitiesEcdRubric(
  input: HumanitiesEcdSubmissionInput,
): HumanitiesEcdRubricResult {
  const snapResult = snapshotPlainRubricData(input);
  const snap =
    snapResult.ok &&
    snapResult.value !== null &&
    typeof snapResult.value === "object" &&
    !Array.isArray(snapResult.value)
      ? (snapResult.value as Record<string, unknown>)
      : null;

  const submissionId = snap && typeof snap["submissionId"] === "string" ? snap["submissionId"].trim() : "";
  const rawProse = snap && typeof snap["proseText"] === "string" ? snap["proseText"] : "";

  if (
    !snap ||
    !submissionId ||
    !Array.isArray(snap["claims"]) ||
    !Array.isArray(snap["evidences"]) ||
    !Array.isArray(snap["reasonings"])
  ) {
    return rejectedResult(submissionId, ["invalid_ecd_input"], rawProse);
  }

  const reasons = new Set<HumanitiesEcdRejectionReason>();

  // 1. Build target source corpus map.
  const sourceMap = new Map<string, string>();
  if (typeof snap["sourceText"] === "string" && normalizeVerifiableText(snap["sourceText"]).length > 0) {
    sourceMap.set("__default_source__", normalizeVerifiableText(snap["sourceText"]));
  }
  if (snap["sources"] !== undefined) {
    if (!Array.isArray(snap["sources"])) {
      return rejectedResult(submissionId, ["invalid_ecd_input"], rawProse);
    }
    for (const rawDoc of snap["sources"]) {
      if (!rawDoc || typeof rawDoc !== "object" || Array.isArray(rawDoc)) {
        return rejectedResult(submissionId, ["invalid_ecd_input"], rawProse);
      }
      const doc = rawDoc as Record<string, unknown>;
      const sid = typeof doc["sourceId"] === "string" ? doc["sourceId"].trim() : "";
      const stext = typeof doc["text"] === "string" ? normalizeVerifiableText(doc["text"]) : "";
      if (!sid || !stext) {
        reasons.add("missing_source_text");
        continue;
      }
      if (sourceMap.has(sid)) {
        reasons.add("duplicate_source_id");
        continue;
      }
      sourceMap.set(sid, stext);
    }
  }
  if (sourceMap.size === 0) {
    reasons.add("missing_source_text");
  }

  // 2. Validate Claims.
  const rawClaims = snap["claims"] as readonly unknown[];
  const validClaims = new Map<string, string>();
  const textPartsForPadding: string[] = [];
  if (rawProse) textPartsForPadding.push(rawProse);

  if (rawClaims.length === 0) {
    reasons.add("empty_claim_list");
  }
  for (const item of rawClaims) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      reasons.add("invalid_ecd_input");
      continue;
    }
    const rec = item as Record<string, unknown>;
    const id = typeof rec["id"] === "string" ? rec["id"].trim() : "";
    const text = typeof rec["text"] === "string" ? normalizeVerifiableText(rec["text"]) : "";
    if (text) textPartsForPadding.push(text);
    if (!id) {
      reasons.add("empty_claim_id");
      continue;
    }
    if (validClaims.has(id)) {
      reasons.add("duplicate_claim_id");
      continue;
    }
    if (!text || !hasSubstantiveCharacters(text)) {
      reasons.add("empty_claim_text");
      validClaims.set(id, "");
      continue;
    }
    validClaims.set(id, text);
  }

  // 3. Validate Evidence quotes against target source corpus.
  const rawEvidences = snap["evidences"] as readonly unknown[];
  const verifiedEvidences = new Map<string, { readonly quote: string; readonly verifiedSourceId: string }>();
  const seenEvidenceIds = new Set<string>();

  if (rawEvidences.length === 0) {
    reasons.add("empty_evidence_list");
  }
  for (const item of rawEvidences) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      reasons.add("invalid_ecd_input");
      continue;
    }
    const rec = item as Record<string, unknown>;
    const id = typeof rec["id"] === "string" ? rec["id"].trim() : "";
    const quote = typeof rec["quote"] === "string" ? normalizeVerifiableText(rec["quote"]) : "";
    const explicitSourceId =
      rec["sourceId"] === undefined || rec["sourceId"] === null
        ? null
        : typeof rec["sourceId"] === "string"
          ? rec["sourceId"].trim()
          : "";

    if (!id) {
      reasons.add("empty_evidence_id");
      continue;
    }
    if (seenEvidenceIds.has(id)) {
      reasons.add("duplicate_evidence_id");
      continue;
    }
    seenEvidenceIds.add(id);

    if (!quote || !hasSubstantiveCharacters(quote)) {
      reasons.add("empty_evidence_quote");
      continue;
    }

    if (explicitSourceId !== null) {
      if (!explicitSourceId || !sourceMap.has(explicitSourceId)) {
        reasons.add("unknown_evidence_source_id");
        continue;
      }
      const targetText = sourceMap.get(explicitSourceId)!;
      if (!targetText.includes(quote)) {
        reasons.add("unverified_evidence_quote");
        continue;
      }
      verifiedEvidences.set(id, { quote, verifiedSourceId: explicitSourceId });
    } else {
      let matchedSourceId: string | null = null;
      for (const [sid, targetText] of sourceMap.entries()) {
        if (targetText.includes(quote)) {
          matchedSourceId = sid;
          break;
        }
      }
      if (!matchedSourceId) {
        reasons.add("unverified_evidence_quote");
        continue;
      }
      verifiedEvidences.set(id, { quote, verifiedSourceId: matchedSourceId });
    }
  }

  // 4. Validate Reasoning chains and explicit Claim/Evidence ID bindings.
  const rawReasonings = snap["reasonings"] as readonly unknown[];
  const seenReasoningIds = new Set<string>();
  const seenTripleKeys = new Set<string>();
  const seenClaimSourceQuoteKeys = new Set<string>();
  const verifiedTriples: VerifiedHumanitiesEcdTriple[] = [];

  if (rawReasonings.length === 0) {
    reasons.add("empty_reasoning_list");
  }
  for (const item of rawReasonings) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      reasons.add("invalid_ecd_input");
      continue;
    }
    const rec = item as Record<string, unknown>;
    const rid = typeof rec["id"] === "string" ? rec["id"].trim() : "";
    const rtext = typeof rec["text"] === "string" ? normalizeVerifiableText(rec["text"]) : "";
    if (rtext) textPartsForPadding.push(rtext);

    if (!rid) {
      reasons.add("empty_reasoning_id");
      continue;
    }
    if (seenReasoningIds.has(rid)) {
      reasons.add("duplicate_reasoning_id");
      continue;
    }
    seenReasoningIds.add(rid);

    if (!rtext || !hasSubstantiveCharacters(rtext)) {
      reasons.add("empty_reasoning_text");
    }

    const rawClaimIds = rec["claimIds"];
    const rawEvidenceIds = rec["evidenceIds"];
    if (!Array.isArray(rawClaimIds) || !Array.isArray(rawEvidenceIds)) {
      reasons.add("invalid_ecd_input");
      continue;
    }

    if (rawClaimIds.length === 0) {
      reasons.add("empty_claim_reference");
    }
    if (rawEvidenceIds.length === 0) {
      reasons.add("empty_evidence_reference");
    }

    const localClaims = new Set<string>();
    const resolvedClaimIds: string[] = [];
    for (const cidRaw of rawClaimIds) {
      if (typeof cidRaw !== "string" || cidRaw.trim().length === 0) {
        reasons.add("empty_claim_reference");
        continue;
      }
      const cid = cidRaw.trim();
      if (localClaims.has(cid)) {
        reasons.add("duplicate_claim_reference");
        continue;
      }
      localClaims.add(cid);
      if (!validClaims.has(cid) || !validClaims.get(cid)) {
        reasons.add("dangling_claim_id");
        continue;
      }
      resolvedClaimIds.push(cid);
    }

    const localEvidences = new Set<string>();
    const resolvedEvidenceIds: string[] = [];
    for (const eidRaw of rawEvidenceIds) {
      if (typeof eidRaw !== "string" || eidRaw.trim().length === 0) {
        reasons.add("empty_evidence_reference");
        continue;
      }
      const eid = eidRaw.trim();
      if (localEvidences.has(eid)) {
        reasons.add("duplicate_evidence_reference");
        continue;
      }
      localEvidences.add(eid);
      if (!verifiedEvidences.has(eid)) {
        reasons.add("dangling_evidence_id");
        continue;
      }
      resolvedEvidenceIds.push(eid);
    }

    if (rtext && hasSubstantiveCharacters(rtext)) {
      for (const cid of resolvedClaimIds) {
        for (const eid of resolvedEvidenceIds) {
          const pairKey = `${cid}::${eid}`;
          if (seenTripleKeys.has(pairKey)) {
            reasons.add("duplicate_evidence_chain_pair");
            continue;
          }
          seenTripleKeys.add(pairKey);
          const verifiedEv = verifiedEvidences.get(eid)!;
          const sourceQuoteKey = `${cid}\0${verifiedEv.verifiedSourceId}\0${verifiedEv.quote}`;
          if (seenClaimSourceQuoteKeys.has(sourceQuoteKey)) {
            continue;
          }
          seenClaimSourceQuoteKeys.add(sourceQuoteKey);
          verifiedTriples.push(
            Object.freeze({
              reasoningId: rid,
              claimId: cid,
              evidenceId: eid,
              verifiedSourceId: verifiedEv.verifiedSourceId,
            }),
          );
        }
      }
    }
  }

  const combinedText = textPartsForPadding.join(" ");
  if (reasons.size > 0 || verifiedTriples.length === 0) {
    return rejectedResult(
      submissionId,
      reasons.size > 0 ? reasons : ["invalid_ecd_input"],
      combinedText,
    );
  }

  const padding = detectCombinedTemplatePadding(combinedText);
  const rawTarget = snap["targetTripleCount"];
  const targetTripleCount =
    typeof rawTarget === "number" && Number.isSafeInteger(rawTarget) && rawTarget >= 1
      ? rawTarget
      : 2;
  const assisted = snap["assisted"] === true;

  // Score depends strictly on verified ECD triples — template padding adds 0 bonus points.
  const normalizedScore = Math.min(1, verifiedTriples.length / targetTripleCount);
  const band = snapHalfBand(normalizedScore * 9);
  const countsTowardMastery = !assisted && !padding.isPadded && verifiedTriples.length >= 1;

  return Object.freeze({
    schemaVersion: 1,
    submissionId,
    valid: true,
    status: "verified",
    verifiedTriples: Object.freeze(verifiedTriples),
    verifiedTripleCount: verifiedTriples.length,
    normalizedScore,
    band,
    paddingBonusScore: 0,
    paddingReport: padding.report,
    isTemplatePadded: padding.isPadded,
    countsTowardMastery,
    rejectionReasons: Object.freeze([]),
  });
}
