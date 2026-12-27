import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../auth/service";
import { loadOpeningShellBootstrap } from "./load-shell-bootstrap";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  findUser: vi.fn(),
  countDue: vi.fn(),
  capabilities: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "session=fixture" }) }));
vi.mock("../runtime", () => ({ requireOpeningScope: mocks.authenticate }));
vi.mock("../../review/review-service", () => ({ countDueReviewsForPrincipal: mocks.countDue }));
vi.mock("../../../server/opening-config", () => ({ openingCapabilitiesResponse: mocks.capabilities }));

const principal = { userId: "student-a", workspaceId: "workspace-a" };
const scope = { ownerUserId: principal.userId, workspaceId: principal.workspaceId };
const runtime = { identity: { findUserById: mocks.findUser } };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authenticate.mockResolvedValue({ principal, scope, runtime });
  mocks.findUser.mockResolvedValue({ displayName: "学生", email: "private@example.test" });
  mocks.countDue.mockResolvedValue({ count: 7 });
  mocks.capabilities.mockReturnValue({ authenticated: true });
});

describe("Opening shell bootstrap", () => {
  it("authenticates once and derives the shell summary from that principal", async () => {
    await expect(loadOpeningShellBootstrap()).resolves.toEqual({
      kind: "ready",
      identity: { id: "student-a", workspaceId: "workspace-a" },
      summary: { userLabel: "学生", dueCount: 7 },
      capabilities: { authenticated: true },
    });
    expect(mocks.authenticate).toHaveBeenCalledOnce();
    expect(mocks.authenticate.mock.calls[0]?.[0].headers.get("cookie")).toBe("session=fixture");
    expect(mocks.findUser).toHaveBeenCalledExactlyOnceWith("student-a");
    expect(mocks.countDue).toHaveBeenCalledExactlyOnceWith(runtime, principal);
    expect(mocks.capabilities).toHaveBeenCalledExactlyOnceWith("student-a");
  });

  it("refuses a missing user record before publishing an identity", async () => {
    mocks.findUser.mockResolvedValueOnce(null);
    await expect(loadOpeningShellBootstrap()).resolves.toEqual({ kind: "unavailable" });
    expect(mocks.capabilities).not.toHaveBeenCalled();
  });

  it("leaves the shell unrendered when authentication fails", async () => {
    mocks.authenticate.mockRejectedValue(new ApiError("UNAUTHENTICATED", "Authentication required", 401));
    await expect(loadOpeningShellBootstrap()).resolves.toEqual({ kind: "loggedOut" });
    expect(mocks.findUser).not.toHaveBeenCalled();
    expect(mocks.countDue).not.toHaveBeenCalled();
    expect(mocks.capabilities).not.toHaveBeenCalled();
  });

  it("keeps the verified workspace usable if the due-card lookup fails", async () => {
    mocks.countDue.mockRejectedValue(new Error("review read unavailable"));
    await expect(loadOpeningShellBootstrap()).resolves.toMatchObject({
      kind: "ready",
      summary: { userLabel: "学生", dueCount: null },
    });
  });
});
