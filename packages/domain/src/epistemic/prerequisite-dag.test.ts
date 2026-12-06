import { describe, expect, it } from "vitest";
import { assess, type Table } from "./prerequisite-dag-evidence";
import { reconcile, repair, type Edge } from "./prerequisite-dag-repair";

describe("W3-2 prerequisite DAG causal evidence and constrained weighted MFAS", () => {
  const design = {
    guessPermille: 20,
    lapsePermille: 20,
    exceptionPermille: 150,
    alphaPermille: 50,
    familyPairs: 10,
    stratification: "sufficient-external" as const,
  };

  it("rejects ability-confounded pseudo-prerequisites under external stratification while detecting true directional dependence", () => {
    // Low & high ability strata with conditionally independent items (0.4, 0.1) and (0.9, 0.6)
    const confounded: Table[] = [
      [540, 60, 360, 40],
      [40, 60, 360, 540],
    ];
    expect(assess(confounded, design).direction).toBe("unresolved");
    expect(assess([[580, 120, 720, 580]], { ...design, stratification: "unadjusted" }).direction).toBe("unadjusted");

    // True forward dependency
    const forward: Table[] = [
      [310, 9, 236, 245],
      [112, 10, 270, 408],
    ];
    expect(assess(forward, design).direction).toBe("forward");
    const reversed: Table[] = forward.map(([a, b, c, d]) => [a, c, b, d] as const);
    expect(assess(reversed, design).direction).toBe("reverse");
  });

  it("detects shortest hard conflict cycles, solves constrained MFAS optimally, and is permutation-invariant", () => {
    const hardCycle = repair(["A", "B", "C"], [
      { id: "h1", from: "A", to: "B", hard: true, drop: 100 },
      { id: "h2", from: "B", to: "C", hard: true, drop: 100 },
      { id: "h3", from: "C", to: "A", hard: true, drop: 100 },
    ]);
    expect(hardCycle.status).toBe("hard-conflict");

    // Triangle with hard A->B, soft B->C (drop 7), soft C->A (drop 9, reverse 2) -> optimal reverse C->A with cost 2
    const edges: Edge[] = [
      { id: "e1", from: "A", to: "B", hard: true, drop: 100 },
      { id: "e2", from: "B", to: "C", hard: false, drop: 7 },
      { id: "e3", from: "C", to: "A", hard: false, drop: 9, reverse: 2 },
    ];
    const solved = repair(["A", "B", "C"], edges);
    expect(solved.status).toBe("dag");
    if (solved.status === "dag") {
      expect(solved.upper).toBe(2);
      expect(solved.exact).toBe(true);
      expect(solved.edits).toHaveLength(1);
      expect(solved.edits[0]).toMatchObject({ id: "e3", op: "reverse", cost: 2 });
    }

    // Permutation invariance
    const shuffled = repair(["C", "A", "B"], [edges[2]!, edges[0]!, edges[1]!]);
    expect(shuffled).toEqual(solved);

    // End-to-end reconcile quarantines unadjusted weak evidence
    const rec = reconcile(["A", "B"], [
      { id: "s1", from: "A", to: "B", confirmed: false, confidence: 600, assessment: assess([[580, 120, 720, 580]], { ...design, stratification: "unadjusted" }) },
    ]);
    expect(rec.changes).toEqual([{ id: "s1", action: "quarantine-insufficient-evidence" }]);
    expect(rec.kept).toEqual([]);
  });
});
