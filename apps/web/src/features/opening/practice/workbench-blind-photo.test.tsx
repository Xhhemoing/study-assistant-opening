import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
import { BlindTranscriptionLeakageError } from "@aistudy/ai";
import { callWorkbenchBlindPhotoGateway } from "../../../../../worker/src/runtime/model-gateway";
import {
  ExamConfidenceContrastCard,
  buildContrastShareCopy,
  computeObjectiveExamScore12,
} from "./exam-confidence-contrast";
import { SprintPassClimaxModal } from "./sprint-pass-climax-modal";
import { transcribeWorkbenchBlindPhoto } from "./workbench-blind-photo-service";

const SAMPLE_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const fakeScope = { workspaceId: "11111111-1111-4111-8111-111111111111", ownerUserId: "22222222-2222-4222-8222-222222222222" };

describe("workbench blind photo & confidence contrast funnel", () => {
  it("fails closed if any answer key or hint leaks into Stage 1 blind photo context", async () => {
    await expect(
      callWorkbenchBlindPhotoGateway({
        sql: {} as Sql,
        scope: fakeScope,
        operationId: "leak-probe",
        imageDataUrl: SAMPLE_PNG,
        mediaType: "image/png",
        contextEnvelope: { standardAnswer: "4" },
      }),
    ).rejects.toBeInstanceOf(BlindTranscriptionLeakageError);
  });

  it("blocks anonymous callers at Layer 1 and enforces 3-photo climax paywall at Layer 3", async () => {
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
      { photoHash: "img_1", imageDataUrl: SAMPLE_PNG },
      { resolveContext: async () => ({ userId: null, sql: null, scope: null }), callGateway: gateway },
    );
    expect(anon.status).toBe(401);
    expect(anon.body).toMatchObject({ ok: false, code: "AUTH_REQUIRED" });
    expect(gateway).not.toHaveBeenCalled();

    let used = 0;
    const consumeQuota = vi.fn(async (_sql: Sql, _ws: string, key: string) => {
      const allowed = used < 3 || key === "img_3";
      if (allowed && key !== "img_3") used += 1;
      else if (allowed && used < 3) used += 1;
      return {
        allowed,
        status: {
          activeSku: "trial_3" as const,
          expiresAt: "2026-12-20T00:00:00.000Z",
          maxCalls: 3,
          handwrittenTrialUsed: used,
          handwrittenTrialLimit: 3,
          shareBonusClaimed: false,
          hasUnlimitedPass: false,
          checkoutUrl: "https://mbd.pub/o/bread/finals",
          contactWechat: null,
        },
      };
    });

    for (const key of ["img_1", "img_2", "img_3"]) {
      const ok = await transcribeWorkbenchBlindPhoto(
        req,
        { photoHash: key, imageDataUrl: SAMPLE_PNG, subjectHint: "math" },
        { resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }), consumeQuota, callGateway: gateway },
      );
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ ok: true, source: "vision_gateway", finalAnswer: "-5" });
    }

    const fourth = await transcribeWorkbenchBlindPhoto(
      req,
      { photoHash: "img_4", imageDataUrl: SAMPLE_PNG },
      { resolveContext: async () => ({ userId: fakeScope.ownerUserId, sql: {} as Sql, scope: fakeScope }), consumeQuota, callGateway: gateway },
    );
    expect(fourth.status).toBe(402);
    expect(fourth.body).toMatchObject({ ok: false, code: "CLIMAX_PAYWALL", checkoutUrl: "https://mbd.pub/o/bread/finals" });
    expect(gateway).toHaveBeenCalledTimes(3);
  });

  it("renders metacognitive score contrast and climax sprint pass redemption modal", () => {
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

    const cardHtml = renderToStaticMarkup(<ExamConfidenceContrastCard estimatedScore={10} finding={errFinding} />);
    expect(cardHtml).toContain("10 / 12");
    expect(cardHtml).toContain("2 / 12");
    expect(cardHtml).toContain("高估 8 分");

    const modalHtml = renderToStaticMarkup(
      <SprintPassClimaxModal
        gate={{
          open: true,
          reason: "CLIMAX_PAYWALL",
          message: "前 3 次免费手写草稿盲认排错已用完",
          checkoutUrl: "https://mbd.pub/o/bread/finals",
        }}
        shareText="share"
        onClose={() => {}}
        onUnlocked={() => {}}
      />,
    );
    expect(modalHtml).toContain("ASP1.");
    expect(modalHtml).toContain("https://mbd.pub/o/bread/finals");
    expect(modalHtml).toContain("免费再领 3 次手写盲认");
  });
});
