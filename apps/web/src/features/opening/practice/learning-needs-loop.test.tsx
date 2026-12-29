// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudyPackIR, TaskItem } from "@aistudy/contracts";
import { areScalarMathExpressionsEquivalent, evaluatePackAttempt } from "@aistudy/domain";
import { POST as postCohortApi } from "../../../app/api/opening/public-try/cohort/route";
import { visibleTodayTasks } from "../planning/today-task-selection";
import { groupTodayQueue, previewTodayQueue } from "../planning/today-queue-groups";
import { handoffStorageKey, redeemStoredTryHandoff } from "../public-try/handoff-client";
import { resolvePartnerProfile } from "../public-try/partner-cohort";
import { PartnerGauntletSheet } from "../public-try/partner-gauntlet-sheet";
import { groupReviewTasks } from "../review/review-queue";
import { buildContrastShareCopy, ExamConfidenceContrastCard, computeObjectiveExamScore12 } from "./exam-confidence-contrast";
import { compileAndSealExamPack, gradeCompiledExamItem } from "./exam-pack-vault-service";
import { Math1CompiledPackPanel } from "./math1/math1-compiled-pack-panel";
import { inspectCapturedPromptInput } from "./global-capture-overlay";
import {
  enqueueRetestHookFromLookup,
  loadWorkbenchLoopState,
  recordMasteryResult,
  saveWorkbenchLoopState,
} from "./workbench-local-store";

afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("learning-needs end-to-end loop integrity", () => {
  it("keeps the selected question, rough work and hint status across reload without leaking solutions or stale marks", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { publicPack, vaultToken } = compileAndSealExamPack({
      rawText: "1. Classify q(x,y) = 4x² + 12xy + 9y² over the reals. A. Positive definite B. Negative definite C. Positive semidefinite but not positive definite D. Indefinite\n2. v(t) = (6t² - 12t) m/s, 0 ≤ t ≤ 4 s. Find distance traveled, average velocity and average speed.",
    });
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) =>
      Response.json({ result: gradeCompiledExamItem(JSON.parse(String(init?.body))) }));
    const host = document.createElement("div");
    const root = createRoot(host);
    const render = (startAt?: number) => act(async () => root.render(
      <Math1CompiledPackPanel pack={publicPack} vaultToken={vaultToken} startAt={startAt} onClose={() => {}} />));
    const current = () => host.querySelector("article:not([hidden])")!;
    const click = (text: string) => act(async () => {
      Array.from(host.querySelectorAll("button")).find(b => !b.closest("[hidden]") && b.textContent?.trim() === text)!.click();
    });
    const edit = (input: HTMLInputElement | HTMLTextAreaElement, v: string) => act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    try {
      await render(1);
      expect(current().textContent).toContain("v(t)");
      await click("只提示一步");
      expect(current().textContent).toContain("变号");
      await click("换个讲法");
      expect(current().textContent).toContain("里程表");
      expect(send).not.toHaveBeenCalled();
      const note = () => current().querySelector("textarea")!;
      edit(note(), "add the absolute displacements");
      const fields = () => current().querySelectorAll<HTMLInputElement>("input[type=text]");
      edit(fields()[0]!, "47"); edit(fields()[1]!, "8"); edit(fields()[2]!, "12");
      await click("上一题");
      expect(current().textContent?.match(/Negative definite/g)).toHaveLength(1);
      await click("下一题");
      await act(async () => root.render(null));
      await render();
      expect(fields()[0]!.value).toBe("47");
      expect(note().value).toContain("absolute");
      expect(current().querySelector<HTMLInputElement>("input[type=checkbox]")!.disabled).toBe(true);
      await click("提交检查");
      expect(current().textContent).toContain("还没答对");
      edit(fields()[0]!, "48");
      expect(current().textContent).not.toContain("还没答对");
      await click("提交检查");
      expect(JSON.parse(String(send.mock.calls.at(-1)![1]!.body))).toMatchObject({ assisted: true, userAnswer: "48;8;12" });
      expect(current().textContent).toContain("参考答案");
      await click("收起解答，自己写");
      expect(current().textContent).not.toContain("参考答案");
      expect(fields()[0]!.value).toBe("48");
      await click("上一题");
      await click("看解答，记为受助");
      expect(current().textContent).toContain("H₁₂");
      expect(send.mock.calls.at(-1)![1]!.body).not.toContain("absolute");
    } finally { act(() => root.unmount()); }
  });

  it("marks a missing leading component in place, then clears stale feedback on edit", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const { publicPack, vaultToken } = compileAndSealExamPack({
      rawText: "题面\t答案\t解析\n给出径向与角向的分量\tv=(25,40) mm/s，a=(50,65) mm/s²。\tsealed note",
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
      const graded = gradeCompiledExamItem(JSON.parse(String(init?.body)));
      return Response.json({ result: graded });
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Math1CompiledPackPanel pack={publicPack} vaultToken={vaultToken} onClose={() => {}} />));
      const fields = host.querySelectorAll<HTMLInputElement>("input[type=text]");
      const enter = (i: number, s: string) => act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(fields[i], s);
        fields[i]!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const submit = () => act(async () => host.querySelector<HTMLButtonElement>("article button")!.click());
      expect(fields).toHaveLength(4);
      enter(1, "40"); enter(2, "50"); enter(3, "65");
      await submit();
      expect(Array.from(fields).map(f => f.getAttribute("aria-invalid"))).toEqual(["true", "false", "false", "false"]);
      expect(host.textContent).not.toContain("sealed note");
      enter(0, "0.025 m/s");
      await submit();
      expect(host.textContent).toContain("sealed note");
      enter(0, "-25");
      expect(host.textContent).not.toContain("sealed note");
      await submit();
      expect(fields[0]!.getAttribute("aria-invalid")).toBe("true");
    } finally {
      act(() => root.unmount());
    }
  });

  it("binds all polar components and their units to the sealed item, keeping blank slots in place", () => {
    const { publicPack, vaultToken } = compileAndSealExamPack({
      rawText: "题面\t答案\t解析\n按径向和切向给出分量\tv = (150, 500) mm/s，a = (−300, 900) mm/s²。\tprivate",
    });
    const grade = (userAnswer: string) => gradeCompiledExamItem({
      packId: publicPack.packId, itemId: "exam-1", capability: "unverified_refused", userAnswer, vaultToken,
    });
    expect(grade("\n500\n300\n900")).toMatchObject({ correct: false, mismatched: [0, 2], revealedSpoiler: null });
    expect(grade("150\n500\n-300\n900 mm/s")).toMatchObject({ correct: false, mismatched: [3] });
    expect(grade("150")).toMatchObject({ ok: false, code: "field_format" });
    expect(grade("0.15 m/s\n500\n-0.3m/s^2\n900")).toMatchObject({ correct: true, masteryOutcome: "hollow" });
  });

  it("requires the lower-bound argument in the guided spectral norm problem", () => {
    const { publicPack, vaultToken } = compileAndSealExamPack({
      rawText: "题面\t答案\nU、V为二阶正交矩阵，A=U diag(6,3)Vᵀ。求逆及最近奇异矩阵，求证任意奇异矩阵B无法更近（谱范数）。\t" +
        "A⁻¹=V diag(1/6,1/3)Uᵀ，最大奇异值1/3。A₀=6u₁v₁ᵀ，最小距离3。",
    });
    const item = publicPack.items[0]!;
    expect(item.fields).toHaveLength(9);
    const grade = (parts: string[]) => gradeCompiledExamItem({
      packId: publicPack.packId, vaultToken, itemId: item.id, capability: item.capability, userAnswer: parts.join("\n"),
    });
    const parts = ["V 和 Uᵀ", "1/6,1/3", "1/3", "6,1", "3", "x ∈ ker B", "36,9", "3", "‖A−B‖₂ ≥ ‖(A−B)x‖"];
    expect(grade(parts)).toMatchObject({ verified: true, correct: true, masteryOutcome: "hollow" });
    parts[5] = "x ∈ ker Bᵀ";
    expect(grade(parts)).toMatchObject({ correct: false, mismatched: [5], revealedSpoiler: null });
    expect(grade(["3"])).toMatchObject({ ok: false });
  });

  it("reveals only the submitted row, without scoring a matrix dimension as multiplication", () => {
    const { publicPack, vaultToken } = compileAndSealExamPack({
      rawText: "Question\tAnswer\tExplanation\n1. Pick one. A. up B. down\tB\tby direction\n1. Shape?\t2×5\trow count first",
    });
    const grade = (index: number, userAnswer: string) => {
      const { id, capability } = publicPack.items[index]!;
      return gradeCompiledExamItem({ packId: publicPack.packId, itemId: id, capability, vaultToken, userAnswer });
    };
    expect(grade(0, "A")).toMatchObject({ correct: false, revealedSpoiler: null });
    expect(grade(0, "B")).toMatchObject({ correct: true, revealedSpoiler: "B\nby direction" });
    expect(grade(1, "10")).toMatchObject({ correct: null, masteryOutcome: "self_check", revealedSpoiler: "2×5\nrow count first" });
  });

  it("checks all three SI quantities without giving away the return trip", () => {
    const { publicPack, vaultToken } = compileAndSealExamPack({
      rawText: "v(t) = (3t² - 3t) m/s, 0 ≤ t ≤ 2 s. Find distance traveled, average velocity and average speed.",
    });
    const { id, capability } = publicPack.items[0]!;
    const grade = (userAnswer: string) => gradeCompiledExamItem({ packId: publicPack.packId, itemId: id, capability, vaultToken, userAnswer });
    expect(grade("2;1;1")).toMatchObject({ correct: false, mismatched: [0, 2], revealedSpoiler: null });
    expect(grade("3 m;1 m/s;3/2 m/s")).toMatchObject({ correct: true, masteryOutcome: "hollow" });
    for (const incomplete of ["3", "3;1;1.5;2", "3m/s;1;1.5", "3;1;"]) {
      expect(grade(incomplete)).toMatchObject({ ok: false, code: "motion_format" });
    }
  });

  it("asks for an operator before grading a mixed number and never guesses the answer key", () => {
    const grade = (key: string, userAnswer: string) => {
      const { publicPack, vaultToken } = compileAndSealExamPack({ rawText: "1. Calculate half of the given value.\nAnswer: " + key });
      const { id, capability } = publicPack.items[0]!;
      return gradeCompiledExamItem({ packId: publicPack.packId, vaultToken, itemId: id, capability, userAnswer });
    };
    for (const input of ["1 1/2", "1\u202f1/2", "1\\frac{1}{2}"]) {
      for (const key of ["1/2", "11/2"]) {
        expect(areScalarMathExpressionsEquivalent(input, key)).toBe(false);
        expect(grade(key, input)).toMatchObject({ ok: false, error: expect.stringContaining("运算符") });
      }
      expect(grade(input, "11/2")).toMatchObject({ ok: true, masteryOutcome: "self_check" });
    }
    for (const [key, input] of [["1/2", "1 / 2"], ["11/2", "5.5"], ["3/2", "1 + 1/2"]] as const) {
      expect(grade(key, input)).toMatchObject({ ok: true, correct: true });
    }
  });

  it("protects closed-book retry spoilers, grades equations/functions/MCQ-reveal accurately, and strips English capture spoilers", () => {
    expect(inspectCapturedPromptInput("Evaluate lim (x^2-1)/(x-1).\nAnswer: 2")).toEqual({
      kind: "spoiler_detected",
      strippedText: "Evaluate lim (x^2-1)/(x-1).",
    });
    expect(areScalarMathExpressionsEquivalent("1 + Sin(x)", "sin(x) + 1")).toBe(true);

    const v1 = compileAndSealExamPack({
      title: "Quiz",
      rawText: [
        "1. Simplify (x + 2) / 2.\nAnswer: (x + 2)/2",
        "2. Matrix product.\nAnswer: AB",
        "3. Line equation.\nAnswer: 2x+y=5",
        "4. Pick one ( B )\nA. 1\nB. 2",
      ].join("\n"),
    });
    const v2 = compileAndSealExamPack({ title: "Quiz", rawText: "1. Simplify (x + 2) / 2.\nAnswer: (x + 4)/2" });
    const proof = compileAndSealExamPack({ rawText: "1. 证明函数存在零点。\n解析：由介值定理可知。" });
    expect(gradeCompiledExamItem({
      packId: proof.publicPack.packId, vaultToken: proof.vaultToken, itemId: proof.publicPack.items[0]!.id,
      capability: proof.publicPack.items[0]!.capability, userAnswer: "  ",
    })).toMatchObject({ ok: false });
    expect(v1.publicPack.packId).not.toBe(v2.publicPack.packId);

    const wrongFirst = gradeCompiledExamItem({
      packId: v1.publicPack.packId,
      vaultToken: v1.vaultToken,
      itemId: "exam-1",
      capability: "final_only",
      userAnswer: "x + 2",
    });
    expect(wrongFirst.ok && wrongFirst.masteryOutcome === "retry" && wrongFirst.revealedSpoiler).toBeNull();

    const mcqRevealed = gradeCompiledExamItem({
      packId: v1.publicPack.packId,
      vaultToken: v1.vaultToken,
      itemId: "exam-4",
      capability: "final_only",
      userAnswer: "",
      revealSpoiler: true,
    });
    expect(mcqRevealed.ok && mcqRevealed.revealedSpoiler).toContain("B");

    expect(
      gradeCompiledExamItem({
        packId: v1.publicPack.packId,
        vaultToken: v1.vaultToken,
        itemId: "exam-1",
        capability: "final_only",
        userAnswer: "1 + x/2",
      }),
    ).toMatchObject({ ok: true, correct: true });
    expect(
      gradeCompiledExamItem({
        packId: v1.publicPack.packId,
        vaultToken: v1.vaultToken,
        itemId: "exam-2",
        capability: "final_only",
        userAnswer: "ab",
      }),
    ).toMatchObject({ ok: true, correct: false });
    expect(
      gradeCompiledExamItem({
        packId: v1.publicPack.packId,
        vaultToken: v1.vaultToken,
        itemId: "exam-3",
        capability: "final_only",
        userAnswer: "5",
      }),
    ).toMatchObject({ ok: true, correct: false });
    expect(
      gradeCompiledExamItem({
        packId: v1.publicPack.packId,
        vaultToken: v1.vaultToken,
        itemId: "exam-3",
        capability: "final_only",
        userAnswer: "2x+y=5",
      }),
    ).toMatchObject({ ok: true, correct: true });

    const pack = {
      units: [{ id: "u1", misconceptionIds: [], requiredPatchIds: [], anchorProbe: { id: "i1", unitId: "u1", stage: "anchor", interaction: { kind: "free_expr" }, verifier: { tier: "V1_SYMPY_NUMERIC", reason: "sym" }, distractorMap: {} }, faded: { id: "f1", unitId: "u1", stage: "faded", interaction: { kind: "free_expr" }, verifier: { tier: "V1_SYMPY_NUMERIC", reason: "sym" }, distractorMap: {} }, variants: [] }],
      interleaveSets: [],
      misconceptions: [],
      sealedAnswers: { i1: { canonicalDisplay: "(x+2)/2", acceptedExprs: ["(x+2)/2"] } },
    } as unknown as StudyPackIR;
    expect(evaluatePackAttempt(pack, { itemId: "i1", submittedExpr: "x/2 + 1", hintsUsed: 0, workedExposed: false, microPatchExposed: false }).correct).toBe(true);
  });

  it("renders English /try gauntlet, clears stale settled handoffs on re-attempt, and accepts linalg_calculus cohort events", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.sessionStorage.setItem(handoffStorageKey, JSON.stringify({ challenge: "limit", step: 2, settled: true }));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method === "PUT") return new Response(JSON.stringify({ receipt: "signed_rcpt_fresh" }), { status: 200 });
      if (init?.method === "POST") return new Response(JSON.stringify({ saved: true }), { status: 201 });
      return new Response("{}", { status: 200 });
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(<PartnerGauntletSheet entry="/login" locale="en" partner={resolvePartnerProfile(null)} />));
    expect(host.textContent).toContain("As x approaches 0");
    expect(host.textContent).not.toContain("直接进入完整 AI 学习空间");

    const stepRadios = host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-step"]');
    const reasonRadios = host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-reason"]');
    const wrongReason = Array.from(reasonRadios).find((r) => Number(r.value) !== 0)!;
    act(() => stepRadios[2]!.click());
    act(() => wrongReason.click());
    await act(async () => Array.from(host.querySelectorAll("button")).find((b) => /check where it breaks/i.test(b.textContent ?? ""))!.click());

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(await redeemStoredTryHandoff({ challenge: "limit", step: 2 }, fetchMock as unknown as typeof fetch)).toBe("saved");
    act(() => root.unmount());

    // Authenticated user on /try auto-redeems (PUT + POST) into account before continuing to /opening/today
    fetchMock.mockClear();
    const authHost = document.createElement("div");
    const authRoot = createRoot(authHost);
    await act(async () => authRoot.render(<PartnerGauntletSheet entry="/login" authenticated partner={resolvePartnerProfile(null)} />));
    const authSteps = authHost.querySelectorAll<HTMLInputElement>('input[name="gauntlet-step"]');
    const authReasons = authHost.querySelectorAll<HTMLInputElement>('input[name="gauntlet-reason"]');
    act(() => authSteps[0]!.click());
    act(() => authReasons[0]!.click());
    await act(async () => Array.from(authHost.querySelectorAll("button")).find((b) => b.textContent?.includes("看这题死在哪"))!.click());
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "POST"]),
    );
    act(() => authRoot.unmount());

    const cohortRes = await postCohortApi(
      new Request("https://example.com/api/opening/public-try/cohort", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "aistudy_wb_learner=anon_la_1" },
        body: JSON.stringify({ kind: "attempt", ref: "club_math", packId: "linalg_calculus", challengeId: "matrix", step: 3, reason: 0 }),
      }),
    );
    expect(cohortRes.status).toBe(200);
  });

  it("lets signed-in learners retry saving their first mistake without repeating the quiz", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const sync = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ receipt: "first-mistake" }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<PartnerGauntletSheet entry="/login" authenticated partner={resolvePartnerProfile(null)} />));
      for (const key of ["step", "reason"]) {
        act(() => host.querySelector<HTMLInputElement>(`input[name="gauntlet-${key}"]`)!.click());
      }
      const click = (text: string) => act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes(text))!.click());
      await click("看这题死在哪");
      expect(host.textContent).toContain("错因还没保存");
      await click("重试保存");
      expect(sync.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "POST", "POST"]);
      expect(sync.mock.calls[2]?.[1]?.body).toBe(sync.mock.calls[1]?.[1]?.body);
      expect(host.textContent).toContain("已保存第一道错题的错因");
    } finally {
      act(() => root.unmount());
    }
  });

  it("keeps assisted ○ verdicts honest, retains 150 saved retests without polluting unattempted originals, and prioritizes due retests", () => {
    const assistedValid = {
      kind: "valid" as const,
      mark: "○" as const,
      title: "通过",
      reason: "ok",
      revealedConceptLabel: "极限直接代入",
      elapsedMs: 1,
      rows: [],
      devDetail: "test",
    };
    expect(computeObjectiveExamScore12(assistedValid).rootCauseNote).not.toContain("稳拿满分");
    expect(buildContrastShareCopy({ estimatedScore: 6, finding: assistedValid })).not.toContain("12/12");
    expect(renderToStaticMarkup(<ExamConfidenceContrastCard estimatedScore={6} finding={assistedValid} />)).not.toContain("12 / 12");
    expect(renderToStaticMarkup(<ExamConfidenceContrastCard estimatedScore={null} finding={assistedValid} />)).toContain("受助推导走通");
    expect(renderToStaticMarkup(<ExamConfidenceContrastCard estimatedScore={2} finding={{ ...assistedValid, mark: "●" }} />)).not.toContain("把握极准");

    for (let i = 1; i <= 150; i += 1) {
      let state = loadWorkbenchLoopState("2026-12-26");
      if (i <= 34) state = recordMasteryResult(state, `orig_${i}`, "math_lf1", "○", "formula_lookup", 1000 + i);
      state = enqueueRetestHookFromLookup(state, {
        originalProblemId: `orig_${i}`,
        followUpProblemId: `follow_${i}`,
        subject: "math_lf1",
        nodeId: "n1",
        conceptTitle: "Limit",
        dueAtMs: 2000 + i,
        nowMs: 1000 + i,
      });
      expect(saveWorkbenchLoopState(state)).toBe(true);
    }
    const reloaded = loadWorkbenchLoopState("2026-12-26");
    expect(reloaded.retestHooks?.map(h => h.originalProblemId)).toEqual(Array.from({ length: 150 }, (_, i) => `orig_${i + 1}`));
    expect((reloaded.retestHooks ?? []).some((h) => h.originalProblemId === "orig_1")).toBe(true);
    expect((reloaded.retestHooks ?? []).some((h) => h.originalProblemId === "orig_35")).toBe(true);

    const settledAttempted = recordMasteryResult(reloaded, "follow_1", "math_lf1", "●", "none", 5000, false, "sub_1");
    expect(settledAttempted.masteryByProblem.orig_1?.mark).toBe("●");
    // orig_35 was never submitted (peeked only) -> passing follow_35 must NOT fabricate orig_35: ●
    const settledUnattempted = recordMasteryResult(settledAttempted, "follow_35", "math_lf1", "●", "none", 5001, false, "sub_35");
    expect(settledUnattempted.masteryByProblem.orig_35).toBeUndefined();

    const nowMs = Date.parse("2026-12-26T08:00:00Z");
    const mkTask = (id: string, patch: Partial<TaskItem> = {}): TaskItem => ({
      id, title: id, minutes: 10, dueAt: null, priority: 1, status: "pending", courseId: "c1", ...patch,
    });
    const dueRetest = mkTask("z_due", {
      retest: { candidateId: "c", activityId: "a", courseId: "c1", skillLabel: "s", prompt: "p", recommendedAt: "2026-12-25T08:00:00Z" },
    });
    expect(visibleTodayTasks([mkTask("t1"), mkTask("t2"), mkTask("t3"), dueRetest], undefined, nowMs)[0]?.id).toBe("z_due");
    expect(groupReviewTasks([mkTask("a_weak", { priority: 2, suggestionKind: "weak_skill" }), dueRetest], nowMs).ready[0]?.task.id).toBe("z_due");
    const allSix = [mkTask("t1"), mkTask("t2"), mkTask("t3"), mkTask("t4"), mkTask("t5"), dueRetest];
    const blocks = allSix.map((t) => ({ taskId: t.id, start: "2026-12-26T01:00:00Z", end: "2026-12-26T01:15:00Z", reason: "plan" }));
    const todayGrouped = previewTodayQueue(groupTodayQueue(allSix, blocks, new Date(nowMs), "Asia/Shanghai"));
    expect(todayGrouped.confirmed[0]?.id).toBe("z_due");
  });
});
