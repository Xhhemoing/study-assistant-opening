// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handoffStorageKey } from "./handoff-client";
import { TryContinuationRedeem } from "./try-continuation-redeem";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  window.sessionStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

it("renders nothing and skips POST when no stored handoff receipt matches", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  act(() => {
    root.render(<TryContinuationRedeem challenge="limit" step={0} locale="zh" />);
  });
  await flushMicrotasks();

  expect(fetchMock).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
});

it("redeems once under StrictMode and renders the saved status notice in Chinese", async () => {
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "limit", step: 0, receipt: "signed.strict" }),
  );
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ replayed: false }), { status: 201 }),
  );
  vi.stubGlobal("fetch", fetchMock);

  act(() => {
    root.render(
      <StrictMode>
        <TryContinuationRedeem challenge="limit" step={0} locale="zh" />
      </StrictMode>,
    );
  });
  await flushMicrotasks();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    "这次的错因已保存，之后可以复习。",
  );
  expect(JSON.parse(window.sessionStorage.getItem(handoffStorageKey)!)).toEqual({
    challenge: "limit",
    step: 0,
    settled: true,
  });
});

it("clears the previous save notice while a different question or step is still pending", async () => {
  const open = async (challenge: "limit" | "matrix", step: number) => {
    window.sessionStorage.setItem(handoffStorageKey, JSON.stringify({ challenge, step, receipt: "test." + challenge + step }));
    await act(async () => root.render(<TryContinuationRedeem challenge={challenge} step={step} locale="zh" />));
  };
  let finish!: (response: Response) => void;
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response("{}", { status: 201 }))
    .mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal("fetch", fetchMock);
  await open("limit", 0);
  expect(host.querySelector('[role="status"]')?.textContent).toBe("这次的错因已保存，之后可以复习。");
  await open("matrix", 0);
  expect.soft(host.querySelector('[role="status"]')).toBeNull();
  await act(async () => finish(new Response("{}", { status: 503 })));
  expect(host.textContent).toContain("暂时未能同步");
  await open("matrix", 1);
  expect.soft(host.querySelector('[role="status"]')).toBeNull();
  await act(async () => finish(new Response("{}", { status: 401 })));
  expect(host.textContent).toContain("已过期");
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("renders English saved copy on replayed 200 response", async () => {
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "os_vm_tlb", step: 1, receipt: "signed.en" }),
  );
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ replayed: true }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);

  act(() => {
    root.render(<TryContinuationRedeem challenge="os_vm_tlb" step={1} locale="en" />);
  });
  await flushMicrotasks();

  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    "This mistake was saved for review.",
  );
});

it("renders expired notice and clears stale storage on 401", async () => {
  window.sessionStorage.setItem(
    handoffStorageKey,
    JSON.stringify({ challenge: "matrix", step: 2, receipt: "signed.expired" }),
  );
  const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 401 }));
  vi.stubGlobal("fetch", fetchMock);

  act(() => {
    root.render(<TryContinuationRedeem challenge="matrix" step={2} locale="zh" />);
  });
  await flushMicrotasks();

  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    "本次体验记录已过期，进入学习空间后仍可随时练习同类题目。",
  );
  expect(JSON.parse(window.sessionStorage.getItem(handoffStorageKey)!)).toEqual({
    challenge: "matrix",
    step: 2,
    settled: true,
  });
});

it("renders failed notice in English and keeps storage intact on 503", async () => {
  const stored = JSON.stringify({ challenge: "os_deadlock", step: 0, receipt: "signed.retry" });
  window.sessionStorage.setItem(handoffStorageKey, stored);
  const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
  vi.stubGlobal("fetch", fetchMock);

  act(() => {
    root.render(<TryContinuationRedeem challenge="os_deadlock" step={0} locale="en" />);
  });
  await flushMicrotasks();

  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    "Could not save this blind spot right now. Refresh to retry or enter your study space.",
  );
  expect(window.sessionStorage.getItem(handoffStorageKey)).toBe(stored);
});
