// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { cropInk, InkSelection, paperBox, readInkReply } from "./ink-selection";
import { evaluateDirection } from "../practice/math1/form-probe";
import { handoutQuestion } from "../practice/math1/handout-question";

vi.mock("../../auth/session-identity", () => ({
  getVerifiedSessionNamespace: () => "user1:workspace1",
  getVerifiedSessionIdentity: () => ({ id: "user1", workspaceId: "workspace1" }),
}));
vi.mock("../v3/motion/view-transition", () => ({ TransitionLink: "a" }));

it("keeps the same work and separates the requested depth", () => {
  const q = { packId: "p", itemId: "i", label: "Q3", en: false, prompt: "4x² + 12xy + 9y²",
    answer: "PD", reasoning: "两个平方项系数为正" };
  expect(handoutQuestion(q, false)).toContain(q.reasoning);
  expect(handoutQuestion(q, true)).toContain(q.answer);
  expect(handoutQuestion(q, false)).not.toEqual(handoutQuestion(q, true));
});

it("recomputes a direction when the cross term changes", () => {
  const prompt = "Classify q(x,y) = 4x² + 12xy + 9y² over the reals.";
  expect(evaluateDirection(prompt, "3", "−2")?.value).toBe(0);
  expect(evaluateDirection(prompt.replace("12xy", "14xy"), "3", "-2")?.value).toBe(-12);
  expect(evaluateDirection(prompt, "", "-2")).toBeNull();
});

it("crops reverse selections without including undone strokes", () => {
  const region = paperBox({ x: 100, y: 60 }, { x: 10, y: 20 });
  expect(region).toEqual({ x: 10, y: 20, width: 90, height: 40 });
  const ctx = { fillRect: vi.fn(), translate: vi.fn(), scale: vi.fn(), stroke: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }) };
  vi.stubGlobal("Path2D", class { constructor(public path: string) {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,example");
  try {
    expect(cropInk(["visible", "undone"], 1, region)).toMatch(/^data:image/);
    expect(ctx.translate).toHaveBeenCalledWith(-10, -20);
    expect(ctx.stroke.mock.calls).toEqual([[{ path: "visible" }]]);
  } finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});

it("requires a deliberate request and an editable transcript before adding anything", async () => {
  const image = "data:image/png;base64,example";
  const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true, source: "vision_gateway",
    steps: ["H12=5"], finalAnswer: "5", uncertainties: ["sign"] }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const use = vi.fn();
  try {
    await act(async () => root.render(<InkSelection image={image} onDismiss={vi.fn()} onUse={use} disabled={false} />));
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => host.querySelectorAll("button")[1]!.click());
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ imageDataUrl: image });
    const area = host.querySelector("textarea")!;
    expect(area.value).toBe("H12=5");
    expect(use).not.toHaveBeenCalled();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "H12=-5");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelectorAll("button")[1]!.click());
    expect(use).toHaveBeenCalledWith("H12=-5");
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

it("does not pass manual fallback off as vision", () => {
  expect(readInkReply({ ok: true, source: "manual_confirm_fallback", steps: ["wrong"], finalAnswer: "", uncertainties: [] })).toHaveProperty("error");
});
