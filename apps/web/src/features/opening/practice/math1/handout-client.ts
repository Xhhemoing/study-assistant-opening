import { z } from "zod";
import { getVerifiedSessionIdentity, getVerifiedSessionNamespace } from "../../../auth/session-identity";

export function handoutHeaders(): Record<string, string> {
  const identity = getVerifiedSessionIdentity();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (identity) headers["x-opening-session-namespace"] = `${identity.id}:${identity.workspaceId}`;
  return headers;
}

export function handoutStorageKey(base: string) {
  const owner = getVerifiedSessionNamespace();
  return owner ? base + ":" + owner : base;
}

const schedule = z.object({
  dueAt: z.number().int().positive().max(8.64e15 - 1),
  receipt: z.string().regex(/^[a-f0-9]{64}$/),
  synced: z.boolean().optional(),
});

export type VariantPlan = z.infer<typeof schedule>;
export type HandoutCounts = { ready: number; upcoming: number; unavailable?: boolean };
const retest = z.object({
  packId: z.string(), itemId: z.string(), title: z.string(), plan: schedule,
  retest: z.enum(["ready", "retry", "assisted"]),
});
export type HandoutRow = z.infer<typeof retest> & { vaultToken?: string };
const firstAttempt = z.object({
  itemId: z.string(), title: z.string(), firstAt: z.string(), sourceAssisted: z.boolean(),
  result: z.enum(["independent", "assisted", "missed", "practice"]),
});
export type FirstAttempt = z.infer<typeof firstAttempt>;

export async function fetchHandoutRetests(local: HandoutRow[], signal: AbortSignal) {
  const legacy = new Map<string, {
    packId: string; title: string; vaultToken: string;
    plans: Array<{ itemId: string; receipt: string; dueAt: number }>;
  }>();
  for (const { packId, title, vaultToken, itemId, plan } of local) {
    if (plan.synced || !vaultToken || vaultToken.startsWith("acct.")) continue;
    // A damaged browser entry must not block reading healthy account items.
    if (!packId || packId.length > 80 || !itemId || itemId.length > 32 || title.length > 160 ||
        vaultToken.length < 16 || vaultToken.length > 32_000) continue;
    const pack = legacy.get(packId) ?? { packId, title, vaultToken, plans: [] };
    if (pack.plans.length >= 500 || (!legacy.has(packId) && legacy.size >= 20)) continue;
    pack.plans.push({ itemId, dueAt: plan.dueAt, receipt: plan.receipt });
    legacy.set(packId, pack);
  }
  const response = await fetch("/api/opening/practice/math1-exam", {
    method: "POST", headers: handoutHeaders(), signal,
    body: JSON.stringify({ action: "sync_handout_retests", legacy: [...legacy.values()] }),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Handout retests unavailable");
  return z.object({ retests: z.array(retest), history: z.array(firstAttempt).default([]),
    migrated: z.array(z.string()).optional() }).parse(await response.json());
}
