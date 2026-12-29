// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { POST } from "../../../app/api/opening/public-try/cohort/route";
import { resolveGauntletPack } from "./challenges";
import { PartnerGauntletSheet } from "./partner-gauntlet-sheet";
import { countTryStage, getCohortReportSummary, getTryFunnelSummary, recordCoverageGaps, resetCohortStoreForTests, resolvePartnerProfile } from "./partner-cohort";

vi.mock("../share/poster", () => ({ buildWechatPosterPngDataUrl: () => "" }));

it.each([true, false])("distinguishes local grading from a cohort receipt (accepted=%s)", async accepted => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const ref = "club_408receiptqa";
  resetCohortStoreForTests();
  const send = vi.fn(async (path: string, init: RequestInit) =>
    accepted ? POST(new Request("https://example.test" + path, init)) : Response.json({ ok: false }));
  vi.stubGlobal("fetch", send);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PartnerGauntletSheet entry="/login" partner={resolvePartnerProfile(ref)} />));
    for (const key of ["step", "reason"]) act(() => host.querySelector<HTMLInputElement>(`input[name="gauntlet-${key}"][value="${key === "step" ? 2 : 1}"]`)!.click());
    expect(send).not.toHaveBeenCalled();
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("看这题死在哪"))!.click());
    expect(host.textContent).toContain("120ns");
    expect(send).toHaveBeenCalledTimes(1);
    expect(getCohortReportSummary(ref).questionStats).toMatchObject(accepted ? [{ challengeId: "os_vm_tlb", attempts: 1, trappedCount: 0 }] : []);
    expect(host.textContent?.includes("未确认计入")).toBe(!accepted);
    expect(send.mock.calls[0]![1].keepalive).toBe(true);
  } finally {
    act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); resetCohortStoreForTests();
  }
});

it.each(["math_finals", "cs408_finals"] as const)("%s cannot reward one repeated reason position", async pack => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PartnerGauntletSheet entry="/login" partner={resolvePartnerProfile(null, pack)} />));
    const positions = new Set<number>();
    const click = (label: string) => act(() => { Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes(label))!.click(); });
    for (const [i, q] of resolveGauntletPack(pack).items.entries()) {
      const select = (key: string, target: number) => {
        const radios = Array.from(host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-' + key + '"]'));
        const pos = radios.findIndex(r => r.value === String(target));
        if (key === "reason") {
          expect(radios[pos]!.parentElement?.textContent).toContain(q.reasons[target]);
          positions.add(pos);
        }
        act(() => radios[pos]!.click());
      };
      select("step", q.brokenStep);
      select("reason", q.correctReason);
      click("看这题死在哪");
      if (i < 2) click("下一题");
    }
    expect(host.textContent).toContain("3 / 3 题");
    expect(positions.size).toBe(3);
  } finally {
    act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

async function attempt(key: string, challengeId: string, packId = "math_finals") {
  const payload = { kind: "attempt", ref: "club_math", clientKey: key, challengeId, packId, step: 0, reason: 0 };
  return (await POST(new Request("https://example.test/api/opening/public-try/cohort", { method: "POST", body: JSON.stringify(payload) }))).status;
}

it("deduplicates visitors, authenticated redemptions and paywall views independently", async () => {
  resetCohortStoreForTests();
  const send = (stage: string) => POST(new Request("https://example.test/api/opening/public-try/cohort",
    { method: "POST", body: JSON.stringify({ kind: "visit", stage, clientKey: "visitor0001" }) }));
  await send("opened"); await send("opened"); await send("imported");
  expect((await send("paid")).status).toBe(400);
  for (const q of resolveGauntletPack("math_finals").items) await attempt("visitor0001", q.id);
  countTryStage("paywall", "one"); countTryStage("paywall", "one");
  countTryStage("paid", "two");
  expect(getTryFunnelSummary().distinct.paidAfterWall).toBeUndefined();
  countTryStage("paid", "one");
  expect(getTryFunnelSummary()).toMatchObject({ distinct: { opened: 1, started: 1, completed: 1, finishedOrImported: 1,
    paid: 2, paidAfterWall: 1, paywall: 1 }, events: { opened: 2, paywall: 2 } });
});

it("counts existing signed-in importers without inventing a pass redemption", () => {
  resetCohortStoreForTests();
  recordCoverageGaps("existing-user", [{ interactionKind: "self_check", oracleFamily: "pv" }]);
  expect(getTryFunnelSummary().distinct).toEqual({ importer: 1, "selfCheck:pv": 1 });
});

it("keeps the first 50 activated importing workspaces and never derives a topic from the raw question", () => {
  resetCohortStoreForTests();
  const item = { interactionKind: "self_check", oracleFamily: "pv", prompt: "never-store-this-text" } as const;
  for (let i = 0; i < 51; i++) {
    countTryStage("activated", "w" + i);
    if (i === 49) expect(getTryFunnelSummary().topGaps).toBeNull();
    recordCoverageGaps("w" + i, [item, item]);
  }
  const summary = getTryFunnelSummary();
  expect(summary.topGaps).toEqual([["selfCheck:pv", 50]]);
  expect(JSON.stringify(summary)).not.toContain(item.prompt);
});

it("same totals, different anonymous completions", async () => {
  for (const [plays, expected] of [[[[3, 3], [1], [1]], 1], [[[3], [3], [1, 1]], 2]] as const) {
    resetCohortStoreForTests();
    for (const [i, rounds] of plays.entries()) for (const n of rounds) {
      for (const q of resolveGauntletPack("math_finals").items.slice(0, n)) expect(await attempt("visitor0" + i, q.id)).toBe(200);
    }
    expect(getCohortReportSummary("club_math")).toMatchObject({ uniqueVisitors: 3, totalAttempts: 8, completedVisitors: expected });
  }
});

it("does not combine packs or accept a mismatched challenge", async () => {
  resetCohortStoreForTests();
  expect(await attempt("testanon1", "os_vm_tlb")).toBe(400);
  for (const id of ["var_limit_deriv", "limit", "limit"]) expect(await attempt("testanon1", id)).toBe(200);
  expect(await attempt("testanon1", "tcp_ssthresh", "cs408_finals")).toBe(200);
  expect(getCohortReportSummary("club_math")).toMatchObject({ completedVisitors: 0, totalAttempts: 4 });
  expect(await attempt("testanon1", "equiv_sub")).toBe(200);
  expect(getCohortReportSummary("club_math")).toMatchObject({ completedVisitors: 1 });
});

it("PartnerGauntletSheet forwards locale=en to PublicTopBar menu and studio CTA links", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PartnerGauntletSheet entry="/register" partner={resolvePartnerProfile(null)} locale="en" />));
    const desktop = [...host.querySelectorAll('[data-testid="public-top-bar-menu"] a[href]')].map(a => a.getAttribute("href"));
    expect(desktop).toEqual(["today", "courses", "agent", "library", "review"].map(tab => `/opening/${tab}?lang=en`));
    expect(host.querySelector('a[href="/try?studio=1&lang=en"]')).not.toBeNull();
  } finally {
    act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});
