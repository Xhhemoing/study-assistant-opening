import { describe, expect, it } from "vitest";
import { evaluateMathExpression, verifyMath1Subpart } from "./math1-exam-verifier";

describe("math1-exam-verifier", () => {
  it("evaluates LaTeX, sqrt, pi, and implicit multiplication safely", () => {
    expect(evaluateMathExpression("\\frac{-2}{\\sqrt{2}}")).toBeCloseTo(-Math.SQRT2, 6);
    expect(evaluateMathExpression("2pi")).toBeCloseTo(2 * Math.PI, 6);
    expect(evaluateMathExpression("7/12")).toBeCloseTo(7 / 12, 6);
    expect(evaluateMathExpression("4\\pi")).toBeCloseTo(4 * Math.PI, 6);
  });

  it("diagnoses forgotten unit-vector normalization on directional derivative", () => {
    const res = verifyMath1Subpart({
      kind: "scalar",
      userInput: "-2",
      expectedExpr: "-sqrt(2)",
      expectedNumeric: -Math.SQRT2,
      commonTraps: [
        { expr: "-2", diagnosisZh: "忘了把方向向量 (1,-1) 单位化（需除以 √2）！" },
      ],
    });
    expect(res.mathCorrect).toBe(false);
    expect(res.trapMatched).toContain("单位化");
  });

  it("verifies equivalent tangent line equations in implicit and explicit form", () => {
    const r1 = verifyMath1Subpart({
      kind: "line_eq",
      userInput: "3(x-1) + 5(y-1) = 0",
      expectedExpr: "3x + 5y = 8",
    });
    const r2 = verifyMath1Subpart({
      kind: "line_eq",
      userInput: "y = (-3/5)x + 8/5",
      expectedExpr: "3x + 5y = 8",
    });
    expect(r1.mathCorrect).toBe(true);
    expect(r1.masteryOutcome).toBe("solid");
    expect(r2.mathCorrect).toBe(true);
  });

  it("diagnoses unnormalized direction vector and missing Lagrange candidate point", () => {
    const vecRes = verifyMath1Subpart({
      kind: "vector",
      userInput: "(3, 5)",
      expectedExpr: "(3/sqrt(34), 5/sqrt(34))",
      requireUnitVector: true,
    });
    expect(vecRes.mathCorrect).toBe(false);
    expect(vecRes.trapMatched).toContain("单位向量");

    const ptsRes = verifyMath1Subpart({
      kind: "points_set",
      userInput: "(2, 1)",
      expectedExpr: "(2, 1), (-2, -1)",
    });
    expect(ptsRes.mathCorrect).toBe(false);
    expect(ptsRes.trapMatched).toContain("漏掉了 1 个");
  });

  it("enforces honest dual-mastery gate for justify checklist and hint usage", () => {
    const missingJustify = verifyMath1Subpart({
      kind: "scalar",
      userInput: "4*pi",
      expectedExpr: "4*pi",
      requiredJustifyCount: 3,
      checkedJustifyIds: ["j1"],
    });
    expect(missingJustify.mathCorrect).toBe(true);
    expect(missingJustify.masteryOutcome).toBe("hollow");

    const usedHint = verifyMath1Subpart({
      kind: "scalar",
      userInput: "4*pi",
      expectedExpr: "4*pi",
      requiredJustifyCount: 2,
      checkedJustifyIds: ["j1", "j2"],
      usedHint: true,
    });
    expect(usedHint.masteryOutcome).toBe("hollow");
  });

  it("rejects adversarial polynomial zero-crossing collisions via randomized irrational sampling", () => {
    const spoof = verifyMath1Subpart({
      kind: "expression",
      userInput: "r^2 + (r-0.6)*(r-1.1)*(r-0.35)",
      expectedExpr: "r^2",
    });
    expect(spoof.mathCorrect).toBe(false);

    const legit = verifyMath1Subpart({
      kind: "expression",
      userInput: "2*pi*R^3 + pi*c*R^2",
      expectedExpr: "2*pi*r^3 + c*pi*r^2",
    });
    expect(legit.mathCorrect).toBe(true);
    expect(legit.capability).toBe("final_only");
  });

  it("refuses fake proof_check passes and enforces full extrema_pair values + points", () => {
    const fakeProof = verifyMath1Subpart({
      kind: "proof_check",
      userInput: "xyz",
      expectedExpr: "stokes",
      requiredJustifyCount: 2,
      checkedJustifyIds: ["j1", "j2"],
    });
    expect(fakeProof).toMatchObject({ ok: false, mathCorrect: false, capability: "self_check_only", masteryOutcome: "retry" });

    const expected = "max=4@(2,1); min=-4@(-2,-1)";
    expect(verifyMath1Subpart({ kind: "extrema_pair", userInput: "4", expectedExpr: expected }).mathCorrect).toBe(false);
    expect(verifyMath1Subpart({ kind: "extrema_pair", userInput: "max=4, min=-4", expectedExpr: expected }).mathCorrect).toBe(false);
    const swapped = verifyMath1Subpart({ kind: "extrema_pair", userInput: "max=4@(-2,-1); min=-4@(2,1)", expectedExpr: expected });
    expect(swapped.mathCorrect).toBe(false);
    expect(swapped.trapMatched).toContain("写反");
    const full = verifyMath1Subpart({ kind: "extrema_pair", userInput: "最大值：4 在 (sqrt(4), 1)；最小值：-4 在 (-sqrt(4), -1)", expectedExpr: expected });
    expect(full).toMatchObject({ mathCorrect: true, capability: "final_only", masteryOutcome: "solid" });
    expect(verifyMath1Subpart({ kind: "extrema_pair", userInput: "max=4@(2,1); max=999@(0,0); min=-4@(-2,-1)", expectedExpr: expected }).mathCorrect).toBe(false);
  });
});
