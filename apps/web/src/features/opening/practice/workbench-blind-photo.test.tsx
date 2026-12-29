import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { BlindTranscriptionLeakageError } from "@aistudy/ai";
import { callWorkbenchBlindPhotoGateway, parseBlindPhotoJsonPayload } from "../../../../../worker/src/runtime/model-gateway";
import { createWorkbenchProblem, extractVerifiedLedgerFact, verifyWorkbenchSubmission } from "./lf1-verifier-service";
import {
  ExamConfidenceContrastCard,
  buildContrastShareCopy,
  computeObjectiveExamScore12,
} from "./exam-confidence-contrast";
import { SprintPassClimaxModal } from "./sprint-pass-climax-modal";
import { clearBlindPhotoCacheForTests, transcribeWorkbenchBlindPhoto } from "./workbench-blind-photo-service";
import { workbenchAccountKey } from "./workbench-ledger-service";

const PNG_A = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const PNG_B = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_C = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mNk+M9QzwAEAAmGAYCF+yOnAAAAAElFTkSuQmCC";
const PNG_D = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEElEQVR42mP8z8AARAwMjDAGACWBAf9L8S8rAAAAAElFTkSuQmCC";
const fakeScope = { workspaceId: "11111111-1111-4111-8111-111111111111", ownerUserId: "22222222-2222-4222-8222-222222222222" };

describe("workbench blind photo & confidence contrast funnel", () => {
  beforeEach(() => clearBlindPhotoCacheForTests());

  it("fails closed if any answer key or hint leaks into Stage 1 blind photo context", async () => {
    await expect(
      callWorkbenchBlindPhotoGateway({
        sql: {} as Sql,
        scope: fakeScope,
        operationId: "leak-probe",
        imageDataUrl: PNG_A,
        mediaType: "image/png",
        contextEnvelope: { standardAnswer: "4" },
      }),
    ).rejects.toBeInstanceOf(BlindTranscriptionLeakageError);
  });

  it("enforces server image digest against spoofed photoHash, releases failed quota, and caps at 3 trials", async () => {
    const gateway = vi.fn().mockResolvedValue({
      steps: ["(x+2)(x-3)/(x+2)", "x-3"],
      finalAnswer: "-5",
      uncertainties: ["第 2 步负号请核对"],
      source: "vision_gateway" as const,
      firewallBlocked: false,
      blockedReason: null,
    });
    const req = new Request("http://localhost/api/opening/practice/workbench/blind-photo", { method: "POST" });

    const anon = await transcribeWorkbenchBlindPhoto(
      req,
      { photoHash: "spoof", imageDataUrl: PNG_A },
      { resolveContext: async () => ({ userId: null, sql: null, scope: null }), callGateway: gateway },
    );
    expect(anon.status).toBe(401);
    expect(gateway).not.toHaveBeenCalled();

    const slots = new Set<string>();
    const makeStatus = () => ({
      activeSku: "trial_3" as const,
      expiresAt: "2026-12-20T00:00:00.000Z",
      maxCalls: 3,
      handwrittenTrialUsed: slots.size,
      handwrittenTrialLimit: 3,
      shareBonusClaimed: false,
      hasUnlimitedPass: false,
      checkoutUrl: "https://mbd.pub/o/bread/finals",
      contactWechat: null,
    });
    const consumeQuota = vi.fn(async (_sql: Sql, _ws: string, key: string) => {
      if (slots.has(key)) return { allowed: true, newlyReserved: false, status: makeStatus() };
      if (slots.size >= 3) return { allowed: false, newlyReserved: false, status: makeStatus() };
      slots.add(key);
      return { allowed: true, newlyReserved: true, status: makeStatus() };
    });
    const releaseQuota = vi.fn(async (_sql: Sql, _ws: string, key: string) => {
      slots.delete(key);
    });

    // Provider outage releases the reserved slot so the learner loses 0 free trials
    gateway.mockResolvedValueOnce({
      steps: [],
      finalAnswer: "",
      uncertainties: [],
      source: "blocked" as const,
      firewallBlocked: false,
      blockedReason: "provider_unavailable" as const,
    });
    const unavailable = await transcribeWorkbenchBlindPhoto(
      req,
      { photoHash: "same_spoofed_hash", imageDataUrl: PNG_A },
      {
        resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }),
        consumeQuota,
        releaseQuota,
        inspectPass: async () => makeStatus(),
        callGateway: gateway,
      },
    );
    expect(slots.size).toBe(0);
    expect(unavailable.body).toMatchObject({ source: "manual_confirm_fallback", passStatus: { handwrittenTrialUsed: 0 } });

    // Even when client sends identical photoHash="same_spoofed_hash", 3 distinct images consume 3 distinct server digests
    for (const img of [PNG_A, PNG_B, PNG_C]) {
      const ok = await transcribeWorkbenchBlindPhoto(
        req,
        { photoHash: "same_spoofed_hash", imageDataUrl: img, subjectHint: "math" },
        {
          resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }),
          consumeQuota,
          releaseQuota,
          inspectPass: async () => makeStatus(),
          callGateway: gateway,
        },
      );
      expect(ok.status).toBe(200);
    }
    // Re-uploading PNG_A hits server cache without extra VLM call; 4th distinct PNG_D triggers 402 CLIMAX_PAYWALL
    await transcribeWorkbenchBlindPhoto(
      req,
      { photoHash: "same_spoofed_hash", imageDataUrl: PNG_A, subjectHint: "math" },
      {
        resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }),
        consumeQuota,
        releaseQuota,
        inspectPass: async () => makeStatus(),
        callGateway: gateway,
      },
    );
    const fourth = await transcribeWorkbenchBlindPhoto(
      req,
      { photoHash: "same_spoofed_hash", imageDataUrl: PNG_D },
      {
        resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }),
        consumeQuota,
        releaseQuota,
        callGateway: gateway,
      },
    );
    expect(fourth.status).toBe(402);
    expect(fourth.body).toMatchObject({ ok: false, code: "CLIMAX_PAYWALL" });
    expect(gateway).toHaveBeenCalledTimes(4); // 1 failed + 3 distinct photos (cache hit skipped VLM)
  });

  it("keeps the original line data only for aligned, non-overlapping image crops", () => {
    const parse = (stepBoxes: number[][]) => parseBlindPhotoJsonPayload(JSON.stringify({ steps: ["x-3", "x+2"], stepBoxes }));
    expect(parse([[0, 10, 200, 30], [12, 40, 90, 70]])?.stepBoxes?.[1]).toEqual({ x0: 12, x1: 90, y0: 40, y1: 70 });
    expect(parse([[0, 10, 200, 50], [12, 40, 90, 70]])?.stepBoxes).toBeUndefined();
    expect(parse([[0, 10, 200, 30]])?.stepBoxes).toBeUndefined();
  });
  it("requires a signed first reading for this workspace, no changes, no exposure and a valid derivation", async () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2", ledgerOwner: workbenchAccountKey(fakeScope) });
    const status = { activeSku: "trial_3" as const, expiresAt: null, maxCalls: 3, handwrittenTrialUsed: 1, handwrittenTrialLimit: 3,
      shareBonusClaimed: false, hasUnlimitedPass: false, checkoutUrl: null, contactWechat: null };
    const result = await transcribeWorkbenchBlindPhoto(new Request("http://localhost"), { sessionToken: env.sessionToken, imageDataUrl: PNG_A }, {
      resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }),
      consumeQuota: async () => ({ allowed: true, newlyReserved: true, status }), inspectPass: async () => status,
      callGateway: async () => ({ source: "vision_gateway", steps: ["x+2"], finalAnswer: "5", uncertainties: [], firewallBlocked: false, blockedReason: null }),
    });
    if (!result.body.ok || !result.body.firstRead) throw new Error("Missing photo attestation");
    const { image, token } = result.body.firstRead;
    const check = (steps: string[], workspace = fakeScope.workspaceId, exposed = false) => {
      const { finding } = verifyWorkbenchSubmission({ sessionToken: token, customPhotoHash: image, photoWorkspaceId: workspace,
        draftMode: "paper", steps, limitValue: "5", serverExposedCheck: () => exposed });
      return finding.kind === "valid" ? finding.mark : finding.kind;
    };
    expect(check(["x+2"])).toBe("●");
    expect(check(["2+x"])).toBe("○");
    expect(check(["x+2"], "other")).toBe("○");
    expect(check(["x+2"], fakeScope.workspaceId, true)).toBe("○");
    expect(check(["x-2"])).toBe("first-error");
  });
  it("caps photo-assisted valid submissions at ○ for 48h retest and renders contrast card + climax modal", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const photoValid = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "paper",
      customPhotoHash: "user-photo-sha",
      steps: ["x + 2"],
      limitValue: "5",
    });
    expect(photoValid.finding.kind === "valid" && photoValid.finding.mark).toBe("○");
    expect(extractVerifiedLedgerFact(photoValid, { customPhotoHash: "user-photo-sha" })?.assisted).toBe(true);

    const errFinding = {
      kind: "first-error" as const,
      overlayMode: "step-list" as const,
      firstStepNumber: 1,
      dependentStepNumbers: [2],
      additionalErrorCount: 0,
      title: "第 1 步不等价",
      plainReason: "换元未同步翻转上下限",
      elapsedMs: 1.2,
      rows: [],
      anchor: { kind: "step_row" as const, rowIndex: 0 },
      blocksSolidMastery: true as const,
      preservesIndependentEligibility: false as const,
      devDetail: "test",
    };
    expect(computeObjectiveExamScore12(errFinding).actualScore).toBe(2);
    expect(buildContrastShareCopy({ estimatedScore: 10, finding: errFinding })).toContain("10/12");
    expect(renderToStaticMarkup(<ExamConfidenceContrastCard estimatedScore={10} finding={errFinding} />)).toContain("高估 8 分");
    expect(
      renderToStaticMarkup(
        <SprintPassClimaxModal
          gate={{ open: true, reason: "CLIMAX_PAYWALL", message: "额度已用完", checkoutUrl: "https://mbd.pub/o/bread/finals" }}
          shareText="share"
          onClose={() => {}}
          onUnlocked={() => {}}
        />,
      ),
    ).toContain("免费再领 3 次手写盲认");
  });
});
