import { describe, expect, it } from "vitest";
import {
  BUILTIN_CS408_SYSTEMS_CARTRIDGE,
  BUILTIN_MATH_CALC_CARTRIDGE,
  classifyVerificationEvidence,
  createDisciplineCartridgeRegistry,
  createDraftBus,
  reduceDraftBus,
  type DisciplineCartridge,
} from "./universal-study-kernel";

describe("Universal Study Kernel — Cartridge Registry, V/E Orthogonality & Draft Bus", () => {
  it("plugs in a brand-new discipline (e.g. Law Case V3 + Linear Algebra V2) with ZERO kernel modifications and enforces V/E orthogonality", async () => {
    const lawCaseCartridge: DisciplineCartridge = {
      id: "law.civil",
      version: "1.0.0",
      titleZh: "法考民法案例要件分析",
      recommendedSurfaces: ["deep_atelier", "single_shot_or"],
      verifiers: [
        {
          id: "open-case-rubric",
          version: "v1",
          acceptedInputSchema: "law.essay.v1",
          tier: "V3",
          verify: () => ({
            tier: "V3",
            rubricVersion: "2026.1",
            observations: ["已识别善意取得三要件", "遗漏无权处分前提论证"],
          }),
        },
        {
          id: "statute-dual-lock",
          version: "v1",
          acceptedInputSchema: "law.duallock.v1",
          tier: "V2",
          verify: ({ input }) => {
            const ans = input as { conclusion: boolean; premise: boolean };
            return {
              tier: "V2",
              verdict: ans.conclusion && ans.premise ? "pass" : "fail",
              certificateRef: "cert:law:311",
              conclusionValid: ans.conclusion,
              requiredPremisesValid: ans.premise,
            };
          },
        },
      ],
    };

    const registry = createDisciplineCartridgeRegistry([
      BUILTIN_MATH_CALC_CARTRIDGE,
      BUILTIN_CS408_SYSTEMS_CARTRIDGE,
      lawCaseCartridge,
    ]);

    expect(registry.listDisciplines()).toHaveLength(3);

    // V3 open essay feedback MUST NEVER masquerade as formal verified_current mastery!
    const v3Verifier = registry.resolveVerifier("law.civil", "1.0.0", "open-case-rubric", "v1")!;
    const v3Res = await v3Verifier.verify({ attemptId: "a1", itemVersionId: "iv1", input: "...", privateSpec: null });
    expect(classifyVerificationEvidence(v3Res, true)).toBe("advisory");

    // V2 dual-lock with right conclusion but missing required premise MUST be classified "incorrect"
    const v2Verifier = registry.resolveVerifier("law.civil", "1.0.0", "statute-dual-lock", "v1")!;
    const v2Half = await v2Verifier.verify({
      attemptId: "a2",
      itemVersionId: "iv2",
      input: { conclusion: true, premise: false },
      privateSpec: null,
    });
    expect(classifyVerificationEvidence(v2Half, true)).toBe("incorrect");

    const v2Full = await v2Verifier.verify({
      attemptId: "a3",
      itemVersionId: "iv2",
      input: { conclusion: true, premise: true },
      privateSpec: null,
    });
    expect(classifyVerificationEvidence(v2Full, true)).toBe("verified_current");

    // Runtime fail-closed checks: empty proofRef or unknown runtime tier MUST fall back to "advisory"
    expect(
      classifyVerificationEvidence({ tier: "V1", verdict: "pass", proofRef: "   " }, true),
    ).toBe("advisory");
    expect(
      classifyVerificationEvidence({ tier: "ROGUE_TIER" } as never, true),
    ).toBe("advisory");

    // Cross-discipline isolation: Math cartridge MUST reject CS408 page_bits specs and null specs
    const mathVerifier = registry.resolveVerifier("math.calculus", "1.0.0", "exact-structural-oracle", "sv1")!;
    expect(
      await mathVerifier.verify({ attemptId: "a4", itemVersionId: "iv4", input: "0x00123A98", privateSpec: null }),
    ).toEqual({ tier: "unverified", reason: "invalid_or_cross_discipline_spec" });
    expect(
      await mathVerifier.verify({
        attemptId: "a5",
        itemVersionId: "iv5",
        input: "0x00123A98",
        privateSpec: {
          family: "page_bits",
          instance: { branch: "single_level_hit", vaUnsigned32: 0xfedcba98, pfn: 0x00123, present: true },
          identity: { skillId: "cs408.vm", exactContentHash: "h1", shapeKey: "s", decisions: [] },
        },
      }),
    ).toEqual({ tier: "unverified", reason: "invalid_or_cross_discipline_spec" });
  });

  it("preserves newer unsaved draft edits when an older in-flight save ACK arrives", () => {
    const key = { scope: "course:lin-alg:item-9", epoch: 1 };
    let bus = createDraftBus(key, { schema: "linalg.matrix.v1", value: "rank=1" }, 3);

    bus = reduceDraftBus(bus, { kind: "edit", key, draft: { schema: "linalg.matrix.v1", value: "rank=2" } });
    bus = reduceDraftBus(bus, { kind: "queue_save", key, mutationId: "mut-1" });
    expect(bus.pending?.expectedVersion).toBe(3);
    expect(bus.editSeq).toBe(1);

    // User types a newer edit WHILE mut-1 is still awaiting server ACK!
    bus = reduceDraftBus(bus, { kind: "edit", key, draft: { schema: "linalg.matrix.v1", value: "rank=3 (full)" } });
    expect(bus.editSeq).toBe(2);

    // Server ACK for mut-1 arrives: version advances 3->4, savedSeq=1, BUT draft MUST remain "rank=3 (full)"!
    bus = reduceDraftBus(bus, {
      kind: "saved",
      key,
      receipt: { key, mutationId: "mut-1", expectedVersion: 3, committedVersion: 4 },
    });
    expect(bus.version).toBe(4);
    expect(bus.savedSeq).toBe(1);
    expect(bus.editSeq).toBe(2);
    expect(bus.draft.value).toBe("rank=3 (full)");

    // Events from a stale epoch or another item scope are strictly ignored
    const wrongKey = { scope: "course:lin-alg:item-9", epoch: 0 };
    const untouched = reduceDraftBus(bus, {
      kind: "edit",
      key: wrongKey,
      draft: { schema: "linalg.matrix.v1", value: "SPOILER_LEAK" },
    });
    expect(untouched).toBe(bus);

    // save_failed preserves original mutationId on retry; conflict can be cleanly resolved via resolve_conflict
    bus = reduceDraftBus(bus, { kind: "queue_save", key, mutationId: "mut-retry-orig" });
    bus = reduceDraftBus(bus, { kind: "save_failed", key, mutationId: "mut-retry-orig" });
    expect(bus.pending).toBeNull();
    bus = reduceDraftBus(bus, { kind: "queue_save", key, mutationId: "mut-new-ignored" });
    expect(bus.pending?.mutationId).toBe("mut-retry-orig");

    bus = reduceDraftBus(bus, { kind: "conflict", key, mutationId: "mut-retry-orig" });
    expect(bus.conflict).toBe(true);
    bus = reduceDraftBus(bus, { kind: "resolve_conflict", key, remoteVersion: 7 });
    expect(bus.conflict).toBe(false);
    expect(bus.version).toBe(7);
  });
});
