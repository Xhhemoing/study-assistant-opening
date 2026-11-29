// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stack408Cartridge } from "@aistudy/domain/opening/cartridges";
import { IELTS_WRITING_SPEAKING_FIXTURE } from "../ielts";

vi.mock("../v3/motion/view-transition", () => ({
  TransitionLink: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import OpeningCartridgesPage from "../../../app/(opening)/opening/courses/cartridges/page";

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
  });

  it("starts with an empty writing editor without preloaded band scores and renders server-projected 408 probes", async () => {
    await act(async () => root.render(OpeningCartridgesPage()));

    expect(host.querySelector('a[href="/opening/courses"]')).not.toBeNull();
    expect(host.textContent).toContain(IELTS_WRITING_SPEAKING_FIXTURE.promptTitleZh);

    const writingEditor = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="二稿改写编辑区"]')!;
    expect(writingEditor.value).toBe("");
    expect(host.querySelector("[data-overall-band]")).toBeNull();
    expect(host.querySelector('[data-epistemic-badge="rubric_verified_evidence"]')).toBeNull();

    const stackSection = host.querySelector('[aria-label="408 栈卡带"]');
    expect(stackSection).not.toBeNull();
    expect(stackSection?.textContent).toContain(stack408Cartridge.manifest.id);
    for (const probe of stack408Cartridge.listProbes()) {
      expect(stackSection?.textContent).toContain(probe.probeId);
    }
  });

  it("passes the evaluated writing receipt to the speaking transfer card only after real writing submission", async () => {
    await act(async () => root.render(OpeningCartridgesPage()));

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
});
