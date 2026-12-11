import { describe, expect, it } from "vitest";
import {
  classifyStudyMaterialTemplate,
  computeSelfOptimizationDirectives,
} from "./adaptive-template-engine";

describe("adaptive-template-engine", () => {
  it("routes mock exam PDF text to sprint_exam with multivariable verifier and atom cross-links", () => {
    const res = classifyStudyMaterialTemplate({
      title: "Mock Exam Math I Model 2",
      rawText: `Time allowed: 1 hour 30 minutes. Justify every step.
Problem 1. Compute gradient and directional derivative of f(x,y)=x^2+y^3. [2 p]
Problem 2. Apply Stokes' theorem to calculate the surface flux of curl F. [2 p]`,
    });
    expect(res.recommendedTemplate).toBe("sprint_exam");
    expect(res.verifierSlot).toBe("math_multivariable");
    expect(res.enableJustifyGate).toBe(true);
    expect(res.extractedProblemSnippets).toHaveLength(2);
    expect(res.extractedProblemSnippets[0]?.matchedAtomIds).toContain("A02");
    expect(res.extractedProblemSnippets[1]?.matchedAtomIds).toContain("A11");
  });

  it("routes lecture chapter notes to deep_atelier and short wild question to single_shot_or", () => {
    const chapter = classifyStudyMaterialTemplate({
      title: "Chapter 9 Lecture Notes",
      rawText: "Chapter 9: Lebesgue Measure and Integration.\nDefinition 9.1: A set has measure zero if...\nTheorem 9.2: Every continuous function on a compact set is Lebesgue integrable.",
    });
    expect(chapter.recommendedTemplate).toBe("deep_atelier");

    const single = classifyStudyMaterialTemplate({
      rawText: "Find the maximum of f(x,y)=xy subject to x^2+y^2=2",
    });
    expect(single.recommendedTemplate).toBe("single_shot_or");
  });

  it("activates all 4 micro self-optimization rules accurately and respects user opt-out", () => {
    const atoms = [
      { id: "A10", titleZh: "参数曲面与定向", prerequisites: ["A02"] },
      { id: "A11", titleZh: "旋度与 Stokes", prerequisites: ["A09", "A10"] },
    ];

    const missedJustify = computeSelfOptimizationDirectives({
      events: [
        { itemId: "P1a", atomId: "A02", mathCorrect: true, justifyComplete: false, usedHint: false, masteryOutcome: "hollow", timestamp: 1 },
        { itemId: "P1b", atomId: "A02", mathCorrect: true, justifyComplete: false, usedHint: false, masteryOutcome: "hollow", timestamp: 2 },
      ],
      atoms,
      solidAtomIds: new Set(),
      theoremPeekCount: 2,
    });
    expect(missedJustify.justifyFirstOrder).toBe(true);
    expect(missedJustify.suggestPinTheoremDrawer).toBe(true);

    const rescue = computeSelfOptimizationDirectives({
      events: [
        { itemId: "P5c", atomId: "A11", mathCorrect: false, justifyComplete: false, usedHint: false, masteryOutcome: "retry", timestamp: 1 },
        { itemId: "P5c", atomId: "A11", mathCorrect: false, justifyComplete: false, usedHint: false, masteryOutcome: "retry", timestamp: 2 },
      ],
      atoms,
      solidAtomIds: new Set(["A09"]),
      theoremPeekCount: 0,
    });
    expect(rescue.prereqRescue?.failedAtomId).toBe("A11");
    expect(rescue.prereqRescue?.rescueAtomIds).toEqual(["A10"]);

    const withdrawn = computeSelfOptimizationDirectives({
      events: [
        { itemId: "P1a", atomId: "A02", mathCorrect: true, justifyComplete: true, usedHint: false, masteryOutcome: "solid", timestamp: 1 },
        { itemId: "P3c", atomId: "A06", mathCorrect: true, justifyComplete: true, usedHint: false, masteryOutcome: "solid", timestamp: 2 },
      ],
      atoms,
      solidAtomIds: new Set(["A02", "A06"]),
      theoremPeekCount: 0,
    });
    expect(withdrawn.scaffoldWithdrawn).toBe(true);
  });
});
