import { describe, expect, it } from "vitest";
import {
  buildSafeCurveSvgPath,
  parseJingweiSceneJson,
  simulatePageReplacement,
} from "./scene";

const PLOT = { x: 56, y: 26, w: 472, h: 232 };

describe("jingwei-scene deterministic visual primitives & R3 red-team invariants", () => {
  it("splits 1/x and tan(x) across singularities into disjoint M subpaths and clips ln(x) cleanly to yMin", () => {
    const inv = buildSafeCurveSvgPath({ id: "c1", fn: "1/x", role: "primary" }, [-3, 3], [-5, 5], PLOT);
    expect((inv.match(/M/g) ?? []).length).toBeGreaterThanOrEqual(2);

    const tan = buildSafeCurveSvgPath({ id: "c2", fn: "tan(x)", role: "primary" }, [-3, 3], [-4, 4], PLOT);
    expect((tan.match(/M/g) ?? []).length).toBeGreaterThanOrEqual(3);

    const ln = buildSafeCurveSvgPath({ id: "c3", fn: "ln(x)", role: "primary" }, [-1, 4], [-2, 2], PLOT);
    expect(ln.startsWith("M")).toBe(true);
    const firstY = Number(ln.slice(1).split(" ")[0]!.split(",")[1]);
    expect(Math.abs(firstY - (PLOT.y + PLOT.h))).toBeLessThan(0.5);
  });

  it("deterministically simulates LRU and FIFO page replacement and overrides contradictory captions", () => {
    const lru = simulatePageReplacement({
      capacity: 3,
      policy: "LRU",
      sequence: ["7", "0", "1", "2", "0", "3"],
      captions: { "4": "发生缺页并淘汰了页面 1" }, // intentionally contradictory on HIT step
    });
    expect(lru[3]).toMatchObject({ slots: ["2", "0", "1"], status: "EVICT", evicted: "7" });
    expect(lru[4]).toMatchObject({ slots: ["2", "0", "1"], status: "HIT", evicted: null });
    expect(lru[4]!.caption).toContain("命中");
    expect(lru[5]).toMatchObject({ slots: ["2", "0", "3"], status: "EVICT", evicted: "1" });

    const fifo = simulatePageReplacement({
      capacity: 3,
      policy: "FIFO",
      sequence: ["7", "0", "1", "2", "0", "3"],
    });
    expect(fifo[5]).toMatchObject({ status: "EVICT", evicted: "0" });
  });

  it("strips decorative emojis and prunes dangling links when parsing jingwei-scene JSON", () => {
    const scene = parseJingweiSceneJson(JSON.stringify({
      kind: "concept_stage",
      title: "单链表插入节点🚀",
      skeleton: "pipeline_chain",
      items: [{ id: "a", label: "前驱 A" }, { id: "b", label: "后继 B" }],
      links: [
        { id: "ok", from: "a", to: "b" },
        { id: "dangling", from: "a", to: "missing" },
      ],
      steps: [
        { focus_ids: ["a"], cancel_ids: [], caption: "先看前驱节点 A → B。" },
        { focus_ids: ["b"], cancel_ids: [], caption: "再接好后继节点 B。" },
      ],
    }));
    expect(scene).not.toBeNull();
    expect(scene?.title).toBe("单链表插入节点");
    if (scene?.kind === "concept_stage") {
      expect(scene.links).toHaveLength(1);
      expect(scene.steps[0]!.caption).toContain("→");
    }
  });
});
