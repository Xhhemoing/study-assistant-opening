import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSkillBelief, updateBeliefWithEvidence } from "@aistudy/domain";
import { CS408_PAGES_ALL, LF2_ALL_PROBLEMS } from "../../apps/web/src/features/opening/practice/lf1-generator";
import {
  createWorkbenchProblem, extractVerifiedLedgerFact, requestWorkbenchHint, verifyWorkbenchSubmission,
} from "../../apps/web/src/features/opening/practice/lf1-verifier-service";
import {
  signWorkbenchState, verifyWorkbenchState,
} from "../../apps/web/src/features/opening/practice/workbench-session-token";
import {
  createInitialLoopState, enqueueRetestHookFromLookup, recordMasteryResult,
} from "../../apps/web/src/features/opening/practice/workbench-local-store";
import { createWorkbenchLedgerStore } from "../../apps/web/src/features/opening/practice/workbench-ledger-service";
import type { Cs408PageOutcome, VerifyWorkbenchResponse } from "../../apps/web/src/features/opening/practice/workbench-contract";

type Answer = { limitValue: string; steps?: string[] } | { cs408Claims: Cs408PageOutcome[] };
type Task = {
  subject: "math_lf2" | "cs408_pages";
  problemId: string;
  correct: Answer;
};
type Mistake = Task & {
  wrong: Answer;
  step: number;
  focus: "denominator" | "residency" | "mapping" | null;
};

// Keep the transfer answers independent of the generator and outside the intervention pool.
const transfers: Task[] = [
  { subject: "math_lf2", problemId: "lf2_trap_2", correct: { limitValue: "4/3" } },
  { subject: "cs408_pages", problemId: "cs408_pages_5",
    correct: { cs408Claims: ["mapped", "mapped", "mapped", "walk", "walk", "hit", "walk", "walk"] } },
];

function* mistakes(): Generator<Mistake> {
  const reserved = new Set(transfers.map(t => t.problemId));
  for (const p of LF2_ALL_PROBLEMS) {
    if (reserved.has(p.problemId) || !p.lhopitalTrapRational) continue;
    const task = { subject: "math_lf2" as const, problemId: p.problemId, correct: { limitValue: p.answerRational }, step: 2 };
    const limitValue = p.lhopitalTrapRational;
    yield { ...task, wrong: { steps: [p.wrongSampleStepAscii], limitValue }, focus: "denominator" };
    // A wrong number alone is insufficient to diagnose differentiation.
    yield { ...task, wrong: { limitValue }, focus: null };
  }
  for (const p of CS408_PAGES_ALL) {
    if (reserved.has(p.problemId)) continue;
    const claims = p.expectedRows.map(row => row.claim.result);
    for (const [i, row] of p.expectedRows.entries()) {
      if (row.event.kind !== "read") continue;
      // Flip one decision only. hit <-> fault changes both decisions and is ambiguous.
      for (const choice of ["walk", "hit", "fault"] as const) {
        if (choice === claims[i]) continue;
        const pair = [claims[i], choice];
        const focus = !pair.includes("walk") ? null : pair.includes("fault") ? "mapping" : "residency";
        const changed = [...claims];
        changed[i] = choice;
        yield { subject: "cs408_pages", problemId: p.problemId, step: i + 1, focus,
          correct: { cs408Claims: claims }, wrong: { cs408Claims: changed } };
      }
    }
  }
}

function submit(sessionToken: string, answer: Answer) {
  return verifyWorkbenchSubmission({ sessionToken, draftMode: "typed", ...answer });
}

function checkEvidence(result: VerifyWorkbenchResponse, assisted: boolean) {
  const fact = extractVerifiedLedgerFact(result);
  assert(fact && result.finding.kind === "valid", "Expected a verified correction");
  assert.equal(fact.assisted, assisted, fact.problemId);
  assert.equal(fact.mark, assisted ? "○" : "●", fact.problemId);
  const belief = createSkillBelief({
    workspaceId: "replay", learnerId: "replay", courseId: fact.subject,
    confirmedSkillVersion: 1, lastDirectRecallAtMs: 0,
  });
  const before = structuredClone(belief);
  const update = updateBeliefWithEvidence({
    belief, atMs: 48 * 3600_000,
    item: { itemId: fact.problemId, a: 1, b: 0, g: 0, l: 0.02 },
    observation: { outcome: true, channel: fact.assisted ? "hinted" : "unassisted" },
  });
  if (assisted) {
    assert.equal(update.belief, belief, "Hinted answers must take the noEvidence return");
    assert.deepEqual(update.belief, before, fact.problemId);
  } else {
    assert.notDeepEqual(update.belief, before, "Independent control must carry evidence");
  }
  return fact;
}

function emptyRow(subject: Task["subject"], arm: "generic" | "focused") {
  return { subject, arm, pairs: 0, targeted: 0, ambiguous: 0, characters: 0, noEvidence: 0 };
}

export function runLearningAblation() {
  const cases = [...mistakes()];
  return transfers.flatMap(transfer => {
    const { subject } = transfer;
    const generic = emptyRow(subject, "generic");
    const focused = emptyRow(subject, "focused");
    for (const task of cases.filter(c => c.subject === subject)) {
      const { problemId, wrong, correct, step, focus } = task;
      const initial = createWorkbenchProblem({ subject, problemId });
      const failed = submit(initial.sessionToken, wrong);
      const label = `${problemId} @${step} ${JSON.stringify(wrong)}`;
      assert(failed.finding.kind === "first-error", label);
      assert.equal(failed.finding.firstStepNumber, step, label);
      assert.equal(failed.hintState.hints.length, 0, label);
      const state = verifyWorkbenchState(failed.sessionToken);
      assert.equal(state.problemId, problemId);
      assert.deepEqual(state.firstHintFocus, focus ? { kind: focus, step } : undefined, label);
      // Offline ablation: remove only the diagnostic from the identical pre-hint checkpoint.
      delete state.firstHintFocus;
      const nowMs = Date.now();
      let baseline = "";
      for (const row of [generic, focused]) {
        const sessionToken = row === generic ? signWorkbenchState(state) : failed.sessionToken;
        const hint = requestWorkbenchHint({ sessionToken, nowMs });
        const [card] = hint.hintState.hints;
        assert(card?.tier === 1 && card.body && !hint.canEarnSolidMastery, label);
        assert.equal(hint.hintState.hints.length, 1, label);
        assert.equal(verifyWorkbenchState(hint.sessionToken).helpReleases.length, 1, label);
        if (row === generic) baseline = card.body;
        const changed = card.body !== baseline;
        assert.equal(changed, row === focused && focus !== null, label);
        row.pairs++;
        if (changed) {
          assert.equal(card.body.match(/[?？]/gu)?.length, 1, label);
          row.targeted++;
        }
        if (!focus) row.ambiguous++;
        row.characters += Array.from(card.title + card.body).length;
        checkEvidence(submit(hint.sessionToken, correct), true);
        row.noEvidence++;
      }
    }
    assert(focused.targeted > 0 && focused.ambiguous > 0, subject);
    return [{ ...generic, savedCharacters: 0 }, { ...focused, savedCharacters: generic.characters - focused.characters }];
  });
}

export function checkRetestTransfers() {
  const start = Date.UTC(2026, 0, 1);
  const due = start + 48 * 3600_000;
  return transfers.map(({ subject, problemId, correct }) => {
    const original = subject === "math_lf2" ? "lf2_trap_0" : "cs408_pages_1";
    const queue = enqueueRetestHookFromLookup(createInitialLoopState(), {
      originalProblemId: original, subject, followUpProblemId: problemId,
      nodeId: subject, conceptTitle: subject, nowMs: start, assistKind: "hint",
    });
    assert.equal(queue.retestHooks?.[0]?.dueAt, due);
    const fresh = () => createWorkbenchProblem({ subject, problemId, excludeProblemIds: [original] }).sessionToken;
    const ledger = createWorkbenchLedgerStore({ dbPath: ":memory:" });
    function record(state: typeof queue, fact: ReturnType<typeof checkEvidence>, nowMs: number, learnerKey: string) {
      const receipt = ledger.recordAttempt({ ...fact, learnerKey, nowMs });
      assert(receipt.effectiveMark);
      return recordMasteryResult(state, fact.problemId, subject, receipt.effectiveMark,
        fact.assisted ? "hint" : "none", receipt.submittedAt, false, fact.idempotencyKey);
    }
    try {
      const previous = checkEvidence(submit(fresh(), correct), false);
      const early = record(queue, previous, due - 1, "early");
      assert.equal(early.retestHooks?.[0]?.completedAt, undefined);
      const replay = record(early, previous, due + 1, "early");
      assert.equal(replay.retestHooks?.[0]?.completedAt, undefined);
      const hint = requestWorkbenchHint({ sessionToken: fresh(), voluntaryNoIdea: true });
      const helped = checkEvidence(submit(hint.sessionToken, correct), true);
      const retry = record(replay, helped, due + 2, "early");
      assert.equal(retry.masteryByProblem[problemId]?.mark, "●");
      assert.equal(retry.retestHooks?.[0]?.completedAt, undefined);
      // Separate learner: the due item is genuinely unseen on this branch.
      const independent = checkEvidence(submit(fresh(), correct), false);
      assert.notEqual(independent.idempotencyKey, previous.idempotencyKey);
      assert.equal(record(queue, independent, due, "unseen").retestHooks?.[0]?.completedAt, due);
      return problemId;
    } finally {
      ledger.close();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = runLearningAblation();
  const transfersChecked = checkRetestTransfers();
  console.table(rows);
  console.log("48h controls", transfersChecked);
}
