// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { OpeningApi } from "../client/api";
import { MemoryPanel } from "./memory-panel";

vi.mock("../v3/motion/view-transition", () => ({ TransitionLink: ({ children, ...props }: { children: ReactNode; href: string }) => <a {...props}>{children}</a> }));

it("routes candidate decisions to the inbox while keeping confirmed memory management", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const at = "2026-10-26T00:00:00.000Z";
  const api = {
    listCandidates: vi.fn(async () => [{ id: "candidate", sourceTurnId: "turn", sourceIds: [], status: "pending", version: 0,
      candidate: { kind: "memory", text: "偏好分步推导", temporary: false }, createdAt: at }]),
    listMemory: vi.fn(async () => ({ items: [{ id: "memory", kind: "confirmed", status: "active", text: "已确认的学习偏好", sourceTurnIds: [], createdAt: at, version: 1 }] })),
    decideMemoryCandidate: vi.fn(),
  } as unknown as OpeningApi;
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<MemoryPanel api={api} />));
    expect(host.textContent).toContain("已确认的学习偏好");
    expect([...host.querySelectorAll("button")].map(button => button.textContent)).toContain("删除记忆");
    expect([...host.querySelectorAll("button")].map(button => button.textContent)).not.toEqual(expect.arrayContaining(["确认", "不记住"]));
    expect(host.querySelector('a[href="/opening/suggestions"]')?.textContent).toContain("确认记忆");
    expect(api.listCandidates).not.toHaveBeenCalled();
    expect(api.decideMemoryCandidate).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("submits bitemporal misconception corrections and surfaces server failures", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const at = "2026-10-26T00:00:00.000Z";
  const edgeId = "123e4567-e89b-42d3-a456-426614174000";
  const api = {
    listMemory: vi.fn(async () => ({ items: [] })),
    decideMemory: vi.fn(),
  } as unknown as OpeningApi;
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ code: "NOT_FOUND", message: "找不到这条待纠偏的学习记录。" }, { status: 404 }),
    )
    .mockResolvedValueOnce(
      Response.json({ edgeId, revisionId: "rev-1", txAt: at, status: "learner_reported", disposition: "clarified" }),
    );
  vi.stubGlobal("fetch", fetchMock);

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<MemoryPanel api={api} />));
    const toggle = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("错因记忆纠偏"),
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await act(async () => toggle.click());
    const edgeInput = host.querySelector<HTMLInputElement>('input[aria-label="错因记录 ID"]')!;
    const dispositionSelect = host.querySelector<HTMLSelectElement>('select[aria-label="纠偏类型"]')!;
    const summaryInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="纠偏说明"]')!;
    const form = host.querySelector<HTMLFormElement>('form[aria-label="错因记忆纠偏表单"]')!;

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(edgeInput, edgeId);
      edgeInput.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(dispositionSelect, "clarified");
      dispositionSelect.dispatchEvent(new Event("change", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(summaryInput, "重新推导后已理解边界条件");
      summaryInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("找不到这条待纠偏的学习记录");

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/opening/memory/bitemporal-correction",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          edgeId,
          disposition: "clarified",
          summary: "重新推导后已理解边界条件",
        }),
      }),
    );
    expect(host.querySelector('[role="status"]')?.textContent).toContain("已提交错因记忆纠偏");
    expect(edgeInput.value).toBe("");
    expect(summaryInput.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
