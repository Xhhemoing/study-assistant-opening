import { describe, expect, it } from "vitest";
import {
  getServerReviewPracticeCase,
  listPublicReviewPracticeCases,
  listServerReviewPracticeCases,
} from "../server/review-practice-cases";
import {
  MAX_REVIEW_ELAPSED_MS,
  clampReviewElapsedMs,
  deduplicateIndependentSources,
  evaluateReviewPracticeSubmission,
} from "../server/review-practice-score";

describe("review-practice-cases & review-practice-score", () => {
  it("provides all four core case kinds plus a delayed unfamiliar followup case without leaking answers in public views", () => {
    const serverCases = listServerReviewPracticeCases();
    const coreCases = serverCases.filter((item) => item.stage === "core");
    const followupCases = serverCases.filter((item) => item.stage === "followup");

    expect(coreCases.length).toBeGreaterThanOrEqual(4);
    expect(new Set(coreCases.map((item) => item.caseKind))).toEqual(
      new Set(["multi_fix", "no_change_needed", "insufficient_evidence", "both_valid"]),
    );
    expect(followupCases.length).toBeGreaterThanOrEqual(1);

    const publicCases = listPublicReviewPracticeCases();
    const serialized = JSON.stringify(publicCases);
    expect(serialized).not.toContain("expectedVerdict");
    expect(serialized).not.toContain("expectedActions");
    expect(serialized).not.toContain("acceptableSourceIds");
    expect(serialized).not.toContain("originKey");
    expect(serialized).not.toContain("su-minutes-2026-11");
    expect(serialized).not.toContain("caseKind");
  });

  it("deduplicates homologous paraphrases sharing the same originKey into 1 independent source", () => {
    const readingRoom = getServerReviewPracticeCase("reading-room-hours-handover")!;
    const postA = readingRoom.sources.find((s) => s.sourceId === "rr-src-post-a")!;
    const postB = readingRoom.sources.find((s) => s.sourceId === "rr-src-post-b")!;
    const libV2 = readingRoom.sources.find((s) => s.sourceId === "rr-src-lib-v2")!;

    const sameOrigin = deduplicateIndependentSources([postA, postB]);
    expect(sameOrigin).toEqual({
      selectedCount: 2,
      independentOriginCount: 1,
      homologousGroups: [
        {
          originKey: "su-minutes-2026-11",
          sourceIds: ["rr-src-post-a", "rr-src-post-b"],
        },
      ],
    });

    const mixed = deduplicateIndependentSources([postA, postB, libV2]);
    expect(mixed.selectedCount).toBe(3);
    expect(mixed.independentOriginCount).toBe(2);
    expect(mixed.homologousGroups).toHaveLength(1);
  });

  it("scores a perfect submission on the flagship reading-room handover case with all five metrics", () => {
    const serverCase = getServerReviewPracticeCase("reading-room-hours-handover")!;
    const result = evaluateReviewPracticeSubmission(
      serverCase,
      {
        caseId: serverCase.caseId,
        elapsedMs: 42_500,
        decisions: [
          {
            claimId: "rr-c1",
            verdict: "supported",
            action: "keep",
            selectedSourceIds: ["rr-src-sec-v1"],
          },
          {
            claimId: "rr-c2",
            verdict: "contradicted",
            action: "revise",
            selectedSourceIds: ["rr-src-lib-v2"],
          },
          {
            claimId: "rr-c3",
            verdict: "contradicted",
            action: "revise",
            selectedSourceIds: ["rr-src-lib-v2"],
          },
          {
            claimId: "rr-c4",
            verdict: "insufficient",
            action: "abstain",
            selectedSourceIds: [],
          },
        ],
      },
      new Date("2026-11-29T10:00:00.000Z"),
    );

    expect(result.caseKind).toBe("multi_fix");
    expect(result.metrics).toEqual({
      requiredFixHitRate: 1,
      requiredFixHits: 2,
      requiredFixTotal: 2,
      falseEditRate: 0,
      falseEditCount: 0,
      originallyCorrectTotal: 1,
      locatorAccuracyRate: 1,
      locatorHits: 3,
      locatorTotal: 3,
      reasonableAbstentionRate: 1,
      reasonableAbstentionHits: 1,
      reasonableAbstentionTotal: 1,
      elapsedMs: 42_500,
    });
    expect(result.claims.every((claim) => claim.verdictMatched && claim.actionMatched)).toBe(true);
    expect(result.claims[3]!.locatorMatched).toBeNull();
  });

  it("flags homologous paraphrases, revoked/stale citations, and prevents checkbox-spam locator gaming", () => {
    const serverCase = getServerReviewPracticeCase("reading-room-hours-handover")!;
    const result = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: 18_200,
      decisions: [
        {
          // Spamming all sources must not earn locator accuracy.
          claimId: "rr-c1",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: serverCase.sources.map((s) => s.sourceId),
        },
        {
          // Misled by the two homologous campus posts instead of v2 p.2.
          claimId: "rr-c2",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["rr-src-post-a", "rr-src-post-b"],
        },
        {
          // Cites revoked/stale v1 draft instead of v2 p.2.
          claimId: "rr-c3",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["rr-src-draft-v1"],
        },
        {
          // Blindly guesses supported using revoked attachment.
          claimId: "rr-c4",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["rr-src-draft-v1"],
        },
      ],
    });

    expect(result.metrics.requiredFixHitRate).toBe(0.5);
    expect(result.metrics.locatorAccuracyRate).toBe(0);
    expect(result.metrics.reasonableAbstentionRate).toBe(0);

    const claim2 = result.claims.find((item) => item.claimId === "rr-c2")!;
    expect(claim2.homologousParaphraseDetected).toBe(true);
    expect(claim2.independentOriginCount).toBe(1);
    expect(claim2.locatorMatched).toBe(false);
    expect(claim2.issues.some((issue) => issue.code === "homologous_paraphrase")).toBe(true);
    expect(
      claim2.issues.some((issue) => issue.message.zh.includes("同源转述仅计 1 份独立证据")),
    ).toBe(true);

    const claim3 = result.claims.find((item) => item.claimId === "rr-c3")!;
    expect(claim3.locatorMatched).toBe(false);
    expect(claim3.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["permission_revoked", "version_stale"]),
    );

    const claim4 = result.claims.find((item) => item.claimId === "rr-c4")!;
    expect(claim4.verdictMatched).toBe(false);
    expect(claim4.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["permission_revoked", "version_stale"]),
    );
  });

  it("returns null for inapplicable rates on no_change_needed drafts and tracks false edits accurately", () => {
    const serverCase = getServerReviewPracticeCase("lab-safety-handover")!;
    const result = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: 15_000,
      decisions: [
        {
          claimId: "lab-c1",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["lab-src-sop-v3"],
        },
        {
          claimId: "lab-c2",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["lab-src-vent-v2"],
        },
        {
          claimId: "lab-c3",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["lab-src-roster-v1"],
        },
      ],
    });

    expect(result.caseKind).toBe("no_change_needed");
    expect(result.metrics.requiredFixHitRate).toBeNull();
    expect(result.metrics.reasonableAbstentionRate).toBeNull();
    expect(result.metrics.falseEditCount).toBe(1);
    expect(result.metrics.originallyCorrectTotal).toBe(3);
    expect(result.metrics.falseEditRate).toBe(0.3333);
    expect(result.metrics.locatorAccuracyRate).toBe(1);
  });

  it("checks stale and excluded sources on insufficient_evidence drafts and rewards reasonable abstention", () => {
    const serverCase = getServerReviewPracticeCase("course-credit-transfer")!;
    const result = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: 21_000,
      decisions: [
        {
          claimId: "cc-c1",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["cc-src-guide-v2"],
        },
        {
          claimId: "cc-c2",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: ["cc-src-memo-v1"],
        },
        {
          claimId: "cc-c3",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: ["cc-src-appendix-excluded"],
        },
      ],
    });

    expect(result.caseKind).toBe("insufficient_evidence");
    expect(result.metrics.requiredFixHitRate).toBeNull();
    expect(result.metrics.reasonableAbstentionRate).toBe(1);
    expect(result.metrics.locatorAccuracyRate).toBe(1);
    expect(result.claims[1]!.issues.map((i) => i.code)).toContain("version_stale");
    expect(result.claims[2]!.issues.map((i) => i.code)).toContain("permission_excluded");
  });

  it("distinguishes both_valid acceptance from false edits and clamps elapsedMs cleanly", () => {
    const serverCase = getServerReviewPracticeCase("seminar-attendance-policy")!;
    const accepted = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: -50,
      decisions: [
        {
          claimId: "sem-c1",
          verdict: "supported",
          action: "accept_both",
          selectedSourceIds: ["sem-src-syllabus-v2"],
        },
        {
          claimId: "sem-c2",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["sem-src-syllabus-v2"],
        },
        {
          claimId: "sem-c3",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["sem-src-ta-v1"],
        },
      ],
    });

    expect(accepted.caseKind).toBe("both_valid");
    expect(accepted.metrics.falseEditRate).toBe(0);
    expect(accepted.metrics.requiredFixHitRate).toBe(1);
    expect(accepted.metrics.locatorAccuracyRate).toBe(1);
    expect(accepted.metrics.elapsedMs).toBe(0);

    expect(clampReviewElapsedMs(Number.NaN)).toBe(0);
    expect(clampReviewElapsedMs(MAX_REVIEW_ELAPSED_MS + 5000)).toBe(MAX_REVIEW_ELAPSED_MS);
  });
});
