import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyAnonSealClaimTicket } from "../../../../../features/opening/public-try/vellum-examples/anon-seal-ticket";
import { POST } from "./route";

const SECRET = "synthetic-seal-verify-secret-with-32-chars!";

function buildRequest(
  body: string | Uint8Array<ArrayBuffer>,
  extraHeaders: Record<string, string> = {},
) {
  return new Request("http://localhost/api/opening/public-try/seal-verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-real-ip": "203.0.113.77",
      "user-agent": "Mozilla/5.0 VellumTest/1.0",
      ...extraHeaders,
    },
    body,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/opening/public-try/seal-verify", () => {
  it("mints a stateless signed AnonSealClaimTicket with zero DB/LLM calls on blind pass", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.stubEnv("AUTH_SECRET", SECRET);

    const response = await POST(
      buildRequest(
        JSON.stringify({
          exampleId: "cn-green-theorem",
          selectedOptionId: "mastery",
          locale: "zh",
        }),
      ),
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const json = await response.json();
    expect(json.passed).toBe(true);
    expect(json.sealState).toBe("verified_celadon");
    expect(json.rubric).toHaveLength(3);
    expect(typeof json.token).toBe("string");

    const verified = verifyAnonSealClaimTicket(json.token, {
      secret: SECRET,
      expectedClientBindHash: json.ticket.clientBindHash,
    });
    expect(verified.exampleId).toBe("cn-green-theorem");
    expect(verified.atomId).toBe("calc_vector_green_singularity_hole");
  });

  it("supports minting after completing the 15s targeted micro-followup on partial_boundary", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.stubEnv("AUTH_SECRET", SECRET);

    const partialRes = await POST(
      buildRequest(
        JSON.stringify({
          exampleId: "global-transformer-eq1",
          selectedOptionId: "partial_boundary",
          locale: "en",
        }),
      ),
    );
    expect(partialRes.status).toBe(200);
    const partialBody = await partialRes.json();
    expect(partialBody.passed).toBe(false);
    expect(partialBody.token).toBeNull();
    expect(partialBody.followupDecision.outcome).toBe("trigger_micro_followup");

    const completedRes = await POST(
      buildRequest(
        JSON.stringify({
          exampleId: "global-transformer-eq1",
          selectedOptionId: "partial_boundary",
          followupChoiceId: "confirm_boundary",
          locale: "en",
        }),
      ),
    );
    expect(completedRes.status).toBe(201);
    const completedBody = await completedRes.json();
    expect(completedBody.passed).toBe(true);
    expect(completedBody.ticket.atomId).toBe("dl_transformer_scaled_dot_product_eq1");
  });

  it("returns 200 without minting a ticket on slip/misconception, and rejects disabled or malformed requests", async () => {
    vi.stubEnv("OPENING_PUBLIC_TRY", "1");
    vi.stubEnv("AUTH_SECRET", undefined);

    // Slip does not mint a ticket and does not even touch signing secret
    const slipRes = await POST(
      buildRequest(
        JSON.stringify({
          exampleId: "cn-green-theorem",
          selectedOptionId: "slip",
        }),
      ),
    );
    expect(slipRes.status).toBe(200);
    const slipBody = await slipRes.json();
    expect(slipBody.passed).toBe(false);
    expect(slipBody.errorClassification).toBe("slip");
    expect(slipBody.token).toBeNull();

    // Missing AUTH_SECRET when trying to mint returns 503 CONFIGURATION
    const missingSecretRes = await POST(
      buildRequest(
        JSON.stringify({
          exampleId: "cn-green-theorem",
          selectedOptionId: "mastery",
        }),
      ),
    );
    expect(missingSecretRes.status).toBe(503);

    // Validation & body limits
    expect(
      (
        await POST(
          buildRequest(
            JSON.stringify({ exampleId: "cn-green-theorem", selectedOptionId: "unknown_opt" }),
          ),
        )
      ).status,
    ).toBe(400);
    expect((await POST(buildRequest(new Uint8Array([0xc3, 0x28])))).status).toBe(400);
    expect((await POST(buildRequest(" ".repeat(16 * 1024 + 1)))).status).toBe(413);

    // Disabled public try
    vi.stubEnv("OPENING_PUBLIC_TRY", "0");
    expect(
      (
        await POST(
          buildRequest(
            JSON.stringify({ exampleId: "cn-green-theorem", selectedOptionId: "mastery" }),
          ),
        )
      ).status,
    ).toBe(404);
  });
});
