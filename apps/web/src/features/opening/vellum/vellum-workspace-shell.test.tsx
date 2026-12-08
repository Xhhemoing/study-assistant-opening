// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VellumWorkspaceShell, type VellumParagraph } from "./vellum-workspace-shell";

let root: Root;
let host: HTMLDivElement;

const SAMPLE_PARAGRAPHS: VellumParagraph[] = [
  {
    id: "p1",
    text: "缩放点积注意力通过除以 √dₖ 来防止点积方差随维度线性膨胀。",
    kintsugiCount: 2,
  },
  {
    id: "p2",
    text: "当内积落入 Softmax 饱和区时，梯度几乎消失，训练早期难以收敛。",
    humanSovereign: true,
  },
  {
    id: "p3",
    text: "因此归一化因子保持各位置权重分布处于温和区间。",
  },
];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("VellumWorkspaceShell", () => {
  it("renders Kyoto Vellum shell with zero inline style attributes, 48px topbar, 3-mode switcher, and day/night toggle", async () => {
    await act(async () =>
      root.render(
        <VellumWorkspaceShell
          initialViewportWidth={1280}
          dueReviewCount={5}
          paragraphs={SAMPLE_PARAGRAPHS}
        />,
      ),
    );

    const shell = host.querySelector("[data-vellum-shell]")!;
    expect(shell.getAttribute("data-skin")).toBe("vellum");
    expect(shell.getAttribute("data-theme")).toBe("light");
    expect(shell.className).toContain("overflow-x-clip");

    // Hard AGENTS.md UI rule: zero inline style attributes anywhere
    expect(host.querySelectorAll("[style]").length).toBe(0);

    // 48px single topbar + 3-mode switcher
    const topbar = host.querySelector("[data-vellum-topbar]")!;
    expect(topbar.className).toContain("h-12");
    expect(host.querySelector('[data-mode-tab="assistant"]')?.textContent).toContain("助手台");
    expect(host.querySelector('[data-mode-tab="split"]')?.textContent).toContain("并排研学");
    expect(host.querySelector('[data-mode-tab="library"]')?.textContent).toContain("资料");
    expect(host.querySelector("[data-due-review-pill]")?.textContent).toContain("待复习 5");

    // Day/Night toggle flips data-theme
    const themeToggle = host.querySelector<HTMLButtonElement>("[data-theme-toggle]")!;
    await act(async () => themeToggle.click());
    expect(shell.getAttribute("data-theme")).toBe("dark");
  });

  it("auto-collapses left rail to 48px spine with 4px mastery minimap in split mode and enforces <1440px mutual exclusion", async () => {
    await act(async () =>
      root.render(
        <VellumWorkspaceShell
          initialViewportWidth={1280}
          initialMode="assistant"
        />,
      ),
    );

    // Switch to split mode
    const splitTab = host.querySelector<HTMLButtonElement>('[data-mode-tab="split"]')!;
    await act(async () => splitTab.click());

    const leftRail = host.querySelector("[data-vellum-left-rail]")!;
    expect(leftRail.getAttribute("data-rail-mode")).toBe("spine");
    expect(leftRail.className).toContain("w-12");

    // 4px mastery heatmap minimap at bottom of spine
    const minimap = host.querySelector("[data-mastery-minimap]")!;
    expect(minimap.className).toContain("w-1");
    expect(minimap.querySelectorAll("[data-mastery-segment]").length).toBeGreaterThan(0);

    // Main paper net width >= 892px deterministically at 1280px
    const mainStage = host.querySelector("[data-vellum-main-stage]")!;
    expect(Number(mainStage.getAttribute("data-paper-net-width"))).toBeGreaterThanOrEqual(892);

    // Open right companion (340px)
    const companionToggle = host.querySelector<HTMLButtonElement>("[data-right-companion-toggle]")!;
    await act(async () => companionToggle.click());
    expect(host.querySelector("[data-vellum-right-companion]")).not.toBeNull();
    expect(host.querySelector("[data-vellum-left-drawer]")).toBeNull();
    expect(Number(mainStage.getAttribute("data-paper-net-width"))).toBeGreaterThanOrEqual(892);

    // Click a left spine icon -> opens 268px overlay AND closes 340px right companion (<1440px exclusion)
    const filesSpineBtn = host.querySelector<HTMLButtonElement>('[data-spine-tab="files"]')!;
    await act(async () => filesSpineBtn.click());
    expect(host.querySelector("[data-vellum-left-drawer]")).not.toBeNull();
    expect(host.querySelector("[data-vellum-right-companion]")).toBeNull();
  });

  it("runs Zen Immersive Panel (F), hides Pomodoro by default, and drives J/K paragraph focus (opacity-100 vs opacity-35)", async () => {
    await act(async () =>
      root.render(
        <VellumWorkspaceShell
          initialViewportWidth={1280}
          readingProgressPct={62}
          sectionTitle="§ 3.2 · 缩放点积注意力"
          paragraphs={SAMPLE_PARAGRAPHS}
          pendingProposalCount={2}
        />,
      ),
    );

    // Press F to enter Zen Immersive mode
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }));
    });

    expect(host.querySelector("[data-vellum-topbar]")).toBeNull();
    expect(host.querySelector("[data-vellum-left-rail]")).toBeNull();
    expect(host.querySelector("[data-zen-strip]")?.textContent).toContain("缩放点积注意力");

    // 3px celadon progress ribbon
    const progress = host.querySelector<HTMLProgressElement>("[data-zen-progress]")!;
    expect(progress.value).toBe(62);
    expect(progress.className).toContain("h-[3px]");

    // Pomodoro hidden by default, toggleable on demand
    expect(host.querySelector("[data-zen-pomodoro]")).toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-zen-pomodoro-toggle]")!.click();
    });
    expect(host.querySelector("[data-zen-pomodoro]")).not.toBeNull();

    // Paragraph 0 is active (opacity-100), others dimmed (opacity-35)
    const getParagraph = (idx: number) =>
      host.querySelector(`[data-paragraph-index="${idx}"]`)!;
    expect(getParagraph(0).className).toContain("opacity-100");
    expect(getParagraph(1).className).toContain("opacity-35");

    // Press J -> advances focus to paragraph 1
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));
    });
    expect(getParagraph(0).className).toContain("opacity-35");
    expect(getParagraph(1).className).toContain("opacity-100");

    // Press K -> returns focus to paragraph 0
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true }));
    });
    expect(getParagraph(0).className).toContain("opacity-100");
    expect(getParagraph(1).className).toContain("opacity-35");

    // Pending proposal capsule visible in immersive footer
    expect(host.querySelector("[data-zen-proposal-capsule]")?.textContent).toContain("待审提案 (2)");
  });

  it("closes strictly one Esc layer per keypress along portal -> seal_drawer -> side_drawer -> immersive -> assistant_hub", async () => {
    await act(async () =>
      root.render(
        <VellumWorkspaceShell
          initialViewportWidth={1280}
          initialMode="split"
          initialImmersive={true}
          initialRightCompanionOpen={true}
          initialSealDrawerOpen={true}
          initialPortalOpen={true}
        />,
      ),
    );

    const shell = host.querySelector("[data-vellum-shell]")!;
    const pressEsc = async () => {
      await act(async () => {
        document.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
    };

    // 1. portal
    await pressEsc();
    expect(shell.getAttribute("data-last-escape-layer")).toBe("portal");
    expect(host.querySelector("[data-vellum-portal]")).toBeNull();
    expect(host.querySelector("[data-vellum-seal-drawer]")).not.toBeNull();

    // 2. seal_drawer
    await pressEsc();
    expect(shell.getAttribute("data-last-escape-layer")).toBe("seal_drawer");
    expect(host.querySelector("[data-vellum-seal-drawer]")).toBeNull();
    expect(host.querySelector("[data-vellum-right-companion]")).not.toBeNull();

    // 3. side_drawer
    await pressEsc();
    expect(shell.getAttribute("data-last-escape-layer")).toBe("side_drawer");
    expect(host.querySelector("[data-vellum-right-companion]")).toBeNull();
    expect(shell.getAttribute("data-immersive")).toBe("true");

    // 4. immersive
    await pressEsc();
    expect(shell.getAttribute("data-last-escape-layer")).toBe("immersive");
    expect(shell.getAttribute("data-immersive")).toBe("false");
    expect(shell.getAttribute("data-mode")).toBe("split");

    // 5. assistant_hub
    await pressEsc();
    expect(shell.getAttribute("data-last-escape-layer")).toBe("assistant_hub");
    expect(shell.getAttribute("data-mode")).toBe("assistant");
  });

  it("blocks single-key shortcuts inside inputs and during IME composition", async () => {
    await act(async () =>
      root.render(
        <VellumWorkspaceShell initialViewportWidth={1280}>
          <input aria-label="draft-input" />
        </VellumWorkspaceShell>,
      ),
    );

    const shell = host.querySelector("[data-vellum-shell]")!;
    const input = host.querySelector<HTMLInputElement>('input[aria-label="draft-input"]')!;

    // Typing 'f' inside <input> must NOT enter immersive mode
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }));
    });
    expect(shell.getAttribute("data-immersive")).toBe("false");

    // IME composition (isComposing=true or keyCode=229) must NOT enter immersive mode
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "f", isComposing: true, bubbles: true }),
      );
      const evt229 = new KeyboardEvent("keydown", { key: "f", bubbles: true });
      Object.defineProperty(evt229, "keyCode", { value: 229 });
      document.dispatchEvent(evt229);
    });
    expect(shell.getAttribute("data-immersive")).toBe("false");
  });

  it("hides MobileTabBar in 390px single-document stage and auto-hides 48px thumb capsule when visualViewport shrinks for soft keyboard", async () => {
    const vvListeners = new Map<string, Set<EventListener>>();
    const mockVisualViewport = {
      height: 844,
      width: 390,
      addEventListener: (type: string, cb: EventListener) => {
        if (!vvListeners.has(type)) vvListeners.set(type, new Set());
        vvListeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: EventListener) => {
        vvListeners.get(type)?.delete(cb);
      },
    };
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
    Object.defineProperty(window, "visualViewport", {
      value: mockVisualViewport,
      configurable: true,
    });

    await act(async () =>
      root.render(
        <VellumWorkspaceShell
          initialViewportWidth={390}
          initialMode="split"
          mobileTabBar={<div>Global MobileTabBar</div>}
        />,
      ),
    );

    // Single-document stage on 390px: global MobileTabBar hidden, sole 48px thumb capsule rendered
    expect(host.querySelector("[data-vellum-mobile-tabbar]")).toBeNull();
    const capsule = host.querySelector("[data-mobile-thumb-capsule]")!;
    expect(capsule).not.toBeNull();
    expect(capsule.className).toContain("h-12");

    // Simulate soft keyboard opening (visualViewport shrinks by 320px)
    mockVisualViewport.height = 524;
    await act(async () => {
      for (const listener of vvListeners.get("resize") ?? []) {
        listener(new Event("resize"));
      }
    });
    expect(host.querySelector("[data-mobile-thumb-capsule]")).toBeNull();
  });

  it("explicitly disables companion and sandbox with inline reason in mock_exam sealed state and hides dev badge by default", async () => {
    await act(async () =>
      root.render(
        <VellumWorkspaceShell
          initialViewportWidth={1280}
          isMockExamSealed={true}
        />,
      ),
    );

    expect(host.querySelector("[data-vellum-dev-badge]")).toBeNull();
    const companionToggle = host.querySelector<HTMLButtonElement>("[data-right-companion-toggle]")!;
    expect(companionToggle.disabled).toBe(true);
    expect(host.querySelector("[data-sealed-notice]")?.textContent).toContain(
      "合卷静思中，伴学与验算暂歇",
    );
    const sandboxBtn = host.querySelector<HTMLButtonElement>("[data-sandbox-button]")!;
    expect(sandboxBtn.disabled).toBe(true);
  });
});
