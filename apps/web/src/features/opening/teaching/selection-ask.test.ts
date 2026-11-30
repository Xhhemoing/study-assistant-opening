import { isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CurrentStudyContext } from "../assistant/current-study-context";
// Save lifecycle and transport are exercised with the real component in selection-ask-save.test.tsx.
vi.mock("./selection-note-save", () => ({ SelectionNoteSave: () => null }));
const cardsMock = vi.hoisted(() => ({ createCard: vi.fn() }));
vi.mock("../cards/cards-client", () => ({
  createOpeningCardsClient: () => ({ createCard: (...args: unknown[]) => cardsMock.createCard(...args) }),
}));
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void> }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useContext: () => null,
  useState: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = initial;
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = next; }]; },
  useRef: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = { current: initial }; return hooks.values[i]; },
  useEffect: (effect: () => unknown, deps: unknown[]) => { const i = hooks.cursor++, previous = hooks.values[i] as { deps: unknown[]; cleanup?: () => void } | undefined;
    if (!previous || deps.some((dep, n) => !Object.is(dep, previous.deps[n]))) hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[i] = { deps, cleanup: effect() }; }); },
}));
import { selectedLessonExcerpt, SelectionAsk, type SelectionAskPayload } from "./selection-ask";
import { explanationActionPrompt } from "./explanation-actions";
const id = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const binding: CurrentStudyContext = { isQuestion: true, learningAttempt: { id } as NonNullable<CurrentStudyContext["learningAttempt"]>,
  context: { courseId: id, activityId: id, blockId: id, contentVersion: 2, attemptId: id, itemVersionId: id, purpose: "learning_help", label: "当前题" } };
function dom(text = "选中的真实题干", excluded = false, crossRegion = false, hiddenAncestor: false | "hidden" | "inert" = false) {
  const classes = new Set<string>();
  const classList = {
    add: (name: string) => classes.add(name),
    remove: (name: string) => classes.delete(name),
    contains: (name: string) => classes.has(name),
  };
  const region = {} as Element;
  const start = { nodeType: 1, classList, closest: (selector: string) => selector.startsWith("input") ? excluded ? {} : null : region } as unknown as Element;
  const end = { nodeType: 1, closest: (selector: string) => selector.startsWith("input") ? null : crossRegion ? {} : region } as unknown as Element;
  const removeAllRanges = vi.fn();
  return {
    root: {
      contains: (value: unknown) => [start, end, region].includes(value as Element),
      closest: (selector: string) => (hiddenAncestor && selector.includes(`[${hiddenAncestor}]`) ? {} : null),
    } as unknown as HTMLElement,
    start, classes, removeAllRanges,
    selection: { anchorNode: start, focusNode: end, isCollapsed: false, toString: () => text, removeAllRanges },
  };
}
type ListenerEntry = { callback: (event?: unknown) => void; capture: boolean };
const listeners = new Map<string, ListenerEntry[]>();
let openModals: Array<{ selector: "dialog" | "radix" | "companion"; hidden?: boolean }> = [];
const onAsk = vi.fn();
const onAskSelection = vi.fn<(payload: SelectionAskPayload) => void>();
beforeEach(() => {
  hooks.values = []; hooks.effects = []; listeners.clear(); openModals = [];
  onAsk.mockReset(); onAskSelection.mockReset(); cardsMock.createCard.mockReset();
  vi.stubGlobal("document", {
    addEventListener: (event: string, callback: (ev?: unknown) => void, options?: boolean | AddEventListenerOptions) => {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const list = listeners.get(event) ?? [];
      if (!list.some(entry => entry.callback === callback && entry.capture === capture)) {
        list.push({ callback, capture });
        listeners.set(event, list);
      }
    },
    removeEventListener: (event: string, callback: (ev?: unknown) => void, options?: boolean | AddEventListenerOptions) => {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const list = listeners.get(event);
      if (!list) return;
      const index = list.findIndex(entry => entry.callback === callback && entry.capture === capture);
      if (index >= 0) list.splice(index, 1);
    },
    querySelectorAll: (selector: string) =>
      openModals
        .filter(item =>
          (item.selector === "dialog" && selector.includes("dialog[open]"))
          || (item.selector === "radix" && selector.includes('[role="dialog"][data-state="open"]'))
          || (item.selector === "companion" && selector.includes("dialog[open]") && !selector.includes(":not([data-study-companion])")))
        .map(item => ({ closest: (ancestor: string) => (item.hidden && ancestor.includes("[hidden]") ? {} : null) })),
  });
});
afterEach(() => { vi.useRealTimers(); for (const value of hooks.values) (value as { cleanup?: () => void } | null)?.cleanup?.(); vi.unstubAllGlobals(); });
function emit(event: string, payload?: unknown) {
  const entries = [...(listeners.get(event) ?? [])];
  const capture = entries.filter(entry => entry.capture);
  const bubble = entries.filter(entry => !entry.capture);
  let stopped = false;
  const dispatched = payload && typeof payload === "object"
    ? (() => {
        const ev = payload as { defaultPrevented?: boolean; preventDefault?: () => void; stopPropagation?: () => void };
        const origPrevent = ev.preventDefault;
        const origStop = ev.stopPropagation;
        return Object.assign(ev, {
          preventDefault: () => { ev.defaultPrevented = true; origPrevent?.(); },
          stopPropagation: () => { stopped = true; origStop?.(); },
        });
      })()
    : payload;
  for (const entry of capture) entry.callback(dispatched);
  if (stopped) return;
  for (const entry of bubble) entry.callback(dispatched);
}
function render(
  value: CurrentStudyContext = binding,
  callbacks: { onAsk?: ((text: string) => void) | undefined; onAskSelection?: ((payload: SelectionAskPayload) => void) | undefined } = { onAsk },
) {
  hooks.cursor = 0;
  const tree = SelectionAsk({ binding: value, children: "题干", ...callbacks });
  hooks.effects.splice(0).forEach(effect => effect());
  return tree;
}
function find(node: ReactNode, type: string, predicate?: (props: Record<string, unknown>) => boolean): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map(value => find(value, type, predicate)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (typeof node.type === "function") return find((node.type as (props: unknown) => ReactNode)(node.props), type, predicate);
  if (node.type === type && (!predicate || predicate(node.props))) return node.props;
  return find(node.props.children as ReactNode, type, predicate);
}
function select(
  text?: string,
  value = binding,
  callbacks: { onAsk?: ((text: string) => void) | undefined; onAskSelection?: ((payload: SelectionAskPayload) => void) | undefined } = { onAsk },
  hiddenAncestor: false | "hidden" | "inert" = false,
) {
  const tree = render(value, callbacks), scope = dom(text, false, false, hiddenAncestor);
  (tree.props.ref as { current: HTMLElement }).current = scope.root;
  vi.stubGlobal("window", { getSelection: () => scope.selection }); emit("selectionchange");
  return { tree: render(value, callbacks), scope };
}
function openCardForm(
  draft = "未保存的正面问题",
  hiddenAncestor: false | "hidden" | "inert" = false,
) {
  const { tree, scope } = select("需要制卡的内容", binding, { onAsk }, hiddenAncestor);
  const makeCard = find(tree, "button", props => Array.isArray(props.children) && props.children.includes("制成卡片"))!;
  (makeCard.onClick as () => void)();
  let cardTree = render();
  const input = find(cardTree, "input")!;
  (input.onChange as (ev: { target: { value: string } }) => void)({ target: { value: draft } });
  cardTree = render();
  return { tree: cardTree, scope };
}
it("accepts only one visible instructional region, excluding answer fields and cross-region selections", () => {
  const valid = dom(); expect(selectedLessonExcerpt(valid.root, valid.selection)).toBe("选中的真实题干");
  for (const invalid of [dom("答案", true), dom("跨区域", false, true)]) expect(selectedLessonExcerpt(invalid.root, invalid.selection)).toBe("");
  expect(selectedLessonExcerpt(valid.root, { ...valid.selection, isCollapsed: true })).toBe("");
  expect(selectedLessonExcerpt({ contains: () => false } as unknown as HTMLElement, valid.selection)).toBe("");
});
it("opens the existing companion with the selected text without navigating away or changing attempt binding", () => {
  const { tree } = select(), button = find(tree, "button")!;
  expect(find(tree, "a")).toBeUndefined();
  (button.onClick as () => void)(); expect(onAsk).toHaveBeenCalledWith(explanationActionPrompt("confused", "选中的真实题干"));
  expect(binding.context.attemptId).toBe(id);
  const preventDefault = vi.fn(); (button.onPointerDown as (event: { preventDefault: () => void }) => void)({ preventDefault }); expect(preventDefault).toHaveBeenCalledOnce();
});
it("applies progressive CSS Anchor positioning classes with sticky/fixed fallbacks and tags the anchor node", () => {
  const { tree, scope } = select();
  const controls = find(tree, "div", props => props["data-selection-ask-controls"] === "true");
  expect(controls).toBeDefined();
  const className = String(controls!.className);
  expect(className).toContain("sticky");
  expect(className).toContain("[@media(pointer:fine)]:fixed");
  expect(className).toContain("supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:[position-anchor:--lesson-selection]");
  expect(className).toContain("supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:[position-area:block-end]");
  expect(className).toContain("supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:[position-try-fallbacks:flip-block,flip-inline]");
  expect(scope.classes.has("[anchor-name:--lesson-selection]")).toBe(true);
});
it("dismisses the selection bubble and anchor class on Escape while respecting IME composition", () => {
  const { scope } = select();
  const composingPrevent = vi.fn();
  emit("keydown", { key: "Escape", isComposing: true, defaultPrevented: false, preventDefault: composingPrevent });
  expect(composingPrevent).not.toHaveBeenCalled();
  expect(find(render(), "div", props => props["data-selection-ask-controls"] === "true")).toBeDefined();

  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault, stopPropagation });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(stopPropagation).toHaveBeenCalledOnce();
  expect(scope.classes.has("[anchor-name:--lesson-selection]")).toBe(false);
  expect(scope.removeAllRanges).toHaveBeenCalledOnce();
  expect(find(render(), "div", props => props["data-selection-ask-controls"] === "true")).toBeUndefined();
});
it("handles Escape in capture phase before earlier-registered document bubble listeners and allows desktop companion dialog", () => {
  const outerPanelEscape = vi.fn();
  document.addEventListener("keydown", outerPanelEscape);
  openModals = [{ selector: "companion" }];

  openCardForm("草稿问题");
  const firstPrevent = vi.fn();
  const firstStop = vi.fn();
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault: firstPrevent, stopPropagation: firstStop });
  expect(firstPrevent).toHaveBeenCalledOnce();
  expect(firstStop).toHaveBeenCalledOnce();
  expect(outerPanelEscape).not.toHaveBeenCalled();
  expect(find(render(), "form", props => props["data-selection-card-form"] === "true")).toBeUndefined();

  // Next Escape dismisses the underlying selection bubble while still shielding the outer bubble listener.
  const secondPrevent = vi.fn();
  const secondStop = vi.fn();
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault: secondPrevent, stopPropagation: secondStop });
  expect(secondPrevent).toHaveBeenCalledOnce();
  expect(secondStop).toHaveBeenCalledOnce();
  expect(outerPanelEscape).not.toHaveBeenCalled();
  expect(find(render(), "div", props => props["data-selection-ask-controls"] === "true")).toBeUndefined();

  // After SelectionAsk closes and cleans up its capture listener, Escape reaches the outer bubble listener.
  expect((listeners.get("keydown") ?? []).some(entry => entry.capture)).toBe(false);
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault: vi.fn() });
  expect(outerPanelEscape).toHaveBeenCalledOnce();
});
it("leaves Escape to real open modals without clearing an unsaved card draft or selection", () => {
  openCardForm("不能丢的卡片草稿");

  for (const modal of [{ selector: "dialog" as const }, { selector: "radix" as const }]) {
    openModals = [modal];
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault, stopPropagation });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    const form = find(render(), "form", props => props["data-selection-card-form"] === "true");
    expect(form).toBeDefined();
    expect(find(render(), "input")?.value).toBe("不能丢的卡片草稿");
  }

  // A hidden modal does not block SelectionAsk from closing on Escape.
  openModals = [{ selector: "dialog", hidden: true }];
  const preventDefault = vi.fn();
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(find(render(), "form", props => props["data-selection-card-form"] === "true")).toBeUndefined();
  expect(find(render(), "div", props => props["data-selection-ask-controls"] === "true")).toBeDefined();

  // An open Radix modal also shields the selection bubble from being dismissed.
  openModals = [{ selector: "radix" }];
  const bubblePrevent = vi.fn();
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault: bubblePrevent });
  expect(bubblePrevent).not.toHaveBeenCalled();
  expect(find(render(), "div", props => props["data-selection-ask-controls"] === "true")).toBeDefined();
});
it("ignores Escape when SelectionAsk sits inside a hidden or inert ancestor", () => {
  for (const ancestor of ["hidden", "inert"] as const) {
    hooks.values = []; hooks.effects = []; listeners.clear(); openModals = [];
    const outerEscape = vi.fn();
    document.addEventListener("keydown", outerEscape);
    openCardForm(`草稿-${ancestor}`, ancestor);

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault, stopPropagation });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    expect(outerEscape).toHaveBeenCalledOnce();
    expect(find(render(), "form", props => props["data-selection-card-form"] === "true")).toBeDefined();
    expect(find(render(), "input")?.value).toBe(`草稿-${ancestor}`);
  }
});
it("supports the structured onAskSelection hook standalone without rendering a fallback link", () => {
  const standalone = select("结构化选区", binding, { onAsk: undefined, onAskSelection });
  expect(find(standalone.tree, "a")).toBeUndefined();
  const standaloneBtn = find(standalone.tree, "button")!;
  (standaloneBtn.onClick as () => void)();
  expect(onAskSelection).toHaveBeenCalledWith({
    action: "confused",
    excerpt: "结构化选区",
    prompt: explanationActionPrompt("confused", "结构化选区"),
    context: binding.context,
    isQuestion: true,
  });
  expect(onAsk).not.toHaveBeenCalled();
});
it("preserves backward-compatible onAsk alongside the structured onAskSelection hook", () => {
  const both = select("双回调选区", binding, { onAsk, onAskSelection });
  const bothBtn = find(both.tree, "button")!;
  (bothBtn.onClick as () => void)();
  expect(onAskSelection).toHaveBeenCalledWith({
    action: "confused",
    excerpt: "双回调选区",
    prompt: explanationActionPrompt("confused", "双回调选区"),
    context: binding.context,
    isQuestion: true,
  });
  expect(onAsk).toHaveBeenCalledWith(explanationActionPrompt("confused", "双回调选区"));
});
it("does not carry a selected fragment into a changed question before a new selection", () => {
  select(); const next = { ...binding, context: { ...binding.context, attemptId: other } };
  expect(find(render(next), "button")).toBeUndefined();
});
it("retains the original-answer guard and refuses an oversized selection", () => {
  const blocked = { ...binding, learningAttempt: null };
  expect(find(select(undefined, blocked).tree, "a")).toBeUndefined(); expect(find(render(blocked), "button")?.disabled).toBe(true);
  expect(find(select("x".repeat(4001)).tree, "a")).toBeUndefined(); expect(find(render(), "button")?.disabled).toBe(true);
});
it("blocks Escape from closing the card form while saving is in flight and keeps cancel disabled", async () => {
  let resolveSave!: () => void;
  cardsMock.createCard.mockImplementationOnce(() => new Promise<void>(resolve => { resolveSave = resolve; }));
  const outerEscape = vi.fn();
  document.addEventListener("keydown", outerEscape);

  const { tree } = openCardForm("卡片 A 问题");
  const form = find(tree, "form", props => props["data-selection-card-form"] === "true")!;
  (form.onSubmit as (ev: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });

  const savingTree = render();
  expect(find(savingTree, "button", props => props.children === "取消")?.disabled).toBe(true);
  expect(find(savingTree, "button", props => props.type === "submit")?.children).toBe("保存中…");

  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault, stopPropagation });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(stopPropagation).toHaveBeenCalledOnce();
  expect(outerEscape).not.toHaveBeenCalled();

  const stillSaving = render();
  expect(find(stillSaving, "form", props => props["data-selection-card-form"] === "true")).toBeDefined();
  expect(find(stillSaving, "input")?.value).toBe("卡片 A 问题");
  expect(find(stillSaving, "button", props => props.type === "submit")?.children).toBe("保存中…");

  resolveSave();
  await Promise.resolve();
  expect(find(render(), "button", props => props.type === "submit")?.children).toBe("已加入卡片");
});
it("does not let stale async save callbacks or close timers overwrite or close a newer card draft", async () => {
  vi.useFakeTimers();
  let resolveA!: () => void;
  let rejectB!: (reason: unknown) => void;
  cardsMock.createCard
    .mockImplementationOnce(() => new Promise<void>(resolve => { resolveA = resolve; }))
    .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectB = reject; }))
    .mockResolvedValueOnce(undefined);

  // 1) Stale resolve from an earlier saving session must not overwrite draft B or schedule closing draft B.
  const first = openCardForm("卡片 A 草稿");
  (find(first.tree, "form")!.onSubmit as (ev: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
  const savingA = render();
  (find(savingA, "button", props => props.children === "取消")!.onClick as () => void)();
  render();

  const { tree: secondTree } = select("第二段选区");
  (find(secondTree, "button", props => Array.isArray(props.children) && props.children.includes("制成卡片"))!.onClick as () => void)();
  let draftBTree = render();
  (find(draftBTree, "input")!.onChange as (ev: { target: { value: string } }) => void)({ target: { value: "卡片 B 新草稿" } });
  draftBTree = render();

  resolveA();
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(2000);

  const afterStaleResolve = render();
  expect(find(afterStaleResolve, "form", props => props["data-selection-card-form"] === "true")).toBeDefined();
  expect(find(afterStaleResolve, "input")?.value).toBe("卡片 B 新草稿");
  expect(find(afterStaleResolve, "button", props => props.type === "submit")?.children).toBe("加入卡片");

  // 2) Stale rejection must not inject an alert onto draft C.
  (find(afterStaleResolve, "form")!.onSubmit as (ev: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
  const savingB = render();
  (find(savingB, "button", props => props.children === "取消")!.onClick as () => void)();
  render();
  const { tree: thirdTree } = select("第三段选区");
  (find(thirdTree, "button", props => Array.isArray(props.children) && props.children.includes("制成卡片"))!.onClick as () => void)();
  let draftCTree = render();
  (find(draftCTree, "input")!.onChange as (ev: { target: { value: string } }) => void)({ target: { value: "卡片 C 草稿" } });
  draftCTree = render();

  rejectB(new Error("network timeout"));
  await Promise.resolve();
  const afterStaleReject = render();
  expect(find(afterStaleReject, "p", props => props.role === "alert")).toBeUndefined();
  expect(find(afterStaleReject, "input")?.value).toBe("卡片 C 草稿");

  // 3) Closing a saved form via Escape before 1400ms clears its close timer so draft D stays open.
  (find(afterStaleReject, "form")!.onSubmit as (ev: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
  await Promise.resolve();
  expect(find(render(), "button", props => props.type === "submit")?.children).toBe("已加入卡片");
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  expect(find(render(), "form", props => props["data-selection-card-form"] === "true")).toBeUndefined();

  const { tree: fourthTree } = select("第四段选区");
  (find(fourthTree, "button", props => Array.isArray(props.children) && props.children.includes("制成卡片"))!.onClick as () => void)();
  let draftDTree = render();
  (find(draftDTree, "input")!.onChange as (ev: { target: { value: string } }) => void)({ target: { value: "卡片 D 保持打开" } });
  draftDTree = render();

  await vi.advanceTimersByTimeAsync(2000);
  const afterClearedTimer = render();
  expect(find(afterClearedTimer, "form", props => props["data-selection-card-form"] === "true")).toBeDefined();
  expect(find(afterClearedTimer, "input")?.value).toBe("卡片 D 保持打开");
});
