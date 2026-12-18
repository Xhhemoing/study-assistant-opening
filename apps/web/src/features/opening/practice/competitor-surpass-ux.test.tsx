// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CourseCreate } from "../courses/course-create";
import { TodayPracticeEntry } from "../planning/today-practice-entry";
import { parseTryContinuation } from "../public-try/continuation";
import { PartnerGauntletSheet } from "../public-try/partner-gauntlet-sheet";
import { resolvePartnerProfile } from "../public-try/partner-cohort";
import { ExamConfidenceContrastCard, buildContrastShareCopy } from "./exam-confidence-contrast";
import { GlobalCaptureOverlay, inspectCapturedPromptInput } from "./global-capture-overlay";
import { createWorkbenchProblem, verifyWorkbenchSubmission } from "./lf1-verifier-service";
import { SprintPassClimaxModal } from "./sprint-pass-climax-modal";
import { ClosedBookShutter } from "./v19/closed-book-shutter";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../share/poster", () => ({ buildWechatPosterPngDataUrl: () => "data:image/png;base64,POSTER" }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Wave 1 UX upgrades absorbing & surpassing ThetaWave", () => {
  it("renders 3 accessible TransitionLink STEM cards on Today", () => {
    act(() => root.render(<TodayPracticeEntry />));
    const mathCard = host.querySelector<HTMLAnchorElement>('[data-testid="today-hero-card-math"]');
    const cs408Card = host.querySelector<HTMLAnchorElement>('[data-testid="today-hero-card-cs408"]');
    expect(mathCard?.getAttribute("href")).toBe("/opening/practice");
    expect(mathCard?.getAttribute("aria-labelledby")).toBe("today-card-title-math");
    expect(cs408Card?.getAttribute("href")).toBe("/opening/practice?discipline=cs408");
  });

  it("reveals broken step honestly without ghost radio selection or cohort pollution", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    act(() => root.render(<PartnerGauntletSheet entry="/register" partner={resolvePartnerProfile("club_math")} />));

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="gauntlet-honest-reveal"]')!.click());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(host.querySelectorAll('input[type="radio"]:checked')).toHaveLength(0);

    const pills = host.querySelector('[data-testid="gauntlet-socratic-pills"]')!;
    const lureBtn = Array.from(pills.querySelectorAll("button")).find(b => b.textContent?.includes("像对的"))!;
    act(() => lureBtn.click());
    expect(host.textContent).not.toContain("前 0 步");
  });

  it("runs exact 4-stage blind pipeline, locks verify while busy, and deduplicates Socratic capsules", () => {
    vi.useFakeTimers();
    const askCompanion = vi.fn();
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const realErr = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "paper",
      customPhotoHash: "img_1",
      steps: ["x - 3"],
      limitValue: "-5",
    });
    const noop = vi.fn();
    act(() => root.render(
      <ClosedBookShutter
        suppressPrimary={false}
        attempt={{
          problem: env, loadingProblem: false, isOffline: false, systemError: null, verifiedByRules: true,
          submitting: false, canEarnSolid: false, assistKind: "none",
          hintState: { unlockedLevel: 0, hints: [], earliestNextUnlockAt: null, dwellMs: 0 },
          hintBusy: false, hintBlockedReason: null, cornerPeeling: false, peekCard: null,
          pendingFollowUpProblemId: null, companionFeedback: null, finding: realErr.finding,
        }}
        draft={{
          draftMode: "paper", ipadInkMode: false, leftHand: false, paperImageUrl: "data:image/png;base64,AA==",
          customPhoto: { url: "data:image/png;base64,AA==", width: 400, height: 300, sha256: "img_1" },
          samplePaperLines: [], ocrSign: "-", ocrStripOpen: false, showComparePhoto: false,
          restoredDraftNotice: false, typedSteps: ["x-3"], limitValue: "-5", canUndo: false, canRedo: false,
          cs408Claims: [], cs408TcpClaims: [], cs408TcpInvalid: false, photoBlindBusy: true,
        }}
        actions={{
          onChangeDraftMode: noop, onToggleLeftHand: noop, onExitIpad: noop, onToggleOcrStrip: noop,
          onPickOcrGlyph: noop, onReportMisaligned: noop, onToggleComparePhoto: noop, onUndo: noop,
          onRedo: noop, onChangeStep: noop, onInsertStepAfter: noop, onRemoveStep: noop, onAddStep: noop,
          onChangeLimitValue: noop, onApplyPreset: noop, onChangeCs408Claim: noop, onChangeCs408TcpClaim: noop,
          onCs408TcpValidationChange: noop, onSubmitVerify: noop, onRequestHint: noop,
          onConfirmPeel: vi.fn(async () => undefined), onClosePeel: noop, onLockSampleDemo: noop,
          onAskCompanion: askCompanion, onSwitchProblem: noop, onParkDoubt: noop,
        }}
      />,
    ));

    expect(host.querySelector<HTMLButtonElement>('[data-craft-trigger="verify"]')!.disabled).toBe(true);
    act(() => vi.advanceTimersByTime(2400));
    expect(host.querySelectorAll('[data-stage-done="true"]')).toHaveLength(2);

    const counterBtn = Array.from(host.querySelectorAll('[data-testid="epistemic-followup-pills"] button')).find(b =>
      b.textContent?.includes("反例"),
    ) as HTMLButtonElement;
    act(() => counterBtn.click());
    expect(askCompanion).toHaveBeenCalledOnce();
    expect(counterBtn.disabled).toBe(true);
  });

  it("strips genuine spoiler tails with undo & focus restore while protecting DNS 解析 and 正确答案 stems", () => {
    expect(inspectCapturedPromptInput("主机 A 发起递归 DNS 解析：已知缓存为空，求总时延").kind).toBe("clean");
    expect(inspectCapturedPromptInput("下列关于 Ax=0 的叙述中属于正确答案的是（ ）").kind).toBe("clean");

    act(() => root.render(<GlobalCaptureOverlay open onClose={vi.fn()} onCommitCapture={vi.fn()} />));
    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴题目或公式"]')!;
    const setVal = (val: string) => act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(input, val);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    setVal("求极限 lim(x->0) sin(x)/x\n解析：由重要极限直接得原式 = 1");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="strip-spoiler-btn"]')!.click());
    expect(input.value).toBe("求极限 lim(x->0) sin(x)/x");
    expect(document.activeElement).toBe(input);

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="undo-strip-spoiler-btn"]')!.click());
    expect(input.value).toContain("解析：");
  });

  it("elevates primary checkout CTA and supports Escape dismissal in SprintPassClimaxModal", () => {
    const onClose = vi.fn();
    act(() => root.render(
      <SprintPassClimaxModal
        gate={{ open: true, reason: "CLIMAX_PAYWALL", message: "已满 3 次", checkoutUrl: "https://mbd.pub/o/finals" }}
        shareText="share"
        onClose={onClose}
        onUnlocked={vi.fn()}
      />,
    ));
    expect(host.querySelector('[data-testid="climax-primary-checkout"]')?.getAttribute("href")).toBe("https://mbd.pub/o/finals");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders zero-hindsight objective score fallback when unestimated and lazily builds WeChat PNG poster", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const realErr = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "paper",
      customPhotoHash: "img_1",
      steps: ["x - 3"],
      limitValue: "-5",
    });

    const unestimatedCopy = buildContrastShareCopy({ estimatedScore: null, finding: realErr.finding });
    expect(unestimatedCopy).toContain("客观实得");
    expect(unestimatedCopy).not.toContain("自评能拿");

    act(() => root.render(<ExamConfidenceContrastCard estimatedScore={null} finding={realErr.finding} />));
    expect(host.querySelector('[data-testid="confidence-contrast-card"]')).toBeNull();
    expect(host.querySelector('[data-testid="objective-score-card"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="contrast-poster-png"]')).toBeNull();

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="build-contrast-poster-btn"]')!.click());
    expect(host.querySelector('[data-testid="contrast-poster-png"]')?.getAttribute("src")).toContain("data:image/png");
  });

  it("wires valid parseTryContinuation href ignoring honestSkipped -1 sentinel and fills CourseCreate STEM presets", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    act(() => root.render(<PartnerGauntletSheet entry="/register" partner={resolvePartnerProfile(null)} />));

    // Q1: honest skip (step = -1)
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="gauntlet-honest-reveal"]')!.click());
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("下一题"))!.click());
    // Q2: real selection
    act(() => host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-step"]')[0]!.click());
    act(() => host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-reason"]')[0]!.click());
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("看这题死在哪"))!.click());
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("下一题"))!.click());
    // Q3: honest skip
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="gauntlet-honest-reveal"]')!.click());

    const href = host.querySelector<HTMLAnchorElement>('[data-testid="gauntlet-continue-cta"]')!.getAttribute("href")!;
    const qs = Object.fromEntries(new URL(href, "https://aistudy.test").searchParams.entries());
    expect(parseTryContinuation(qs)).toMatchObject({ step: 0 });

    act(() => root.render(<CourseCreate opening />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="course-preset-cs408-drill"]')!.click());
    expect(host.querySelector<HTMLInputElement>("#course-title")!.value).toContain("408");
    expect(host.querySelector<HTMLTextAreaElement>("#course-description")!.value).toContain("页表");
  });
});
