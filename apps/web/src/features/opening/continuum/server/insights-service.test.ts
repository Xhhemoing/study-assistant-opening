import type { Sql } from "postgres";
import { describe, expect, it, vi } from "vitest";
import { openingAnalyticsInsightsResponseSchema } from "../insights-types";
import { createInsightsService } from "./insights-service";

const scope = {
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const courseId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const date = "2026-12-06T12:00:00.000Z";
type Counts = { observations: number; cards: number; failures: number; attempts: number; minutes: number; sources: number };
const below: Counts = { observations: 4, cards: 2, failures: 3, attempts: 4, minutes: 14, sources: 0 };
const enough: Counts = { observations: 5, cards: 3, failures: 4, attempts: 8, minutes: 15, sources: 1 };

function fixture(counts: Counts, owned = true) {
  const run = vi.fn(async (query: string, values: unknown[]) => {
    if (query.includes("SELECT c.id") && query.includes("FROM courses c JOIN workspaces w")) {
      expect(values.slice(0, 3)).toEqual([courseId, scope.workspaceId, scope.ownerUserId]);
      return owned ? [{ id: courseId }] : [];
    }
    expect(values).toEqual(expect.arrayContaining([scope.workspaceId, scope.ownerUserId]));
    if (query.includes("AS independent_established_count")) {
      return [{ group_key: courseId, label: "Calculus", total_count: counts.observations, independent_established_count: 2, assisted_pass_count: 2 }];
    }
    if (query.includes("AS active_srs_cards")) {
      return [{ active_srs_cards: counts.cards, breach_count: 1, curve_points: [{ offsetHours: 0, meanRetrievability: 0.944444, p25Retrievability: 0.92 }], at_risk_cards: [] }];
    }
    if (query.includes("AS latest_sample")) {
      return [
        { group_key: courseId, label: "Calculus", bucket: "concept_boundary", cnt: counts.failures, latest_sample: { observationId: courseId, problemId: null, stemPreview: null, occurredAt: date } },
        { group_key: courseId, label: "Calculus", bucket: null, cnt: 2, latest_sample: null },
      ];
    }
    if (query.includes("AS calendar_28d")) {
      expect(values).toContain("UTC");
      return [{
        calendar_28d: Array.from({ length: 28 }, (_, index) => ({
          localDate: new Date(Date.UTC(2026, 11, 6 - 27 + index)).toISOString().slice(0, 10),
          effectiveMinutes: index === 27 ? counts.minutes : 0,
          attemptCount: index === 27 ? counts.attempts : 0,
        })),
        total_minutes: counts.minutes,
        circadian_buckets: [
          { bucket: "morning", effectiveMinutes: 8, attemptCount: 4, scoredCount: 4, independentYieldPct: 75 },
          { bucket: "evening", effectiveMinutes: 7, attemptCount: counts.attempts - 4, scoredCount: counts.attempts - 4, independentYieldPct: 50 },
        ],
      }];
    }
    if (query.includes("AS uploaded_count")) {
      return counts.sources ? [{ media_track: "audio", uploaded_count: counts.sources, parsed_count: 0, linked_count: 0, independent_pass_count: 0 }] : [];
    }
    throw new Error("Unexpected query");
  });
  class Fragment {
    constructor(readonly text: string, readonly values: unknown[]) {}
  }
  function tag(strings: TemplateStringsArray, ...values: unknown[]): unknown {
    const query = strings.reduce((text, chunk, index) => {
      const value = values[index];
      return text + chunk + (value instanceof Fragment ? value.text : index < values.length ? "?" : "");
    }, "");
    const params = values.flatMap(value => value instanceof Fragment ? value.values : [value]);
    if (strings[0].trimStart().startsWith("WITH args") || query.includes("FROM courses c JOIN workspaces w")) {
      return run(query, params);
    }
    return new Fragment(query, params);
  }
  return { sql: run, service: createInsightsService(tag as unknown as Sql) };
}

describe("analytics insights", () => {
  it("returns denominators and suppresses widget details below their thresholds", async () => {
    const { service } = fixture(below);
    const result = await service.getInsights(scope, { tz: "Not/A_Time_Zone" });
    expect(result.scope).toEqual({ workspaceId: scope.workspaceId, timeZone: "UTC", courseId: null });
    expect(result.dualLedger).toMatchObject({ status: "insufficient_data", totalHeadObservations: 4, rows: [] });
    expect(result.decayHorizon48h).toMatchObject({ status: "insufficient_data", activeSrsCards: 2, curvePoints: [], atRiskCards: [] });
    expect(result.rootCauseMatrix).toMatchObject({ status: "insufficient_data", classifiedFailures: 3, unclassifiedFailures: 2, rows: [] });
    expect(result.effectiveFlow).toMatchObject({ status: "insufficient_data", validAttempts: 4, totalEffectiveMinutes: 14, calendar28d: [], goldenWindow: { status: "insufficient_data", buckets: [], peakBucket: null } });
    expect(result.digestionFunnel).toMatchObject({ status: "insufficient_data", totalSources: 0, tracks: [] });
    expect(openingAnalyticsInsightsResponseSchema.parse(result)).toEqual(result);
  });

  it("shows real aggregates at the thresholds and selects the highest-yield window", async () => {
    const { sql, service } = fixture(enough);
    const result = await service.getInsights(scope, { courseId });
    expect(sql).toHaveBeenCalledTimes(6);
    expect(result.dualLedger).toMatchObject({ status: "ready", rows: [{ label: "Calculus", independentPct: 40, assistedWaterPct: 40, weakPct: 20 }] });
    expect(result.decayHorizon48h).toMatchObject({ status: "ready", breachWithin48hCount: 1, curvePoints: [{ meanRetrievability: 0.9444 }] });
    expect(result.rootCauseMatrix).toMatchObject({ status: "ready", classifiedFailures: 4, unclassifiedFailures: 2, rows: [{ counts: { concept_boundary: 4, premise_omission: 0, algebraic_slip: 0, representation_gap: 0 } }] });
    expect(result.effectiveFlow).toMatchObject({ status: "ready", goldenWindow: { status: "ready", peakBucket: "morning" } });
    expect(result.effectiveFlow.calendar28d).toHaveLength(28);
    expect(result.effectiveFlow.calendar28d.at(-1)).toMatchObject({ localDate: "2026-12-06", effectiveMinutes: 15, level: 1 });
    expect(result.effectiveFlow.goldenWindow.buckets).toHaveLength(4);
    expect(result.digestionFunnel).toMatchObject({ status: "ready", tracks: [{ mediaTrack: "audio", uploadedCount: 1, bottleneckStage: "parse" }] });
    expect(openingAnalyticsInsightsResponseSchema.parse(result)).toEqual(result);
  });

  it("requires both attempt count and effective time for the calendar", async () => {
    const { service } = fixture({ ...enough, minutes: 14.9 });
    expect((await service.getInsights(scope, {})).effectiveFlow.status).toBe("insufficient_data");
  });

  it("rejects an invalid course ID before querying and a foreign course before aggregating", async () => {
    const { sql, service } = fixture(enough, false);
    await expect(service.getInsights(scope, { courseId: "" })).rejects.toMatchObject({ name: "ZodError" });
    expect(sql).not.toHaveBeenCalled();
    await expect(service.getInsights(scope, { courseId })).rejects.toMatchObject({ status: 404 });
    expect(sql).toHaveBeenCalledTimes(1);
  });
});
