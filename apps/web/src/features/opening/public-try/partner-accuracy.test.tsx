// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { POST } from "../../../app/api/opening/public-try/cohort/route";
import { resolveGauntletPack } from "./challenges";
import { PartnerGauntletSheet } from "./partner-gauntlet-sheet";
import { getCohortReportSummary, resetCohortStoreForTests, resolvePartnerProfile } from "./partner-cohort";

vi.mock("../share/poster", () => ({ buildWechatPosterPngDataUrl: () => "" }));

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
    expect(desktop).toEqual(["today", "explore", "review", "library", "agent"].map(tab => `/try?studio=1&tab=${tab}&lang=en`));
    expect(host.querySelector('a[href="/try?studio=1&lang=en"]')).not.toBeNull();
  } finally {
    act(() => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});
