// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./practice-workbench-host", () => ({
  PracticeWorkbenchHost: ({ entryMode }: { entryMode: string }) => (
    <div data-testid="mock-deep-atelier">DeepHost:{entryMode} · 助教提示按钮</div>
  ),
}));

vi.mock("./math1/math1-sprint-workspace", () => ({
  Math1SprintWorkspace: ({ liveModelReady }: { liveModelReady: boolean }) => (
    <div data-testid="mock-sprint-exam">SprintHost:{String(liveModelReady)} · 助教提示按钮</div>
  ),
}));

import { StudyTemplateShell, type StudyTemplateMode } from "./study-template-shell";
import { DisciplineVerifierSlot, ProgressiveParseBanner } from "./verifier-slot-bar";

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

function setNativeInputValue(el: HTMLInputElement | HTMLSelectElement, val: string) {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, val);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  if (el instanceof HTMLInputElement) {
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

describe("V23.2 ProgressiveParseBanner & DisciplineVerifierSlot", () => {
  it("renders indeterminate and bounded progress without full-screen lock", () => {
    act(() => {
      root!.render(<ProgressiveParseBanner readyCount={2} totalCount={0} currentStageZh="Docling 切片中" />);
    });
    expect(container!.textContent).toContain("已就绪 2 节，后台统计总量中");
    const bar0 = container!.querySelector('[role="progressbar"]')!;
    expect(bar0.getAttribute("aria-valuenow")).toBeNull();

    act(() => {
      root!.render(<ProgressiveParseBanner readyCount={99} totalCount={8} currentStageZh="验算封印中" />);
    });
    expect(container!.textContent).toContain("已就绪 8 / 8 节");
    const bar1 = container!.querySelector('[role="progressbar"]')!;
    expect(bar1.getAttribute("aria-valuenow")).toBe("8");
    expect(bar1.getAttribute("aria-valuemax")).toBe("8");
  });

  it("computes unsigned 32-bit 408 single-level & two-level bitfields without leaking PFN answers", () => {
    act(() => {
      root!.render(<DisciplineVerifierSlot slot="cs408_vm" />);
    });
    const input = container!.querySelector("input")!;
    act(() => {
      setNativeInputValue(input, "0xCAFEBABE");
    });
    expect(container!.textContent).toContain("VPN: 0xCAFEB");
    expect(container!.textContent).toContain("Offset: 0xABE");

    const toggleBtn = Array.from(container!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("两级页表"),
    )!;
    act(() => {
      toggleBtn.click();
    });
    // 0xCAFEBABE: bits 31..22 = 0x32B, bits 21..12 = 0x3EB, bits 11..0 = 0xABE
    expect(container!.textContent).toContain("PDX: 0x32B");
    expect(container!.textContent).toContain("PTX: 0x3EB");
    expect(container!.textContent).toContain("Offset: 0xABE");

    act(() => {
      setNativeInputValue(input, "4294967296");
    });
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("gates conceptual rubric submission behind BOTH causal premise and counterexample locks and blocks rapid double-submit", async () => {
    let releaseSubmit!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseSubmit = resolve;
        }),
    );
    act(() => {
      root!.render(
        <DisciplineVerifierSlot
          slot="conceptual_rubric"
          questionId="q-concept-1"
          premises={[{ id: "p1", label: "邻域内可导且分母导数非零" }]}
          counterexamples={[{ id: "c1", label: "(x + sin x) / x 在无穷远处导数震荡" }]}
          onSubmit={onSubmit}
        />,
      );
    });
    const submitBtn = container!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    const checkbox = container!.querySelector('input[type="checkbox"]') as HTMLInputElement;
    act(() => {
      checkbox.click();
    });
    expect(submitBtn.disabled).toBe(true);

    const select = container!.querySelector("select")!;
    act(() => {
      setNativeInputValue(select, "c1");
    });
    expect(submitBtn.disabled).toBe(false);

    const form = container!.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      questionId: "q-concept-1",
      premiseIds: ["p1"],
      counterexampleId: "c1",
    });
    await act(async () => {
      releaseSubmit();
    });
  });
});

describe("V23.2 StudyTemplateShell unified mode switch & closed-book blind seal", () => {
  it("switches between deep_atelier and sprint_exam while sharing E2/E1 mastery seals, and physically unmounts both hosts during closed_book_active", async () => {
    const onModeChange = vi.fn();
    const onSubmitBlind = vi.fn(async () => ({ kind: "accepted" as const, messageZh: "已记录独立盲测" }));

    const renderShell = (mode: StudyTemplateMode, closedBook: boolean) => {
      root!.render(
        <StudyTemplateShell
          mode={mode}
          onModeChange={onModeChange}
          deepAtelier={{ entryMode: "authenticated" } as never}
          sprintExam={{ initialCurriculum: [] as never, liveModelReady: true }}
          mastery={{ e2: 7, e1: 3 }}
          blind={
            closedBook
              ? {
                  phase: "closed_book_active",
                  publicProblem: {
                    itemId: "blind-item-42",
                    family: "lhopital",
                    skillId: "calc.lhopital",
                    promptBlocks: [{ kind: "text", text: "求闭卷极限" }],
                    inputSpec: { kind: "rational_or_tag", allowedTags: ["DIVERGENT"], placeholder: "输入有理数" },
                  },
                  settledMark: null,
                }
              : { phase: "waiting", publicProblem: null, settledMark: null }
          }
          renderMath={(l) => <span>{l}</span>}
          onSubmitBlind={onSubmitBlind}
        />,
      );
    };

    act(() => renderShell("deep_atelier", false));
    expect(container!.querySelector('[data-testid="mock-deep-atelier"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="mock-sprint-exam"]')).toBeNull();
    expect(container!.textContent).toContain("E2 独立实印7");
    expect(container!.textContent).toContain("E1 受助空印3");

    act(() => renderShell("sprint_exam", false));
    expect(container!.querySelector('[data-testid="mock-sprint-exam"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="mock-deep-atelier"]')).toBeNull();

    // Enter closed-book 48h blind test: BOTH old hosts (and their tutor hint buttons) MUST be unmounted from DOM!
    act(() => renderShell("sprint_exam", true));
    expect(container!.querySelector('[data-testid="mock-sprint-exam"]')).toBeNull();
    expect(container!.querySelector('[data-testid="mock-deep-atelier"]')).toBeNull();
    expect(container!.textContent).not.toContain("助教提示按钮");

    const ansInput = container!.querySelector("input")!;
    act(() => {
      setNativeInputValue(ansInput, "2/3");
    });
    // Switching mode during closed_book_active preserves the in-progress answer for the same itemId!
    act(() => renderShell("deep_atelier", true));
    expect((container!.querySelector("input") as HTMLInputElement).value).toBe("2/3");

    const submitBtn = container!.querySelector('button[type="submit"]') as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });
    expect(onSubmitBlind).toHaveBeenCalledTimes(1);
    expect(onSubmitBlind).toHaveBeenCalledWith({ itemId: "blind-item-42", answer: "2/3" });
  });
});
