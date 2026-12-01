// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StartComposer, type ContextChip } from "./start-composer";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});

function setTextareaValue(element: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("StartComposer", () => {
  it("supports custom aria-label, enabled capture/upload tools, secondary continue action, @ context picker, and submit", async () => {
    const onSubmit = vi.fn();
    const onSecondary = vi.fn();
    const available: ContextChip[] = [
      { id: "course:1", label: "线性代数", kind: "course" },
      { id: "source:2", label: "lec03.pdf", kind: "source" },
    ];

    function Harness() {
      const [draft, setDraft] = useState("");
      const [selected, setSelected] = useState<ContextChip[]>([]);
      return createElement(StartComposer, {
        hideHeader: true,
        hideFooterNav: true,
        draft,
        onDraftChange: setDraft,
        inputAriaLabel: "向 AI 提问",
        submitLabel: "派发任务",
        context: selected,
        availableContext: available,
        onAddContext: chip => setSelected(curr => [...curr, chip]),
        onRemoveContext: id => setSelected(curr => curr.filter(item => item.id !== id)),
        onSubmit,
        secondaryAction: {
          label: "继续提问",
          disabled: !draft.trim(),
          onClick: onSecondary,
        },
        examples: ["读讲义并排冲刺计划"],
      });
    }

    await act(async () => {
      root.render(createElement(Harness));
    });

    const input = host.querySelector('textarea[aria-label="向 AI 提问"]') as HTMLTextAreaElement;
    expect(input).not.toBeNull();
    expect(input.disabled).toBe(false);

    const buttons = Array.from(host.querySelectorAll("button"));
    const captureBtn = buttons.find(b => b.textContent?.trim() === "拍题")!;
    const uploadBtn = buttons.find(b => b.textContent?.trim() === "上传")!;
    const continueBtn = buttons.find(b => b.textContent?.trim() === "继续提问")!;
    const submitBtn = buttons.find(b => b.textContent?.includes("派发任务"))!;
    const contextBtn = buttons.find(b => b.textContent?.trim() === "上下文")!;

    expect(captureBtn.disabled).toBe(false);
    expect(uploadBtn.disabled).toBe(false);
    expect(continueBtn.disabled).toBe(true);
    expect(submitBtn.disabled).toBe(true);

    // Open @ context picker and attach a course chip
    await act(async () => {
      contextBtn.click();
    });
    const option = Array.from(host.querySelectorAll("button")).find(b =>
      b.textContent?.includes("线性代数"),
    )!;
    expect(option).toBeTruthy();
    await act(async () => {
      option.click();
    });
    expect(host.textContent).toContain("线性代数");
    const removeChip = host.querySelector('button[aria-label="不使用 线性代数"]') as HTMLButtonElement;
    expect(removeChip).not.toBeNull();

    // Fill via example pill
    const exampleBtn = Array.from(host.querySelectorAll("button")).find(
      b => b.textContent?.trim() === "读讲义并排冲刺计划",
    )!;
    await act(async () => {
      exampleBtn.click();
    });
    expect(input.value).toBe("读讲义并排冲刺计划");
    expect(continueBtn.disabled).toBe(false);
    expect(submitBtn.disabled).toBe(false);

    // Trigger secondary continue action
    await act(async () => {
      continueBtn.click();
    });
    expect(onSecondary).toHaveBeenCalledTimes(1);

    // Update draft and submit primary dispatch
    await act(async () => {
      setTextareaValue(input, "出一组盲测题");
    });
    await act(async () => {
      submitBtn.click();
    });
    expect(onSubmit).toHaveBeenCalledWith("出一组盲测题", []);

    // Remove context chip
    await act(async () => {
      removeChip.click();
    });
    expect(host.querySelector('button[aria-label="不使用 线性代数"]')).toBeNull();
  });

  it("locks textarea, context, and attachment controls while onSubmit is pending and resets file input value", async () => {
    let resolveSubmit!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>(resolve => {
          resolveSubmit = resolve;
        }),
    );

    function Harness() {
      const [draft, setDraft] = useState("帮我解析这道题");
      const [selected, setSelected] = useState<ContextChip[]>([
        { id: "course:1", label: "线性代数", kind: "course" },
      ]);
      return createElement(StartComposer, {
        hideHeader: true,
        hideFooterNav: true,
        draft,
        onDraftChange: setDraft,
        inputAriaLabel: "消息输入",
        submitLabel: "派发任务",
        context: selected,
        availableContext: [{ id: "source:2", label: "lec03.pdf", kind: "source" }],
        onAddContext: chip => setSelected(curr => [...curr, chip]),
        onRemoveContext: id => setSelected(curr => curr.filter(item => item.id !== id)),
        onSubmit,
        examples: ["出一组盲测题"],
      });
    }

    await act(async () => {
      root.render(createElement(Harness));
    });

    const file = new File([new Uint8Array([1, 2, 3])], "note.png", { type: "image/png" });
    const fileInput = host.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    let fakeValue = "C:\\fakepath\\note.png";
    Object.defineProperty(fileInput, "value", {
      configurable: true,
      get: () => fakeValue,
      set: next => {
        fakeValue = String(next);
      },
    });
    Object.defineProperty(fileInput, "files", {
      configurable: true,
      value: [file],
    });

    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toContain("note.png");
    expect(fileInput.value).toBe("");

    // Submit and keep promise pending
    const submitBtn = Array.from(host.querySelectorAll("button")).find(btn =>
      btn.textContent?.includes("派发任务"),
    )!;
    await act(async () => {
      submitBtn.click();
    });

    const textarea = host.querySelector('textarea[aria-label="消息输入"]') as HTMLTextAreaElement;
    const captureBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "拍题",
    )!;
    const uploadBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "上传",
    )!;
    const contextBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "上下文",
    )!;
    const removeFileBtn = host.querySelector('button[aria-label="移除 note.png"]') as HTMLButtonElement;
    const removeContextBtn = host.querySelector(
      'button[aria-label="不使用 线性代数"]',
    ) as HTMLButtonElement;
    const exampleBtn = Array.from(host.querySelectorAll("button")).find(
      btn => btn.textContent?.trim() === "出一组盲测题",
    )!;

    expect(textarea.disabled).toBe(true);
    expect(captureBtn.disabled).toBe(true);
    expect(uploadBtn.disabled).toBe(true);
    expect(contextBtn.disabled).toBe(true);
    expect(removeFileBtn.disabled).toBe(true);
    expect(removeContextBtn.disabled).toBe(true);
    expect(exampleBtn.disabled).toBe(true);

    // Resolve submission -> controls re-enable and attachments clear
    await act(async () => {
      resolveSubmit();
    });
    expect(textarea.disabled).toBe(false);
    expect(captureBtn.disabled).toBe(false);
    expect(uploadBtn.disabled).toBe(false);
    expect(contextBtn.disabled).toBe(false);
    expect(host.textContent).not.toContain("note.png");
  });
});
