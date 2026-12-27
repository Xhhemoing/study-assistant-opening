// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCohortApi, POST as postCohortApi } from "../../../app/api/opening/public-try/cohort/route";
import PublicTryPage from "../../../app/try/page";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { Math1CompiledPackPanel, Math1ImportedRetests } from "../practice/math1/math1-compiled-pack-panel";
import { POST as examPost } from "../../../app/api/opening/practice/math1-exam/route";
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
  it("keeps the graded choice separate from a changed selection across reopen", async () => {
    window.localStorage.clear();
    const url = "http://local/api/opening/practice/math1-exam";
    const body = JSON.stringify({ action: "adapt_material", rawText: "4. Pick the even number ( B )\nA. 13\nB. 24\nC. 31" });
    const { publicPack: pack, vaultToken } = await (await examPost(new Request(url, { method: "POST", body }))).json();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => examPost(new Request(url, init)));
    const panel = <Math1CompiledPackPanel locale="en" pack={pack} vaultToken={vaultToken} onClose={vi.fn()} />;
    const pick = (i: number) => act(() => host.querySelectorAll<HTMLButtonElement>('[role="radio"]')[i]!.click());
    const check = () => act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Check answer")!.click());
    const status = () => host.querySelector('article [role="status"]')?.textContent;
    await act(async () => root.render(panel));
    pick(1);
    await check();
    expect(status()).toContain("Correct for this practice attempt");
    pick(2);
    expect.soft(status()).toContain("The last result was for “B. 24”.");
    await act(async () => root.render(null));
    await act(async () => root.render(panel));
    expect(host.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe("C. 31");
    expect.soft(status()).toContain("The last result was for “B. 24”.");
    await check();
    expect(status()).toContain("Try again. The answer is still hidden.");
    expect(status()).not.toMatch(/Draft not checked|Correct for this practice attempt/);
  });

  it.each([false, true])("keeps both drafts and retests from two copies of one handout (temporary read failure: %s)", async failRead => {
    window.localStorage.clear();
    const url = "http://local/api/opening/practice/math1-exam";
    const body = JSON.stringify({ action: "adapt_material", rawText: "7. Compute 11 times 13.\n8. Solve 3x+5=17." });
    const { publicPack: pack, vaultToken } = await (await examPost(new Request(url, { method: "POST", body }))).json();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => examPost(new Request(url, init)));
    const view = <Math1CompiledPackPanel locale="en" pack={pack} vaultToken={vaultToken} onClose={vi.fn()} />;
    await act(async () => root.render(<>{view}{view}</>));
    const inputs = () => Array.from(host.querySelectorAll<HTMLInputElement>('article input[type="text"]'));
    const type = (idx: number, text: string) => act(() => {
      const field = inputs()[idx]!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const [i, value] of [[0, "143"], [3, "4"]] as const) {
      const input = inputs()[i]!;
      if (failRead && i === 3) {
        vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => { throw new DOMException("Unavailable", "SecurityError"); });
      }
      type(i, value);
      await act(async () => input.closest("article")!.querySelector("button")!.click());
      expect(input.closest("article")!.querySelector("time")).toBeTruthy();
    }
    const question = host.querySelector("article")!.textContent!;
    expect(question.split("Compute 11 times 13.")).toHaveLength(2);
    const firstDue = host.querySelector("time")!.getAttribute("data-due");
    if (failRead) {
      // Regrade the first question in the stale copy while storage is inaccessible.
      type(2, "143");
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
      const denied = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new DOMException("Unavailable", "SecurityError");
      });
      try {
        await act(async () => inputs()[2]!.closest("article")!.querySelector("button")!.click());
      } finally {
        denied.mockRestore();
      }
      const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button');
      expect(retry?.textContent).toBe("Retry save");
      const submissions = vi.mocked(globalThis.fetch).mock.calls.length;
      act(() => retry!.click());
      expect(globalThis.fetch).toHaveBeenCalledTimes(submissions);
      expect(host.querySelector('[role="alert"] button')).toBeNull();
      expect.soft(inputs()[2]!.closest("article")!.querySelector("time")!.getAttribute("data-due")).toBe(firstDue);
    }
    await act(async () => root.render(null));
    await act(async () => root.render(view));
    expect.soft(inputs().map(i => i.value)).toEqual(["143", "4"]);
    expect(host.querySelectorAll("time")).toHaveLength(2);
    expect(host.querySelector("time")!.getAttribute("data-due")).toBe(firstDue);
    type(0, "21");
    expect(inputs()[0]!.closest("article")!.querySelector('[role="status"]')?.textContent).toContain("Draft not checked. The last result was for “143”.");
  });

  it.each(["unaided", "revealed", "declared", "other tab"])("opens the paste field from an English summary and imports the current sanitized handout (%s)", async mode => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    const fillText = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillRect: vi.fn(), fillText,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,eA==");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => String(url).endsWith("/math1-exam")
      ? examPost(new Request("http://local/api/opening/practice/math1-exam", init))
      : Response.json({}));
    const play = async (params: Record<string, string>) => {
      const page = await PublicTryPage({ searchParams: Promise.resolve(params) });
      await act(async () => root.render(page));
    };
    const click = (label: string) => act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes(label))!.click());
    await play({ pack: "linalg_calculus", lang: "en" });
    for (let i = 0; i < 3; i++) {
      if (i) await click("Next question");
      await click("reveal without guessing");
    }
    const lines = fillText.mock.calls.map(([s]) => s).join(" ");
    expect.soft(lines).not.toMatch(/[\u4e00-\u9fff]/);
    expect.soft(lines).toContain("indeterminate form first.");
    const link = host.querySelector<HTMLAnchorElement>("section[aria-labelledby=gauntlet-final-heading] p a")!;
    await play(Object.fromEntries(new URL(link.href, "http://localhost").searchParams));
    const field = host.querySelector<HTMLTextAreaElement>('[data-testid="handout-practice"] textarea');
    expect(field).toBeTruthy();
    expect(host.querySelector('[data-testid="unified-studio-shell"], [data-testid="math1-sprint-workspace"]')).toBeNull();
    const paste = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    paste("Problem 6. Compute 6 times 7.\nAnswer: 42");
    await click("Preview questions");
    paste("Problem 9. Compute 11 times 13.\nAnswer: 143");
    expect(host.querySelector('[data-testid="math1-adaptation-result"]')).toBeNull();
    await click("Preview questions");
    expect(host.querySelector('[data-testid="math1-adaptation-result"]')?.textContent).toContain("1 question with variants");
    await click("Start practice");
    const panel = host.querySelector('[data-testid="math1-compiled-pack-panel"]');
    expect(panel?.textContent).toContain("11 times 13");
    expect(panel?.textContent).not.toMatch(/143|6 times 7/);
    const answer = panel!.querySelector<HTMLInputElement>('input[type="text"]')!;
    for (const value of ["14 3", "42", "143"]) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(answer, value);
        answer.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await click("Check answer");
      if (value === "14 3") {
        expect(panel!.querySelector('[role="alert"]')?.textContent).toContain("operator");
        expect(panel!.querySelector("time")).toBeNull();
      } else if (value === "42") expect(panel?.textContent).not.toContain("143");
      else expect(panel?.textContent).toContain("Correct for this practice attempt");
    }
    const clock = vi.spyOn(Date, "now");
    const firstDue = Number(panel!.querySelector("time")!.getAttribute("data-due"));
    clock.mockReturnValue(firstDue - 60000);
    await click("Check answer");
    await click("Practice a variant");
    const product = () => panel!.textContent!.match(/(\d+) × (\d+)/)!;
    const [firstPrompt, a, b] = product();
    expect(panel?.textContent).not.toMatch(/11 times 13|143/);
    const input = panel!.querySelector<HTMLInputElement>('input[type="text"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(Number(a) * Number(b)));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Check answer");
    expect(panel?.textContent).toContain("Correct for this practice attempt");
    await click("Back to my questions");
    expect(panel!.querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe("143");
    expect(panel!.querySelector("time")?.getAttribute("data-due")).toBe(String(firstDue));
    await act(async () => root.render(null));
    window.sessionStorage.clear();
    clock.mockReturnValue(firstDue);
    const leave = publishVerifiedSessionIdentity({ id: crypto.randomUUID(), workspaceId: crypto.randomUUID() });
    try {
      await act(async () => root.render(<Math1ImportedRetests locale="en" />));
      expect(host.textContent).not.toContain("Start 48-hour retest");
    } finally {
      await act(async () => root.render(null));
      leave();
    }
    await play({ studio: "1", lang: "en" });
    if (mode === "other tab") {
      await act(async () => root.render(<><Math1ImportedRetests locale="en" /><Math1ImportedRetests locale="en" /></>));
      await click("Start 48-hour retest");
    }
    await click("Start 48-hour retest");
    const panelNow = () => host.querySelector('[data-testid="math1-compiled-pack-panel"]')!;
    const restored = panelNow();
    expect(restored.textContent).toMatch(/\d+ × \d+/);
    expect(restored.textContent).not.toContain(firstPrompt);
    expect(restored.querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe("");
    expect(restored.textContent).not.toContain("Reference answer");
    const [, m, n] = restored.textContent!.match(/(\d+) × (\d+)/)!;
    const write = (value: string) => act(() => {
      const retestInput = panelNow().querySelector<HTMLInputElement>('input[type="text"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(retestInput, value);
      retestInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const solution = String(Number(m) * Number(n));
    if (mode !== "unaided") {
      const hint = () => panelNow().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      if (mode === "revealed" || mode === "other tab") {
        write("0");
        await click("Check answer");
        await click("Show the answer");
        expect(restored.textContent).toContain(solution);
        if (mode === "other tab") {
          const stale = host.querySelectorAll('[data-testid="math1-compiled-pack-panel"]')[1];
          await click("Back to practice");
          expect(panelNow()).toBe(stale);
          expect(hint().checked).toBe(false);
        }
      } else act(() => hint().click());
      write(solution);
      await click("Check answer");
      expect.soft(hint().disabled).toBe(true);
      expect.soft(panelNow().textContent).toContain("Correct with a hint.");
      await click(mode === "other tab" ? "Back to practice" : "Back to my questions");
      if (mode === "other tab") await act(async () => root.render(<Math1ImportedRetests key="fresh" locale="en" />));
      expect(host.textContent).toContain("Continue retest");
      await click("Continue retest");
      expect(panelNow().textContent).not.toContain("Reference answer");
      expect(panelNow().querySelector<HTMLInputElement>('input[type="text"]')?.value).not.toBe(solution);
      if (mode === "declared") {
        await click("Review last attempt");
        expect(panelNow().querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe(solution);
        expect(hint().disabled).toBe(true);
        await click("Hide answer and retry");
      } else await click("Try again");
      expect(panelNow().textContent).not.toContain("Reference answer");
      expect(panelNow().querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe("");
      expect(hint().checked).toBe(false);
    }
    write(solution);
    await click("Check answer");
    expect(panelNow().textContent).toContain("Correct for this practice attempt");
    await click(mode === "other tab" ? "Back to practice" : "Back to my questions");
    expect(host.textContent).not.toMatch(/Start 48-hour retest|Continue retest|Handout retests/);
  });

  it("Cut 1 & 2: renders pure-Chinese 3-question gauntlet on pack links without mounting the exam, progresses 3 items, and emits a WeChat PNG poster", async () => {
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
      await act(async () => checkBtn.click());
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
