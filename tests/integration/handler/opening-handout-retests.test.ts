import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { applyMigrations, createSqlClient } from "@aistudy/database";
import { POST as register } from "../../../apps/web/src/app/api/auth/register/route";
import { POST as login } from "../../../apps/web/src/app/api/auth/login/route";
import { POST } from "../../../apps/web/src/app/api/opening/practice/math1-exam/route";
import { createAuthRuntime } from "../../../apps/web/src/features/auth/service";
import { setAuthRuntimeForTests } from "../../../apps/web/src/server/runtime";

const databaseUrl = process.env.DATABASE_URL!;
const sql = createSqlClient(databaseUrl);
const authSecret = "opening-handout-handler-integration-secret";
const runtime = createAuthRuntime({ databaseUrl, authSecret, sessionCookieSecure: false, sessionTtlSeconds: 3600, authCookieName: "aistudy_session" });
const url = "http://localhost/api/opening/practice/math1-exam";
const material = { action: "adapt_material", rawText: "1. Solve 3x+5=17.\n2. Find the product eleven times thirteen.\nAnswer: 143" };
const sync = { action: "sync_handout_retests" };
type Session = { cookie: string; "x-opening-session-namespace": string };

beforeAll(async () => {
  vi.stubEnv("AUTH_SECRET", authSecret);
  await applyMigrations(sql);
  setAuthRuntimeForTests(runtime);
});
afterAll(async () => {
  setAuthRuntimeForTests(null);
  vi.unstubAllEnvs();
  await runtime.close();
  await sql.end({ timeout: 5 });
});

async function signIn(email = randomUUID() + "@example.com", again = false): Promise<Session> {
  const response = await (again ? login : register)(new Request("http://localhost/api/auth/" + (again ? "login" : "register"), {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "password123", ...(!again && { displayName: "Handout", adultConfirmed: true }) }),
  }));
  expect(response.status).toBe(again ? 200 : 201);
  const { user } = await response.json();
  return { cookie: response.headers.get("set-cookie")!.split(";")[0]!, "x-opening-session-namespace": user.id + ":" + user.workspaceId };
}

async function post(session: Session | null, data: object, status = 200) {
  const response = await POST(new Request(url, {
    method: "POST", headers: { ...session, "content-type": "application/json" }, body: JSON.stringify(data),
  }));
  expect(response.status).toBe(status);
  return response.json();
}

it("resumes the same sealed handout on a second login, without accepting another user or replaying a completed task", async () => {
  const email = randomUUID() + "@example.com";
  const owner = await signIn(email), other = await signIn(), second = await signIn(email, true);
  expect(second.cookie).not.toBe(owner.cookie);
  const { publicPack, vaultToken } = await post(owner, material);
  const original = { packId: publicPack.packId, itemId: publicPack.items[0].id, vaultToken };
  const grade = { action: "grade_compiled_item", ...original, title: "期末复测", capability: publicPack.items[0].capability, userAnswer: "11" };
  await post(null, sync, 401);
  await post({ ...owner, cookie: other.cookie }, sync, 401);
  await post(other, grade, 400);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now - 48 * 3600_000 - 100);
  try { await post(owner, grade); } finally { clock.mockRestore(); }
  const [row] = (await post(second, sync)).retests;
  expect(row).toMatchObject({ title: "期末复测", retest: "ready", plan: { dueAt: now - 100, synced: true } });
  expect(Object.keys(row).sort()).toEqual(["itemId", "packId", "plan", "retest", "title"]);
  expect((await post(other, sync)).retests).toEqual([]);
  const open = { action: "open_compiled_variant", packId: row.packId, itemId: row.itemId, round: "retest",
    receipt: row.plan.receipt, dueAt: row.plan.dueAt };
  await post(other, { ...open, vaultToken }, 400);
  await post(second, { ...open, receipt: "0".repeat(64) }, 400);
  const variant = await post(second, open);
  const [, a, b, c] = /(\d+)x([+-]\d+)=(\d+)/.exec(variant.prompt)!;
  const answer = String((Number(c) - Number(b)) / Number(a));
  const again = { ...grade, packId: variant.packId, itemId: variant.itemId, vaultToken: variant.vaultToken, userAnswer: answer };
  await post(second, { ...again, userAnswer: "-99" });
  expect((await post(owner, sync)).retests[0].retest).toBe("retry");
  await post(second, { ...again, assisted: true });
  expect((await post(owner, sync)).retests[0].retest).toBe("assisted");
  expect((await post(second, again)).result).toMatchObject({ correct: true, masteryOutcome: "hollow" });
  await post(owner, { ...again, assisted: true });
  expect((await post(owner, grade)).result.variantPlan.dueAt).toBe(row.plan.dueAt);
  expect((await post(second, sync)).retests).toEqual([]);
  await post(owner, open, 404);
});

it("migrates a signed pre-sync deadline once, ignoring forged dates and refusing early access", async () => {
  const owner = await signIn();
  const { publicPack, vaultToken } = await post(null, material);
  const { id: itemId, capability } = publicPack.items[0], packId = publicPack.packId;
  const { result } = await post(null, { action: "grade_compiled_item", packId, itemId, vaultToken, userAnswer: "4", capability });
  const plan = { itemId, ...result.variantPlan };
  const migrate = (dueAt: number) => post(owner, { ...sync, legacy: [{ packId, title: "旧讲义", vaultToken, plans: [{ ...plan, dueAt }] }] });
  expect((await migrate(Date.now() - 5)).retests).toEqual([]);
  const { retests, migrated } = await migrate(plan.dueAt);
  expect(migrated).toEqual([plan.receipt]);
  expect(retests).toHaveLength(1);
  expect(retests[0].plan.dueAt).toBe(plan.dueAt);
  expect((await migrate(plan.dueAt)).retests).toEqual(retests);
  await post(owner, { action: "open_compiled_variant", packId, itemId, dueAt: plan.dueAt, receipt: retests[0].plan.receipt, round: "retest" }, 409);
});
