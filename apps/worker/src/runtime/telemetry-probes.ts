import { createHash } from "node:crypto";
import { makeSuperAgentProviderInput, type SuperAgentPassage } from "@aistudy/ai";
import {
  TELEMETRY_PROBE_THRESHOLDS_V1,
  evaluateTelemetryProbeSample,
  type AgentStepKind,
  type ProviderInput,
  type TelemetryProbeAlertCode,
  type TelemetryProbeWindowSample,
} from "@aistudy/contracts";

export { TELEMETRY_PROBE_THRESHOLDS_V1 };

export const DEFAULT_TELEMETRY_WINDOW_CAPACITY = 100;

export type RunTelemetryProbes = {
  ttftMs: number;
  cachedTokens: number;
  promptTokens: number;
  actualDcu: number;
  costUsdMicros?: number;
  costCnyMicros?: number;
  costUsd?: number;
  costCny?: number;
  zombieRecoveredCount?: number;
  systemPromptPrefixSha256?: string;
};

export type AgentRunTelemetryJsonb = {
  ttftMs: number;
  promptTokens: number;
  cachedTokens: number;
  actualDcu: number;
  costUsdMicros: number;
  costCnyMicros?: number;
  zombieRecovered: number;
  window: {
    size: number;
    ttftP95Ms: number;
    kvCacheHitRate: number;
    costPerDcuUsd: number;
    costPerDcuCny?: number;
    zombieReclaimRate: number;
    systemPromptPrefixSha256Identical: boolean;
    alerts: TelemetryProbeAlertCode[];
  };
};

export type ProbeWindowEvaluation = {
  windowSize: number;
  ttftP95Ms: number;
  kvCacheHitRate: number;
  costPerDcuUsd: number;
  costPerDcuCny?: number;
  zombieReclaimRate: number;
  zombieRate: number;
  systemPromptPrefixSha256Identical: boolean;
  alerts: TelemetryProbeAlertCode[];
  telemetryJsonb: AgentRunTelemetryJsonb;
};

type NormalizedProbeEntry = {
  ttftMs: number;
  cachedTokens: number;
  promptTokens: number;
  actualDcu: number;
  costUsdMicros: number;
  hasUsd: boolean;
  costCnyMicros: number;
  hasCny: boolean;
  zombieRecoveredCount: number;
  systemPromptPrefixSha256?: string;
};

function computeP95(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1));
  return sorted[index]!;
}

export function createTelemetryProbeRingBuffer(capacity = DEFAULT_TELEMETRY_WINDOW_CAPACITY) {
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new RangeError("Telemetry ring buffer capacity must be a positive integer");
  }
  const ring: Array<NormalizedProbeEntry | undefined> = new Array(capacity);
  let head = 0;
  let count = 0;

  function activeEntries(): NormalizedProbeEntry[] {
    const out: NormalizedProbeEntry[] = [];
    const start = count < capacity ? 0 : head;
    for (let i = 0; i < count; i++) {
      const entry = ring[(start + i) % capacity];
      if (entry) out.push(entry);
    }
    return out;
  }

  function record(probe: RunTelemetryProbes): ProbeWindowEvaluation {
    const ttftMs = Math.max(0, probe.ttftMs);
    const promptTokens = Math.max(0, Math.trunc(probe.promptTokens));
    const cachedTokens = Math.max(0, Math.min(promptTokens, Math.trunc(probe.cachedTokens)));
    const actualDcu = Math.max(0, Math.trunc(probe.actualDcu));
    const hasUsd = probe.costUsdMicros !== undefined || probe.costUsd !== undefined;
    const costUsdMicros =
      probe.costUsdMicros !== undefined
        ? Math.max(0, probe.costUsdMicros)
        : probe.costUsd !== undefined
          ? Math.max(0, Math.round(probe.costUsd * 1_000_000))
          : 0;
    const hasCny = probe.costCnyMicros !== undefined || probe.costCny !== undefined;
    const costCnyMicros =
      probe.costCnyMicros !== undefined
        ? Math.max(0, probe.costCnyMicros)
        : probe.costCny !== undefined
          ? Math.max(0, Math.round(probe.costCny * 1_000_000))
          : 0;
    const zombieRecoveredCount = Math.max(0, Math.trunc(probe.zombieRecoveredCount ?? 0));

    const entry: NormalizedProbeEntry = {
      ttftMs,
      cachedTokens,
      promptTokens,
      actualDcu,
      costUsdMicros,
      hasUsd,
      costCnyMicros,
      hasCny,
      zombieRecoveredCount,
      ...(probe.systemPromptPrefixSha256
        ? { systemPromptPrefixSha256: probe.systemPromptPrefixSha256 }
        : {}),
    };

    ring[head] = entry;
    head = (head + 1) % capacity;
    if (count < capacity) count += 1;

    const entries = activeEntries();
    const ttftP95Ms = computeP95(entries.map((item) => item.ttftMs));

    let sumCached = 0;
    let sumPrompt = 0;
    let sumDcu = 0;
    let sumUsdMicros = 0;
    let anyUsd = false;
    let sumCnyMicros = 0;
    let anyCny = false;
    let sumZombies = 0;
    const prefixHashes = new Set<string>();

    for (const item of entries) {
      sumCached += item.cachedTokens;
      sumPrompt += item.promptTokens;
      sumDcu += item.actualDcu;
      if (item.hasUsd) {
        anyUsd = true;
        sumUsdMicros += item.costUsdMicros;
      }
      if (item.hasCny) {
        anyCny = true;
        sumCnyMicros += item.costCnyMicros;
      }
      sumZombies += item.zombieRecoveredCount;
      if (item.systemPromptPrefixSha256) {
        prefixHashes.add(item.systemPromptPrefixSha256);
      }
    }

    const kvCacheHitRate =
      sumPrompt > 0 ? Math.min(1, Math.max(0, sumCached / sumPrompt)) : 1;
    const costPerDcuUsd =
      sumDcu > 0 && anyUsd ? sumUsdMicros / 1_000_000 / sumDcu : 0;
    const costPerDcuCny =
      anyCny ? (sumDcu > 0 ? sumCnyMicros / 1_000_000 / sumDcu : 0) : undefined;
    const zombieReclaimRate =
      entries.length > 0 ? Math.min(1, Math.max(0, sumZombies / entries.length)) : 0;
    const systemPromptPrefixSha256Identical = prefixHashes.size <= 1;

    const sample: TelemetryProbeWindowSample = {
      ttftP95Ms,
      kvCacheHitRate,
      unitDcuCostUsd: costPerDcuUsd,
      ...(costPerDcuCny !== undefined ? { unitDcuCostCny: costPerDcuCny } : {}),
      zombieReclaimRate,
      systemPromptPrefixSha256Identical,
    };

    const alerts = evaluateTelemetryProbeSample(sample);

    const telemetryJsonb: AgentRunTelemetryJsonb = {
      ttftMs,
      promptTokens,
      cachedTokens,
      actualDcu,
      costUsdMicros,
      ...(hasCny ? { costCnyMicros } : {}),
      zombieRecovered: zombieRecoveredCount,
      window: {
        size: entries.length,
        ttftP95Ms,
        kvCacheHitRate,
        costPerDcuUsd,
        ...(costPerDcuCny !== undefined ? { costPerDcuCny } : {}),
        zombieReclaimRate,
        systemPromptPrefixSha256Identical,
        alerts,
      },
    };

    return {
      windowSize: entries.length,
      ttftP95Ms,
      kvCacheHitRate,
      costPerDcuUsd,
      ...(costPerDcuCny !== undefined ? { costPerDcuCny } : {}),
      zombieReclaimRate,
      zombieRate: zombieReclaimRate,
      systemPromptPrefixSha256Identical,
      alerts,
      telemetryJsonb,
    };
  }

  function reset(): void {
    ring.fill(undefined);
    head = 0;
    count = 0;
  }

  return {
    capacity,
    size: () => count,
    record,
    reset,
  };
}

const defaultProbeRingBuffer = createTelemetryProbeRingBuffer(DEFAULT_TELEMETRY_WINDOW_CAPACITY);

export function recordProbeWindowAndAlert(probe: RunTelemetryProbes): ProbeWindowEvaluation {
  return defaultProbeRingBuffer.record(probe);
}

export function resetDefaultProbeWindow(): void {
  defaultProbeRingBuffer.reset();
}

export type PromptPrefixKindVerification = {
  kind: Exclude<AgentStepKind, "system_query">;
  prefixSha256ContextA: string;
  prefixSha256ContextB: string;
  identical: boolean;
  skillInjectedInPrefix: boolean;
  skillDisclosedViaToolResult: boolean;
};

export type SystemPromptPrefixVerificationReport = {
  ok: boolean;
  checkedKinds: PromptPrefixKindVerification[];
  errors: string[];
};

const sha256Hex = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

/**
 * Probe #5: Deterministic static verifier asserting System Prompt prefix SHA-256 is
 * 100% identical across distinct document contexts and confirming `SKILL.md` is never
 * injected into the System Prompt prefix (only appended as a trailing `tool_result`).
 */
export function verifySystemPromptPrefixStability(
  buildProviderInput: typeof makeSuperAgentProviderInput = makeSuperAgentProviderInput,
): SystemPromptPrefixVerificationReport {
  const kinds: ReadonlyArray<Exclude<AgentStepKind, "system_query">> = [
    "cited_answer",
    "blind_quiz",
    "candidate_cards",
    "sprint_draft",
  ];

  const docContextA: SuperAgentPassage[] = [
    {
      id: "chunk-green-1",
      sourceId: "11111111-1111-4111-8111-111111111111",
      sourceVersion: 1,
      label: "格林公式奇点挖洞法讲义.pdf",
      page: 2,
      text: "当区域 D 内存在奇点 (0,0) 时，需以微圆周 C_epsilon 挖去奇点再应用格林公式。",
    },
  ];

  const docContextB: SuperAgentPassage[] = [
    {
      id: "chunk-attn-1",
      sourceId: "22222222-2222-4222-8222-222222222222",
      sourceVersion: 3,
      label: "Attention-Is-All-You-Need.pdf",
      page: 4,
      text: "Scaled Dot-Product Attention divides QK^T by sqrt(d_k) to prevent softmax saturation.",
    },
    {
      id: "chunk-attn-2",
      sourceId: "22222222-2222-4222-8222-222222222222",
      sourceVersion: 3,
      label: "Attention-Is-All-You-Need.pdf",
      page: 5,
      text: "Multi-head attention projects queries, keys and values h times with learned linear projections.",
    },
  ];

  const progressiveSkillToolMessages: NonNullable<ProviderInput["toolMessages"]> = [
    {
      role: "assistant",
      calls: [
        {
          id: "call_skill_disclosure_1",
          name: "list_materials",
          arguments: "{}",
        },
      ],
    },
    {
      role: "tool",
      callId: "call_skill_disclosure_1",
      text: "# SKILL.md (Progressive Disclosure)\nVerify singularity boundary orientation counterclockwise.",
    },
  ];

  const checkedKinds: PromptPrefixKindVerification[] = [];
  const errors: string[] = [];

  for (const kind of kinds) {
    const inputA = buildProviderInput({
      kind,
      goalText: "推导格林公式在原点的挖洞积分路径",
      steerInstruction: "重点核对内边界顺时针方向",
      passages: docContextA,
      mode: "explain",
      toolMessages: progressiveSkillToolMessages,
      allowTools: true,
    });

    const inputB = buildProviderInput({
      kind,
      goalText: "Explain why sqrt(d_k) stabilizes gradient variance in Eq.(1)",
      steerInstruction: null,
      passages: docContextB,
      mode: "explain",
      allowTools: true,
    });

    const prefixSha256ContextA = sha256Hex(inputA.instruction);
    const prefixSha256ContextB = sha256Hex(inputB.instruction);
    const identical = prefixSha256ContextA === prefixSha256ContextB;
    const skillInjectedInPrefix =
      inputA.instruction.includes("SKILL.md") ||
      inputA.instruction.includes("格林公式") ||
      inputB.instruction.includes("Scaled Dot-Product");
    const skillDisclosedViaToolResult = Boolean(
      inputA.toolMessages?.some(
        (msg) => msg.role === "tool" && msg.text.includes("SKILL.md"),
      ),
    );

    if (!identical) {
      errors.push(
        `System Prompt prefix SHA-256 drifted for kind "${kind}": ${prefixSha256ContextA} !== ${prefixSha256ContextB}`,
      );
    }
    if (skillInjectedInPrefix) {
      errors.push(
        `System Prompt prefix for kind "${kind}" was polluted by SKILL.md or document passage content`,
      );
    }
    if (!skillDisclosedViaToolResult) {
      errors.push(
        `Progressive SKILL.md tool_result was not preserved on trailing toolMessages for kind "${kind}"`,
      );
    }

    checkedKinds.push({
      kind,
      prefixSha256ContextA,
      prefixSha256ContextB,
      identical,
      skillInjectedInPrefix,
      skillDisclosedViaToolResult,
    });
  }

  return {
    ok: errors.length === 0,
    checkedKinds,
    errors,
  };
}
