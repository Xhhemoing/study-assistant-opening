import {
  DEFAULT_OPENING_AI_SETTINGS,
  explanationProfileSchema,
  openingAiSettingsSchema,
  parseStoredOpeningAiSettings,
  type ExplanationProfileV1,
  type OpeningAiSettings,
  type Scope,
} from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import { WorkspacePreferencesError } from "./preferences";

/**
 * Caller owns the workspace row lock; shared by ordinary save and atomic quick setup.
 * Ordinary AI model/budget writes ALWAYS preserve the transactional `stored.explanationProfile`
 * so stale Settings forms or model resets never resurrect deleted habits or wipe active habits.
 * Only `patchExplanationProfile` mutates or clears `explanationProfile`.
 */
export async function setOpeningAiSettingsInTx(tx: TransactionSql, scope: Scope, value: OpeningAiSettings | null) {
  const existingRows = await tx`SELECT ai_settings FROM workspace_preferences WHERE workspace_id=${scope.workspaceId} FOR UPDATE`;
  const existingParsed = parseStoredOpeningAiSettings(existingRows[0]?.ai_settings ?? null);
  const preservedProfile = existingParsed.settings.explanationProfile;
  const preservedBridge = existingParsed.settings.protocolBridge;
  let nextValue: OpeningAiSettings | null = value;
  if (nextValue === null) {
    nextValue = preservedProfile || preservedBridge
      ? {
          ...DEFAULT_OPENING_AI_SETTINGS,
          ...(preservedProfile ? { explanationProfile: preservedProfile } : {}),
          ...(preservedBridge ? { protocolBridge: preservedBridge } : {}),
        }
      : null;
  } else {
    const {
      explanationProfile: _ignoredFromRouteSave,
      protocolBridge: _ignoredBridgeFromRouteSave,
      ...routeFields
    } = nextValue;
    nextValue = {
      ...routeFields,
      ...(preservedProfile ? { explanationProfile: preservedProfile } : {}),
      ...(preservedBridge ? { protocolBridge: preservedBridge } : {}),
    };
  }
  const parsed = nextValue === null ? null : openingAiSettingsSchema.parse(nextValue);
  await tx`INSERT INTO workspace_preferences (workspace_id,ai_settings)
    VALUES (${scope.workspaceId},${parsed === null ? null : tx.json(parsed)})
    ON CONFLICT(workspace_id) DO UPDATE SET ai_settings=EXCLUDED.ai_settings,updated_at=now()`;
}

export function createOpeningAiSettingsRepository(sql: Sql) {
  return {
    async get(scope: Scope) {
      const rows = await sql`SELECT p.ai_settings FROM workspaces w
        LEFT JOIN workspace_preferences p ON p.workspace_id=w.id
        WHERE w.id=${scope.workspaceId} AND w.owner_user_id=${scope.ownerUserId}`;
      if (!rows.length) throw new WorkspacePreferencesError("NOT_FOUND", "Workspace not found");
      const parsed = parseStoredOpeningAiSettings(rows[0]!.ai_settings);
      if (parsed.corruptedExplanationProfile) {
        console.warn({ event: "explanation_profile_corrupted_on_read", workspaceId: scope.workspaceId });
      }
      if (parsed.corruptedProtocolBridge) {
        console.warn({ event: "protocol_bridge_corrupted_on_read", workspaceId: scope.workspaceId });
      }
      return {
        settings: parsed.settings,
        saved: parsed.saved,
        invalidStoredSettings: parsed.invalidStoredSettings,
      };
    },
    async getExplanationProfile(scope: Scope): Promise<ExplanationProfileV1 | undefined> {
      const { settings } = await this.get(scope);
      return settings.explanationProfile;
    },
    async patchExplanationProfile(
      scope: Scope,
      mutator: (prev: ExplanationProfileV1 | undefined) => ExplanationProfileV1 | undefined,
    ): Promise<ExplanationProfileV1 | undefined> {
      return sql.begin(async tx => {
        const owner = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owner.length) throw new WorkspacePreferencesError("NOT_FOUND", "Workspace not found");
        const existingRows = await tx`SELECT ai_settings FROM workspace_preferences WHERE workspace_id=${scope.workspaceId} FOR UPDATE`;
        const current = parseStoredOpeningAiSettings(existingRows[0]?.ai_settings ?? null);
        const nextProfileRaw = mutator(current.settings.explanationProfile);
        const nextProfile = nextProfileRaw === undefined ? undefined : explanationProfileSchema.parse(nextProfileRaw);
        const { explanationProfile: _prev, protocolBridge: preservedBridge, ...baseSettings } = current.settings;
        const isUnchangedEmptyWorkspace =
          nextProfile === undefined &&
          preservedBridge === undefined &&
          !current.saved &&
          JSON.stringify(baseSettings) === JSON.stringify(DEFAULT_OPENING_AI_SETTINGS);
        const merged = isUnchangedEmptyWorkspace
          ? null
          : openingAiSettingsSchema.parse({
              ...baseSettings,
              ...(nextProfile === undefined ? {} : { explanationProfile: nextProfile }),
              ...(preservedBridge === undefined ? {} : { protocolBridge: preservedBridge }),
            });
        await tx`INSERT INTO workspace_preferences (workspace_id,ai_settings)
          VALUES (${scope.workspaceId},${merged === null ? null : tx.json(merged)})
          ON CONFLICT(workspace_id) DO UPDATE SET ai_settings=EXCLUDED.ai_settings,updated_at=now()`;
        return nextProfile;
      });
    },
    async set(scope: Scope, value: OpeningAiSettings | null) {
      await sql.begin(async tx => {
        const owner = await tx`SELECT id FROM workspaces WHERE id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} FOR UPDATE`;
        if (!owner.length) throw new WorkspacePreferencesError("NOT_FOUND", "Workspace not found");
        await setOpeningAiSettingsInTx(tx, scope, value);
      });
    },
  };
}
