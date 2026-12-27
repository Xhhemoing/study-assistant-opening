import { describe, expect, it } from "vitest";
import { checkRetestTransfers, runLearningAblation } from "../../../../../../scripts/qa/learning-harness";
import { POST as exam } from "../../../app/api/opening/practice/math1-exam/route";
import { POST as hint } from "../../../app/api/opening/practice/workbench/hint/route";
import { POST as verify } from "../../../app/api/opening/practice/workbench/verify/route";
import { planAgentStepsWithLlm } from "../agent-runs/step-planner";
import { getSuperAgentIntentChips } from "../super-agent/intent-chips";
import { createWorkbenchProblem, requestWorkbenchHint, verifyWorkbenchSubmission } from "./lf1-verifier-service";
import { generateLearnerKey, getDefaultWorkbenchLedgerStore } from "./workbench-ledger-service";
import { verifyWorkbenchState } from "./workbench-session-token";

function request(path: string, body: unknown) {
  return new Request(`http://localhost/api/opening/practice/${path}`, {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });
}

describe("learning harness", () => {
  it.each(["P2a", "P5b"])("proof %s requires written work and this theorem's distinct hypotheses", async itemId => {
    const check = (checkedJustifyIds: string[], usedHint = false, userInput = "Verify theorem hypotheses and conclude.") => exam(request("math1-exam", {
      action: "verify_item", itemKind: "subpart", itemId, userInput, checkedJustifyIds, usedHint,
    }));
    const a = itemId + "-j1", b = itemId + "-j2", c = itemId + "-j3";
    const foreign = itemId === "P2a" ? "P5b-j1" : "P2a-j1";
    expect((await (await check([c, a, b])).json()).result).toMatchObject({ ok: false, capability: "self_check_only", justifyComplete: true, masteryOutcome: "retry" });
    expect((await (await check([a, b, c], true)).json()).result).toMatchObject({ ok: false, capability: "self_check_only", justifyComplete: true, masteryOutcome: "retry" });
    expect((await (await check([a, b, c], false, "")).json()).result).toMatchObject({ ok: false, capability: "self_check_only", masteryOutcome: "retry" });
    expect((await (await check([a, b])).json()).result).toMatchObject({ ok: false, capability: "self_check_only", justifyComplete: false, masteryOutcome: "retry" });
    for (const invalid of [[a, a, foreign], [a, b, foreign], [a, b, b], [a, b, c, foreign]]) {
      expect((await check(invalid)).status).toBe(400);
    }
  });

  it("blind planning respects a subsequent reversal when the planner is offline", async () => {
    const chip = getSuperAgentIntentChips("agent", "zh")[0];
    if (chip?.kind !== "prefill") throw new Error("Missing blind-check entry");
    const plan = async (steerInstruction?: string) => (await planAgentStepsWithLlm({
      conversationId: "course", sourceTurnId: "turn", goalText: chip.prompt, steerInstruction,
    }, async () => null)).map(s => s.stepKind);
    expect(await plan()).toEqual(["blind_quiz"]);
    expect(await plan("请先别出题，直接讲解去心邻域")).toEqual(["cited_answer"]);
  });

  const prefix = ["mapped", "mapped", "mapped", "walk", "walk", "walk"];
  it.each([
    { subject: "math_lf2", problemId: "lf2_trap_0", step: 2, focus: "denominator",
      wrong: { steps: ["2/1"], limitValue: "2" }, correct: { limitValue: "1/2" } },
    { subject: "cs408_pages", problemId: "cs408_pages_1", step: 7, focus: "residency",
      wrong: { cs408Claims: [...prefix, "hit"] }, correct: { cs408Claims: [...prefix, "walk"] } },
    { subject: "cs408_pages", problemId: "cs408_pages_2", step: 4, focus: "mapping",
      wrong: { cs408Claims: ["mapped", "walk", "unmapped", "walk"] },
      correct: { cs408Claims: ["mapped", "walk", "unmapped", "fault"] } },
  ] as const)("workbench $problemId isolates aided corrections in the ledger", async task => {
    const { problemId, subject } = task;
    const learnerKey = generateLearnerKey();
    const fresh = () => createWorkbenchProblem({ subject, problemId }).sessionToken;
    const submit = async (sessionToken: string, answer: object, key = learnerKey) => {
      const response = await verify(request("workbench/verify", {
        sessionToken, learnerKey: key, draftMode: "typed", ...answer,
      }));
      expect(response.status).toBe(200);
      return response.json();
    };
    const failed = await submit(fresh(), task.wrong);
    expect(failed.finding).toMatchObject({ kind: "first-error", firstStepNumber: task.step });
    expect(failed.hintState.hints).toEqual([]);
    const otherTab = fresh();
    const opened = await (await hint(request("workbench/hint", { sessionToken: failed.sessionToken, learnerKey }))).json();
    const signed = verifyWorkbenchState(opened.sessionToken);
    expect(signed.firstHintFocus).toEqual({ kind: task.focus, step: task.step });
    expect(signed.helpReleases).toMatchObject([{ level: "hinted" }]);
    const correction = await submit(opened.sessionToken, task.correct);
    expect(correction.finding).toMatchObject({ kind: "valid", mark: "○" });
    expect(correction.submittedAtMs).toEqual(expect.any(Number));
    expect((await submit(opened.sessionToken, task.correct)).submittedAtMs).toBe(correction.submittedAtMs);
    expect((await submit(otherTab, task.correct)).finding).toMatchObject({ kind: "valid", mark: "○" });
    expect(getDefaultWorkbenchLedgerStore().getSnapshot(learnerKey).masteryByProblem[problemId]?.mark).toBe("○");
    expect((await submit(fresh(), task.correct, generateLearnerKey())).finding).toMatchObject({ kind: "valid", mark: "●" });
  });

  it("caps a second tab only after help is released, including a formula lookup", async () => {
    const learnerKey = generateLearnerKey();
    const open = () => createWorkbenchProblem({ subject: "math_lf2", problemId: "lf2_trap_0" }).sessionToken;
    const before = open();
    const lookup = async (action: "formula_peek" | "hint") =>
      (await hint(request("workbench/hint", { action, sessionToken: open(), learnerKey }))).json();
    const check = async (sessionToken: string) =>
      (await verify(request("workbench/verify", { sessionToken, learnerKey, draftMode: "typed", limitValue: "1/2" }))).json();
    expect((await lookup("hint")).blockedReason).toBeTruthy();
    expect((await check(open())).finding.mark).toBe("●");
    expect((await lookup("formula_peek")).card).toBeTruthy();
    expect((await check(before)).finding.mark).toBe("○");
  });

  it("drops stale diagnoses before help and retains a released hint across revisions", () => {
    const { sessionToken } = createWorkbenchProblem({ subject: "math_lf2", problemId: "lf2_trap_0" });
    const answer = (token: string, limitValue: string) =>
      verifyWorkbenchSubmission({ sessionToken: token, draftMode: "typed", limitValue });
    const wrong = verifyWorkbenchSubmission({ sessionToken, draftMode: "typed", steps: ["2/1", "2"] });
    expect(verifyWorkbenchState(wrong.sessionToken).firstHintFocus?.kind).toBe("denominator");
    const changed = answer(wrong.sessionToken, "2");
    expect(verifyWorkbenchState(changed.sessionToken).firstHintFocus).toBeUndefined();
    const released = requestWorkbenchHint({ sessionToken: wrong.sessionToken });
    expect(answer(released.sessionToken, "7").hintState.hints).toEqual(released.hintState.hints);
  });

  it("retest settles only the independent answer at 48 hours", () => {
    expect(checkRetestTransfers()).toEqual(["lf2_trap_2", "cs408_pages_5"]);
  });

  it("ablation keeps every assisted correction out of independent evidence", () => {
    for (const row of runLearningAblation()) expect(row.noEvidence).toBe(row.pairs);
  });
});
