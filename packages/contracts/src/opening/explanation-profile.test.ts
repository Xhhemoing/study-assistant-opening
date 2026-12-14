import { describe, expect, it } from "vitest";
import {
  DEFAULT_OPENING_AI_SETTINGS,
  explanationProfilePatchRequestSchema,
  explanationProfileSchema,
  openingAiSettingsSchema,
  parseStoredOpeningAiSettings,
} from "./index";

const NOW = "2026-12-14T00:00:00.000Z";

describe("explanationProfile contract & read-side fault isolation", () => {
  it("preserves 100% compatibility with legacy ai_settings lacking explanationProfile", () => {
    const legacy = { ...DEFAULT_OPENING_AI_SETTINGS, dailyCapCents: 500, budgetConfirmedAt: NOW };
    const parsed = openingAiSettingsSchema.safeParse(legacy);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.explanationProfile).toBeUndefined();
  });

  it("strictly rejects malformed explanationProfile on write boundary without silent swallowing", () => {
    const bad = {
      ...DEFAULT_OPENING_AI_SETTINGS,
      explanationProfile: { schemaVersion: 1, preferredForms: [{ form: "unknown_form" }], updatedAt: NOW },
    };
    expect(openingAiSettingsSchema.safeParse(bad).success).toBe(false);
    expect(explanationProfilePatchRequestSchema.safeParse({ unknownField: 1 }).success).toBe(false);
  });

  it("isolates corrupted explanationProfile on read without wiping model routes or dailyCapCents", () => {
    const stored = {
      mode: "manual",
      defaultModelId: "m1",
      manualModelId: "m1",
      routes: { listen: "m1", hint: "m2", explain: "m1", think_together: null },
      dailyCapCents: 800,
      budgetConfirmedAt: NOW,
      explanationProfile: { schemaVersion: 999, broken: true },
    };
    const res = parseStoredOpeningAiSettings(stored);
    expect(res.invalidStoredSettings).toBe(false);
    expect(res.corruptedExplanationProfile).toBe(true);
    expect(res.settings.manualModelId).toBe("m1");
    expect(res.settings.dailyCapCents).toBe(800);
    expect(res.settings.explanationProfile).toBeUndefined();
  });

  it("round-trips a full valid ExplanationProfileV1 through openingAiSettingsSchema", () => {
    const profile = explanationProfileSchema.parse({
      schemaVersion: 1,
      preferredForms: [{ form: "analogy", scope: "global", emphasisLevel: "hard_locked", hitCount: 2, updatedAt: NOW }],
      forbiddenRules: [{ code: "no_formula_first", scope: "math", emphasisLevel: "hard_locked", conflictTags: ["opening_lead"], hitCount: 1, updatedAt: NOW }],
      structure: { openingLead: "analogy_hook", allowHeadings: true, emphasisLevel: "emphasized" },
      density: { value: "deep", emphasisLevel: "emphasized" },
      language: { primary: "bilingual_zh_main", keepEnglishTerms: true, emphasisLevel: "normal" },
      pinnedDirectives: [{ id: "pin_test1", scope: "global", directive: "每道题先给触发信号", emphasisLevel: "hard_locked", conflictTags: ["modality_density"], enabled: true, updatedAt: NOW }],
      autoJingwei: true,
      updatedAt: NOW,
    });
    const parsed = openingAiSettingsSchema.parse({ ...DEFAULT_OPENING_AI_SETTINGS, explanationProfile: profile });
    expect(parsed.explanationProfile).toEqual(profile);
  });
});
