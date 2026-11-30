import { isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CurrentStudyContext } from "../assistant/current-study-context";
// Save lifecycle and transport are exercised with the real component in selection-ask-save.test.tsx.
vi.mock("./selection-note-save", () => ({ SelectionNoteSave: () => null }));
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
function dom(text = "选中的真实题干", excluded = false, crossRegion = false) {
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
  return { root: { contains: (value: unknown) => [start, end, region].includes(value as Element) } as HTMLElement,
    start, classes, removeAllRanges,
    selection: { anchorNode: start, focusNode: end, isCollapsed: false, toString: () => text, removeAllRanges } };
}
const listeners = new Map<string, Set<(event?: unknown) => void>>();
const onAsk = vi.fn();
const onAskSelection = vi.fn<(payload: SelectionAskPayload) => void>();
beforeEach(() => {
  hooks.values = []; hooks.effects = []; listeners.clear();
  onAsk.mockReset(); onAskSelection.mockReset();
  vi.stubGlobal("document", {
    addEventListener: (event: string, callback: (ev?: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(callback);
    },
    removeEventListener: (event: string, callback: (ev?: unknown) => void) => {
      listeners.get(event)?.delete(callback);
    },
  });
});
afterEach(() => { for (const value of hooks.values) (value as { cleanup?: () => void } | null)?.cleanup?.(); vi.unstubAllGlobals(); });
function emit(event: string, payload?: unknown) {
  for (const callback of [...(listeners.get(event) ?? [])]) callback(payload);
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
) {
  const tree = render(value, callbacks), scope = dom(text);
  (tree.props.ref as { current: HTMLElement }).current = scope.root;
  vi.stubGlobal("window", { getSelection: () => scope.selection }); emit("selectionchange");
  return { tree: render(value, callbacks), scope };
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
  emit("keydown", { key: "Escape", isComposing: false, defaultPrevented: false, preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(scope.classes.has("[anchor-name:--lesson-selection]")).toBe(false);
  expect(scope.removeAllRanges).toHaveBeenCalledOnce();
  expect(find(render(), "div", props => props["data-selection-ask-controls"] === "true")).toBeUndefined();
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
