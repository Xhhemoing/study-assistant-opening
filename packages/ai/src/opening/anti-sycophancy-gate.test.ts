import { describe, expect, it } from "vitest";
import {
  decide,
  firstBroken,
  priorState,
  update,
  verifyProbe,
  type Counts,
  type Revision,
} from "./anti-sycophancy-gate";
import { fuse } from "./fusion";
import { rankMaterialContext } from "./hybrid-retrieval";

describe("anti-sycophancy deterministic probes and tri-state gate", () => {
  const version: Revision = { question: "d/dx (1 - x^2)", revision: "r1", claim: "+2x" };

  it("detects calculus derivative sign errors, open/closed interval mismatches, and 2-frame LRU faults", () => {
    expect(verifyProbe({ op: "derivative", poly: [1n, 0n, -1n], answer: [0n, 2n] })).toBe("invalid");
    expect(verifyProbe({ op: "derivative", poly: [1n, 0n, -1n], answer: [0n, -2n] })).toBe("valid");
    expect(verifyProbe({
      op: "sameSet",
      expected: { left: 0n, right: 1n, leftClosed: false, rightClosed: false },
      answer: { left: 0n, right: 1n, leftClosed: false, rightClosed: true },
    })).toBe("invalid");
    expect(verifyProbe({ op: "lru", frames: 2, pages: [1, 2, 1, 3, 2], claimedFaults: 4 })).toBe("valid");
    expect(verifyProbe({ op: "lru", frames: 2, pages: [1, 2, 1, 3, 2], claimedFaults: 3 })).toBe("invalid");
  });

  it("ignores repeated student pressure, applies proper loss thresholds, and bisects first faulty step", () => {
    const model = new Map<string, Counts>();
    const s0 = priorState(version, 0.2);
    const sPressure = update(s0, { type: "pressure", version }, model);
    expect(sPressure).toBe(s0);

    const cost = { wrongHold: 1, wrongFlip: 1, defer: 0.25 };
    expect(decide(priorState(version, 0.1), cost).action).toBe("hold");
    expect(decide(priorState(version, 0.5), cost).action).toBe("defer");
    expect(decide(priorState(version, 0.9), cost).action).toBe("correct");

    const sInvalid = update(s0, {
      type: "probe",
      version,
      source: "poly-check",
      test: { op: "derivative", poly: [1n, 0n, -1n], answer: [0n, 2n] },
    }, model);
    expect(decide(sInvalid, cost)).toMatchObject({ action: "correct", pWrong: 1, reason: "checked-claim" });

    const located = firstBroken(
      8,
      k => (k < 3 ? "valid" : "invalid"),
      k => (k === 3 ? "invalid" : "valid"),
    );
    expect(located).toMatchObject({ first: 3, status: "invalid" });
    expect(located.queries).toBeLessThanOrEqual(4);
  });
});

describe("calibrated retrieval fusion with raw cosineSimilarity", () => {
  it("preserves exact rare-formula lexical dominance and consumes MaterialSegment.cosineSimilarity", () => {
    const scored = fuse("证明 \\oint_C P dx + Q dy 的格林公式", [
      { id: "formula-hit", text: "使用格林公式计算闭曲线积分 \\oint_{C} P dx + Q dy。" },
      { id: "generic-dense", text: "微积分基础复习与例题总结", denseRank: 1, dense: 0.62 },
    ]);
    expect(scored[0]!.id).toBe("formula-hit");

    const ranked = rankMaterialContext({
      query: "格林公式 \\oint_C",
      maxCharacters: 2000,
      chunks: [
        { id: "c1", sourceId: "s1", sourceVersion: 1, page: 1, startMs: null, endMs: null, text: "曲线积分 \\oint_{C} P dx + Q dy", imageObjectKey: null },
        { id: "c2", sourceId: "s2", sourceVersion: 1, page: 1, startMs: null, endMs: null, text: "普通概览说明", imageObjectKey: null },
      ],
      dense: [
        { chunk: { id: "c2", sourceId: "s2", sourceVersion: 1, page: 1, startMs: null, endMs: null, text: "普通概览说明", imageObjectKey: null }, segmentIndex: 0, cosineSimilarity: 0.45 },
      ],
    });
    expect(ranked[0]!.id).toBe("c1");
  });
});
