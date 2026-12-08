import { describe, expect, it } from "vitest";
import {
  ANON_SEAL_CLAIM_TICKET_TTL_MS,
  MAX_ICEBREAKER_SEALS_PER_ACCOUNT,
  RUBRIC_DIMENSIONS,
  anonSealClaimTicketSchema,
  errorClassificationSchema,
  evaluateRubricMicroFollowup,
  sealVisualStateSchema,
  type RubricCheckPoint,
} from "./anon-seal-claim.v1";

const SAMPLE_JTI = "33333333-3333-4333-8333-333333333333";

function buildRubric(passFlags: [boolean, boolean, boolean]): RubricCheckPoint[] {
  return [
    {
      id: "core_mechanism",
      passed: passFlags[0],
      label: "Core mechanism",
      explanation: "Excises singularity via punched hole boundary.",
      evidenceQuote: "∮_L - ∮_{C_ε} = ∬_{D_ε} 0 dxdy",
    },
    {
      id: "boundary_condition",
      passed: passFlags[1],
      label: "Boundary condition",
      explanation: "P, Q must be C¹ across the punctured region.",
    },
    {
      id: "intuitive_explanation",
      passed: passFlags[2],
      label: "Intuitive explanation",
      explanation: "Deformation invariance keeps winding contribution ±2π independent of ε.",
    },
  ];
}

describe("SealVisualState & AnonSealClaimTicket", () => {
  it("validates all 4 visual seal states and enforces the 24h ticket TTL & 2-seal account cap", () => {
    expect(MAX_ICEBREAKER_SEALS_PER_ACCOUNT).toBe(2);
    expect(sealVisualStateSchema.options).toEqual([
      "unverified",
      "assisted_hollow",
      "exam_amber",
      "verified_celadon",
    ]);

    const issuedAt = 1_765_000_000_000;
    const valid = anonSealClaimTicketSchema.parse({
      v: 1,
      jti: SAMPLE_JTI,
      exampleId: "cn-green-theorem",
      atomId: "calc_vector_green_singularity_hole",
      sealState: "verified_celadon",
      issuedAt,
      expiresAt: issuedAt + ANON_SEAL_CLAIM_TICKET_TTL_MS,
      clientBindHash: "0123456789abcdef0123456789abcdef",
    });
    expect(valid.sealState).toBe("verified_celadon");

    expect(() =>
      anonSealClaimTicketSchema.parse({
        ...valid,
        expiresAt: issuedAt + ANON_SEAL_CLAIM_TICKET_TTL_MS + 1,
      }),
    ).toThrow();

    expect(() =>
      anonSealClaimTicketSchema.parse({
        ...valid,
        sealState: "assisted_hollow",
      }),
    ).toThrow();
  });
});

describe("Transparent 3-point rubric, 15s micro-followup, and slip separation", () => {
  it("awards verified_celadon when all 3 rubric points pass", () => {
    expect(RUBRIC_DIMENSIONS).toEqual([
      "core_mechanism",
      "boundary_condition",
      "intuitive_explanation",
    ]);

    const decision = evaluateRubricMicroFollowup({
      checkpoints: buildRubric([true, true, true]),
    });
    expect(decision).toEqual({
      outcome: "award_celadon_seal",
      sealState: "verified_celadon",
      missingPoint: null,
      followupWindowSeconds: null,
      writesMisconceptionMemory: false,
    });
  });

  it("triggers a single 15s micro-followup when 2/3 points pass", () => {
    const decision = evaluateRubricMicroFollowup({
      checkpoints: buildRubric([true, false, true]),
      followupPrompts: {
        boundary_condition: "Does it still hold if the singularity lies inside D?",
      },
    });
    expect(decision).toEqual({
      outcome: "trigger_micro_followup",
      sealState: "unverified",
      missingPoint: "boundary_condition",
      followupWindowSeconds: 15,
      promptHint: "Does it still hold if the singularity lies inside D?",
      writesMisconceptionMemory: false,
    });
  });

  it("separates arithmetic/sign slips from genuine misconceptions for bitemporal memory", () => {
    expect(errorClassificationSchema.options).toEqual(["slip", "misconception"]);

    const slipDecision = evaluateRubricMicroFollowup({
      checkpoints: buildRubric([true, false, false]),
      errorClassification: "slip",
    });
    expect(slipDecision).toEqual({
      outcome: "needs_review",
      sealState: "unverified",
      missingPoints: ["boundary_condition", "intuitive_explanation"],
      errorClassification: "slip",
      writesMisconceptionMemory: false,
    });

    const misconceptionDecision = evaluateRubricMicroFollowup({
      checkpoints: buildRubric([false, false, false]),
      errorClassification: "misconception",
      assistedExposed: true,
    });
    expect(misconceptionDecision).toEqual({
      outcome: "needs_review",
      sealState: "assisted_hollow",
      missingPoints: ["core_mechanism", "boundary_condition", "intuitive_explanation"],
      errorClassification: "misconception",
      writesMisconceptionMemory: true,
    });
  });
});
