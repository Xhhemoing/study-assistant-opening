// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AssistantProposalRecord, LearningAttempt, TurnRecord } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";

const learning = vi.hoisted(() => ({ listObservations: vi.fn(), getAttemptContext: vi.fn() }));
const ownedApi = vi.hoisted(() => ({ value: null as OpeningApi | null }));
vi.mock("../client/api", async original => ({ ...await original<typeof import("../client/api")>(), createOpeningApi: () => ownedApi.value! }));
vi.mock("../client/learning-client", () => ({ createOpeningLearningClient: () => learning }));
vi.mock("../teaching/learner-state-card", () => ({ LearnerStateCard: () => null }));
vi.mock("../library/material-organization-client", () => ({ createMaterialOrganizationClient: () => ({ read: async () => ({ courses: [], memberships: [] }) }) }));
import { HandoutQuestion } from "../practice/math1/handout-question";
import { AssistantView } from "./assistant-view";
import { useActiveStudy, useStudyAssistantContext, type CurrentStudyContext } from "./current-study-context";
import { assistantEntry } from "./assistant-entry";
import { AgentWorkspace } from "./agent-workspace";
import { VoiceTutor, spokenText } from "./voice-tutor";
import { bindCanvas, blankSheet, canvasKey, openSheet, parseSheet } from "./canvas-storage";
import { connectCanvas, type CanvasView } from "./canvas-sync";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";

const conversation = "11111111-1111-4111-8111-111111111111";
const turn = "22222222-2222-4222-8222-222222222222";
const at = "2026-10-25T20:00:00Z";
const turns: TurnRecord[] = [{ id: turn, conversationId: conversation, role: "user", text: "请解释向量", status: "complete", mode: "explain", citations: [], createdAt: at }];
const proposal: AssistantProposalRecord = { id: turn, sourceTurnId: turn, version: 0, status: "draft", createdAt: at, basisVersion: "v1", result: null, prepared: null, tool: { name: "propose_note", arguments: { title: "向量笔记", text: "保留方向和长度" } } };
let root: Root, host: HTMLDivElement, clearIdentity: () => void;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  learning.listObservations.mockReset().mockResolvedValue([]);
  sessionStorage.clear();
  localStorage.clear();
  clearIdentity = publishVerifiedSessionIdentity({ id: "agent-focus-owner", workspaceId: conversation });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/opening/ai-readiness"
    ? Response.json({ items: [{ key: "available_model", ok: true }] }) : new Response(null, { status: 404 })));
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); clearIdentity(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function apiFor(rows: AssistantProposalRecord[] = []) {
  const state = { rows };
  const api = {
    listSources: vi.fn(async () => []), listConversations: vi.fn(async () => []),
    resumeConversation: vi.fn(async () => ({ conversationId: conversation, courseId: null, sourceIds: [], boundedHistory: [], historyTruncated: false })),
    listTurns: vi.fn(async () => turns), getPendingJob: vi.fn(async () => null),
    listPendingAssistantProposals: vi.fn(async () => ({ proposals: state.rows.filter(row => row.status === "draft"), total: state.rows.filter(row => row.status === "draft").length, nextCursor: null })),
    decideAssistantProposal: vi.fn(async () => { state.rows = state.rows.map(row => ({ ...row, status: "rejected" as const })); }),
    createConversation: vi.fn(), listTutorActions: vi.fn(async () => []),
    listCandidates: vi.fn(async () => []), listMemory: vi.fn(async () => ({ items: [] })),
  } as unknown as OpeningApi;
  ownedApi.value = api;
  return { api, state };
}
it("takes one selected line into the real handout composer and keeps the next item separate", async () => {
  const { api } = apiFor();
  const assisted = vi.fn();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
  const show = (id: string) => act(async () => root.render(<article key={id}>
    <details open><textarea data-handout-reasoning defaultValue={"a line\nmy second line"} /></details>
    <HandoutQuestion disabled={false} onHelp={assisted} packId="pack" itemId={id} label={id} prompt={"problem " + id}
      answer="A" reasoning={"a line\nmy second line"} en={false} />
  </article>));
  const choose = (label: string) => act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === label)!.click());
  const input = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息输入"]')!;
  await show("Q1");
  host.querySelector("textarea")!.setSelectionRange(7, 21);
  await choose("问 AI · 只看这一步");
  expect(input().value).toContain("my second line");
  expect(input().value).not.toContain("a line");
  expect(host.querySelector('button[aria-label="提示下一步"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(assisted).toHaveBeenCalledOnce();
  expect(host.querySelector('button[aria-label="打开全屏画布"]')).toBeTruthy();
  await choose("收起助手，继续写");
  await show("Q2");
  await choose("完整推导");
  expect(input().value).toContain("problem Q2");
  expect(input().value).not.toContain("problem Q1");
  expect(host.querySelector('button[aria-label="展开讲解"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(api.createConversation).not.toHaveBeenCalled();
});

it("offers the same guidance, voice and canvas in a lesson, keeping the draft unsent", async () => {
  const { api } = apiFor();
  await act(async () => root.render(<AssistantView api={api} embedded startFresh studyContext={{ courseId: conversation,
    activityId: turn, fragment: "矩阵变换示范", purpose: "learning_help" }} />));
  const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息输入"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "这一步");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button("语音带学")).not.toBeNull();
  expect(button("打开全屏画布")).not.toBeNull();
  await act(async () => button("老师带学")!.click());
  expect(host.textContent).toContain("一起想一想");
  await act(async () => button("自主学习")!.click());
  expect(host.textContent).toContain("只给提示");
  expect(host.querySelector('[aria-label="多模型讨论"]')).toBeNull();
  expect(field.value).toBe("这一步");
  expect(api.createConversation).not.toHaveBeenCalled();
});

it("keeps the original and unsent question through guidance and canvas edits without sending", async () => {
  const { api } = apiFor();
  await act(async () => root.render(<AssistantView api={api} agent startFresh />));
  const area = (name: string) => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${name}"]`)!;
  const click = (label: string) => act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  const write = (name: string, text: string) => act(async () => {
    const field = area(name);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => [...host.querySelectorAll("button")].find(item => item.textContent === "贴原题")!.click());
  expect(area("题目或讲义原文").closest("[hidden]")).toBeNull();
  await write("题目或讲义原文", "A² = I，判断 A 能否对角化");
  await write("消息输入", "为什么要区分特征值？");
  await click("老师带学");
  expect(host.textContent).toContain("一起想一想");
  await click("自主学习");
  expect(host.textContent).toContain("只给提示");
  const dialog = host.querySelector<HTMLDialogElement>('dialog[aria-label="自由画布"]')!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event("close")); };
  await click("打开全屏画布");
  expect(dialog.open).toBe(true);
  expect(dialog.textContent).toContain("A² = I");
  const paper = dialog.querySelector<SVGSVGElement>('[aria-label="手写区"]')!;
  paper.setPointerCapture = vi.fn();
  vi.spyOn(paper, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 600, 450));
  const stroke = (end: "pointerup" | "pointercancel") => act(async () => {
    for (const type of ["pointerdown", "pointermove", end]) {
      paper.dispatchEvent(Object.assign(new MouseEvent(type, {
        bubbles: true, clientX: type === "pointerdown" ? 20 : 60, clientY: 40,
      }), { pointerId: 7 }));
    }
  });
  const lines = () => [...paper.querySelectorAll("path[d]")].map(path => path.getAttribute("d"));
  await stroke("pointercancel");
  expect(lines()).toEqual([]);
  await stroke("pointerup");
  expect(lines()).toEqual([expect.stringMatching(/^M20 40.*L100 40$/)]);
  await click("撤销笔迹");
  expect(lines()).toEqual([]);
  await click("恢复笔迹");
  await write("画布笔记", "我试了特征值 −1 和 1");
  await click("返回对话");
  expect(dialog.open).toBe(false);
  expect(area("消息输入").value).toBe("为什么要区分特征值？");
  await click("打开全屏画布");
  expect(lines()).toHaveLength(1);
  expect(area("画布笔记").value).toBe("我试了特征值 −1 和 1");
  await click("把笔记加入提问");
  expect(area("题目或讲义原文").value).toBe("A² = I，判断 A 能否对角化");
  expect(area("消息输入").value).toBe("为什么要区分特征值？\n我试了特征值 −1 和 1");
  expect(api.createConversation).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  await act(async () => root.render(<AssistantView api={api} agent startFresh />));
  const reloaded = host.querySelector<HTMLDialogElement>('dialog[aria-label="自由画布"]')!;
  reloaded.showModal = () => { reloaded.open = true; };
  await click("打开全屏画布");
  expect(reloaded.textContent).toContain("画布原题");
  expect(reloaded.textContent).toContain("A² = I");
  expect({ note: area("画布笔记").value, paths: [...reloaded.querySelectorAll('[aria-label="手写区"] path[d]')].map(p => p.getAttribute("d")) })
    .toEqual({ note: "我试了特征值 −1 和 1", paths: [expect.stringMatching(/^M20 40.*L100 40$/)] });
});
it("binds the start sheet once, protects other accounts, private turns and edits from a second tab", () => {
  const ink = { ...blankSheet, note: "A² = I", strokes: ["M20 40l0.1 0L100 40"], count: 0 };
  openSheet("start").save(ink);
  bindCanvas(canvasKey("start"), "start", conversation);
  expect(openSheet("start").value).toEqual(blankSheet);
  const saved = openSheet(conversation);
  expect(saved.value).toEqual(ink);
  expect(parseSheet(JSON.stringify(saved.value))).toEqual(ink);
  expect(() => parseSheet(JSON.stringify({ ...ink, strokes: ["<script>"] }))).toThrow();
  openSheet(null).save(ink);
  expect(openSheet(null).value).toEqual(blankSheet);
  openSheet(conversation).save({ ...ink, note: "另一页" });
  expect(saved.save(blankSheet)).toContain("其他窗口");
  expect(openSheet(conversation).value.note).toBe("另一页");
  const leave = publishVerifiedSessionIdentity({ id: "another", workspaceId: conversation });
  expect(openSheet(conversation).value).toEqual(blankSheet);
  expect(saved.save(ink)).toContain("未保存");
  leave();
  expect(localStorage.length).toBe(1);
});

it("saves a fresh canvas without sending a message, then reopens it on a blank client", async ({ onTestFinished }) => {
  const { api } = apiFor();
  vi.mocked(api.createConversation).mockResolvedValue({ id: conversation, title: "自由画布", courseId: null });
  api.submitTurn = vi.fn();
  let remote = { revision: 0, sheet: null };
  const puts = vi.fn();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/canvas")) return Response.json({ items: [] });
    expect(url).toBe(`/api/opening/conversations/${conversation}/canvas`);
    if (init?.method === "PUT") {
      puts();
      remote = { revision: 1, sheet: JSON.parse(String(init.body)).sheet };
    }
    return Response.json(remote);
  });
  const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  onTestFinished(() => {
    if (original) Object.defineProperty(HTMLDialogElement.prototype, "showModal", original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  });
  const open = () => act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="打开全屏画布"]')!.click());
  const box = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="画布笔记"]')!;
  await act(async () => root.render(<AssistantView api={api} agent startFresh />));
  await open();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "特征值 −1");
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(puts).not.toHaveBeenCalled();
  await act(async () => [...host.querySelectorAll("button")].find(el => el.textContent === "存到云端")!.click());
  expect(puts).toHaveBeenCalledTimes(1);
  expect(api.submitTurn).not.toHaveBeenCalled();
  expect(box().value).toBe("特征值 −1");
  await act(async () => root.render(null));
  localStorage.clear();
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} />));
  await open();
  expect(box().value).toBe("特征值 −1");
  expect(puts).toHaveBeenCalledTimes(1);
});

it("keeps edits made in flight, retries a lost acknowledgement, and never syncs a temporary sheet", async () => {
  const requests: number[] = [];
  let release!: () => void;
  let view!: CanvasView;
  const first = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body));
    requests.push(input.revision);
    if (requests.length === 1) await first;
    if (requests.length === 2) throw new Error("lost acknowledgement");
    return Response.json({ revision: input.revision + 1, sheet: input.sheet }, { status: requests.length === 3 ? 409 : 200 });
  });
  localStorage.setItem(canvasKey(conversation)!, JSON.stringify({ ...blankSheet, note: "旧版" }));
  const session = connectCanvas(conversation, v => { view = v; });
  const writing = session.sync();
  session.change({ ...blankSheet, note: "继续写" });
  release();
  await writing;
  expect(view.value.note).toBe("继续写");
  await session.sync();
  expect(view.retry).toBe(true);
  await session.sync();
  expect(view.conflict).toBeUndefined();
  expect(openSheet(conversation).pending).toBe(false);
  session.dispose();
  const temporary = connectCanvas(null, () => {});
  temporary.change(blankSheet);
  await temporary.sync();
  expect(requests).toEqual([0, 1, 1]);
  temporary.dispose();
});

it("lets the student fix misheard maths before submitting a three-round question", async () => {
  clearIdentity();
  clearIdentity = publishVerifiedSessionIdentity({ id: "voice-student", workspaceId: conversation });
  const { api } = apiFor();
  api.submitTurn = vi.fn(async () => ({ jobId: turn, turnId: turn }));
  api.getJob = vi.fn<OpeningApi["getJob"]>(async () => ({ id: turn, status: "succeeded", error: null, updatedAt: at }));
  vi.mocked(api.createConversation).mockResolvedValue({ id: conversation, title: "学习对话", courseId: null });
  const mic = { start: vi.fn(), stop: vi.fn(), abort: vi.fn(), onresult: vi.fn(), onend: vi.fn() };
  vi.stubGlobal("webkitSpeechRecognition", class { constructor() { return mic; } });
  await act(async () => root.render(<AssistantView api={api} agent startFresh initialDraft="我想先问" />));
  const click = (name: string) => act(async () => [...host.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent) === name)!.click());
  await click("语音带学");
  expect(mic.start).not.toHaveBeenCalled();
  await click("说出问题");
  const phrase = (transcript: string, isFinal: boolean) => Object.assign([{ transcript }], { isFinal });
  const first = phrase("请问三成", true);
  await act(async () => { mic.onresult({ results: [phrase("请问三层", false)] }); });
  await act(async () => { mic.onresult({ results: [first, phrase("第四", false)] }); });
  await act(async () => {
    mic.onresult({ results: [first, phrase("第四等于多少", true)] });
    mic.onend();
    mic.onresult({ results: [phrase("迟到的识别", true)] });
  });
  const field = host.querySelector<HTMLTextAreaElement>('[aria-label="消息输入"]')!;
  expect(field.value).toBe("我想先问\n请问三成第四等于多少");
  expect(host.textContent).toContain("一起想一想");
  expect(api.submitTurn).not.toHaveBeenCalled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "请问三乘以四等于多少");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const select = host.querySelector<HTMLSelectElement>('[aria-label="多模型讨论"]')!;
    select.value = "discussion-3"; select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.disabled).toBe(false);
  await click("发送");
  expect(api.submitTurn).toHaveBeenCalledWith(expect.objectContaining({
    text: "请问三乘以四等于多少", strategyTemplateId: "discussion-3", mode: "think_together", purpose: "answer", privacy: "saved",
  }));
});

it("sends a single requested hint without the selected multi-round strategy", async () => {
  const { api } = apiFor();
  api.submitTurn = vi.fn(async () => ({ jobId: turn, turnId: turn }));
  api.getJob = vi.fn<OpeningApi["getJob"]>(async () => ({ id: turn, status: "succeeded", error: null, updatedAt: at }));
  clearIdentity();
  clearIdentity = publishVerifiedSessionIdentity({ id: "one-question-student", workspaceId: conversation });
  const text = "3/4+1/4=2\n哪一行开始错了？只问我一句，不要给答案。";
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} />));
  const field = host.querySelector<HTMLTextAreaElement>('[aria-label="消息输入"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(field.value).toBe(text);
  const select = host.querySelector<HTMLSelectElement>('[aria-label="多模型讨论"]')!;
  await act(async () => { select.value = "discussion-3"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.textContent).toContain("本轮只问一句");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="发送"]')!.click());
  expect(api.submitTurn).toHaveBeenCalledTimes(1);
  const [sent] = vi.mocked(api.submitTurn).mock.calls[0]!;
  expect(sent).toMatchObject({ text, mode: "hint", purpose: "answer" });
  expect(sent.strategyTemplateId).toBeUndefined();
});

it("reads only a new finished answer, stops playback and ignores a stale speech callback", async () => {
  const speak = vi.fn(), cancel = vi.fn();
  vi.stubGlobal("speechSynthesis", { speak, cancel });
  vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  const render = (id: string, pending: boolean) => act(async () => root.render(<VoiceTutor disabled={pending} pending={pending} onText={vi.fn()}
    messages={[{ id, role: "assistant", status: pending ? "pending" : "complete", text: "**3 × 4 = 12**。试试加法。", citations: [], citationLabels: [] }]} />));
  await render("old", false);
  await act(async () => host.querySelector("button")!.click());
  expect(host.textContent).toContain("不支持听写");
  await render("new", true);
  expect(speak).not.toHaveBeenCalled();
  await render("new", false);
  expect(speak.mock.calls[0]?.[0].text).toBe("3 乘以 4 等于 12。");
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "停止朗读")!.click());
  speak.mock.calls[0]![0].onend();
  expect(speak).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(spokenText("A² = I [1]")).toBe("A的平方 等于 I");
  expect(spokenText("**验算** 3*4=12，2 * (x+1)")).toBe("验算 3乘以4等于12，2乘以(x加1)");
  expect(spokenText("Try *this* step, then *x* again. x*y*z")).toBe("Try this step, then x again. x乘以y乘以z");
  expect(spokenText("反例是 $-3$。代入验证，$(-3)^2=9$。解是 $x=\\pm 3$。"))
    .toBe("反例是 负3。代入验证，(负3)的平方等于9。解是 x等于正负3。");
  expect(spokenText("2 − 5 = −3，x-3，±3")).toBe("2减5 等于 负3，x减3，正负3");
  expect(spokenText("x>0，x=+3，\\left(-3\\right)^2，x+3")).toBe("x大于0，x等于正3，(负3)的平方，x加3");
  expect(spokenText("验算：$(x-3)(x+3)=0$\n- 检验一\n- 3")).toBe("验算，(x减3)乘以(x加3)等于0。检验一。负3");
});

it.each([true, false])("carries the restored conversation through real citation links (agent=%s) and clears it for a fresh session", async agent => {
  const { api } = apiFor();
  const sourceId = "33333333-3333-4333-8333-333333333333";
  vi.mocked(api.listTurns).mockResolvedValue([{
    ...turns[0]!, role: "assistant", text: "向量具有方向和长度 [1]",
    citations: [{ sourceId, sourceVersion: 2, chunkId: turn, label: "1", page: 3 }],
  }]);
  await act(async () => root.render(<AssistantView api={api} agent={agent} initialConversationId={conversation} />));
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href*="source="]'));
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    const url = new URL(link.href);
    expect(url.searchParams.get("conversation")).toBe(conversation);
    expect(url.searchParams.get("source")).toBe(sourceId);
    expect(url.searchParams.get("version")).toBe("2");
    expect(url.searchParams.get("page")).toBe("3");
  }
  await act(async () => root.render(<AssistantView api={api} agent={agent} startFresh />));
  expect(host.querySelector('a[href*="conversation="]')).toBeNull();
  expect(host.querySelector('a[href*="source="]')).toBeNull();
});
it("keeps an explicitly supplied object link decorator in control of citation identity", async () => {
  const { api } = apiFor();
  vi.mocked(api.listTurns).mockResolvedValue([{
    ...turns[0]!, role: "assistant", text: "材料说明 [1]",
    citations: [{ sourceId: turn, sourceVersion: 2, chunkId: turn, label: "1", page: 3 }],
  }]);
  const objectHref = vi.fn((href: string) => `${href}&conversation=host-owned#selection`);
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} objectHref={objectHref} />));
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href*="source="]'));
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    expect(new URL(link.href).searchParams.get("conversation")).toBe("host-owned");
    expect(new URL(link.href).hash).toBe("#selection");
  }
});
it("keeps a fresh agent conversation free of a permanent proposal or memory sidebar", async () => {
  const { api } = apiFor();
  await act(async () => root.render(<AssistantView api={api} agent startFresh />));
  expect(host.querySelector('[aria-label="产出与待确认"]')).toBeNull();
  expect(host.textContent).not.toContain("暂无已确认记忆");
  expect(api.listCandidates).not.toHaveBeenCalled();
  expect(api.listMemory).not.toHaveBeenCalled();
});
it("reads proposals once and leaves the agent column full when no drafts await confirmation", async () => {
  const { api } = apiFor();
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} />));
  expect(api.listPendingAssistantProposals).toHaveBeenCalledOnce();
  expect(api.listPendingAssistantProposals).toHaveBeenCalledWith({ conversationId: conversation });
  expect(host.querySelector('[aria-label="产出与待确认"]')).toBeNull();
});
it("closes the pending sidebar when its last draft is decided in the inbox", async () => {
  const { api, state } = apiFor([proposal]);
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} />));
  expect(host.querySelector('[aria-label="产出与待确认"]')?.textContent).toContain("向量笔记");
  expect(api.listPendingAssistantProposals).toHaveBeenCalledOnce();
  expect(host.querySelector('a[href="/opening/agent?panel=suggestions&conversation=11111111-1111-4111-8111-111111111111"]')).not.toBeNull();
  expect(Array.from(host.querySelectorAll("button")).some(button => button.textContent === "不采用")).toBe(false);
  state.rows = [{ ...proposal, status: "rejected" }];
  await act(async () => window.dispatchEvent(new Event("opening:reviews-changed")));
  expect(api.decideAssistantProposal).not.toHaveBeenCalled();
  expect(host.querySelector('[aria-label="产出与待确认"]')).toBeNull();
});
it("keeps a visible retry in the conversation when proposal reading fails", async () => {
  const { api } = apiFor();
  vi.mocked(api.listPendingAssistantProposals).mockRejectedValueOnce(new Error("offline"));
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} />));
  expect(host.querySelector('[aria-label="产出与待确认"]')).toBeNull();
  const retry = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "重新读取建议")!;
  expect(retry).toBeDefined();
  await act(async () => retry.click());
  expect(api.listPendingAssistantProposals).toHaveBeenCalledTimes(2);
});

it("blocks sending if a second owned snapshot reveals study context that was not prepared", async () => {
  const { api } = apiFor();
  vi.mocked(api.listTurns).mockResolvedValue([{ ...turns[0]!, contextAnchor: { purpose: "learning_help", activityId: conversation, blockId: turn, contentVersion: 1 } }]);
  await act(async () => root.render(<AssistantView api={api} agent initialConversationId={conversation} resumeBoundConversation initialDraft="请继续解释" />));
  expect(host.querySelector<HTMLButtonElement>('[aria-label="发送"]')?.disabled).toBe(true);
  expect(host.textContent).toContain("提问背景刚刚变化");
});
it.each([true, false])("only resumes a late tutoring reply on its own question (matching course %s)", async matching => {
  const { api } = apiFor();
  const courseId = "33333333-3333-4333-8333-333333333333";
  const attemptId = "44444444-4444-4444-8444-444444444444";
  const itemVersionId = "55555555-5555-4555-8555-555555555555";
  const sessionId = "66666666-6666-4666-8666-666666666666";
  const context = { courseId, attemptId, itemVersionId, purpose: "learning_help" as const };
  const attempt: LearningAttempt = { id: attemptId, workspaceId: conversation, courseId, sessionId, itemVersionId, contextAnchor: context,
    skillLabel: "span", requirementKey: "span:v1", problemId: turn, sourceIds: [], sourceVersions: {}, startedAt: at,
    submittedAt: null, observationId: null, historyRevision: 1, stemSnapshot: "不要写进网址的原题" };
  const current: CurrentStudyContext = { isQuestion: true, context, learningAttempt: attempt };
  const other: CurrentStudyContext = { isQuestion: true, context: { ...context, attemptId: turn }, learningAttempt: { ...attempt, id: turn } };
  function Lesson({ item }: { item: CurrentStudyContext }) {
    useStudyAssistantContext(item);
    const selected = useActiveStudy(window.location.pathname);
    return <><a data-next href={selected?.href}>助手</a><div hidden={item !== current}>
      <AssistantView api={api} embedded startFresh studyContext={context} learningAttempt={attempt} initialDraft="请只提示一步" />
    </div></>;
  }
  let finish!: (result: Awaited<ReturnType<OpeningApi["createConversation"]>>) => void;
  vi.mocked(api.createConversation).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  api.submitTurn = vi.fn(async () => ({ jobId: turn, turnId: turn }));
  api.getJob = vi.fn<OpeningApi["getJob"]>(async () => ({ id: turn, status: "succeeded", error: null, updatedAt: at }));
  vi.mocked(api.resumeConversation).mockResolvedValue({ conversationId: conversation, courseId: matching ? courseId : null, sourceIds: [], boundedHistory: [], historyTruncated: false });
  vi.mocked(api.listTurns).mockResolvedValue([{ ...turns[0]!, contextAnchor: context }]);
  const link = () => host.querySelector<HTMLAnchorElement>("a[data-next]")!.href;
  await act(async () => root.render(<Lesson item={current} />));
  expect(assistantEntry(link()).conversation).toBeNull();
  const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="消息输入"]')!;
  await act(async () => field.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(api.createConversation).toHaveBeenCalledOnce();
  await act(async () => root.render(<Lesson item={other} />));
  await act(async () => finish({ id: conversation, title: "本题", courseId }));
  expect(assistantEntry(link()).context?.attemptId).toBe(turn);
  expect(assistantEntry(link()).conversation).toBeNull();
  await act(async () => root.render(<Lesson item={current} />));
  expect(api.resumeConversation).toHaveBeenCalled();
  expect(assistantEntry(link())).toMatchObject({ context, conversation: matching ? conversation : null });
  expect(decodeURIComponent(link())).not.toContain("不要写进网址的原题");
  expect(api.submitTurn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ conversationId: conversation, attemptId, learningSessionId: sessionId }));
});

it("restores a saved question through the real workspace and session before sending with the same attempt and conversation", async () => {
  const courseId = "33333333-3333-4333-8333-333333333333";
  const attemptId = "44444444-4444-4444-8444-444444444444";
  const itemVersionId = "55555555-5555-4555-8555-555555555555";
  const sessionId = "66666666-6666-4666-8666-666666666666";
  const contextAnchor = { courseId, attemptId, itemVersionId, purpose: "learning_help" as const };
  const { api } = apiFor();
  vi.mocked(api.resumeConversation).mockResolvedValue({ conversationId: conversation, courseId, sourceIds: [], boundedHistory: [], historyTruncated: false });
  vi.mocked(api.listTurns).mockResolvedValue([{ ...turns[0]!, contextAnchor }]);
  const attempt: LearningAttempt = { id: attemptId, workspaceId: conversation, courseId, sessionId, itemVersionId, contextAnchor,
    skillLabel: "span", requirementKey: "span:v1", problemId: turn, sourceIds: [], sourceVersions: {}, startedAt: at,
    submittedAt: null, observationId: null, historyRevision: 1 };
  learning.getAttemptContext.mockResolvedValue({ attempt, deliveredAssistance: "hinted" });
  api.submitTurn = vi.fn(async () => ({ jobId: turn, turnId: turn, replayed: false }));
  api.getJob = vi.fn<OpeningApi["getJob"]>(async () => ({ id: turn, status: "succeeded", error: null, updatedAt: at }));
  await act(async () => root.render(<AgentWorkspace initialConversationId={conversation} />));
  const input = host.querySelector<HTMLTextAreaElement>('[aria-label="消息输入"]')!;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "请提示下一步");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(learning.getAttemptContext).toHaveBeenCalledWith(attemptId);
  expect(api.createConversation).not.toHaveBeenCalled();
  expect(api.submitTurn).toHaveBeenCalledOnce();
  expect(vi.mocked(api.submitTurn).mock.calls[0]?.[0]).toMatchObject({ conversationId: conversation, attemptId, learningSessionId: sessionId, contextAnchor });
});
