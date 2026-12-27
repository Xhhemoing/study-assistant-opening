// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadAttachment: vi.fn(),
  dispatchRun: vi.fn(),
}));
vi.mock("../super-agent/api", () => ({
  createSuperAgentApi: () => ({ uploadAttachment: mocks.uploadAttachment, dispatchRun: mocks.dispatchRun }),
}));

import { TodayAskBar } from "./today-dashboard";
import { consumeAgentIntake } from "../assistant/agent-intake";

let host: HTMLDivElement;
let root: Root;
const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  mocks.uploadAttachment.mockReset().mockResolvedValue({ id: "src-1" });
  mocks.dispatchRun.mockReset().mockResolvedValue({ run: { id: "run-1" } });
  assign.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("TodayAskBar unified upload-to-analysis omnibox", () => {
  it("keeps text-only ask flow and external source link intact", async () => {
    await act(async () => root.render(createElement(TodayAskBar)));
    expect(host.querySelector('[data-today-ask="true"]')).not.toBeNull();
    expect(host.querySelector('a[href="/opening/settings/connections"]')?.textContent).toContain("外部资料源");
    const input = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "解释中值定理");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(assign).toHaveBeenCalledOnce();
    const url = new URL(assign.mock.calls[0]![0], "https://study.invalid");
    expect(url.pathname).toBe("/opening/agent");
    expect(decodeURIComponent(url.search)).not.toContain("中值定理");
    const id = url.searchParams.get("intake")!;
    expect(consumeAgentIntake(id)?.text).toBe("解释中值定理");
    expect(consumeAgentIntake(id)).toBeNull();
    expect(mocks.uploadAttachment).not.toHaveBeenCalled();
  });

  it("keeps the question when the browser cannot save it for navigation", async () => {
    await act(async () => root.render(createElement(TodayAskBar)));
    const input = host.querySelector<HTMLInputElement>('input[aria-label="向 AI 提问"]')!;
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    try {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "我还在算坐标");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(assign).not.toHaveBeenCalled();
      expect(input.value).toBe("我还在算坐标");
      expect(host.textContent).toContain("复制");
    } finally { blocked.mockRestore(); }
  });

  it("uploads valid file and dispatches agent run on drop/pick", async () => {
    await act(async () => root.render(createElement(TodayAskBar)));
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const pdf = new File(["%PDF-1.4"], "exam.pdf", { type: "application/pdf" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [pdf] });
    await act(async () => { fileInput.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(mocks.uploadAttachment).toHaveBeenCalledWith(pdf);
    expect(mocks.dispatchRun).toHaveBeenCalledWith({
      text: "请结合上传的题目或材料进行解析与讲解",
      sourceIds: ["src-1"],
    });
    expect(mocks.dispatchRun.mock.calls[0]?.[0]).not.toHaveProperty("courseId");
    expect(assign).toHaveBeenCalledWith("/opening/agent?run=run-1");
  });

  it("rejects unsupported files inline without uploading", async () => {
    await act(async () => root.render(createElement(TodayAskBar)));
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const bad = new File(["mz"], "malware.exe", { type: "application/x-msdownload" });
    Object.defineProperty(fileInput, "files", { configurable: true, value: [bad] });
    await act(async () => { fileInput.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("不支持的文件类型");
    expect(mocks.uploadAttachment).not.toHaveBeenCalled();
    expect(mocks.dispatchRun).not.toHaveBeenCalled();
  });
});
