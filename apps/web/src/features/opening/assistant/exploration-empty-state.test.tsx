// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
import { ExplorationEmptyState } from "./exploration-empty-state";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetOpeningLocale();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  act(() => resetOpeningLocale());
});

it("renders the four Free Exploration starter cards in verification-first order", () => {
  act(() => root.render(<ExplorationEmptyState />));
  expect(host.querySelector("h2")?.textContent).toBe("想弄懂什么？");
  expect(host.textContent).toContain("随时提问、带入资料，或检验你是否真的学会了。");
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
  expect(buttons).toHaveLength(4);
  expect(buttons[0]!.textContent).toContain("贴入外部 AI 讲解 · 闭卷复述验真懂");
  expect(buttons[1]!.textContent).toContain("带入资料 / 拍题 / 录音");
  expect(buttons[2]!.textContent).toContain("拆解概念与无提示变式");
  expect(buttons[3]!.textContent).toContain("派发多步组合任务");
});

it("prefills without submitting and routes the other cards to their host actions", () => {
  const onPrompt = vi.fn();
  const onOpenReference = vi.fn();
  const onOpenImport = vi.fn();
  const onSwitchToSuper = vi.fn();
  act(() =>
    root.render(
      <ExplorationEmptyState
        onPrompt={onPrompt}
        onOpenReference={onOpenReference}
        onOpenImport={onOpenImport}
        onSwitchToSuper={onSwitchToSuper}
      />,
    ),
  );
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
  act(() => buttons[0]!.click());
  expect(onOpenImport).toHaveBeenCalledOnce();
  act(() => buttons[1]!.click());
  expect(onOpenReference).toHaveBeenCalledOnce();
  act(() => buttons[2]!.click());
  expect(onPrompt).toHaveBeenCalledWith(expect.stringContaining("拆解这个概念"));
  act(() => buttons[3]!.click());
  expect(onSwitchToSuper).toHaveBeenCalledOnce();
});

it("renders English copy and prompts when locale is en", () => {
  setOpeningLocale("en");
  const onPrompt = vi.fn();
  act(() => root.render(<ExplorationEmptyState onPrompt={onPrompt} />));
  expect(host.querySelector("h2")?.textContent).toBe("What would you like to figure out?");
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
  expect(buttons).toHaveLength(4);
  expect(buttons[0]!.textContent).toContain("Paste external AI explanation");
  act(() => buttons[2]!.click());
  expect(onPrompt).toHaveBeenCalledWith(expect.stringContaining("hint-free variant problems"));
});
