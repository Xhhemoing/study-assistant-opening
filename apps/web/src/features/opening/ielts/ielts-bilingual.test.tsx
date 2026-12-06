// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetOpeningLocale, setOpeningLocale } from "../opening-copy";
import { IeltsDraftCritiqueWorkbench } from "./ielts-draft-critique-workbench";
import { IELTS_WRITING_SPEAKING_FIXTURE } from "./ielts-fixtures";
import { IeltsSpeakingTransferCard } from "./ielts-speaking-transfer-card";
import {
  formatTimeBox,
  getCriterionLabel,
  getEpistemicSpeakingLabel,
  getEpistemicWritingLabel,
  getSpeakingPaceLabel,
  getSpeakingSignalLabel,
  getSpeakingSignalRatingLabel,
  getTransferStatusLabel,
  getUpgradeCategoryLabel,
} from "./workbench-model";

const CJK_RE = /[\u4e00-\u9fff]/u;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetOpeningLocale();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetOpeningLocale();
  vi.unstubAllGlobals();
});

function setNativeInputValue(
  element: HTMLTextAreaElement | HTMLInputElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

const INDEPENDENT_WRITING_ESSAY = [
  "City councils across fast-growing metropolitan regions must decide whether public capital belongs in rail transit systems or wider road corridors for private vehicles. Despite widespread household attachment to automobiles, directing capital toward modern electric trains offers stronger long-term fiscal viability and cleaner urban neighbourhoods than pouring concrete into extra highway lanes.",
  "Modern underground and suburban rail corridors can transport tens of thousands of office workers and university students hourly without demolishing historic streets or paving over parks. Consequently, encouraging commuters to replace daily solo car trips with punctual train journeys reduces per-capita emissions and helps cities alleviate chronic congestion throughout dense residential zones. Reliable urban rail schedules also support downtown shops and cut repair bills on worn asphalt.",
  "Admittedly, households settled in distant outer towns frequently lack nearby train platforms and rely on personal cars after dusk. While expanding motorways can ease journey delays for a brief season, induced traffic demand soon encourages fresh car trips onto every widened lane, which undermines those temporary speed improvements. Pairing regional rail stations with dependable feeder buses resolves outer-suburban gaps without repeating that cycle.",
  "Ultimately, combining backbone rail transit with accessible feeder buses delivers durable mobility that extra road lanes never sustain. Policymakers should therefore focus public transport spending on modern rail networks rather than endless motorway widening.",
].join("\n\n");

const INDEPENDENT_SPEAKING_TRANSCRIPT =
  "To be honest, elected mayors often struggle because commuters notice freshly paved lanes right before polling day, whereas major subway lines require years of digging and upfront funding. " +
  "That said, backing urban trains helps cities alleviate chronic congestion and lower per-capita emissions across crowded residential districts. " +
  "Admittedly, households in outer towns still rely on personal vehicles where stations sit miles away, so local planners should pair core lines with frequent feeder buses. " +
  "Overall, cities can only protect long-term fiscal viability when councils fund dependable rail corridors instead of endless asphalt projects that trigger induced traffic demand.";

describe("IELTS workbench-model locale helpers", () => {
  it("formats time-box and structured labels cleanly in zh (default) and en", () => {
    expect(formatTimeBox(2040, 2400)).toBe("34 / 40 分钟");
    expect(formatTimeBox(2040, 2400, "zh")).toBe("34 / 40 分钟");
    expect(formatTimeBox(2040, 2400, "en")).toBe("34 / 40 min");

    expect(getCriterionLabel("TR", "zh")).toBe("任务回应");
    expect(getCriterionLabel("TR", "en")).toBe("Task Response");
    expect(getCriterionLabel("CC", "en")).toBe("Coherence & Cohesion");
    expect(getCriterionLabel("LR", "en")).toBe("Lexical Resource");
    expect(getCriterionLabel("GRA", "en")).toBe("Grammatical Range & Accuracy");

    expect(getUpgradeCategoryLabel("targetCollocations", "en")).toBe("Key Collocations");
    expect(getUpgradeCategoryLabel("syntacticStructures", "en")).toBe("Syntactic Structures");
    expect(getUpgradeCategoryLabel("cohesiveDevices", "en")).toBe("Cohesive Devices");
    expect(getUpgradeCategoryLabel("counterargumentDepth", "en")).toBe("Counterargument Depth");

    expect(getTransferStatusLabel("transferred", "en")).toBe("Transferred");
    expect(getTransferStatusLabel("pending", "en")).toBe("Needs Revision");
    expect(getTransferStatusLabel("regressed", "en")).toBe("Regressed");
    expect(getTransferStatusLabel("memorized_cliche", "en")).toBe("Memorized Cliché");

    expect(getEpistemicWritingLabel("practice_feedback", "en")).toBe(
      "Practice feedback · Not counted toward mastery",
    );
    expect(getEpistemicWritingLabel("rubric_verified_evidence", "en")).toBe(
      "Rubric-verified evidence · Cross-draft transfer confirmed",
    );
    expect(getEpistemicSpeakingLabel("practice_feedback", "en")).toBe(
      "Transcript practice feedback · Not counted toward mastery",
    );
    expect(getEpistemicSpeakingLabel("rubric_verified_evidence", "en")).toBe(
      "Spoken transcript transfer confirmed · Excludes pronunciation scoring",
    );

    expect(getSpeakingPaceLabel("invalid_duration", "en")).toBe("Invalid duration");
    expect(getSpeakingPaceLabel("too_short", "en")).toBe("Too short");
    expect(getSpeakingPaceLabel("on_target", "en")).toBe("On target");
    expect(getSpeakingPaceLabel("over_time", "en")).toBe("Over time");

    expect(getSpeakingSignalLabel("fluencyCohesion", "en")).toBe("Fluency & Cohesion");
    expect(getSpeakingSignalLabel("lexicalTransfer", "en")).toBe("Lexical Transfer");
    expect(getSpeakingSignalLabel("syntacticVariety", "en")).toBe("Syntactic Variety");
    expect(getSpeakingSignalLabel("durationCompliance", "en")).toBe("Duration Compliance");

    expect(getSpeakingSignalRatingLabel("strong", "en")).toBe("Strong");
    expect(getSpeakingSignalRatingLabel("developing", "en")).toBe("Developing");
    expect(getSpeakingSignalRatingLabel("needs_work", "en")).toBe("Needs Work");
  });
});

describe("IeltsDraftCritiqueWorkbench bilingual localization", () => {
  it("renders complete English UI, evaluation results, and compare view with zero CJK leaks", async () => {
    setOpeningLocale("en");
    await act(async () => {
      root.render(createElement(IeltsDraftCritiqueWorkbench));
    });

    const section = host.querySelector("section");
    expect(section?.getAttribute("aria-label")).toBe("IELTS Multi-Draft Writing Critique Workbench");

    const tabs = [...host.querySelectorAll('[role="tab"]')].map((el) => el.textContent);
    expect(tabs).toEqual(["Draft 1", "Draft 2", "Compare"]);

    expect(host.textContent).toContain("Urban Public Budgets: Prioritize Rail Transit or Expand Roads?");
    expect(host.textContent).toContain("Not submitted · Independent attempt");
    expect(host.textContent).toContain("TR · Task Response");
    expect(host.textContent).toContain("CC · Coherence & Cohesion");
    expect(host.textContent).toContain("LR · Lexical Resource");
    expect(host.textContent).toContain("GRA · Grammatical Range & Accuracy");
    expect(host.textContent).toContain("Cross-Draft Transfer Checklist");
    expect(host.textContent).toContain("Key Collocations");
    expect(host.textContent).toContain("Syntactic Structures");
    expect(host.textContent).toContain("Cohesive Devices");
    expect(host.textContent).toContain("Counterargument Depth");
    expect(host.textContent).toContain("Needs Revision");
    expect(host.textContent).toContain("Submit & Evaluate Revision");
    expect(host.textContent).toContain("Reset for Independent Attempt");

    const textarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Draft 2 revision editor"]',
    );
    expect(textarea).not.toBeNull();
    expect(textarea?.placeholder).toContain("250+ words recommended");
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);

    // Submit independent Draft 2 and inspect verified English evaluation UI
    await act(async () => {
      setNativeInputValue(textarea!, INDEPENDENT_WRITING_ESSAY);
    });
    const submitBtn = host.querySelector<HTMLButtonElement>("[data-submit-writing]");
    await act(async () => {
      submitBtn?.click();
    });

    const badge = host.querySelector("[data-epistemic-badge]");
    expect(badge?.getAttribute("data-epistemic-badge")).toBe("rubric_verified_evidence");
    expect(badge?.textContent).toContain(
      "Rubric-verified evidence · Cross-draft transfer confirmed",
    );
    expect(host.querySelector("[data-word-count]")?.textContent).toContain("words · Target 250+");
    expect(host.querySelector("[data-time-box]")?.textContent).toMatch(/Time \d+ \/ 40 min/);
    expect(host.textContent).toContain("Official 4-Criterion Rubric Evidence (TR / CC / LR / GRA)");
    expect(host.textContent).toContain("Diagnosis:");
    expect(host.textContent).toContain("Upgrade rewrite:");
    expect(host.textContent).toContain("Transferred");
    expect(host.textContent).toContain("Re-analyze Revision");
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);

    // Switch to Compare tab and verify English diff labels
    const compareTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (btn) => btn.textContent === "Compare",
    );
    await act(async () => {
      compareTab?.click();
    });
    expect(host.textContent).toContain("Paragraph-by-Paragraph Comparison");
    expect(host.textContent).toContain("Draft 1 Original");
    expect(host.textContent).toContain("Draft 2 Revision");
    expect(host.textContent).toContain("Revised");
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);
  });

  it("renders demo preview and memorized cliché alert cleanly in English", async () => {
    setOpeningLocale("en");
    await act(async () => {
      root.render(
        createElement(IeltsDraftCritiqueWorkbench, {
          demoFixtureMode: true,
          initialView: "draft1",
        }),
      );
    });

    expect(host.textContent).toContain("Sample Band");
    expect(host.textContent).toContain(
      "Sample preview · For reference only, not counted toward mastery",
    );
    expect(host.querySelector("[data-time-box]")?.textContent).toBe("Time 38 / 40 min");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Detected");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("memorized");
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);
  });

  it("preserves unsaved essay text, active tab, and revealed scaffold/assisted latch across zh <-> en toggling", async () => {
    await act(async () => {
      root.render(createElement(IeltsDraftCritiqueWorkbench));
    });

    // Start in zh
    expect(host.textContent).toContain("提交并评估改写");

    // Type unsaved draft
    const zhTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="二稿改写编辑区"]',
    )!;
    const unsavedDraft = "Urban rail networks alleviate chronic congestion across dense districts.";
    await act(async () => {
      setNativeInputValue(zhTextarea, unsavedDraft);
    });

    // Reveal scaffold (latches assisted state) and switch to Compare tab
    const revealBtn = host.querySelector<HTMLButtonElement>("[data-reveal-scaffold]")!;
    await act(async () => {
      revealBtn.click();
    });
    const zhCompareTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (btn) => btn.textContent === "对照视图",
    )!;
    await act(async () => {
      zhCompareTab.click();
    });

    expect(host.querySelector('[data-writing-scaffold="true"]')).not.toBeNull();
    expect(zhCompareTab.getAttribute("aria-selected")).toBe("true");
    const checkboxBefore = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkboxBefore.checked).toBe(true);
    expect(checkboxBefore.disabled).toBe(true);

    // Toggle zh -> en
    await act(async () => {
      setOpeningLocale("en");
    });

    const enTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Draft 2 revision editor"]',
    )!;
    expect(enTextarea.value).toBe(unsavedDraft);
    expect(host.querySelector('[data-writing-scaffold="true"]')).not.toBeNull();
    expect(host.textContent).toContain(
      "Scaffold hints revealed · This attempt is locked as assisted practice and does not count toward mastery",
    );
    const enCompareTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (btn) => btn.textContent === "Compare",
    )!;
    expect(enCompareTab.getAttribute("aria-selected")).toBe("true");
    const checkboxEn = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkboxEn.checked).toBe(true);
    expect(checkboxEn.disabled).toBe(true);

    // Toggle en -> zh and verify exact Chinese labels restored while state persists
    await act(async () => {
      setOpeningLocale("zh");
    });

    const restoredTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="二稿改写编辑区"]',
    )!;
    expect(restoredTextarea.value).toBe(unsavedDraft);
    expect(host.textContent).toContain("跨草稿迁移对照清单");
    expect(host.textContent).toContain("提交并评估改写");
    expect(host.querySelector('[data-writing-scaffold="true"]')).not.toBeNull();
    const restoredCompareTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (btn) => btn.textContent === "对照视图",
    )!;
    expect(restoredCompareTab.getAttribute("aria-selected")).toBe("true");
    const checkboxZh = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkboxZh.checked).toBe(true);
    expect(checkboxZh.disabled).toBe(true);
  });
});

describe("IeltsSpeakingTransferCard bilingual localization", () => {
  it("renders complete English UI and verified speaking evaluation results with zero CJK leaks", async () => {
    setOpeningLocale("en");
    await act(async () => {
      root.render(
        createElement(IeltsSpeakingTransferCard, {
          verifiedWritingReceipt: IELTS_WRITING_SPEAKING_FIXTURE.draft2Receipt,
        }),
      );
    });

    const section = host.querySelector("section");
    expect(section?.getAttribute("aria-label")).toBe("IELTS Speaking Part 3 Transfer Card");
    expect(host.textContent).toContain("Speaking Part 3 · Writing-to-Speaking Transfer (60–90 sec)");
    expect(host.textContent).toContain("Target active collocations (from Draft 2)");
    expect(host.textContent).toContain("Transferred 0 / 5");
    expect(host.textContent).toContain("Generate Speaking Feedback");
    expect(host.textContent).toContain("Reset for Independent Attempt");
    expect(host.textContent).toContain("Duration");
    expect(host.textContent).toContain("sec");
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);

    const textarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Speaking retelling transcript input"]',
    )!;
    const durationInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Speaking duration in seconds"]',
    )!;
    expect(textarea.placeholder).toContain("Speak aloud for 60–90 sec first");

    await act(async () => {
      setNativeInputValue(textarea, INDEPENDENT_SPEAKING_TRANSCRIPT);
      setNativeInputValue(durationInput, "75");
    });

    const evaluateBtn = host.querySelector<HTMLButtonElement>("[data-speaking-evaluate]")!;
    await act(async () => {
      evaluateBtn.click();
    });

    const epistemicBadge = host.querySelector("[data-speaking-epistemic]");
    expect(epistemicBadge?.getAttribute("data-speaking-epistemic")).toBe(
      "rubric_verified_evidence",
    );
    expect(epistemicBadge?.textContent).toContain(
      "Spoken transcript transfer confirmed · Excludes pronunciation scoring",
    );
    expect(host.querySelector("[data-speaking-pace]")?.textContent).toBe("On target · 75 sec");
    expect(host.textContent).toContain("Transcript Transfer Feedback");
    expect(host.textContent).toContain("Fluency & Cohesion");
    expect(host.textContent).toContain("Lexical Transfer");
    expect(host.textContent).toContain("Syntactic Variety");
    expect(host.textContent).toContain("Duration Compliance");
    expect(host.textContent).toContain("Strong");
    expect(host.textContent).toContain("Matched expression:");
    expect(host.textContent).toContain("More natural phrasing:");
    expect(host.textContent).toContain("Stiff written connectors to avoid in speech:");
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);
  });

  it("renders English practice feedback, too-short pace, and cliché alert when applicable", async () => {
    setOpeningLocale("en");
    await act(async () => {
      root.render(
        createElement(IeltsSpeakingTransferCard, {
          verifiedWritingReceipt: IELTS_WRITING_SPEAKING_FIXTURE.draft2Receipt,
        }),
      );
    });

    const textarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Speaking retelling transcript input"]',
    )!;
    const durationInput = host.querySelector<HTMLInputElement>(
      'input[aria-label="Speaking duration in seconds"]',
    )!;

    await act(async () => {
      setNativeInputValue(
        textarea,
        "Every coin has two sides, and with the rapid development of cities people need better trains.",
      );
      setNativeInputValue(durationInput, "30");
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-speaking-evaluate]")?.click();
    });

    expect(host.querySelector("[data-speaking-epistemic]")?.textContent).toContain(
      "Transcript practice feedback · Not counted toward mastery",
    );
    expect(host.querySelector("[data-speaking-pace]")?.textContent).toBe("Too short · 30 sec");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Memorized cliché detected:",
    );
    expect(CJK_RE.test(host.textContent ?? "")).toBe(false);
  });

  it("preserves unsaved transcript, duration, and revealed scaffold/assisted latch across zh <-> en toggling", async () => {
    await act(async () => {
      root.render(createElement(IeltsSpeakingTransferCard));
    });

    expect(host.textContent).toContain("生成口语反馈");

    const zhTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="口语复述记录输入框"]',
    )!;
    const zhDuration = host.querySelector<HTMLInputElement>(
      'input[aria-label="口语作答时长秒数"]',
    )!;
    const unsavedTranscript = "Personally, investing in urban rail eases peak congestion.";

    await act(async () => {
      setNativeInputValue(zhTextarea, unsavedTranscript);
      setNativeInputValue(zhDuration, "68");
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-reveal-scaffold]")?.click();
    });

    expect(host.querySelector('[data-speaking-scaffold="true"]')).not.toBeNull();
    const checkboxBefore = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkboxBefore.checked).toBe(true);
    expect(checkboxBefore.disabled).toBe(true);

    // Toggle zh -> en
    await act(async () => {
      setOpeningLocale("en");
    });

    const enTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Speaking retelling transcript input"]',
    )!;
    const enDuration = host.querySelector<HTMLInputElement>(
      'input[aria-label="Speaking duration in seconds"]',
    )!;
    expect(enTextarea.value).toBe(unsavedTranscript);
    expect(enDuration.value).toBe("68");
    expect(host.querySelector('[data-speaking-scaffold="true"]')).not.toBeNull();
    expect(host.textContent).toContain(
      "Scaffold cues revealed · This speaking attempt is locked as assisted practice and does not count toward mastery",
    );
    const checkboxEn = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkboxEn.checked).toBe(true);
    expect(checkboxEn.disabled).toBe(true);

    // Toggle en -> zh
    await act(async () => {
      setOpeningLocale("zh");
    });

    const restoredTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="口语复述记录输入框"]',
    )!;
    const restoredDuration = host.querySelector<HTMLInputElement>(
      'input[aria-label="口语作答时长秒数"]',
    )!;
    expect(restoredTextarea.value).toBe(unsavedTranscript);
    expect(restoredDuration.value).toBe("68");
    expect(host.textContent).toContain("生成口语反馈");
    expect(host.textContent).toContain("本轮目标活性搭配（来自写作二稿）");
    expect(host.querySelector('[data-speaking-scaffold="true"]')).not.toBeNull();
    const checkboxZh = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkboxZh.checked).toBe(true);
    expect(checkboxZh.disabled).toBe(true);
  });

  it("latches localized English speaking scaffold cues across reset and locale switches so copying them cannot earn independent mastery", async () => {
    setOpeningLocale("en");
    const onEvaluated = vi.fn();

    await act(async () => {
      root.render(
        createElement(IeltsSpeakingTransferCard, {
          verifiedWritingReceipt: IELTS_WRITING_SPEAKING_FIXTURE.draft2Receipt,
          onEvaluated,
        }),
      );
    });

    // Reveal the English scaffold cues
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-reveal-scaffold]")?.click();
    });
    const scaffoldItems = [
      ...host.querySelectorAll('[data-speaking-scaffold="true"] li span:last-child'),
    ].map((node) => node.textContent?.trim() ?? "");
    const displayedEnglishConcessionCue = scaffoldItems.find((text) =>
      text.includes("concession") || text.includes("suburban") || text.includes("feeder buses"),
    );
    expect(displayedEnglishConcessionCue).toBeTruthy();

    // Reset to start a fresh attempt, then paste the displayed English scaffold cue
    // into an otherwise qualifying original transcript.
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-reset-attempt]")?.click();
    });

    const enTextarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Speaking retelling transcript input"]',
    )!;
    const enDuration = host.querySelector<HTMLInputElement>(
      'input[aria-label="Speaking duration in seconds"]',
    )!;
    const copiedTranscript = `${INDEPENDENT_SPEAKING_TRANSCRIPT} ${displayedEnglishConcessionCue}`;

    await act(async () => {
      setNativeInputValue(enTextarea, copiedTranscript);
      setNativeInputValue(enDuration, "75");
    });

    // Toggle locale en -> zh -> en to verify tracking persists across locale switches
    await act(async () => {
      setOpeningLocale("zh");
    });
    await act(async () => {
      setOpeningLocale("en");
    });

    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.checked).toBe(true);
    expect(checkbox.disabled).toBe(true);

    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-speaking-evaluate]")?.click();
    });

    expect(onEvaluated).toHaveBeenCalledTimes(1);
    const receipt = onEvaluated.mock.calls[0]?.[0];
    expect(receipt?.assisted).toBe(true);
    expect(receipt?.epistemicStatus).toBe("practice_feedback");
    expect(receipt?.countsTowardMastery).toBe(false);
  });
});
