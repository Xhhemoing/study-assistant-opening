// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { OpeningApi } from "../client/api";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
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
    expect(host.querySelector('a[href="/opening/agent?panel=suggestions"]')?.textContent).toContain("确认记忆");
    expect(api.listCandidates).not.toHaveBeenCalled();
    expect(api.decideMemoryCandidate).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it("loads active misconception edges, submits correction for the selected edge, and preserves input on uncertain network errors", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const at = "2026-10-26T00:00:00.000Z";
  const edgeA = "123e4567-e89b-42d3-a456-426614174000";
  const edgeB = "223e4567-e89b-42d3-a456-426614174000";
  const edges = [
    { edgeId: edgeA, revisionId: "rev-a", conceptKey: "limit", misconceptionCode: "lhopital-preconditions", summary: "未检验 0/0 条件直接使用洛必达", status: "candidate", learnerDisposition: null },
    { edgeId: edgeB, revisionId: "rev-b", conceptKey: "integral", misconceptionCode: "substitution-bounds", summary: "换元后漏改积分上下限", status: "verified", learnerDisposition: null },
  ];
  const api = {
    listMemory: vi.fn(async () => ({ items: [] })),
    decideMemory: vi.fn(),
  } as unknown as OpeningApi;
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: edges }))
    .mockResolvedValueOnce(
      Response.json({ error: { code: "NOT_FOUND", message: "找不到这条待纠偏的学习记录。" } }, { status: 404 }),
    )
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ items: [edges[0]!] }))
    .mockResolvedValueOnce(
      Response.json({ error: { code: "GATEWAY_TIMEOUT", message: "Gateway Timeout" } }, { status: 504 }),
    )
    .mockResolvedValueOnce(Response.json({ items: [edges[0]!] }))
    .mockResolvedValueOnce(
      Response.json({ edgeId: edgeA, revisionId: "rev-a2", txAt: at, status: "learner_reported", disposition: "clarified" }),
    )
    .mockResolvedValueOnce(
      Response.json({ items: [{ ...edges[0]!, revisionId: "rev-a2", status: "learner_reported", learnerDisposition: "clarified", summary: "重新推导后已理解边界条件" }] }),
    );
  vi.stubGlobal("fetch", fetchMock);

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<MemoryPanel api={api} />));
    const toggle = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.includes("更正记录"),
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await act(async () => toggle.click());
    const edgeSelect = host.querySelector<HTMLSelectElement>('select[aria-label="选择要更正的记录"]')!;
    expect([...edgeSelect.options].map((option) => option.value)).toEqual([edgeA, edgeB]);
    const dispositionSelect = host.querySelector<HTMLSelectElement>('select[aria-label="更正类型"]')!;
    const summaryInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="更正说明"]')!;
    const form = host.querySelector<HTMLFormElement>('form[aria-label="更正记录表单"]')!;

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(edgeSelect, edgeB);
      edgeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(dispositionSelect, "clarified");
      dispositionSelect.dispatchEvent(new Event("change", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(summaryInput, "重新推导后已理解边界条件");
      summaryInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Server 404 surfaces cleanly and targets selected edgeB
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/opening/memory/bitemporal-correction",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          edgeId: edgeB,
          disposition: "clarified",
          summary: "重新推导后已理解边界条件",
        }),
      }),
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("找不到这条待更正的学习记录");

    // Network failure reports uncertain outcome, preserves inputs, blocks resubmit, and offers reload
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const uncertainAlert = host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(uncertainAlert).toContain("提交结果未确认");
    expect(uncertainAlert).not.toContain("未提交");
    expect(edgeSelect.value).toBe(edgeB);
    expect(summaryInput.value).toBe("重新推导后已理解边界条件");
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    // Programmatic form submit must also be ignored until reread succeeds.
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const reloadButton = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent === "重新读取当前记录",
    )!;
    // Failed recovery GET must keep uncertain warning, disabled submit + reload button, and surface reload error.
    await act(async () => reloadButton.click());
    const alertsText = [...host.querySelectorAll('[role="alert"]')].map((el) => el.textContent).join(" ");
    expect(alertsText).toContain("提交结果未确认");
    expect(alertsText).toContain("可更正记录暂时无法读取");
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect([...host.querySelectorAll<HTMLButtonElement>("button")].some((button) => button.textContent === "重新读取当前记录")).toBe(true);

    // Succeeding reload where selected edgeB disappeared clears selection instead of silently targeting edgeA.
    await act(async () => reloadButton.click());
    expect(edgeSelect.value).toBe("");
    expect(summaryInput.value).toBe("重新推导后已理解边界条件");
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);

    // Explicitly choosing edgeA enables submission; HTTP 504 enters uncertain-outcome recovery and preserves draft.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(edgeSelect, edgeA);
      edgeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("提交结果未确认");
    expect(summaryInput.value).toBe("重新推导后已理解边界条件");
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);

    const reloadAfter504 = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent === "重新读取当前记录",
    )!;
    await act(async () => reloadAfter504.click());
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      8,
      "/api/opening/memory/bitemporal-correction",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          edgeId: edgeA,
          disposition: "clarified",
          summary: "重新推导后已理解边界条件",
        }),
      }),
    );
    expect(host.querySelector('[role="status"]')?.textContent).toContain("已提交记录更正");
    expect(host.querySelector("[data-persisted-misconception-state]")?.textContent).toContain("学习者自报");
    expect(host.querySelector("[data-persisted-misconception-state]")?.textContent).toContain("补充说明");
    expect(summaryInput.value).toBe("");

    await act(async () => { setOpeningLocale("en"); });
    expect(host.querySelector('form[aria-label="Correct record form"]')).not.toBeNull();
    expect(host.textContent).toContain("Correct record");
    expect(host.textContent).toContain("Submit correction");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Record correction submitted");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    resetOpeningLocale();
    vi.unstubAllGlobals();
  }
});
