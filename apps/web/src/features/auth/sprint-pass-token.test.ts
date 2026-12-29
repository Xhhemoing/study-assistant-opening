import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import RegisterPage from "../../app/register/page";
import { POST as register } from "../../app/api/auth/register/route";
import { setAuthRuntimeForTests } from "../../server/runtime";
import { publicTryEntry } from "../opening/access-policy";
import { createAuthRuntime } from "./service";
import { signSprintPassToken, verifySprintPassToken } from "./sprint-pass-token";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("../../server/auth-throttle", () => ({ enforceAuthRateLimit: vi.fn() }));
function enablePasses() {
  vi.stubEnv("OPENING_RELEASE", "1");
  vi.stubEnv("OPENING_PASS_SIGNING_PUBLIC_KEY", pem);
}
afterEach(() => vi.unstubAllEnvs());

it("opens the gated form with a required prefilled code and acquisition guidance", async () => {
  enablePasses();
  vi.stubEnv("OPENING_PASS_CHECKOUT_URL", "https://mbd.pub/o/bread/aistudy-finals");
  vi.stubEnv("OPENING_PASS_CONTACT_WECHAT", "aistudy_seed");
  expect(publicTryEntry()).toBe("/register");
  const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve({ pass: "ASP1.demo" }) }));
  expect(html).not.toContain('disabled=""');
  expect(html).toContain("激活码 / 冲刺卡密");
  expect(html).toContain("https://mbd.pub/o/bread/aistudy-finals");
  expect(html).toContain("aistudy_seed");
  expect(html).not.toMatch(/name="(displayName|confirmPassword)"/);
  for (const field of ["email", "password", "adultConfirmed"]) expect(html).toContain(`name="${field}"`);
  expect(html.match(/<input[^>]+name="activationCode"[^>]*>/)?.[0]).toContain('value="ASP1.demo"');
});

const request = (activationCode: string, email: string) => new Request("http://localhost/api/auth/register", {
  method: "POST", body: JSON.stringify({ activationCode, email, password: "test-password", displayName: "Student", adultConfirmed: true }),
});

it("rejects invalid codes before account creation", async () => {
  enablePasses();
  expect((await register(request("invalid", "student@example.com"))).status).toBe(400);
});

it.skipIf(!process.env.ASP1_TEST_DATABASE_URL)("commits exactly one account and grant across concurrent registrations", async () => {
  enablePasses();
  const databaseUrl = process.env.ASP1_TEST_DATABASE_URL!;
  const target = new URL(databaseUrl);
  if (target.hostname !== "127.0.0.1" || target.pathname !== "/aistudy_opening_test" || target.search) throw new Error("Expected isolated test database");
  const runtime = createAuthRuntime({ databaseUrl, authSecret: randomUUID(), authCookieName: "session", sessionTtlSeconds: 3600, sessionCookieSecure: false });
  setAuthRuntimeForTests(runtime);
  const id = randomUUID();
  const emails = [`a-${id}@example.com`, `b-${id}@example.com`];
  const code = signed({ ...payload, id, sku: "trial_3", days: 3 });
  try {
    const responses = await Promise.all(emails.map(email => register(request(code, email))));
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
    expect((await responses.find(r => r.status === 409)!.json()).error.code).toBe("PASS_CODE_ALREADY_USED");
    expect(await runtime.sql`SELECT id FROM users WHERE email IN ${runtime.sql(emails)}`).toHaveLength(1);
    const { GET, POST } = await import("../../app/api/opening/pass-redeem/route");
    const cookie = responses.find(r => r.ok)!.headers.get("set-cookie")!.split(";")[0];
    const url = "http://localhost/api/opening/pass-redeem";
    expect((await GET(new Request(url))).status).toBe(401);
    expect(await (await GET(new Request(url, { headers: { cookie } }))).json()).toMatchObject({ activeSku: "trial_3", maxCalls: 3 });
    const redeem = (origin: string, activationCode = code) => POST(new Request(url, { method: "POST", headers: { cookie, origin }, body: JSON.stringify({ activationCode }) }));
    expect((await redeem("https://foreign.example")).status).toBe(403);
    expect((await redeem("http://localhost")).status).toBe(409);
    const { consumeHandwrittenDiagnosisQuota, inspectWorkspaceSprintPass } = await import("./sprint-pass-redemption");
    const { user } = await responses.find(r => r.ok)!.json();
    for (const key of ["photo1", "photo2", "photo3"]) {
      expect((await consumeHandwrittenDiagnosisQuota(runtime.sql, user.workspaceId, key)).allowed).toBe(true);
    }
    expect((await consumeHandwrittenDiagnosisQuota(runtime.sql, user.workspaceId, "photo3")).allowed).toBe(true);
    expect((await consumeHandwrittenDiagnosisQuota(runtime.sql, user.workspaceId, "photo4")).allowed).toBe(false);
    const shareRes = await POST(new Request(url, {
      method: "POST",
      headers: { cookie, origin: "http://localhost" },
      body: JSON.stringify({ action: "claim_share_bonus" }),
    }));
    expect(await shareRes.json()).toMatchObject({ handwrittenTrialUsed: 3, handwrittenTrialLimit: 6, shareBonusClaimed: true });
    expect((await consumeHandwrittenDiagnosisQuota(runtime.sql, user.workspaceId, "photo4")).allowed).toBe(true);
    const upgrade = await redeem("http://localhost", signed({ ...payload, id: randomUUID() }));
    expect(await upgrade.json()).toMatchObject({ activeSku: "finals_21d", maxCalls: 200, hasUnlimitedPass: true });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 22 * 86400000);
    expect(await inspectWorkspaceSprintPass(runtime.sql, user.workspaceId)).toMatchObject({
      activeSku: null,
      expiresAt: null,
      maxCalls: 0,
      hasUnlimitedPass: false,
      handwrittenTrialUsed: 4,
      handwrittenTrialLimit: 6,
    });
  } finally {
    vi.restoreAllMocks();
    setAuthRuntimeForTests(null);
    await runtime.sql`DELETE FROM users WHERE email IN ${runtime.sql(emails)}`;
    await runtime.close();
  }
});

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const der = publicKey.export({ type: "spki", format: "der" });
const payload = { id: "code_1", sku: "finals_21d", days: 21, iat: 1797444000 } as const;
function signed(body: object) {
  const message = "ASP1." + Buffer.from(JSON.stringify(body)).toString("base64url");
  return message + "." + sign(null, Buffer.from(message), privateKey).toString("base64url");
}

it("signs canonical ASP1 bytes and accepts PEM, SPKI and raw public keys", () => {
  const code = signed(payload);
  expect(signSprintPassToken({ iat: payload.iat, days: 21, sku: payload.sku, id: payload.id }, privateKey)).toBe(code);
  for (const key of [pem, der.toString("base64"), der.subarray(-32).toString("base64"), der.subarray(-32).toString("base64url")]) {
    expect(verifySprintPassToken(` ${code}\n`, key)).toEqual(payload);
  }
});

it("fails closed on malformed bytes, wrong keys and signed out-of-contract fields", () => {
  const code = signed(payload);
  for (const bad of [code + "!", code.replace("ASP1.", "ASP2."), code.replace("ASP1.", "ASP1.x"), code.slice(0, -1)]) {
    expect(verifySprintPassToken(bad, pem)).toBeNull();
  }
  expect(verifySprintPassToken(code, "bad-key")).toBeNull();
  expect(verifySprintPassToken(code, generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString())).toBeNull();
  for (const change of [{ days: 0 }, { days: 366 }, { days: 1.5 }, { id: "short" }, { sku: "other" }, { iat: -1 }]) {
    expect(verifySprintPassToken(signed({ ...payload, ...change }), pem)).toBeNull();
  }
});
