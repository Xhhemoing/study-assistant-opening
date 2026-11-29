import { describe, expect, it, vi } from "vitest";
import type { Sql } from "postgres";
const read = vi.hoisted(() => vi.fn());
const readReleased = vi.hoisted(() => vi.fn());
vi.mock("@aistudy/database", () => ({ createOpeningTeachingHintRepository: () => ({ read, readReleased }) }));
import { createTeachingHintService } from "./teaching-hint-service";
import { readReleasedTeachingHints, requestTeachingHint } from "./teaching-hint-client";
const id = "11111111-1111-4111-8111-111111111111", scope = { workspaceId: id, ownerUserId: id };
describe("teaching hint request boundary", () => {
  it("allows only an owned attempt reference for read-only recovery", () => {
    const service = createTeachingHintService({} as Sql);
    service.readReleased(scope, { attemptId: id });
    expect(readReleased).toHaveBeenCalledWith(scope, { attemptId: id });
    for (const input of [{ attemptId: id, level: 4 }, { attemptId: "invalid" }, { attemptId: id, released: true }]) expect(() => service.readReleased(scope, input)).toThrow();
    expect(readReleased).toHaveBeenCalledTimes(1);
  });
  it("passes explicit attempt and stage to the owned repository", () => {
    createTeachingHintService({} as Sql).read(scope, { attemptId: id, level: 3 });
    expect(read).toHaveBeenCalledWith(scope, { attemptId: id, level: 3 });
  });
  it("delivers and restores the reserved verification exit through the teaching hint client", async () => {
    read.mockClear();
    readReleased.mockClear();
    const context = { activityId: id, blockId: id, contentVersion: 1 };
    const attempt = { id, courseId: id, itemVersionId: id };
    const delivered = { attemptId: id, level: 1, text: "已结束本次独立验证。本题没有预设分级提示。", referenceSourceId: null,
      exposureReceipt: { id, releaseKey: `teaching-hint-v1:${id}:1`, origin: "assistant", supportDomain: "unknown",
        contextAnchor: { ...context, attemptId: id, courseId: id, itemVersionId: id, purpose: "learning_help" },
        hintStage: null, initiatedBy: "user", generatedAt: "2026-10-21T00:00:00Z", releasedAt: "2026-10-21T00:00:00Z",
        acknowledgedAt: null, historyRevision: 1 } };
    read.mockResolvedValueOnce(delivered);
    readReleased.mockResolvedValueOnce([delivered]);
    const service = createTeachingHintService({} as Sql);
    const fetcher: typeof fetch = async (url, init) => {
      if (init?.method === "POST") return Response.json(await service.read(scope, JSON.parse(String(init.body))));
      const attemptId = new URL(String(url), "https://local.test").searchParams.get("attemptId");
      return Response.json({ hints: await service.readReleased(scope, { attemptId }) });
    };
    await expect(requestTeachingHint(attempt, context, 1, fetcher)).resolves.toEqual(delivered);
    expect(read).toHaveBeenCalledExactlyOnceWith(scope, { attemptId: id, level: 1 });
    expect(readReleased).not.toHaveBeenCalled();
    await expect(readReleasedTeachingHints(attempt, context, fetcher)).resolves.toEqual([delivered]);
    expect(readReleased).toHaveBeenCalledExactlyOnceWith(scope, { attemptId: id });
    expect(read).toHaveBeenCalledOnce();
  });
  it("rejects invented stages or client-defined qualifications before access", () => {
    read.mockClear();
    for (const input of [{ attemptId: id, level: 5 }, { attemptId: id, level: 1, supportDomain: "language" }]) {
      expect(() => createTeachingHintService({} as Sql).read(scope, input)).toThrow();
    }
    expect(read).not.toHaveBeenCalled();
  });
});
