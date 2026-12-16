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
