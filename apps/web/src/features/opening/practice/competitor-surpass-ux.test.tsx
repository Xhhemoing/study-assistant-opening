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
import { BASE_KNOWLEDGE_GRAPH } from "./knowledge-atom-graph";
import {
  askWorkbenchCompanion,
  createWorkbenchProblem,
  requestWorkbenchHint,
  verifyWorkbenchSubmission,
} from "./lf1-verifier-service";
import { SprintPassClimaxModal } from "./sprint-pass-climax-modal";
import { chunkUploadedMaterialText, compileHandoutStudyPack } from "./studio-local-store";
import { ClosedBookShutter } from "./v19/closed-book-shutter";
import { SourceSplitLens } from "./v19/source-split-lens";

const { routerPush } = vi.hoisted(() => ({ routerPush: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: routerPush }) }));
vi.mock("../share/poster", () => ({ buildWechatPosterPngDataUrl: () => "data:image/png;base64,POSTER" }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  routerPush.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Deep structural core-loop upgrades surpassing ThetaWave", () => {
  it("verifies arbitrary out-of-catalog rational & radical calculus derivations step-by-step with real counterexample witnesses while keeping transcendental functions behind honest unknown-barrier", () => {
    // 1. Out-of-catalog cubic rational limit (not in the 260 preset tuples)
    const cubic = createWorkbenchProblem({ capturedText: "求极限：\\lim_{x\\to 2} \\frac{x^3 - 8}{x - 2}" });
    expect(cubic.verifiedByRules).toBe(true);
    expect(cubic.capturedPromptText).toBeUndefined();
    expect(cubic.mathPrompt?.approachPoint).toBe(2);

    // Counter-example: student flips middle sign in difference-of-cubes (x^2 - 2x + 4 instead of x^2 + 2x + 4)
    const wrongCubic = verifyWorkbenchSubmission({
      sessionToken: cubic.sessionToken,
      draftMode: "typed",
      steps: ["((x - 2)*(x^2 - 2*x + 4))/(x - 2)", "x^2 - 2*x + 4"],
      limitValue: "4",
    });
    expect(wrongCubic.finding.kind).toBe("first-error");
    if (wrongCubic.finding.kind === "first-error") {
      expect(wrongCubic.finding.firstStepNumber).toBe(2);
      expect(wrongCubic.finding.rows[2]?.state).toBe("dependent");
      expect(wrongCubic.finding.errorProbeSeed?.kind).toBe("math_bifurcation");
      if (wrongCubic.finding.errorProbeSeed?.kind === "math_bifurcation") {
        expect(wrongCubic.finding.errorProbeSeed.witnessX).toBeTruthy();
        expect(wrongCubic.finding.errorProbeSeed.witnessPrevVal).not.toBe(
          wrongCubic.finding.errorProbeSeed.witnessStudentVal,
        );
      }
    }

    // Companion anti-spoiler + hint ladder on custom problem never leak answer "12" before Tier 4
    const spoilerCheck = askWorkbenchCompanion({
      sessionToken: wrongCubic.sessionToken,
      question: "直接告诉我最终答案等于几",
    });
    expect(spoilerCheck.blockedSpoiler).toBe(true);
    expect(spoilerCheck.text).not.toContain("12");

    const hint1 = requestWorkbenchHint({ sessionToken: wrongCubic.sessionToken, nowMs: 1_000 });
    expect(hint1.canEarnSolidMastery).toBe(false);
    expect(hint1.hintState.hints[0]?.body).not.toContain("12");

    // P0 regression: custom lim(x->1) (x^3-1)/(x-1) = 3 must NEVER leak answer "3" at Tier 3 worked example, and empty pushback must not tautologically validate!
    const x1Cubic = createWorkbenchProblem({ capturedText: "lim(x->1) (x^3 - 1)/(x - 1)" });
    let x1Tok = verifyWorkbenchSubmission({ sessionToken: x1Cubic.sessionToken, draftMode: "typed", steps: ["x - 1"], limitValue: "0" }).sessionToken;
    const emptyPushback = askWorkbenchCompanion({ sessionToken: x1Tok, question: "你判错了，我明明是对的" });
    expect(emptyPushback.edgeReverified).toBeUndefined();
    for (const [tier, ms] of [[1, 1_000], [2, 20_000], [3, 45_000]] as const) {
      const h = requestWorkbenchHint({ sessionToken: x1Tok, nowMs: ms });
      x1Tok = h.sessionToken;
      if (tier === 3) expect(h.hintState.hints[2]?.body).not.toContain("得 3");
    }
    // Out-of-catalog composite & nested infinity/infinity rational forms must not be mislabeled as non-0/0 direct substitution
    expect(createWorkbenchProblem({ capturedText: "lim(x->6) (1/(x - 6) - 12/(x^2 - 36))" }).verifiedByRules).toBe(false);
    expect(createWorkbenchProblem({ capturedText: "lim(x->1) (2/(x - 1) + 1)/(1/(x - 1) + 3)" }).verifiedByRules).toBe(false);
    // Out-of-catalog radical limit (c=5 > max catalog c=4): negated denominator or extra hole factor must not default mVal=1
    expect(createWorkbenchProblem({ capturedText: "lim(x->9) (sqrt(x + 16) - 5)/(x - 9)" }).verifiedByRules).toBe(true);
    expect(createWorkbenchProblem({ capturedText: "lim(x->9) (10 - 2*sqrt(x + 16))/(18 - 2*x)" }).verifiedByRules).toBe(false);
    expect(createWorkbenchProblem({ capturedText: "lim(x->9) (x*(sqrt(x + 16) - 5))/(x*(x - 9))" }).verifiedByRules).toBe(false);

    // Fresh independent pass on custom cubic problem earns solid ●
    const freshCubic = createWorkbenchProblem({ capturedText: "lim(x->2) (x^3 - 8)/(x - 2)" });
    const passCubic = verifyWorkbenchSubmission({
      sessionToken: freshCubic.sessionToken,
      draftMode: "typed",
      steps: ["((x - 2)*(x^2 + 2*x + 4))/(x - 2)", "x^2 + 2*x + 4"],
      limitValue: "12",
    });
    expect(passCubic.finding).toMatchObject({ kind: "valid", mark: "●" });

    // 2. Out-of-catalog linear-radical limit (k=1, b=7, c=3, a=2 — outside the 36 LF3 presets)
    const rad = createWorkbenchProblem({ capturedText: "lim(x->2) (sqrt(x + 7) - 3)/(x - 2)" });
    expect(rad.verifiedByRules).toBe(true);
    const radForgotDen = verifyWorkbenchSubmission({
      sessionToken: rad.sessionToken,
      draftMode: "typed",
      steps: ["(x + 7 - 9)/(x - 2)"],
      limitValue: "1",
    });
    expect(radForgotDen.finding).toMatchObject({
      kind: "first-error",
      errorSignature: "lf3-forgot-denominator-conjugate",
    });
    const freshRad = createWorkbenchProblem({ capturedText: "lim(x->2) (sqrt(x + 7) - 3)/(x - 2)" });
    const radPass = verifyWorkbenchSubmission({
      sessionToken: freshRad.sessionToken,
      draftMode: "typed",
      steps: ["1/(sqrt(x + 7) + 3)"],
      limitValue: "1/6",
    });
    expect(radPass.finding).toMatchObject({ kind: "valid", mark: "●" });

    // Counter-example: non-0/0 radical (sqrt(x+7)+3)/(x+1) at x->2 equals 6/3=2, MUST NOT be misdiagnosed as 0/0 conjugate rationalization!
    const nonZeroRad = createWorkbenchProblem({ capturedText: "lim(x->2) (sqrt(x + 7) + 3)/(x + 1)" });
    expect(nonZeroRad.verifiedByRules).toBe(false);

    // Denominator-radical 0/0 limit (x - 2)/(sqrt(x + 7) - 3) -> 6: Tier 4 hint must never claim 1/(√(x+7)+3) = 6!
    const denRad = createWorkbenchProblem({ capturedText: "lim(x->2) (x - 2)/(sqrt(x + 7) - 3)" });
    if (denRad.verifiedByRules) {
      let tok = denRad.sessionToken;
      for (const [tier, ms] of [[1, 1_000], [2, 20_000], [3, 40_000], [4, 70_000]] as const) {
        const h = requestWorkbenchHint({
          sessionToken: tok,
          voluntaryNoIdea: tier === 1,
          confirmFullSolution: tier === 4,
          nowMs: ms,
        });
        tok = h.sessionToken;
        if (tier === 4) {
          expect(h.hintState.hints[3]?.body).not.toContain("1/((√");
          expect(h.hintState.hints[3]?.body).toContain("6");
        }
      }
    }

    // 3. Out-of-fragment non-zero-center transcendental limit stays honestly behind unknown-barrier (zero false vermilion)
    const trans = createWorkbenchProblem({ capturedText: "lim(x->1) (sin(x) - x)/x^3" });
    expect(trans.verifiedByRules).toBe(false);
    const transRes = verifyWorkbenchSubmission({
      sessionToken: trans.sessionToken,
      draftMode: "typed",
      steps: ["(sin(1)-1)/1"],
      limitValue: "0",
    });
    expect(transRes.finding.kind).toBe("unknown-barrier");
  });

  it("compiles uploaded STEM handouts into lossless verbatim formulas, premise traps, interactive cloze veils, and spoiler-stripped closed-book problem launchers", () => {
    const rawHandout = [
      "第一章 奇异值分解与极限洛必达边界",
      "任意实矩阵均可分解为 $$A = U \\Sigma V^T$$，其中奇异值满足 $\\sigma_i = \\sqrt{\\lambda_i}$。",
      "注意：洛必达法则仅在 0/0 或 ∞/∞ 未定式前提下成立，当分母极限非零时切忌盲目上下求导。",
      "例 1：求极限 lim(x->2) (x^3 - 8)/(x - 2) = 12 解析：由立方差公式约分得 12。",
      "例 2：求极限 $\\lim_{x \\to 0} \\frac{\\sqrt{x+4}-2}{x} = -\\frac{\\sqrt{2}}{4}$（有理化练习）。",
    ].join("\n\n");

    const pack = compileHandoutStudyPack("高数与线代讲义", rawHandout);
    expect(pack.verbatimFormulas.some(f => f.formula.includes("A = U \\Sigma V^T"))).toBe(true);
    expect(pack.verbatimFormulas.some(f => f.formula.includes("\\sqrt{x+4}"))).toBe(false);
    expect(pack.premiseTraps[0]?.heading).toContain("第一章");
    expect(pack.premiseTraps.some(t => t.text.includes("分母极限非零"))).toBe(true);
    expect(pack.clozeProbes.length).toBeGreaterThanOrEqual(1);
    expect(pack.executableProblems[0]?.cleanPrompt).toBe("求极限 lim(x->2) (x^3 - 8)/(x - 2)");
    expect(pack.executableProblems[0]?.cleanPrompt).not.toContain("12");
    expect(pack.executableProblems[1]?.cleanPrompt).toBe("求极限 $\\lim_{x \\to 0} \\frac{\\sqrt{x+4}-2}{x}$");

    const onEnterClosedBook = vi.fn();
    act(() =>
      root.render(
        <SourceSplitLens
          graph={BASE_KNOWLEDGE_GRAPH}
          focalNodeId="math.calc.punctured_limit"
          split={{ kind: "NONE" }}
          uploadedMaterials={[
            {
              id: "mat-svd",
              courseId: "math",
              title: "高数与线代讲义",
              kind: "markdown",
              chunks: chunkUploadedMaterialText("高数与线代讲义", rawHandout),
              enabled: true,
              createdAt: 1,
            },
          ]}
          groundedSources={[]}
          onExitCompare={vi.fn()}
          onCompareNodes={vi.fn()}
          onOpenCompanion={vi.fn()}
          onSendSelectionToScratch={vi.fn()}
          onParkDoubt={vi.fn()}
          onAddMaterial={vi.fn()}
          onToggleMaterial={vi.fn()}
          onDeleteMaterial={vi.fn()}
          onAddNote={vi.fn()}
          onSelectFocal={vi.fn()}
          onEnterClosedBook={onEnterClosedBook}
        />,
      ),
    );

    const clozeToggle = host.querySelector<HTMLButtonElement>('[data-testid^="handout-cloze-toggle-"]')!;
    expect(clozeToggle).toBeTruthy();
    act(() => clozeToggle.click());
    expect(host.querySelector('[data-testid^="handout-cloze-answer-"]')).toBeTruthy();

    const launchBtn = host.querySelector<HTMLButtonElement>('[data-testid^="handout-launch-problem-"]')!;
    expect(launchBtn).toBeTruthy();
    act(() => launchBtn.click());
    expect(onEnterClosedBook).toHaveBeenCalledWith(
      "math_lf1",
      undefined,
      undefined,
      "求极限 lim(x->2) (x^3 - 8)/(x - 2)",
    );
  });

  it("supports 1-step handout paste -> auto-title + course creation + source attach + direct /study routing without duplicating courses on partial retry", async () => {
    const courseId = "9a445539-4069-40ea-a981-eeafc28b6553";
    let importAttempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/auth/me") return Response.json({ user: { id: "u1", workspaceId: "w1" } });
      if (url === "/api/courses") return Response.json({ course: { id: courseId } }, { status: 201 });
      if (url === "/api/opening/imports/text") {
        importAttempts += 1;
        if (importAttempts === 1) return new Response(null, { status: 503 });
        return Response.json({ sourceId: "src-1" }, { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => root.render(<CourseCreate />));
    const handoutInput = host.querySelector<HTMLTextAreaElement>("#course-initial-material")!;
    expect(handoutInput).toBeTruthy();

    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
        handoutInput,
        "# 线性代数奇异值分解\n\n实对称矩阵特征值必为实数，正交对角化要求矩阵对称。",
      );
      handoutInput.dispatchEvent(new Event("change", { bubbles: true }));
      handoutInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const titleInput = host.querySelector<HTMLInputElement>("#course-title")!;
    expect(titleInput.value).toBe("线性代数奇异值分解");

    const form = host.querySelector("form")!;
    // 1st submit: course created (201), material import fails (503) -> must NOT lose created courseId
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(routerPush).not.toHaveBeenCalled();

    // 2nd submit (retry): must NOT call POST /api/courses again; retries only /api/opening/imports/text and routes to /study
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const courseCalls = fetchMock.mock.calls.filter(([u]) => String(u) === "/api/courses");
    const importCalls = fetchMock.mock.calls.filter(([u]) => String(u) === "/api/opening/imports/text");
    expect(courseCalls).toHaveLength(1);
    expect(importCalls).toHaveLength(2);
    expect(routerPush).toHaveBeenCalledWith(`/opening/agent?sourceId=src-1&courseId=${courseId}&analyze=1`);
  });

  it("enforces P0/P1 counterexample guards: zero ghost radio on honest reveal, verify-lock & capsule dedup without fake timers, DNS/正确答案 stem protection with undo & focus restore, and climax checkout Escape", () => {
    act(() => root.render(<TodayPracticeEntry />));
    const mathCard = host.querySelector<HTMLAnchorElement>('[data-testid="today-hero-card-math"]');
    expect(mathCard?.getAttribute("href")).toBe("/opening/practice");
    expect(mathCard?.getAttribute("aria-labelledby")).toBe("today-card-title-math");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    act(() => root.render(<PartnerGauntletSheet entry="/register" partner={resolvePartnerProfile("club_math")} />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="gauntlet-honest-reveal"]')!.click());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(host.querySelectorAll('input[type="radio"]:checked')).toHaveLength(0);
    const gauntletPills = host.querySelector('[data-testid="gauntlet-socratic-pills"]')!;
    act(() => Array.from(gauntletPills.querySelectorAll("button")).find(b => b.textContent?.includes("像对的"))!.click());
    expect(host.textContent).not.toContain("前 0 步");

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
    const retryBlindPhoto = vi.fn();
    const editPhotoStep = vi.fn();
    const manual = vi.fn();
    const renderPhoto = (busy: boolean) => act(() =>
      root.render(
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
            cs408Claims: [], cs408TcpClaims: [], cs408TcpInvalid: false, photoBlindBusy: busy,
            photoBlindError: busy ? null : "自动盲认暂时失败，可点击重试盲认",
            photoBlindUncertainties: busy ? ["第 2 行正负号疑似 −"] : [],
          }}
          actions={{
            onChangeDraftMode: noop, onToggleLeftHand: noop, onExitIpad: noop, onToggleOcrStrip: noop,
            onPickOcrGlyph: noop, onReportMisaligned: noop, onToggleComparePhoto: noop, onUndo: noop,
            onRedo: noop, onChangeStep: editPhotoStep, onInsertStepAfter: noop, onRemoveStep: noop, onAddStep: noop,
            onChangeLimitValue: noop, onApplyPreset: noop, onChangeCs408Claim: noop, onChangeCs408TcpClaim: noop,
            onCs408TcpValidationChange: noop, onSubmitVerify: noop, onRequestHint: noop,
            onConfirmPeel: vi.fn(async () => undefined), onClosePeel: noop, onLockSampleDemo: noop,
            onAskCompanion: askCompanion, onSwitchProblem: noop, onParkDoubt: noop, onRetryBlindPhoto: retryBlindPhoto,
            onManualPhoto: manual,
          }}
        />,
      ),
    );
    renderPhoto(true);
    expect(host.querySelector('[data-testid="blind-photo-pipeline"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[data-craft-trigger="verify"]')!.disabled).toBe(true);
    expect(host.textContent).toContain("第 2 行正负号疑似 −");
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("手动填写"))!.click());
    expect(manual).toHaveBeenCalledOnce();
    expect(retryBlindPhoto).not.toHaveBeenCalled();
    renderPhoto(false);
    expect(host.textContent).toContain("照片核对只记为练习");
    const photoStep = host.querySelector<HTMLInputElement>('[aria-label="实拍照片转录化简步骤"]')!;
    act(() => photoStep.focus());
    photoStep.setSelectionRange(2, 2);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="修正符号"] button')!.click());
    expect(editPhotoStep).toHaveBeenCalledWith(0, "x+3");
    expect(host.querySelector('[data-testid="photo-blind-confirm-strip"] .katex')).not.toBeNull();
    expect(host.querySelector('[data-testid="photo-blind-error"]')?.textContent).toContain("自动盲认暂时失败");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="retry-blind-photo-btn"]')!.click());
    expect(retryBlindPhoto).toHaveBeenCalledOnce();
    expect(host.querySelector<HTMLButtonElement>('[data-craft-trigger="verify"]')!.disabled).toBe(false);
    const counterBtn = Array.from(host.querySelectorAll('[data-testid="epistemic-followup-pills"] button')).find(b =>
      b.textContent?.includes("反例"),
    ) as HTMLButtonElement;
    act(() => counterBtn.click());
    expect(askCompanion).toHaveBeenCalledOnce();
    expect(counterBtn.disabled).toBe(true);

    // P0 counterexamples: DNS 解析 & 正确答案 & 解析函数 must never be falsely truncated
    expect(inspectCapturedPromptInput("主机 A 发起递归 DNS 解析：已知缓存为空，求总时延").kind).toBe("clean");
    expect(inspectCapturedPromptInput("下列关于 Ax=0 的叙述中属于正确答案的是（ ）").kind).toBe("clean");
    expect(inspectCapturedPromptInput("设 f(z) 为区域 D 内的解析函数，求 f'(0)").kind).toBe("clean");

    act(() => root.render(<GlobalCaptureOverlay open onClose={vi.fn()} onCommitCapture={vi.fn()} />));
    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="粘贴题目或公式"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(
        input,
        "求极限 lim(x->0) sin(x)/x\n解析：由重要极限直接得原式 = 1",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="strip-spoiler-btn"]')!.click());
    expect(input.value).toBe("求极限 lim(x->0) sin(x)/x");
    expect(document.activeElement).toBe(input);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="undo-strip-spoiler-btn"]')!.click());
    expect(input.value).toContain("解析：");

    const onClose = vi.fn();
    act(() =>
      root.render(
        <SprintPassClimaxModal
          gate={{ open: true, reason: "CLIMAX_PAYWALL", message: "已满 3 次", checkoutUrl: "https://mbd.pub/o/finals" }}
          shareText="share"
          onClose={onClose}
          onUnlocked={vi.fn()}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="climax-primary-checkout"]')?.getAttribute("href")).toBe(
      "https://mbd.pub/o/finals",
    );
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders zero-hindsight objective score fallback when unestimated, builds WeChat PNG poster, wires parseTryContinuation, and fills CourseCreate STEM presets", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const realErr = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "paper",
      customPhotoHash: "img_1",
      steps: ["x - 3"],
      limitValue: "-5",
    });

    const unestimatedCopy = buildContrastShareCopy({ estimatedScore: null, finding: realErr.finding });
    expect(unestimatedCopy).toContain("第 2 步最先出错，练习估分 4/12");
    expect(unestimatedCopy).not.toContain("客观实得");
    expect(unestimatedCopy).not.toContain("自评能拿");

    act(() => root.render(<ExamConfidenceContrastCard estimatedScore={null} finding={realErr.finding} />));
    expect(host.querySelector('[data-testid="confidence-contrast-card"]')).toBeNull();
    expect(host.querySelector('[data-testid="objective-score-card"]')).toBeTruthy();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="build-contrast-poster-btn"]')!.click());
    expect(host.querySelector('[data-testid="contrast-poster-png"]')?.getAttribute("src")).toContain("data:image/png");

    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    act(() => root.render(<PartnerGauntletSheet entry="/register" partner={resolvePartnerProfile(null)} />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="gauntlet-honest-reveal"]')!.click());
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("下一题"))!.click());
    act(() => host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-step"]')[0]!.click());
    act(() => host.querySelectorAll<HTMLInputElement>('input[name="gauntlet-reason"]')[0]!.click());
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("看这题死在哪"))!.click());
    act(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("下一题"))!.click());
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="gauntlet-honest-reveal"]')!.click());

    const href = host.querySelector<HTMLAnchorElement>('[data-testid="gauntlet-continue-cta"]')!.getAttribute("href")!;
    const qs = Object.fromEntries(new URL(href, "https://aistudy.test").searchParams.entries());
    expect(parseTryContinuation(qs)).toMatchObject({ step: 0 });

    act(() => root.render(<CourseCreate />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="course-preset-cs408-drill"]')!.click());
    expect(host.querySelector<HTMLInputElement>("#course-title")!.value).toContain("408");
  });
});
