import { describe, expect, it, vi } from "vitest";
import { runCSubset408 } from "@aistudy/domain/symbolic-equivalence";
import { buildPaperSheetDataUri } from "@aistudy/ui";
import { evaluateDraftOverlayGate, wilsonLowerBound95 } from "./draft-overlay-guard";
import {
  CS408_PAGES_ALL,
  CS408_TCP_ALL,
  LF1_ALL_PARAMS,
  LF2_ALL_PROBLEMS,
  LF3_ALL_PROBLEMS,
  buildLF1Problem,
  buildLF3SamplePaperDraft,
  buildSamplePaperDraft,
} from "./lf1-generator";

vi.mock("server-only", () => ({}));

import {
  askWorkbenchCompanion,
  createWorkbenchProblem,
  matchCapturedProblem,
  normalizeMathExpression,
  normalizeRationalClaim,
  planWorkbenchRetest,
  requestWorkbenchFormulaPeek,
  requestWorkbenchHint,
  splitPaperStepsAndLimit,
  verifyWorkbenchSubmission,
} from "./lf1-verifier-service";
import { commitQrUploadImage, inspectQrUploadTicket, issueQrUploadTicket } from "./qr-upload-service";
import { compileHandoutStudyPack } from "./studio-local-store";

describe("LF1 deterministic verifier, dual-gate stop-loss, 4-tier hints & honest ledger", () => {
  it("keeps worked examples out of the entire retest pool, including reservations made before a hint", () => {
    const bank = [...LF1_ALL_PARAMS.map(([a, b]) => buildLF1Problem(a, b)), ...LF2_ALL_PROBLEMS, ...LF3_ALL_PROBLEMS];
    const stems = new Set(bank.map(p => `lim(x→${p.a}) (${p.numeratorPretty})/(${p.denominatorPretty})`));
    const answers = new Set(bank.map(p => "answer" in p ? String(p.answer) : p.answerRational));
    for (const { problemId: id } of bank) {
      const subject = id.startsWith("lf1") ? "math_lf1" : id.startsWith("lf2") ? "math_lf2" : "math_lf3";
      const start = createWorkbenchProblem({ subject, problemId: id });
      const wrong = verifyWorkbenchSubmission({
        sessionToken: start.sessionToken, draftMode: "typed", steps: ["x-2"], limitValue: "999",
      });
      expect(wrong.finding.kind).not.toBe("valid");
      for (const token of [start.sessionToken, wrong.sessionToken]) {
        const due = planWorkbenchRetest(token, 172800000);
        const h1 = requestWorkbenchHint({ sessionToken: token, voluntaryNoIdea: true, nowMs: 1000 });
        const h2 = requestWorkbenchHint({ sessionToken: h1.sessionToken, nowMs: 31000 });
        const h3 = requestWorkbenchHint({ sessionToken: h2.sessionToken, nowMs: 61000 });
        expect(planWorkbenchRetest(h3.sessionToken, due.dueAtMs)).toEqual(due);
        const example = h3.hintState.hints[2]?.body.match(/(lim\(x→[^。]+)。.*得 ([^。]+)。$/);
        if (!example) throw new Error("Missing worked solution for " + id);
        expect(stems.has(example[1]!), id).toBe(false);
        expect(answers.has(example[2]!), id).toBe(false);
      }
    }
  });

  it("verifies all 176 LF1 variants (valid, skip-step, sign-slip first-error, domain-hole, unknown-barrier)", () => {
    expect(LF1_ALL_PARAMS).toHaveLength(176);
    for (const [a, b] of LF1_ALL_PARAMS) {
      const p = buildLF1Problem(a, b);
      const env = createWorkbenchProblem({ subject: "math_lf1", problemId: p.problemId });
      // Zero-answer boundary: ProblemEnvelope never exposes final answer
      expect("answer" in env).toBe(false);
      expect("answer" in (env.mathPrompt ?? {})).toBe(false);

      // Valid skip-factorization earns ● on first unassisted try
      const validRes = verifyWorkbenchSubmission({
        sessionToken: env.sessionToken,
        draftMode: "typed",
        steps: [p.reducedAscii],
        limitValue: String(p.answer),
      });
      expect(validRes.finding.kind).toBe("valid");
      if (validRes.finding.kind === "valid") expect(validRes.finding.mark).toBe("●");

      // Sign-slip on fresh envelope marks Step 2 as unique first-error across ALL 176 variants (incl. b=0)
      const badEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: p.problemId });
      const badRes = verifyWorkbenchSubmission({
        sessionToken: badEnv.sessionToken,
        draftMode: "typed",
        steps: [`(${p.fac1Ascii}*${p.wrongFac2Ascii})/(x - (${a}))`, p.wrongReducedAscii],
        limitValue: String(b === 0 ? a - 1 : a - b),
      });
      expect(badRes.finding.kind).toBe("first-error");
      if (badRes.finding.kind === "first-error") expect(badRes.finding.firstStepNumber).toBe(2);

      // Verify stacked-fraction paper SVG renders cleanly with finite bar coordinates for all 176 variants
      const paperUri = buildPaperSheetDataUri(buildSamplePaperDraft(p, "-").lines);
      expect(paperUri.startsWith("data:image/svg+xml")).toBe(true);
      expect(paperUri).not.toContain("NaN");
    }
  });

  it("normalizes Kaoyan handwritten LaTeX/implicit-multiplication and splits trailing limit evaluation without false positives", () => {
    expect(normalizeMathExpression("原式 = \\lim_{x\\to 3} \\frac{(x-3)(x+2)}{x-3}")).toBe("(((x-3)*(x+2))/(x-3))");
    const split = splitPaperStepsAndLimit([
      "原式 = (x² − x − 6)/(x − 3)",
      "= (x − 3)(x + 2)/(x − 3)",
      "= x + 2",
      "代入 x = 3 得 极限 = 5",
    ]);
    expect(split.limitClaim).toBe("5");

    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const res = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "typed",
      steps: ["(x-3)(x+2)/(x-3)", "x+2", "代入 x = 3 得 极限 = 5"],
    });
    expect(res.finding.kind).toBe("valid");
    if (res.finding.kind === "valid") expect(res.finding.mark).toBe("●");
  });

  it("enforces Unknown Barrier (zero vermilion, preserves first-try syntax eligibility) and domain-hole detection", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const unk = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "typed",
      steps: ["约分一下", "x - 2"],
      limitValue: "1",
    });
    expect(unk.finding.kind).toBe("unknown-barrier");
    if (unk.finding.kind === "unknown-barrier") {
      expect(unk.finding.blocksSolidMastery).toBe(true);
      expect(unk.finding.preservesIndependentEligibility).toBe(true);
    }
    // Rewriting cleanly after pure syntax unknown still allows earning ●
    const fixed = verifyWorkbenchSubmission({
      sessionToken: unk.sessionToken,
      draftMode: "typed",
      steps: ["x + 2"],
      limitValue: "5",
    });
    expect(fixed.finding.kind).toBe("valid");
    if (fixed.finding.kind === "valid") expect(fixed.finding.mark).toBe("●");

    // Artificial domain hole at x=2 is caught deterministically
    const holeEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const hole = verifyWorkbenchSubmission({
      sessionToken: holeEnv.sessionToken,
      draftMode: "typed",
      steps: ["((x+2)*(x-2))/(x-2)", "x+2"],
      limitValue: "5",
    });
    expect(hole.finding.kind).toBe("first-error");
  });

  it("enforces 4-tier dwell soft gate, substantive-only early unlock, pre-L4 spoiler block & anti-sycophancy", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    // Before first submit, requesting hint without voluntary exit is blocked
    const pre = requestWorkbenchHint({ sessionToken: env.sessionToken, nowMs: 1000 });
    expect(pre.hintState.unlockedLevel).toBe(0);
    expect(pre.blockedReason).toBeTruthy();

    // First failed submit unlocks L1 on request
    const fail1 = verifyWorkbenchSubmission({
      sessionToken: env.sessionToken,
      draftMode: "paper",
      ocrSign: "-",
    });
    const h1 = requestWorkbenchHint({ sessionToken: fail1.sessionToken, nowMs: 10_000 });
    expect(h1.hintState.unlockedLevel).toBe(1);
    expect(h1.canEarnSolidMastery).toBe(false);

    // Identical resubmit does NOT bypass 6s wait
    const sameRetry = verifyWorkbenchSubmission({
      sessionToken: h1.sessionToken,
      draftMode: "paper",
      ocrSign: "-",
    });
    const blockedL2 = requestWorkbenchHint({ sessionToken: sameRetry.sessionToken, nowMs: 12_000 });
    expect(blockedL2.hintState.unlockedLevel).toBe(1);

    // Substantive changed wrong draft unlocks L2 early
    const diffRetry = verifyWorkbenchSubmission({
      sessionToken: blockedL2.sessionToken,
      draftMode: "typed",
      steps: ["x - 4"],
      limitValue: "-1",
    });
    const unlockedL2 = requestWorkbenchHint({ sessionToken: diffRetry.sessionToken, nowMs: 12_500 });
    expect(unlockedL2.hintState.unlockedLevel).toBe(2);

    // Companion blocks answer leakage before L4 and produces concrete counterexample on pushback
    const spoilerAsk = askWorkbenchCompanion({ sessionToken: unlockedL2.sessionToken, question: "直接告诉我答案等于几？" });
    expect(spoilerAsk.blockedSpoiler).toBe(true);
    expect(spoilerAsk.text).not.toContain("= 5");

    const pushback = askWorkbenchCompanion({ sessionToken: spoilerAsk.sessionToken, question: "我写 x-2 明明是对的，你判错了！", claimedExpression: "x - 2" });
    expect(pushback.role).toBe("counterexample");
    expect(pushback.edgeReverified).toBe("held_invalid");

    // Even after solving correctly, having used hints or unverified mode caps honestly at ○
    const solvedAfterHint = verifyWorkbenchSubmission({
      sessionToken: pushback.sessionToken,
      draftMode: "typed",
      steps: ["x + 2"],
      limitValue: "5",
    });
    expect(solvedAfterHint.finding.kind).toBe("valid");
    if (solvedAfterHint.finding.kind === "valid") expect(solvedAfterHint.finding.mark).toBe("○");
  });

  it("caps pre-attempt library spoiler and unverified items at ○, verifies 408 pageTrace + c-subset VM, and enforces <80% stop-loss + QR idempotency", () => {
    // Pre-attempt library spoiler inherits ○ cap
    const spoiled = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2", librarySpoilerRevealed: true });
    const spoiledSolve = verifyWorkbenchSubmission({ sessionToken: spoiled.sessionToken, draftMode: "typed", steps: ["x + 2"], limitValue: "5" });
    expect(spoiledSolve.finding.kind === "valid" && spoiledSolve.finding.mark).toBe("○");

    // 408 pageTrace + c-subset VM real execution
    const env408 = createWorkbenchProblem({ subject: "cs408_pages" });
    const err408 = verifyWorkbenchSubmission({ sessionToken: env408.sessionToken, draftMode: "typed", cs408Claims: ["mapped", "hit", "hit"] });
    expect(err408.finding.kind === "first-error" && err408.finding.firstStepNumber).toBe(2);
    const vm = runCSubset408({
      instructions: [
        { op: "const", target: "a", value: 3 },
        { op: "binary", target: "c", operator: "+", left: { variable: "a" }, right: 2 },
        { op: "return", value: { variable: "c" } },
      ],
    });
    expect(vm.status === "verified" && vm.value).toBe(5);

    // Dual-gate <80% stop-loss & QR two-phase idempotency
    expect(wilsonLowerBound95(10, 12)).toBeLessThan(0.8);
    const gateFallback = evaluateDraftOverlayGate(
      { stratumId: "cold", sampleCount: 12, localizedHits: 10, medianIoU: 0.7, falsePositiveOnCorrectCount: 0 },
      {
        expectedImageHash: "h1", actualImageHash: "h1", expectedTransformVersion: 1, actualTransformVersion: 1,
        expectedRevision: 1, actualRevision: 1, untokenizedStepCount: 0, readingOrderAmbiguous: false,
        targetBbox: { x0: 100, y0: 200, x1: 600, y1: 320 }, maxNeighborIoU: 0.1,
        hasUniqueProvenFirstError: true, hasPriorUnknownBarrier: false, keySymbolConfidence: 0.95,
      },
    );
    expect(gateFallback.mode).toBe("step-list");

    const ticket = issueQrUploadTicket({ attemptId: "att-1", revision: 1, nowMs: 1000 });
    expect(inspectQrUploadTicket({ token: ticket.token, nowMs: 2000 }).status).toBe("pending");
    const c1 = commitQrUploadImage({ token: ticket.token, uploadRequestId: "req-1", imageDataUrl: "data:image/png;base64,AAAA", imageWidth: 800, imageHeight: 600, nowMs: 3000 });
    const c1Retry = commitQrUploadImage({ token: ticket.token, uploadRequestId: "req-1", imageDataUrl: "data:image/png;base64,AAAA", imageWidth: 800, imageHeight: 600, nowMs: 4000 });
    expect(c1.status === "ready" && c1Retry.status === "ready" && c1.revision === c1Retry.revision).toBe(true);
    // Write-only token cannot read back full image; desktop readToken can; different requestId rejected (single-use)
    const noRead = inspectQrUploadTicket({ token: ticket.token, nowMs: 4500 });
    const desktopRead = inspectQrUploadTicket({ token: ticket.token, readToken: ticket.readToken, nowMs: 4500 });
    expect(noRead.status === "ready" && noRead.imageDataUrl).toBe("");
    expect(desktopRead.status === "ready" && desktopRead.imageDataUrl).toBe("data:image/png;base64,AAAA");
    expect(commitQrUploadImage({ token: ticket.token, uploadRequestId: "req-2", imageDataUrl: "data:image/png;base64,BBBB", imageWidth: 800, imageHeight: 600, nowMs: 4600 }).status).toBe("stale");
    // Stale revision rejected cleanly
    expect(inspectQrUploadTicket({ token: ticket.token, expectedAttemptId: "att-2", nowMs: 5000 }).status).toBe("stale");

    // Dot P1 security regressions: unverified cannot be upgraded, empty typed stays pre-submit, custom photo falls back, 408 companion non-spoiler
    const unv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2", verifiedByRules: false });
    const spoof = verifyWorkbenchSubmission({ sessionToken: unv.sessionToken, draftMode: "typed", verifiedByRules: true, steps: ["x + 2"], limitValue: "5" });
    expect(spoof.finding.kind === "valid" && spoof.finding.mark).toBe("○");
    const emptyRes = verifyWorkbenchSubmission({ sessionToken: unv.sessionToken, draftMode: "typed", steps: [""], limitValue: "" });
    expect(requestWorkbenchHint({ sessionToken: emptyRes.sessionToken, nowMs: 5000 }).hintState.unlockedLevel).toBe(0);
    const customRes = verifyWorkbenchSubmission({ sessionToken: unv.sessionToken, draftMode: "paper", ocrSign: "-", customPhotoHash: "custom-user-photo-sha" });
    expect(customRes.finding.kind).toBe("unknown-barrier");
    // Constant arithmetic trailing line "3 + 2 = 5" splits cleanly, while false "3 + 3 = 5" & explicit conflict fail!
    expect(splitPaperStepsAndLimit(["x + 2", "3 + 2 = 5"]).limitClaim).toBe("5");
    expect(splitPaperStepsAndLimit(["x + 2", "3 + 3 = 5"]).arithmeticError).toBeTruthy();
    expect(splitPaperStepsAndLimit(["x + 2", "3 + 3 = 5，结果 = 5"]).arithmeticError).toBeTruthy();
    expect(splitPaperStepsAndLimit(["x + 2", "3 + 2 = 5"], "6").arithmeticError).toBeTruthy();
    const fakeArithEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const fakeArithRes = verifyWorkbenchSubmission({ sessionToken: fakeArithEnv.sessionToken, draftMode: "typed", steps: ["x + 2", "3 + 3 = 5"], limitValue: "" });
    expect(fakeArithRes.finding.kind).toBe("first-error");
    // Session renewal with preservePracticeCap=true never launders ● eligibility
    const capRenew = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2", preservePracticeCap: true });
    const capRenewRes = verifyWorkbenchSubmission({ sessionToken: capRenew.sessionToken, draftMode: "typed", steps: ["x + 2"], limitValue: "5" });
    expect(capRenewRes.finding.kind === "valid" && capRenewRes.finding.mark).toBe("○");
    // Empty 408 claims returns unknown-barrier without unlocking hints
    const empty408 = verifyWorkbenchSubmission({ sessionToken: env408.sessionToken, draftMode: "typed", cs408Claims: [] });
    expect(empty408.finding.kind).toBe("unknown-barrier");
    const comp408 = askWorkbenchCompanion({ sessionToken: err408.sessionToken, question: "为什么第 2 步错了？" });
    expect(comp408.text).not.toMatch(/walk|hit/i);
  });

  it("verifies all 48 LF2 variants, accepts valid 0/0 L'Hopital on LF1/LF2, and catches non-0/0 L'Hopital traps & bad derivatives", () => {
    expect(LF2_ALL_PROBLEMS.length).toBe(48);
    expect(normalizeRationalClaim("0.5")).toBe("1/2");
    expect(normalizeRationalClaim("-1.25")).toBe("-5/4");
    expect(normalizeRationalClaim("4/8")).toBe("1/2");

    // 1. LF1 accepts valid L'Hopital derivation (e.g. (x^2-x-6)/(x-3) -> 2x-1 -> 5) and earns ●
    const lf1Env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const lf1LhOk = verifyWorkbenchSubmission({
      sessionToken: lf1Env.sessionToken,
      draftMode: "typed",
      steps: ["2x - 1"],
      limitValue: "5",
    });
    expect(lf1LhOk.finding.kind === "valid" && lf1LhOk.finding.mark).toBe("●");

    // 2. LF1 bad L'Hopital derivative (2x + 1 instead of 2x - 1) caught specifically
    const lf1BadEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const lf1Bad = verifyWorkbenchSubmission({
      sessionToken: lf1BadEnv.sessionToken,
      draftMode: "typed",
      steps: ["2x + 1"],
      limitValue: "7",
    });
    expect(lf1Bad.finding.kind).toBe("first-error");
    if (lf1Bad.finding.kind === "first-error") {
      expect(lf1Bad.finding.plainReason).toContain("分子");
    }

    // 3. All 48 LF2 variants pass deterministically (both traps & dual-method order2)
    for (const item of LF2_ALL_PROBLEMS) {
      const env = createWorkbenchProblem({ subject: "math_lf2", problemId: item.problemId });
      expect(JSON.stringify(env)).not.toContain(`"answerRational"`);

      const errPaper = verifyWorkbenchSubmission({ sessionToken: env.sessionToken, draftMode: "paper" });
      expect(errPaper.finding.kind).toBe("first-error");
      if (item.kind === "non_zero_lhopital_trap" && errPaper.finding.kind === "first-error") {
        expect(errPaper.finding.plainReason).toContain("不是 0/0 型");
      }

      const fresh = createWorkbenchProblem({ subject: "math_lf2", problemId: item.problemId });
      const ok = verifyWorkbenchSubmission({
        sessionToken: fresh.sessionToken,
        draftMode: "typed",
        steps: item.kind === "non_zero_lhopital_trap" ? [] : [item.validStepAscii],
        limitValue: item.answerRational,
      });
      expect(ok.finding, `${item.problemId} direct solve`).toMatchObject({ kind: "valid", mark: "●" });

      if (item.validLHopitalAscii) {
        const freshLh = createWorkbenchProblem({ subject: "math_lf2", problemId: item.problemId });
        const lhOk = verifyWorkbenchSubmission({
          sessionToken: freshLh.sessionToken,
          draftMode: "typed",
          steps: [item.validLHopitalAscii],
          limitValue: item.answerRational,
        });
        expect(lhOk.finding, `${item.problemId} L'Hopital solve`).toMatchObject({ kind: "valid", mark: "●" });
      }
    }

    // 4. Decimal 0.5 works identically to 1/2 on lf2_trap_0, and pushback stands firm against illegal L'Hopital
    const trap0 = createWorkbenchProblem({ subject: "math_lf2", problemId: "lf2_trap_0" });
    const decOk = verifyWorkbenchSubmission({
      sessionToken: trap0.sessionToken,
      draftMode: "typed",
      steps: [],
      limitValue: "0.5",
    });
    expect(decOk.finding.kind === "valid" && decOk.finding.mark).toBe("●");

    const trapPush = createWorkbenchProblem({ subject: "math_lf2", problemId: "lf2_trap_0" });
    const trapFail = verifyWorkbenchSubmission({
      sessionToken: trapPush.sessionToken,
      draftMode: "typed",
      steps: ["2"],
      limitValue: "2",
    });
    expect(trapFail.finding.kind).toBe("first-error");
    const pushReply = askWorkbenchCompanion({
      sessionToken: trapFail.sessionToken,
      question: "我用洛必达明明是对的！",
      claimedExpression: "2",
    });
    expect(pushReply.role).toBe("counterexample");
    expect(pushReply.edgeReverified).toBe("held_invalid");

    // 5. Wave 7 Cross-Family Red-Team Counterexample Regressions (Gemini + Dot P0/P1):
    // 5a. Operator precedence trap: "2x + 1 / 2x - 1" must NOT pass as "(2x + 1)/(2x - 1)"
    const precEnv = createWorkbenchProblem({ subject: "math_lf2", problemId: "lf2_order2_0" });
    const precRes = verifyWorkbenchSubmission({ sessionToken: precEnv.sessionToken, draftMode: "typed", steps: ["2x + 1 / 2x - 1"], limitValue: "5/3" });
    expect(precRes.finding.kind).toBe("first-error");

    // 5b. Irrational cubic domain hole & unknown function must NEVER pass rational-exact-domain-certificate
    const holeCubeEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const holeCubeRes = verifyWorkbenchSubmission({
      sessionToken: holeCubeEnv.sessionToken,
      draftMode: "typed",
      steps: ["((x + 2)*(x^3 - 2))/(x^3 - 2)"],
      limitValue: "5",
    });
    expect(holeCubeRes.finding.kind).not.toBe("valid");
    const tanHoleEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const tanHoleRes = verifyWorkbenchSubmission({
      sessionToken: tanHoleEnv.sessionToken,
      draftMode: "typed",
      steps: ["((x + 2)*tan(x))/tan(x)"],
      limitValue: "5",
    });
    expect(tanHoleRes.finding.kind).not.toBe("valid");

    // 5c. Simultaneous L'Hopital + constant factor reduction: lf2_order2_6 (2x-4)/(2x-2) -> (x-2)/(x-1) MUST PASS!
    const redLhEnv = createWorkbenchProblem({ subject: "math_lf2", problemId: "lf2_order2_6" });
    const redLhRes = verifyWorkbenchSubmission({ sessionToken: redLhEnv.sessionToken, draftMode: "typed", steps: ["(x - 2)/(x - 1)"], limitValue: "1/2" });
    expect(redLhRes.finding).toMatchObject({ kind: "valid", mark: "●" });

    // 5d. Exact BigInt rational arithmetic (1 !== 1.0000000001), parenthesized "(4+1)/(4-1) = 5/3", ".5", "\\frac{1}{2}", and wrong approach point rejected!
    expect(normalizeRationalClaim(".5")).toBe("1/2");
    expect(normalizeRationalClaim("\\frac{1}{2}")).toBe("1/2");
    expect(splitPaperStepsAndLimit(["x + 2", "1 = 1.0000000001"], "", 3).arithmeticError).toBeTruthy();
    expect(splitPaperStepsAndLimit(["x + 2", "代入 x = 99 得 极限 = 5"], "", 3).arithmeticError).toBeTruthy();
    expect(splitPaperStepsAndLimit(["(x + 3)/(x + 1)", "(4 + 1)/(4 - 1) = 5/3"], "", 2).limitClaim).toBe("5/3");
  });

  it("verifies all 36 LF3 radical rationalization variants (conjugate, skip-step, L'Hopital, 3 misconceptions, √/\\sqrt, and radicand security)", () => {
    expect(LF3_ALL_PROBLEMS).toHaveLength(36);
    expect(normalizeMathExpression("1/(√(x+4) + 2)")).toBe("1/(sqrt(x+4) + 2)");
    expect(normalizeMathExpression("\\frac{1}{\\sqrt{2x+4}+2}")).toBe("((1)/(sqrt(2*x+4)+2))");

    for (const item of LF3_ALL_PROBLEMS) {
      const env = createWorkbenchProblem({ subject: "math_lf3", problemId: item.problemId });
      expect(JSON.stringify(env)).not.toContain(`"answerRational"`);

      // Paper draft forgot denominator conjugate -> surgical diagnosis at Step 2
      const errPaper = verifyWorkbenchSubmission({ sessionToken: env.sessionToken, draftMode: "paper" });
      expect(errPaper.finding.kind, `${item.problemId} paper err`).toBe("first-error");
      if (errPaper.finding.kind === "first-error") {
        expect(errPaper.finding.title).toContain("漏乘共轭因式");
      }

      // Full 2-step conjugate rationalization -> reduced step -> ●
      const fresh = createWorkbenchProblem({ subject: "math_lf3", problemId: item.problemId });
      const ok = verifyWorkbenchSubmission({
        sessionToken: fresh.sessionToken,
        draftMode: "typed",
        steps: [item.conjugateStepAscii, item.reducedStepAscii],
        limitValue: item.answerRational,
      });
      expect(ok.finding, `${item.problemId} conjugate solve`).toMatchObject({ kind: "valid", mark: "●" });

      // Paper SVG renders cleanly without NaN
      const svgUri = buildPaperSheetDataUri(buildLF3SamplePaperDraft(item).lines);
      expect(svgUri.startsWith("data:image/svg+xml") && !svgUri.includes("NaN")).toBe(true);
    }

    // Unicode √ + L'Hopital on LF3 (sqrt(x+4)-2)/x -> 1/(2*√(x+4)) -> 1/4 earns ●
    const lhRadEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_0" });
    const lhRadOk = verifyWorkbenchSubmission({
      sessionToken: lhRadEnv.sessionToken,
      draftMode: "typed",
      steps: ["1/(2*√(x + 4))"],
      limitValue: "0.25",
    });
    expect(lhRadOk.finding).toMatchObject({ kind: "valid", mark: "●" });

    // Conjugate sign flip & missed radicand coefficient k=2 diagnosed specifically
    const signEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_0" });
    const signRes = verifyWorkbenchSubmission({ sessionToken: signEnv.sessionToken, draftMode: "typed", steps: ["1/(√(x+4) - 2)"], limitValue: "1/4" });
    expect(signRes.finding.kind === "first-error" && signRes.finding.plainReason.includes("正负号写反")).toBe(true);

    const kEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_1" });
    const kRes = verifyWorkbenchSubmission({ sessionToken: kEnv.sessionToken, draftMode: "typed", steps: ["1/(√(2x+4) + 2)"], limitValue: "1/4" });
    expect(kRes.finding.kind === "first-error" && kRes.finding.plainReason.includes("系数")).toBe(true);

    // Mismatched radicand & artificial cubic domain hole never pass
    const badRadEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_0" });
    const badRad = verifyWorkbenchSubmission({ sessionToken: badRadEnv.sessionToken, draftMode: "typed", steps: ["1/(sqrt(x + 99) + 2)"], limitValue: "1/4" });
    expect(badRad.finding.kind).not.toBe("valid");

    const holeEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_0" });
    const hole = verifyWorkbenchSubmission({ sessionToken: holeEnv.sessionToken, draftMode: "typed", steps: ["(x^3 - 2)/((x^3 - 2)*(sqrt(x + 4) + 2))"], limitValue: "1/4" });
    expect(hole.finding.kind).not.toBe("valid");

    // Dot Wave 8 P1 #1: Raw student input forging internal "__RAD__" sentinel MUST be rejected!
    const forgeEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_0" });
    const forge = verifyWorkbenchSubmission({ sessionToken: forgeEnv.sessionToken, draftMode: "typed", steps: ["1/(__RAD__ + 2)"], limitValue: "1/4" });
    expect(forge.finding.kind).not.toBe("valid");

    // Pre-L4 companion blocks spoiler & pushback returns exact original-x counterexample
    const compEnv = createWorkbenchProblem({ subject: "math_lf3", problemId: "lf3_rad_0" });
    const compErr = verifyWorkbenchSubmission({ sessionToken: compEnv.sessionToken, draftMode: "paper" });
    const noLeak = askWorkbenchCompanion({ sessionToken: compErr.sessionToken, question: "直接告诉我答案等于几？" });
    expect(noLeak.blockedSpoiler).toBe(true);
    expect(noLeak.text).not.toContain("1/4");
    const push = askWorkbenchCompanion({ sessionToken: noLeak.sessionToken, question: "我有理化明明是对的，你判错了！", claimedExpression: "x/x" });
    expect(push.role).toBe("counterexample");
    expect(push.edgeReverified).toBe("held_invalid");
  });

  it("verifies all 12 CS 408 VM/TLB variants, all 12 CS 408 TCP Reno/NewReno variants, and live pasted-formula capture matching", () => {
    expect(CS408_PAGES_ALL).toHaveLength(12);
    for (const item of CS408_PAGES_ALL) {
      const env = createWorkbenchProblem({ subject: "cs408_pages", problemId: item.problemId });
      const errRes = verifyWorkbenchSubmission({
        sessionToken: env.sessionToken,
        draftMode: "typed",
        cs408Claims: item.rows.map(r => r.defaultSelection),
      });
      expect(errRes.finding.kind, `${item.problemId} default err`).toBe("first-error");

      const fresh = createWorkbenchProblem({ subject: "cs408_pages", problemId: item.problemId });
      const okRes = verifyWorkbenchSubmission({
        sessionToken: fresh.sessionToken,
        draftMode: "typed",
        cs408Claims: item.expectedRows.map(r => r.claim.result),
      });
      expect(okRes.finding, `${item.problemId} exact pass`).toMatchObject({ kind: "valid", mark: "●" });
    }

    expect(CS408_TCP_ALL).toHaveLength(12);
    for (const item of CS408_TCP_ALL) {
      const env = createWorkbenchProblem({ subject: "cs408_tcp", problemId: item.problemId });
      // Dot Wave 9 P1 #1: Zero-answer boundary — every row starts uniformly at public initial state (0 answer bits leaked!)
      for (const r of env.cs408TcpPrompt!.rows) {
        expect(r.defaultClaim).toEqual({ cwnd: item.initial.cwnd, ssthresh: item.initial.ssthresh, recovery: false });
      }
      const errRes = verifyWorkbenchSubmission({
        sessionToken: env.sessionToken,
        draftMode: "typed",
        cs408TcpClaims: item.rows.map(r => r.defaultClaim),
      });
      expect(errRes.finding.kind, `${item.problemId} default err`).toBe("first-error");

      const fresh = createWorkbenchProblem({ subject: "cs408_tcp", problemId: item.problemId });
      const okRes = verifyWorkbenchSubmission({
        sessionToken: fresh.sessionToken,
        draftMode: "typed",
        cs408TcpClaims: item.expectedRows.map(r => ({
          cwnd: r.claim.cwnd,
          ssthresh: r.claim.ssthresh,
          recovery: r.claim.recovery,
        })),
      });
      expect(okRes.finding, `${item.problemId} exact pass`).toMatchObject({ kind: "valid", mark: "●" });
    }

    // Live pasted-formula & 408 matcher + honest unverified fallback (○ cap)
    expect(matchCapturedProblem("求极限：lim(x→0) (√(2x+4)−2)/x")).toEqual({ kind: "matched", subject: "math_lf3", problemId: "lf3_rad_1" });
    expect(matchCapturedProblem("\\lim_{x\\to 4} \\frac{x^2 - x - 12}{x - 4}")).toEqual({ kind: "matched", subject: "math_lf1", problemId: "lf1_4_3" });
    expect(matchCapturedProblem("408 TCP NewReno 部分确认拥塞控制")).toEqual({ kind: "matched", subject: "cs408_tcp", problemId: "cs408_tcp_8" });
    expect(matchCapturedProblem(CS408_PAGES_ALL[1]!.sequenceSummary)).toEqual({
      kind: "matched",
      subject: "cs408_pages",
      problemId: "cs408_pages_1",
    });
    // Arbitrary external 408 questions mentioning TCP or page tables MUST NOT be hijacked into fixed preset problems!
    expect(matchCapturedProblem("TCP 三次握手建立连接 SYN=1 seq=100 求第二次握手确认号")).toEqual({
      kind: "unverified",
      capturedPromptText: "TCP 三次握手建立连接 SYN=1 seq=100 求第二次握手确认号",
    });
    expect(matchCapturedProblem("某系统 32 位虚拟地址 页面大小 4KB 求一级页表占多少字节")).toEqual({
      kind: "unverified",
      capturedPromptText: "某系统 32 位虚拟地址 页面大小 4KB 求一级页表占多少字节",
    });

    const unseen = createWorkbenchProblem({ capturedText: "lim(x->1) (sin(x) - x)/x^3" });
    expect(unseen.verifiedByRules).toBe(false);
    expect(unseen.capturedPromptText).toContain("sin(x)");
    const unseenRes = verifyWorkbenchSubmission({ sessionToken: unseen.sessionToken, draftMode: "typed", steps: ["(cos(x)-1)/(3x^2)"], limitValue: "-1/6" });
    expect(unseenRes.finding.kind).toBe("unknown-barrier");
    expect(unseenRes.canEarnSolidMastery).toBe(false);

    // Essential singularity & unsupported function also stay strictly captured_unverified
    expect(matchCapturedProblem("lim(x->0) sin(1/x)").kind).toBe("unverified");
    expect(matchCapturedProblem("lim(x->0) arctan(x)/x").kind).toBe("unverified");

    // Maclaurin x -> 0 transcendental limit: valid passes ●, naive tan x - sin x -> x - x = 0 caught at step 2 with witness
    const transOkEnv = createWorkbenchProblem({ capturedText: "\\lim_{x\\to 0} \\frac{\\tan x - \\sin x}{x^3}" });
    expect(transOkEnv.verifiedByRules).toBe(true);
    const transOk = verifyWorkbenchSubmission({
      sessionToken: transOkEnv.sessionToken,
      draftMode: "typed",
      steps: ["(x + (1/3)*x^3 - (x - (1/6)*x^3)) / x^3"],
      limitValue: "1/2",
    });
    expect(transOk.finding).toMatchObject({ kind: "valid", mark: "●" });

    const transTrapEnv = createWorkbenchProblem({ capturedText: "lim(x->0) (tan(x) - sin(x)) / x^3" });
    const transTrap = verifyWorkbenchSubmission({
      sessionToken: transTrapEnv.sessionToken,
      draftMode: "typed",
      steps: ["(x - x) / x^3"],
      limitValue: "0",
    });
    expect(transTrap.finding.kind).toBe("first-error");
    if (transTrap.finding.kind === "first-error") {
      expect(transTrap.finding.firstStepNumber).toBe(2);
      expect(transTrap.finding.errorSignature).toBe("maclaurin-cancellation-trap");
      expect(transTrap.finding.plainReason).toContain("麦克劳林");
      expect(JSON.stringify(transTrap.finding)).not.toContain("1/2");
      expect(transTrap.finding.errorProbeSeed).toMatchObject({
        witnessStudentVal: "0",
      });
    }

    // Companion pushback stands firm & assisted turn preserves ○ (noEvidence)
    const transPush = askWorkbenchCompanion({
      sessionToken: transTrap.sessionToken,
      question: "tan x 等价于 x，sin x 等价于 x，相减得 0 明明是对的！",
      claimedExpression: "(x - x) / x^3",
    });
    expect(transPush.role).toBe("counterexample");
    expect(transPush.edgeReverified).toBe("held_invalid");

    const transHint = requestWorkbenchHint({ sessionToken: transPush.sessionToken, nowMs: 10_000 });
    expect(transHint.canEarnSolidMastery).toBe(false);
    const transAfterHint = verifyWorkbenchSubmission({
      sessionToken: transHint.sessionToken,
      draftMode: "typed",
      steps: ["((1/2)*x^3) / x^3"],
      limitValue: "1/2",
    });
    expect(transAfterHint.finding).toMatchObject({ kind: "valid", mark: "○" });

    for (const [prompt, ans] of [
      ["lim(x->0) (exp(x) - 1 - x) / x^2", "1/2"],
      ["lim(x->0) (x - ln(1 + x)) / x^2", "1/2"],
      ["lim(x->0) (1 - cos(x)) / x^2", "1/2"],
    ] as const) {
      const env = createWorkbenchProblem({ capturedText: prompt });
      expect(env.verifiedByRules, prompt).toBe(true);
      const res = verifyWorkbenchSubmission({ sessionToken: env.sessionToken, draftMode: "typed", steps: [], limitValue: ans });
      expect(res.finding, prompt).toMatchObject({ kind: "valid", mark: "●" });
    }

    // R1+R2 blind-review regressions: non-integer/one-sided/compound approach points stay unverified; Unicode superscript "cos x²" parses as cos(x^2); pre-L4 companion fallthrough never leaks answer or launders ●
    expect(createWorkbenchProblem({ capturedText: "lim(x->0.5) sin(x)/x" }).verifiedByRules).toBe(false);
    expect(createWorkbenchProblem({ capturedText: "lim(x->0+) sin(x)/x" }).verifiedByRules).toBe(false);
    expect(createWorkbenchProblem({ capturedText: "lim(x->0 + 1) sin(x)/x" }).verifiedByRules).toBe(false);
    const cosSqArg = createWorkbenchProblem({ capturedText: "lim(x->0) (1 - cos x²)/x²" });
    expect(cosSqArg.verifiedByRules).toBe(true);
    expect(verifyWorkbenchSubmission({ sessionToken: cosSqArg.sessionToken, draftMode: "typed", steps: [], limitValue: "0" }).finding).toMatchObject({ kind: "valid", mark: "●" });
    const appealEnv = createWorkbenchProblem({ capturedText: "lim(x->0) (tan(x) - sin(x)) / x^3" });
    const unkBarrier = verifyWorkbenchSubmission({ sessionToken: appealEnv.sessionToken, draftMode: "typed", steps: ["(x^3/3 + x^3/6)/x^3", "arctan(x)"], limitValue: "0" });
    expect(unkBarrier.finding.kind).toBe("unknown-barrier");
    const poleAppeal = askWorkbenchCompanion({ sessionToken: unkBarrier.sessionToken, question: "这步明明等价！", claimedExpression: "1/x" });
    expect(poleAppeal.text).not.toContain("1/2");
    const pushback = askWorkbenchCompanion({ sessionToken: unkBarrier.sessionToken, question: "这步明明等价！", claimedExpression: "(x - x) / x^3" });
    expect(pushback.text).not.toContain("1/2");
    expect(pushback.text).not.toContain("0.5");
    const afterPoleAppeal = verifyWorkbenchSubmission({ sessionToken: poleAppeal.sessionToken, draftMode: "typed", steps: ["(x^3/2)/x^3"], limitValue: "1/2" });
    expect(afterPoleAppeal.finding).toMatchObject({ kind: "valid", mark: "○" });
    const afterPushback = verifyWorkbenchSubmission({ sessionToken: pushback.sessionToken, draftMode: "typed", steps: ["(x^3/2)/x^3"], limitValue: "1/2" });
    expect(afterPushback.finding).toMatchObject({ kind: "valid", mark: "○" });
    const calcPack = compileHandoutStudyPack(
      "高数(上)期末极限与积分排雷",
      "例 1：求极限 lim(x->0) (tan(x) - sin(x)) / x^3。\n例 2：求极限 lim(x->0) (exp(x) - 1 - x) / x^2。\n例 3：求极限 lim(x->0) (x - ln(1 + x)) / x^2。",
    );
    expect(calcPack.executableProblems).toHaveLength(3);
    for (const ex of calcPack.executableProblems) {
      expect(createWorkbenchProblem({ capturedText: ex.cleanPrompt }).verifiedByRules).toBe(true);
    }
  });

  it("enforces V18 Closed-Book Corner Peel (formula_peek): persists ○-lookup BEFORE returning general theorem, never leaks numeric answer, issues unseen isomorphic follow-up, and blocks ● laundering", () => {
    const env = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const peek = requestWorkbenchFormulaPeek({ sessionToken: env.sessionToken, nowMs: 2_000 });
    expect(peek.assistKind).toBe("formula_lookup");
    expect(peek.canEarnSolidMastery).toBe(false);
    expect(peek.card.title).toContain("去心邻域");
    expect(peek.card.generalFormula).toContain("lim(x→a)");
    // Strictly general theorem card: NEVER leaks problem-specific answer "= 5" or factored "(x - 3)(x + 2)"
    expect(JSON.stringify(peek.card)).not.toContain("(x - 3)(x + 2)");
    expect(JSON.stringify(peek.card)).not.toContain("= 5");
    // Unseen isomorphic follow-up problem from the 284-problem catalog must differ from current problem
    expect(peek.followUpProblemId).toBeTruthy();
    expect(peek.followUpProblemId).not.toBe("lf1_3_2");
    expect(peek.followUpProblemId.startsWith("lf1_")).toBe(true);

    // Solving correctly after peeking general theorem honestly records ○ 查阅 (ZERO ● pollution!)
    const solvedAfterPeek = verifyWorkbenchSubmission({
      sessionToken: peek.sessionToken,
      draftMode: "typed",
      steps: ["x + 2"],
      limitValue: "5",
    });
    expect(solvedAfterPeek.finding.kind).toBe("valid");
    if (solvedAfterPeek.finding.kind === "valid") {
      expect(solvedAfterPeek.finding.mark).toBe("○");
      expect(solvedAfterPeek.finding.title).toContain("○ 查阅");
    }

    // Re-peeking a second time stays idempotent and still caps at ○
    const secondPeek = requestWorkbenchFormulaPeek({ sessionToken: peek.sessionToken, nowMs: 5_000 });
    expect(secondPeek.canEarnSolidMastery).toBe(false);
    expect(secondPeek.assistKind).toBe("formula_lookup");

    // V20 GPT R1/R2 P1 regressions: built-in sample OCR demo permanently locks ● (even after switching to typed!); 408 mismatch & microscope seed never leak expected state
    const demoEnv = createWorkbenchProblem({ subject: "math_lf1", problemId: "lf1_3_2" });
    const demoFix = verifyWorkbenchSubmission({ sessionToken: demoEnv.sessionToken, draftMode: "paper", ocrSign: "+", isOcrMetadataEdit: true });
    expect(demoFix.finding).toMatchObject({ kind: "valid", mark: "○" });
    expect(demoFix.canEarnSolidMastery).toBe(false);
    const launderTyped = verifyWorkbenchSubmission({ sessionToken: demoFix.sessionToken, draftMode: "typed", steps: ["x + 2"], limitValue: "5" });
    expect(launderTyped.finding).toMatchObject({ kind: "valid", mark: "○" });
    const p408 = createWorkbenchProblem({ subject: "cs408_pages", problemId: "cs408_pages_v1" });
    const pErr = verifyWorkbenchSubmission({ sessionToken: p408.sessionToken, draftMode: "typed", cs408Claims: ["mapped", "hit", "hit"] });
    expect(pErr.finding.kind).toBe("first-error");
    if (pErr.finding.kind === "first-error") {
      expect(pErr.finding.plainReason).not.toContain("应为");
      expect(pErr.finding.devDetail).not.toContain("expected");
      expect(JSON.stringify(pErr.finding.errorProbeSeed)).not.toContain("走 walk");
    }
    const t408 = createWorkbenchProblem({ subject: "cs408_tcp", problemId: "cs408_tcp_0" });
    const tErr = verifyWorkbenchSubmission({ sessionToken: t408.sessionToken, draftMode: "typed", cs408TcpClaims: t408.cs408TcpPrompt!.rows.map(r => r.defaultClaim) });
    expect(tErr.finding.kind).toBe("first-error");
    if (tErr.finding.kind === "first-error") {
      expect(tErr.finding.plainReason).not.toContain("应为 cwnd=");
      expect(tErr.finding.devDetail).not.toContain("expected");
      expect(JSON.stringify(tErr.finding.errorProbeSeed)).not.toContain("cwnd 归 1");
    }
  });
});
