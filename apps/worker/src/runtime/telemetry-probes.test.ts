import { beforeEach, describe, expect, it } from "vitest";
import { makeSuperAgentProviderInput } from "@aistudy/ai";
import { runCiPromptPrefixCheck } from "../../../../scripts/ci-prompt-prefix-check";
import {
  createTelemetryProbeRingBuffer,
  recordProbeWindowAndAlert,
  resetDefaultProbeWindow,
  verifySystemPromptPrefixStability,
} from "./telemetry-probes";

describe("telemetry-probes & ci-prompt-prefix-check", () => {
  beforeEach(() => {
    resetDefaultProbeWindow();
  });

  it("maintains a 100-run sliding ring buffer, evicts run #1 on run #101, and emits compact JSONB without false alerts", () => {
    const ring = createTelemetryProbeRingBuffer(100);

    // Push 10 runs with extremely slow TTFT (9,000ms) followed by 100 healthy runs (1,200ms).
    // Once 100 healthy runs enter the 100-slot ring buffer, all 10 slow runs are evicted!
    for (let i = 0; i < 10; i++) {
      ring.record({
        ttftMs: 9_000,
        promptTokens: 10_000,
        cachedTokens: 6_000,
        actualDcu: 10,
        costUsdMicros: 3_500, // $0.00035 / dCU <= $0.00052
        costCnyMicros: 16_000, // ¥0.0016 / dCU <= ¥0.0021
        zombieRecoveredCount: 0,
      });
    }

    let latest = ring.record({
      ttftMs: 1_200,
      promptTokens: 10_000,
      cachedTokens: 6_000,
      actualDcu: 10,
      costUsdMicros: 3_500,
      costCnyMicros: 16_000,
      zombieRecoveredCount: 0,
    });
    // At 11 runs (10 slow + 1 fast), p95 is still 9,000ms -> alert active.
    expect(latest.alerts).toContain("ttft_p95_exceeded");

    for (let i = 0; i < 99; i++) {
      latest = ring.record({
        ttftMs: 1_200,
        promptTokens: 10_000,
        cachedTokens: 6_000,
        actualDcu: 10,
        costUsdMicros: 3_500,
        costCnyMicros: 16_000,
        zombieRecoveredCount: 0,
      });
    }

    expect(ring.size()).toBe(100);
    expect(latest.windowSize).toBe(100);
    expect(latest.ttftP95Ms).toBe(1_200);
    expect(latest.kvCacheHitRate).toBeCloseTo(0.6, 5);
    expect(latest.costPerDcuUsd).toBeCloseTo(0.00035, 7);
    expect(latest.costPerDcuCny).toBeCloseTo(0.0016, 6);
    expect(latest.zombieReclaimRate).toBe(0);
    expect(latest.alerts).toEqual([]);
    expect(latest.telemetryJsonb).toMatchObject({
      ttftMs: 1_200,
      promptTokens: 10_000,
      cachedTokens: 6_000,
      actualDcu: 10,
      costUsdMicros: 3_500,
      costCnyMicros: 16_000,
      zombieRecovered: 0,
    });
  });

  it("triggers exact guardrail alerts for TTFT p95 > 4500ms, KV-cache < 40%, unit dCU USD/CNY cost overrun, zombie rate > 2%, and prefix drift", () => {
    recordProbeWindowAndAlert({
      ttftMs: 5_200,
      promptTokens: 10_000,
      cachedTokens: 2_500, // 25% < 40%
      actualDcu: 10,
      costUsdMicros: 6_000, // $0.00060 / dCU > $0.00052
      costCnyMicros: 25_000, // ¥0.0025 / dCU > ¥0.0021
      zombieRecoveredCount: 1, // 1 / 1 = 100% > 2%
      systemPromptPrefixSha256: "hash-a",
    });

    const second = recordProbeWindowAndAlert({
      ttftMs: 5_400,
      promptTokens: 10_000,
      cachedTokens: 2_000,
      actualDcu: 10,
      costUsdMicros: 6_200,
      costCnyMicros: 26_000,
      zombieRecoveredCount: 0,
      systemPromptPrefixSha256: "hash-drifted-b",
    });

    expect(second.alerts).toEqual([
      "ttft_p95_exceeded",
      "kv_cache_hit_rate_low",
      "unit_dcu_cost_usd_exceeded",
      "unit_dcu_cost_cny_exceeded",
      "zombie_reclaim_rate_exceeded",
      "system_prompt_prefix_drift",
    ]);
  });

  it("verifies System Prompt prefix SHA-256 is 100% identical across distinct document contexts and fails if SKILL.md pollutes prefix", () => {
    const passReport = runCiPromptPrefixCheck();
    expect(passReport.ok).toBe(true);
    expect(passReport.errors).toEqual([]);
    expect(passReport.checkedKinds).toHaveLength(4);
    for (const item of passReport.checkedKinds) {
      expect(item.identical).toBe(true);
      expect(item.skillInjectedInPrefix).toBe(false);
      expect(item.skillDisclosedViaToolResult).toBe(true);
      expect(item.prefixSha256ContextA).toMatch(/^[0-9a-f]{64}$/u);
    }

    // Simulate a broken prompt builder that dynamically splices SKILL.md or passage labels into instruction prefix.
    const driftedReport = verifySystemPromptPrefixStability((input) => {
      const base = makeSuperAgentProviderInput(input);
      const skillLeak = input.toolMessages?.length ? " [Dynamic SKILL.md injected]" : "";
      return {
        ...base,
        instruction: `${base.instruction}${skillLeak}`,
      };
    });

    expect(driftedReport.ok).toBe(false);
    expect(driftedReport.errors.length).toBeGreaterThan(0);
    expect(driftedReport.checkedKinds.every((k) => !k.identical && k.skillInjectedInPrefix)).toBe(true);
  });
});
