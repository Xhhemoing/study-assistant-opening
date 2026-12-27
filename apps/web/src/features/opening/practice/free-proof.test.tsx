// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../../../app/api/opening/practice/math1-exam/route";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { compileAndSealExamPack } from "./exam-pack-vault-service";
import { Math1CompiledPackPanel } from "./math1/math1-compiled-pack-panel";
import { firstProofIssue } from "./proof-review-service";
import * as cloud from "./math1-cloud-service";
import * as gateway from "../../../../../worker/src/runtime/model-gateway";

const rawText = "题面\t答案\t解析\nU、V为二阶正交矩阵，A=U diag(8,3)Vᵀ。求逆及最近奇异矩阵，求证任意奇异矩阵B无法更近（谱范数）。\t" +
  "A⁻¹=V diag(1/8,1/3)Uᵀ，最大奇异值1/3。A₀=8u₁v₁ᵀ，最小距离3。\tsealed-only";
const { publicPack, vaultToken } = compileAndSealExamPack({ rawText });
const post = (body: unknown, headers?: HeadersInit) => POST(new Request("http://localhost/api/opening/practice/math1-exam", {
  method: "POST", headers, body: JSON.stringify(body),
}));

it("keeps the proof strategy out of the import response and only opens it for this item", async () => {
  const { publicPack: pack, vaultToken: token } = await (await post({ action: "adapt_material", rawText })).json();
  expect(pack.items[0].freeProof).toBe(true);
  expect(JSON.stringify(pack)).not.toContain("ker B");
  const open = { action: "open_proof_guide", packId: pack.packId, vaultToken: token, itemId: pack.items[0].id };
  expect((await (await post(open)).json()).fields).toEqual(publicPack.items[0]!.fields);
  expect((await post({ ...open, itemId: "wrong" })).status).toBe(400);
});
it("lets the importing workspace review a proof and open its guide without exposing either across workspaces", async () => {
  vi.stubEnv("PUBLIC_BASE_URL", "http://localhost");
  const session = (workspaceId: string) => ({
    userId: "learner", scope: { ownerUserId: "learner", workspaceId },
    sql: vi.fn() as unknown as NonNullable<Awaited<ReturnType<typeof cloud.tryResolveMath1TutorContext>>["sql"]>,
  });
  const auth = vi.spyOn(cloud, "tryResolveMath1TutorContext").mockResolvedValue(session("a"));
  const call = vi.spyOn(gateway, "callMath1TutorGateway").mockResolvedValue({
    text: JSON.stringify({ questionClear: true, checks: ["ok"], goals: [{ kind: "example", line: 1 }, { kind: "bound", line: 0 }] }), firewallBlocked: false, blockedReason: null,
  });
  const headers = { origin: "http://localhost", "x-opening-session-namespace": "learner:a" };
  const imported = await post({ action: "adapt_material", rawText }, headers);
  expect(imported.status).toBe(200);
  const { publicPack: pack, vaultToken: token } = await imported.json();
  expect(token).toMatch(/^acct\./);
  expect(pack.items[0].fields).toBeUndefined();
  const item = { packId: pack.packId, vaultToken: token, itemId: pack.items[0].id };
  const guide = { ...item, action: "open_proof_guide" };
  const review = { ...item, action: "review_proof", proof: "取 C=8u₁v₁ᵀ，距离为3。" };
  expect((await (await post(guide, headers)).json()).fields).toEqual(publicPack.items[0]!.fields);
  expect((await (await post(review, headers)).json()).result).toMatchObject({ issue: "missing_bound" });
  auth.mockResolvedValue(session("b"));
  for (const action of [guide, review]) {
    expect((await post(action, headers)).status).toBe(401);
    expect((await post(action, { ...headers, "x-opening-session-namespace": "learner:b" })).status).toBe(400);
  }
  expect(call).toHaveBeenCalledTimes(1);
});
const evaluate = (checks: string[], attained = 1, bound = 0) =>
  firstProofIssue(JSON.stringify({ questionClear: true, checks, goals: [
    { kind: "example", line: attained }, { kind: "bound", line: bound },
  ] }), [1, 3, 4]);

it("uses the obligations of the actual proof, including methods with no construction or bound", () => {
  const check = (kind: string, line: number, questionClear = true) => firstProofIssue(JSON.stringify({
    questionClear, checks: ["ok", "ok"], goals: [{ kind: "claim", line: 1 }, { kind, line }],
  }), [2, 5]);
  expect(check("claim", 2)).toEqual({ status: "complete" });
  expect(check("base", 0)).toEqual({ status: "revise", issue: "missing_base", line: 5 });
  expect(check("direction", 0)).toMatchObject({ issue: "missing_direction" });
  expect(check("claim", 2, false)).toEqual({ status: "uncertain", reason: "question" });
  expect(check("arbitrary answer", 2)).toMatchObject({ status: "uncertain" });
});

it("requires both directions even if every supplied line is valid", () => {
  const valid = ["ok", "ok", "ok"];
  expect(evaluate(valid)).toEqual({ status: "revise", issue: "missing_bound", line: 4 });
  expect(evaluate(valid, 0, 1)).toMatchObject({ issue: "missing_example" });
  expect(evaluate(valid, 3, 1)).toEqual({ status: "complete" });
  expect(evaluate(["ok", "condition", "calculation"])).toEqual({ status: "revise", line: 3, issue: "condition" });
  expect(evaluate(["ok", "unclear", "circular"])).toEqual({ status: "uncertain", line: 3, reason: "unclear" });
  for (const result of [evaluate(valid, 1, 4), evaluate(["ok"], 1, 1), evaluate(valid, 0, 0),
    evaluate(["ok", "missing_bound", "ok"], 1, 2), firstProofIssue('{"solution":"spoiler"}', [1])]) {
    expect(result).toEqual({ status: "uncertain", reason: "incomplete" });
  }
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(compiled = { publicPack, vaultToken }) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const release = publishVerifiedSessionIdentity({ id: "learner", workspaceId: "workspace" });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<Math1CompiledPackPanel pack={compiled.publicPack} vaultToken={compiled.vaultToken} onClose={() => {}} />));
  const editor = () => host.querySelector("textarea")!;
  const enter = (value: string, el = editor()) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const click = (text: string) => act(async () => {
    Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes(text))!.click();
  });
  return { host, editor, enter, click, close() { act(() => root.unmount()); release(); } };
}

it("opens proofs without an answer key, and accepts a statement with no proof keyword", async () => {
  for (const [question, asProof] of [
    ["证明对每个实数 x 有 x²+1>0。", false],
    ["设 x_n 趋于 2。\n证明 x_n² 趋于 4。", false],
    ["Derive the velocity from constant acceleration and initial rest.", false],
    ["对任意整数 n，n(n+1) 为偶数。", true],
    ["实数 x²≥0", true],
  ] as const) {
    const compiled = await (await post({ action: "adapt_material", rawText: question, asProof })).json();
    const { host, close } = await mount(compiled);
    try {
      expect(compiled.publicPack.items[0]).toMatchObject({
        freeProof: true, hasSealedSpoiler: false, prompt: question.replace("\n", " "),
      });
      expect(host.querySelectorAll("textarea")).toHaveLength(1);
      const review = Array.from(host.querySelectorAll("button")).filter(b => b.textContent === "检查证明");
      expect(review).toHaveLength(1);
      expect(review[0]!.disabled).toBe(true);
      expect(host.textContent).not.toMatch(/奇异矩阵|分步练习|解封/);
    } finally { close(); }
  }
});

it("distinguishes claims from worked proofs, retaining the sealed reference only for explicit comparison", async () => {
  for (const rawText of [
    "设实数 x。\n证明：x²≥0。\n证明：sealed-only",
    "证明：对任意实数 x 有 x²≥0。证明：sealed-only",
    "证明：对任意实数 x 有 x²≥0。答案：sealed-only",
  ]) {
    const { publicPack: pack, vaultToken } = await (await post({ action: "adapt_material", rawText })).json();
    expect(pack.items[0].prompt).toContain("x²≥0");
    expect(JSON.stringify(pack)).not.toContain("sealed-only");
    const grade = await post({ action: "grade_compiled_item", packId: pack.packId, vaultToken,
      itemId: pack.items[0].id, capability: "unverified_refused", userAnswer: "论证".repeat(230) });
    expect((await grade.json()).result).toMatchObject({ revealedSpoiler: "sealed-only", correct: null });
  }
});

it("keeps the guided answer separate, hides hints and reviews edits without creating a grade", async () => {
  const send = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ result: evaluate(["ok", "ok", "ok"]) }))
    .mockResolvedValueOnce(Response.json({ result: evaluate(["ok", "ok", "ok"], 1, 3) }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce((_, init) => post(JSON.parse(String(init?.body))));
  const { host, editor, enter, click, close } = await mount();
  try {
    expect(host.querySelector("select")).toBeNull();
    expect(host.textContent).not.toContain("ker B");
    const draft = "取 C=8u₁v₁ᵀ\n\n$A-C=3u_2v_2^T$\n距离为3。";
    enter(draft);
    const preview = host.querySelector("details")!;
    act(() => { preview.open = true; preview.dispatchEvent(new Event("toggle")); });
    expect(preview.querySelector(".katex")).not.toBeNull();
    await click("检查证明");
    expect(new Headers(send.mock.calls[0]![1]?.headers).get("x-opening-session-namespace")).toBe("learner:workspace");
    expect(host.textContent).toContain("第 4 行");
    expect(host.textContent).not.toContain("sealed-only");
    const corrected = draft + "\n对任意奇异 B 取单位核向量 x，‖A−B‖₂≥‖Ax‖≥3。";
    enter(corrected);
    expect(host.textContent).not.toContain("第 4 行");
    await click("重新检查");
    expect(JSON.parse(String(send.mock.calls[1]![1]!.body))).toEqual({
      action: "review_proof", itemId: publicPack.items[0]!.id, packId: publicPack.packId, vaultToken, proof: corrected,
    });
    expect(host.textContent).toContain("没有发现证明或推导中的缺口");
    await click("重新检查");
    expect(host.textContent).toContain("存疑");
    expect(host.textContent).not.toContain("没有发现证明或推导中的缺口");
    await click("改做分步");
    expect(new Headers(send.mock.calls[3]![1]?.headers).get("x-opening-session-namespace")).toBe("learner:workspace");
    expect(host.querySelectorAll("select")).toHaveLength(3);
    expect(host.querySelector<HTMLInputElement>("input[type=checkbox]")?.disabled).toBe(true);
    await click("回到自由证明");
    expect(editor().value).toBe(corrected);
    const saved = JSON.parse(localStorage.getItem(localStorage.key(0)!)!)[publicPack.packId];
    expect(saved.grades).toEqual({});
  } finally { close(); }
});

it("requires an explicit transcription check and never silently replaces the typed start", async () => {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:proof"; }
    static revokeObjectURL = vi.fn();
  });
  vi.stubGlobal("Image", class {
    naturalWidth = 800;
    naturalHeight = 600;
    onload?: () => void;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64," + btoa("ink"));
  const send = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
    ok: true, source: "vision_gateway", steps: ["A-C=8u₂v₂ᵀ", "‖A-C‖₂ = 3"], finalAnswer: "3", uncertainties: ["8?"],
  }));
  const { host, editor, enter, click, close } = await mount();
  try {
    enter("取 C=8u₁v₁ᵀ");
    const picker = host.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(picker, "files", { value: [new File(["ink"], "ink.png", { type: "image/png" })] });
    await act(async () => {
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    });
    expect(host.textContent).toContain("8?");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:proof");
    expect(host.querySelectorAll("textarea")[1]!.value).toBe("A-C=8u₂v₂ᵀ\n‖A-C‖₂ = 3");
    expect(editor().value).toBe("取 C=8u₁v₁ᵀ");
    const review = () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "检查证明");
    expect(editor().readOnly).toBe(true);
    expect(review()).toBeUndefined();
    enter("A-C=3u₂v₂ᵀ", host.querySelectorAll("textarea")[1]!);
    await click("加入原稿");
    expect(editor().readOnly).toBe(false);
    expect(review()?.disabled).toBe(false);
    expect(editor().value).toBe("取 C=8u₁v₁ᵀ\nA-C=3u₂v₂ᵀ");
    expect(send).toHaveBeenCalledOnce();
    let finish!: (response: Response) => void;
    send.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
    const manual = host.querySelectorAll("textarea")[1]!;
    expect(manual.matches(":disabled")).toBe(false);
    enter("手填并核对的下一行", manual);
    expect(picker.disabled).toBe(true);
    await click("加入原稿");
    expect(picker.disabled).toBe(false);
    await act(async () => finish(Response.json({
      ok: true, source: "vision_gateway", steps: ["迟到的另一行"], finalAnswer: "", uncertainties: ["迟到的疑点"],
    })));
    expect(editor().value).toBe("取 C=8u₁v₁ᵀ\nA-C=3u₂v₂ᵀ\n手填并核对的下一行");
    expect(host.textContent).not.toContain("迟到");
    expect(send).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(localStorage.key(0)!)).not.toContain("data:image");
  } finally { close(); }
});
