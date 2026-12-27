import type { VariantFamily } from "@aistudy/domain";

// Same learner and question, even when help was opened in a different tab.
export const ASSIST_LOCK_TTL_MS = 24 * 3600_000;

export function normalizeLearnerKey(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^lk_[0-9a-f]{16,48}$/.test(trimmed) ? trimmed : null;
}

export function workbenchUrl(endpoint: "ledger" | "blind-variant" | "studio") {
  const path = `/api/opening/practice/workbench/${endpoint}`;
  const search = typeof window !== "undefined" ? window.location.search : "";
  const key = normalizeLearnerKey(new URLSearchParams(search).get("resume"));
  return key ? `${path}?resume=${key}` : path;
}

export type DueBlindSlot = Readonly<{
  family: VariantFamily;
  problemId: string;
  dueAt: number;
}>;

const KNOWN_FAMILIES: ReadonlySet<string> = new Set<VariantFamily>([
  "lhopital",
  "substitution",
  "improper",
  "page_bits",
  "list_unlink",
  "pv",
]);

export function retestDiscipline(family: VariantFamily) {
  return family === "page_bits" || family === "list_unlink" || family === "pv" ? "cs408" : "math1";
}

/** Today and practice must agree on which saved retests can actually open. */
export function dueBlindSlots(data: unknown, now = Date.now()): DueBlindSlot[] {
  if (!data || typeof data !== "object" || !("dueRetests" in data) || !Array.isArray(data.dueRetests)) return [];
  const slots: DueBlindSlot[] = [];
  for (const item of data.dueRetests) {
    if (typeof item?.problemId !== "string" || !Number.isFinite(item.dueAt) || item.dueAt > now) continue;
    const separator = item.problemId.indexOf(":");
    if (separator <= 0) continue;
    const family = item.problemId.slice(0, separator);
    const problemId = item.problemId.slice(separator + 1);
    if (KNOWN_FAMILIES.has(family) && problemId) slots.push({ family: family as VariantFamily, problemId, dueAt: item.dueAt });
  }
  return slots.sort((a, b) => a.dueAt - b.dueAt || a.family.localeCompare(b.family) || a.problemId.localeCompare(b.problemId));
}
