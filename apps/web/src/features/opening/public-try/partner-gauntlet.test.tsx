// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCohortApi, POST as postCohortApi } from "../../../app/api/opening/public-try/cohort/route";
import PublicTryPage from "../../../app/try/page";
import { checkMath1AiRateLimit, resetMath1AiRateLimiterForTests } from "../practice/math1-cloud-service";
import { getPrimarySourcesForAtom } from "../practice/studio-primary-sources";
import {
  getCohortReportSummary,
  recordCohortAttempt,
  recordCohortCtaClick,
  resetCohortStoreForTests,
  resolvePartnerProfile,
} from "./partner-cohort";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  resetCohortStoreForTests();
  resetMath1AiRateLimiterForTests();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("WeChat 3-question partner gauntlet & 4 commercialization cuts", () => {
  it("Cut 1 & 2: renders pure-Chinese 3-question gauntlet on bare /try instead of heavy workbench, progresses 3 items, and emits a WeChat PNG poster", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const fillText = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      font: "",
      fillRect: vi.fn(),
      fillText,
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==");

    // Prototype-chain query values (?pack=toString / ?ref=constructor) must never crash SSR
    const pageEl = await PublicTryPage({ searchParams: Promise.resolve({ pack: "toString", ref: "constructor" }) });
    await act(async () => {
      root.render(pageEl);
    });

    expect(host.textContent).toContain("第 1 / 3 题");
    expect(host.textContent).not.toContain("0.15");
    expect(host.textContent).not.toContain("原卷限时 60 分钟");

    for (let idx = 0; idx < 3; idx += 1) {
      const stepRadio = host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-step"]')[2]!;
      const reasonRadio = host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-reason"]')[0]!;
      act(() => stepRadio.click());
      act(() => reasonRadio.click());
      const checkBtn = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("看这题死在哪"))!;
      act(() => checkBtn.click());
      if (idx < 2) {
        const nextBtn = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("下一题"))!;
        act(() => nextBtn.click());
      }
    }

    expect(host.textContent).toContain("3 题排雷体检单");
    const img = host.querySelector<HTMLImageElement>('[data-testid="wechat-poster-png"]');
    expect(img).toBeTruthy();
    expect(fillText).toHaveBeenCalledWith(expect.stringContaining("3 题排雷体检单"), 72, 196);
  });

  it("Cut 3: swaps AIstudy header & /login hijack for teacher WeChat lead CTA on ?ref=partner, while keeping campus club mode ad-free and aggregating cohort stats", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.stubEnv(
      "OPENING_PARTNER_REFS_JSON",
      JSON.stringify({
        wang27: {
          mode: "teacher",
          brandTitle: "王老师高数 · 27考研寒假摸底",
          teacherName: "王老师",
          wechatId: "wang_math27",
          ctaLabel: "免费领这 3 题满分避坑讲义（加王老师微信）",
          packId: "math_finals",
        },
      }),
    );

    const club = resolvePartnerProfile("club_math");
    expect(club.mode).toBe("club");
    expect(club.wechatId).toBeNull();

    recordCohortAttempt({ ref: "wang27", packId: "math_finals", challengeId: "limit", step: 1, reason: 1, stepCorrect: false, reasonCorrect: false, visitorKey: "v1" });
    // Step right (2), reason wrong (1): trappedCount increments, but topWrongStep stays 1 (not polluted by correct step 2)
    recordCohortAttempt({ ref: "wang27", packId: "math_finals", challengeId: "limit", step: 2, reason: 1, stepCorrect: true, reasonCorrect: false, visitorKey: "v3" });
    recordCohortAttempt({ ref: "wang27", packId: "math_finals", challengeId: "limit", step: 2, reason: 0, stepCorrect: true, reasonCorrect: true, visitorKey: "v2" });
    recordCohortCtaClick({ ref: "wang27", visitorKey: "v1" });

    const summary = getCohortReportSummary("wang27");
    expect(summary.uniqueVisitors).toBe(3);
    expect(summary.ctaClicks).toBe(1);
    const limitStat = summary.questionStats.find(q => q.challengeId === "limit")!;
    expect(limitStat.trapRatePct).toBe(67);
    expect(limitStat.topWrongStep).toBe(1);

    const reportEl = await PublicTryPage({ searchParams: Promise.resolve({ ref: "wang27", view: "report" }) });
    await act(async () => {
      root.render(reportEl);
    });
    expect(host.textContent).toContain("王老师高数 · 27考研寒假摸底");
    expect(host.textContent).toContain("67%");
    expect(host.querySelector('a[href^="/login"]')).toBeNull();
  });

  it("Cut 4: caps anonymous AI tutor asks at 3/day per visitor cookie+IP and excludes non-commercial OSTEP sources in commercial partner mode", () => {
    const reqA = new Request("https://example.com/api/opening/practice/math1-exam", {
      headers: { "x-forwarded-for": "203.0.113.9", cookie: "aistudy_wb_learner=stu_alpha_01" },
    });
    const reqBOnSameCampusNat = new Request("https://example.com/api/opening/practice/math1-exam", {
      headers: { "x-forwarded-for": "203.0.113.9", cookie: "aistudy_wb_learner=stu_beta_02" },
    });

    expect(checkMath1AiRateLimit(reqA, null, 1_000).allowed).toBe(true);
    expect(checkMath1AiRateLimit(reqA, null, 2_000).allowed).toBe(true);
    expect(checkMath1AiRateLimit(reqA, null, 3_000).allowed).toBe(true);
    const fourth = checkMath1AiRateLimit(reqA, null, 4_000);
    expect(fourth.allowed).toBe(false);
    expect(fourth.reason).toContain("上限");

    // Different student on the same campus Wi-Fi NAT IP still gets their own 3 free asks
    expect(checkMath1AiRateLimit(reqBOnSameCampusNat, null, 5_000).allowed).toBe(true);
    // Single-IP attacker rotating forged random cookies hits the per-IP 10-minute ceiling (9)
    let allowedRotations = 0;
    for (let idx = 0; idx < 12; idx += 1) {
      const forged = new Request("https://example.com/api/opening/practice/math1-exam", {
        headers: { "x-forwarded-for": "203.0.113.9", cookie: `aistudy_wb_learner=forged_${idx}_token` },
      });
      if (checkMath1AiRateLimit(forged, null, 6_000 + idx).allowed) allowedRotations += 1;
    }
    expect(allowedRotations).toBeLessThanOrEqual(5);
    const spoofedXffBehindNginx = new Request("https://example.com/api/opening/practice/math1-exam", {
      headers: {
        "x-real-ip": "203.0.113.9",
        "x-forwarded-for": "198.51.100.250",
        cookie: "aistudy_wb_learner=fresh_spoof_cookie",
      },
    });
    expect(checkMath1AiRateLimit(spoofedXffBehindNginx, null, 7_000).allowed).toBe(false);

    vi.stubEnv("OPENING_COMMERCIAL_PARTNER_MODE", "1");
    const commercialSources = getPrimarySourcesForAtom("408.os.mem");
    expect(commercialSources.some(s => s.sourceTitle.includes("OSTEP"))).toBe(false);
  });

  it("Counterexample & trust boundary: cohort API rejects PII fields and path-traversal refs with 400 and zero state pollution", async () => {
    const piiAttempt = new Request("https://example.com/api/opening/public-try/cohort", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "attempt",
        ref: "club_math",
        packId: "math_finals",
        challengeId: "limit",
        step: 1,
        reason: 0,
        phone: "13800138000",
      }),
    });
    expect((await postCohortApi(piiAttempt)).status).toBe(400);

    const traversalAttempt = new Request("https://example.com/api/opening/public-try/cohort", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "cta_click", ref: "../../etc/passwd" }),
    });
    expect((await postCohortApi(traversalAttempt)).status).toBe(400);

    const unregisteredDosAttempt = new Request("https://example.com/api/opening/public-try/cohort", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "cta_click", ref: "random_unregistered_spam_999" }),
    });
    expect((await postCohortApi(unregisteredDosAttempt)).status).toBe(400);
    expect(getCohortReportSummary("club_math").uniqueVisitors).toBe(0);

    const cleanAttempt = new Request("https://example.com/api/opening/public-try/cohort", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "aistudy_wb_learner=anon_stu_7" },
      body: JSON.stringify({
        kind: "attempt",
        ref: "club_math",
        packId: "math_finals",
        challengeId: "equiv_sub",
        step: 2,
        reason: 1,
      }),
    });
    expect((await postCohortApi(cleanAttempt)).status).toBe(200);
    const getRes = await getCohortApi(new Request("https://example.com/api/opening/public-try/cohort?ref=club_math"));
    expect(getRes.status).toBe(200);
    const payload = (await getRes.json()) as { summary: { uniqueVisitors: number; totalAttempts: number } };
    expect(payload.summary).toMatchObject({ uniqueVisitors: 1, totalAttempts: 1 });
  });
});
