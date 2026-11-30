// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UploadDropzone } from "./upload-dropzone";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function createDragEvent(type: string, dataTransfer?: { types?: string[]; files?: File[]; items?: Array<{ kind: string }>; dropEffect?: string }) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  if (dataTransfer) {
    Object.defineProperty(event, "dataTransfer", {
      configurable: true,
      value: {
        types: dataTransfer.types ?? [],
        files: dataTransfer.files ?? [],
        items: dataTransfer.items ?? [],
        dropEffect: dataTransfer.dropEffect ?? "none",
      },
    });
  }
  return event;
}

async function dispatch(target: EventTarget, event: Event) {
  await act(async () => {
    target.dispatchEvent(event);
  });
}

describe("UploadDropzone drag overlay and reset behavior", () => {
  it("tracks nested dragenter/dragleave depth without flickering and accepts dropped files", async () => {
    const onFiles = vi.fn();
    await act(async () => root.render(createElement(UploadDropzone, { onFiles })));

    const dropzone = container.querySelector<HTMLElement>('[role="button"]')!;
    const nestedLabel = dropzone.querySelector("p")!;

    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();

    // Enter dropzone (depth 0 -> 1)
    await dispatch(dropzone, createDragEvent("dragenter", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).not.toBeNull();
    expect(dropzone.getAttribute("data-dragging")).toBe("true");

    // Cross into nested child (depth 1 -> 2), then leave parent (depth 2 -> 1): must stay active
    await dispatch(nestedLabel, createDragEvent("dragenter", { types: ["Files"] }));
    await dispatch(dropzone, createDragEvent("dragleave", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).not.toBeNull();

    // Final leave (depth 1 -> 0): hides overlay
    await dispatch(dropzone, createDragEvent("dragleave", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();
    expect(dropzone.getAttribute("data-dragging")).toBeNull();

    // Re-enter and drop a valid file
    const pdf = new File(["pdf-bytes"], "lecture.pdf", { type: "application/pdf" });
    await dispatch(dropzone, createDragEvent("dragenter", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).not.toBeNull();

    const dropEvent = createDragEvent("drop", { types: ["Files"], files: [pdf] });
    await dispatch(dropzone, dropEvent);
    expect(dropEvent.defaultPrevented).toBe(true);
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([pdf]);
  });

  it("ignores in-page text and element drags that do not carry Files", async () => {
    const onFiles = vi.fn();
    await act(async () => root.render(createElement(UploadDropzone, { onFiles })));

    const dropzone = container.querySelector<HTMLElement>('[role="button"]')!;
    const enterText = createDragEvent("dragenter", { types: ["text/plain", "text/html"], items: [{ kind: "string" }] });
    const overText = createDragEvent("dragover", { types: ["text/plain"], items: [{ kind: "string" }] });
    const dropText = createDragEvent("drop", { types: ["text/plain"], files: [] });

    await dispatch(dropzone, enterText);
    await dispatch(dropzone, overText);
    expect(enterText.defaultPrevented).toBe(false);
    expect(overText.defaultPrevented).toBe(false);
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();

    await dispatch(dropzone, dropText);
    expect(dropText.defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it.each(["dragend", "blur", "Escape"] as const)("force-resets nested drag depth on %s", async (trigger) => {
    await act(async () => root.render(createElement(UploadDropzone, { onFiles: vi.fn() })));

    const dropzone = container.querySelector<HTMLElement>('[role="button"]')!;
    const nested = dropzone.querySelector("p")!;

    await dispatch(dropzone, createDragEvent("dragenter", { types: ["Files"] }));
    await dispatch(nested, createDragEvent("dragenter", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).not.toBeNull();

    if (trigger === "Escape") {
      await dispatch(window, new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    } else {
      await dispatch(window, new Event(trigger));
    }

    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();
    expect(dropzone.getAttribute("data-dragging")).toBeNull();

    // After forced reset, a single dragenter + single dragleave cleanly toggles without leftover depth.
    await dispatch(dropzone, createDragEvent("dragenter", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).not.toBeNull();
    await dispatch(dropzone, createDragEvent("dragleave", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();
  });

  it("blocks overlay activation and re-entrant file drops while disabled or uploading", async () => {
    const onFiles = vi.fn();
    await act(async () => root.render(createElement(UploadDropzone, { disabled: true, onFiles })));

    const dropzone = container.querySelector<HTMLElement>('[role="button"]')!;
    const enterEvent = createDragEvent("dragenter", { types: ["Files"] });
    const overEvent = createDragEvent("dragover", { types: ["Files"] });
    await dispatch(dropzone, enterEvent);
    await dispatch(dropzone, overEvent);

    expect(enterEvent.defaultPrevented).toBe(true);
    expect(overEvent.defaultPrevented).toBe(true);
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();

    const pdf = new File(["pdf"], "blocked.pdf", { type: "application/pdf" });
    const dropEvent = createDragEvent("drop", { types: ["Files"], files: [pdf] });
    await dispatch(dropzone, dropEvent);

    expect(dropEvent.defaultPrevented).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();

    // Switching to disabled mid-drag immediately hides the overlay and clears depth.
    await act(async () => root.render(createElement(UploadDropzone, { disabled: false, onFiles })));
    await dispatch(dropzone, createDragEvent("dragenter", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")).not.toBeNull();

    await act(async () => root.render(createElement(UploadDropzone, { disabled: true, onFiles })));
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();

    await act(async () => root.render(createElement(UploadDropzone, { disabled: false, onFiles })));
    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();
  });

  it("validates dropped files and preserves keyboard trigger in compact mode", async () => {
    const onFiles = vi.fn();
    await act(async () => root.render(createElement(UploadDropzone, { compact: true, multiple: false, onFiles })));

    const dropzone = container.querySelector<HTMLElement>('[role="button"]')!;
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const click = vi.spyOn(input, "click");

    await dispatch(dropzone, new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(click).toHaveBeenCalledTimes(1);

    await dispatch(dropzone, createDragEvent("dragenter", { types: ["Files"] }));
    expect(container.querySelector("[data-file-drop-overlay]")?.textContent).toContain("松开添加");

    const good = new File(["ok"], "a.pdf", { type: "application/pdf" });
    const second = new File(["ok"], "b.pdf", { type: "application/pdf" });
    const bad = new File(["x"], "photo.heic", { type: "image/heic" });
    await dispatch(dropzone, createDragEvent("drop", { types: ["Files"], files: [bad, good, second] }));

    expect(container.querySelector("[data-file-drop-overlay]")).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("不支持的文件类型");
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([good]);
  });
});
