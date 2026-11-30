import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCourseMembershipRepository, createOpeningSourceRepository, createOpeningSourceChunksRepository, type OpeningStorage } from "@aistudy/database";
import { createOpeningSourceService } from "../../apps/web/src/features/opening/sources/source-service";
import { createOpeningFixture, type OpeningFixture } from "./opening-fixture";
import { openRaceSession, closeRace, track, waitUntilBlocked } from "./opening-race-helpers";

let f: OpeningFixture;
beforeAll(async () => { f = await createOpeningFixture(); });
afterAll(async () => { await f?.close(); });
const bytes = Buffer.from("%PDF-1.4\nsource"), sha = createHash("sha256").update(bytes).digest("hex");
function deferred() { let resolve = () => {}; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
function storage() {
  const objects = new Set<string>();
  const adapter = { stagingKey: (id: string) => `opening/staging/${id}`, finalKey: (id: string, v: number) => `opening/sources/${id}/v${v}`,
    headObject: async () => ({ exists: true, etag: "fixed", bytes: bytes.length, mime: "application/pdf" }),
    streamDigest: async () => ({ bytes: bytes.length, sha256: sha, firstBytes: bytes }),
    copyStagingToFinal: async (_from: string, to: string) => { objects.add(to); },
    deleteObject: async (key: string) => { objects.delete(key); },
  } as OpeningStorage;
  return { adapter, objects };
}
async function seed(uploaded: boolean) {
  const source = await createOpeningSourceRepository(f.sql).create(f.scope, { name: "race.pdf", mime: "application/pdf", bytes: bytes.length, sha256: sha });
  await f.sql`UPDATE opening_sources SET upload_state=${uploaded ? "uploaded" : "pending"}, upload_url_expires_at=now()-interval '1 hour' WHERE id=${source.id}`;
  return source.id;
}
const principal = () => ({ workspaceId: f.scope.workspaceId, userId: f.scope.ownerUserId, sessionId: "fixture" });
describe("source deletion serialization", () => {
  it("waits for an in-flight final-object copy and removes the copied object after commit", async () => {
    const id = await seed(false), a = await openRaceSession().ready, b = await openRaceSession().ready;
    const s = storage(), entered = deferred(), release = deferred();
    s.adapter.copyStagingToFinal = async (_from, to) => { entered.resolve(); await release.promise; s.objects.add(to); };
    const complete = track(createOpeningSourceService(a.sql, s.adapter).completeUpload(principal(), id));
    let deletion: Promise<unknown> | undefined;
    try {
      await entered.promise;
      deletion = track(createOpeningSourceService(b.sql, s.adapter).actOnSource(principal(), id, { action: "delete", expectedVersion: 0, expectedMembershipIds: [] }));
      // Observe the actual blocker, not which internal lock is acquired first.
      await waitUntilBlocked(f.sql, b.pid, a.pid, "deletion behind copy");
      release.resolve();
      await complete; await deletion;
      expect(s.objects.size).toBe(0); expect(await f.sql`SELECT id FROM opening_sources WHERE id=${id}`).toHaveLength(0);
    } finally { release.resolve(); await Promise.allSettled([complete, ...(deletion ? [deletion] : [])]); await closeRace(a.sql); await closeRace(b.sql); }
  });
  it.each(["parse", "attach"] as const)("rejects late %s writes after deletion acquires its source lock", async kind => {
    const id = await seed(true), blocker = await openRaceSession().ready, remover = await openRaceSession().ready, writer = await openRaceSession().ready;
    const opened = deferred(), release = deferred(), s = storage();
    const hold = track(blocker.sql.begin(async tx => { await tx`SELECT id FROM opening_sources WHERE id=${id} FOR UPDATE`; opened.resolve(); await release.promise; }));
    const course = await createCourseMembershipRepository(f.sql).createCourse({ workspaceId: f.scope.workspaceId, title: "Concurrent course", slug: randomUUID() });
    let deletion: Promise<unknown> | undefined, pending: Promise<unknown> | undefined;
    try {
      await opened.promise;
      deletion = track(createOpeningSourceService(remover.sql, s.adapter).actOnSource(principal(), id, { action: "delete", expectedVersion: 0, expectedMembershipIds: [] }));
      await waitUntilBlocked(f.sql, remover.pid, blocker.pid, "delete waiting on source", /opening_sources/);
      pending = track(kind === "parse" ? createOpeningSourceChunksRepository(writer.sql).replaceChunks(f.scope, { sourceId: id, sourceVersion: 0, chunks: [] })
        : createCourseMembershipRepository(writer.sql).addAssetMembership({ workspaceId: f.scope.workspaceId, courseId: course.id, assetType: "source", assetId: id, role: "core", visibility: "private" }));
      await waitUntilBlocked(f.sql, writer.pid, remover.pid, "late writer waiting");
      release.resolve(); await hold; await deletion;
      await expect(pending).rejects.toThrow(/source not found/i);
      expect(await f.sql`SELECT id FROM course_asset_memberships WHERE asset_id=${id}`).toHaveLength(0);
      expect(await f.sql`SELECT id FROM opening_source_chunks WHERE source_id=${id}`).toHaveLength(0);
    } finally { release.resolve(); await Promise.allSettled([hold, ...(deletion ? [deletion] : []), ...(pending ? [pending] : [])]); await closeRace(blocker.sql); await closeRace(remover.sql); await closeRace(writer.sql); }
  }, 20_000);
});

describe("source processing policy serialization", () => {
  it.each(["exclude", "set_processing_policy"] as const)("preserves a ready native PDF publication on %s", async action => {
    const id = await seed(true), s = storage();
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(f.scope, { sourceId: id, sourceVersion: 0,
      chunks: [{ page: 1, text: "Native PDF text", imageObjectKey: null, startMs: null, endMs: null }] });
    await f.sql`UPDATE opening_source_chunks SET native_extraction=true WHERE source_id=${id}`;
    const key = { expectedVersion: 0, expectedMembershipIds: [] };
    await createOpeningSourceService(f.sql, s.adapter).actOnSource(principal(), id, action === "exclude"
      ? { ...key, action } : { ...key, action, expectedPolicyRevision: 0, processingPolicy: "read_only" });
    expect(await f.sql`SELECT text FROM opening_source_chunks WHERE source_id=${id}`).toEqual([{ text: "Native PDF text" }]);
    expect(await createOpeningSourceRepository(f.sql).get(f.scope, id)).toMatchObject({ parseState: "ready", processingPolicy: "read_only" });
  });
  it("withdraws local PDF chunks and queues a read-only reparse", async () => {
    const id = await seed(true), s = storage();
    await f.sql`UPDATE opening_sources SET processing_policy='local_only' WHERE id=${id}`;
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(f.scope, { sourceId: id, sourceVersion: 0,
      chunks: [{ page: 1, text: "Local extraction may include OCR", imageObjectKey: null, startMs: null, endMs: null }] });
    await createOpeningSourceService(f.sql, s.adapter).actOnSource(principal(), id, {
      action: "set_processing_policy", expectedVersion: 0, expectedMembershipIds: [],
      expectedPolicyRevision: 0, processingPolicy: "read_only",
    });
    expect(await f.sql`SELECT id FROM opening_source_chunks WHERE source_id=${id}`).toHaveLength(0);
    expect(await createOpeningSourceRepository(f.sql).get(f.scope, id)).toMatchObject({ parseState: "queued", processingPolicy: "read_only" });
    expect(await f.sql`SELECT state, payload FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} AND payload->>'sourceId'=${id}
      AND kind='parse'`).toEqual([{ state: "queued", payload: { sourceId: id, sourceVersion: 0, policyRevision: 1 } }]);
  });
  it("withdraws legacy video text and frames while retaining the original", async () => {
    const id = await seed(true), s = storage();
    const frameKey = `opening/sources/${id}/v0/frames/1200.png`;
    await f.sql`UPDATE opening_sources SET mime='video/mp4',processing_region='region-a' WHERE id=${id}`;
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(f.scope, { sourceId: id, sourceVersion: 0, chunks: [
      { page: 1, text: "transcribed text", imageObjectKey: null, startMs: 0, endMs: 1200 },
      { page: 2, text: "[keyframe @ 1200ms]", imageObjectKey: frameKey, startMs: 1200, endMs: 1201 },
    ] });
    await createOpeningSourceService(f.sql, s.adapter).actOnSource(principal(), id, {
      action: "set_processing_policy", expectedVersion: 0, expectedMembershipIds: [],
      expectedPolicyRevision: 0, processingPolicy: "local_only",
    });
    expect(await f.sql`SELECT id FROM opening_source_chunks WHERE source_id=${id}`).toHaveLength(0);
    expect(await f.sql`SELECT key FROM opening_jobs WHERE payload->>'sourceId'=${id}
      AND payload->>'receiptKind'='keyframe-cleanup'`).toEqual([{ key: frameKey }]);
    expect(await createOpeningSourceRepository(f.sql).get(f.scope, id)).toMatchObject({ uploadState: "uploaded" });
  });
  it("requeues indexing with the new privacy epoch when a ready source is reauthorized", async () => {
    const id = await seed(true), s = storage(), service = createOpeningSourceService(f.sql, s.adapter);
    await f.sql`UPDATE opening_sources SET mime='text/plain',processing_region='region-a' WHERE id=${id}`;
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(f.scope, { sourceId: id, sourceVersion: 0,
      chunks: [{ page: 1, text: "Retained text", imageObjectKey: null, startMs: null, endMs: null }] });
    const confirm = { action: "set_processing_policy", expectedVersion: 0, expectedMembershipIds: [] } as const;
    await service.actOnSource(principal(), id, { ...confirm, expectedPolicyRevision: 0, processingPolicy: "read_only" });
    await service.actOnSource(principal(), id, { ...confirm, expectedPolicyRevision: 1, processingPolicy: "regional_cloud" });
    expect(await f.sql`SELECT j.payload FROM opening_jobs j JOIN workspaces w ON w.id=j.workspace_id
      WHERE j.payload->>'sourceId'=${id} AND j.kind='index-source' AND j.state='queued' AND j.privacy_epoch=w.privacy_epoch`)
      .toEqual([{ payload: { sourceId: id, sourceVersion: 0 } }]);
  });
  it("commits one concurrent confirmation, replaces mixed chunks and retains the billing ledger", async () => {
    const id = await seed(true), s = storage();
    await f.sql`UPDATE opening_sources SET processing_region='region-a' WHERE id=${id}`;
    await createOpeningSourceChunksRepository(f.sql).replaceChunks(f.scope, { sourceId: id, sourceVersion: 0,
      chunks: [{ page: 1, text: "derived cloud text", imageObjectKey: null, startMs: null, endMs: null }] });
    await f.sql`INSERT INTO opening_source_visual_recognitions(source_id,workspace_id,source_version,physical_page,result,model_snapshot,operation_id,image_object_key)
      VALUES(${id},${f.scope.workspaceId},0,1,'{}','{}',${randomUUID()},${s.adapter.finalKey(id, 0)})`;
    const [hold] = await f.sql`INSERT INTO opening_budget_reservations(workspace_id,purpose,amount_cents,request_id,execution_claimed_at,outcome_unknown_at)
      VALUES(${f.scope.workspaceId},'recognize-source-page',4,${randomUUID()},now(),now()) RETURNING id`;
    const a = await openRaceSession().ready, b = await openRaceSession().ready;
    try {
      const one = createOpeningSourceService(a.sql, s.adapter);
      const two = createOpeningSourceService(b.sql, s.adapter);
      const confirm = { action: "set_processing_policy", expectedVersion: 0, expectedMembershipIds: [], expectedPolicyRevision: 0 } as const;
      const results = await Promise.allSettled([
        one.actOnSource(principal(), id, { ...confirm, expectedMembershipIds: [], processingPolicy: "local_only" }),
        two.actOnSource(principal(), id, { ...confirm, expectedMembershipIds: [], processingPolicy: "read_only" }),
      ]);
      expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
      expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });
      const impact = await one.getSourceImpact(principal(), id);
      expect(impact).toMatchObject({ aiExcluded: true, policyRevision: 1, processingRegion: "region-a" });
      expect(await f.sql`SELECT id FROM opening_source_chunks WHERE source_id=${id}`).toHaveLength(0);
      expect(await f.sql`SELECT state FROM opening_jobs WHERE workspace_id=${f.scope.workspaceId} AND payload->>'sourceId'=${id}
        AND kind='parse' AND payload->>'policyRevision'='1'`).toEqual([{ state: "queued" }]);
      expect(await f.sql`SELECT amount_cents,state FROM opening_budget_reservations WHERE id=${hold!.id}`).toEqual([{ amount_cents: 4, state: "reserved" }]);
    } finally {
      await closeRace(a.sql);
      await closeRace(b.sql);
    }
  });
});
