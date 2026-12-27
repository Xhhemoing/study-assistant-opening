import { describe, expect, it } from "vitest";
import { projectClientSafeStudyPack, studyPackIRSchema } from "@aistudy/contracts";
import { KAOYAN_LIMIT_GOLD_PACK } from "./catalog";
import {
  evaluatePackAttempt,
  guardVerifierDispute,
  isInterleaveSetUnlocked,
  routeFromAnchorOutcome,
  scheduleNextRetest,
} from "./engine";

describe("StudyPackIR v2 · Kaoyan Limit Flagship Pack", () => {
  it("validates 14-unit / 110-item v2 pack across all 4 interaction modalities", () => {
    const parsed = studyPackIRSchema.parse(KAOYAN_LIMIT_GOLD_PACK);
    expect(parsed.manifest.irVersion).toBe(2);
    expect(parsed.manifest.decisionCompass).toHaveLength(4);
    expect(parsed.units).toHaveLength(14);
    expect(parsed.microPatches).toHaveLength(8);
    expect(parsed.misconceptions).toHaveLength(11);
    expect(Object.keys(parsed.sealedAnswers)).toHaveLength(110);
  });

  it("physically strips sealedAnswers, distractorMap, and expectedSympy in client projection", () => {
    const view = projectClientSafeStudyPack(KAOYAN_LIMIT_GOLD_PACK);
    expect("sealedAnswers" in view).toBe(false);
    expect(Object.keys(view.revealedAnswers)).toHaveLength(0);
    const u09Anchor = view.units.find((u) => u.id === "U09")!.anchorProbe;
    expect("distractorMap" in u09Anchor).toBe(false);
    expect("expectedSympy" in u09Anchor.verifier).toBe(false);
    expect("sympyExpr" in u09Anchor.verifier).toBe(false);
    expect(view.microPatches.every((p) => p.microCheck.revealed === null)).toBe(true);
  });

  it("blocks blind-guess fast_skip via antiGuessProbe and revives faded_practice for strategy slips", () => {
    const canon = KAOYAN_LIMIT_GOLD_PACK.sealedAnswers["U02_ANCHOR"]!.canonicalOptionId!;
    const agAns = KAOYAN_LIMIT_GOLD_PACK.sealedAnswers["U02_ANCHOR"]!.antiGuessAnswerIdx!;

    // Correct MCQ alone requires 10s anti-guess check before skipping basics
    expect(routeFromAnchorOutcome(KAOYAN_LIMIT_GOLD_PACK, "U02", { selectedOptionId: canon }).mode).toBe("verify_anti_guess");
    // Failing anti-guess routes to faded_practice instead of fast_skip
    expect(
      routeFromAnchorOutcome(KAOYAN_LIMIT_GOLD_PACK, "U02", {
        selectedOptionId: canon,
        antiGuessSelectedIdx: agAns === 0 ? 1 : 0,
      }).mode,
    ).toBe("faded_practice");
    // Passing both unlocks fast_skip
    const fast = routeFromAnchorOutcome(KAOYAN_LIMIT_GOLD_PACK, "U02", {
      selectedOptionId: canon,
      antiGuessSelectedIdx: agAns,
    });
    expect(fast.mode).toBe("fast_skip");
    expect(fast.collapsedBlocks).toEqual(["microPatch", "worked"]);

    // Strategy slip (distractor without patchId) routes straight to faded_practice, NOT novice micro-patch
    const u02Anchor = KAOYAN_LIMIT_GOLD_PACK.units.find((u) => u.id === "U02")!.anchorProbe;
    const strategyOpt = Object.entries(u02Anchor.distractorMap).find(([, d]) => !d.patchId)![0];
    expect(routeFromAnchorOutcome(KAOYAN_LIMIT_GOLD_PACK, "U02", { selectedOptionId: strategyOpt }).mode).toBe("faded_practice");

    // Elementary gap distractor (with patchId) routes to remediate_patch
    const patchOpt = Object.entries(u02Anchor.distractorMap).find(([, d]) => Boolean(d.patchId))![0];
    expect(routeFromAnchorOutcome(KAOYAN_LIMIT_GOLD_PACK, "U02", { selectedOptionId: patchOpt }).mode).toBe("remediate_patch");
  });

  it("grades free_expr, step_cloze, spot_flaw, and requireStrategyFirst accurately", () => {
    // free_expr numeric/symbolic equivalence
    const freeOk = evaluatePackAttempt(KAOYAN_LIMIT_GOLD_PACK, {
      itemId: "U02_VARIANT_7D",
      submittedExpr: "0.5",
      hintsUsed: 0,
      workedExposed: false,
      microPatchExposed: false,
      hoursSinceFirstSeen: 30,
    });
    expect(freeOk.correct).toBe(true);
    expect(freeOk.visualState).toBe("solid_badge");
    const submit = (submittedExpr: string) => evaluatePackAttempt(KAOYAN_LIMIT_GOLD_PACK, {
      itemId: "U02_VARIANT_7D", hintsUsed: 0, workedExposed: false, microPatchExposed: false, hoursSinceFirstSeen: 30, submittedExpr,
    });
    expect(submit("1 1/22")).toMatchObject({ correct: false, masteryImpact: "incorrect_diagnostic" });
    expect(submit("11 / 22").correct).toBe(true);

    // step_cloze requires intermediate slot match
    const clozeOk = evaluatePackAttempt(KAOYAN_LIMIT_GOLD_PACK, {
      itemId: "U06_FADED",
      submittedSlots: { s1: "-2x^2", s2: "-2e^2" },
      hintsUsed: 0,
      workedExposed: false,
      microPatchExposed: false,
    });
    expect(clozeOk.correct).toBe(true);
    expect(clozeOk.interactionKind).toBe("step_cloze");

    // spot_flaw verifies exact faulty step index and misconception
    const flawOk = evaluatePackAttempt(KAOYAN_LIMIT_GOLD_PACK, {
      itemId: "U10_VARIANT_3D",
      selectedFlawStepIndex: 1,
      selectedMisconceptionId: "M03",
      hintsUsed: 0,
      workedExposed: false,
      microPatchExposed: false,
      hoursSinceFirstSeen: 48,
    });
    expect(flawOk.correct).toBe(true);
    expect(flawOk.visualState).toBe("solid_badge");

    // requireStrategyFirst fails when numerical value is right but strategy choice is wrong
    const badStrat = evaluatePackAttempt(KAOYAN_LIMIT_GOLD_PACK, {
      itemId: "IS03_Q1",
      selectedStrategyId: "S_ONE_TO_INF",
      submittedExpr: "1",
      hintsUsed: 0,
      workedExposed: false,
      microPatchExposed: false,
    });
    expect(badStrat.strategyCorrect).toBe(false);
    expect(badStrat.correct).toBe(false);
  });

  it("prevents same-day solid_badge inflation, supports cram_sprint compression, and locks V1 disputes", () => {
    // Same-day (<24h) unassisted variant pass -> hollow_ring only
    const sameDay = evaluatePackAttempt(KAOYAN_LIMIT_GOLD_PACK, {
      itemId: "U06_VARIANT_1D",
      submittedExpr: "-2*e^(-2)",
      hintsUsed: 0,
      workedExposed: false,
      microPatchExposed: false,
      hoursSinceFirstSeen: 2,
    });
    expect(sameDay.correct).toBe(true);
    expect(sameDay.visualState).toBe("hollow_ring");

    // Cram sprint compresses intervals and unlocks mixed exam sets immediately
    const now = "2026-12-09T00:00:00.000Z";
    expect(scheduleNextRetest("anchor", true, now, { mode: "cram_sprint" }).intervalDays).toBe(0.25);
    expect(scheduleNextRetest("variant_7d", true, now, { mode: "cram_sprint", daysToExam: 10 }).intervalDays).toBeLessThanOrEqual(4);
    expect(isInterleaveSetUnlocked(KAOYAN_LIMIT_GOLD_PACK, "IS03_MIXED_EXAM_SIM", new Set(), { cramSprint: true }).unlocked).toBe(true);

    // Anti-sycophancy lock on V1 vs honest V3
    expect(guardVerifierDispute(KAOYAN_LIMIT_GOLD_PACK, "U02_ANCHOR", "我觉得等于 0").canOverturnByDialogue).toBe(false);
    expect(guardVerifierDispute(KAOYAN_LIMIT_GOLD_PACK, "U10_TRAP_130", "可以用两次洛必达吗").locked).toBe(false);
  });
});
