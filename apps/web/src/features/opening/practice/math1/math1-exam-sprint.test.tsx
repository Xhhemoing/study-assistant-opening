// @vitest-environment jsdom
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../../../app/api/opening/practice/math1-exam/route";
import { checkMath1AiRateLimit, resetMath1AiRateLimiterForTests } from "../math1-cloud-service";
import { getDefaultWorkbenchLedgerStore, WORKBENCH_LEARNER_COOKIE } from "../workbench-ledger-service";
import type { Math1LedgerRecord, Math1ReviewReply } from "../math1-exam-types";
import {
  computeMath1DiagnosticReport, createInitialMath1SprintState, loadMath1SprintState, mergeMath1SprintStates,
  needsPractice, pendingPracticeItems, practiceForAtom,
} from "../math1-exam-store";
import { AppearancePreferencesProvider } from "../../settings/appearance-preferences";
import { getMath1Curriculum } from "./math1-curriculum-loader";
import { Math1SprintWorkspace } from "./math1-sprint-workspace";
import { PracticeWorkbenchHost } from "../practice-workbench-host";
import { createWorkbenchProblem } from "../lf1-verifier-service";
import { POST as verify } from "../../../../app/api/opening/practice/workbench/verify/route";
import { GET as ledger } from "../../../../app/api/opening/practice/workbench/ledger/route";
import { POST as blind } from "../../../../app/api/opening/practice/workbench/blind-variant/route";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderSprint(cookie = "") {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request("http://local" + url, init);
    if (cookie) request.headers.set("cookie", cookie);
    const res = await POST(request);
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return res;
  });
  const curriculum = getMath1Curriculum();
  const node = document.createElement("div");
  host = node;
  document.body.appendChild(node);
  async function mount() {
    root = createRoot(node);
    await act(async () => root?.render(
      <AppearancePreferencesProvider>
        <Math1SprintWorkspace initialCurriculum={curriculum} liveModelReady={false} />
      </AppearancePreferencesProvider>,
    ));
  }
  await mount();
  async function remount() {
    await act(async () => root!.unmount());
    await mount();
  }
  const click = async (name: string) => {
    const button = [...node.querySelectorAll("button")].find(b =>
      !b.closest("details:not([open])") && b.textContent?.includes(name));
    expect(button, name).toBeDefined();
    await act(async () => button!.click());
  };
  const type = async (element: HTMLTextAreaElement | HTMLInputElement, answer: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, answer);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const input = () => node.querySelector<HTMLTextAreaElement>("#math1-answer-input")!;
  function openRecord() {
    const panel = node.querySelector("details")!;
    panel.open = true;
    const dialog = panel.querySelector("dialog")!;
    // jsdom does not implement HTMLDialogElement's modal methods.
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    return { panel, dialog };
  }
  return { node, click, input, type, curriculum, remount, openRecord };
}

describe("Math I Final Exam Sprint (API + Verifier + UI)", () => {
  it("resumes an assisted solve in a cookie-free browser and commits the due variant", async () => {
    const problem = createWorkbenchProblem({ problemId: "lf1_3_2", librarySpoilerRevealed: true });
    const key = "lk_0123456789abcdef";
    const query = "?resume=" + key;
    const now = Date.now();
    vi.setSystemTime(now);
    const res = await verify(new Request("http://local/verify" + query, { method: "POST",
      body: JSON.stringify({ sessionToken: problem.sessionToken, draftMode: "typed", steps: ["x + 2"], limitValue: "5" }) }));
    expect(await res.json()).toMatchObject({ finding: { mark: "○" } });
    const due = now + 48 * 3600_000;
    expect(getDefaultWorkbenchLedgerStore().getSnapshot(key, due - 1).dueRetests).toEqual([]);
    vi.setSystemTime(due);
    window.history.replaceState(null, "", "/try" + query);
    const cookies: (string | null)[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const req = new Request("http://local" + url, init);
      if (url === "/api/opening/practice/math1-exam") return POST(req);
      if (!url.includes("/ledger") && !url.includes("/blind-variant")) return new Response(null, { status: 404 });
      const response = await (url.includes("/ledger") ? ledger : blind)(req);
      cookies.push(response.headers.get("set-cookie"));
      return response;
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<AppearancePreferencesProvider><PracticeWorkbenchHost entryMode="try"
      initialStageMode="sprint" initialCourseScope="math" math1Curriculum={getMath1Curriculum()}
      liveModelReady={false} initialProblem={problem} /></AppearancePreferencesProvider>));
    const button = host.querySelector<HTMLButtonElement>('[data-testid="math1-due-blind-retest-bar"] button');
    expect(button).toBeTruthy();
    await act(async () => button!.click());
    expect(host.querySelector('[data-testid="unified-sprint-surface"]')).toBeNull();
    expect(host.querySelector('[data-testid="math1-sprint-workspace"]')).toBeNull();
    expect(host.querySelector('a[href^="/opening/agent"]')).toBeNull();
    const answer = host.querySelector("form input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(answer, "9999");
      answer.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host!.querySelector<HTMLButtonElement>('form button[type="submit"]')!.click());
    // Initial ledger, issue, submit, then refresh the authoritative marks for this same learner.
    expect(cookies).toEqual(Array(4).fill(expect.stringContaining(WORKBENCH_LEARNER_COOKIE + "=" + key)));
    expect(host.querySelector('[data-testid="math1-due-blind-retest-bar"]')).toBeNull();
    expect(host.querySelector('[data-testid="unified-sprint-surface"]')).not.toBeNull();
    const store = getDefaultWorkbenchLedgerStore();
    expect(store.getSnapshot(key, due)).toMatchObject({ attemptsCount: 2, dueRetests: [] });
    expect(store.getSnapshot(key, due + 48 * 3600_000).dueRetests).toMatchObject([
      { problemId: "lhopital:lf1_3_2", dueAt: due + 48 * 3600_000 },
    ]);
  });

  it("loads complete Units 7-12 GPT curriculum and verifies ALL 15 subparts + 10 variants", async () => {
    const getRes = await GET(new Request("http://local/api/opening/practice/math1-exam"));
    expect(getRes.status).toBe(200);
    const body = (await getRes.json()) as {
      curriculum: ReturnType<typeof getMath1Curriculum>;
    };
    const { curriculum } = body;
    expect(curriculum.atoms).toHaveLength(12);
    expect(curriculum.diagnosticQuestions).toHaveLength(12);
    expect(curriculum.mockProblems).toHaveLength(5);
    expect(curriculum.variantProblems).toHaveLength(10);
    expect(curriculum.theoremVault).toHaveLength(8);

    for (const prob of curriculum.mockProblems) {
      for (const sub of prob.subparts) {
        const res = await POST(
          new Request("http://local/api/opening/practice/math1-exam", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "verify_item",
              itemKind: "subpart",
              itemId: sub.id,
              userInput: sub.expectedAnswerExpr,
              checkedJustifyIds: sub.justifyChecklist.map((j) => j.id),
              usedHint: false,
            }),
          }),
        );
        const json = (await res.json()) as {
          result: { mathCorrect: boolean; masteryOutcome: string; capability: string };
        };
        expect(json.result.mathCorrect, sub.id).toBe(sub.verifierKind !== "proof_check");
        expect(json.result.masteryOutcome, sub.id).toBe(sub.verifierKind === "proof_check" ? "retry" : "hollow");
        expect(json.result.capability, sub.id).toBe(sub.verifierKind === "proof_check" ? "self_check_only" : "final_only");
        expect(sub.inputPlaceholder).not.toContain(sub.expectedAnswerExpr);
      }
    }

    for (const v of curriculum.variantProblems) {
      const res = await POST(
        new Request("http://local/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "verify_item",
            itemKind: "variant",
            itemId: v.id,
            userInput: v.expectedAnswerExpr,
            checkedJustifyIds: v.justifyChecklist.map((j) => j.id),
            usedHint: false,
          }),
        }),
      );
      const json = (await res.json()) as {
        result: { mathCorrect: boolean; masteryOutcome: string };
      };
      expect(json.result.mathCorrect, `variant ${v.id} failed`).toBe(true);
      expect(json.result.masteryOutcome, v.id).toBe("hollow");
      expect(v.inputPlaceholder).not.toContain(v.expectedAnswerExpr);
    }
  });

  it("separates first answers from extras and routes missed topics to matching exercises", () => {
    const c = getMath1Curriculum();
    const all = Object.fromEntries(c.diagnosticQuestions.map(q => [q.id, q.correctOption]));
    expect(computeMath1DiagnosticReport(c, { ...all, D11: "a", D12: "a" })).toMatchObject({
      mcqCorrect: 10, mcqAnswered: 10, extraCorrect: 0,
    });
    expect(computeMath1DiagnosticReport(c, { Q1: "b" })).toMatchObject({
      answeredCount: 1, mcqCorrect: 1, weakAtomIds: [], sprintPlan: [],
    });
    const report = computeMath1DiagnosticReport(c, { ...all, Q3: "b", Q10: "d" });
    expect(report.mcqCorrect).toBe(8);
    expect(report.untestedAtomIds).toEqual(["A07", "A11"]);
    expect(report.sprintPlan.map(s => s.target)).toEqual([{ variantId: "V12" }, { variantId: "V52" }]);
    expect(practiceForAtom(c, "A09")).toEqual({ problemId: "P5", subpartId: "P5c" });
    expect(practiceForAtom(c, "A06", {
      P3b: { itemId: "P3b", atomId: "A06", outcome: "hollow", capability: "self_check_only", mathCorrect: false, justifyComplete: true, usedHint: false, updatedAt: 10 },
    })).toEqual({ problemId: "P3", subpartId: "P3c" });
    expect(c.theoremVault.map(t => [t.id, t.atomId, t.unit])).toEqual([
      ["TH1", "A01", "Unit 7"], ["TH2", "A02", "Unit 7"], ["TH3", "A04", "Unit 8"], ["TH4", "A06", "Unit 9"],
      ["TH5", "A07", "Unit 10"], ["TH6", "A09", "Unit 11"], ["TH7", "A11", "Unit 12"], ["TH8", "A12", "Unit 12"],
    ]);
  });

  it("requires written work and distinct checklist entries but never certifies proof by checkbox", async () => {
    for (const sub of getMath1Curriculum().mockProblems.flatMap(p => p.subparts).filter(s => s.verifierKind === "proof_check")) {
      const ids = sub.justifyChecklist.map(j => j.id);
      const blankRes = await POST(new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST", body: JSON.stringify({
          action: "verify_item", itemKind: "subpart", itemId: sub.id, userInput: "  ", checkedJustifyIds: ids,
        }),
      }));
      expect(await blankRes.json()).toMatchObject({ result: { mathCorrect: false, masteryOutcome: "retry" } });

      const fakeRes = await POST(new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST", body: JSON.stringify({
          action: "verify_item", itemKind: "subpart", itemId: sub.id, userInput: "xyz", checkedJustifyIds: ids,
        }),
      }));
      expect(await fakeRes.json()).toMatchObject({ result: { ok: false, mathCorrect: false, capability: "self_check_only", masteryOutcome: "retry" } });

      const dupRes = await POST(new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST", body: JSON.stringify({
          action: "verify_item", itemKind: "subpart", itemId: sub.id, userInput: "my draft", checkedJustifyIds: ids.map(() => ids[0]),
        }),
      }));
      expect(dupRes.status).toBe(400);
    }
  });

  it("keeps Q10 first answer, V52 draft and assistance through corrections, solution close and lesson return", async () => {
    const { node, click, input, type, curriculum, remount, openRecord } = await renderSprint();
    const q10 = node.querySelectorAll("article")[9]!;
    await act(async () => q10.querySelectorAll("button")[3]!.click());
    await click("生成能力诊断报告");
    expect(q10.textContent).toContain("Odd components");
    await act(async () => q10.querySelectorAll("button")[2]!.click());
    expect(loadMath1SprintState().firstAnswers).toEqual({ Q10: "d" });
    await click("练 V52");
    const variant = curriculum.variantProblems.find(v => v.id === "V52")!;
    expect(input().placeholder).toContain("通量");
    await type(input(), variant.expectedAnswerExpr);
    await click("验算结果");
    expect(loadMath1SprintState().ledger.V52).toBeUndefined();
    const work = "n=(0,0,-1), flux(S)=flux(total)-flux(disk)";
    await type(node.querySelector("textarea")!, work);
    expect(node.querySelector('input[type="checkbox"]')).toBeNull();
    await click("核对满分写法");
    await click("收起标准解");
    expect(loadMath1SprintState().drafts?.V52?.assisted).toBe(true);
    await click("不会这题");
    const cap = node.querySelector<HTMLInputElement>('input[type="range"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(cap, "4");
      cap.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("减去");
    expect(node.querySelector('[aria-label="展开推导步骤"]')).toBeTruthy();
    await click("回到 V52");
    expect(document.activeElement).toBe(input());
    expect(node.querySelector("textarea")!.value).toBe(work);
    expect(input().value).toBe(variant.expectedAnswerExpr);
    await click("验算结果");
    for (const box of node.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      await act(async () => box.click());
    }
    await click("验算结果");
    expect(loadMath1SprintState().ledger.V52).toMatchObject({
      outcome: "hollow", usedHint: true, mathCorrect: true, justifyComplete: true,
    });
    await click("向上");
    expect(node.querySelector('[role="status"]')?.textContent).toContain("+z");
    const { dialog } = openRecord();
    await click("现在练 A12");
    const sign = dialog.textContent!.includes("upper") ? 1 : -1;
    const n = Number(dialog.textContent!.match(/z\+(\d+)/)![1]);
    await type(dialog.querySelector("input")!, (2 + sign * n) + "*pi");
    await click(sign === 1 ? "−z" : "+z");
    await click("提交练习");
    const before = loadMath1SprintState();
    await remount();
    expect(input().value).toBe(variant.expectedAnswerExpr);
    expect(node.querySelector("textarea")!.value).toBe(work);
    expect(openRecord().panel.textContent).toContain("即时练习 · 答对");
    expect(loadMath1SprintState()).toMatchObject({
      firstAnswers: { Q10: "d" }, diagnosticAnswers: { Q10: "c" },
      ledger: before.ledger, drafts: before.drafts, lessons: before.lessons,
    });
    await click("星座脉络");
    expect(node.querySelector('[data-math1-node="A12"]')?.textContent).toContain("○");
    await click("态势定位");
    expect(node.querySelectorAll("article")[9]!.textContent).toContain("首答 D · 已订正");
  });

  it("keeps the submitted score and first choices when filling blanks and doing a partial retake", async () => {
    const { node, click } = await renderSprint();
    const [q1, q2] = node.querySelectorAll("article");
    await act(async () => q1!.querySelectorAll("button")[1]!.click());
    await click("正式交卷");
    await act(async () => q2!.querySelectorAll("button")[2]!.click());
    expect(loadMath1SprintState().submittedPaper?.answers).toEqual({ Q1: "b" });
    await click("重新练习");
    await act(async () => q2!.querySelectorAll("button")[1]!.click());
    await click("生成能力诊断报告");
    expect(q1!.textContent).toContain("首答 B · 答对");
    expect(loadMath1SprintState().firstAnswers).toEqual({ Q1: "b", Q2: "c" });
    expect(node.textContent).toContain("原卷交卷得分 1 / 10");
  });

  it("retains assistance from selecting a question and asking for help before any submission", async () => {
    window.history.replaceState(null, "", "/try");
    const { node, click, remount, input, type } = await renderSprint();
    await click("真题实战");
    await type(input(), "-sqrt(2)");
    const prompt = [...node.querySelectorAll("p")].find(p => p.textContent?.includes("directional derivative"))!;
    await act(async () => {
      window.getSelection()!.selectAllChildren(prompt);
      document.dispatchEvent(new Event("selectionchange"));
    });
    const request = new Request("http://local/api/opening/practice/math1-exam");
    for (let i = 0; i < 13; i++) checkMath1AiRateLimit(request, null);
    await click("追问选中部分");
    resetMath1AiRateLimiterForTests();
    expect(node.textContent).toContain("定向点拨");
    expect(node.querySelector('a[href="/register"]')?.textContent).toContain("激活期末冲刺卡密");
    expect(node.textContent).toContain("这次已用讲解");
    await remount();
    expect(input().value).toBe("-sqrt(2)");
    expect(node.textContent).toContain("这次已用讲解");
    expect(loadMath1SprintState().ledger.P1a).toBeUndefined();
    await click("验算结果");
    expect(loadMath1SprintState().ledger.P1a).toMatchObject({ usedHint: true, mathCorrect: true, outcome: "hollow" });
  });

  it("preserves the first subpart through a lesson and keeps the pending filter across variants", async () => {
    const { node, click, input, type } = await renderSprint();
    await click("真题实战");
    await type(input(), "-sqrt(2)");
    await click("验算结果");
    for (const box of node.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      await act(async () => box.click());
    }
    await click("验算结果");
    await click("核对满分写法");
    await click("精讲学习");
    await click("回到 P1a");
    expect(input().value).toBe("-sqrt(2)");
    await click("验算结果");
    expect(loadMath1SprintState().ledger.P1a).toMatchObject({
      mathCorrect: true, usedHint: false, justifyComplete: true, submissions: 1,
    });
    expect(loadMath1SprintState().attemptEvents).toHaveLength(1);
    expect(node.textContent).toContain("待复练 (0)");
    await click("(b) [");
    await type(input(), "34");
    await click("验算结果");
    await click("高分同族变式");
    await type(input(), "100");
    await click("验算结果");
    await click("V12");
    expect(input().value).toBe("");
    await type(node.querySelector("textarea")!, "saddle");
    await type(input(), "1");
    await click("验算结果");
    expect(node.textContent).toContain("待复练 (3)");
    await click("待复练");
    expect(input().value).toBe("34");
    await click("V12");
    expect(node.querySelector('button[aria-pressed="true"]')?.textContent).toContain("待复练");
    expect(input().value).toBe("1");
    expect(input().placeholder).toContain("方向导数");
  });

  it("remembers lesson corrections and counts a revealed example as guided even through a different tab", async () => {
    const { node, click, input, type } = await renderSprint();
    await click("精讲学习");
    await click("A02");
    await click("展开全部步骤");
    const choices = node.querySelectorAll<HTMLButtonElement>('article section button[aria-pressed]');
    await act(async () => choices[0]!.click());
    await act(async () => choices[1]!.click());
    await click("折叠回第 1 步");
    await click("真题实战");
    await click("(b) [");
    await type(input(), "sqrt(34)");
    await click("验算结果");
    const state = loadMath1SprintState();
    expect(state.ledger.P1b).toMatchObject({ mathCorrect: true, usedHint: true });
    expect(state.lessons?.A02).toMatchObject({ steps: 1, furthest: 4, first: "a", picked: "b" });
    await click("精讲学习");
    expect(node.textContent).toContain("微测已订正");
  });

  it("retains the first error and the attempt count after correcting a numerical answer", async () => {
    const { node, click, input, type, curriculum, remount } = await renderSprint();
    const q2 = curriculum.diagnosticQuestions.find(q => q.id === "Q2")!;
    await act(async () => node.querySelectorAll("article")[1]!.querySelectorAll("button")["abcd".indexOf(q2.correctOption)]!.click());
    await click("生成能力诊断报告");
    await click("真题实战");
    await type(input(), "-2");
    await click("验算结果");
    await click("验算结果");
    const missed = loadMath1SprintState().ledger.P1a!;
    expect(missed).toMatchObject({ submissions: 1, firstResult: "wrong", outcome: "retry" });
    expect(missed.lastError).toContain("单位化");
    await type(input(), "-sqrt(2)");
    await click("验算结果");
    for (const box of node.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      await act(async () => box.click());
    }
    await click("验算结果");
    const corrected = loadMath1SprintState();
    expect(corrected.ledger.P1a).toMatchObject({
      firstResult: "wrong", submissions: 2, usedHint: true, mathCorrect: true, lastError: missed.lastError,
    });
    expect(corrected.attemptEvents).toHaveLength(2);
    expect(node.textContent).toContain("已订正 · 受助算对");
    expect.soft(computeMath1DiagnosticReport(curriculum, corrected.firstAnswers!, corrected.ledger))
      .toMatchObject({ mcqCorrect: 1, strongAtomIds: [], sprintPlan: [{ target: { variantId: "V11" } }] });
    expect.soft(node.textContent?.includes("接着练 V11")).toBe(true);
    await remount();
    await click("待复练");
    expect(input().value).toBe("");
    expect(input().placeholder).toContain("保留参数 a");
    await type(input(), "a/sqrt(5)");
    await click("验算结果");
    for (const box of node.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      await act(async () => box.click());
    }
    await click("验算结果");
    const { ledger } = loadMath1SprintState();
    expect(ledger.V11).toMatchObject({ usedHint: false, mathCorrect: true, justifyComplete: true, outcome: "hollow" });
    expect.soft(node.textContent?.includes("待复练 (0)")).toBe(true);
    expect(node.querySelector('button[aria-pressed="true"]')?.textContent).toContain("高分同族变式");
    expect(ledger.P1a?.usedHint).toBe(true);
    expect(computeMath1DiagnosticReport(curriculum, corrected.firstAnswers!, ledger).sprintPlan).toEqual([]);
  });

  it("keeps a correct choice on the scorecard but follows up guided work with a fresh problem", () => {
    const c = getMath1Curriculum();
    const answers = { Q2: c.diagnosticQuestions.find(q => q.id === "Q2")!.correctOption };
    const P1a = { itemId: "P1a", atomId: "A02", outcome: "hollow" as const, mathCorrect: true,
      usedHint: true, justifyComplete: true, updatedAt: 20 };
    const report = computeMath1DiagnosticReport(c, answers, { P1a });
    expect(report).toMatchObject({ mcqCorrect: 1, strongAtomIds: [], sprintPlan: [{ target: { variantId: "V11" } }] });
    expect(practiceForAtom(c, "A02", { P1a }, new Set(["V11", "P1b"]))).toEqual({ problemId: "P1", subpartId: "P1c" });
    expect(practiceForAtom(c, "A02", { P1a }, new Set(["V11", "P1b", "P1c"]))).toBeUndefined();
    expect(computeMath1DiagnosticReport(c, answers, { P1a }, new Set(["A02"])).sprintPlan).toEqual([]);
    const missed = { ...P1a, mathCorrect: false, outcome: "retry" as const, justifyComplete: false };
    expect(needsPractice(missed, new Set(["A02"]), { P1a: missed })).toBe(false);
    expect(needsPractice(missed, new Set(), { P1a: missed })).toBe(true);
    const P1b = { ...P1a, itemId: "P1b" };
    expect(pendingPracticeItems(c, { P1a, P1b }, new Set(), new Set()).map(i => i.id)).toEqual(["V11"]);
    expect(pendingPracticeItems(c, { P1a, P1b }, new Set(), new Set(["V11", "P1c"]))).toEqual([]);
    expect(pendingPracticeItems(c, { P1a, P1b: { ...missed, itemId: "P1b" } }, new Set(), new Set())
      .map(i => i.id)).toEqual(["P1b"]);
    const V11 = { ...P1a, itemId: "V11", usedHint: false };
    const missedChoice = (row: Math1LedgerRecord, at = 10) =>
      computeMath1DiagnosticReport(c, { Q2: "a" }, { V11: row }, undefined, undefined, { Q2: at });
    expect(missedChoice(V11)).toMatchObject({ mcqCorrect: 0, weakAtomIds: [], strongAtomIds: [], sprintPlan: [] });
    expect(missedChoice({ ...V11, usedHint: true }).weakAtomIds).toEqual(["A02"]);
    expect(missedChoice({ ...V11, justifyComplete: false })).toMatchObject({
      weakAtomIds: ["A02"], sprintPlan: [{ target: { variantId: "V11" } }],
    });
    expect(missedChoice({ ...V11, attemptStartedAt: 5 }).weakAtomIds).toEqual(["A02"]);
    expect(missedChoice(V11, 20).weakAtomIds).toEqual(["A02"]);
    expect(computeMath1DiagnosticReport(c, answers, { V11: { ...V11, updatedAt: 10 }, P1a })
      .sprintPlan[0]?.target).toEqual({ problemId: "P1", subpartId: "P1b" });
    expect(computeMath1DiagnosticReport(c, answers, { P1a, V11: { ...V11, updatedAt: 30 } }).sprintPlan).toEqual([]);
    const base = createInitialMath1SprintState("A02", "P1");
    const guided = { ...base, ledger: { P1a: { ...P1a, attemptStartedAt: 20, updatedAt: 50 } } };
    for (const time of [10, 30]) {
      const variant = { ...base, ledger: { V11: { ...V11, attemptStartedAt: time, updatedAt: 40 } } };
      for (const pair of [[guided, variant], [variant, guided]] as const) {
        const { ledger } = mergeMath1SprintStates(pair[0], pair[1]);
        expect(computeMath1DiagnosticReport(c, answers, ledger).sprintPlan).toHaveLength(time < 20 ? 1 : 0);
      }
    }
  });

  it("merges overlapping device histories without double-counting or reviving a missed lesson", () => {
    const base = createInitialMath1SprintState("A02", "P1");
    const event = { itemId: "P1a", atomId: "A02", usedHint: false, mathCorrect: false,
      justifyComplete: false, masteryOutcome: "retry" as const, timestamp: 10 };
    const first = { ...event, updatedAt: 10, outcome: "retry" as const, firstResult: "wrong" as const,
      firstSubmittedAt: 10, lastError: "单位化", submissions: 1 };
    const local = { ...base, completedLessonIds: ["A02"], ledger: { P1a: first }, attemptEvents: [event],
      lessons: { A02: { steps: 4, furthest: 4, picked: "b" as const, first: "b" as const, firstAt: 10, updatedAt: 10 } } };
    const remote = { ...base, ledger: { P1a: { ...first, firstResult: "calculated" as const,
      firstSubmittedAt: 20, mathCorrect: true, outcome: "hollow" as const, lastError: undefined, updatedAt: 20 } },
      attemptEvents: [{ ...event, timestamp: 20, mathCorrect: true, masteryOutcome: "hollow" as const }],
      lessons: { A02: { steps: 2, furthest: 2, picked: "a" as const, first: "a" as const, firstAt: 20, updatedAt: 20 } } };
    const merged = mergeMath1SprintStates(mergeMath1SprintStates(local, remote), local);
    expect(merged.completedLessonIds).toEqual([]);
    expect(merged.lessons?.A02).toMatchObject({ steps: 2, furthest: 4, first: "b", picked: "a" });
    expect(merged.ledger.P1a).toMatchObject({ submissions: 2, firstResult: "wrong", lastError: "单位化", mathCorrect: true });
  });

  it("enforces server time, ownership and single-attempt grading for delayed transfer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const request = async (review: object, syncCode = "math-one-review") => {
      const res = await POST(new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST", body: JSON.stringify({ action: "review_math1", syncCode, review }),
      }));
      return { status: res.status, data: await res.json() as Math1ReviewReply };
    };
    const start = { type: "begin", atomId: "A02" };
    const queued = await request({ type: "schedule", atomIds: ["A02", "A12"] });
    const due = Date.now() + 48 * 3600_000;
    expect(queued.data.reviews[0]?.dueAt).toBe(due);
    expect(queued.data.question).toBeUndefined();
    vi.setSystemTime(Date.now() + 600_000);
    const practice = (await request({ type: "warmup", atomId: "A02" })).data.question!;
    const value = (3 * Number(practice.prompt.match(/= \((\d+),/)![1]) - 8) / 5;
    const check = {
      type: "answer", atomId: "A02", attemptId: practice.attemptId,
      value: String(value), choice: practice.choices.indexOf("(3, 4)"),
    };
    const feedback = (await request(check)).data;
    expect(feedback.result).toMatchObject({ warmup: true, passed: false, calculation: true, concept: false });
    expect(feedback.reviews[0]).toMatchObject({ dueAt: due, warmup: "retry", longTermMastered: false, sprintPassed: false });
    expect((await request(check)).status).toBe(409);
    vi.setSystemTime(due - 1);
    expect((await request(start)).status).toBe(409);
    vi.setSystemTime(due);
    const { question } = (await request(start)).data;
    expect(question!.prompt).not.toBe(practice.prompt);
    expect(Object.keys(question!).sort()).toEqual(["atomId", "attemptId", "choices", "prompt"]);
    expect((await request(start)).status).toBe(409);
    const x = Number(question!.prompt.match(/= \((\d+),/)![1]);
    const answer = {
      type: "answer", atomId: "A02", attemptId: question!.attemptId,
      value: String((-3 * x - 8) / 5), choice: question!.choices.indexOf("(−3/5, 4/5)"),
    };
    expect((await request(answer, "different-scope")).status).toBe(409);
    expect((await request({ ...answer, usedHint: true })).status).toBe(400);
    expect((await request({ ...answer, value: "sqrt(" })).status).toBe(422);
    expect((await request(answer)).data.result?.passed).toBe(true);
    expect((await request(answer)).status).toBe(409);
    const second = (await request({ ...start, atomId: "A12" })).data.question!;
    const wrong = { type: "answer", atomId: "A12", attemptId: second.attemptId, choice: 0, value: "0" };
    const failed = await request(wrong);
    expect(failed.data.result?.passed).toBe(false);
    expect(failed.data.reviews.find(r => r.atomId === "A02")?.dueAt).toBeNull();
    expect((await request({ ...wrong, choice: 1 })).status).toBe(409);
    vi.setSystemTime(due + 1000);
    const renewed = await request({ type: "schedule", atomIds: ["A02"], latestMiss: { A02: Date.now() } });
    expect(renewed.data.reviews.find(r => r.atomId === "A02")?.dueAt).toBe(Date.now() + 48 * 3600_000);
    vi.setSystemTime(due + 48 * 3600_000);
    const next = (await request({ ...start, atomId: "A12" })).data.question!;
    expect(next.prompt).not.toBe(second.prompt);
    const exit = await request({ type: "abandon", atomId: "A12", attemptId: next.attemptId });
    expect(exit.status).toBe(200);
    expect((await request({ ...wrong, attemptId: next.attemptId })).status).toBe(409);
    expect((await request({ ...start, atomId: "A12" })).status).toBe(409);
  });

  it("keeps a miss through warmup, retires it at delayed pass and queues only later errors", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { node, click, input, type, openRecord, remount } = await renderSprint();
    await click("真题实战");
    await type(input(), "-2");
    await click("验算结果");
    const { panel, dialog } = openRecord();
    await click("现在练 A02");
    const n = Number(dialog.textContent!.match(/= \((\d+),/)![1]);
    await type(dialog.querySelector("input")!, String((3 * n - 8) / 5));
    await click("(3/5, 4/5)");
    await click("提交练习");
    expect(dialog.open).toBe(false);
    expect(panel.textContent).toContain("计算正确 · 判断正确");
    expect(panel.textContent).toContain("还需闭卷换题");
    expect(panel.textContent).toContain("即时练习 · 答对");
    expect(panel.textContent).toContain("可复测时间");
    expect(node.textContent).toContain("待复练 (1)");
    await click("星座脉络");
    expect(node.querySelector('[data-testid="math1-constellation-graph"]')?.textContent).not.toContain("●");
    vi.setSystemTime(Date.now() + 48 * 3600_000);
    await remount();
    const check = openRecord().dialog;
    await click("开始复测 A02");
    const x = Number(check.textContent!.match(/= \((\d+),/)![1]);
    await type(check.querySelector("input")!, String((-3 * x - 8) / 5));
    await click("(−3/5, 4/5)");
    await click("提交复测");
    await click("真题实战");
    expect(node.textContent).toContain("待复练 (0)");
    vi.setSystemTime(Date.now() + 1000);
    await click("高分同族变式");
    await type(input(), "-2");
    await click("验算结果");
    await remount();
    expect(loadMath1SprintState().ledger).toMatchObject({ P1a: { outcome: "retry" }, V11: { outcome: "retry" } });
    expect(node.textContent).toContain("待复练 (1)");
    await click("待复练");
    expect(input().placeholder).toContain("保留参数 a");
  });

  it("takes a wrong concept choice straight back to the corresponding lesson", async () => {
    const { node, click, input, type, openRecord } = await renderSprint();
    await click("真题实战");
    await type(input(), "-2");
    await click("验算结果");
    const { dialog, panel } = openRecord();
    await click("现在练 A02");
    const n = Number(dialog.textContent!.match(/= \((\d+),/)![1]);
    await type(dialog.querySelector("input")!, String((3 * n - 8) / 5));
    await click("(3, 4)");
    await click("提交练习");
    expect(panel.querySelector('[role="status"]')?.textContent).toContain("(3/5, 4/5)");
    await click("看这个考点的例题");
    expect(node.querySelector<HTMLSelectElement>('[aria-label="切换精讲课程"]')?.value).toBe("A02");
  });

  it("still grades an already opened triangular region against its original bounds", async () => {
    const key = "lk_1234567890abcdef12345678";
    const opened = getDefaultWorkbenchLedgerStore().recordAttempt({
      learnerKey: "math1:" + key, idempotencyKey: "open:A06:123", problemId: "A06", subject: "math1_sprint",
      verifiedByRules: false, firstWrongStep: null, assisted: false, mark: "○",
    });
    const n = 6 + parseInt(opened.attemptId.slice(-4), 16) % 3;
    const response = await POST(new Request("http://local/api/opening/practice/math1-exam", {
      method: "POST", headers: { cookie: WORKBENCH_LEARNER_COOKIE + "=" + key },
      body: JSON.stringify({ action: "review_math1", review: { type: "answer", atomId: "A06",
        attemptId: opened.attemptId, choice: Math.floor(parseInt(opened.attemptId.slice(-4), 16) / 3) % 3, value: String(n * n / 2) } }),
    }));
    expect(await response.json()).toMatchObject({ result: { passed: true, warmup: false } });
  });

  it("requires the changed region, even if the old area formula and concept choice look plausible", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const send = async (review: object) => {
      const response = await POST(new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST", body: JSON.stringify({ action: "review_math1", syncCode: "region-transfer", review }),
      }));
      return response.json() as Promise<Math1ReviewReply>;
    };
    const queued = await send({ type: "schedule", atomIds: ["A06"] });
    vi.setSystemTime(queued.reviews[0]!.dueAt!);
    const { question } = await send({ type: "begin", atomId: "A06" });
    const n = Number(question!.prompt.match(/x ≤ (\d+)/u)![1]);
    const result = await send({ type: "answer", atomId: "A06", attemptId: question!.attemptId,
      choice: question!.choices.indexOf(`2y ≤ x ≤ ${n}`), value: String(n * n / 2) });
    expect(result.result).toMatchObject({ concept: true, calculation: false, passed: false });
    expect(result.reviews[0]?.longTermMastered).toBe(false);
  });

  it("takes an anonymous learner from the server queue through a blind check to the knowledge map", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const response = await POST(new Request("http://local/api/opening/practice/math1-exam", {
      method: "POST", body: JSON.stringify({ action: "review_math1", review: { type: "schedule", atomIds: ["A05"] } }),
    }));
    vi.setSystemTime(Date.now() + 48 * 3600_000);
    const { node, click, type, remount, openRecord } = await renderSprint(response.headers.get("set-cookie")!.split(";")[0]);
    const { panel, dialog } = openRecord();
    await click("开始复测 A05");
    expect(dialog.open).toBe(true);
    const length = dialog.textContent!.match(/\[0,(\d+)\]/)![1]!;
    await type(dialog.querySelector("input")!, String(2 * Number(length)));
    await click("rationals have measure zero");
    await click("提交复测");
    expect(dialog.open).toBe(false);
    expect(panel.textContent).toContain("本考点通过复测");
    await click("星座脉络");
    expect(node.querySelector('[data-math1-node="A05"]')?.textContent).toContain("●");
    await remount();
    expect(node.querySelector('[data-math1-node="A05"]')?.textContent).toContain("●");
    expect(loadMath1SprintState().ledger).toEqual({});
  });

  it.each([
    ["P1c", "3*x+5*y+x*(x-1)*(x-2)=8", false], ["P2b", "(2,1),(-2,-1),123", false],
    ["P2b", "(sqrt(4),1),(-2,-1)", true], ["V52", "2πR³+cπR²", true], ["P2c", "2 2", false],
    ["P3c", "3 \\frac{1}{20}", false], ["P3c", "3\\cdot\\frac{1}{20}", true],
    ["P3c", "3$0/200", false], ["P3c", "\\(\\dfrac{3}{20}\\)", true],
    ["P1b", "\\sqrt{\\frac{136}{4}}", true], ["P1b", "\\sqrt{\\frac{136}{5}}", false],
  ] as const)("checks the entire %s answer %s", async (itemId, userInput, expected) => {
    const response = await POST(new Request("http://local/api/opening/practice/math1-exam", {
      method: "POST", body: JSON.stringify({
        action: "verify_item", itemKind: itemId.startsWith("P") ? "subpart" : "variant", itemId, userInput,
      }),
    }));
    expect(await response.json()).toMatchObject({ result: { mathCorrect: expected } });
  });

  it("catches classic exam traps (unnormalized vector, missing Jacobian, wrong orientation, missing justify)", async () => {
    const p1aTrap = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_item",
          itemKind: "subpart",
          itemId: "P1a",
          userInput: "-2",
          checkedJustifyIds: [],
        }),
      }),
    );
    const p1aJson = (await p1aTrap.json()) as {
      result: { mathCorrect: boolean; trapMatched?: string };
    };
    expect(p1aJson.result.mathCorrect).toBe(false);
    expect(p1aJson.result.trapMatched).toContain("单位化");

    const p5cMissingJustify = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_item",
          itemKind: "subpart",
          itemId: "P5c",
          userInput: "4*pi",
          checkedJustifyIds: [],
        }),
      }),
    );
    const p5cJson = (await p5cMissingJustify.json()) as {
      result: { mathCorrect: boolean; masteryOutcome: string };
    };
    expect(p5cJson.result.mathCorrect).toBe(true);
    expect(p5cJson.result.masteryOutcome).toBe("hollow");
  });

  it("renders all 4 sprint tabs and generates diagnostic sprint plan in UI", async () => {
    const curriculum = getMath1Curriculum();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root?.render(
        <AppearancePreferencesProvider>
          <Math1SprintWorkspace initialCurriculum={curriculum} liveModelReady={false} />
        </AppearancePreferencesProvider>,
      );
    });

    expect(host.querySelector('[data-testid="math1-sprint-workspace"]')).toBeTruthy();

    // Pick option A on Q1 and submit diagnostic
    const buttons = [...host.querySelectorAll("button")];
    const optBtn = buttons.find((b) => b.textContent?.includes("Bounded implies compact"));
    expect(optBtn).toBeTruthy();
    await act(async () => {
      optBtn?.click();
    });
    const submitBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("生成能力诊断报告"),
    );
    await act(async () => {
      submitBtn?.click();
    });
    expect(host.querySelector('[data-testid="math1-diagnostic-report"]')).toBeTruthy();

    // Switch across Constellation Graph (with Compare), Practice, and Theorem Vault
    const graphTab = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("星座脉络"),
    );
    expect(graphTab).toBeTruthy();
    await act(async () => {
      graphTab?.click();
    });
    expect(host.querySelector('[data-testid="math1-constellation-graph"]')).toBeTruthy();

    // Trigger preset Green vs Stokes side-by-side comparison
    const compareBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Green vs Stokes"),
    );
    expect(compareBtn).toBeTruthy();
    await act(async () => {
      compareBtn?.click();
    });
    expect(host.querySelector('[data-testid="math1-compare-view"]')).toBeTruthy();

    for (const [tabLabel, expectedText] of [
      ["精讲学习", "30 秒直觉破冰"],
      ["真题实战", "模拟大卷"],
      ["原卷定理", "必背英文定理完整陈述与前提条件库"],
    ] as const) {
      const tabBtn = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(tabLabel),
      );
      expect(tabBtn, `tab ${tabLabel} missing`).toBeTruthy();
      await act(async () => {
        tabBtn?.click();
      });
      expect(host.textContent).toContain(expectedText);
    }
  });

  it("handles POST adapt_material API for new mock exam PDFs and routes to sprint_exam with atom matches", async () => {
    const res = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "adapt_material",
          title: "Mock Exam Model 2",
          rawText:
            "Time allowed: 1h30m. Justify every step.\nProblem 1. Compute gradient and tangent line.\nProblem 2. Apply Stokes theorem for curl F.",
          daysUntilExam: 5,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      adaptation: {
        recommendedTemplate: string;
        enableJustifyGate: boolean;
        extractedProblemSnippets: Array<{ matchedAtomIds: string[] }>;
        coverageManifest?: {
          totalSnippets: number;
          stepVerifiableCount: number;
          finalOnlyCount: number;
          refusedCount: number;
        };
      };
    };
    expect(json.adaptation.recommendedTemplate).toBe("sprint_exam");
    expect(json.adaptation.enableJustifyGate).toBe(true);
    expect(json.adaptation.extractedProblemSnippets[0]?.matchedAtomIds).toContain("A02");
    expect(json.adaptation.extractedProblemSnippets[1]?.matchedAtomIds).toContain("A11");
    expect(json.adaptation.coverageManifest?.totalSnippets).toBe(2);
    expect(json.adaptation.coverageManifest?.finalOnlyCount).toBe(0);
    expect(json.adaptation.coverageManifest?.refusedCount).toBe(2);
  });

  it("answers lesson tutor questions via POST ask_lesson_tutor for any Units 7-12 atom", async () => {
    resetMath1AiRateLimiterForTests();
    const res = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ask_lesson_tutor",
          atomId: "A11",
          question: "Stokes 定理的右手定则怎么判断边界定向？",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { reply: string };
    expect(json.reply.length).toBeGreaterThan(20);
  });

  it("persists and merges Math I cloud sync state via personal syncCode and rate-limits anonymous AI bursts", async () => {
    resetMath1AiRateLimiterForTests();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "math1-sync-test-"));
    const prevDir = process.env.AISTUDY_MATH1_SYNC_DIR;
    process.env.AISTUDY_MATH1_SYNC_DIR = tmpDir;
    try {
      const code = "m1-test9-sync8";
      const base = createInitialMath1SprintState("A01", "P1");
      const savedState = {
        ...base,
        completedLessonIds: ["A01", "A02"],
        ledger: {
          P1a: {
            itemId: "P1a",
            atomId: "A02",
            outcome: "solid" as const,
            usedHint: false,
            justifyComplete: true,
            updatedAt: 1700000000000,
          },
        },
      };
      const saveRes = await POST(
        new Request("http://local/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync_save", syncCode: code, state: savedState }),
        }),
      );
      expect(saveRes.status).toBe(200);

      const loadRes = await POST(
        new Request("http://local/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync_load", syncCode: code }),
        }),
      );
      expect(loadRes.status).toBe(200);
      const loaded = (await loadRes.json()) as {
        synced: boolean;
        mode: string;
        state: typeof savedState;
      };
      expect(loaded.synced).toBe(true);
      expect(loaded.mode).toBe("sync_code");
      expect(loaded.state.completedLessonIds).toEqual(["A01", "A02"]);
      expect(loaded.state.ledger.P1a?.outcome).toBe("hollow");

      // An older, unverified stamp must not overwrite a more recent assisted attempt.
      const merged = mergeMath1SprintStates(
        {
          ...base,
          updatedAt: Date.now() + 5000,
          completedLessonIds: ["A03"],
          ledger: {
            P1a: {
              itemId: "P1a",
              atomId: "A02",
              outcome: "hollow",
              usedHint: true,
              justifyComplete: true,
              updatedAt: 1700000005000,
            },
          },
        },
        loaded.state,
      );
      expect(merged.ledger.P1a).toMatchObject({ outcome: "hollow", usedHint: true });
      expect(merged.completedLessonIds.sort()).toEqual(["A01", "A02", "A03"]);

      const sync = async (payload: object) => POST(new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST", body: JSON.stringify({ syncCode: code, ...payload }),
      }));
      const saveDraft = (answer: string, updatedAt: number, assisted: boolean) => sync({
        action: "sync_save",
        state: {
          ...base, firstAnswers: { Q10: assisted ? "d" : "c" }, firstAnswerAt: { Q10: updatedAt },
          drafts: { V52: { answer, updatedAt, checked: [], assisted } },
        },
      });
      const saves = await Promise.all([saveDraft("edited", 20, false), saveDraft("original", 10, true)]);
      expect(saves.map(res => res.status)).toEqual([200, 200]);
      const after = await sync({ action: "sync_load" });
      expect(await after.json()).toMatchObject({
        state: { firstAnswers: { Q10: "d" }, drafts: { V52: { answer: "edited", assisted: true } } },
      });

      // Anonymous burst beyond 12 requests triggers graceful deterministic fallback
      let lastBody: { source?: string; rateLimited?: boolean } = {};
      for (let i = 0; i < 13; i += 1) {
        const tutorRes = await POST(
          new Request("http://local/api/opening/practice/math1-exam", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "203.0.113.77",
            },
            body: JSON.stringify({
              action: "ask_lesson_tutor",
              atomId: "A02",
              question: `Check burst #${i}`,
            }),
          }),
        );
        expect(tutorRes.status).toBe(200);
        lastBody = (await tutorRes.json()) as { source?: string; rateLimited?: boolean };
      }
      expect(lastBody.rateLimited).toBe(true);
      expect(lastBody.source).toBe("rate_limited_deterministic");
    } finally {
      if (prevDir === undefined) delete process.env.AISTUDY_MATH1_SYNC_DIR;
      else process.env.AISTUDY_MATH1_SYNC_DIR = prevDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("issues two separately graded variants, enforcing the retest date and original question on the server", async () => {
    const post = (action: string, body: object) => POST(new Request("http://local/api/opening/practice/math1-exam", {
      method: "POST", body: JSON.stringify({ action, ...body }),
    }));
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const { publicPack, vaultToken } = await (await post("adapt_material", {
      rawText: "7. 求 lim_{x→3} (x^2-9)/(x-3)。\n8. Solve 3x+5=17.\n9. 计算 ∫_0^9 6x^5 dx。",
    })).json();
    const source = { packId: publicPack.packId, itemId: "exam-1", vaultToken };
    const grade = async (ids: object, userAnswer: string) =>
      (await (await post("grade_compiled_item", { ...ids, userAnswer, capability: "final_only", assisted: true })).json()).result;
    const attempt = await grade(source, "11");
    expect(await grade({ ...source, itemId: "exam-2" }, "x = 4")).toMatchObject({ correct: true });
    expect(await grade({ ...source, itemId: "exam-3" }, "531440")).toMatchObject({ correct: false });
    expect(await grade({ ...source, itemId: "exam-3" }, "531441")).toMatchObject({ correct: true });
    expect(attempt).toMatchObject({ correct: false, revealedSpoiler: null, variantPlan: { dueAt: now + 172800000 } });
    const { dueAt, receipt } = attempt.variantPlan;
    const open = (round: string, changes = {}) => post("open_compiled_variant", { ...source, round, receipt, dueAt, ...changes });
    expect((await open("now", { itemId: "exam-2" })).status).toBe(400);
    expect((await open("retest", { dueAt: now })).status).toBe(400);
    const answers = new Set(["6"]);
    for (const round of ["now", "retest"]) {
      if (round === "retest") {
        clock.mockReturnValue(dueAt - 1);
        expect((await open(round)).status).toBe(409);
        clock.mockReturnValue(dueAt);
      }
      const { prompt, ...ids } = await (await open(round)).json();
      expect(Object.keys(ids).sort()).toEqual(["itemId", "packId", "vaultToken"]);
      expect(JSON.stringify([publicPack, attempt])).not.toContain(prompt);
      const answer = String(2 * Number(prompt.match(/→(\d+)/)[1]));
      expect(await grade(ids, "6")).toMatchObject({ correct: false, revealedSpoiler: null });
      const checked = await grade(ids, answer);
      expect(checked).toMatchObject({ correct: true, masteryOutcome: "hollow" });
      expect(checked.variantPlan).toBeUndefined();
      answers.add(answer);
    }
    expect(answers.size).toBe(3);
    clock.mockRestore();
  });

  it("compiles arbitrary exam text into a sealed pack and grades/reveals via stateless vaultToken", async () => {
    const adaptRes = await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "adapt_material",
          title: "真题快测",
          rawText:
            "第1题 设 f(x,y)=x^2*y - y^3，求 f 在 (1,1) 处沿 l=(3,4) 的方向导数。\n解：答案：-2/5\n"
            + "第2题 设 f 在 [0,1] 连续、(0,1) 可导，求证存在 ξ∈(0,1) 使 f'(ξ)=0。\nSolution: 用罗尔定理。",
        }),
      }),
    );
    expect(adaptRes.status).toBe(200);
    const adapted = (await adaptRes.json()) as {
      publicPack: { packId: string; items: Array<{ id: string; prompt: string; capability: string }> };
      vaultToken: string;
    };
    expect(adapted.publicPack.items[0]?.prompt).not.toContain("-2/5");
    expect(adapted.publicPack.items[1]?.prompt).not.toContain("罗尔定理");

    const grade1 = await (await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "grade_compiled_item",
          packId: adapted.publicPack.packId,
          vaultToken: adapted.vaultToken,
          itemId: adapted.publicPack.items[0]!.id,
          capability: adapted.publicPack.items[0]!.capability,
          userAnswer: "-0.4",
        }),
      }),
    )).json() as { result: { verified: boolean; correct: boolean; masteryOutcome: string; revealedSpoiler: string } };
    expect(grade1.result).toMatchObject({ verified: true, correct: true, masteryOutcome: "hollow" });
    expect(grade1.result.revealedSpoiler).toContain("-2/5");

    const grade2 = await (await POST(
      new Request("http://local/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "grade_compiled_item",
          packId: adapted.publicPack.packId,
          vaultToken: adapted.vaultToken,
          itemId: adapted.publicPack.items[1]!.id,
          capability: adapted.publicPack.items[1]!.capability,
          userAnswer: "我的证明思路",
        }),
      }),
    )).json() as { result: { verified: boolean; correct: null; masteryOutcome: string; revealedSpoiler: string } };
    expect(grade2.result).toMatchObject({ verified: false, correct: null, masteryOutcome: "self_check" });
    expect(grade2.result.revealedSpoiler).toContain("罗尔定理");
  });
});
