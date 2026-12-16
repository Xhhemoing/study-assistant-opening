import { createIdentityRepository } from "@aistudy/database";
import type { Sql, TransactionSql } from "postgres";
import { ApiError, jsonError, mapDomainError, registerUser, type AuthRuntime } from "./service";
import { verifySprintPassToken, type SprintPass } from "./sprint-pass-token";

// Keep the shared auth error union intact while exposing specific pass errors to clients.
class PassError extends ApiError {
  constructor(readonly passCode: "PASS_CODE_INVALID" | "PASS_CODE_ALREADY_USED", message: string, status: 400 | 409) {
    super(status === 409 ? "CONFLICT" : "VALIDATION", message, status);
  }
}

export function passErrorResponse(error: unknown) {
  if (error instanceof PassError) {
    return Response.json({ error: { code: error.passCode, message: error.message } }, { status: error.status });
  }
  return jsonError(mapDomainError(error));
}

export function requireSprintPass(body: unknown): SprintPass {
  const code = body && typeof body === "object" && "activationCode" in body ? body.activationCode : null;
  const token = verifySprintPassToken(code, process.env.OPENING_PASS_SIGNING_PUBLIC_KEY);
  if (!token) throw new PassError("PASS_CODE_INVALID", "激活码无效，请检查后重试", 400);
  return token;
}

async function claimPass(tx: TransactionSql, workspaceId: string, token: SprintPass) {
  const claim = `asp1_claim:${token.id}`;
  await tx`SELECT pg_advisory_xact_lock(hashtext(${claim}))`;
  const used = await tx`
    SELECT workspace_id FROM opening_parent_interaction_budgets WHERE id = ${claim} LIMIT 1
  `;
  if (used.length) throw new PassError("PASS_CODE_ALREADY_USED", "该激活码已被使用", 409);

  const expiresAt = Math.floor(Date.now() / 1000) + token.days * 86400;
  const grant = `asp1_grant:${token.sku}:${expiresAt}:${token.id}`;
  const { budgetCents, maxProviderCalls } = token.sku === "trial_3"
    ? { budgetCents: 150, maxProviderCalls: 3 }
    : { budgetCents: 1150, maxProviderCalls: 200 };
  await tx`
    INSERT INTO opening_parent_interaction_budgets (workspace_id, id, budget_cents, max_provider_calls)
    VALUES (${workspaceId}, ${claim}, ${budgetCents}, ${maxProviderCalls}),
           (${workspaceId}, ${grant}, ${budgetCents}, ${maxProviderCalls})
  `;
}

export function registerWithSprintPass(runtime: AuthRuntime, body: unknown, token: SprintPass) {
  // registerUser validates and hashes before opening the transaction, and issues the session after commit.
  return registerUser({
    ...runtime,
    identity: {
      ...runtime.identity,
      createUserWithWorkspace: input => runtime.sql.begin("isolation level read committed", async tx => {
        // The identity repository owns a nested begin. Bind it to this transaction's savepoint.
        const identity = createIdentityRepository(Object.assign(tx, { begin: tx.savepoint }));
        const created = await identity.createUserWithWorkspace(input);
        await claimPass(tx, created.workspace.id, token);
        return created;
      }),
    },
  }, body);
}

export async function inspectWorkspaceSprintPass(sql: Sql, workspaceId: string) {
  const [grant] = await sql<{ sku: SprintPass["sku"]; expiry: string; max_provider_calls: number }[]>`
    WITH grants AS (
      SELECT regexp_match(id, '^asp1_grant:(trial_3|finals_21d|kaoyan_90d):([0-9]{1,10}):[a-zA-Z0-9_-]{6,48}$') AS parts,
             max_provider_calls
      FROM opening_parent_interaction_budgets
      WHERE workspace_id = ${workspaceId} AND blocked_at IS NULL
    )
    SELECT parts[1] AS sku, parts[2] AS expiry, max_provider_calls FROM grants
    WHERE parts[2]::bigint > ${Math.floor(Date.now() / 1000)}
    ORDER BY max_provider_calls DESC, parts[2]::bigint DESC LIMIT 1
  `;
  return grant
    ? { activeSku: grant.sku, expiresAt: new Date(Number(grant.expiry) * 1000).toISOString(), maxCalls: grant.max_provider_calls }
    : { activeSku: null, expiresAt: null, maxCalls: 0 };
}

export function redeemSprintPassForWorkspace(sql: Sql, workspaceId: string, body: unknown) {
  const token = requireSprintPass(body);
  return sql.begin("isolation level read committed", async tx => {
    await claimPass(tx, workspaceId, token);
    return inspectWorkspaceSprintPass(tx, workspaceId);
  });
}
