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
import { fuse, scoreSnapshot } from "./fusion";
import { renderContext } from "./context";
import { rankMaterialContext } from "./hybrid-retrieval";
import { verifyChain } from "./w3-chain";
import { verifyStep, verifyStepJSON } from "./w3-probe";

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
    const scores = new Map(scored.map(row => [row.id, row.fused]));
    expect(scores.get("formula-hit")).toBeGreaterThan(scores.get("generic-dense")!);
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

  it.each(["λ", "∀", "∫", "∑", "∂", "∇", "α", "≠"])("ranks an exact %s match over an unrelated dense hit", symbol => {
    const scope = { workspace: "w", owner: "o", source: "s", version: 1, epoch: 1 };
    const ranked = scoreSnapshot(symbol, [
      { ...scope, id: "dense", text: "常见函数复习", dense: 0.99, purpose: "reference" },
      { ...scope, id: "exact", text: symbol + " 的定义", purpose: "teaching" },
    ], { workspace: "w", owner: "o", versions: new Map([["s", 1]]), epoch: 1 });
    expect(ranked[0]).toMatchObject({ id: "exact", lexical: 1 });
  });

  it("preserves standalone uppercase math identifiers like A while dropping lowercase article a", () => {
    const scored = fuse("A", [
      { id: "unrelated", text: "this is a general overview of the chapter" },
      { id: "matrix-a", text: "矩阵 A 的特征值与秩" },
    ]);
    const byId = new Map(scored.map(row => [row.id, row]));
    expect(byId.get("unrelated")).toMatchObject({ lexical: 0, fused: 0 });
    expect(byId.get("matrix-a")!.lexical).toBeGreaterThan(0);
    expect(byId.get("matrix-a")!.fused).toBeGreaterThan(0);
    expect(byId.get("matrix-a")!.fused).toBeCloseTo(0.37, 12);

    const proseChunk = {
      id: "c-prose",
      sourceId: "s1",
      sourceVersion: 1,
      page: 1,
      startMs: null,
      endMs: null,
      text: "This section is a brief overview of linear equations.",
      imageObjectKey: null,
    };
    const matrixChunk = {
      id: "c-matrix-a",
      sourceId: "s1",
      sourceVersion: 1,
      page: 2,
      startMs: null,
      endMs: null,
      text: "设矩阵 A 可逆且 det(A) != 0，Let A be invertible.",
      imageObjectKey: null,
    };
    const tightBudget = renderContext([matrixChunk]).length;
    const ranked = rankMaterialContext({
      query: "A",
      maxCharacters: tightBudget,
      chunks: [proseChunk, matrixChunk],
    });
    expect(ranked.map(chunk => chunk.id)).toEqual(["c-matrix-a"]);
  });

  it("retains ASCII formula operators so x^2+1 ranks ahead of x^2-1 under lexical fallback", () => {
    const minusChunk = {
      id: "c-minus",
      sourceId: "s1",
      sourceVersion: 1,
      page: 1,
      startMs: null,
      endMs: null,
      text: "Compute x^2-1.",
      imageObjectKey: null,
    };
    const plusChunk = {
      id: "c-plus",
      sourceId: "s1",
      sourceVersion: 1,
      page: 2,
      startMs: null,
      endMs: null,
      text: "Compute x^2+1.",
      imageObjectKey: null,
    };
    const ranked = rankMaterialContext({
      query: "x^2+1",
      maxCharacters: 96,
      chunks: [minusChunk, plusChunk],
    });
    expect(ranked.map(chunk => chunk.id)).toEqual(["c-plus"]);

    const latex = fuse("\\frac{a}{b}+x^{2}", [
      { id: "sub", text: "\\frac{a}{b}-x^{2}" },
      { id: "add", text: "\\frac{a}{b}+x^{2}" },
    ]);
    const byId = new Map(latex.map(row => [row.id, row.fused]));
    expect(byId.get("add")!).toBeGreaterThan(byId.get("sub")!);

    const gtChunk = {
      id: "c-gt",
      sourceId: "s1",
      sourceVersion: 1,
      page: 1,
      startMs: null,
      endMs: null,
      text: "Assume x>1.",
      imageObjectKey: null,
    };
    const ltChunk = {
      id: "c-lt",
      sourceId: "s1",
      sourceVersion: 1,
      page: 2,
      startMs: null,
      endMs: null,
      text: "Assume x<1.",
      imageObjectKey: null,
    };
    expect(
      rankMaterialContext({
        query: "x<1",
        maxCharacters: renderContext([ltChunk]).length,
        chunks: [gtChunk, ltChunk],
      }).map(chunk => chunk.id),
    ).toEqual(["c-lt"]);

    // When query has zero lexical overlap and raw cosines sit below calibration center (<= 0.2),
    // verified dense rank order is preserved rather than collapsing to page order.
    const lowDensePage1 = {
      id: "c-low-p1",
      sourceId: "s1",
      sourceVersion: 1,
      page: 1,
      startMs: null,
      endMs: null,
      text: "Alpha beta overview.",
      imageObjectKey: null,
    };
    const highDensePage2 = {
      id: "c-high-p2",
      sourceId: "s1",
      sourceVersion: 1,
      page: 2,
      startMs: null,
      endMs: null,
      text: "Gamma delta details.",
      imageObjectKey: null,
    };
    expect(
      rankMaterialContext({
        query: "梯度下降收敛速率",
        maxCharacters: renderContext([highDensePage2]).length,
        chunks: [lowDensePage1, highDensePage2],
        dense: [
          { chunk: highDensePage2, segmentIndex: 0, cosineSimilarity: 0.19 },
          { chunk: lowDensePage1, segmentIndex: 0, cosineSimilarity: 0.05 },
        ],
      }).map(chunk => chunk.id),
    ).toEqual(["c-high-p2"]);
  });
});

describe("W3-1 deterministic calculus, algebra, and 408 step verifier kernel", () => {
  it("catches domain holes, extraneous roots, irrational quadratic holes, and accepts valid pinned domains", () => {
    const hole = verifyStep({ kind: "scalar", left: "(x^2-1)/(x-1)", right: "x+1" });
    expect(hole.status).toBe("invalid");
    const pinned = verifyChain(["(x^2-1)/(x-1)", "x+1"], { except: ["1"] });
    expect(pinned.status).toBe("valid");

    const irrationalHole = verifyStep({ kind: "scalar", left: "(x^2-2)/(x^2-2)", right: "1" });
    expect(irrationalHole.status).toBe("invalid");

    const extraneous = verifyStep({
      kind: "equations",
      left: ["x", "1"],
      right: ["x^2", "1"],
    });
    expect(extraneous.status).toBe("invalid");

    expect(
      verifyStep({ kind: "equations", left: ["x/(x-1)", "0"], right: ["x", "0"] }).status,
    ).not.toBe("invalid");
    expect(
      verifyStep({ kind: "equations", left: ["(x^2-2)/(x-1)", "0"], right: ["x^2", "2"] }).status,
    ).not.toBe("invalid");
    expect(
      verifyStep({ kind: "equations", left: ["x/(x^2-2)", "0"], right: ["x", "0"] }).status,
    ).not.toBe("invalid");
    expect(
      verifyStep({ kind: "equations", left: ["x/(x-1)", "1/(x-1)"], right: ["x", "1"] }).status,
    ).toBe("invalid");

    const chain = verifyChain(["x", "x+1", "x"]);
    expect(chain.status).toBe("invalid");
    expect(chain.first).toBe(1);
  });

  it("verifies calculus derivatives, rational limits, u-substitution bounds, matrix row-ops, and 408 TCP/paging traces", () => {
    expect(verifyStep({ kind: "derivative", left: "sin(x^2)", right: "cos(x^2)*(2*x)" }).status).toBe("valid");
    expect(verifyStep({ kind: "derivative", left: "-x^2", right: "2*x" }).status).toBe("invalid");
    expect(verifyStep({ kind: "limit", source: "(x^3-1)/(x-1)", at: "1", claim: "3" }).status).toBe("valid");
    expect(verifyStep({
      kind: "substitution",
      data: { source: "2*x+1", target: "x/2", a: "2", b: "1", from: ["0", "1"], to: ["0", "1"] },
    }).status).toBe("invalid");
    expect(verifyStep({
      kind: "matrix",
      before: [["1", "2"], ["3", "4"]],
      operation: { kind: "swap", i: 0, j: 1 },
      after: [["3", "4"], ["1", "2"]],
      factor: "-1",
    }).status).toBe("valid");

    // Wire-boundary DoS guard rejects deep JSON nesting cleanly
    expect(verifyStepJSON("{".repeat(20) + "}".repeat(20)).status).toBe("unknown");

    // Integration through anti-sycophancy-gate op="step" (TCP NewReno + 2-level paging/TLB)
    expect(verifyProbe({
      op: "step",
      step: {
        kind: "tcp",
        flavour: "NewReno",
        initial: { cwnd: 12, ssthresh: 12, recovery: false, credit: 0 },
        rows: [
          { event: { kind: "threeDup", flight: 8 }, claim: { cwnd: 7, ssthresh: 4, recovery: true, credit: 0 } },
          { event: { kind: "extraDup" }, claim: { cwnd: 8, ssthresh: 4, recovery: true, credit: 0 } },
          { event: { kind: "partialAck", segments: 3 }, claim: { cwnd: 6, ssthresh: 4, recovery: true, credit: 0 } },
          { event: { kind: "fullAck" }, claim: { cwnd: 4, ssthresh: 4, recovery: false, credit: 0 } },
        ],
      },
    })).toBe("valid");
  });
});
