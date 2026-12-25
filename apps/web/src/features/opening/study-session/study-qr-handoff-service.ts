import "server-only";

import type { Scope } from "@aistudy/contracts";
import {
  inspectQrUploadTicket,
  issueQrUploadTicket,
  isValidQrUploadToken,
} from "../practice/qr-upload-service";
import type { QrUploadStatus } from "../practice/workbench-contract";

function ownerScopeKey(scope: Scope): string {
  return `${scope.workspaceId}:${scope.ownerUserId}`;
}

export type StudyQrHandoffTicket = Readonly<{
  token: string;
  readToken: string;
  attemptId: string;
  revision: number;
  expiresAt: string;
  mobilePath: string;
}>;

/**
 * Owner-scoped mobile-to-desktop write-only blackbox QR handoff for authenticated study sessions.
 * Reuses bounded in-memory capability tickets (zero SQL migrations): mobile upload uses write-only `token`,
 * while desktop pickup requires authenticated `scope` + matching `readToken`.
 */
export function issueStudyQrHandoff(
  scope: Scope,
  input: Readonly<{ attemptId?: string; revision?: number; nowMs?: number }> = {},
): StudyQrHandoffTicket {
  const attemptId = input.attemptId?.trim() || "study-session-draft";
  const revision = input.revision ?? 0;
  const issued = issueQrUploadTicket({
    attemptId,
    revision,
    ownerScopeKey: ownerScopeKey(scope),
    nowMs: input.nowMs,
  });
  return {
    ...issued,
    mobilePath: `/try?qr=${encodeURIComponent(issued.token)}`,
  };
}

export function pollStudyQrHandoff(
  scope: Scope,
  input: Readonly<{
    token: string;
    readToken?: string;
    expectedAttemptId?: string;
    expectedRevision?: number;
    nowMs?: number;
  }>,
): QrUploadStatus {
  if (!isValidQrUploadToken(input.token)) {
    return { status: "expired" };
  }
  return inspectQrUploadTicket({
    token: input.token,
    readToken: input.readToken,
    ownerScopeKey: ownerScopeKey(scope),
    expectedAttemptId: input.expectedAttemptId,
    expectedRevision: input.expectedRevision,
    nowMs: input.nowMs,
  });
}
