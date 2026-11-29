import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveRetestWindowConflict } from "../../../../../../features/opening/teachback/teachback-domain-bridge";
import { TeachbackServiceError } from "../../../../../../features/opening/teachback/teachback-service";

const mocks = vi.hoisted(() => ({
  getAuthRuntime: vi.fn(),
  requirePrincipal: vi.fn(),
  createTeachbackService: vi.fn(),
  launch: vi.fn(),
  diagnose: vi.fn(),
}));

vi.mock("../../../../../../server/runtime", () => ({
  getAuthRuntime: mocks.getAuthRuntime,
}));

// Mirror sprint-budget/route.test.ts: keep error mapping realistic without pulling
// auth/service's full database/provider dependency graph into unit tests.
vi.mock("../../../../../../features/auth/service", () => {
  class ApiError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status: number,
    ) {
      super(message);
      this.name = "ApiError";
    }
  }
  return {
    ApiError,
    requirePrincipal: mocks.requirePrincipal,
    mapDomainError: (error: unknown) => {
      if (error && typeof error === "object" && "status" in error && "code" in error) {
        const e = error as { status: number; code: string; message?: string };
        return { status: e.status, code: e.code, message: e.message ?? "error" };
      }
      if (error instanceof SyntaxError) {
        return { status: 400, code: "VALIDATION", message: "Invalid JSON request body" };
      }
      if (
        (error instanceof Error && error.name === "ZodError") ||
        (error && typeof error === "object" && "issues" in error && Array.isArray((error as { issues: unknown }).issues))
      ) {
        return { status: 400, code: "VALIDATION", message: "Invalid request body" };
      }
      return { status: 500, code: "INTERNAL_ERROR", message: "Internal error" };
    },
    jsonError: (error: { status: number; code: string; message: string }) =>
      Response.json({ error: { code: error.code, message: error.message } }, { status: error.status }),
  };
});

vi.mock("../../../../../../features/opening/teachback/teachback-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../../../features/opening/teachback/teachback-service")>();
  return {
    ...actual,
    createTeachbackService: mocks.createTeachbackService,
  };
});

import { GET, POST } from "./route";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const PRINCIPAL = {
  userId: "33333333-3333-4333-8333-333333333333",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  sessionId: "44444444-4444-4444-8444-444444444444",
};
const SCOPE = {
  workspaceId: PRINCIPAL.workspaceId,
  ownerUserId: PRINCIPAL.userId,
};
const FAKE_SQL = Symbol("sql");

const OBSERVATION_ID = "55555555-5555-4555-8555-555555555555";
const NODE_ID = "66666666-6666-4666-8666-666666666666";

const LAUNCH_PAYLOAD = {
  courseId: COURSE_ID,
  courseTitle: "算法课",
  challenge: {
    version: "teachback-arena-v1",
    challengeId: "closed-interval-binary-search-v1",
    prompt: "请指出推导第一次出错的步骤。",
    steps: [{ stepId: "advance", text: "令 lo = mid" }],
    repairs: [{ id: "exclude-mid", text: "令 lo = mid + 1" }],
    invariantRules: [{ id: "shrinking-candidates", text: "每次比较必须缩小区间" }],
  },
  latestDiagnosis: null,
};

const DIAGNOSIS_PAYLOAD = {
  result: {
    version: "teachback-arena-v1",
    challengeId: "closed-interval-binary-search-v1",
    submission: {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
    },
    evaluatedAt: "2026-11-28T12:00:00.000Z",
    verdict: "full_rebuttal_verified" as const,
  },
  feedback: {
    verdictLabel: "完整反驳已确认",
    summary: "定位与修复均正确。",
    nextHint: "继续复盘。",
  },
  evidence: {
    observationId: OBSERVATION_ID,
    assistance: "independent" as const,
    requirementKey: "closed-interval-binary-search",
    masteryEstablished: false as const,
  },
};

function params(id = COURSE_ID) {
  return { params: Promise.resolve({ id }) };
}

function getRequest(query = "") {
  return new Request(`http://localhost/api/opening/courses/${COURSE_ID}/teachback${query}`);
}

function postRequest(body: unknown, headers: HeadersInit = { "Content-Type": "application/json" }) {
  return new Request(`http://localhost/api/opening/courses/${COURSE_ID}/teachback`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function postStreamRequest(chunks: Uint8Array[], headers: HeadersInit = { "Content-Type": "application/json" }) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request(`http://localhost/api/opening/courses/${COURSE_ID}/teachback`, {
    method: "POST",
    headers,
    body,
    duplex: "half",
  } as RequestInit);
}

describe("GET / POST /api/opening/courses/[id]/teachback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAuthRuntime.mockReturnValue({ sql: FAKE_SQL });
    mocks.requirePrincipal.mockResolvedValue(PRINCIPAL);
    mocks.createTeachbackService.mockReturnValue({
      launch: mocks.launch,
      diagnose: mocks.diagnose,
    });
    mocks.launch.mockResolvedValue(LAUNCH_PAYLOAD);
    mocks.diagnose.mockResolvedValue(DIAGNOSIS_PAYLOAD);
  });

  it("GET launches teachback with canonicalized UUID, trimmed requirementKey, no-store, and no rubric", async () => {
    const response = await GET(
      getRequest("?requirementKey=%20req-binary-search%20"),
      params(COURSE_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const json = await response.json();
    expect(json).toEqual(LAUNCH_PAYLOAD);
    expect("rubric" in json.challenge).toBe(false);
    expect(mocks.createTeachbackService).toHaveBeenCalledWith(FAKE_SQL);
    expect(mocks.launch).toHaveBeenCalledWith(SCOPE, COURSE_ID, {
      requirementKey: "req-binary-search",
    });
  });

  it("GET returns 401 when unauthenticated before reading params or service", async () => {
    mocks.requirePrincipal.mockRejectedValue(
      Object.assign(new Error("Authentication required"), { code: "UNAUTHENTICATED", status: 401 }),
    );
    const response = await GET(getRequest(), params("not-a-uuid"));

    expect(response.status).toBe(401);
    expect(mocks.createTeachbackService).not.toHaveBeenCalled();
  });

  it("GET returns 400 on invalid course UUID", async () => {
    const response = await GET(getRequest(), params("not-a-uuid"));

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.launch).not.toHaveBeenCalled();
  });

  it("GET returns 404 when course is not owned", async () => {
    mocks.launch.mockRejectedValue(new TeachbackServiceError("NOT_FOUND", "找不到这门课程。", 404));
    const response = await GET(getRequest(), params());

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it("GET returns 500 CONFIGURATION_ERROR with no-store when AUTH_SECRET is misconfigured", async () => {
    mocks.launch.mockRejectedValue(
      new TeachbackServiceError("CONFIGURATION_ERROR", "服务签名密钥未正确配置，请检查 AUTH_SECRET。", 500),
    );
    const response = await GET(getRequest(), params());

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "CONFIGURATION_ERROR" } });
  });

  it("GET returns 409 with Retry-After header when ActiveRetestWindowConflict has retryAfter", async () => {
    const conflict = new ActiveRetestWindowConflict(45);
    mocks.launch.mockRejectedValue(conflict);

    const response = await GET(getRequest(), params());

    expect(response.status).toBe(409);
    expect(response.headers.get("retry-after")).toBe("45");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: {
        code: "ACTIVE_RETEST_WINDOW_CONFLICT",
        message: conflict.message,
        retryAfter: 45,
      },
    });
  });

  it("GET omits Retry-After header when ActiveRetestWindowConflict has null retryAfter", async () => {
    const conflict = new ActiveRetestWindowConflict(null);
    mocks.launch.mockRejectedValue(conflict);

    const response = await GET(getRequest(), params());

    expect(response.status).toBe(409);
    expect(response.headers.has("retry-after")).toBe(false);
    expect(await response.json()).toEqual({
      error: {
        code: "ACTIVE_RETEST_WINDOW_CONFLICT",
        message: conflict.message,
        retryAfter: null,
      },
    });
  });

  it("POST evaluates a valid submission with clientKey/nodeId and returns 200 with result, feedback, and evidence", async () => {
    const response = await POST(
      postRequest({
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
        requirementKey: "  req-1  ",
        clientKey: "teachback:client-key-1",
        nodeId: NODE_ID,
      }),
      params(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(DIAGNOSIS_PAYLOAD);
    expect(mocks.diagnose).toHaveBeenCalledWith(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepId: "advance",
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
      requirementKey: "  req-1  ",
      clientKey: "teachback:client-key-1",
      nodeId: NODE_ID,
    });
  });

  it("GET returns restored latestDiagnosis when persisted observation exists", async () => {
    const restoredPayload = {
      ...LAUNCH_PAYLOAD,
      latestDiagnosis: {
        observationId: OBSERVATION_ID,
        result: DIAGNOSIS_PAYLOAD.result,
        feedback: DIAGNOSIS_PAYLOAD.feedback,
        assistance: "hinted" as const,
      },
    };
    mocks.launch.mockResolvedValueOnce(restoredPayload);

    const response = await GET(getRequest(), params());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(restoredPayload);
  });

  it("POST accepts stepIndex instead of stepId", async () => {
    const response = await POST(
      postRequest({
        challengeId: "closed-interval-binary-search-v1",
        stepIndex: 2,
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      }),
      params(),
    );

    expect(response.status).toBe(200);
    expect(mocks.diagnose).toHaveBeenCalledWith(SCOPE, COURSE_ID, {
      challengeId: "closed-interval-binary-search-v1",
      stepIndex: 2,
      selectedRepairId: "exclude-mid",
      invariantRuleId: "shrinking-candidates",
    });
  });

  it("POST returns 400 on malformed JSON before invoking service", async () => {
    const response = await POST(postRequest("{bad json"), params());

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.diagnose).not.toHaveBeenCalled();
  });

  it("POST returns 413 with no-store when a streamed body without Content-Length exceeds 32 KiB", async () => {
    const oversizedChunk = new TextEncoder().encode(`{"pad":"${"a".repeat(32_769)}"}`);
    const request = postStreamRequest([oversizedChunk]);

    expect(request.headers.get("content-length")).toBeNull();
    const response = await POST(request, params());

    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION" } });
    expect(mocks.diagnose).not.toHaveBeenCalled();
  });

  it("POST returns 413 with no-store when declared Content-Length exceeds 32 KiB", async () => {
    const response = await POST(
      postRequest("{}", {
        "Content-Type": "application/json",
        "Content-Length": String(32_769),
      }),
      params(),
    );

    expect(response.status).toBe(413);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.diagnose).not.toHaveBeenCalled();
  });

  it("POST forwards incomplete JSON bodies to service so active retest 409 precedes field validation", async () => {
    const conflict = new ActiveRetestWindowConflict(30);
    mocks.diagnose.mockRejectedValue(conflict);

    const payload = {
      challengeId: "closed-interval-binary-search-v1",
      requirementKey: "req-1",
    };
    const response = await POST(postRequest(payload), params());

    expect(response.status).toBe(409);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(mocks.diagnose).toHaveBeenCalledWith(SCOPE, COURSE_ID, payload);
  });

  it("POST returns 400 when service rejects invalid submission fields or challengeId mismatch", async () => {
    mocks.diagnose.mockRejectedValue(
      new TeachbackServiceError("VALIDATION", "提交的题目编号与当前「讲给我听」练习不匹配。", 400),
    );

    const response = await POST(
      postRequest({
        challengeId: "wrong-id",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      }),
      params(),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION" } });
  });

  it("POST returns 409 CONFLICT with no-store when clientKey is reused with conflicting payload", async () => {
    mocks.diagnose.mockRejectedValue(
      new TeachbackServiceError("CONFLICT", "该次提交标识已用于其他作答内容，请重新发起诊断提交。", 409),
    );

    const response = await POST(
      postRequest({
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
        clientKey: "teachback:conflict-key",
      }),
      params(),
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "CONFLICT" } });
  });

  it("POST returns 409 with Retry-After header when active retest conflict occurs on submit", async () => {
    const conflict = new ActiveRetestWindowConflict(90);
    mocks.diagnose.mockRejectedValue(conflict);

    const response = await POST(
      postRequest({
        challengeId: "closed-interval-binary-search-v1",
        stepId: "advance",
        selectedRepairId: "exclude-mid",
        invariantRuleId: "shrinking-candidates",
      }),
      params(),
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("retry-after")).toBe("90");
    expect(await response.json()).toEqual({
      error: {
        code: "ACTIVE_RETEST_WINDOW_CONFLICT",
        message: conflict.message,
        retryAfter: 90,
      },
    });
  });
});
