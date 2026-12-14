import "server-only";
import { evaluateMathExpression } from "@aistudy/domain";
import { resolveMath1SyncIdentity } from "./math1-cloud-service";
import type { Math1ReviewReply, Math1ReviewRequest } from "./math1-exam-types";
import {
  buildWorkbenchLearnerHeaders, generateLearnerKey, getDefaultWorkbenchLedgerStore, readCookieLearnerKey,
} from "./workbench-ledger-service";

// The short-answer calculation and the conceptual choice must both pass.
// Keep answer keys out of the public curriculum, including during a blind attempt.
function makeQuestion(atomId: string, attemptId: string, round: number) {
  const seed = Number.parseInt(attemptId.slice(-4), 16);
  const n = round * 3 + seed % 3;
  const reverse = seed % 2 === 0;
  const sign = reverse ? -1 : 1;
  const problems: Record<string, [string, number, string, string, string, string]> = {
    A01: [
      `Find the supremum of x on [0, ${n}). Which statement is true?`, n,
      "Bounded, supremum not attained", "Compact, maximum attained", "Unbounded",
      `右端点 ${n} 可以无限接近，但没有取到。这个区间有界，缺少右端点，所以不紧。`,
    ],
    A02: [
      `For differentiable f at p, ∇f = (${n}, −2). Find the directional derivative along (3,4). Which vector is used in the dot product?`,
      (3 * n - 8) / 5, "(3/5, 4/5)", "(3, 4)", "(4/5, −3/5)",
      `先除以方向的长度 5，再点乘，得到 (3×${n} − 8)/5。`,
    ],
    A03: [
      `For f(x,y) = ${n}x² ${reverse ? "−" : "+"} y², find det H at the origin and classify it.`,
      4 * n * sign, reverse ? "Saddle" : "Strict minimum", "Strict maximum", reverse ? "Strict minimum" : "Saddle",
      `Hessian 对角元为 ${2 * n} 和 ${2 * sign}，行列式为 ${4 * n * sign}。原点是${reverse ? "鞍点" : "严格极小点"}。`,
    ],
    A04: [
      `Maximize 3x+4y on x²+y²=${n * n}. Give the maximum and choose the direction of the maximizer.`,
      5 * n, "(3,4)", "(−3,−4)", "(4,−3)",
      `约束是半径 ${n} 的圆。向量与 (3,4) 同向时取最大值 5×${n}。`,
    ],
    A05: [
      `On [0,${n}], f=1 on irrational numbers and 0 on rational numbers. Find its Lebesgue integral and choose the reason.`,
      n, "The rationals have measure zero", "The irrationals are countable", "The function is continuous",
      `有理数可数且零测。函数几乎处处为 1，积分等于区间长度 ${n}。`,
    ],
    A06: [
      `Find the area of 0 ≤ y ≤ x ≤ ${n}. Choose the inner x limits after reversing the order.`,
      n * n / 2, `y ≤ x ≤ ${n}`, "0 ≤ x ≤ y", `0 ≤ x ≤ ${n}`,
      `固定 y，x 从 y 到 ${n}，面积为 ${n}²/2。`,
    ],
    A07: [
      `Let x=${n}r cos θ, y=2r sin θ. Find the absolute Jacobian at r=1 and identify the singular set.`,
      2 * n, "r = 0", "θ = 0 only", "r = 1",
      `两轴伸缩倍数相乘，再乘极坐标因子 r，得到 ${2 * n}r。在原点为零。`,
    ],
    A08: [
      `Integrate x²+y² over the disk of radius ${n}. Give the integral and choose the radial integrand.`,
      Math.PI * n ** 4 / 2, "r³", "r²", "r",
      `被积函数 r² 乘面积元里的 r，结果为 π×${n}⁴/2。`,
    ],
    A09: [
      `Find the ${reverse ? "clockwise" : "counterclockwise"} circulation of F=(0, x) around [0,${n}]×[0,1]. Which integrand includes the orientation?`,
      sign * n, reverse ? "Pᵧ − Qₓ" : "Qₓ − Pᵧ", reverse ? "Qₓ − Pᵧ" : "Pᵧ − Qₓ", "Pₓ + Qᵧ",
      `Green 正向环流用 Qₓ − Pᵧ = 1。按题目的方向乘面积，得到 ${sign * n}。`,
    ],
    A10: [
      `Find the area of z=${n}x+y over the unit square. Choose an upward normal.`,
      Math.sqrt(n * n + 2), `(−${n},−1,1)`, `(${n},1,−1)`, `(${n},1,1)`,
      `向上法向为 (−${n},−1,1)，面积元取其长度 sqrt(${n * n + 2})。`,
    ],
    A11: [
      `For F=(−y,x,0), find the flux of curl F across the ${reverse ? "downward" : "upward"} disk of radius ${n} in z=0. Choose the boundary orientation seen from +z.`,
      sign * 2 * Math.PI * n ** 2, reverse ? "Clockwise" : "Counterclockwise",
      reverse ? "Counterclockwise" : "Clockwise", "Either direction",
      `旋度为 (0,0,2)，右手定则确定边界方向。通量为 ${2 * sign}π×${n}²。`,
    ],
    A12: [
      `For F=(x,y,z+${n}), find the outward flux on the curved ${reverse ? "lower" : "upper"} unit hemisphere. Choose the outward normal of the closing disk.`,
      Math.PI * (2 + sign * n), reverse ? "+z" : "−z", reverse ? "−z" : "+z", "Radially outward in the xy-plane",
      `半球体总通量为 2π。圆盘外法向朝${reverse ? "上" : "下"}，盘通量为 ${-sign * n}π，曲面通量为 ${2 + sign * n}π。`,
    ],
  };
  const [prompt, expected, right, wrong, other, explanation] = problems[atomId]!;
  const correct = Math.floor(seed / 3) % 3;
  const choices = [wrong, other];
  choices.splice(correct, 0, right);
  return { question: { atomId, attemptId, prompt, choices }, expected, correct, explanation };
}

export async function reviewMath1(request: Request, input: Math1ReviewRequest, syncCode?: string) {
  const identity = await resolveMath1SyncIdentity(request, syncCode);
  const cookie = readCookieLearnerKey(request);
  const anonymous = cookie ?? generateLearnerKey();
  const learnerKey = "math1:" + (identity.mode === "none" ? anonymous : identity.scopeHash);
  const headers = buildWorkbenchLearnerHeaders(anonymous, identity.mode === "none" && !cookie);
  const ledger = getDefaultWorkbenchLedgerStore();
  const now = Date.now();
  const snapshot = () => ledger.getSnapshot(learnerKey, now).masteryByProblem;
  function reply(extra: Partial<Math1ReviewReply> = {}) {
    const reviews: Math1ReviewReply["reviews"] = Object.entries(snapshot()).map(([atomId, r]) => ({
      atomId,
      dueAt: r.retestDueAt,
      updatedAt: r.updatedAt,
      longTermMastered: r.mark === "●",
      sprintPassed: r.mark === "●" || r.review?.warmupPassed === true,
      warmup: r.retestDueAt && r.review?.warmupId ? "ready"
        : r.review?.warmupPassed === undefined ? undefined : r.review.warmupPassed ? "passed" : "retry",
    }));
    return Response.json({ now, reviews, ...extra }, { status: extra.error ? 409 : 200, headers });
  }
  function record(problemId: string, idempotencyKey: string, passed = false, warmup = false) {
    return ledger.recordAttempt({
      learnerKey, problemId, idempotencyKey, nowMs: now, subject: "math1_sprint",
      verifiedByRules: passed, firstWrongStep: null, assisted: false, mark: warmup ? null : passed ? "●" : "○",
    });
  }

  const progress = snapshot();
  if (input.type === "schedule") {
    for (const atomId of new Set(input.atomIds)) {
      const previous = progress[atomId];
      if (!previous) record(atomId, "schedule:" + atomId);
      else if (previous.mark === "●" && (input.latestMiss?.[atomId] ?? 0) > previous.updatedAt) {
        // New practice errors can request another review, never backdate it or certify a pass.
        record(atomId, `repeat:${atomId}:${previous.updatedAt}`);
      }
    }
    return reply();
  }
  const { atomId } = input;
  const entry = progress[atomId];
  if (!entry?.retestDueAt || !entry.review) return reply({ error: "当前考点没有待完成的复测。" });
  // Odd rounds are for immediate practice. Even rounds are reserved for delayed checks.
  const round = entry.review.round * 2;
  if (input.type === "warmup") {
    const id = entry.review.warmupId;
    if (!id || entry.retestDueAt <= now) return reply({ error: "当前练习已结束，已刷新记录。" });
    return reply({ question: { ...makeQuestion(atomId, id, round + 1).question, warmup: true } });
  }
  if (input.type === "begin") {
    if (entry.retestDueAt > now) return reply({ error: "复测时间还没到。" });
    // Consume this slot before releasing the problem. Closing the page cannot reset an exposed question.
    const opened = record(atomId, `open:${atomId}:${entry.retestDueAt}`);
    if (opened.deduplicated) return reply({ error: "本次复测已在另一处开启。" });
    return reply({ question: makeQuestion(atomId, opened.attemptId, round + 2).question });
  }
  const warmup = input.type === "answer" && entry.review.warmupId === input.attemptId;
  if ((!warmup && entry.review.openId !== input.attemptId) || entry.retestDueAt <= now) {
    return reply({ error: "这次复测已结束，已刷新记录。" });
  }
  // Leaving and grading compete for the same single-use submission.
  const submissionKey = (warmup ? "warmup:" : "answer:") + input.attemptId;
  if (input.type === "abandon") {
    record(atomId, submissionKey);
    return reply();
  }
  const { expected, correct, explanation } = makeQuestion(atomId, input.attemptId, warmup ? round + 1 : round);
  const value = evaluateMathExpression(input.value);
  if (value === null) {
    return Response.json({ error: "无法解析算式。请检查括号、分数和运算符，本次仍可提交。" }, { status: 422, headers });
  }
  const concept = input.choice === correct;
  const calculation = Math.abs(value - expected) <= 1e-5 * Math.max(1, Math.abs(expected));
  const passed = concept && calculation;
  const answer = record(atomId, submissionKey, passed, warmup);
  if (answer.deduplicated) return reply({ error: "本次复测已提交。" });
  return reply({ result: { passed, explanation, warmup, calculation, concept } });
}
