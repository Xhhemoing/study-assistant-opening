// @vitest-environment jsdom

vi.mock("../settings/appearance-preferences", () => ({ useDiagnosticsEnabled: () => true }));
import { act, createElement, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { LearningAttempt, MatrixExerciseInput } from "@aistudy/contracts";
import { createMatrixExerciseSpec } from "@aistudy/domain";
import CourseStudyPage from "../../../app/(opening)/opening/courses/[id]/study/page";
import { MatrixExerciseForm } from "./matrix-exercise-form";
import { expectedMatrixShape, parseMatrixInput } from "./matrix-input";
import { MatrixStemView } from "./matrix-math";
import { LearningEvidenceEligibilityDetails } from "./eligibility-details";
import { emptyPracticeDraft, initializePracticeDraft, patchPracticeDraft, practiceScope, readPracticeDraft, switchPracticeDraft, writePracticeDraft, type PracticeDraftCollection } from "./practice-draft";

const client = vi.hoisted(() => ({
  createSession: vi.fn(), createAttempt: vi.fn(), getAttempt: vi.fn(), listObservations: vi.fn(),
  submitAttempt: vi.fn(), getObservationHistory: vi.fn(), getSummary: vi.fn().mockResolvedValue([]),
}));
vi.mock("../client/learning-client", () => ({ createOpeningLearningClient: () => client }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ useRouter: () => null, usePathname: () => window.location.pathname }));
vi.mock("@aistudy/ai", () => ({ isTeachingCompilerEnabled: () => false }));
vi.mock("../courses/server/course-span-resume", () => ({ loadCourseSpanResume: vi.fn() }));
vi.mock("../courses/server/course-study-context", () => ({
  loadCourseStudyContext: async (_request: Request, _courseId: string, sourceId?: string) =>
    ({ teachingEnabled: false, sourceIds: [sourceId], timeZone: "Asia/Shanghai", boundPracticeSourceAvailable: Boolean(sourceId) }),
}));
vi.mock("../courses/course-detail", () => ({
  useCourseBundle: (courseId: string) => useMemo(() => ({ course: { id: courseId, title: "线性代数" }, loading: false }), [courseId]),
}));

function boundScope(courseId: string, exercise: MatrixExerciseInput) {
  return practiceScope(courseId, "matrix", undefined, undefined, undefined, exercise);
}

it("offers real start controls, labels the built-in source honestly and blocks an empty material selection", () => {
  const html = renderToStaticMarkup(createElement(MatrixExerciseForm, {
    courseId: "course", sources: [], onRecorded() {}, onBack() {},
  }));
  expect(html).toContain("内置矩阵练习");
  expect(html).toContain("正在恢复矩阵练习");
  expect(html).toContain('<fieldset disabled=""');
  expect(html).toContain("这是内置矩阵练习");
  expect(html).toContain("选择可用课程材料");
  expect(html).toContain("请先添加并完成解析一份材料");
  expect(html).toMatch(/<button disabled=""[^>]*>开始矩阵练习<\/button>/);
  expect(html).toContain("矩阵标量乘法");
});
it("distinguishes an automatic verdict from a learner's documented reference check", () => {
  const html = renderToStaticMarkup(createElement(LearningEvidenceEligibilityDetails, { eligibility: {
    independentAttempt: "yes", verifiedCorrect: "yes", usableForCurrentVersion: "yes", usableForDelayedCheck: "unknown",
    reasonCodes: ["deterministic_correct"], policyVersion: "opening-evidence-v1",
  } }));
  expect(html).toContain("内置题精确核算");
  expect(html).toContain("只覆盖这道结构化题目");
  expect(html).not.toContain("不代表系统客观判分");
});
it("seeds the exact exercise and variation of a new matrix entry while draft reads are pending", () => {
  const html = renderToStaticMarkup(createElement(MatrixExerciseForm, { courseId: "new-course", sources: [], initialKey: "addition", initialVariant: 2, onRecorded() {}, onBack() {} }));
  expect(html).toContain('<option value="addition" selected="">');
  expect(html).toContain("本次题组：3");
  expect(html).toContain('<fieldset disabled=""');
});

it("reopens the switched matrix draft from the updated URL and the original draft from its summary link", async () => {
  const courseId = crypto.randomUUID(), sourceId = crypto.randomUUID();
  const sessionId = crypto.randomUUID(), observationId = crypto.randomUUID();
  const linked = { sourceId, exerciseKey: "addition", variant: 2 } as const;
  const next = { ...linked, variant: 3 };
  client.createSession.mockResolvedValue({ id: sessionId });
  client.createAttempt.mockImplementation(async ({ matrixExercise }: { matrixExercise: MatrixExerciseInput }): Promise<LearningAttempt> => ({
    id: crypto.randomUUID(), workspaceId: courseId, courseId, sessionId,
    skillLabel: "矩阵加法", requirementKey: null, sourceIds: [sourceId], sourceVersions: { [sourceId]: 1 },
    problemId: null, itemVersionId: null, observationId: null, submittedAt: null,
    startedAt: "2026-11-20T00:00:00Z", historyRevision: 0,
    matrixExercise: createMatrixExerciseSpec(matrixExercise.exerciseKey, matrixExercise.variant),
  }));
  client.getAttempt.mockImplementation(async (attemptId: string) => ({ attemptId, sessionId, deliveredAssistance: "none" }));
  client.listObservations.mockResolvedValue([]);
  const observation = { id: observationId, courseId, sessionId, attemptId: "", answer: "[[1]]" };
  client.submitAttempt.mockImplementation(async (attemptId: string) => ({ ...observation, attemptId }));
  client.getObservationHistory.mockImplementation(async () => ({
    rootObservationId: observationId, headObservationId: observationId,
    revisions: [await client.submitAttempt.mock.results[0]!.value],
  }));

  const host = document.createElement("div");
  const root = createRoot(host);
  const originalUrl = window.location.href;
  const entryUrl = `/opening/courses/${courseId}/study?mode=matrix&exercise=addition&variant=2&sourceId=${sourceId}#practice`;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const open = () => act(async () => root.render(await CourseStudyPage({
    params: Promise.resolve({ id: courseId }),
    searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(window.location.search))),
  })));
  const submit = () => act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const typeAnswer = (answer: string) => act(async () => {
    const input = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, answer);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const stored = (exercise: MatrixExerciseInput) => sessionStorage.getItem(`opening-practice:v2:${boundScope(courseId, exercise)}`);
  try {
    window.history.replaceState(null, "", entryUrl);
    await open();
    await submit();
    await typeAnswer("[[1]]");
    await submit();
    expect(host.textContent).toContain("原答案：[[1]]");
    const original = stored(linked);
    expect(original).toBeTruthy();

    const switchQuestion = [...host.querySelectorAll("button")].find(button => button.textContent === "换一道题");
    expect(switchQuestion).toBeDefined();
    await act(async () => switchQuestion!.click());
    expect(host.textContent).toContain("本次题组：4");
    await submit();
    await typeAnswer("[[2]]");
    expect(client.createAttempt).toHaveBeenLastCalledWith(expect.objectContaining({ matrixExercise: next }));

    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(entryUrl.replace("variant=2", "variant=3"));
    await act(async () => root.render(null));
    await open();
    expect(host.textContent).toContain("本次题组：4");
    expect(host.querySelector("textarea")?.value).toBe("[[2]]");
    expect(stored(next)).toBeTruthy();

    await act(async () => root.render(null));
    window.history.replaceState(null, "", entryUrl);
    await open();
    expect(host.textContent).toContain("本次题组：3");
    expect(host.querySelector("textarea")?.value).toBe("[[1]]");
    expect(stored(linked)).toBe(original);
  } finally {
    await act(async () => root.unmount());
    window.history.replaceState(null, "", originalUrl);
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
});

function studyEntry(courseId: string) {
  const host = document.createElement("div");
  let root: ReturnType<typeof createRoot> | undefined;
  const originalUrl = window.location.href;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

  async function unmount() {
    await act(async () => root?.unmount());
    root = undefined;
  }
  return {
    host,
    async open(cold = false) {
      await unmount();
      if (cold) vi.resetModules();
      const StudyPage = cold ? (await import("../../../app/(opening)/opening/courses/[id]/study/page")).default : CourseStudyPage;
      const page = await StudyPage({
        params: Promise.resolve({ id: courseId }),
        searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(window.location.search))),
      });
      root = createRoot(host);
      await act(async () => root!.render(page));
    },
    click: (text: string) => act(async () => {
      const button = [...host.querySelectorAll("button")].find(item => item.textContent === text);
      expect(button).toBeDefined();
      button!.click();
    }),
    answer: () => host.querySelector("fieldset textarea")?.value,
    async cleanUp() {
      await unmount();
      window.history.replaceState(null, "", originalUrl);
      vi.unstubAllGlobals();
      sessionStorage.clear();
    },
  };
}

const storageKey = (scope: string) => `opening-practice:v2:${scope}`;
function storedCollection(scope: string): PracticeDraftCollection | null {
  return JSON.parse(sessionStorage.getItem(storageKey(scope)) ?? "null");
}

it.each([
  { phase: "before reopening", editBeforeReopen: true },
  { phase: "after reopening", editBeforeReopen: false },
])("moves the bound draft before switching the URL and keeps edits made $phase", async ({ editBeforeReopen }) => {
  const courseId = crypto.randomUUID(), sourceId = crypto.randomUUID();
  const linked = { sourceId, exerciseKey: "addition", variant: 2 } as const;
  const target = { ...linked, variant: 3 };
  const scope = boundScope(courseId, linked), targetScope = boundScope(courseId, target);
  const fields = { sourceId, matrixKey: linked.exerciseKey, matrixVariant: linked.variant };
  const original = emptyPracticeDraft(scope, { ...fields, answer: "[[1]]" });
  const archived = emptyPracticeDraft(scope, { ...fields, matrixVariant: 3, answer: "[[2]]" });
  archived.start = {
    sessionId: null, clientKey: `matrix-start:${crypto.randomUUID()}`, createInput: null,
    sessionInput: { courseId, sourceIds: [sourceId], skillLabel: "矩阵加法" },
  };
  const existingTarget = emptyPracticeDraft(targetScope, { ...fields, matrixVariant: 3, answer: "[[99]]" });
  sessionStorage.setItem(storageKey(targetScope), JSON.stringify({
    version: 2, scope: targetScope, activeId: existingTarget.id, drafts: [existingTarget],
  }));
  initializePracticeDraft(original);
  // Older bound collections could have a different variant active under the original URL.
  switchPracticeDraft(scope, original.id, archived, sessionStorage);

  const view = studyEntry(courseId);
  const entryUrl = `/opening/courses/${courseId}/study?mode=matrix&exercise=addition&variant=2&sourceId=${sourceId}&conversation=keep#practice`;
  const currentUrl = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
  try {
    window.history.replaceState(null, "", entryUrl);
    await view.open();
    expect(view.host.textContent).toContain("本次题组：3");
    expect(storedCollection(scope)?.activeId).toBe(original.id);

    for (const failingScope of [targetScope, scope]) {
      const setItem = Storage.prototype.setItem;
      const save = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key === storageKey(failingScope)) throw new Error("quota exceeded");
        setItem.call(this, key, value);
      });
      try { await view.click("继续这次练习"); } finally { save.mockRestore(); }
      expect(currentUrl()).toBe(entryUrl);
      expect(view.host.textContent).toContain("本次题组：3");
      expect(storedCollection(scope)).toMatchObject({ activeId: original.id, drafts: [original, archived] });
      expect(storedCollection(targetScope)).toMatchObject({ activeId: existingTarget.id, drafts: [existingTarget] });
    }

    await view.click("继续这次练习");
    expect(view.host.textContent).toContain("本次题组：4");
    expect(view.answer()).toBe("[[2]]");
    expect(currentUrl()).toBe(entryUrl.replace("variant=2", "variant=3"));
    expect(storedCollection(scope)).toMatchObject({ activeId: original.id, drafts: [original] });
    expect(storedCollection(targetScope)).toMatchObject({
      activeId: archived.id, drafts: [existingTarget, { ...archived, scope: targetScope }],
    });

    if (!editBeforeReopen) {
      await view.open();
      expect(view.host.textContent).toContain("本次题组：4");
      expect(view.answer()).toBe("[[2]]");
      expect(storedCollection(targetScope)?.activeId).toBe(archived.id);
    }

    const sessionId = crypto.randomUUID(), attemptId = crypto.randomUUID();
    client.createSession.mockResolvedValue({ id: sessionId });
    client.createAttempt.mockResolvedValue({
      id: attemptId, courseId, sessionId, sourceIds: [sourceId],
      matrixExercise: createMatrixExerciseSpec(target.exerciseKey, target.variant),
    });
    client.getAttempt.mockResolvedValue({ attemptId, sessionId, deliveredAssistance: "none" });
    client.listObservations.mockResolvedValue([]);
    await view.click("继续此练习");
    await act(async () => {
      const input = view.host.querySelector<HTMLTextAreaElement>("fieldset textarea:not([readonly])");
      expect(input).not.toBeNull();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "[[3]]");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(view.answer()).toBe("[[3]]");
    expect(storedCollection(targetScope)?.drafts.find(draft => draft.id === archived.id)?.fields.answer).toBe("[[3]]");
    expect(storedCollection(scope)?.drafts).toEqual([original]);

    await view.open();
    expect(view.answer()).toBe("[[3]]");
    expect(storedCollection(targetScope)?.activeId).toBe(archived.id);
  } finally { await view.cleanUp(); }
});

it.each(["setItem", "removeItem"] as const)("switches to the durable bound variant when source cleanup and rollback %s fail", async rollback => {
  const courseId = crypto.randomUUID(), sourceId = crypto.randomUUID();
  const linked = { sourceId, exerciseKey: "addition", variant: 2 } as const;
  const scope = boundScope(courseId, linked), targetScope = boundScope(courseId, { ...linked, variant: 3 });
  const fields = { sourceId, matrixKey: linked.exerciseKey, matrixVariant: linked.variant };
  const start = {
    sessionId: null, clientKey: `matrix-start:${crypto.randomUUID()}`, createInput: null,
    sessionInput: { courseId, sourceIds: [sourceId], skillLabel: "矩阵加法" },
  };
  const original = { ...emptyPracticeDraft(scope, { ...fields, answer: "[[1]]" }), start };
  const archived = { ...emptyPracticeDraft(scope, { ...fields, matrixVariant: 3, answer: "[[2]]" }), start };
  const existing = { ...emptyPracticeDraft(targetScope, { ...fields, matrixVariant: 3, answer: "[[99]]" }), start };
  if (rollback === "setItem") writePracticeDraft(existing, sessionStorage);
  writePracticeDraft(archived, sessionStorage);
  switchPracticeDraft(scope, archived.id, original, sessionStorage);
  const previousTarget = sessionStorage.getItem(storageKey(targetScope));
  const view = studyEntry(courseId);
  const sourceUrl = `/opening/courses/${courseId}/study?mode=matrix&exercise=addition&variant=2&sourceId=${sourceId}&conversation=keep#practice`;
  const targetUrl = sourceUrl.replace("variant=2", "variant=3");
  const setItem = Storage.prototype.setItem;
  const save = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key === storageKey(scope) || (key === storageKey(targetScope) && value === previousTarget)) throw new Error("write denied");
    setItem.call(this, key, value);
  });
  const removeItem = Storage.prototype.removeItem;
  const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    if (rollback === "removeItem" && key === storageKey(targetScope)) throw new Error("rollback remove denied");
    removeItem.call(this, key);
  });
  try {
    window.history.replaceState(null, "", sourceUrl);
    await view.open();
    await view.click("继续这次练习");
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(targetUrl);
    expect(view.host.textContent).not.toContain("草稿未切换");
    expect(view.answer()).toBe("[[2]]");
    expect(readPracticeDraft(targetScope, null)?.id).toBe(archived.id);
    expect(readPracticeDraft(scope, null)?.id).toBe(original.id);

    for (const [url, openedScope, id, answer] of [
      [targetUrl, targetScope, archived.id, "[[2]]"],
      [sourceUrl, scope, original.id, "[[1]]"],
    ] as const) {
      window.history.replaceState(null, "", url);
      for (const cold of [false, true]) {
        await view.open(cold);
        const storage = cold ? await import("./practice-draft-storage") : { readPracticeDraft };
        expect(view.answer()).toBe(answer);
        expect(storage.readPracticeDraft(openedScope, null)?.id).toBe(id);
        if (openedScope === scope) expect(view.host.textContent).not.toContain("继续这次练习");
      }
    }
    expect(storedCollection(scope)?.drafts).toEqual([archived, original]);
    expect(storedCollection(targetScope)?.drafts).toEqual(rollback === "setItem"
      ? [existing, { ...archived, scope: targetScope }]
      : [{ ...archived, scope: targetScope }]);

    save.mockRestore();
    remove.mockRestore();
    // Pending cleanup can also finish in the same document after the destination was edited.
    if (rollback === "setItem") {
      patchPracticeDraft(targetScope, {}, { fields: { answer: "[[3]]" } }, sessionStorage, archived.id);
    }
    await view.open(rollback === "removeItem");
    expect(view.answer()).toBe("[[1]]");
    expect(storedCollection(scope)?.drafts).toEqual([original]);
    expect(storedCollection(targetScope)?.drafts.find(draft => draft.id === archived.id)?.fields.answer)
      .toBe(rollback === "setItem" ? "[[3]]" : "[[2]]");
  } finally {
    save.mockRestore();
    remove.mockRestore();
    await view.cleanUp();
  }
});

it.each([
  "source flush",
  "destination write",
  "source cleanup",
  "source cleanup and destination rollback",
] as const)("handles a dirty source in the study page when %s fails during restore", async failure => {
  const courseId = crypto.randomUUID(), sourceId = crypto.randomUUID();
  const exercise = { sourceId, exerciseKey: "addition", variant: 2 } as const;
  const scope = boundScope(courseId, exercise), targetScope = boundScope(courseId, { ...exercise, variant: 3 });
  const sourceKey = storageKey(scope), targetKey = storageKey(targetScope);
  const fields = { sourceId, matrixKey: exercise.exerciseKey, matrixVariant: 2 };
  const original = emptyPracticeDraft(scope, { ...fields, answer: "[[1]]" });
  const archived = emptyPracticeDraft(scope, { ...fields, matrixVariant: 3, answer: "[[2]]" });
  const existing = emptyPracticeDraft(targetScope, { ...fields, matrixVariant: 3, answer: "[[99]]" });
  for (const draft of [original, archived, existing]) {
    draft.start = { sessionId: null, clientKey: `matrix-start:${draft.id}`, createInput: null,
      sessionInput: { courseId, sourceIds: [sourceId], skillLabel: "矩阵加法" } };
  }
  writePracticeDraft(archived, sessionStorage);
  switchPracticeDraft(scope, archived.id, original, sessionStorage);
  writePracticeDraft(existing, sessionStorage);
  const previousTarget = sessionStorage.getItem(targetKey);

  const sessionId = crypto.randomUUID(), attemptId = crypto.randomUUID();
  client.createSession.mockResolvedValue({ id: sessionId });
  client.createAttempt.mockResolvedValue({
    id: attemptId, courseId, sessionId, sourceIds: [sourceId],
    matrixExercise: createMatrixExerciseSpec(exercise.exerciseKey, exercise.variant),
  });
  client.getAttempt.mockResolvedValue({ attemptId, sessionId, deliveredAssistance: "none" });
  client.listObservations.mockResolvedValue([]);

  const view = studyEntry(courseId);
  const sourceUrl = `/opening/courses/${courseId}/study?mode=matrix&exercise=addition&variant=2&sourceId=${sourceId}#practice`;
  const targetUrl = sourceUrl.replace("variant=2", "variant=3");
  const flushDenied = failure === "source flush";
  const committed = failure === "source cleanup and destination rollback";
  const setItem = Storage.prototype.setItem;
  const save = vi.spyOn(Storage.prototype, "setItem");
  try {
    window.history.replaceState(null, "", sourceUrl);
    await view.open();
    await view.click("继续此练习");
    expect(view.answer()).toBe("[[1]]");

    save.mockImplementationOnce(() => { throw new Error("edit save denied"); });
    await act(async () => {
      const input = view.host.querySelector<HTMLTextAreaElement>("fieldset textarea:not([readonly])")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "[[8]]");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(view.answer()).toBe("[[8]]");
    expect(view.host.textContent).toContain("答案暂时只在当前页面保留");
    expect(storedCollection(scope)?.drafts.find(draft => draft.id === original.id)?.fields.answer).toBe("[[1]]");

    save.mockClear();
    save.mockImplementation(function (this: Storage, key, value) {
      if ((key === sourceKey && (flushDenied || !value.includes(archived.id)))
        || (key === targetKey && (failure === "destination write" || (committed && value === previousTarget)))) {
        throw new Error("restore write denied");
      }
      setItem.call(this, key, value);
    });
    await view.click("继续这次练习");
    expect(`${location.pathname}${location.search}${location.hash}`).toBe(committed ? targetUrl : sourceUrl);
    expect(view.answer()).toBe(committed ? "[[2]]" : "[[8]]");
    const alerts = [...view.host.querySelectorAll('[role="alert"]')].map(element => element.textContent);
    if (committed) expect(alerts.join(" ")).not.toContain("草稿未切换");
    else expect(alerts.join(" ")).toContain("草稿未切换");
    expect(view.host.textContent?.includes("答案暂时只在当前页面保留")).toBe(flushDenied);
    if (!committed) expect(sessionStorage.getItem(targetKey)).toBe(previousTarget);
    if (flushDenied) expect(save.mock.calls.some(([key]) => key === targetKey)).toBe(false);

    for (const cold of [false, true]) {
      for (const [url, openedScope, id, answer] of [
        [sourceUrl, scope, original.id, cold && flushDenied ? "[[1]]" : "[[8]]"],
        [targetUrl, targetScope, committed ? archived.id : existing.id, committed ? "[[2]]" : "[[99]]"],
      ] as const) {
        window.history.replaceState(null, "", url);
        await view.open(cold);
        const storage = cold ? await import("./practice-draft-storage") : { readPracticeDraft };
        expect(view.answer()).toBe(answer);
        expect(storage.readPracticeDraft(openedScope, null)).toMatchObject({ id, fields: { answer } });
        if (openedScope === scope) {
          const shelf = view.host.querySelector("details");
          if (committed) expect(shelf?.textContent ?? "").not.toContain("继续这次练习");
          else expect(shelf?.textContent).toContain("继续这次练习");
        }
      }
    }

    save.mockRestore();
    window.history.replaceState(null, "", sourceUrl);
    if (flushDenied) {
      await view.open();
      await view.click("继续这次练习");
      expect(view.answer()).toBe("[[2]]");
      window.history.replaceState(null, "", sourceUrl);
    }
    if (flushDenied || committed) {
      await view.open(true);
      expect(view.answer()).toBe("[[8]]");
      expect(storedCollection(scope)?.drafts.map(draft => draft.id)).toEqual([original.id]);
      expect(storedCollection(targetScope)?.activeId).toBe(archived.id);
    }
  } finally {
    save.mockRestore();
    await view.cleanUp();
  }
});

it("restores a variant from the course matrix lesson URL and reopens the same draft", async () => {
  const courseId = crypto.randomUUID(), sourceId = crypto.randomUUID();
  const scope = practiceScope(courseId, "matrix");
  const original = emptyPracticeDraft(scope, { sourceId, matrixVariant: 0, answer: "[[1]]" });
  const archived = emptyPracticeDraft(scope, { sourceId, matrixVariant: 3, answer: "[[2]]" });
  archived.start = {
    sessionId: null, clientKey: `matrix-start:${crypto.randomUUID()}`, createInput: null,
    sessionInput: { courseId, sourceIds: [sourceId], skillLabel: "矩阵乘法" },
  };
  initializePracticeDraft(archived);
  switchPracticeDraft(scope, archived.id, original, sessionStorage);
  const view = studyEntry(courseId);
  try {
    window.history.replaceState(null, "", `/opening/courses/${courseId}/study?mode=matrix&exercise=multiplication`);
    await view.open();
    expect(view.host.textContent).toContain("本次题组：1");
    expect(new URLSearchParams(window.location.search).get("variant")).toBeNull();

    await view.click("继续这次练习");
    expect(new URLSearchParams(window.location.search).get("variant")).toBe("3");
    expect(view.host.textContent).toContain("本次题组：4");
    expect(view.answer()).toBe("[[2]]");

    await view.open();
    expect(view.host.textContent).toContain("本次题组：4");
    expect(view.answer()).toBe("[[2]]");
    expect(storedCollection(scope)).toMatchObject({ activeId: archived.id, drafts: [archived, original] });
  } finally { await view.cleanUp(); }
});

it("parses space/newline matrices, preserves legacy JSON, and rejects invalid shapes or tokens", () => {
  expect(parseMatrixInput("multiplication", "3 14\r\n16  17")).toMatchObject({ ok: true, canonical: "[[3,14],[16,17]]", rows: 2, cols: 2 });
  expect(parseMatrixInput("scalar", "1/2 −1\n3/2 0")).toMatchObject({ ok: true, canonical: '[["1/2",-1],["3/2",0]]' });
  expect(parseMatrixInput("multiplication", "3 14 16 17")).toMatchObject({ ok: true, canonical: "[[3,14,16,17]]", rows: 1, cols: 4 });
  const legacy = ' [ ["2/4", "1/-1"], ["-3/-2", 0] ] ';
  expect(parseMatrixInput("scalar", legacy)).toMatchObject({ ok: true, kind: "json", canonical: legacy });
  expect(parseMatrixInput("dimensions", "2×3")).toMatchObject({ ok: true, canonical: "[2,3]" });
  expect(parseMatrixInput("dimensions", "[2, 3]")).toMatchObject({ ok: true, kind: "json", canonical: "[2, 3]" });
  expect(parseMatrixInput("multiplication", "3 14; 16 17")).toMatchObject({ canonical: "[[3,14],[16,17]]" });
  for (const bad of ["3 14\n16", "1/0 2\n3 4", "1 / 2\n3 4", "[[1,2],[3]]", '[["1/0"]]', "[[1/2]]", "3,,14\n16,17", "[[true]]", "[[1000001]]", "[[1.00000000000000000001]]", "[[1,2,3,4,5]]", '[["0.5"]]', "{}"]) {
    expect(parseMatrixInput("multiplication", bad).ok).toBe(false);
  }
  expect(parseMatrixInput("dimensions", "0 3").ok).toBe(false);
  expect(parseMatrixInput("dimensions", "2\n3").ok).toBe(false);
  expect(expectedMatrixShape(createMatrixExerciseSpec("dimensions"))).toBeNull();
  expect(expectedMatrixShape(createMatrixExerciseSpec("nearest"))).toBeNull();
  expect(expectedMatrixShape(createMatrixExerciseSpec("multiplication", 2))).toEqual({ rows: 2, cols: 2 });
  const dimHtml = renderToStaticMarkup(createElement(MatrixStemView, { spec: createMatrixExerciseSpec("dimensions") }));
  expect(dimHtml).not.toMatch(/2\s*行\s*3\s*列|2×3/);
});

it("renders multiplication variant 2 as math matrices, blocks jagged input, preserves unknown/revealed assistance, and keeps nearest working", async () => {
  const courseId = crypto.randomUUID(), sourceId = crypto.randomUUID();
  const sessionId = crypto.randomUUID(), attemptId = crypto.randomUUID(), observationId = crypto.randomUUID();
  const setAnswer = (host: HTMLElement, value: string) => act(async () => {
    const input = host.querySelector<HTMLTextAreaElement>("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = (host: HTMLElement) => act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  client.createSession.mockResolvedValue({ id: sessionId });
  client.createAttempt.mockImplementation(async ({ matrixExercise }: { matrixExercise: MatrixExerciseInput }): Promise<LearningAttempt> => ({
    id: attemptId, workspaceId: courseId, courseId, sessionId, skillLabel: "矩阵乘法", requirementKey: null,
    sourceIds: [matrixExercise.sourceId], sourceVersions: { [matrixExercise.sourceId]: 1 }, problemId: null, itemVersionId: null,
    observationId: null, submittedAt: null, startedAt: "2026-11-20T00:00:00Z", historyRevision: 0,
    matrixExercise: createMatrixExerciseSpec(matrixExercise.exerciseKey, matrixExercise.variant),
  }));
  client.getAttempt.mockResolvedValue({ attemptId, sessionId, deliveredAssistance: "none" });
  client.listObservations.mockResolvedValue([]);
  client.submitAttempt.mockClear();
  client.submitAttempt.mockImplementation(async (_id: string, input: { answer: string; assistance: string }) => ({
    id: observationId, courseId, sessionId, attemptId, answer: input.answer, assistance: input.assistance,
    serverEvaluation: { decision: "correct", outcome: "correct", reasonCodes: ["matrix_entries_compared"] },
  }));
  client.getObservationHistory.mockImplementation(async () => ({
    rootObservationId: observationId, headObservationId: observationId,
    revisions: [await client.submitAttempt.mock.results.at(-1)!.value],
  }));

  const view = studyEntry(courseId);
  try {
    window.history.replaceState(null, "", `/opening/courses/${courseId}/study?mode=matrix&exercise=multiplication&variant=2&sourceId=${sourceId}#practice`);
    await view.open();
    await submit(view.host);
    expect(view.host.querySelectorAll("table")).toHaveLength(2);
    expect(view.host.textContent).toContain("−3");
    expect(view.host.textContent).toContain("不会自动算作独立完成");
    expect(view.host.querySelector("select")?.value).toBe("unknown");

    await setAnswer(view.host, "3 14\n16");
    await submit(view.host);
    expect(client.submitAttempt).not.toHaveBeenCalled();
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("不一致");

    await setAnswer(view.host, "3 14\n16 17");
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
    client.submitAttempt.mockRejectedValueOnce(new Error("offline"));
    await submit(view.host);
    expect(view.host.querySelector("textarea")?.value).toBe("3 14\n16 17");
    expect(view.host.querySelector("textarea")?.disabled).toBe(true);
    const frozen = client.submitAttempt.mock.calls[0];
    await view.open();
    await view.click("继续此练习");
    await submit(view.host);
    expect(client.submitAttempt).toHaveBeenCalledTimes(2);
    expect(client.submitAttempt.mock.calls[1]).toEqual(frozen);
    expect(client.submitAttempt).toHaveBeenCalledWith(attemptId, expect.objectContaining({ answer: "[[3,14],[16,17]]", assistance: "unknown" }));
    expect(view.host.textContent).toContain("原答案：[[3,14],[16,17]]");
    expect(view.host.querySelector("table")).not.toBeNull();

    const revealedSourceId = crypto.randomUUID(), startKey = `matrix-start:${crypto.randomUUID()}`;
    const revealedScope = boundScope(courseId, { sourceId: revealedSourceId, exerciseKey: "multiplication", variant: 2 });
    const revealedDraft = emptyPracticeDraft(revealedScope, {
      sourceId: revealedSourceId, matrixKey: "multiplication", matrixVariant: 2, answer: "3 14\n16 17",
      assistance: "independent", deliveredAssistance: "revealed",
    });
    revealedDraft.start = {
      sessionId, clientKey: startKey, sessionInput: { courseId, sourceIds: [revealedSourceId], skillLabel: "矩阵乘法" },
      createInput: { sessionId, clientKey: startKey, matrixExercise: { sourceId: revealedSourceId, exerciseKey: "multiplication", variant: 2 } },
    };
    revealedDraft.attemptId = attemptId;
    window.history.replaceState(null, "", `/opening/courses/${courseId}/study?mode=matrix&exercise=multiplication&variant=2&sourceId=${revealedSourceId}#practice`);
    writePracticeDraft(revealedDraft, sessionStorage);
    await view.open();
    await view.click("继续此练习");
    const select = view.host.querySelector<HTMLSelectElement>("select")!;
    expect(select.value).toBe("revealed");
    expect(view.host.textContent).toContain("看过答案或解析，这次只记为练习");
    expect([...select.options].filter(option => option.value !== "revealed").every(option => option.disabled)).toBe(true);
    client.submitAttempt.mockClear();
    await submit(view.host);
    expect(client.submitAttempt).toHaveBeenCalledWith(attemptId, expect.objectContaining({ answer: "[[3,14],[16,17]]", assistance: "revealed" }));

    window.history.replaceState(null, "", `/opening/courses/${courseId}/study?mode=matrix&exercise=nearest&variant=0&sourceId=${sourceId}#practice`);
    await view.open();
    await submit(view.host);
    expect(view.host.querySelector("table")).toBeNull();
    expect(view.host.textContent).toContain("正交投影向量");
  } finally { await view.cleanUp(); }
});
