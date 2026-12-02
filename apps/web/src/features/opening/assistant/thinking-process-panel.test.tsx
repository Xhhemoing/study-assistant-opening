// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThinkingProcessPanel } from "./thinking-process-panel";
import { MessageList } from "./message-list";
import { messagesWithStreamingReply, type ChatMessageView } from "./message-model";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("ThinkingProcessPanel", () => {
  it("shows live phase progress and elapsed seconds before thinking arrives", async () => {
    await act(async () => {
      root.render(
        <ThinkingProcessPanel
          active
          hasAnswerText={false}
          phase="正在检索关联课程与学习资料…"
        />,
      );
    });
    expect(host.textContent).toContain("正在检索关联课程与学习资料…");
    expect(host.textContent).toContain("0.0s");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_400);
    });
    expect(host.textContent).toContain("1.4s");
  });

  it("expands live thinking tokens, auto-collapses once answer text streams, and stays user-toggleable", async () => {
    await act(async () => {
      root.render(
        <ThinkingProcessPanel
          active
          hasAnswerText={false}
          phase="正在深度思考…"
          thinking="先分析题干给出的矩阵维度。"
        />,
      );
    });

    const toggle = host.querySelector("button");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    const controlsId = toggle?.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();
    expect(document.getElementById(controlsId!)?.textContent).toBe("先分析题干给出的矩阵维度。");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    await act(async () => {
      root.render(
        <ThinkingProcessPanel
          active
          hasAnswerText
          phase="正在输出回答…"
          thinking="先分析题干给出的矩阵维度。再计算特征值。"
        />,
      );
    });

    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(host.textContent).toContain("思考过程 · 已用 2.0s");
    expect(host.textContent).toContain("正在输出回答…");
    expect(host.querySelector("[data-thinking-content]")).toBeNull();

    // User can manually expand while answering or after completion.
    await act(async () => {
      toggle!.click();
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("[data-thinking-content]")?.textContent).toContain("再计算特征值。");

    await act(async () => {
      root.render(
        <ThinkingProcessPanel
          active={false}
          hasAnswerText
          thinking="先分析题干给出的矩阵维度。再计算特征值。"
        />,
      );
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      toggle!.click();
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  });

  it("retains collapsible thinking panel in MessageList after a streaming turn completes", async () => {
    const pending: ChatMessageView = {
      id: "turn-think-1",
      role: "assistant",
      text: "",
      citations: [],
      citationLabels: [],
      status: "pending",
    };
    const streaming = messagesWithStreamingReply([pending], {
      jobId: "job-1",
      conversationId: "conv-1",
      assistantTurnId: "turn-think-1",
      text: "",
      thinking: "第一步：拆解定义。",
      phase: "正在深度思考…",
    });

    await act(async () => {
      root.render(<MessageList messages={streaming} proseEnabled artifactsEnabled={false} />);
    });
    expect(host.textContent).toContain("正在深度思考…");
    expect(host.querySelector("[data-thinking-content]")?.textContent).toBe("第一步：拆解定义。");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200);
    });

    const completed: ChatMessageView = {
      ...pending,
      text: "这是最终回答。",
      status: "complete",
    };
    await act(async () => {
      root.render(<MessageList messages={[completed]} proseEnabled artifactsEnabled={false} />);
    });
    expect(host.textContent).toContain("这是最终回答。");
    const toggle = host.querySelector('[data-thinking-panel="true"] button') as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.textContent).toContain("思考过程 · 已用");

    await act(async () => {
      toggle!.click();
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("[data-thinking-content]")?.textContent).toBe("第一步：拆解定义。");
  });
});
