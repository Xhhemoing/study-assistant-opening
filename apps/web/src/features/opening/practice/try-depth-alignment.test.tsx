// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMath1Curriculum } from "./math1/math1-curriculum-loader";
import { PracticeWorkbenchHost } from "./practice-workbench-host";
import { createInitialLoopState, loadWorkbenchLoopState, saveWorkbenchLoopState } from "./workbench-local-store";
import { DepthScaleControl, practiceDepth, selectPracticeDepth } from "../assistant/depth-scale-control";
import { getPrimarySourcesForAtom } from "./studio-primary-sources";
import { ATOM_DEPTH_PROFILES } from "./v19/atom-depth-content";
import { buildKnowledgeGraphWithMaterials } from "./knowledge-atom-graph";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../settings/appearance-preferences", () => ({
  useAppearancePreferences: () => ({
    resolvedTheme: "light",
    updatePreferences: vi.fn(),
  }),
}));

vi.mock("../shell/opening-account-context", () => ({
  useOpeningAccount: () => null,
}));

vi.mock("../shell/workspace-layout-context", () => ({
  useWorkspaceLayout: () => ({ setFocusMode: vi.fn() }),
}));

async function flush(ms = 40) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

describe("Public /try & Study Workbench depth alignment, single topbar, and per-atom integrity", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 503 })) as typeof fetch;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("all 18 core atoms have dedicated 3-level depth profiles and non-existent atoms never fall back to Calculus 1 primary sources", () => {
    const graph = buildKnowledgeGraphWithMaterials([]);
    expect(graph.nodes.length).toBeGreaterThanOrEqual(18);
    for (const node of graph.nodes) {
      const profile = ATOM_DEPTH_PROFILES[node.id];
      expect(profile, `missing depth profile for ${node.id}`).toBeDefined();
      expect(profile!.shallowIntuition.length).toBeGreaterThan(10);
      expect(profile!.standardExample.steps.length).toBeGreaterThanOrEqual(2);
      expect(profile!.deepRigorous.strictConditions.length).toBeGreaterThanOrEqual(2);
      expect(profile!.deepRigorous.counterexample.length).toBeGreaterThan(10);
    }
    expect(getPrimarySourcesForAtom("user.custom.unrelated_topic")).toEqual([]);
  });

  it("reads existing preferences and keeps L5 when practice is already deep", async () => {
    localStorage.setItem("aistudy.study_depth.v1", "deep");
    await act(async () => root.render(<DepthScaleControl />));
    const level = () => host.querySelector("[data-depth-scale]")?.getAttribute("data-depth-scale");
    expect(level()).toBe("4");
    act(() => host.querySelectorAll("button")[4]!.click());
    act(() => selectPracticeDepth("deep"));
    expect(level()).toBe("5");
    expect(practiceDepth(5)).toBe("deep");
    act(() => selectPracticeDepth("shallow"));
    expect(level()).toBe("1");
    expect(localStorage.getItem("aistudy:study-depth:v1")).toBe("1");
  });

  it("keeps the photo transcript as practice after the original photo has left memory", () => {
    const draft = { problemId: "lf1_3_2", subject: "math_lf1", draftMode: "paper", photoTranscription: true,
      typedSteps: ["x + 2"], limitValue: "5", cs408Claims: [], updatedAt: Date.now() } as const;
    saveWorkbenchLoopState({ ...createInitialLoopState(), draftSnapshot: draft, courseDraftSnapshots: { math: draft } });
    expect(loadWorkbenchLoopState().courseDraftSnapshots?.math).toMatchObject({ typedSteps: ["x + 2"], practiceOnly: true, photoTranscription: true });
  });

  it("/try?mode=math1 mounts ONE unified topbar bound to Math I, zero nested nav bar, zero rogue range slider, and true 浅/中/深 modulation without kicking out", async () => {
    const curriculum = getMath1Curriculum();
    await act(async () => {
      root.render(
        <PracticeWorkbenchHost
          entryMode="try"
          authEntry="/login"
          initialStageMode="sprint"
          initialCourseScope="math"
          math1Curriculum={curriculum}
          liveModelReady={false}
        />,
      );
    });
    await flush();

    // Topbar must bind to Math I (NOT unrelated Calculus 1 去心邻域约分!)
    const topbar = host.querySelector('[data-testid="celestial-zoom-bar"]')!;
    expect(topbar.textContent).not.toContain("去心邻域");
    expect(host.querySelector('[data-testid="celestial-focal-title"]')).toBeNull();
    expect(host.querySelector('[data-testid="optical-zoom-slider"]')).toBeNull();
    expect(host.querySelector('[data-testid="topbar-mastery-pill"]')).toBeNull();
    expect(host.querySelector('[data-testid="topbar-closed-book-btn"]')).toBeNull();

    expect(host.querySelector('[data-testid="sprint-topbar-focal"]')?.textContent).toContain("A01");
    expect(host.querySelector('[data-testid="sprint-topbar-progress"]')?.textContent).toContain("算对 0");
    expect(host.querySelector('[data-testid="sprint-topbar-nav"]')).not.toBeNull();

    // No nested duplicate nav bar or fake 0.15/0.40/0.60/0.80/0.95 scale labels inside Math1SprintWorkspace
    const math1Ws = host.querySelector('[data-testid="math1-sprint-workspace"]')!;
    expect(math1Ws.querySelector('nav[aria-label="光学缩放视图切换"]')).toBeNull();
    expect(math1Ws.querySelector('nav[aria-label="冲刺视图切换"]')).toBeNull();

    // Click topbar "精讲学习" tab -> stays inside Math I and renders Math1LearnPanel
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="sprint-tab-learn"]')!.click());
    await flush();
    const learnPanel = host.querySelector('[data-testid="math1-learn-panel"]')!;
    expect(learnPanel).not.toBeNull();
    expect(learnPanel.querySelectorAll('input[type="range"]').length).toBe(0);

    // Switch 浅 / 中 / 深 inside Math I learn panel -> NEVER kicks out of Math I!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="study-depth-shallow"]')!.click());
    expect(host.querySelector('[data-testid="math1-sprint-workspace"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="math1-learn-panel"]')?.getAttribute("data-study-depth")).toBe("shallow");
    expect(host.querySelector('[data-testid="math1-learn-deep-rigorous"]')).toBeNull();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="study-depth-deep"]')!.click());
    expect(host.querySelector('[data-testid="math1-sprint-workspace"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="math1-learn-panel"]')?.getAttribute("data-study-depth")).toBe("deep");
    expect(host.querySelector('[data-testid="math1-learn-deep-rigorous"]')).not.toBeNull();

    // Zero duplicate right-side CTA when 真题实战 is already a center tab; tools menu hosts sync/adapter/switch
    expect(host.querySelector('[data-testid="topbar-sprint-primary-btn"]')).toBeNull();
    expect(host.querySelector('[data-testid="sprint-tools-menu-btn"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="sprint-discipline-math"]')).toBeNull();

    // Click topbar tab "真题实战" -> opens Math1PracticePanel (NOT Calculus 1 closed-book!)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="sprint-tab-practice"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="math1-practice-panel"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="closed-book-masked-label"]')).toBeNull();
    expect(host.querySelector('[data-testid="math1-practice-panel"]')?.getAttribute("data-study-depth")).toBe("deep");

    // Switching depth to shallow in practice updates practice cue & variant button label without leaving Math I
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="study-depth-shallow"]')!.click());
    expect(host.querySelector('[data-testid="math1-practice-panel"]')?.getAttribute("data-study-depth")).toBe("shallow");
    expect(host.querySelector('[data-testid="math1-practice-shallow-cue"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="math1-practice-panel"]')?.textContent).toContain("高分同族变式 · 基础");
  });

  it("deep-study studio separates view tabs from 浅/中/深 depth and prevents cross-topic content leaks on secondary atoms", async () => {
    await act(async () => {
      root.render(
        <PracticeWorkbenchHost
          entryMode="try"
          authEntry="/login"
          initialView="Z2_LIVING_BOOK"
          initialStageMode="study"
        />,
      );
    });
    await flush();

    // Topbar view switcher must NOT falsely label 今日/关联/精学/原书 as 浅/深
    const topbarNav = host.querySelector('[data-testid="celestial-zoom-bar"] nav')!;
    expect(topbarNav.textContent).not.toContain("浅");
    expect(topbarNav.textContent).not.toContain("深");

    // True 3-level depth toggle inside LivingBookLens
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="study-depth-shallow"]')!.click());
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')?.getAttribute("data-study-depth")).toBe("shallow");
    expect(host.querySelector('[data-testid="living-book-shallow-intuition"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="living-book-full-sections"]')?.getAttribute("data-open")).toBe("false");
    expect(host.querySelector('[data-testid="living-book-deep-rigorous"]')).toBeNull();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="study-depth-deep"]')!.click());
    expect(host.querySelector('[data-testid="lens-z2-living-book"]')?.getAttribute("data-study-depth")).toBe("deep");
    expect(host.querySelector('[data-testid="living-book-shallow-intuition"]')).toBeNull();
    expect(host.querySelector('[data-testid="living-book-full-sections"]')?.getAttribute("data-open")).toBe("true");
    expect(host.querySelector('[data-testid="living-book-deep-rigorous"]')).not.toBeNull();

    // Switch to secondary atom `math.calc.deriv_def` via command palette -> must show derivative probe & example, NOT L'Hôpital!
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="celestial-focal-title"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="palette-node-math.calc.deriv_def"]')!.click());
    await flush();

    const derivBook = host.querySelector('[data-testid="lens-z2-living-book"]')!;
    expect(derivBook.textContent).toContain("f(x) = |x|");
    expect(derivBook.textContent).not.toContain("洛必达法则的严格表述与三大前提");
    expect(host.querySelector('[data-testid="probe-math-deriv-def"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="probe-math-lf2"]')).toBeNull();
    expect(host.querySelector('[data-testid="topbar-micro-check-btn"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="topbar-closed-book-btn"]')).toBeNull();
    expect(derivBook.textContent).not.toContain("lim_{");
    const directorInput = host.querySelector<HTMLInputElement>('[data-testid="ambient-director-bar"] input[type="text"]');
    expect(directorInput?.placeholder).not.toContain("洛必达");
    expect(directorInput?.placeholder).not.toContain("x^2-9");

    // Open micro-shutter on deriv_def -> gets derivative definition micro-check (NOT L'Hôpital!)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="micro-shutter-trigger"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="frosted-micro-shutter"]')?.textContent).toContain("f(x) = |x|");
    expect(host.querySelector('[data-testid="frosted-micro-shutter"]')?.textContent).not.toContain("洛必达");

    // Switch course to CS 408, then pick `408.ds.linked_stack_pop` -> gets linked-stack UAF probe, derivation & micro-check (NOT array stack or Belady!)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="course-scope-switcher"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="switch-course-cs408"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="celestial-focal-title"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="palette-node-408.ds.linked_stack_pop"]')!.click());
    await flush();

    const stackBook = host.querySelector('[data-testid="lens-z2-living-book"]')!;
    expect(stackBook.textContent).toContain("Use-After-Free");
    expect(stackBook.textContent).not.toContain("Belady");
    expect(host.querySelector('[data-testid="probe-cs408-linked-stack"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="probe-cs408-stack"]')).toBeNull();
    expect(host.querySelector('[data-testid="micro-open-vm-scratch"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="micro-shutter-trigger"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="frosted-micro-shutter"]')?.textContent).toContain("free(u)");
    expect(host.querySelector('[data-testid="frosted-micro-shutter"]')?.textContent).not.toContain("物理页框");
  });
});
