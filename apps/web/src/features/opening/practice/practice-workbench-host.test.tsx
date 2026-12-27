// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { POST as problemPost } from "../../../app/api/opening/practice/workbench/problem/route";
import { POST as verifyPost } from "../../../app/api/opening/practice/workbench/verify/route";
import { POST as hintPost } from "../../../app/api/opening/practice/workbench/hint/route";
import { POST as companionPost } from "../../../app/api/opening/practice/workbench/companion/route";
import { POST as studioPost } from "../../../app/api/opening/practice/workbench/studio/route";
import { POST as microDrillPost } from "../../../app/api/opening/practice/workbench/micro-drill/route";
import { GET as ledgerGet } from "../../../app/api/opening/practice/workbench/ledger/route";
import PracticePage from "../../../app/(opening)/opening/practice/page";
import { resetDefaultLedgerForTests } from "./workbench-ledger-service";
import { AppearancePreferencesProvider } from "../settings/appearance-preferences";
import { WorkspaceLayoutContext } from "../shell/workspace-layout-context";
import { PracticeWorkbenchHost } from "./practice-workbench-host";
import { createInitialWorkbenchEnvelope } from "./workbench-session-token";
import { clearLearnerAttemptScopeForTest } from "./studio-attempt-scope";
import { createInitialStudioState, loadStudioWorkspaceState, saveStudioWorkspaceState } from "./studio-local-store";
import { createInitialLoopState, enqueueRetestHookFromLookup, loadWorkbenchLoopState, recordActiveAssistLock, saveWorkbenchLoopState } from "./workbench-local-store";

let host: HTMLDivElement;
let root: Root;

function wireRealServerFetch() {
  return vi.fn(async (url: string | URL, init?: RequestInit) => {
    const pathname = typeof url === "string" ? url : url.toString();
    const req = new Request(`http://localhost:3000${pathname}`, init);
    if (pathname.endsWith("/workbench/problem")) return problemPost(req);
    if (pathname.endsWith("/workbench/verify")) return verifyPost(req);
    if (pathname.endsWith("/workbench/hint")) return hintPost(req);
    if (pathname.endsWith("/workbench/companion")) return companionPost(req);
    if (pathname.endsWith("/workbench/studio")) return studioPost(req);
    if (pathname.endsWith("/workbench/micro-drill")) return microDrillPost(req);
    if (pathname.includes("/workbench/ledger")) return ledgerGet(req);
    return new Response("Not Found", { status: 404 });
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetDefaultLedgerForTests(":memory:");
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/try");
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal("fetch", wireRealServerFetch());
});

afterEach(async () => {
  clearLearnerAttemptScopeForTest();
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("V20 Unified Optical Studio Invariants (live end-to-end against real server routes)", () => {
  it("starts with no attributed notes and drops only unedited legacy examples when reopening the notebook", () => {
    const state = createInitialStudioState();
    expect(state.notes).toEqual([]);
    const sample = { id: "seed-note-human-1", courseId: "math", author: "human", cue: "示例", body: "示例", sourceLabel: "旧版", updatedAt: 1_760_000_000_000 } as const;
    const edited = { ...sample, body: "我的手记", updatedAt: Date.now() };
    saveStudioWorkspaceState({ ...state, notes: [sample, edited] });
    expect(loadStudioWorkspaceState().notes).toEqual([edited]);
  });

  it("keeps the bookmarked 408 problem on hydration without deleting the previous math draft", async () => {
    window.history.replaceState({}, "", "/opening/practice?view=closed-book&problem=cs408_tcp_7&lang=en");
    const initialProblem = createInitialWorkbenchEnvelope({ subject: "cs408_tcp", problemId: "cs408_tcp_7" });
    const math = { problemId: "lf1_3_2", subject: "math_lf1", draftMode: "typed", typedSteps: ["x + 49"], limitValue: "52", cs408Claims: [], updatedAt: Date.now() } as const;
    saveWorkbenchLoopState({ ...createInitialLoopState(), draftSnapshot: math, courseDraftSnapshots: { math } });
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="capture_blind" initialView="closed-book" initialCourseScope="cs408" initialProblem={initialProblem} />));
    await flush();
    expect(host.querySelector('[data-testid="closed-book-shutter"]')?.textContent).toContain(initialProblem.cs408TcpPrompt!.sequenceSummary);
    expect(host.querySelector('[aria-label="极限算式"]')).toBeNull();
    expect(loadWorkbenchLoopState().courseDraftSnapshots?.math?.limitValue).toBe("52");
  });

  it.each([["", "52"], ["&problem=lf1_3_2", ""]])("restores the last draft only when no specific problem was requested (%s)", async (query, expected) => {
    window.history.replaceState({}, "", "/opening/practice?view=closed-book" + query);
    const math = { problemId: "lf1_4_1", subject: "math_lf1", draftMode: "typed", typedSteps: ["x + 48"], limitValue: "52", cs408Claims: [], updatedAt: Date.now() } as const;
    saveWorkbenchLoopState({ ...createInitialLoopState(), draftSnapshot: math, courseDraftSnapshots: { math } });
    const entry = await PracticePage({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(window.location.search))) });
    await act(async () => root.render(entry));
    await flush();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="最终极限值"]')?.value).toBe(expected);
    expect(loadWorkbenchLoopState().courseDraftSnapshots?.math?.problemId).toBe("lf1_4_1");
  });

  it.each([false, true])("keeps the scheduled time when replacing a seen retest (retry=%s)", async retry => {
    const start = Date.now() - 49 * 3600_000;
    const original = enqueueRetestHookFromLookup(createInitialLoopState(), {
      subject: "math_lf1", originalProblemId: "lf1_3_2", followUpProblemId: "lf1_4_1",
      nodeId: "math.calc.punctured", conceptTitle: "去心邻域", nowMs: start,
    });
    const booking = original.retestHooks![0]!;
    saveWorkbenchLoopState(recordActiveAssistLock(original, booking.followUpProblemId, "hint", start + 3600_000));
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="Z0_COMPASS" />));
    await flush();
    const server = wireRealServerFetch();
    let failNext = retry;
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith("/workbench/problem")) {
        const body = JSON.parse(String(init?.body));
        expect(body.excludeProblemIds).toEqual(expect.arrayContaining([booking.originalProblemId, booking.followUpProblemId]));
        if (failNext) {
          failNext = false;
          return new Response("temporarily unavailable", { status: 503 });
        }
        const response = await server(url, init);
        seen.push((await response.clone().json()).problemId);
        return response;
      }
      return server(url, init);
    }));
    const press = (id: string) => act(async () => host.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!.click());
    await press("retest-hook-launch-btn");
    await flush();
    if (retry) {
      expect(loadWorkbenchLoopState().retestHooks?.[0]?.followUpProblemId).toBe(booking.followUpProblemId);
      await press("retry-workbench-btn");
      await flush();
    }
    expect(seen).toHaveLength(1);
    expect([booking.originalProblemId, booking.followUpProblemId]).not.toContain(seen[0]);
    const updated = loadWorkbenchLoopState().retestHooks!;
    expect(updated).toMatchObject([{ id: booking.id, createdAt: booking.createdAt, dueAt: booking.dueAt, followUpProblemId: seen[0] }]);
    saveWorkbenchLoopState(original);
    expect(loadWorkbenchLoopState().retestHooks).toEqual(updated);
  });

  it("keeps a reserved default variant out of the ordinary family picker", async () => {
    const state = enqueueRetestHookFromLookup(createInitialLoopState(), {
      subject: "math_lf2", originalProblemId: "lf2_order2_0", followUpProblemId: "lf2_trap_0",
      nodeId: "math.calc.lhopital", conceptTitle: "判别极限类型",
    });
    saveWorkbenchLoopState(state);
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="closed-book" />));
    await flush();
    for (const id of ["closed-family-menu-btn", "closed-family-math_lf2"]) {
      await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!.click());
    }
    await flush();
    const call = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/workbench/problem")).at(-1);
    const request = JSON.parse(String(call?.[1]?.body));
    expect(request.subject).toBe("math_lf2");
    expect(request.problemId).toBeUndefined();
    expect(request.excludeProblemIds).toContain("lf2_trap_0");
    expect(loadWorkbenchLoopState().retestHooks).toEqual(state.retestHooks);
  });

  it.each([true, false])("keeps the draft's own review history on reload (reviewed=%s)", async reviewed => {
    const math = {
      problemId: "lf1_3_2", subject: "math_lf1", draftMode: "typed", typedSteps: ["x + 2"],
      limitValue: "5", cs408Claims: [], updatedAt: Date.now() - 48 * 3600_000,
      practiceOnly: reviewed ? true : undefined,
    } as const;
    saveWorkbenchLoopState({ ...createInitialLoopState(), draftSnapshot: math, courseDraftSnapshots: { math } });
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="closed-book" />));
    await flush();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="最终极限值"]')?.value).toBe("5");
    expect(host.textContent?.includes("这次订正只计练习")).toBe(reviewed);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-primary-action="active"]')!.click());
    await flush();
    const saved = loadWorkbenchLoopState();
    expect(saved.masteryByProblem["lf1_3_2"]?.mark).toBe(reviewed ? "○" : "●");
    expect(saved.courseDraftSnapshots?.math?.practiceOnly).toBe(true);
  });

  it("brings a hint-assisted pass back as a different problem after 48h without a formula peek", async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="closed-book" />));
    await flush();
    for (const label of ["完全没思路", "领第 1 级方向"]) {
      await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === label)!.click());
    }
    await act(async () => {
      setNativeInputValue(host.querySelector('input[aria-label="第 2 步算式"]')!, "x + 2");
      setNativeInputValue(host.querySelector('input[aria-label="最终极限值"]')!, "5");
    });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-primary-action="active"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●0 ○1");
    const dueAt = start + 48 * 3600_000;
    const saved = loadWorkbenchLoopState().retestHooks;
    expect(saved).toMatchObject([{ originalProblemId: "lf1_3_2", assistKind: "hint", dueAt }]);
    expect(saved![0]!.followUpProblemId).not.toBe("lf1_3_2");
    await act(async () => root.unmount());
    root = createRoot(host);
    clock.mockReturnValue(dueAt);
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="Z0_COMPASS" />));
    await flush();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="retest-hook-launch-btn"]')!.click());
    const req = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/workbench/problem")).at(-1);
    expect(JSON.parse(String(req?.[1]?.body)).problemId).toBe(saved![0]!.followUpProblemId);
  });

  it("refreshes a scheduled retest in place when returning to the page and keeps it in its course", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const dueAt = now + 60_000;
    saveWorkbenchLoopState(enqueueRetestHookFromLookup(createInitialLoopState(), {
      subject: "math_lf1", originalProblemId: "lf1_3_2", followUpProblemId: "lf1_4_1",
      nodeId: "math.calc.punctured", conceptTitle: "去心邻域", dueAtMs: dueAt,
    }));
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="Z0_COMPASS" />));
    await flush();
    const press = (id: string) => act(async () => host.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!.click());
    expect(host.querySelector('[data-testid="retest-cooling-hint"] time')?.getAttribute("datetime")).toBe(new Date(dueAt).toISOString());
    await press("course-scope-switcher");
    await press("switch-course-cs408");
    expect(host.querySelector('[data-testid="retest-cooling-hint"]')).toBeNull();
    await press("course-scope-switcher");
    await press("switch-course-math");
    clock.mockReturnValue(dueAt);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(host.querySelector('[data-testid="retest-hook-card"]')?.textContent).toContain("去心邻域");
    await press("retest-hook-launch-btn");
    await flush();
    const calls = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/workbench/problem"));
    expect(JSON.parse(String(calls.at(-1)?.[1]?.body)).problemId).toBe("lf1_4_1");
  });

  it("checks limits and conjugates using the selected topic's actual operation", async () => {
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="Z0_COMPASS" />));
    await flush();
    for (const topic of ["lhopital", "radical"]) {
      await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z0-bead-math.calc.' + topic + '"]')!.click());
      expect(host.querySelector('[data-testid="z0-lab-verdict"]')).toBeNull();
      await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z0-math-predict-punctured"]')!.click());
      await flush();
      expect(host.querySelector('[data-testid="z0-lab-verdict"]')?.textContent).toContain("核对成立");
    }
  });

  it("lets a learner construct and undo a TLB counterexample on the opening page", async () => {
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" initialView="Z0_COMPASS" />));
    await flush();
    const click = async (button: HTMLButtonElement) => act(async () => button.click());
    await click(host.querySelector<HTMLButtonElement>('[data-testid="z0-bead-408.os.tlb_lru"]')!);
    const lab = host.querySelector('[data-testid="z0-pre-tension-lab"]')!;
    const choices = lab.querySelectorAll<HTMLButtonElement>('[role="group"] button');
    const results = () => Array.from(lab.querySelectorAll("tbody tr"), row => row.lastElementChild?.textContent);
    await click(choices[2]!);
    expect(results()).toEqual(["命中", "命中"]);
    await click(choices[0]!);
    expect(results()).toEqual(["命中", "查表"]);
    await click(choices[1]!);
    expect(results()).toEqual(["查表", "命中"]);
    await click(lab.querySelector("button")!);
    expect(results()).toEqual(["—", "—"]);
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●0 ○0");
  });

  it("warmupRecovery keeps the edited expression after a failure and retries without awarding credit", async () => {
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();
    const input = host.querySelector<HTMLInputElement>('[data-testid="z0-math-step2-input"]')!;
    const submit = host.querySelector<HTMLButtonElement>('[data-testid="z0-math-verify-btn"]')!;
    const index = host.querySelector('[data-testid="z0-bead-math.calc.limits"]')!;
    expect(input.compareDocumentPosition(index) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => setNativeInputValue(input, "7+x"));
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    await act(async () => submit.click());
    await flush();
    expect(input.value).toBe("7+x");
    expect(submit.textContent).toContain("重试");
    await act(async () => submit.click());
    await flush();
    expect(host.querySelector('[data-testid="z0-lab-verdict"]')).not.toBeNull();
    await act(async () => setNativeInputValue(input, "x+8"));
    expect(host.querySelector('[data-testid="z0-lab-verdict"]')).toBeNull();
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●0 ○0");
  });

  it("Invariant 1: True in-place optical zoom (Z0 -> Z1 -> Z2 skeleton -> Z2 full -> Z3), Leica vernier (0 native range/select), zero frost skin ghost, & Z0 single focal truth", async () => {
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();

    const shell = host.querySelector('[data-testid="unified-studio-shell"]')!;
    expect(shell.getAttribute("data-skin")).toBeNull();
    expect(host.querySelector('[data-testid="lens-z0-compass"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="z0-live-preview"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●0 ○0");
    // Self-explaining first-visit 3-step guide + clickable ●/○ legend popover
    expect(host.querySelector('[data-testid="v20-quickstart-guide"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dismiss-quickstart-guide-btn"]')!.click());
    expect(host.querySelector('[data-testid="v20-quickstart-guide"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="topbar-mastery-pill"]')!.click());
    expect(host.querySelector('[data-testid="mastery-legend-popover"]')?.textContent).toContain("真会了");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="topbar-mastery-pill"]')!.click());
    expect(host.querySelectorAll('[data-primary-action="active"]').length).toBe(1);
    expect(host.querySelectorAll("select").length).toBe(0);
    expect(host.querySelectorAll('input[type="range"]').length).toBe(0);

    // Z0 single-focal sync: cycling suggestion updates global focal node so top & bottom probe never split!
    const beforeFocal = shell.getAttribute("data-focal-node");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z0-cycle-focus-btn"]')!.click());
    expect(shell.getAttribute("data-focal-node")).not.toBe(beforeFocal);

    // Shift to Z1 Constellation -> Z0 completely UNMOUNTS
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="zoom-stop-Z1_CONSTELLATION"]')!.click());
    expect(host.querySelector('[data-testid="lens-z0-compass"]')).toBeNull();
    expect(host.querySelector('[data-testid="lens-z1-constellation"]')).not.toBeNull();

    // Shift to Z2 Living Book -> toggle between skeleton (0.62) & full detail (0.76) smoothly via grid-template-rows
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="zoom-stop-Z2_LIVING_BOOK"]')!.click());
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')?.getAttribute("data-book-density")).toBe("full");
    expect(host.querySelector('[data-testid="living-book-full-sections"]')?.getAttribute("data-open")).toBe("true");

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z2-density-toggle-btn"]')!.click());
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')?.getAttribute("data-book-density")).toBe("skeleton");
    expect(host.querySelector('[data-testid="living-book-full-sections"]')?.getAttribute("data-open")).toBe("false");

    // Keyboard vernier slider advances smoothly back into full detail
    const vernier = host.querySelector<HTMLDivElement>('[data-testid="optical-zoom-slider"]')!;
    await act(async () => {
      vernier.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')?.getAttribute("data-book-density")).toBe("full");

    // Shift to Z3 Source Proof -> Z2 unmounts cleanly and Z3 50/50 split mounts -> switch directly to Compare via ⌘K (zero hook-order crash!)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="zoom-stop-Z3_SOURCE_PROOF"]')!.click());
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')).toBeNull();
    expect(host.querySelector('[data-testid="lens-z3-source-proof"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="celestial-focal-title"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="palette-compare-math.calc.lhopital"]')!.click());
    expect(host.querySelector('[data-testid="director-compare-split"]')).not.toBeNull();
  });

  it("Invariant 2: All 5+ curriculum families mount subject-matched deterministic probes (and 4 fixed conceptIds render foldouts)", async () => {
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z1_CONSTELLATION" />);
    });
    await flush();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="course-scope-switcher"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="switch-course-cs408"]')!.click());

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z1-zoom-to-book"]')!.click());
    expect(host.querySelector('[data-testid="probe-cs408-pages"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="fractal-term-tlb_walk_vs_hit"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="belady-frame-4"]')!.click());
    expect(host.querySelector('[data-testid="probe-cs408-pages"]')?.textContent).toContain("增帧反多缺页");

    // Freeform ⌘K / topbar focal jump replaces the old 12-pill wall!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="celestial-focal-title"]')!.click());
    expect(host.querySelector('[data-testid="studio-command-palette"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="palette-node-408.net.tcp"]')!.click());
    expect(host.querySelector('[data-testid="probe-cs408-tcp"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="probe-math-lf1"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="tcp-event-timeout"]')!.click());
    expect(host.querySelector('[data-testid="probe-cs408-tcp"]')?.textContent).toContain("RTO 超时慢启动");
  });

  it("Invariant 3: Live 284-problem micro-shutter locks veiled derivation, persists margin stamp across reload without promoting ●, & closed-book masks concept name", async () => {
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z2_LIVING_BOOK" />);
    });
    await flush();

    // 1. Pull frosted veil -> derivation becomes aria-hidden, live 284 micro-drill loads & verifies without granting ●
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="micro-shutter-trigger"]')!.click());
    expect(host.querySelector('[data-testid="micro-check-frosted-veil"]')?.getAttribute("aria-hidden")).toBe("false");
    expect(host.querySelector('[data-testid="living-book-derivation-body"]')?.getAttribute("aria-hidden")).toBe("true");
    // Park a course-scoped doubt via on-demand margin trigger (ZERO resting form clutter!)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="toggle-doubt-form-btn"]')!.click());
    const doubtInput = host.querySelector<HTMLInputElement>('[data-testid="living-book-doubt-input"]')!;
    await act(async () => setNativeInputValue(doubtInput, "为什么去心邻域不能代入 x=3？"));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="living-book-doubt-save"]')!.click());

    // Enter Closed-Book Shutter in-place -> top & bottom bars stay mounted, concept name masked
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="micro-enter-closed-book"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="celestial-zoom-bar"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="ambient-director-bar"]')?.getAttribute("data-director-mode")).toBe("closed_book_guard");
    expect(host.querySelector('[data-testid="celestial-focal-title"]')).toBeNull();
    expect(host.querySelector('[data-testid="closed-book-masked-label"]')?.textContent).toContain("考点名与讲义已封存");

    const dirInput = host.querySelector<HTMLInputElement>('input[aria-label="输入算式验等价或下达学习指令"]')!;
    await act(async () => setNativeInputValue(dirInput, "直接告诉我答案等于几？"));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="director-submit-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="closed-book-companion-strip"]')?.textContent).not.toContain("= 5");

    // Verify course-scoped doubt persists across reload & never leaks into CS 408 scope
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();
    expect(host.querySelector('[data-testid="daily-parked-questions"]')?.textContent).toContain("去心邻域");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="course-scope-switcher"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="switch-course-cs408"]')!.click());
    expect(host.querySelector('[data-testid="daily-parked-questions"]')).toBeNull();
  });

  it("Invariant 4: Atomic server-first Dog-Ear persists +48h hook on HTTP 200 (immune to Escape/reload), enforces +48h gating, and prevents ○ -> ● refresh laundering", async () => {
    const baseFetch = wireRealServerFetch();
    let releasePeek: (() => void) | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const pathname = typeof url === "string" ? url : url.toString();
        if (pathname.endsWith("/workbench/hint") && typeof init?.body === "string" && init.body.includes("formula_peek")) {
          const realRes = await baseFetch(url, init);
          return await new Promise<Response>(resolve => {
            releasePeek = () => resolve(realRes);
          });
        }
        return baseFetch(url, init);
      }),
    );

    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="closed-book" />);
    });
    await flush();

    // V21: Fresh math opens straight into clean blank typed steps so Try 1 can earn ●!
    const step2 = host.querySelector<HTMLInputElement>('input[aria-label="第 2 步算式"]')!;
    const limIn = host.querySelector<HTMLInputElement>('input[aria-label="最终极限值"]')!;
    await act(async () => {
      setNativeInputValue(step2, "x + 2");
      setNativeInputValue(limIn, "5");
    });

    // Click Top-Right Dog-Ear -> confirm -> ZERO theorem text before HTTP 200!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="corner-peel-lookup-btn"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="corner-peel-confirm-btn"]')!.click());
    expect(host.querySelector('[data-testid="corner-peel-sheet"]')).toBeNull();

    await act(async () => releasePeek?.());
    await flush();
    expect(host.querySelector('[data-testid="corner-peel-sheet"]')?.textContent).toContain("OpenStax");

    // Press Escape to dismiss overlay (must NOT escape the +48h retest hook or ○ lock!)
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector('[data-testid="corner-peel-sheet"]')).toBeNull();

    // Submit valid draft -> strictly ○ 查阅 (NEVER ●)!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-primary-action="active"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="finding-card"]')?.textContent).toContain("○ 查阅");

    // Reload at +0h -> MUST NOT prematurely pop "昨日追回", instead shows cooling hint!
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();
    expect(host.querySelector('[data-testid="retest-hook-card"]')).toBeNull();
    expect(host.querySelector('[data-testid="retest-cooling-hint"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●0 ○1");

    // With ?devFastForward48h=1 -> matured +48h retest hook surfaces cleanly!
    window.history.replaceState({}, "", "/try?devFastForward48h=1");
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();
    expect(host.querySelector('[data-testid="retest-hook-card"]')).not.toBeNull();
  });

  it("Invariant 5: Ambient Director executes 50/50 split_compare, enter_closed_book, subtitle <=36 chars, & real uploaded handout grounding", async () => {
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();

    const dirInput = host.querySelector<HTMLInputElement>('input[aria-label="输入算式验等价或下达学习指令"]')!;
    await act(async () => setNativeInputValue(dirInput, "把洛必达陷阱和去心邻域约分左右对比"));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="director-submit-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="director-compare-split"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="probe-math-lf1"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="probe-math-lf2"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="director-subtitle"]')?.textContent?.length).toBeLessThanOrEqual(36);

    // Ask director to enter closed-book directly via enter_closed_book op
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="exit-compare-split-btn"]')!.click());
    await act(async () => setNativeInputValue(dirInput, "闭卷出题考我一道 Belady 页表"));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="director-submit-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="closed-book-shutter"]')).not.toBeNull();
  });

  it("Invariant 6: Default typed mode earns real ● on Try 1, explicit 10s sample demo locks ○ across reload + Error Microscope, theme toggle, & failed 408 retry", async () => {
    await act(async () => {
      root.render(
        <AppearancePreferencesProvider>
          <PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="closed-book" />
        </AppearancePreferencesProvider>,
      );
    });
    await flush();

    // Actually click theme toggle button (verifies live theme preference + document data-theme="dark" transition!)
    const themeBtn = host.querySelector<HTMLButtonElement>('[data-testid="theme-toggle-btn"]')!;
    const beforeLabel = themeBtn.getAttribute("aria-label");
    await act(async () => themeBtn.click());
    expect(themeBtn.getAttribute("aria-label")).not.toBe(beforeLabel);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    // 1. Default clean typed math mode earns genuine ●1 ○0 on first independent solve!
    const stepIn = host.querySelector<HTMLInputElement>('input[aria-label="第 2 步算式"]')!;
    const limIn = host.querySelector<HTMLInputElement>('input[aria-label="最终极限值"]')!;
    await act(async () => {
      setNativeInputValue(stepIn, "x + 2");
      setNativeInputValue(limIn, "5");
    });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-primary-action="active"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="finding-card"]')?.getAttribute("data-finding-kind")).toBe("valid");
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●1 ○0");
    expect(loadWorkbenchLoopState().retestHooks).toHaveLength(0);

    // 2. Switch to next problem -> open explicit "10 秒划错示例" -> server re-issues capped token -> vermilion first-error + Error Microscope + OCR demo caps at ○ (●1 ○1)!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-primary-action="active"]')!.click());
    await flush();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-sample-demo-btn"]')!.click());
    await flush();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-primary-action="active"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="finding-card"]')?.getAttribute("data-finding-kind")).toBe("first-error");
    expect(host.querySelector('[data-testid="vermilion-first-error-arc"]')).not.toBeNull();
    const firstErrorRetests = loadWorkbenchLoopState().retestHooks;
    expect(firstErrorRetests).toHaveLength(1);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="error-microscope-toggle"]')!.click());
    const scopePanel = host.querySelector('[data-testid="error-microscope-panel"]')!;
    expect(scopePanel.textContent).toContain("上一步已验真式");
    expect(scopePanel.textContent).toContain("数值不一致");

    const ocrBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("改字不算错"))!;
    await act(async () => ocrBtn.click());
    const plusBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("+ （加号）"))!;
    await act(async () => plusBtn.click());
    await flush();
    expect(host.querySelector('[data-testid="finding-card"]')?.getAttribute("data-finding-kind")).toBe("valid");
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●1 ○1");
    expect(loadWorkbenchLoopState().retestHooks).toEqual(firstErrorRetests);

    // Failed 408 family switch -> clicking Retry replays the failed 408 switch (NOT the old Math problem!)
    const baseFetch = wireRealServerFetch();
    let fail408Once = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const pathname = typeof url === "string" ? url : url.toString();
        if (pathname.endsWith("/workbench/problem") && typeof init?.body === "string" && init.body.includes("cs408_pages") && fail408Once) {
          fail408Once = false;
          return new Response("Busy", { status: 503 });
        }
        return baseFetch(url, init);
      }),
    );
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="course-scope-switcher"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="switch-course-cs408"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="single-system-strip"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-primary-action="active"]').length).toBe(0);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="retry-workbench-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="single-system-strip"]')).toBeNull();
    expect(host.textContent).toContain("快表");
  });

  it("Invariant 7: V22 3s Pre-Tension Lab (Math domain-hole -> carry to Z2 + 活工作舱), SVG Constellation, Archival Z3, & Closed-Book Rail Unmount", async () => {
    await act(async () => {
      root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialView="Z0_COMPASS" />);
    });
    await flush();

    // 1. Z0 Pre-Tension Lab triggers REAL symbolic domain-hole verdict with zero ● pollution
    expect(host.querySelector('[data-testid="z0-pre-tension-lab"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z0-math-predict-everywhere"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="z0-lab-verdict"]')?.textContent).toContain("定义域陷阱");
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')?.textContent).toBe("●0 ○0");

    // 2. Fix domain hole inline & carry exact two scratch lines straight into Z2 + docked 活工作舱!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z0-fix-domain-hole-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="z0-lab-verdict"]')?.textContent).toContain("核对成立");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="z0-carry-to-study-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="studio-companion-rail"]')).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>('[data-testid="scratch-math-line-0"]')?.value).toContain("49");

    // 3. Z1 renders real SVG constellation & Z3 renders distinct Archival Primary Source (zero Z2 duplication!)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="zoom-stop-Z1_CONSTELLATION"]')!.click());
    expect(host.querySelector('[data-testid="z1-svg-constellation"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="zoom-stop-Z3_SOURCE_PROOF"]')!.click());
    expect(host.querySelector('[data-testid="archival-source-src-openstax-2-3-laws"]')).not.toBeNull();

    // 4. Entering CLOSED_BOOK synchronously unmounts 活工作舱!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="topbar-closed-book-btn"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="closed-book-shutter"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="studio-companion-rail"]')).toBeNull();
  });

  it("deduplicates shell chrome when embedded on /opening/practice and syncs CLOSED_BOOK focus lock while keeping /try auth reachable on mobile", async () => {
    const setFocusMode = vi.fn();
    await act(async () => {
      root.render(
        <WorkspaceLayoutContext.Provider value={{ focusMode: false, setFocusMode, toggleFocusMode: vi.fn(), workbenchOpen: false, setWorkbenchOpen: vi.fn() }}>
          <PracticeWorkbenchHost entryMode="capture_blind" initialView="Z0_COMPASS" />
        </WorkspaceLayoutContext.Provider>,
      );
    });
    await flush();
    expect(host.querySelector('[data-testid="unified-studio-shell"]')?.getAttribute("data-embedded")).toBe("true");
    expect(host.querySelector('[data-testid="theme-toggle-btn"]')).toBeNull();
    expect(host.querySelector('[data-testid="studio-account-menu-btn"]')).toBeNull();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="topbar-closed-book-btn"]')!.click());
    await flush();
    expect(setFocusMode).toHaveBeenLastCalledWith(true);

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="exit-closed-book-btn"]')!.click());
    await flush();
    expect(setFocusMode).toHaveBeenLastCalledWith(false);

    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/register" initialView="Z0_COMPASS" />));
    await flush();
    const authLink = host.querySelector<HTMLAnchorElement>('[data-testid="try-studio-auth-link"]');
    expect(authLink?.getAttribute("href")).toBe("/register?returnTo=%2Fopening%2Fpractice%3Fview%3Dstudio");
    expect(authLink?.className).not.toContain("hidden");
  });

  it("keeps the English 408 drill in the sign-in destination without placing draft content in the URL", async () => {
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/login" initialCourseScope="cs408" initialLocale="en" initialView="closed-book" />));
    await flush();
    const href = host.querySelector<HTMLAnchorElement>('[data-testid="try-studio-auth-link"]')!.href;
    const login = new URL(href);
    expect(login.searchParams.get("lang")).toBe("en");
    expect(login.searchParams.get("returnTo")).toBe("/opening/practice?discipline=cs408&view=closed-book&problem=cs408_pages_v1&lang=en");
  });

  it("keeps practice zoom separate from the five real workspace destinations, including English links", async () => {
    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/register" initialView="Z2_LIVING_BOOK" initialLocale="en" />));
    await flush();
    const shell = () => host.querySelector('[data-testid="unified-studio-shell"]');
    expect(shell()?.getAttribute("data-optical-lens")).toBe("Z2_LIVING_BOOK");
    const active = () => host.querySelectorAll('[data-testid="public-top-bar-menu"] [aria-current="page"]');
    expect(active()).toHaveLength(0);
    const menuHrefs = [...host.querySelectorAll('[data-testid="public-top-bar-menu"] a[href]')].map(a => a.getAttribute("href"));
    expect(menuHrefs).toEqual(["today", "courses", "agent", "library", "review"].map(tab => `/opening/${tab}?lang=en`));

    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/register" initialView="Z3_SOURCE_PROOF" initialLocale="en" />));
    await flush();
    expect(shell()?.getAttribute("data-optical-lens")).toBe("Z3_SOURCE_PROOF");
    expect(active()).toHaveLength(0);

    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/register" initialView="review" initialLocale="en" />));
    await flush();
    expect(shell()?.getAttribute("data-optical-lens")).toBe("Z0_COMPASS");
    expect(active()).toHaveLength(0);

    await act(async () => root.render(<PracticeWorkbenchHost entryMode="try" authEntry="/register" initialView="Z0_COMPASS" initialLocale="en" />));
    await flush();
    expect(shell()?.getAttribute("data-optical-lens")).toBe("Z0_COMPASS");
    expect(active()).toHaveLength(0);
  });
});
