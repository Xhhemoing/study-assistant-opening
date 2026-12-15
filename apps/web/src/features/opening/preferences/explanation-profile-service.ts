import {
  explanationProfilePatchRequestSchema,
  type ExplanationProfileV1,
  type Scope,
} from "@aistudy/contracts";
import { createOpeningAiSettingsRepository } from "@aistudy/database";
import {
  applyExplanationProfilePatchRequest,
  EXPLANATION_FORM_SPECS,
  LEARNER_STAGE_SPECS,
  NEGATIVE_RULE_SPECS,
} from "@aistudy/domain/opening/ai-policy";
import type { Sql } from "postgres";
import { ApiError } from "../../auth/service";

export type ExplanationProfileResponse = {
  profile: ExplanationProfileV1 | null;
  activeLabels: string[];
};

export function summarizeExplanationProfileLabels(profile: ExplanationProfileV1 | undefined): string[] {
  if (!profile) return [];
  const labels: string[] = [];
  if (profile.learnerStage && profile.learnerStage.value !== "standard") {
    labels.push(`阶段·${LEARNER_STAGE_SPECS[profile.learnerStage.value].label}`);
  }
  for (const item of profile.preferredForms) {
    labels.push(EXPLANATION_FORM_SPECS[item.form].shortLabel);
  }
  for (const item of profile.forbiddenRules) {
    labels.push(NEGATIVE_RULE_SPECS[item.code].label);
  }
  if (profile.density?.value === "concise") labels.push("简洁模式");
  if (profile.density?.value === "deep") labels.push("展开细讲");
  if (profile.language?.primary === "en") labels.push("英文讲解");
  if (profile.language?.primary === "bilingual_zh_main") labels.push("中英双语");
  for (const dir of profile.pinnedDirectives) {
    if (dir.enabled) labels.push(dir.directive.slice(0, 18));
  }
  return labels.slice(0, 12);
}

export async function readExplanationProfile(
  sql: Sql,
  scope: Scope,
): Promise<ExplanationProfileResponse> {
  const profile = await createOpeningAiSettingsRepository(sql).getExplanationProfile(scope);
  return {
    profile: profile ?? null,
    activeLabels: summarizeExplanationProfileLabels(profile),
  };
}

export async function patchExplanationProfile(
  sql: Sql,
  scope: Scope,
  rawInput: unknown,
  now: () => Date = () => new Date(),
): Promise<ExplanationProfileResponse> {
  const parsed = explanationProfilePatchRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ApiError("VALIDATION", "讲解习惯设置格式无效，请检查后重试。", 422);
  }
  const nowIso = now().toISOString();
  const next = await createOpeningAiSettingsRepository(sql).patchExplanationProfile(scope, (prev) =>
    applyExplanationProfilePatchRequest(prev, parsed.data, nowIso),
  );
  return {
    profile: next ?? null,
    activeLabels: summarizeExplanationProfileLabels(next),
  };
}

export async function clearExplanationProfile(
  sql: Sql,
  scope: Scope,
): Promise<ExplanationProfileResponse> {
  await createOpeningAiSettingsRepository(sql).patchExplanationProfile(scope, () => undefined);
  return { profile: null, activeLabels: [] };
}
