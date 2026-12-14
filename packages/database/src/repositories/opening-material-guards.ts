import type { TransactionSql } from "postgres";
import type { Scope } from "@aistudy/contracts";
import { learningError } from "./opening-learning-facts";
import { assertExamMaterialAvailable } from "./opening-exam-integration-binding";

const ALLOWED_PHOTO_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function materialEpochExpiredError() {
  return Object.assign(
    learningError("CONFLICT", "材料隐私设置已变化，请重新选择材料"),
    { businessCode: "EXAM_REVIEW_EPOCH_EXPIRED" as const },
  );
}

/**
 * Sprint-agnostic workspace privacy epoch lock.
 * Reusable across course PDFs, inline handwriting grading, and legacy exam reviews.
 */
export async function assertWorkspacePrivacyEpoch(
  tx: TransactionSql,
  scope: Scope,
  expectedEpoch?: number,
): Promise<number> {
  const [workspace] = await tx`SELECT id,privacy_epoch FROM workspaces
    WHERE id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
  if (!workspace) throw learningError("NOT_FOUND", "工作区不存在");
  const privacyEpoch = Number(workspace.privacy_epoch);
  if (expectedEpoch !== undefined && expectedEpoch !== privacyEpoch) throw materialEpochExpiredError();
  return privacyEpoch;
}

/**
 * Sprint-agnostic photo + reference PDF physical-page availability guard.
 * Verifies ownership/availability, exact current versions, photo MIME, and non-empty reference page.
 */
export async function assertPhotoAndReferencePageAvailable(
  tx: TransactionSql,
  scope: Scope,
  input: Readonly<{
    workSourceId: string;
    workSourceVersion: number;
    referenceSourceId: string;
    referenceSourceVersion: number;
    referencePage: number;
  }>,
): Promise<void> {
  if (input.workSourceId === input.referenceSourceId) {
    throw learningError("VALIDATION", "请选择自己的作答照片作为作答材料");
  }
  for (const [id, version] of [
    [input.workSourceId, input.workSourceVersion],
    [input.referenceSourceId, input.referenceSourceVersion],
  ] as const) {
    await assertExamMaterialAvailable(tx, scope, id, version);
    const [current] = await tx`SELECT version FROM opening_sources WHERE id=${id}`;
    if (Number(current?.version) !== version) {
      throw learningError("CONFLICT", "材料已更新，请刷新到当前版本");
    }
  }
  const [work] = await tx`SELECT mime FROM opening_sources WHERE id=${input.workSourceId}`;
  if (!ALLOWED_PHOTO_MIMES.has(String(work?.mime))) {
    throw learningError("VALIDATION", "作答材料请选择已上传的 JPG、PNG 或 WebP 照片");
  }
  const pages = await tx`SELECT 1 FROM opening_source_chunks WHERE source_id=${input.referenceSourceId}
    AND source_version=${input.referenceSourceVersion} AND page=${input.referencePage}
    AND (text ~ '[^[:space:]]' OR (image_object_key IS NOT NULL AND image_object_key<>'')) LIMIT 1`;
  if (!pages.length) {
    throw learningError("CONFLICT", "原材料中找不到这道题对应的物理页");
  }
}
