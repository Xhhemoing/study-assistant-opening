import { describe, expect, it, vi } from "vitest";
import type { OpeningBackup } from "@aistudy/domain";
import { OPENING_RESTORE_APPLY_ORDER, planOpeningRestoreApply } from "@aistudy/domain";
import { validateOpeningRestore } from "../../../domain/src/opening/backup-policy";
import { OPENING_BACKUP_TABLES } from "./opening-backup-records";
import {
  createOpeningS3RestoreObjectPut,
  executeOpeningRestoreApply,
  OPENING_RESTORE_ROW_COLUMNS,
  parseOpeningRestoreObjectVersion,
  stripLegacyTimetableRevision,
} from "./opening-backup-apply";
import { normalizeOpeningImportedEvaluation } from "./opening-backup-evaluation";
import type { OpeningRestoreNamespaceCounts } from "./opening-backup-empty-namespace";

const workspaceId = "a1000000-0000-4000-8000-000000000001";
const sourceId = "c3000000-0000-4000-8000-000000000010";
const revisionText = { concept_key: "limit", misconception_code: "conditions", summary: "Review the conditions." };

function zeroCounts(): OpeningRestoreNamespaceCounts {
  return Object.fromEntries(OPENING_BACKUP_TABLES.map((t) => [t, 0])) as OpeningRestoreNamespaceCounts;
}

function draft(): OpeningBackup {
  return {
    format: "opening-backup",
    version: 1,
    workspaceId,
    privacyEpoch: 4,
    deletionJournal: [],
    tables: Object.fromEntries(OPENING_BACKUP_TABLES.map((name) => [
      name,
      name === "opening_sources"
        ? [{
            id: sourceId,
            workspace_id: workspaceId,
            name: "fixture.bin",
            mime: "application/octet-stream",
            bytes: 4,
            sha256: "ab".repeat(32),
            version: 1,
            upload_state: "uploaded",
            parse_state: "ready",
          }]
        : [],
    ])),
    objects: [{
      sourceId,
      sha256: "ab".repeat(32),
      bytes: 4,
      archivePath: `objects/${sourceId}/v1.bin`,
    }],
  };
}

describe("executeOpeningRestoreApply fail-closed gates", () => {
  it.each([
    ["verified public handoff", { status: "verified" }],
    ["public handoff attached to a course", { course_id: sourceId }],
    ["public handoff with a predecessor", { prior_revision_id: sourceId }],
    ["public handoff with evidence", { evidence_attempt_ids: [sourceId] }],
    ["diagnosis with invalid evidence UUID", { origin: "system_diagnosis", evidence_attempt_ids: ["invalid"] }],
    ["diagnosis with dangling evidence", { origin: "system_diagnosis", evidence_attempt_ids: [sourceId] }],
    ["diagnosis with dangling course", { origin: "system_diagnosis", course_id: sourceId }],
    ["diagnosis with learner disposition", { origin: "system_diagnosis", learner_disposition: "disputed" }],
    ["diagnosis marked learner-reported", { origin: "system_diagnosis", status: "learner_reported" }],
    ["learner correction without a predecessor", { origin: "learner_correction", status: "learner_reported", learner_disposition: "clarified" }],
    ["missing valid range", { valid_range: undefined }],
    ["missing transaction range", { tx_range: undefined }],
    ["malformed valid range", { valid_range: "[yesterday,)" }],
    ["malformed transaction range", { tx_range: '[2026-11-21T00:00:00Z,2026-11-21T00:00:00Z)' }],
  ])("rejects %s before opening a restore transaction", async (_name, patch) => {
    const backup = draft();
    const candidate = {
      ...revisionText,
      workspace_id: workspaceId, owner_user_id: sourceId, edge_id: sourceId, revision_id: sourceId,
      course_id: null, prior_revision_id: null, evidence_attempt_ids: [], learner_disposition: null,
      status: "candidate", origin: "public_try_handoff", privacy_epoch: 4,
      valid_range: '["2026-11-21 00:00:00+00",)', tx_range: '["2026-11-21 00:00:00+00",)',
    };
    backup.tables.v3_bitemporal_misconception_edges = [candidate];
    expect(validateOpeningRestore(backup, []).allowed).toBe(true);
    backup.tables.v3_bitemporal_misconception_edges = [{ ...candidate, ...patch }];
    expect(validateOpeningRestore(backup, []).allowed).toBe(false);
    const sql = { begin: vi.fn() };
    await expect(executeOpeningRestoreApply(sql as never, { confirmLocalRestore: true, backup }))
      .resolves.toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", mutated: false });
    expect(sql.begin).not.toHaveBeenCalled();
  });

  it.each([false, true])("rejects an epoch-0 root in an epoch-1 archive before starting a transaction (correction: %s)", async withCorrection => {
    const backup = draft();
    backup.privacyEpoch = 1;
    const root = {
      ...revisionText,
      workspace_id: workspaceId, owner_user_id: sourceId, edge_id: sourceId, revision_id: sourceId,
      course_id: null, prior_revision_id: null, evidence_attempt_ids: [], learner_disposition: null,
      status: "candidate", origin: "public_try_handoff", privacy_epoch: 0,
      valid_range: '["2026-11-21 00:00:00+00",)', tx_range: '["2026-11-21 00:00:00+00",)',
    };
    const correction = {
      ...root, revision_id: "c3000000-0000-4000-8000-000000000011", prior_revision_id: root.revision_id,
      status: "learner_reported", origin: "learner_correction", learner_disposition: "clarified", privacy_epoch: 1,
      tx_range: "[2026-11-22T00:00:00Z,)",
    };
    if (withCorrection) root.tx_range = "[2026-11-21T00:00:00Z,2026-11-22T00:00:00Z)";
    backup.tables.v3_bitemporal_misconception_edges = withCorrection ? [root, correction] : [root];
    const sql = { begin: vi.fn() };
    await expect(executeOpeningRestoreApply(sql as never, { confirmLocalRestore: true, backup }))
      .resolves.toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", mutated: false });
    expect(sql.begin).not.toHaveBeenCalled();
  });

  it.each([
    { name: "overlapping bitemporal slices", predecessor: null, childRange: "[2026-11-22T00:00:00Z,)",
      error: "misconception revisions overlap in valid and transaction time" },
    { name: "reversed transaction history", predecessor: sourceId, childRange: "[2026-11-20T00:00:00Z,2026-11-21T00:00:00Z)",
      error: "misconception revision precedes the closure of its predecessor" },
  ])("rejects $name in preview and plan before opening a transaction", async ({ predecessor, childRange, error }) => {
    const backup = draft();
    const root = {
      ...revisionText,
      workspace_id: workspaceId, owner_user_id: sourceId, edge_id: sourceId, revision_id: sourceId,
      status: "verified", origin: "system_diagnosis", privacy_epoch: 4, evidence_attempt_ids: [],
      valid_range: "[-infinity,)", tx_range: "[2026-11-21T00:00:00Z,)",
    };
    backup.tables.v3_bitemporal_misconception_edges = [root, {
      ...root, revision_id: "c3000000-0000-4000-8000-000000000011", prior_revision_id: predecessor, tx_range: childRange,
    }];
    expect(validateOpeningRestore(backup, [])).toMatchObject({ allowed: false, errors: [error] });
    expect(planOpeningRestoreApply(backup, [], { confirmLocalRestore: true }))
      .toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", errors: [error] });
    const sql = { begin: vi.fn() };
    await expect(executeOpeningRestoreApply(sql as never, { confirmLocalRestore: true, backup }))
      .resolves.toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", mutated: false, errors: [error] });
    expect(sql.begin).not.toHaveBeenCalled();
  });

  it.each([
    ["concept_key", undefined],
    ["misconception_code", null],
    ["summary", "invalid\uD800text"],
  ])("rejects invalid %s before opening a transaction", async (column, value) => {
    const backup = draft();
    const row = {
      ...revisionText,
      workspace_id: workspaceId, owner_user_id: sourceId, edge_id: sourceId, revision_id: sourceId,
      status: "verified", origin: "system_diagnosis", privacy_epoch: 4, evidence_attempt_ids: [],
      valid_range: "[-infinity,)", tx_range: "[2026-11-21T00:00:00Z,)",
    };
    backup.tables.v3_bitemporal_misconception_edges = [{ ...row, [column]: value }];
    const sql = { begin: vi.fn() };
    await expect(executeOpeningRestoreApply(sql as never, { confirmLocalRestore: true, backup }))
      .resolves.toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", mutated: false,
        errors: [`misconception revision has invalid ${column}`],
      });
    expect(sql.begin).not.toHaveBeenCalled();
  });

  it("strips timetable revision metadata before restoring strict intervention settings", () => {
    const row = { workspace_id: workspaceId, intervention_settings: { quietMode: "focus", timetableRevision: "legacy" } };
    expect(stripLegacyTimetableRevision(row)).toEqual({
      workspace_id: workspaceId,
      intervention_settings: { quietMode: "focus" },
    });
  });

  it("refuses without confirmLocalRestore", async () => {
    const denied = await executeOpeningRestoreApply({} as never, {
      confirmLocalRestore: false as unknown as true,
      backup: draft(),
    });
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe("REQUIRES_EXPLICIT_CONFIRMATION");
    expect(denied.mutated).toBe(false);
    expect(denied.guarantees.pendingJobs).toBe("cancelled");
    expect(denied.guarantees.secretsRestored).toBe(false);
    expect(denied.guarantees.apiKeysRestored).toBe(false);
    expect(denied.guarantees.sessionsRestored).toBe(false);
  });

  it("rejects occupied emptyNamespaceCounts before opening a transaction", async () => {
    const occupied = zeroCounts();
    occupied.courses = 2;
    const result = await executeOpeningRestoreApply({} as never, {
      confirmLocalRestore: true,
      backup: draft(),
      currentDeletionJournal: [],
      emptyNamespaceCounts: occupied,
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("TARGET_NOT_EMPTY");
    expect(result.mutated).toBe(false);
    expect(result.emptyNamespaceVerified).toBe(false);
  });

  it("APPLY_ORDER columns cover every durable table and exclude never-tables", () => {
    expect(new Set(OPENING_RESTORE_APPLY_ORDER)).toEqual(new Set(OPENING_BACKUP_TABLES));
    expect(new Set(OPENING_RESTORE_APPLY_ORDER).size).toBe(OPENING_RESTORE_APPLY_ORDER.length);
    for (const table of OPENING_RESTORE_APPLY_ORDER) {
      expect(OPENING_RESTORE_ROW_COLUMNS[table].length).toBeGreaterThan(0);
      expect(["sessions", "opening_jobs", "opening_outbox", "opening_budget_reservations", "opening_source_visual_recognitions"]).not.toContain(table);
    }
  });

  it("preserves opening_tasks.client_key and retest accept keys on restore allowlist", () => {
    expect(OPENING_RESTORE_ROW_COLUMNS.opening_tasks).toContain("client_key");
    expect(OPENING_RESTORE_ROW_COLUMNS.opening_assistant_candidates).toEqual(
      expect.arrayContaining(["task_accept_client_key", "task_accept_intent", "task_result_ref"]),
    );
    expect(OPENING_RESTORE_ROW_COLUMNS.opening_plan_acceptances).toContain("client_key");
    expect(OPENING_RESTORE_ROW_COLUMNS.opening_plan_drafts).toContain("propose_client_key");
  });
});

describe("createOpeningS3RestoreObjectPut / parseOpeningRestoreObjectVersion", () => {
  it("parses version from archivePath and puts via finalKey", async () => {
    expect(parseOpeningRestoreObjectVersion(`objects/${sourceId}/v2.bin`, sourceId)).toBe(2);

    const puts: Array<{ key: string; body: Uint8Array }> = [];
    const storage = {
      async deleteObject() {},
      finalKey: (id: string, version: number) => `opening/sources/${id}/v${version}`,
      async putObject(key: string, body: Uint8Array) {
        puts.push({ key, body });
      },
    };
    const objectPut = createOpeningS3RestoreObjectPut(storage);
    const body = new Uint8Array([9, 8, 7, 6]);
    await objectPut.put({
      sourceId,
      archivePath: `objects/${sourceId}/v2.bin`,
      sha256: "ab".repeat(32),
      bytes: 4,
      body,
    });
    expect(puts).toEqual([{ key: `opening/sources/${sourceId}/v2`, body }]);
    expect(objectPut.keys).toEqual([`opening/sources/${sourceId}/v2`]);
  });

  it("rejects unsafe or mismatched archivePath", () => {
    expect(() => parseOpeningRestoreObjectVersion("objects/../secret.bin", sourceId)).toThrow(/unsafe|match/);
    expect(() => parseOpeningRestoreObjectVersion(`objects/other/v1.bin`, sourceId)).toThrow(/match/);
  });
});


it("restores Study visibility metadata without admitting paid queues or proposal execution", () => {
  expect(OPENING_RESTORE_ROW_COLUMNS.opening_turns).toEqual(expect.arrayContaining(["context_anchor", "composer_purpose"]));
  expect(OPENING_RESTORE_ROW_COLUMNS.opening_learning_attempts).toContain("context_anchor");
  expect(OPENING_RESTORE_ROW_COLUMNS.opening_help_exposures).toEqual(expect.arrayContaining([
    "context_anchor", "release_key", "release_intent", "generated_at", "released_at", "acknowledged_at", "support_domain", "workspace_history_revision",
  ]));
  expect(OPENING_RESTORE_APPLY_ORDER).toEqual(expect.arrayContaining(["opening_learning_decisions", "opening_learning_shadow_predictions", "opening_study_intent_events"]));
  expect(OPENING_RESTORE_APPLY_ORDER).not.toContain("opening_parent_interaction_budgets");
  expect(OPENING_RESTORE_APPLY_ORDER).not.toContain("opening_assistant_proposals");
});

it("keeps new link provenance and replay history while restoring their behavior disabled", () => {
  expect(OPENING_RESTORE_ROW_COLUMNS.course_requirement_evidence_links).toEqual(expect.arrayContaining([
    "source_requirement_id", "source_requirement_revision", "target_requirement_id", "target_requirement_revision", "active", "revision",
  ]));
  expect(OPENING_RESTORE_ROW_COLUMNS.opening_learning_asset_links).toEqual(expect.arrayContaining([
    "asset_id", "asset_version", "origin_json", "source_refs", "status", "revision", "client_key", "create_intent",
  ]));
  const asset = { status: "active", origin_json: { sourceId }, source_refs: [{ sourceId, sourceVersion: 1 }], create_intent: { clientKey: "original" } };
  expect(normalizeOpeningImportedEvaluation("opening_learning_asset_links", asset)).toEqual({ ...asset, status: "detached" });
  expect(asset.status).toBe("active");
  const evidence = { active: true, source_requirement_revision: 3, target_requirement_revision: 4 };
  expect(normalizeOpeningImportedEvaluation("course_requirement_evidence_links", evidence)).toEqual({ ...evidence, active: false });
  expect(evidence.active).toBe(true);
});

it("rejects temporary UUIDv8 connector reservation rows inside executeOpeningRestoreApply", async () => {
  const reservationId = `${sourceId.slice(0, 14)}8${sourceId.slice(15)}`;
  const withReservation = draft();
  withReservation.deletionJournal = [{ sourceId, deletedAt: "2026-09-23T00:00:00.000Z" }];
  withReservation.tables.opening_sources = [];
  withReservation.objects = [];
  withReservation.tables.opening_privacy_exclusions = [{
    id: reservationId,
    workspace_id: workspaceId,
    source_id: sourceId,
    memory_id: null,
    deleted_at: "2026-09-23T00:00:00.000Z",
  }];
  const denied = await executeOpeningRestoreApply({} as never, {
    confirmLocalRestore: true,
    backup: withReservation,
    currentDeletionJournal: withReservation.deletionJournal,
    emptyNamespaceCounts: { ...zeroCounts(), opening_privacy_exclusions: 1 },
  });
  expect(denied).toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", mutated: false });
});

it.each(["omitted table", "missing source", "duplicate source"])("rejects privacy exclusions with an invalid row set (%s)", async (scenario) => {
  const backup = draft();
  const deletedAt = "2026-09-23T00:00:00.000Z";
  backup.deletionJournal = [{ sourceId, deletedAt }, { sourceId: workspaceId, deletedAt }];
  backup.tables.opening_sources = [];
  backup.objects = [];
  const exclusion = { source_id: sourceId, workspace_id: workspaceId, deleted_at: deletedAt };
  if (scenario === "omitted table") delete backup.tables.opening_privacy_exclusions;
  else {
    backup.tables.opening_privacy_exclusions = [{ ...exclusion, id: sourceId }];
    if (scenario === "duplicate source") backup.tables.opening_privacy_exclusions.push({ ...exclusion, id: workspaceId });
  }
  const sql = { begin: vi.fn() };
  await expect(executeOpeningRestoreApply(sql as never, {
    confirmLocalRestore: true,
    backup,
    currentDeletionJournal: backup.deletionJournal,
    emptyNamespaceCounts: { ...zeroCounts(), opening_privacy_exclusions: 2 },
  })).resolves.toMatchObject({ ok: false, code: "PREFLIGHT_REJECTED", mutated: false });
  expect(sql.begin).not.toHaveBeenCalled();
});
