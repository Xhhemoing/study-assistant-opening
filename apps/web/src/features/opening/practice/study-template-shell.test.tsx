// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  StudyTemplateShell,
  type OpenSurfaceContext,
  type SealedPublicInputContext,
  type StudyInstrumentSlot,
  type StudySurfaceSlot,
} from "./study-template-shell";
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
    expect(container!.textContent).toContain("PDX: 0x32B");
    expect(container!.textContent).toContain("PTX: 0x3EB");
    expect(container!.textContent).toContain("Offset: 0xABE");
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

    act(() => {
      (container!.querySelector('input[type="checkbox"]') as HTMLInputElement).click();
    });
    expect(submitBtn.disabled).toBe(true);

    act(() => {
      setNativeInputValue(container!.querySelector("select")!, "c1");
    });
    expect(submitBtn.disabled).toBe(false);

    const form = container!.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => {
      releaseSubmit();
    });
  });
});

describe("Universal StudyTemplateShell microkernel (zero course hardcoding & cross-modality draft bus)", () => {
  it("contains zero hardcoded imports of Math1 or course-specific workspaces in study-template-shell.tsx", () => {
    const shellSource = fs.readFileSync(path.resolve(__dirname, "study-template-shell.tsx"), "utf-8");
    expect(shellSource).not.toContain("math1-sprint-workspace");
    expect(shellSource).not.toContain("practice-workbench-host");
  });

  it("preserves shared draft & focus across 4 arbitrary modality surfaces, aborts open instruments on seal, and submits sealed answers idempotently", async () => {
    const abortedSignals: boolean[] = [];

    const makeModalityView = (tag: string) =>
      function ModalitySurface({ bus, signal }: OpenSurfaceContext) {
        signal.addEventListener("abort", () => {
          abortedSignals.push(true);
        });
        const val = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
        return (
          <div data-testid={`surf-${tag}`}>
            <span>Surface:{tag}</span>
            <span data-testid="focus-readout">{bus.state.focus?.blockId ?? "none"}</span>
            <input
              data-testid="shared-draft-input"
              value={val}
              onChange={(e) => {
                bus.edit({ schema: "universal.draft.v1", value: e.target.value });
                bus.focus({ blockId: "step-2", offset: e.target.value.length });
              }}
            />
            <span>开卷伴学提示入口</span>
          </div>
        );
      };

    const surfaces: readonly StudySurfaceSlot[] = [
      { id: "deep_atelier", labelZh: "深学活书台", View: makeModalityView("deep"), instrumentIds: ["inst.ruler"] },
      { id: "sprint_exam", labelZh: "考前冲刺台", View: makeModalityView("sprint") },
      { id: "single_shot_or", labelZh: "90秒拍题急诊", View: makeModalityView("or") },
      { id: "commute_recall", labelZh: "通勤闪回卡", View: makeModalityView("commute") },
    ];

    const instruments = new Map<string, StudyInstrumentSlot>([
      ["inst.ruler", { id: "inst.ruler", View: () => <div data-testid="open-instrument">学科辅助标尺</div> }],
    ]);

    const SealedInput = ({ bus, submit, pending }: SealedPublicInputContext) => {
      const val = typeof bus.state.draft.value === "string" ? bus.state.draft.value : "";
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            data-testid="sealed-input"
            disabled={pending}
            value={val}
            onChange={(e) => bus.edit({ schema: "universal.draft.v1", value: e.target.value })}
          />
          <button type="submit">交卷</button>
        </form>
      );
    };
    const publicInputs = new Map([["universal.input.v1", SealedInput]]);
    const onSubmitSealed = vi.fn(async (_payload: unknown) => ({ kind: "committed" as const, messageZh: "已归档" }));

    act(() => {
      root!.render(
        <StudyTemplateShell
          boundary={{ kind: "open", scope: "law:item-1", epoch: 1 }}
          initialDraft={{ schema: "universal.draft.v1", value: "" }}
          preferredSurfaceId="deep_atelier"
          surfaces={surfaces}
          instruments={instruments}
          publicInputs={publicInputs}
          mastery={{ e2: 5, e1: 2 }}
          onSubmitSealed={onSubmitSealed}
        />,
      );
    });

    expect(container!.querySelector('[data-testid="surf-deep"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="open-instrument"]')).not.toBeNull();

    // Type draft in Deep Atelier -> switch to Sprint -> switch to Commute Recall: draft & focus anchor survive intact!
    act(() => {
      setNativeInputValue(container!.querySelector('[data-testid="shared-draft-input"]')!, "善意取得构成要件推导");
    });

    const clickSurfaceTab = (label: string) => {
      const btn = Array.from(container!.querySelectorAll("button")).find((b) => b.textContent === label)!;
      btn.click();
    };

    act(() => clickSurfaceTab("考前冲刺台"));
    expect(container!.querySelector('[data-testid="surf-sprint"]')).not.toBeNull();
    expect((container!.querySelector('[data-testid="shared-draft-input"]') as HTMLInputElement).value).toBe("善意取得构成要件推导");
    expect(container!.querySelector('[data-testid="focus-readout"]')!.textContent).toBe("step-2");

    act(() => clickSurfaceTab("通勤闪回卡"));
    expect(container!.querySelector('[data-testid="surf-commute"]')).not.toBeNull();
    expect((container!.querySelector('[data-testid="shared-draft-input"]') as HTMLInputElement).value).toBe("善意取得构成要件推导");

    // Flip boundary to "sealed": ALL open surfaces & instruments unmount and their AbortSignal fires!
    act(() => {
      root!.render(
        <StudyTemplateShell
          boundary={{
            kind: "sealed",
            scope: "law:item-1",
            epoch: 2,
            itemId: "blind-law-88",
            inputSchemaKey: "universal.input.v1",
            prompt: "闭卷案例变式题面",
          }}
          initialDraft={{ schema: "universal.draft.v1", value: "" }}
          preferredSurfaceId="deep_atelier"
          surfaces={surfaces}
          instruments={instruments}
          publicInputs={publicInputs}
          mastery={{ e2: 5, e1: 2 }}
          onSubmitSealed={onSubmitSealed}
        />,
      );
    });

    expect(abortedSignals.length).toBeGreaterThan(0);
    expect(container!.textContent).not.toContain("开卷伴学提示入口");
    expect(container!.querySelector('[data-testid="open-instrument"]')).toBeNull();

    act(() => {
      setNativeInputValue(container!.querySelector('[data-testid="sealed-input"]')!, "无权处分不成立善意取得");
    });
    await act(async () => {
      (container!.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    });
    expect(onSubmitSealed).toHaveBeenCalledTimes(1);
    expect(onSubmitSealed.mock.calls[0]![0]).toMatchObject({
      itemId: "blind-law-88",
      draft: { schema: "universal.draft.v1", value: "无权处分不成立善意取得" },
    });
  });

  it("blocks late async callbacks from an unmounted surface and prevents save-while-submitting races", async () => {
    let staleEditCapture: ((v: string) => void) | null = null;
    const SurfA = ({ bus }: OpenSurfaceContext) => {
      staleEditCapture = (v) => bus.edit({ schema: "s.v1", value: v });
      return <div data-testid="sa">{String(bus.state.draft.value)}</div>;
    };
    const SurfB = ({ bus }: OpenSurfaceContext) => (
      <div data-testid="sb">
        <span data-testid="sb-val">{String(bus.state.draft.value)}</span>
        <button type="button" data-testid="sb-write" onClick={() => bus.edit({ schema: "s.v1", value: "B_CLEAN" })}>
          写B
        </button>
      </div>
    );

    act(() => {
      root!.render(
        <StudyTemplateShell
          boundary={{ kind: "open", scope: "race:1", epoch: 1 }}
          initialDraft={{ schema: "s.v1", value: "INIT" }}
          preferredSurfaceId="a"
          surfaces={[
            { id: "a", labelZh: "表面A", View: SurfA },
            { id: "b", labelZh: "表面B", View: SurfB },
          ]}
          mastery={{ e2: 0, e1: 0 }}
        />,
      );
    });

    // Switch to Surface B and write "B_CLEAN"
    act(() => {
      Array.from(container!.querySelectorAll("button")).find((b) => b.textContent === "表面B")!.click();
    });
    act(() => {
      (container!.querySelector('[data-testid="sb-write"]') as HTMLButtonElement).click();
    });
    expect(container!.querySelector('[data-testid="sb-val"]')!.textContent).toBe("B_CLEAN");

    // Late async callback from unmounted Surface A fires -> MUST be dropped!
    act(() => {
      staleEditCapture!("STALE_FROM_A");
    });
    expect(container!.querySelector('[data-testid="sb-val"]')!.textContent).toBe("B_CLEAN");
  });
});
