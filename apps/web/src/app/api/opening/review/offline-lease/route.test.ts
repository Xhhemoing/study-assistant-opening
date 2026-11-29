import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), scoped: vi.fn() }));
vi.mock("../../../../../server/runtime", () => ({
  getAuthRuntime: () => ({ authCookieName: "session", sessions: { resolve: mocks.resolve } }),
}));
vi.mock("../../../../../features/opening/review/offline-lease-service", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../../features/opening/review/offline-lease-service")>(),
  withOfflineLeaseScope: mocks.scoped,
}));

import { POST as issue } from "./route";
import { POST as reconcile } from "./reconcile/route";

const principal = { userId: "11111111-1111-4111-8111-111111111111", workspaceId: "22222222-2222-4222-8222-222222222222", sessionId: "session" };
const lease = { learnerId: principal.userId, workspaceId: principal.workspaceId, leaseId: "33333333-3333-4333-8333-333333333333" };
const request = (body?: string, authorized = true) => new Request("http://localhost/api/opening/review/offline-lease", {
  method: "POST", body, headers: authorized ? { cookie: "session=valid" } : {},
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolve.mockImplementation(async (cookie) => cookie === "valid" ? principal : null);
});

it("requires a session for both mutations before accessing cards or parsing a body", async () => {
  expect((await issue(request(undefined, false))).status).toBe(401);
  expect((await reconcile(request("bad json", false))).status).toBe(401);
  expect(mocks.scoped).not.toHaveBeenCalled();
});

it("rejects malformed, oversized, and foreign-workspace requests before opening a transaction", async () => {
  const entry = { leaseId: lease.leaseId, cardId: lease.leaseId, seq: 1, expectedCardRevision: 1, rating: "good" };
  expect((await issue(request("bad json"))).status).toBe(400);
  expect((await issue(request(JSON.stringify({ learnerId: principal.userId, workspaceId: principal.userId })))).status).toBe(403);
  expect((await issue(request(JSON.stringify({ learnerId: principal.workspaceId, workspaceId: principal.workspaceId })))).status).toBe(403);
  expect((await reconcile(request("bad json"))).status).toBe(400);
  expect((await reconcile(request(JSON.stringify({ lease, entries: Array(31).fill(entry) })))).status).toBe(400);
  expect((await reconcile(request(JSON.stringify({ lease: { ...lease, workspaceId: principal.userId }, entries: [entry] })))).status).toBe(403);
  expect(mocks.scoped).not.toHaveBeenCalled();
});

it("returns an empty download with private no-store caching when caller scope matches principal", async () => {
  mocks.scoped.mockImplementation(async (_runtime, _principal, run) => run({ listDue: async () => [] }, {}));
  const response = await issue(request(JSON.stringify({ learnerId: principal.userId, workspaceId: principal.workspaceId })));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  await expect(response.json()).resolves.toEqual({ lease: null, issuedCount: 0, skippedCount: 0, maxCards: 30 });
});
