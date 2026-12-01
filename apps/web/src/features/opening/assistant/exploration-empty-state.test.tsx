// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExplorationEmptyState } from "./exploration-empty-state";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  root.unmount();
  host.remove();
});

it("renders the four Free Exploration starter cards", () => {
  act(() => root.render(<ExplorationEmptyState />));
  expect(host.textContent).toContain("想弄懂什么？");
  expect(host.textContent).toContain("拆解概念与自由追问");
  expect(host.textContent).toContain("传资料 / 拍题 / 录音直问");
  expect(host.textContent).toContain("粘贴外部 AI 讲解 · 安排复述");
  expect(host.textContent).toContain("派发多步组合任务");
  expect(host.querySelectorAll("button")).toHaveLength(4);
});

it("prefills without submitting and routes the other cards to their host actions", () => {
  const onPrompt = vi.fn();
  const onOpenReference = vi.fn();
  const onOpenImport = vi.fn();
  const onSwitchToSuper = vi.fn();
  act(() => root.render(<ExplorationEmptyState onPrompt={onPrompt} onOpenReference={onOpenReference} onOpenImport={onOpenImport} onSwitchToSuper={onSwitchToSuper} />));
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
  act(() => buttons[0]!.click());
  act(() => buttons[1]!.click());
  act(() => buttons[2]!.click());
  act(() => buttons[3]!.click());
  expect(onPrompt).toHaveBeenCalledWith(expect.stringContaining("拆解这个概念"));
  expect(onOpenReference).toHaveBeenCalledOnce();
  expect(onOpenImport).toHaveBeenCalledOnce();
  expect(onSwitchToSuper).toHaveBeenCalledOnce();
});
