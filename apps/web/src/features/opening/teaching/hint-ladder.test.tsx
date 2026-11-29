// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { HintLadder } from "./hint-ladder";
import { LessonFlow } from "./lesson-flow";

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
