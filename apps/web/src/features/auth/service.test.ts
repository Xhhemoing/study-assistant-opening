import { describe, expect, it, vi } from "vitest";
import { CourseMembershipError, OpeningPlanError } from "@aistudy/database";
import {
  RETEST_SUBMIT_TOO_EARLY_CODE,
  RETEST_SUBMIT_TOO_EARLY_MESSAGE,
  RetestSubmitTooEarlyError,
} from "@aistudy/domain";
import { ApiError, jsonError, listDocumentPropertiesForPrincipal, mapDomainError, registerUser, sessionCookieHeader, type AuthRuntime } from "./service";

function runtime(sessionCookieSecure: boolean): AuthRuntime {
  return {
    authCookieName: "aistudy_session",
    sessionCookieSecure,
  } as AuthRuntime;
}

describe("sessionCookieHeader", () => {
  const expiresAt = new Date("2030-01-01T00:00:00.000Z");

  it("omits Secure when an explicit HTTP test runtime disables it", () => {
    expect(sessionCookieHeader(runtime(false), "token", expiresAt)).not.toContain("Secure");
  });

  it("includes Secure when the runtime requires HTTPS", () => {
    expect(sessionCookieHeader(runtime(true), "token", expiresAt)).toContain("Secure");
  });
});

it("omits snippet turn markers and tags from the document properties response", async () => {
  const documentId = "00000000-0000-4000-8000-000000000001";
  const principal = { workspaceId: "workspace", userId: "owner", sessionId: "session" };
  const property = { id: "00000000-0000-4000-8000-000000000002", valueType: "string", updatedAt: new Date(0) };
  const visible = { ...property, key: "topic", value: "Calculus" };
  const auth = {
    library: {
      getDocument: vi.fn().mockResolvedValue({ id: documentId, workspaceId: principal.workspaceId, blocks: [] }),
      listProperties: vi.fn().mockResolvedValue([
        visible,
        { ...property, key: "tags", value: ["study"] },
        { ...property, key: "opening:snippet-direct-turn", value: "00000000-0000-4000-8000-000000000003" },
      ]),
    },
  } as unknown as AuthRuntime;
  await expect(listDocumentPropertiesForPrincipal(auth, principal, documentId)).resolves.toEqual({
    document: [{ ...visible, updatedAt: visible.updatedAt.toISOString() }],
    blocks: [],
  });
});

describe("mapDomainError RetestSubmitTooEarlyError (DL11)", () => {
  it("maps to 400 VALIDATION with businessCode and earliestAt for Experience", async () => {
    const early = new RetestSubmitTooEarlyError({
      code: RETEST_SUBMIT_TOO_EARLY_CODE,
      reason: "scheduled_or_recommended",
      earliestAt: "2026-09-15T16:00:00.000Z",
      message: RETEST_SUBMIT_TOO_EARLY_MESSAGE,
    });
    const mapped = mapDomainError(early);
    expect(mapped.code).toBe("VALIDATION");
    expect(mapped.status).toBe(400);
    expect(mapped.message).toBe(RETEST_SUBMIT_TOO_EARLY_MESSAGE);
    expect((mapped as { businessCode?: string }).businessCode).toBe(RETEST_SUBMIT_TOO_EARLY_CODE);
    expect((mapped as { earliestAt?: string }).earliestAt).toBe("2026-09-15T16:00:00.000Z");

    const response = jsonError(mapped);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "VALIDATION",
        message: RETEST_SUBMIT_TOO_EARLY_MESSAGE,
        businessCode: RETEST_SUBMIT_TOO_EARLY_CODE,
        earliestAt: "2026-09-15T16:00:00.000Z",
        reason: "scheduled_or_recommended",
      },
    });
  });
});

describe("mapDomainError OpeningPlanError", () => {
  it("returns the accept conflict reason with a 409", async () => {
    const response = jsonError(mapDomainError(new OpeningPlanError("CONFLICT", "plan moved on", "stale_version")));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: { code: "CONFLICT", message: "plan moved on", reason: "stale_version" },
    });
  });

  it("keeps plain plan errors without a reason", async () => {
    const response = jsonError(mapDomainError(new OpeningPlanError("CONFLICT", "draft is not open")));
    await expect(response.json()).resolves.toEqual({ error: { code: "CONFLICT", message: "draft is not open" } });
    expect(mapDomainError(new OpeningPlanError("NOT_FOUND", "draft not found")).status).toBe(404);
    expect(mapDomainError(new OpeningPlanError("VALIDATION", "bad date")).status).toBe(400);
  });
});

describe("unexpected HTTP errors", () => {
  it("does not expose internal messages or credentials", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = jsonError(mapDomainError(Object.assign(new Error("postgres://owner:secret@internal/users"), { code: "secret-code" })));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: { code: "INTERNAL_ERROR", message: "服务暂时无法处理请求，请稍后重试。" } });
      expect(log).toHaveBeenCalledWith("HTTP_UNHANDLED_ERROR", { type: "Error", code: "UNKNOWN" });
    } finally { log.mockRestore(); }
  });

  it("returns the limiter cooldown through Retry-After", () => {
    const response = jsonError(new ApiError("RATE_LIMITED", "稍后重试", 429, 42));
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
  });
});

describe("mapDomainError course membership conflicts", () => {
  it("names a duplicate association apart from other conflicts", async () => {
    const duplicate = jsonError(mapDomainError(new CourseMembershipError("DUPLICATE_MEMBERSHIP", "exists")));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error.businessCode).toBe("DUPLICATE_MEMBERSHIP");
    const archived = jsonError(mapDomainError(new CourseMembershipError("ARCHIVED", "archived")));
    expect(archived.status).toBe(409);
    expect((await archived.json()).error.businessCode).toBeUndefined();
  });
});

it.each(["VALIDATION", "CONFLICT"] as const)("maps only a known photo rejection reason for %s", async code => {
  for (const reason of ["work_source_rejected", undefined, null, "unknown", 3]) {
    const response = jsonError(mapDomainError(Object.assign(new Error("拒收"), { code, reason })));
    expect(response.status).toBe(code === "VALIDATION" ? 400 : 409);
    const body = await response.json();
    expect(body.error).toEqual(reason === "work_source_rejected" ? { code, message: "拒收", reason } : { code, message: "拒收" });
  }
});

describe("registerUser 18+ trust-boundary validation", () => {
  it.each([
    ["missing adultConfirmed", { email: "adult@example.com", password: "password123", displayName: "学习者" }],
    ["adultConfirmed=false", { email: "adult@example.com", password: "password123", displayName: "学习者", adultConfirmed: false }],
  ])("rejects %s with 400 VALIDATION before creating an account", async (_label, payload) => {
    const createUserWithWorkspace = vi.fn();
    const issue = vi.fn();
    const auth = {
      identity: { createUserWithWorkspace },
      sessions: { issue },
    } as unknown as AuthRuntime;

    let caught: unknown;
    try {
      await registerUser(auth, payload);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();
    const response = jsonError(mapDomainError(caught));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "VALIDATION" } });
    expect(createUserWithWorkspace).not.toHaveBeenCalled();
    expect(issue).not.toHaveBeenCalled();
  });
});
