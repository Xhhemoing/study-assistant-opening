// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSealBlock } from "./ui/answer-seal";
import { HandwritingBlindCard } from "./ui/handwriting-blind-card";
import { evaluateIeltsDraftOverlap } from "./ui/ielts-draft-guard";
import { TeachBackCard } from "./ui/teachback-card";
import { WoopMicroCard, isWoopInCooldown } from "./ui/woop-micro-card";
import { ThinkingProcessPanel } from "../assistant/thinking-process-panel";
import { MessageList } from "../assistant/message-list";
import type { ChatMessageView } from "../assistant/message-model";
import { readReviewTab, reviewTabs } from "../review/review-route";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("v4.6 Phase 2 UX contracts", () => {
  it("supports the dedicated staging tab in review routes", () => {
    expect(reviewTabs.some(t => t.id === "staging" && t.label === "待激活箱")).toBe(true);
    expect(readReviewTab("staging")).toBe("staging");
  });

  it("seals answers against accidental single clicks, opens hint after 600ms hold, and requires double confirm for full answer", async () => {
    vi.useFakeTimers();
    const levels: string[] = [];
    await act(async () => {
      root.render(
        <AnswerSealBlock
          steps={["第一步：先对两边同时取对数。", "第二步：代入洛必达法则求极限。"]}
          finalAnswer="最终极限值为 e。"
          holdMs={600}
          onRevealLevelChange={level => levels.push(level)}
        />,
      );
    });

    const holdBtn = host.querySelector<HTMLButtonElement>('[data-testid="answer-seal-hold-btn"]')!;
    // Single click must NOT reveal anything
    await act(async () => {
      holdBtn.click();
    });
    expect(host.textContent).not.toContain("第一步");
    expect(host.textContent).not.toContain("最终极限值为 e");

    // Pointer hold for 600ms reveals step 1
    await act(async () => {
      holdBtn.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(650);
    });
    expect(host.textContent).toContain("第一步");
    expect(host.textContent).not.toContain("第二步");
    expect(levels).toContain("hint");

    // +1 step reveals step 2
    const nextBtn = host.querySelector<HTMLButtonElement>('[data-testid="answer-seal-next-step"]')!;
    await act(async () => {
      nextBtn.click();
    });
    expect(host.textContent).toContain("第二步");

    // Full answer requires double confirmation
    const reqFull = host.querySelector<HTMLButtonElement>('[data-testid="answer-seal-request-full"]')!;
    await act(async () => {
      reqFull.click();
    });
    expect(host.querySelector('[data-testid="answer-seal-full-content"]')).toBeNull();
    const confirmFull = host.querySelector<HTMLButtonElement>('[data-testid="answer-seal-confirm-full"]')!;
    await act(async () => {
      confirmFull.click();
    });
    expect(host.querySelector('[data-testid="answer-seal-full-content"]')?.textContent).toContain("最终极限值为 e");
    expect(levels).toContain("full");
  });

  it("renders blind-transcription lock, SVG viewBox 1000x1000 bbox highlights, and candidate quick-pick", async () => {
    const confirmed = vi.fn();
    await act(async () => {
      root.render(
        <HandwritingBlindCard
          imageUrl="/mock-handwriting.png"
          tokens={[
            { id: "t1", text: "∫", confidence: 0.96, bbox: { x: 100, y: 120, width: 80, height: 100 } },
            { id: "t2", text: "ln|x|", confidence: 0.72, candidates: ["ln|x|", "ln(x)", "1/x"], bbox: { x: 200, y: 120, width: 160, height: 100 } },
          ]}
          onConfirmTranscription={confirmed}
        />,
      );
    });

    expect(host.querySelector('[data-testid="blind-lock-badge"]')?.textContent).toContain("盲转录阶段");
    const svg = host.querySelector<SVGSVGElement>('[data-testid="handwriting-bbox-overlay"]');
    expect(svg?.getAttribute("viewBox")).toBe("0 0 1000 1000");
    expect(svg?.querySelectorAll("rect").length).toBe(1);

    const candidateBtn = [...host.querySelectorAll("button")].find(b => b.textContent === "1/x")!;
    await act(async () => {
      candidateBtn.click();
    });
    const submitBtn = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("确认转录无误"))!;
    await act(async () => {
      submitBtn.click();
    });
    expect(confirmed).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: "t2", text: "1/x" })]));
  });

  it("flags >45% 5-gram overlap against session AI reference while leaving independent drafts unflagged", () => {
    const aiReference =
      "Governments should invest heavily in public transportation networks to reduce urban congestion and lower greenhouse gas emissions over the long term.";
    const copiedDraft =
      "Governments should invest heavily in public transportation networks to reduce urban congestion and lower greenhouse gas emissions in major cities.";
    const ownWordDraft =
      "While private vehicles offer convenience for suburban families, expanding subway lines remains a more sustainable approach to solving daily commuting delays.";

    const flagged = evaluateIeltsDraftOverlap(copiedDraft, [aiReference]);
    expect(flagged.flaggedAsAiReferenceCopy).toBe(true);
    expect(flagged.overlapRatio).toBeGreaterThan(0.45);

    const clean = evaluateIeltsDraftOverlap(ownWordDraft, [aiReference]);
    expect(clean.flaggedAsAiReferenceCopy).toBe(false);
    expect(clean.overlapRatio).toBe(0);
  });

  it("preserves learner draft on hint downgrade in TeachBackCard and enforces 14-day cooldown in WoopMicroCard", async () => {
    const submitted = vi.fn();
    await act(async () => {
      root.render(
        <TeachBackCard
          conceptTitle="拉格朗日中值定理"
          promptQuestion="闭区间连续与开区间可导为什么缺一不可？"
          onSubmitTurn={submitted}
        />,
      );
    });

    const textarea = host.querySelector("textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(textarea, "端点连续保证了区间两端的值有意义");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const hintBtn = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("给一点提示"))!;
    await act(async () => {
      hintBtn.click();
    });
    expect(host.querySelector('[data-testid="teachback-hint-box"]')).not.toBeNull();
    expect(textarea.value).toBe("端点连续保证了区间两端的值有意义");
    expect(host.querySelector('[data-testid="teachback-honest-receipt"]')?.textContent).toContain("辅助练习模式");

    // WOOP cooldown check
    expect(isWoopInCooldown()).toBe(false);
    await act(async () => {
      root.render(<WoopMicroCard />);
    });
    const saveWoop = [...host.querySelectorAll("button")].find(b => b.textContent === "记下预案")!;
    await act(async () => {
      saveWoop.click();
    });
    expect(isWoopInCooldown()).toBe(true);
  });

  it("shows stalled-stream choice strip after 15s wait in ThinkingProcessPanel", async () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    await act(async () => {
      root.render(<ThinkingProcessPanel active hasAnswerText={false} phase="正在连接…" onStop={onStop} />);
    });
    expect(host.querySelector('[data-testid="thinking-stalled-choice"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_400);
    });
    expect(host.querySelector('[data-testid="thinking-stalled-choice"]')).not.toBeNull();
    const stopBtn = [...host.querySelectorAll("button")].find(b => b.textContent === "停止等待")!;
    await act(async () => {
      stopBtn.click();
    });
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("preserves already-streamed partial text on assistant failed turns while never leaking unstreamed raw errors (AP-06)", async () => {
    const messages: ChatMessageView[] = [
      {
        id: "m-partial-fail",
        role: "assistant",
        text: "先用分部积分设 u = ln(x)，dv = dx，于是得到 x ln(x) - ∫ dx",
        citations: [],
        citationLabels: [],
        status: "failed",
        streamed: true,
      },
    ];
    const onRetry = vi.fn();
    await act(async () => {
      root.render(
        <MessageList
          messages={messages}
          sourceNames={{}}
          currentVersions={{}}
          onRetry={onRetry}
          retryTurnId="m-partial-fail"
        />,
      );
    });
    expect(host.querySelector('[data-preserved-partial="true"]')?.textContent).toContain("先用分部积分");
    expect(host.querySelector('[data-testid="partial-recovery-strip"]')?.textContent).toContain("连接意外中断，已保留以上内容");
    expect(host.textContent).toContain("复制已有内容");
  });
});
