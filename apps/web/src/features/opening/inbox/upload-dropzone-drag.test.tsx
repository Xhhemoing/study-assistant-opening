// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UploadDropzone } from "./upload-dropzone";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

function dragEvent(type: string, withFile = true): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const files = withFile ? [new File(["pdf"], "notes.pdf", { type: "application/pdf" })] : [];
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files } });
  return event;
}
const overlay = () => document.querySelector("[data-file-drop-overlay]");

it("counts drag depth so child dragleave does not flicker the drop state", async () => {
  const onFiles = vi.fn();
  await act(async () => root.render(<UploadDropzone onFiles={onFiles} />));
  const zone = host.querySelector('[role="button"]')!;
  const child = zone.querySelector("div")!;
  expect(overlay()).toBeNull();

  await act(async () => { zone.dispatchEvent(dragEvent("dragenter")); });
  expect(overlay()).not.toBeNull();
  // 内部的文字/图标也会冒泡 dragenter+dragleave；计数不为 0 时投放态保持不动。
  await act(async () => {
    zone.dispatchEvent(dragEvent("dragenter"));
    child.dispatchEvent(dragEvent("dragleave"));
  });
  expect(overlay()).not.toBeNull();
  await act(async () => { zone.dispatchEvent(dragEvent("dragleave")); });
  expect(overlay()).toBeNull();

  await act(async () => { zone.dispatchEvent(dragEvent("dragenter")); });
  expect(overlay()).not.toBeNull();
  await act(async () => { zone.dispatchEvent(dragEvent("drop")); });
  // 零渐变硬切：drop 后浮层立即消失，不留残影。
  expect(overlay()).toBeNull();
  expect(onFiles).toHaveBeenCalledOnce();
});
