// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IELTS_WRITING_SPEAKING_FIXTURE } from "../ielts";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({
    href,
    direction,
    children,
    className,
  }: {
    href: string;
    direction?: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} data-direction={direction} className={className}>
      {children}
    </a>
  ),
}));

import OpeningCartridgesPage from "../../../app/(opening)/opening/courses/cartridges/page";
import { parseCartridgeTrack } from "./cartridges-hub";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";

const ORIGINAL_ESSAY = [
  "City councils across fast-growing metropolitan regions must decide whether public capital belongs in rail transit systems or wider road corridors for private vehicles. Despite widespread household attachment to automobiles, directing capital toward modern electric trains offers stronger long-term fiscal viability and cleaner urban neighbourhoods than pouring concrete into extra highway lanes.",
  "Modern underground and suburban rail corridors can transport tens of thousands of office workers and university students hourly without demolishing historic streets or paving over parks. Consequently, encouraging commuters to replace daily solo car trips with punctual train journeys reduces per-capita emissions and helps cities alleviate chronic congestion throughout dense residential zones. Reliable urban rail schedules also support downtown shops and cut repair bills on worn asphalt.",
  "Admittedly, households settled in distant outer towns frequently lack nearby train platforms and rely on personal cars after dusk. While expanding motorways can ease journey delays for a brief season, induced traffic demand soon encourages fresh car trips onto every widened lane, which undermines those temporary speed improvements. Pairing regional rail stations with dependable feeder buses resolves outer-suburban gaps without repeating that cycle.",
  "Ultimately, combining backbone rail transit with accessible feeder buses delivers durable mobility that extra road lanes never sustain. Policymakers should therefore focus public transport spending on modern rail networks rather than endless motorway widening.",
].join("\n\n");

const ORIGINAL_SPEAKING_TRANSCRIPT =
  "To be honest, elected mayors often struggle because commuters notice freshly paved lanes right before polling day, whereas major subway lines require years of digging and upfront funding. " +
  "That said, backing urban trains helps cities alleviate chronic congestion and lower per-capita emissions across crowded residential districts. " +
  "Admittedly, households in outer towns still rely on personal vehicles where stations sit miles away, so local planners should pair core lines with frequent feeder buses. " +
  "Overall, cities can only protect long-term fiscal viability when councils fund dependable rail corridors instead of endless asphalt projects that trigger induced traffic demand.";

function setNativeValue(element: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("CartridgesHub", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    resetOpeningLocale();
  });

  it("renders plain-language practice hub, interactive 408 entry link, and sanitized probes without leaking internal IDs or spoilers", async () => {
    const page = await OpeningCartridgesPage({});
    await act(async () => root.render(page));

    expect(host.querySelector("h1")?.textContent).toBe("专项练习");
    const coursesBackLink = host.querySelector('a[href="/opening/courses"]');
    expect(coursesBackLink).not.toBeNull();
    expect(coursesBackLink?.getAttribute("data-direction")).toBe("back");
    expect(host.textContent).toContain(IELTS_WRITING_SPEAKING_FIXTURE.promptTitleZh);

    const writingEditor = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="二稿改写编辑区"]')!;
    expect(writingEditor.value).toBe("");
    expect(host.querySelector("[data-overall-band]")).toBeNull();
    expect(host.querySelector('[data-epistemic-badge="rubric_verified_evidence"]')).toBeNull();

    const stackSection = host.querySelector('[aria-label="408 栈专项练习"]');
    expect(stackSection).not.toBeNull();
    expect(stackSection?.textContent).toContain("408 数据结构 · 顺序栈专项练习");
    expect(stackSection?.textContent).toContain("第 1 题");
    expect(stackSection?.textContent).toContain("第 2 题");
    expect(stackSection?.textContent).toContain("第 3 题");
    expect(stackSection?.textContent).toContain("LIFO 状态追踪");
    expect(stackSection?.textContent).toContain("栈顶指针约定");
    expect(stackSection?.textContent).toContain("出栈序列可行性");

    const stackEntryLink = stackSection?.querySelector('a[href="/opening/courses/cartridges/stack-408"]');
    expect(stackEntryLink).not.toBeNull();
    expect(stackEntryLink?.getAttribute("data-direction")).toBe("forward");
    expect(stackEntryLink?.textContent).toContain("进入 408 栈练习");

    const serializedProps = JSON.stringify(page.props);
    for (const forbidden of [
      "即将接入完整交互",
      "L4_EVIDENCE",
      "catalan-invalid",
      "卡带工坊",
      "408.stack.v1",
      "队列混淆",
      "绕过 LIFO",
    ]) {
      expect(host.textContent).not.toContain(forbidden);
      expect(serializedProps).not.toContain(forbidden);
    }
  });

  it("forwards valid conversation query param to the 408 workbench link and drops invalid values", async () => {
    const convId = "11111111-2222-4333-8444-555555555555";
    const validPage = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ conversation: convId }),
    });
    await act(async () => root.render(validPage));

    const stackEntryLink = host.querySelector(
      `a[href="/opening/courses/cartridges/stack-408?conversation=${convId}"]`,
    );
    expect(stackEntryLink).not.toBeNull();
    expect(stackEntryLink?.getAttribute("data-direction")).toBe("forward");

    const coursesBackLink = host.querySelector(`a[href="/opening/courses?conversation=${convId}"]`);
    expect(coursesBackLink).not.toBeNull();

    const invalidPage = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ conversation: "not-a-uuid" }),
    });
    await act(async () => root.render(invalidPage));

    expect(host.querySelector('a[href="/opening/courses/cartridges/stack-408"]')).not.toBeNull();
    expect(host.querySelector('a[href*="not-a-uuid"]')).toBeNull();
  });

  it("passes the evaluated writing receipt to the speaking transfer card only after real writing submission", async () => {
    const page = await OpeningCartridgesPage({});
    await act(async () => root.render(page));

    const speakingInput = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="口语复述记录输入框"]',
    )!;
    const duration = host.querySelector<HTMLInputElement>(
      'input[aria-label="口语作答时长秒数"]',
    )!;
    const evaluateSpeaking = host.querySelector<HTMLButtonElement>("[data-speaking-evaluate]")!;

    // Before writing submission, speaking retelling cannot earn rubric_verified_evidence.
    await act(async () => {
      setNativeValue(speakingInput, ORIGINAL_SPEAKING_TRANSCRIPT);
      setNativeValue(duration, "75");
    });
    await act(async () => evaluateSpeaking.click());
    expect(
      host.querySelector("[data-speaking-epistemic]")?.getAttribute("data-speaking-epistemic"),
    ).toBe("practice_feedback");

    // Submit a genuine revised writing draft.
    const writingEditor = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="二稿改写编辑区"]')!;
    const submitWriting = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "提交并评估改写",
    )!;
    await act(async () => {
      setNativeValue(writingEditor, ORIGINAL_ESSAY);
    });
    await act(async () => submitWriting.click());
    expect(host.querySelector("[data-overall-band]")).not.toBeNull();
    expect(host.querySelector('[data-epistemic-badge="rubric_verified_evidence"]')).not.toBeNull();

    // Re-evaluating speaking with original learner speech now receives the verified writing receipt.
    await act(async () => evaluateSpeaking.click());
    expect(
      host.querySelector("[data-speaking-epistemic]")?.getAttribute("data-speaking-epistemic"),
    ).toBe("rubric_verified_evidence");

    // Pasting the built-in speaking sample must not earn rubric_verified_evidence even after writing passes.
    await act(async () => {
      setNativeValue(speakingInput, IELTS_WRITING_SPEAKING_FIXTURE.initialSpeakingTranscript);
      setNativeValue(duration, "78");
    });
    await act(async () => evaluateSpeaking.click());
    expect(
      host.querySelector("[data-speaking-epistemic]")?.getAttribute("data-speaking-epistemic"),
    ).not.toBe("rubric_verified_evidence");
  });

  it("renders Practice sets labels in English when locale switches", async () => {
    const page = await OpeningCartridgesPage({});
    await act(async () => root.render(page));
    await act(async () => { setOpeningLocale("en"); });
    expect(host.querySelector("h1")?.textContent).toBe("Practice sets");
    expect(host.textContent).toContain("Back to courses");
    expect(host.textContent).toContain("Open 408 stack practice");
    expect(host.textContent).toContain("All Tracks");
    expect(host.textContent).toContain("CS 408");
    expect(host.textContent).toContain("IELTS Writing & Speaking");
  });

  it("parses cartridge track query values with a strict allowlist", () => {
    expect(parseCartridgeTrack("408")).toBe("408");
    expect(parseCartridgeTrack("ielts")).toBe("ielts");
    expect(parseCartridgeTrack("all")).toBe("all");
    expect(parseCartridgeTrack(undefined)).toBe("all");
    expect(parseCartridgeTrack("")).toBe("all");
    expect(parseCartridgeTrack("IELTS")).toBe("all");
    expect(parseCartridgeTrack("math")).toBe("all");
    expect(parseCartridgeTrack(["408"])).toBe("all");
    expect(parseCartridgeTrack(["408", "ielts"])).toBe("all");
  });

  it("focuses exclusively on the 408 section with bilingual workspace warmup link when initialTrack is 408", async () => {
    const page = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ track: "408" }),
    });
    await act(async () => root.render(page));

    const switcher = host.querySelector('[role="group"][aria-label="练习专题筛选"]');
    expect(switcher).not.toBeNull();
    const buttons = [...switcher!.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["全部专题", "false"],
      ["408 专项", "true"],
      ["IELTS 写说", "false"],
    ]);

    const stackSection = host.querySelector<HTMLElement>('[aria-label="408 栈专项练习"]');
    const ieltsSection = host.querySelector<HTMLElement>('[aria-label="雅思写作与口语迁移专项练习"]');
    expect(stackSection?.hidden).toBe(false);
    expect(ieltsSection?.hidden).toBe(true);

    const zhWarmup = host.querySelector('a[href="/opening/practice?view=warmup"]');
    expect(zhWarmup).not.toBeNull();
    expect(zhWarmup?.textContent).toContain("三题热身");

    await act(async () => {
      setOpeningLocale("en");
    });

    const enWarmup = host.querySelector('a[href="/opening/practice?view=warmup&lang=en"]');
    expect(enWarmup).not.toBeNull();
    expect(enWarmup?.textContent).toContain("Three-question warmup");
    expect(host.querySelector('a[href="/opening/practice?view=warmup"]')).toBeNull();
  });

  it("focuses exclusively on the IELTS section when initialTrack is ielts and falls back to all for invalid query values", async () => {
    const ieltsPage = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ track: "ielts" }),
    });
    await act(async () => root.render(ieltsPage));

    expect(host.querySelector<HTMLElement>('[aria-label="雅思写作与口语迁移专项练习"]')?.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('[aria-label="408 栈专项练习"]')?.hidden).toBe(true);
    expect(host.querySelector('a[href="/opening/practice?view=warmup"]')).toBeNull();

    const fallbackPage = await OpeningCartridgesPage({
      searchParams: Promise.resolve({ track: "unknown-track" }),
    });
    await act(async () => root.render(fallbackPage));

    expect(host.querySelector<HTMLElement>('[aria-label="雅思写作与口语迁移专项练习"]')?.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('[aria-label="408 栈专项练习"]')?.hidden).toBe(false);
    expect(host.querySelector('a[href="/opening/practice?view=warmup"]')).toBeNull();
  });

  it("switches active track, updates aria-pressed, and preserves unsaved IELTS writing and speaking drafts", async () => {
    const page = await OpeningCartridgesPage({});
    await act(async () => root.render(page));

    const getButton = (label: string) =>
      [...host.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="练习专题筛选"] button')].find(
        (button) => button.textContent === label,
      )!;
    const ieltsSection = () => host.querySelector<HTMLElement>('[aria-label="雅思写作与口语迁移专项练习"]');
    const stackSection = () => host.querySelector<HTMLElement>('[aria-label="408 栈专项练习"]');

    const writingEditor = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="二稿改写编辑区"]')!;
    const speakingInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="口语复述记录输入框"]')!;
    await act(async () => {
      setNativeValue(writingEditor, "Draft in progress before switching tracks.");
      setNativeValue(speakingInput, "Spoken notes before switching tracks.");
    });

    expect(getButton("全部专题").getAttribute("aria-pressed")).toBe("true");
    expect(getButton("408 专项").getAttribute("aria-pressed")).toBe("false");
    expect(getButton("IELTS 写说").getAttribute("aria-pressed")).toBe("false");
    expect(ieltsSection()?.hidden).toBe(false);
    expect(stackSection()?.hidden).toBe(false);

    await act(async () => {
      getButton("408 专项").click();
    });
    expect(getButton("全部专题").getAttribute("aria-pressed")).toBe("false");
    expect(getButton("408 专项").getAttribute("aria-pressed")).toBe("true");
    expect(getButton("IELTS 写说").getAttribute("aria-pressed")).toBe("false");
    expect(ieltsSection()?.hidden).toBe(true);
    expect(stackSection()?.hidden).toBe(false);
    expect(host.querySelector('a[href="/opening/practice?view=warmup"]')).not.toBeNull();

    await act(async () => {
      getButton("IELTS 写说").click();
    });
    expect(getButton("全部专题").getAttribute("aria-pressed")).toBe("false");
    expect(getButton("408 专项").getAttribute("aria-pressed")).toBe("false");
    expect(getButton("IELTS 写说").getAttribute("aria-pressed")).toBe("true");
    expect(ieltsSection()?.hidden).toBe(false);
    expect(stackSection()?.hidden).toBe(true);
    expect(host.querySelector('a[href="/opening/practice?view=warmup"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="二稿改写编辑区"]')?.value).toBe(
      "Draft in progress before switching tracks.",
    );
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="口语复述记录输入框"]')?.value).toBe(
      "Spoken notes before switching tracks.",
    );

    await act(async () => {
      getButton("全部专题").click();
    });
    expect(getButton("全部专题").getAttribute("aria-pressed")).toBe("true");
    expect(ieltsSection()?.hidden).toBe(false);
    expect(stackSection()?.hidden).toBe(false);
  });
});
