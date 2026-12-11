// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MOTION_TIMING,
  ScrubbableVar,
  ShojiRail,
  ThreeInkSurface,
  canPromoteToSolidSeal,
  resolveAdaptiveDuration,
} from "./index";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makePointer(type: string, clientX: number, clientY = 0, pointerType = "touch") {
  const ev = new MouseEvent(type, { bubbles: true, clientX, clientY });
  Object.defineProperty(ev, "pointerId", { value: 1 });
  Object.defineProperty(ev, "pointerType", { value: pointerType });
  return ev;
}

describe("V11 craft primitives", () => {
  it("collapses repeat trigger duration within 3s and respects reduced motion", () => {
    const ref = { current: 0 };
    expect(resolveAdaptiveDuration(ref, MOTION_TIMING.shojiEnterMs, 1000)).toBe(240);
    expect(resolveAdaptiveDuration(ref, MOTION_TIMING.shojiExitMs, 2200)).toBe(40);
    expect(resolveAdaptiveDuration(ref, MOTION_TIMING.shojiEnterMs, 6000)).toBe(240);

    vi.stubGlobal("matchMedia", () => ({ matches: true }) as MediaQueryList);
    expect(resolveAdaptiveDuration(ref, MOTION_TIMING.shojiEnterMs, 10000)).toBe(0);
  });

  it("keeps ShojiRail mounted with inert, closes on Escape, and restores trigger focus", async () => {
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <ShojiRail
          open={open}
          onOpenChange={setOpen}
          asideTitle="受助分步提示"
          main={
            <button type="button" data-open onClick={() => setOpen(true)}>
              展开提示
            </button>
          }
          aside={<p>第 1 步提示</p>}
        />
      );
    }

    await act(async () => root.render(<Demo />));
    const openBtn = host.querySelector("[data-open]") as HTMLButtonElement;
    const panel = host.querySelector("[data-shoji-panel]") as HTMLElement;
    expect(panel.dataset.state).toBe("closed");
    expect(panel.hasAttribute("inert")).toBe(true);

    openBtn.focus();
    await act(async () => openBtn.click());
    expect(panel.dataset.state).toBe("open");
    expect(panel.hasAttribute("inert")).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(panel.dataset.state).toBe("closed");
    expect(document.activeElement).toBe(openBtn);
  });

  it("clamps AI owner away from seals and plays Hitstop WAAPI on live hollow->solid promotion", async () => {
    expect(canPromoteToSolidSeal({ deterministicVerified: true, assistedHintUsed: false, blindRetest48hPassed: false })).toBe(true);
    expect(canPromoteToSolidSeal({ deterministicVerified: true, assistedHintUsed: true, blindRetest48hPassed: false })).toBe(false);
    expect(canPromoteToSolidSeal({ deterministicVerified: true, assistedHintUsed: true, blindRetest48hPassed: true })).toBe(true);

    const animateSpy = vi.fn();
    function SealDemo() {
      const [tier, setTier] = useState<"verified-hollow" | "verified-solid">("verified-hollow");
      return (
        <div>
          <ThreeInkSurface owner="ai" tier="verified-solid">受助提示</ThreeInkSurface>
          <ThreeInkSurface owner="verified" tier={tier}>验算状态</ThreeInkSurface>
          <button type="button" data-promote onClick={() => setTier("verified-solid")}>晋级</button>
        </div>
      );
    }

    await act(async () => root.render(<SealDemo />));
    const aiBox = host.querySelector('[data-ink-owner="ai"]') as HTMLElement;
    expect(aiBox.dataset.epistemicTier).toBe("zero-weight-hint");
    expect(aiBox.dataset.epistemicClamped).toBe("true");
    expect(aiBox.querySelector("[data-seal-tier]")).toBeNull();

    const seal = host.querySelector("[data-seal-tier]") as HTMLElement;
    seal.animate = animateSpy;
    await act(async () => (host.querySelector("[data-promote]") as HTMLButtonElement).click());
    expect(seal.dataset.sealTier).toBe("verified-solid");
    expect(animateSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces Touch Slop, vertical yield, pointercancel/Escape rollback, and zero-rerender scrubbing", async () => {
    let renders = 0;
    const onScrub = vi.fn();
    const onCommit = vi.fn();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(16);
      return 1;
    });

    function Harness() {
      renders++;
      return <ScrubbableVar label="步号" value={2} min={1} max={6} step={1} onScrub={onScrub} onCommit={onCommit} />;
    }

    await act(async () => root.render(<Harness />));
    const slider = host.querySelector('[role="slider"]') as HTMLElement;
    const rendersBefore = renders;

    // 1. 0px tap & <6px touch slop must NOT scrub or commit
    await act(async () => {
      slider.dispatchEvent(makePointer("pointerdown", 100, 100));
      slider.dispatchEvent(makePointer("pointermove", 104, 100));
      slider.dispatchEvent(makePointer("pointerup", 104, 100));
    });
    expect(onScrub).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();

    // 2. Predominantly vertical swipe yields to page scroll
    await act(async () => {
      slider.dispatchEvent(makePointer("pointerdown", 100, 100));
      slider.dispatchEvent(makePointer("pointermove", 102, 120));
      slider.dispatchEvent(makePointer("pointerup", 102, 120));
    });
    expect(onCommit).not.toHaveBeenCalled();

    // 3. pointercancel rolls back to startVal without committing
    await act(async () => {
      slider.dispatchEvent(makePointer("pointerdown", 100, 100));
      slider.dispatchEvent(makePointer("pointermove", 130, 100));
      slider.dispatchEvent(makePointer("pointercancel", 130, 100));
    });
    expect(onCommit).not.toHaveBeenCalled();
    expect(slider.getAttribute("aria-valuenow")).toBe("2");

    // 4. Valid horizontal drag beyond slop commits with 0 React re-renders
    await act(async () => {
      slider.dispatchEvent(makePointer("pointerdown", 100, 100));
      slider.dispatchEvent(makePointer("pointermove", 130, 100));
      slider.dispatchEvent(makePointer("pointerup", 130, 100));
    });
    expect(renders).toBe(rendersBefore);
    expect(onScrub).toHaveBeenCalledWith(4);
    expect(onCommit).toHaveBeenCalledWith(4);

    // 5. Escape mid-drag rolls back cleanly
    onCommit.mockClear();
    await act(async () => {
      slider.dispatchEvent(makePointer("pointerdown", 100, 100));
      slider.dispatchEvent(makePointer("pointermove", 120, 100));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      slider.dispatchEvent(makePointer("pointerup", 120, 100));
    });
    expect(onCommit).not.toHaveBeenCalled();
    expect(slider.getAttribute("aria-valuenow")).toBe("4");

    // 6. Keyboard ArrowRight commits
    await act(async () => {
      slider.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
    });
    expect(onCommit).toHaveBeenLastCalledWith(5);
  });
});
