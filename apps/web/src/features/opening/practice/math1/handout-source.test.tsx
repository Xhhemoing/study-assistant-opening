// @vitest-environment jsdom
import { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HandoutPractice } from "./handout-practice";
import { getMath1Curriculum } from "./math1-curriculum-loader";

vi.mock("./math1-compiled-pack-panel", () => ({ Math1ImportedRetests: () => null }));
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const input = () => host.querySelector("textarea")!;
const picker = () => host.querySelector<HTMLInputElement>('input[type="file"]')!;
const original = "Problem 8. What is 21 times 4?";
const sendFiles = async (action: "drop" | "paste" | "change", ...files: File[]) => {
  const event = new Event(action, { bubbles: true, cancelable: true });
  if (action === "change") Object.defineProperty(picker(), "files", { value: files, configurable: true });
  else Object.assign(event, action === "drop" ? { dataTransfer: { files } } : { clipboardData: { files } });
  await act(async () => { (action === "change" ? picker() : input()).dispatchEvent(event); });
  return event;
};
const remove = () => act(async () => {
  [...host.querySelectorAll("button")].find(b => b.textContent === "移除文件")!.click();
});
const render = async (guest = true) => {
  await act(async () => root.render(<HandoutPractice guest={guest} curriculum={getMath1Curriculum()} />));
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), original);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:question");
    static revokeObjectURL = vi.fn();
  });
  vi.stubGlobal("Image", class { decode = async () => {}; });
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it("keeps the pasted draft across invalid files, drop, edits, removal and ordinary paste", async () => {
  await render();
  expect((await sendFiles("paste")).defaultPrevented).toBe(false);
  const file = Object.assign(new File(["input"], "test.txt"), { text: async () => "Problem 7. Compute 31 - 8." });
  await sendFiles("change", new File(["x"], "bad.exe"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("支持");
  expect(input().value).toBe(original);
  await sendFiles("drop", file, file);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("一次");
  expect((await sendFiles("drop", file)).defaultPrevented).toBe(true);
  expect(input().value).toBe(await file.text());
  await sendFiles("paste", file);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("移除");
  await remove();
  expect(input().value).toBe(original);
  expect(fetch).not.toHaveBeenCalled();
});

it("shows an image locally without transmitting guest work and releases the preview on removal", async () => {
  await render();
  expect((await sendFiles("paste", new File(["x"], "photo.png", { type: "image/png" }))).defaultPrevented).toBe(true);
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  expect(input().value).toBe(original);
  await remove();
  expect(host.querySelector('img[alt="题目原图"]')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:question");
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["拍题", "选择文件"])("opens %s before hydration and keeps the selected photo", async label => {
  await act(async () => root.unmount());
  const page = <HandoutPractice guest curriculum={getMath1Curriculum()} />;
  host.innerHTML = renderToString(page);
  const file = host.querySelector<HTMLInputElement>(label === "拍题" ? "input[capture]" : "input[type=file]:not([capture])")!;
  const choose = vi.fn();
  file.addEventListener("click", choose);
  [...host.querySelectorAll<HTMLElement>("button,label")].find(el => el.textContent === label)!.click();
  Object.defineProperty(file, "files", { value: [new File(["a"], "early.jpg", { type: "image/jpeg" })] });
  await act(async () => { root = hydrateRoot(host, page); });
  expect(choose).toHaveBeenCalledOnce();
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("offers the rear camera without losing a draft or sending the photo", async () => {
  await render();
  const camera = host.querySelector<HTMLInputElement>('input[capture="environment"]')!;
  const choose = vi.fn();
  camera.addEventListener("click", choose);
  [...host.querySelectorAll<HTMLElement>("button,label")].find(b => b.textContent === "拍题")!.click();
  expect(choose).toHaveBeenCalledOnce();
  Object.defineProperty(camera, "files", { value: [new File(["a"], "exam.jpg", { type: "image/jpeg" })] });
  await act(async () => { camera.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector('img[alt="题目原图"]')).not.toBeNull();
  expect(input().value).toBe(original);
  expect(fetch).not.toHaveBeenCalled();
});

it("offers manual input when recognition is unavailable without submitting a photo or a model job", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ items: [
    { key: "vision_model", ok: false, severity: "soft", detail: "", fixHint: "" },
  ] }));
  await render(false);
  await sendFiles("paste", new File(["x"], "photo.png", { type: "image/png" }));
  expect(host.textContent).toContain("当前无法自动识别");
  expect(input().matches(":disabled")).toBe(false);
  expect(input().value).toBe(original);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/api/opening/ai-readiness", expect.objectContaining({ cache: "no-store" }));
});
