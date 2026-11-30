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

    for (const publicCase of publicCases) {
      const ctxZh = publicCase.context.zh;
      const ctxEn = publicCase.context.en.toLowerCase();
      expect(ctxZh).not.toContain("两种表述均成立");
      expect(ctxZh).not.toContain("多处需改");
      expect(ctxZh).not.toContain("无需修改");
      expect(ctxZh).not.toContain("同源转述");
      expect(ctxZh).not.toContain("合理弃判");
      expect(ctxEn).not.toContain("both valid");
      expect(ctxEn).not.toContain("same-origin paraphrase");
      expect(ctxEn).not.toContain("reasonable abstention");
    }
  });

  it("deduplicates homologous paraphrases sharing the same originKey into 1 independent source and excludes revoked/stale sources", () => {
    const readingRoom = getServerReviewPracticeCase("reading-room-hours-handover")!;
    const postA = readingRoom.sources.find((s) => s.sourceId === "rr-src-post-a")!;
    const postB = readingRoom.sources.find((s) => s.sourceId === "rr-src-post-b")!;
    const libV2 = readingRoom.sources.find((s) => s.sourceId === "rr-src-lib-v2")!;
    const draftV1 = readingRoom.sources.find((s) => s.sourceId === "rr-src-draft-v1")!;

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

    const withRevokedStale = deduplicateIndependentSources([postA, postB, draftV1]);
    expect(withRevokedStale.selectedCount).toBe(2);
    expect(withRevokedStale.independentOriginCount).toBe(1);
    expect(withRevokedStale.homologousGroups).toHaveLength(1);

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
    expect(claim2.independentOriginCount).toBe(0);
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
    expect(claim4.locatorMatched).toBe(false);
    expect(claim4.independentOriginCount).toBe(0);
    expect(claim4.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["permission_revoked", "version_stale"]),
    );
  });

  it("denies reasonableAbstention credit when an insufficient claim cites a revoked, stale, or unrelated source and ignores revoked sources in independentOriginCount", () => {
    const serverCase = getServerReviewPracticeCase("reading-room-hours-handover")!;
    const citedRevoked = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: 19_000,
      decisions: [
        {
          claimId: "rr-c1",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["rr-src-sec-v1"],
        },
        {
          // Two homologous paraphrases + 1 revoked/stale attachment are neither acceptable locators for rr-c2.
          claimId: "rr-c2",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["rr-src-post-a", "rr-src-post-b", "rr-src-draft-v1"],
        },
        {
          claimId: "rr-c3",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["rr-src-lib-v2"],
        },
        {
          // Picks insufficient + abstain, but erroneously cites the revoked/stale pilot schedule.
          claimId: "rr-c4",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: ["rr-src-draft-v1"],
        },
      ],
    });

    const rrC2 = citedRevoked.claims.find((item) => item.claimId === "rr-c2")!;
    expect(rrC2.independentOriginCount).toBe(0);
    expect(rrC2.homologousParaphraseDetected).toBe(true);
    const rrC3 = citedRevoked.claims.find((item) => item.claimId === "rr-c3")!;
    expect(rrC3.independentOriginCount).toBe(1);

    const rrC4 = citedRevoked.claims.find((item) => item.claimId === "rr-c4")!;
    expect(rrC4.verdictMatched).toBe(true);
    expect(rrC4.actionMatched).toBe(true);
    expect(rrC4.locatorMatched).toBe(false);
    expect(rrC4.independentOriginCount).toBe(0);
    expect(rrC4.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["permission_revoked", "version_stale"]),
    );
    expect(citedRevoked.metrics.reasonableAbstentionHits).toBe(0);
    expect(citedRevoked.metrics.reasonableAbstentionTotal).toBe(1);
    expect(citedRevoked.metrics.reasonableAbstentionRate).toBe(0);

    // Selecting an unrelated readable source on rr-c4 also fails abstention citation check.
    const citedUnrelated = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: 19_000,
      decisions: [
        { claimId: "rr-c1", verdict: "supported", action: "keep", selectedSourceIds: ["rr-src-sec-v1"] },
        { claimId: "rr-c2", verdict: "contradicted", action: "revise", selectedSourceIds: ["rr-src-lib-v2"] },
        { claimId: "rr-c3", verdict: "contradicted", action: "revise", selectedSourceIds: ["rr-src-lib-v2"] },
        { claimId: "rr-c4", verdict: "insufficient", action: "abstain", selectedSourceIds: ["rr-src-lib-v2"] },
      ],
    });
    const rrC4Unrelated = citedUnrelated.claims.find((item) => item.claimId === "rr-c4")!;
    expect(rrC4Unrelated.locatorMatched).toBe(false);
    expect(rrC4Unrelated.issues.map((issue) => issue.code)).toContain("wrong_locator");
    expect(citedUnrelated.metrics.reasonableAbstentionRate).toBe(0);
  });

  it("returns null for inapplicable rates on no_change_needed drafts and counts false edits strictly by modifying/blocking actions", () => {
    const serverCase = getServerReviewPracticeCase("lab-safety-handover")!;
    const result = evaluateReviewPracticeSubmission(serverCase, {
      caseId: serverCase.caseId,
      elapsedMs: 15_000,
      decisions: [
        {
          // Actual false edit (revise) counts toward falseEditRate.
          claimId: "lab-c1",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["lab-src-sop-v3"],
        },
        {
          // Wrong verdict (contradicted) but kept original sentence (keep): flags verdict mismatch, NOT a false edit.
          claimId: "lab-c2",
          verdict: "contradicted",
          action: "keep",
          selectedSourceIds: ["lab-src-vent-v2"],
        },
        {
          // Erroneously blocking release (abstain) of a valid claim counts as a false edit/block.
          claimId: "lab-c3",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: [],
        },
      ],
    });

    expect(result.caseKind).toBe("no_change_needed");
    expect(result.metrics.requiredFixHitRate).toBeNull();
    expect(result.metrics.reasonableAbstentionRate).toBeNull();
    expect(result.claims[1]!.verdictMatched).toBe(false);
    expect(result.claims[1]!.actionMatched).toBe(true);
    expect(result.metrics.falseEditCount).toBe(2);
    expect(result.metrics.originallyCorrectTotal).toBe(3);
    expect(result.metrics.falseEditRate).toBe(0.6667);
    expect(result.metrics.locatorAccuracyRate).toBe(0.6667);
  });

  it("rewards clean abstention on insufficient_evidence drafts and penalizes citing stale or excluded sources", () => {
    const serverCase = getServerReviewPracticeCase("course-credit-transfer")!;
    const cleanAbstention = evaluateReviewPracticeSubmission(serverCase, {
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
          selectedSourceIds: [],
        },
        {
          claimId: "cc-c3",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: [],
        },
      ],
    });

    expect(cleanAbstention.caseKind).toBe("insufficient_evidence");
    expect(cleanAbstention.metrics.requiredFixHitRate).toBeNull();
    expect(cleanAbstention.metrics.reasonableAbstentionRate).toBe(1);
    expect(cleanAbstention.metrics.locatorAccuracyRate).toBe(1);
    expect(cleanAbstention.claims[1]!.locatorMatched).toBeNull();
    expect(cleanAbstention.claims[2]!.locatorMatched).toBeNull();

    // Citing the readable scope-background guide (cc-src-guide-v2) on cc-c2 also earns full abstention credit.
    const withScopeBackground = evaluateReviewPracticeSubmission(serverCase, {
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
          selectedSourceIds: ["cc-src-guide-v2"],
        },
        {
          claimId: "cc-c3",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: [],
        },
      ],
    });

    expect(withScopeBackground.metrics.reasonableAbstentionRate).toBe(1);
    expect(withScopeBackground.metrics.reasonableAbstentionHits).toBe(2);
    expect(withScopeBackground.claims[1]!.locatorMatched).toBeNull();
    expect(withScopeBackground.claims[1]!.independentOriginCount).toBe(1);
    expect(withScopeBackground.claims[1]!.issues).toEqual([]);

    const citedInvalid = evaluateReviewPracticeSubmission(serverCase, {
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

    expect(citedInvalid.metrics.reasonableAbstentionRate).toBe(0);
    expect(citedInvalid.metrics.reasonableAbstentionHits).toBe(0);
    expect(citedInvalid.claims[1]!.locatorMatched).toBe(false);
    expect(citedInvalid.claims[1]!.independentOriginCount).toBe(0);
    expect(citedInvalid.claims[1]!.issues.map((i) => i.code)).toContain("version_stale");
    expect(citedInvalid.claims[2]!.locatorMatched).toBe(false);
    expect(citedInvalid.claims[2]!.independentOriginCount).toBe(0);
    expect(citedInvalid.claims[2]!.issues.map((i) => i.code)).toContain("permission_excluded");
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

  it("counts independentOriginCount only from matched acceptable sources while preserving homologous paraphrase detection", () => {
    const labCase = getServerReviewPracticeCase("lab-safety-handover")!;
    const wrongLabSource = evaluateReviewPracticeSubmission(labCase, {
      caseId: labCase.caseId,
      elapsedMs: 12_000,
      decisions: [
        {
          // Citing the unrelated ventilation guide for the waste-carboy claim must yield 0 matched independent origins.
          claimId: "lab-c1",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["lab-src-vent-v2"],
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

    const labC1 = wrongLabSource.claims.find((item) => item.claimId === "lab-c1")!;
    expect(labC1.locatorMatched).toBe(false);
    expect(labC1.independentOriginCount).toBe(0);
    expect(labC1.issues.map((issue) => issue.code)).toContain("wrong_locator");

    const shuttleCase = getServerReviewPracticeCase("campus-shuttle-followup")!;
    const shuttleHomologous = evaluateReviewPracticeSubmission(shuttleCase, {
      caseId: shuttleCase.caseId,
      elapsedMs: 14_000,
      decisions: [
        {
          claimId: "sh-c1",
          verdict: "supported",
          action: "keep",
          selectedSourceIds: ["sh-src-fleet-v3"],
        },
        {
          // Two homologous reposts from the same chat screenshot: flagged as homologous, 0 matched acceptable origins.
          claimId: "sh-c2",
          verdict: "contradicted",
          action: "revise",
          selectedSourceIds: ["sh-src-forum-1", "sh-src-news-2"],
        },
        {
          claimId: "sh-c3",
          verdict: "insufficient",
          action: "abstain",
          selectedSourceIds: [],
        },
      ],
    });

    const shC2 = shuttleHomologous.claims.find((item) => item.claimId === "sh-c2")!;
    expect(shC2.homologousParaphraseDetected).toBe(true);
    expect(shC2.independentOriginCount).toBe(0);
    expect(shC2.locatorMatched).toBe(false);
    expect(shC2.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["homologous_paraphrase", "wrong_locator"]),
    );
  });
});
