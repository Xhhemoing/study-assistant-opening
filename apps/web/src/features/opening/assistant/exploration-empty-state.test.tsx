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

it("renders the v4.6 zero-funnel 3 dual-flagship sample cards without a mode-split button", () => {
  act(() => root.render(<ExplorationEmptyState />));
  expect(host.textContent).toContain("放进你的题、课件或草稿，直接开始。");
  expect(host.textContent).toContain("拆解一道含参极限易错题");
  expect(host.textContent).toContain("核对一段 PV 同步代码竞态");
  expect(host.textContent).toContain("重构一段空洞 Task 2 论证");
  expect(host.textContent).not.toContain("派发多步组合任务");
  expect(host.querySelectorAll("[data-cold-start-sample]")).toHaveLength(3);
});

it("prefills authentic sample prompts and routes secondary upload/import triggers", () => {
  const onPrompt = vi.fn();
  const onOpenReference = vi.fn();
  const onOpenImport = vi.fn();
  act(() =>
    root.render(
      <ExplorationEmptyState
        onPrompt={onPrompt}
        onOpenReference={onOpenReference}
        onOpenImport={onOpenImport}
      />,
    ),
  );
  const sampleButtons = Array.from(
    host.querySelectorAll<HTMLButtonElement>("[data-cold-start-sample]"),
  );
  act(() => sampleButtons[0]!.click());
  expect(onPrompt).toHaveBeenCalledWith(expect.stringContaining("含参极限"));

  const allButtons = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
  const uploadBtn = allButtons.find(b => b.textContent?.includes("传资料 / 拍题"))!;
  const importBtn = allButtons.find(b => b.textContent?.includes("导入外部 AI 讲解复述"))!;
  act(() => uploadBtn.click());
  act(() => importBtn.click());
  expect(onOpenReference).toHaveBeenCalledOnce();
  expect(onOpenImport).toHaveBeenCalledOnce();
});
