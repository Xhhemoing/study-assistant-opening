import { describe, expect, it } from "vitest";
import { assetGraphPageSchema } from "@aistudy/contracts";
import { readSeriesCheck, SERIES_MARK, seriesExampleGraph, seriesOutcome } from "./series-map-example-model";
describe("series example evidence", () => {
  it.each([
    [[0, 1], [false, false], "再辨比较方向"],
    [[2, 0], [false, false], "再练选择上界"],
    [[2, 1], [true, false], "换题撤去提示"],
    [[2, 1], [false, false], "换题说明理由"],
  ])("selects next practice from both answers and actual hint use", (answers, hints, label) => {
    const check = readSeriesCheck({ answers, hints, attached: true });
    expect(seriesOutcome(check)?.label).toBe(label);
    const graph = seriesExampleGraph(check);
    expect(graph.nodes.find(n => n.id === SERIES_MARK)?.label).toBe(label);
    expect(assetGraphPageSchema.safeParse({ ...graph, asOf: "2026-11-19T00:00:00.000Z", completeness: "complete", warnings: [], detail: null, page: { nextCursor: null } }).success).toBe(true);
  });
  it("does not attach unrequested or incomplete evidence, nor promote paper review to an answer", () => {
    const check = readSeriesCheck({ answers: [2], hints: [true], attached: true, reviewed: true });
    expect(check).toMatchObject({ answers: [2], attached: false, reviewed: true });
    expect(seriesOutcome(check)).toBeNull();
    expect(seriesExampleGraph(check).nodes.some(n => n.id === SERIES_MARK)).toBe(false);
    expect(seriesExampleGraph(readSeriesCheck({ answers: [2, 1] })).nodes.some(n => n.id === SERIES_MARK)).toBe(false);
  });
});
