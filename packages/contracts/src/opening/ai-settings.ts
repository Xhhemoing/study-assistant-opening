import { z } from "zod";
import { explanationProfileSchema } from "./explanation-profile";
import { protocolBridgeConfigSchema } from "./protocol-bridge";

const modelId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
/**
 * Schema upper bound for stored workspace dailyCapCents.
 * Matches OPENING_MODEL_DAILY_CAP_CENTS env max so a large ops env cap (e.g. 1_000_000)
 * can be mirrored in ai_settings without Zod wiping the whole preference blob.
 * Write-time ceilings stay in validateBudgetFields: <= env cap when env > 0,
 * else <= OPENING_PERSONAL_DAILY_CAP_CEILING_CENTS (2000).
 */
export const OPENING_AI_SETTINGS_DAILY_CAP_SCHEMA_MAX_CENTS = 2_147_483_647;
/** Server-owned daily quota metadata, never an input to workspace settings writes. */
export const openingDailyQuotaSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("limited"), capCents: z.number().int().nonnegative().max(OPENING_AI_SETTINGS_DAILY_CAP_SCHEMA_MAX_CENTS) }).strict(),
  z.object({ mode: z.literal("unlimited") }).strict(),
]);
export type OpeningDailyQuota = z.infer<typeof openingDailyQuotaSchema>;
/** Two lowercase identifiers, each 1–32 characters, allowing digits, underscores and hyphens after the first letter. Registry: @aistudy/ai MODEL_TASKS. */
export const modelTaskKeySchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}\.[a-z][a-z0-9_-]{0,31}$/);
export const openingAiSettingsSchema = z.object({
  mode: z.enum(["manual", "automatic"]),
  defaultModelId: modelId.nullable(),
  manualModelId: modelId.nullable().optional(),
  routes: z.object({
    listen: modelId.nullable(), hint: modelId.nullable(),
    explain: modelId.nullable(), think_together: modelId.nullable(),
  }).strict(),
  /**
   * Per-task routes keyed by model task (e.g. "teaching.compile"). primary overrides the
   * tutor mode route / workspace default for that task; fallback is used only when the
   * primary request was certainly not sent (unavailable, auth, rate limit, budget/request
   * cap). Unknown keys are kept but ignored by routing.
   */
  taskRoutes: z.record(modelTaskKeySchema, z.object({
    primary: modelId.nullable(),
    fallback: modelId.nullable(),
  }).strict()).optional(),
  transcription: z.object({ engine: z.enum(["local", "model"]) }).strict().optional(),
  /** Optional per-workspace daily budget in cents; absent/null means unset. */
  dailyCapCents: z.number().int().nonnegative().max(OPENING_AI_SETTINGS_DAILY_CAP_SCHEMA_MAX_CENTS).nullable().optional(),
  /** ISO timestamp when the owner confirmed enabling a personal daily cap. */
  budgetConfirmedAt: z.string().datetime({ offset: true }).nullable().optional(),
  /** Persistent learner explanation preferences & hard-locked habits (zero-migration optional JSONB field). */
  explanationProfile: explanationProfileSchema.optional(),
  /** Zero-migration outbound MCP/A2A connectors & inbound scoped PAT hashes. */
  protocolBridge: protocolBridgeConfigSchema.optional(),
}).strict().transform(settings => ({
  ...settings,
  // Compatibility with this feature's earlier saved shape, not a runtime fallback.
  manualModelId: !("manualModelId" in settings) && settings.mode === "manual"
    ? settings.defaultModelId : settings.manualModelId ?? null,
})).superRefine((settings, ctx) => {
  if (settings.mode === "manual" && settings.manualModelId === null) ctx.addIssue({ code: "custom", path: ["manualModelId"], message: "manual routing requires an explicit model" });
});
export type OpeningAiSettings = z.infer<typeof openingAiSettingsSchema>;
export const DEFAULT_OPENING_AI_SETTINGS: OpeningAiSettings = {
  mode: "automatic", defaultModelId: null, manualModelId: null,
  routes: { listen: null, hint: null, explain: null, think_together: null },
};

/**
 * Read-side trust-boundary parser for stored workspace_preferences.ai_settings JSONB.
 * Strict write schemas never swallow errors; on reads, if only `explanationProfile` is
 * corrupted, strip that subkey alone so model routes and dailyCapCents are never lost.
 */
export function parseStoredOpeningAiSettings(stored: unknown): {
  settings: OpeningAiSettings;
  saved: boolean;
  invalidStoredSettings: boolean;
  corruptedExplanationProfile: boolean;
  corruptedProtocolBridge: boolean;
} {
  if (stored == null) {
    return {
      settings: DEFAULT_OPENING_AI_SETTINGS,
      saved: false,
      invalidStoredSettings: false,
      corruptedExplanationProfile: false,
      corruptedProtocolBridge: false,
    };
  }
  const parsed = openingAiSettingsSchema.safeParse(stored);
  if (parsed.success) {
    return {
      settings: parsed.data,
      saved: true,
      invalidStoredSettings: false,
      corruptedExplanationProfile: false,
      corruptedProtocolBridge: false,
    };
  }
  if (typeof stored === "object" && !Array.isArray(stored)) {
    const record = stored as Record<string, unknown>;
    const hasProfile = "explanationProfile" in record;
    const hasBridge = "protocolBridge" in record;
    if (hasBridge) {
      const { protocolBridge: _droppedBridge, ...withoutBridgeObj } = record;
      const withoutBridge = openingAiSettingsSchema.safeParse(withoutBridgeObj);
      if (withoutBridge.success) {
        return {
          settings: withoutBridge.data,
          saved: true,
          invalidStoredSettings: false,
          corruptedExplanationProfile: false,
          corruptedProtocolBridge: true,
        };
      }
    }
    if (hasProfile) {
      const { explanationProfile: _dropped, ...rest } = record;
      const withoutProfile = openingAiSettingsSchema.safeParse(rest);
      if (withoutProfile.success) {
        return {
          settings: withoutProfile.data,
          saved: true,
          invalidStoredSettings: false,
          corruptedExplanationProfile: true,
          corruptedProtocolBridge: false,
        };
      }
    }
    if (hasProfile && hasBridge) {
      const { explanationProfile: _dropped, protocolBridge: _droppedBridge, ...rest } = record;
      const withoutBoth = openingAiSettingsSchema.safeParse(rest);
      if (withoutBoth.success) {
        return {
          settings: withoutBoth.data,
          saved: true,
          invalidStoredSettings: false,
          corruptedExplanationProfile: true,
          corruptedProtocolBridge: true,
        };
      }
    }
  }
  return {
    settings: DEFAULT_OPENING_AI_SETTINGS,
    saved: true,
    invalidStoredSettings: true,
    corruptedExplanationProfile: false,
    corruptedProtocolBridge: false,
  };
}

const openingModelSnapshotBaseSchema = z.object({
  id: modelId,
  providerId: modelId,
  modelName: z.string().min(1).max(200),
  inputCentsPerMillion: z.number().finite().nonnegative(),
  outputCentsPerMillion: z.number().finite().nonnegative(),
  mediaInputTokenUpperBound: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  mediaMaxInputBytes: z.number().int().positive().max(104_857_600).optional(),
  mediaInputCentsPerMillion: z.number().finite().nonnegative().optional(),
}).strict();
const validMediaPricing = (model: z.infer<typeof openingModelSnapshotBaseSchema>) => {
  const values = [model.mediaInputTokenUpperBound, model.mediaMaxInputBytes, model.mediaInputCentsPerMillion];
  return values.every(value => value === undefined) || values.every(value => value !== undefined);
};
export const openingModelSnapshotSchema = openingModelSnapshotBaseSchema.refine(validMediaPricing, "Incomplete media pricing");
export type OpeningModelSnapshot = z.infer<typeof openingModelSnapshotSchema>;

export type MediaInputCostBound = {
  /** Administrator-verified provider context bound, never inferred from encoded bytes. */
  mediaInputTokenUpperBound: number;
  mediaMaxInputBytes: number;
  /** Conservative rate for ALL prompt tokens in a media request, including its text. */
  mediaInputCentsPerMillion: number;
};

/** Model snapshot and prices used for reservation before provider execution. */
export type OpeningReservationModel = Partial<MediaInputCostBound> & {
  modelSnapshot: OpeningModelSnapshot;
  inputCentsPerMillion: number;
  outputCentsPerMillion: number;
  supportsVision?: boolean;
  supportsAudio?: boolean;
  billing?: "metered" | "free_tier";
  dailyRequestCap?: number | null;
};

export const openingModelSummarySchema = openingModelSnapshotBaseSchema.extend({
  label: z.string().min(1).max(120),
  providerLabel: z.string().min(1).max(120),
  availability: z.enum(["available", "missing_key", "budget_disabled", "pricing_missing", "vault_disabled"]),
  supportsVision: z.boolean().optional(),
  supportsAudio: z.boolean().optional(),
  billing: z.enum(["metered", "free_tier"]).optional(),
  dailyRequestCap: z.number().int().positive().nullable().optional(),
  /** Absent for the server env catalog; "workspace" marks a web-managed custom model. */
  source: z.enum(["server", "workspace"]).optional(),
}).refine(validMediaPricing, "Incomplete media pricing");
export type OpeningModelSummary = z.infer<typeof openingModelSummarySchema>;
/** Local budget day spend, with outstanding holds and estimates kept distinct. */
export const openingAiDailyUsageSchema = z.object({
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timeZone: z.string().min(1).max(100),
  spentCents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  /** Includes earlier-day reservations and estimates still awaiting actual settlement. */
  reservedCents: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type OpeningAiDailyUsage = z.infer<typeof openingAiDailyUsageSchema>;
export const openingAiSettingsResponseSchema = z.object({
  models: z.array(openingModelSummarySchema).max(32),
  defaultModelId: modelId.nullable(),
  /** Effective daily cap after resolveEffectiveDailyCap. */
  dailyCapCents: z.number().int().nonnegative(),
  dailyQuota: openingDailyQuotaSchema.optional(),
  /** null or absent means unknown; only a measured zero may be shown as zero. */
  dailyUsage: openingAiDailyUsageSchema.nullable().optional(),
  /** Env/ops ceiling the UI may not exceed when env cap > 0; otherwise personal ceiling. */
  envCapCents: z.number().int().nonnegative(),
  personalCeilingCents: z.number().int().nonnegative(),
  settings: openingAiSettingsSchema,
  /** Model task registry for the routing UI (labels, groups, required input kinds). */
  tasks: z.array(z.object({
    key: modelTaskKeySchema,
    label: z.string().min(1).max(120),
    group: z.string().min(1).max(32),
    needs: z.array(z.enum(["vision", "audio"])).max(2),
  }).strict()).max(64).optional(),
  saved: z.boolean(),
  invalidStoredSettings: z.boolean(),
});
export type OpeningAiSettingsResponse = z.infer<typeof openingAiSettingsResponseSchema>;
