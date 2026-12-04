// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { HintLadder } from "./hint-ladder";
import { LessonFlow } from "./lesson-flow";

it("announces the exit on the first render when the verification phase is explicit", () => {
  const next = { label: "方向提示", pending: false, request: vi.fn() };
  const markup = renderToStaticMarkup(<HintLadder stage="attempt" delivered={[]} next={next} />);
  expect(markup).toContain("结束本次验证，查看提示");
  expect(markup).toContain("已写的答案会保留");
  expect(renderToStaticMarkup(<HintLadder stage="hint" delivered={[]} next={next} />)).toContain("查看方向提示");
});

it("lets the learner request the first hint without submitting or clearing their draft", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
  const request = vi.fn();
  try {
    await act(async () => root.render(<LessonFlow phase="attempt">
      <form onSubmit={submit}>
        <textarea defaultValue="我先消去第一列" />
        <HintLadder delivered={[]} next={{ label: "方向提示", pending: false, request }} />
      </form>
    </LessonFlow>));
    const action = host.querySelector("button")!;
    expect(action.textContent).toContain("结束本次验证，查看提示");
    expect(host.textContent).not.toMatch(/曝光|回执|题族|资格/);
    await act(async () => action.click());
    expect(request).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(host.querySelector("textarea")?.value).toBe("我先消去第一列");
    await act(async () => root.render(<LessonFlow phase="feedback">
      <HintLadder delivered={[]} next={{ label: "方向提示", pending: false, request }} />
    </LessonFlow>));
    expect(host.querySelector("button")?.textContent).toBe("查看方向提示");
    await act(async () => root.render(<LessonFlow phase="hint">
      <HintLadder delivered={[{ id: "1", label: "方向提示", text: "先消去第一列。" }]} next={{ label: "第一步", pending: false, request }} />
    </LessonFlow>));
    expect(host.querySelector("button")?.textContent).toBe("查看第一步");
    expect(host.textContent).toContain("先消去第一列。");
  } finally {
    await act(async () => root.unmount());
  }
});

it("collapses proactive scaffolds in PUSH_LIMIT mode while preserving on-demand help and reinstatement notice", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const request = vi.fn();
  const collapsedMarkup = renderToStaticMarkup(
    <HintLadder stage="attempt" scaffoldMode="push_limit" delivered={[]} next={{ label: "方向提示", pending: false, request }} />,
  );
  expect(collapsedMarkup).toContain("data-scaffold-mode=\"push_limit\"");
  expect(collapsedMarkup).toContain("data-push-limit-scaffold=\"collapsed\"");
  expect(collapsedMarkup).toContain("独立挑战模式");
  expect(collapsedMarkup).toContain("卡住了？展开求助提示");
  expect(collapsedMarkup).not.toMatch(/PUSH_LIMIT|曝光|回执|题族|资格/);

  // Once a hint is delivered, expand to the full progressive ladder with E1 notice.
  const expandedMarkup = renderToStaticMarkup(
    <HintLadder
      stage="hint"
      scaffoldMode="push_limit"
      delivered={[{ id: "h-1", label: "方向提示", text: "先检查边界条件。" }]}
      next={{ label: "概念提醒", pending: false, request }}
    />,
  );
  expect(expandedMarkup).not.toContain("data-push-limit-scaffold=\"collapsed\"");
  expect(expandedMarkup).toContain("先检查边界条件。");
  expect(expandedMarkup).toContain("data-mastery-track=\"E1\"");

  // Reinstated after consecutive errors shows the gentle notice in standard mode.
  const reinstatedMarkup = renderToStaticMarkup(
    <HintLadder stage="attempt" scaffoldMode="standard" scaffoldReinstated delivered={[]} next={{ label: "方向提示", pending: false, request }} />,
  );
  expect(reinstatedMarkup).toContain("data-scaffold-reinstated=\"true\"");
  expect(reinstatedMarkup).toContain("已为你恢复最小提示阶梯");

  // Learner can still click the help button inside the collapsed disclosure without submitting.
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <HintLadder stage="attempt" scaffoldMode="push_limit" delivered={[]} next={{ label: "方向提示", pending: false, request }} />,
    ));
    const button = host.querySelector("button")!;
    expect(button.textContent).toContain("结束本次验证，查看提示");
    await act(async () => button.click());
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
});
