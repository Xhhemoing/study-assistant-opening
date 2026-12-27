// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumeAgentIntake } from "../../assistant/agent-intake";
import { Cs408PracticeEntry } from "./cs408-practice-entry";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
});

function setInput(el: HTMLInputElement, val: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("CS 408 Cartridge on Universal StudyTemplateShell (zero shell modifications)", () => {
  it("hands off the actual structured work as an unsent Agent draft, without publishing it in the link", async () => {
    const location = Object.getOwnPropertyDescriptor(window, "location")!;
    const assign = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign } });
    try {
      await act(async () => { root!.render(<Cs408PracticeEntry />); });
      await act(async () => {
        setInput(container!.querySelector('[data-testid="cs408-pdx-input"]')!, "0x42");
        setInput(container!.querySelector('[data-testid="cs408-pa-input"]')!, "0x00234ABC");
      });
      const action = [...container!.querySelectorAll<HTMLElement>("button, a")].find(el => el.textContent === "带草稿去资料助手");
      expect(action).toBeTruthy();
      expect(action?.getAttribute("href")).toBeNull();
      await act(async () => action!.click());
      expect(assign).toHaveBeenCalledOnce();
      const url = new URL(assign.mock.calls[0]![0], "https://study.invalid");
      expect(url.pathname).toBe("/opening/agent");
      expect([...url.searchParams.keys()]).toEqual(["intake"]);
      const receipt = url.searchParams.get("intake")!;
      const prompt = consumeAgentIntake(receipt)?.text;
      expect(prompt).toContain("0x42");
      expect(prompt).toContain("0x00234ABC");
      expect(consumeAgentIntake(receipt)).toBeNull();
    } finally { Object.defineProperty(window, "location", location); }
  });
  it("shares structured bitfield draft across Sprint & Urgent-90 surfaces, keeps 90s deadline monotonic across switches, and catches swapped PDE/PTE decoy traps via V1 cartridge", async () => {
    let clockMs = 1_797_000_000_000;
    act(() => {
      root!.render(<Cs408PracticeEntry initialSurface="sprint_exam" nowMs={() => clockMs} />);
    });

    // 1) Write half the derivation in Sprint Bench
    act(() => {
      setInput(container!.querySelector('[data-testid="cs408-pdx-input"]')!, "0x42");
      setInput(container!.querySelector('[data-testid="cs408-pa-input"]')!, "0x00234ABC");
    });

    // Advance clock 25s and switch to Urgent-90 surface: timer MUST read 65s (NOT reset to 90s!) and draft MUST persist!
    clockMs += 25_000;
    act(() => {
      Array.from(container!.querySelectorAll("button")).find((b) => b.textContent === "90秒考场急诊")!.click();
    });
    expect(container!.querySelector('[data-testid="cs408-urgent-timer"]')!.textContent).toContain("65s");
    expect((container!.querySelector('[data-testid="cs408-pa-input"]') as HTMLInputElement).value).toBe("0x00234ABC");

    // 2) Verify decoy swapped PFN (0x00234ABC) -> rejected with exact swapped_pde_pte_index_bits diagnosis!
    await act(async () => {
      (container!.querySelector('[data-testid="cs408-verify-btn"]') as HTMLButtonElement).click();
    });
    expect(container!.querySelector('[data-testid="cs408-verdict"]')!.textContent).toContain("颠倒");
    expect(container!.textContent).toContain("E1 受助空印0");

    // 3) Fix PA in Urgent-90 -> switch back to Sprint Bench -> PDX ("0x42") & updated PA ("0x00123ABC") both intact -> V1 pass!
    act(() => {
      setInput(container!.querySelector('[data-testid="cs408-pa-input"]')!, "0x00123ABC");
    });
    act(() => {
      Array.from(container!.querySelectorAll("button")).find((b) => b.textContent === "408 真题精练台")!.click();
    });
    expect((container!.querySelector('[data-testid="cs408-pdx-input"]') as HTMLInputElement).value).toBe("0x42");
    expect((container!.querySelector('[data-testid="cs408-pa-input"]') as HTMLInputElement).value).toBe("0x00123ABC");

    await act(async () => {
      (container!.querySelector('[data-testid="cs408-verify-btn"]') as HTMLButtonElement).click();
    });
    expect(container!.querySelector('[data-testid="cs408-verdict"]')!.textContent).toContain("V1 精确位运算通过");
    expect(container!.textContent).toContain("E1 受助空印1");
  });
});
