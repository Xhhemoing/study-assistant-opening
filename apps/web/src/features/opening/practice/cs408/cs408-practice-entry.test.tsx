// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
